"""Node bootstrap, deploy, replace, hardware re-tune, and 1-click container/OS updater."""
from __future__ import annotations

import secrets
import shlex
import subprocess
from pathlib import Path
from typing import Any, Optional

from app import db, remnawave_client
from app.config import settings
from app.hardware_tuner import HardwareSpec, build_retune_script, compute_tuned_profile
from app.jobs import job_hub
from app.ssh_runner import run_ssh, stream_ssh


def pick_random_ssh_port() -> int:
    """Pick a random high TCP port for hardened SSH (20000..54999)."""
    return secrets.randbelow(35000) + 20000


def _get_runner_public_key() -> Optional[str]:
    """Derive the MeshPulse runner public key from SSH_KEY_PATH or adjacent .pub file."""
    key_path = Path(settings.SSH_KEY_PATH)
    pub_path = Path(f"{settings.SSH_KEY_PATH}.pub")
    if key_path.is_file():
        try:
            proc = subprocess.run(
                ["ssh-keygen", "-y", "-f", str(key_path)],
                capture_output=True,
                text=True,
                timeout=5,
                check=False,
            )
            if proc.returncode == 0:
                line = proc.stdout.strip().splitlines()[0].strip()
                if line.startswith(("ssh-", "ecdsa-", "sk-")):
                    return f"{line} meshpulse-runner" if len(line.split()) == 2 else line
        except Exception:
            pass
    if pub_path.is_file():
        try:
            line = pub_path.read_text(encoding="utf-8").strip().splitlines()[0].strip()
            if line:
                return line
        except Exception:
            pass
    return None


def _build_ssh_hardening_script(public_keys: list[str], new_port: int) -> str:
    """Build an idempotent, OPSEC-neutral script to install SSH keys and lock down sshd."""
    key_cmds = []
    for k in public_keys:
        qk = shlex.quote(k.strip())
        key_cmds.append(f"grep -qxF {qk} /root/.ssh/authorized_keys || echo {qk} >> /root/.ssh/authorized_keys")
    keys_block = "\n".join(key_cmds)
    return f"""set -e
mkdir -p /root/.ssh && chmod 700 /root/.ssh
touch /root/.ssh/authorized_keys && chmod 600 /root/.ssh/authorized_keys
{keys_block}
mkdir -p /etc/ssh/sshd_config.d
cat <<'EOF' > /etc/ssh/sshd_config.d/00-hardening.conf
Port {new_port}
PermitRootLogin prohibit-password
PasswordAuthentication no
KbdInteractiveAuthentication no
MaxAuthTries 3
LoginGraceTime 20
EOF
sshd -t
if command -v ufw >/dev/null 2>&1 && ufw status | grep -q 'Status: active'; then
  ufw allow {new_port}/tcp comment 'ssh' >/dev/null 2>&1 || true
fi
if systemctl list-unit-files ssh.socket >/dev/null 2>&1; then
  systemctl disable --now ssh.socket >/dev/null 2>&1 || true
fi
systemctl enable ssh.service >/dev/null 2>&1 || true
systemctl restart ssh.service
if command -v ufw >/dev/null 2>&1 && ufw status | grep -q 'Status: active'; then
  ufw delete allow 22/tcp >/dev/null 2>&1 || true
  ufw delete allow OpenSSH >/dev/null 2>&1 || true
fi
if command -v fail2ban-client >/dev/null 2>&1; then
  systemctl enable --now fail2ban >/dev/null 2>&1 || true
fi
echo "SSH hardened on port {new_port}"
"""


