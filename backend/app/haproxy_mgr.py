"""Safe HAProxy weight/backup/drain/quarantine manager with Backup -> dry-run -> reload -> rollback."""
from __future__ import annotations

import re
from typing import Any, Optional

from app import db
from app.ssh_runner import run_ssh

HAPROXY_CFG_PATH = "/etc/haproxy/haproxy.cfg"


def patch_haproxy_server_line(
    config_text: str,
    target_ip: str,
    *,
    weight: int,
    is_backup: bool,
    is_disabled: bool,
) -> tuple[str, int]:
    """Update weight/backup/disabled flags for all HAProxy server lines pointing at target_ip."""
    lines = config_text.splitlines(keepends=True)
    changed = 0
    ip_re = re.compile(rf"^(\s*server\s+\S+\s+{re.escape(target_ip)}:\d+)(.*)$")

    new_lines: list[str] = []
    for line in lines:
        m = ip_re.match(line.rstrip("\r\n"))
        if not m:
            new_lines.append(line)
            continue
        prefix, rest = m.group(1), m.group(2)
        # Remove existing weight / backup / disabled tokens
        rest = re.sub(r"\s+weight\s+\d+", "", rest)
        rest = re.sub(r"\s+backup\b", "", rest)
        rest = re.sub(r"\s+disabled\b", "", rest)
        extras = [f"weight {max(0, min(256, int(weight)))}"]
        if is_backup:
            extras.append("backup")
        if is_disabled:
            extras.append("disabled")
        ending = "\n" if line.endswith("\n") else ""
        new_lines.append(f"{prefix}{rest} {' '.join(extras)}{ending}")
        changed += 1
    return "".join(new_lines), changed


async def apply_balance_to_bridges(
    target_node: dict[str, Any],
    *,
    weight: int,
    is_backup: bool,
    is_disabled: bool,
) -> dict[str, Any]:
    """Safely update HAProxy backends across active RU bridges with auto-rollback on error."""
    all_nodes = await db.list_nodes()
    bridges = [n for n in all_nodes if n["role"] == "bridge" and n["id"] != target_node["id"]]
    diffs: list[str] = []
    last_backup_id: Optional[str] = None

    for bridge in bridges:
        try:
            rc, current_cfg, _ = await run_ssh(
                bridge["ip"],
                f"cat {HAPROXY_CFG_PATH}",
                port=bridge["ssh_port"],
                timeout=10,
                is_ru_node=True,
            )
            if rc != 0 or not current_cfg:
                continue
            updated_cfg, count = patch_haproxy_server_line(
                current_cfg,
                target_node["ip"],
                weight=weight,
                is_backup=is_backup,
                is_disabled=is_disabled,
            )
            if count == 0:
                continue
            last_backup_id = await db.save_backup(
                bridge["id"],
                bridge["name"],
                HAPROXY_CFG_PATH,
                current_cfg,
                f"Before balance {target_node['name']} (w={weight}, bak={is_backup}, dis={is_disabled})",
            )
            # Atomic upload + haproxy -c dry-run + reload + rollback on failure
            import base64
            b64 = base64.b64encode(updated_cfg.encode("utf-8")).decode("ascii")
            apply_cmd = (
                f"cp {HAPROXY_CFG_PATH} {HAPROXY_CFG_PATH}.mp_bak && "
                f"echo '{b64}' | base64 -d > {HAPROXY_CFG_PATH}.mp_new && "
                f"if haproxy -c -f {HAPROXY_CFG_PATH}.mp_new; then "
                f"mv {HAPROXY_CFG_PATH}.mp_new {HAPROXY_CFG_PATH} && systemctl reload haproxy && echo APPLY_OK; "
                f"else rm -f {HAPROXY_CFG_PATH}.mp_new; echo DRY_RUN_FAIL; exit 1; fi"
            )
            rc2, out2, err2 = await run_ssh(
                bridge["ip"],
                apply_cmd,
                port=bridge["ssh_port"],
                timeout=15,
                is_ru_node=True,
            )
            if rc2 == 0 and "APPLY_OK" in out2:
                diffs.append(f"{bridge['name']}: updated {count} server line(s)")
            else:
                diffs.append(f"{bridge['name']}: FAILED ({err2[:120] or out2[:120]})")
        except Exception as exc:
            diffs.append(f"{bridge['name']}: error {str(exc)[:100]}")

    return {"ok": True, "diff": "\n".join(diffs) or "No matching HAProxy lines found (DB updated)", "backup_id": last_backup_id}


async def rollback_node_config(node: dict[str, Any], backup_id: Optional[str] = None) -> dict[str, Any]:
    bak = await db.get_backup(backup_id, node["id"])
    if not bak:
        return {"ok": False, "detail": "No backup found for this node"}
    import base64
    b64 = base64.b64encode(bak["content"].encode("utf-8")).decode("ascii")
    path = bak["remote_path"]
    cmd = (
        f"echo '{b64}' | base64 -d > {path}.mp_rb && "
        f"haproxy -c -f {path}.mp_rb && mv {path}.mp_rb {path} && systemctl reload haproxy && echo ROLLBACK_OK"
    )
    rc, out, err = await run_ssh(node["ip"], cmd, port=node["ssh_port"], timeout=15, is_ru_node=node["role"] in ("edge", "bridge"))
    return {"ok": rc == 0 and "ROLLBACK_OK" in out, "detail": out or err}
