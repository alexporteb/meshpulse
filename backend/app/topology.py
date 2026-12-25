"""Live topology collector: node telemetry (CPU/RAM/Load/kernel/AES-NI) + edge RTT/TLS probes."""
from __future__ import annotations

import asyncio
import ssl
import time
from datetime import datetime, timezone
from typing import Any

from app import db, remnawave_client
from app.ssh_runner import run_ssh

_METRIC_CMD = (
    "nproc; "
    "free -m | awk 'NR==2{print $2\" \"$3}'; "
    "awk '{print $1}' /proc/loadavg; "
    "uname -r; "
    "grep -qm1 ' aes' /proc/cpuinfo && echo 1 || echo 0; "
    "awk 'NR==2{print $1\" \"$2}' /proc/stat"
)


async def _probe_tcp_tls(host: str, port: int, sni: str | None = None, timeout: float = 3.0) -> tuple[bool, float]:
    t0 = time.monotonic()
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    ctx.minimum_version = ssl.TLSVersion.TLSv1_2
    try:
        reader, writer = await asyncio.wait_for(
            asyncio.open_connection(host, port, ssl=ctx, server_hostname=sni or host),
            timeout=timeout,
        )
        rtt = round((time.monotonic() - t0) * 1000.0, 1)
        writer.close()
        try:
            await writer.wait_closed()
        except Exception:
            pass
        return True, rtt
    except Exception:
        return False, -1.0


async def _fetch_node_metrics(node: dict[str, Any]) -> dict[str, Any]:
    is_ru = node["role"] in ("edge", "bridge")
    base: dict[str, Any] = {
        "id": node["id"],
        "name": node["name"],
        "role": node["role"],
        "ip": node["ip"],
        "egress_ip": node.get("egress_ip"),
        "domain": node.get("domain"),
        "ssh_port": node["ssh_port"],
        "weight": node["weight"],
        "is_backup": node["is_backup"],
        "is_disabled": node["is_disabled"],
        "quarantine_until": node.get("quarantine_until"),
        "status": "quarantine" if node.get("quarantine_until") else ("offline" if node["is_disabled"] else "online"),
        "cpu_pct": 0.0,
        "ram_used_mb": 0,
        "ram_total_mb": 0,
        "load_1m": 0.0,
        "kernel": "",
        "aes_ni": False,
        "online_users": 0,
        "last_checked": datetime.now(timezone.utc).isoformat(),
    }
    if node.get("is_disabled"):
        base["status"] = "quarantine" if node.get("quarantine_until") else "offline"
        return base

    try:
        rc, out, _ = await run_ssh(
            node["ip"],
            _METRIC_CMD,
            port=node["ssh_port"],
            timeout=6,
            is_ru_node=is_ru,
        )
        if rc != 0 or not out:
            base["status"] = "degraded"
            return base
        lines = [ln.strip() for ln in out.splitlines() if ln.strip()]
        if len(lines) >= 5:
            vcpu = max(1, int(lines[0]))
            ram_parts = lines[1].split()
            base["ram_total_mb"] = int(ram_parts[0])
            base["ram_used_mb"] = int(ram_parts[1])
            load_1m = float(lines[2])
            base["load_1m"] = round(load_1m, 2)
            base["cpu_pct"] = round(min(100.0, (load_1m / vcpu) * 100.0), 1)
            base["kernel"] = lines[3]
            base["aes_ni"] = lines[4] == "1"
            if base["cpu_pct"] > 85 or (base["ram_total_mb"] and (base["ram_used_mb"] / base["ram_total_mb"]) > 0.92):
                base["status"] = "degraded"
    except Exception:
        base["status"] = "offline"
    return base


async def collect_topology() -> dict[str, Any]:
    nodes = await db.list_nodes()
    rw_nodes_map: dict[str, dict[str, Any]] = {}
    if remnawave_client.is_configured():
        try:
            for rn in await remnawave_client.get_nodes():
                if rn.get("address"):
                    rw_nodes_map[str(rn["address"])] = rn
        except Exception:
            pass

    telemetries = await asyncio.gather(*[_fetch_node_metrics(n) for n in nodes])
    by_id: dict[str, dict[str, Any]] = {}
    for t in telemetries:
        rn = rw_nodes_map.get(t["ip"])
        if rn:
            t["online_users"] = int(rn.get("usersOnline") or 0)
            if not rn.get("isConnected") and t["status"] == "online" and t["role"] in ("exit", "bridge"):
                t["status"] = "degraded"
        by_id[t["id"]] = t

    edges: list[dict[str, Any]] = []
    edge_coros = []
    edge_meta = []
    for n in nodes:
        for target_id in n.get("links_to") or []:
            tgt = by_id.get(target_id)
            if not tgt:
                continue
            port = 8446 if tgt["role"] == "exit" else 443
            edge_coros.append(_probe_tcp_tls(tgt["ip"], port, sni=tgt.get("domain"), timeout=2.5))
            edge_meta.append((n["id"], target_id, "TLS 1.3 h2" if tgt["role"] == "exit" else "L7 H2"))

    if edge_coros:
        probe_results = await asyncio.gather(*edge_coros)
        for (src, dst, proto), (ok, rtt) in zip(edge_meta, probe_results):
            src_st = by_id[src]["status"]
            dst_st = by_id[dst]["status"]
            if src_st in ("offline", "quarantine") or dst_st in ("offline", "quarantine") or not ok:
                st = "down"
            elif rtt >= 90:
                st = "warn"
            else:
                st = "ok"
            edges.append({
                "id": f"{src}->{dst}",
                "source": src,
                "target": dst,
                "rtt_ms": rtt if ok else 0,
                "jitter_ms": 0.0,
                "tls_ok": ok,
                "status": st,
                "proto": proto,
            })

    summary = {
        "total": len(telemetries),
        "online": sum(1 for t in telemetries if t["status"] == "online"),
        "degraded": sum(1 for t in telemetries if t["status"] == "degraded"),
        "offline": sum(1 for t in telemetries if t["status"] in ("offline", "quarantine")),
        "total_online_users": sum(t["online_users"] for t in telemetries),
    }
    return {"nodes": telemetries, "edges": edges, "summary": summary}