async def run_retune_job(job_id: str, node: dict[str, Any]) -> None:
    is_ru = node["role"] in ("edge", "bridge")
    await job_hub.emit(job_id, f"[retune] Detecting hardware on {node['name']} ({node['ip']})...")
    try:
        rc, out, err = await run_ssh(
            node["ip"],
            "nproc; free -m | awk 'NR==2{print $2}'; grep -qm1 ' aes' /proc/cpuinfo && echo 1 || echo 0",
            port=node["ssh_port"],
            timeout=10,
            is_ru_node=is_ru,
        )
        if rc != 0:
            await job_hub.finish(job_id, False, f"[retune] Failed to read hardware: {err}")
            return
        lines = [ln.strip() for ln in out.splitlines() if ln.strip()]
        spec = HardwareSpec(
            vcpu=int(lines[0]),
            ram_mb=int(lines[1]),
            has_aes=lines[2] == "1",
            dual_ip=bool(node.get("egress_ip")),
            role=node["role"],
        )
        profile = compute_tuned_profile(spec)
        await job_hub.emit(
            job_id,
            f"[retune] Hardware: {spec.vcpu} vCPU, {spec.ram_mb} MB RAM, AES-NI={spec.has_aes}, dual_ip={spec.dual_ip}",
        )
        await job_hub.emit(
            job_id,
            f"[retune] Profile: GOMEMLIMIT={profile.gomemlimit_mib}MiB, conntrack={profile.nf_conntrack_max}, "
            f"somaxconn={profile.somaxconn}, rp_filter={profile.rp_filter}, maxconn={profile.haproxy_maxconn}",
        )
        script = build_retune_script(profile, node["role"])
        rc2 = await stream_ssh(
            node["ip"],
            script,
            lambda ln: job_hub.emit(job_id, ln),
            port=node["ssh_port"],
            timeout=60,
            is_ru_node=is_ru,
        )
        await db.add_audit("admin", "retune", node["name"], "ok" if rc2 == 0 else "error", f"conntrack={profile.nf_conntrack_max} rp={profile.rp_filter}")
        await job_hub.finish(job_id, rc2 == 0, f"[retune] Done (exit={rc2})")
    except Exception as exc:
        await job_hub.finish(job_id, False, f"[retune] Error: {exc}")


async def run_node_update_job(job_id: str, node: dict[str, Any], *, upgrade_os: bool = False) -> None:
    """1-click update: pull latest node container, recreate, optionally apply OS security patches."""
    is_ru = node["role"] in ("edge", "bridge")
    await job_hub.emit(job_id, f"[update] Updating {node['name']} ({node['ip']}, role={node['role']})...")
    if is_ru:
        cmd = (
            "set -e; "
            "echo '=== Service versions ==='; "
            "haproxy -v 2>/dev/null | head -n1 || true; "
            "nginx -v 2>&1 || true; "
            "uname -r"
        )
        if upgrade_os:
            cmd = (
                "set -e; export DEBIAN_FRONTEND=noninteractive; "
                "apt-get update -qq && apt-get -y -o Dpkg::Options::='--force-confold' upgrade && "
                "apt-get -y autoremove && apt-get clean; "
                + cmd
            )
    else:
        cmd = (
            "set -e; "
            "echo '=== Updating container ==='; "
            "if [ -d /opt/remnanode ]; then "
            "cd /opt/remnanode && docker compose pull && docker compose up -d && sleep 3 && "
            "docker ps --filter name=remnanode --format '{{.Names}} {{.Status}} {{.Image}}'; "
            "else echo 'No /opt/remnanode found'; fi; "
            "echo '=== Kernel ==='; uname -r"
        )
        if upgrade_os:
            cmd = (
                "set -e; export DEBIAN_FRONTEND=noninteractive; "
                "apt-get update -qq && apt-get -y -o Dpkg::Options::='--force-confold' upgrade && "
                "apt-get -y autoremove && apt-get clean; "
                + cmd
            )
    try:
        rc = await stream_ssh(
            node["ip"],
            cmd,
            lambda ln: job_hub.emit(job_id, ln),
            port=node["ssh_port"],
            timeout=180,
            is_ru_node=is_ru,
        )
        await db.add_audit("admin", "node_update", node["name"], "ok" if rc == 0 else "error", f"upgrade_os={upgrade_os}")
        await job_hub.finish(job_id, rc == 0, f"[update] Finished (exit={rc})")
    except Exception as exc:
        await job_hub.finish(job_id, False, f"[update] Error: {exc}")


