"""Node bootstrap, deploy, replace, hardware re-tune, and 1-click container/OS updater."""
from __future__ import annotations

from typing import Any, Optional

from app import db, remnawave_client
from app.hardware_tuner import HardwareSpec, build_retune_script, compute_tuned_profile
from app.jobs import job_hub
from app.ssh_runner import run_ssh, stream_ssh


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
            "ssh_port": ssh_port,
            "weight": 100,
        })
        await db.add_audit("admin", "deploy", name, "ok", f"{ip} ({role})")
        await job_hub.finish(job_id, True, f"[deploy] Node {created['name']} registered (id={created['id']})")
    except Exception as exc:
        await job_hub.finish(job_id, False, f"[deploy] Error: {exc}")