async def run_deploy_job(
    job_id: str,
    *,
    role: str,
    name: str,
    ip: str,
    egress_ip: Optional[str],
    domain: str,
    ssh_port: int,
    root_password: Optional[str],
) -> None:
    """Bootstrap a fresh Debian 13 node with hardware-aware hardening and register it in MeshPulse."""
    is_ru = role in ("edge", "bridge")
    await job_hub.emit(job_id, f"[deploy] Bootstrapping {name} ({ip}, role={role}, domain={domain})...")
    try:
        # 1. Inspect hardware
        rc, out, err = await run_ssh(
            ip,
            "nproc; free -m | awk 'NR==2{print $2}'; grep -qm1 ' aes' /proc/cpuinfo && echo 1 || echo 0; uname -r",
            port=ssh_port,
            password=root_password,
            timeout=12,
            is_ru_node=is_ru,
        )
        if rc != 0:
            await job_hub.finish(job_id, False, f"[deploy] SSH connect failed: {err}")
            return
        lines = [ln.strip() for ln in out.splitlines() if ln.strip()]
        spec = HardwareSpec(
            vcpu=int(lines[0]),
            ram_mb=int(lines[1]),
            has_aes=lines[2] == "1",
            dual_ip=bool(egress_ip),
            role=role,
        )
        profile = compute_tuned_profile(spec)
        await job_hub.emit(
            job_id,
            f"[deploy] Detected {spec.vcpu} vCPU / {spec.ram_mb} MB RAM / AES-NI={spec.has_aes} / kernel={lines[3]}",
        )
        await job_hub.emit(
            job_id,
            f"[deploy] Auto-tuned: GOMEMLIMIT={profile.gomemlimit_mib}MiB, conntrack={profile.nf_conntrack_max}, rp_filter={profile.rp_filter}",
        )

        # 2. Apply sysctl + zram + oomd + chrony hardening
        retune_script = build_retune_script(profile, role)
        rc2 = await stream_ssh(
            ip,
            retune_script,
            lambda ln: job_hub.emit(job_id, ln),
            port=ssh_port,
            password=root_password,
            timeout=90,
            is_ru_node=is_ru,
        )
        if rc2 != 0:
            await job_hub.finish(job_id, False, f"[deploy] Hardening step failed (exit={rc2})")
            return

        # 2.5. Password-only onboarding: install SSH keys, switch to random high port & lock down sshd
        effective_ssh_port = ssh_port
        if root_password:
            keys_to_install: list[str] = []
            runner_pub = _get_runner_public_key()
            if runner_pub:
                keys_to_install.append(runner_pub)
            saved_keys = await db.list_ssh_keys()
            for sk in saved_keys:
                pk = (sk.get("public_key") or "").strip()
                if pk and pk not in keys_to_install:
                    keys_to_install.append(pk)

            if not keys_to_install:
                await job_hub.emit(job_id, "[deploy] Warning: no SSH public keys available; skipping password lockdown.")
            else:
                new_port = pick_random_ssh_port()
                await job_hub.emit(
                    job_id,
                    f"[deploy] Installing {len(keys_to_install)} SSH key(s) and hardening sshd on random port {new_port}...",
                )
                harden_script = _build_ssh_hardening_script(keys_to_install, new_port)
                rc_ssh = await stream_ssh(
                    ip,
                    harden_script,
                    lambda ln: job_hub.emit(job_id, ln),
                    port=ssh_port,
                    password=root_password,
                    timeout=60,
                    is_ru_node=is_ru,
                )
                if rc_ssh != 0:
                    await job_hub.finish(job_id, False, f"[deploy] SSH hardening failed (exit={rc_ssh})")
                    return

                # Verify key-based SSH on the new port
                await job_hub.emit(job_id, f"[deploy] Verifying key-based SSH on {ip}:{new_port}...")
                rc_chk, _, err_chk = await run_ssh(
                    ip,
                    "echo OK",
                    port=new_port,
                    timeout=12,
                    is_ru_node=is_ru,
                )
                if rc_chk != 0:
                    await job_hub.finish(job_id, False, f"[deploy] Key-based SSH check on port {new_port} failed: {err_chk}")
                    return
                effective_ssh_port = new_port
                await job_hub.emit(job_id, f"[deploy] ✓ SSH locked down! New port: {new_port} (password auth disabled, port 22 closed).")

        # 3. For EU exit/panel, auto-fetch keygen from Remnawave if configured
        if not is_ru and remnawave_client.is_configured():
            await job_hub.emit(job_id, "[deploy] Fetching Remnawave keygen...")
            pubkey = await remnawave_client.get_keygen()
            await job_hub.emit(job_id, f"[deploy] Keygen ready: {'OK' if pubkey else 'skipped'}")

        # 4. Register node in MeshPulse inventory
        created = await db.create_node({
            "name": name,
            "role": role,
            "ip": ip,
            "egress_ip": egress_ip,
            "domain": domain,
            "ssh_port": effective_ssh_port,
            "weight": 100,
        })
        await db.add_audit("admin", "deploy", name, "ok", f"{ip}:{effective_ssh_port} ({role})")
        await job_hub.finish(
            job_id,
            True,
            f"[deploy] Node {created['name']} registered (id={created['id']}, ssh_port={effective_ssh_port})",
        )
    except Exception as exc:
        await job_hub.finish(job_id, False, f"[deploy] Error: {exc}")
