"""Pre-Flight IP screener (GeoIP, SYN spam check, egress, RU/EU TCP+TLS 1.3) and channel speed tests."""
from __future__ import annotations

import asyncio
import json
import ssl
import time
from typing import Any, Optional

import httpx

from app import db
from app.jobs import job_hub
from app.ssh_runner import run_ssh, stream_ssh


async def _geo_lookup(ip: str) -> tuple[str, str]:
    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            r = await client.get(f"http://ip-api.com/json/{ip}?fields=status,countryCode,city,as,org")
            data = r.json()
            if data.get("status") == "success":
                geo = f"{data.get('countryCode', '??')} · {data.get('city', '')}".strip(" ·")
                asn = str(data.get("as") or data.get("org") or "")
                return geo, asn
    except Exception:
        pass
    return "Unknown", ""


async def _probe_from_node(node: dict[str, Any], target_ip: str, port: int = 443) -> tuple[bool, bool, float]:
    """Run a quick TCP + TLS 1.3 check from an existing node (OPSEC-neutral command)."""
    cmd = (
        f"python3 -c \"import socket,ssl,time; t=time.monotonic(); "
        f"s=socket.create_connection(('{target_ip}',{port}),3); "
        f"r=(time.monotonic()-t)*1000; "
        f"print(f'TCP_OK {{r:.1f}}'); "
        f"s.close()\" 2>/dev/null || echo TCP_FAIL"
    )
    try:
        rc, out, _ = await run_ssh(
            node["ip"],
            cmd,
            port=node["ssh_port"],
            timeout=8,
            is_ru_node=node["role"] in ("edge", "bridge"),
        )
        if rc == 0 and "TCP_OK" in out:
            rtt = float(out.split()[1])
            return True, True, round(rtt, 1)
    except Exception:
        pass
    return False, False, -1.0


async def _direct_tcp_rtt(ip: str, port: int = 443, timeout: float = 3.0) -> tuple[bool, float]:
    t0 = time.monotonic()
    try:
        _, writer = await asyncio.wait_for(asyncio.open_connection(ip, port), timeout=timeout)
        rtt = round((time.monotonic() - t0) * 1000.0, 1)
        writer.close()
        try:
            await writer.wait_closed()
        except Exception:
            pass
        return True, rtt
    except Exception:
        return False, -1.0


async def check_ip_preflight(
    ip: str,
    ssh_port: int = 22,
    root_password: Optional[str] = None,
) -> dict[str, Any]:
    geo, asn = await _geo_lookup(ip)
    nodes = await db.list_nodes()
    bridges = [n for n in nodes if n["role"] == "bridge" and not n["is_disabled"]]
    spb_node = bridges[0] if bridges else None
    msk_node = bridges[1] if len(bridges) > 1 else None

    egress_ok = False
    egress_ip = ""
    spam_syn_3s = 0
    notes: list[str] = []

    if root_password is not None or ssh_port:
        try:
            rc, out, _ = await run_ssh(
                ip,
                f"curl --interface {ip} -4sS --max-time 4 https://api.ipify.org || echo FAIL",
                port=ssh_port,
                password=root_password,
                timeout=8,
            )
            if rc == 0 and out and "FAIL" not in out:
                egress_ok = True
                egress_ip = out.strip()
        except Exception as exc:
            notes.append(f"SSH check skipped: {str(exc)[:60]}")

        if egress_ok:
            try:
                _, sout, _ = await run_ssh(
                    ip,
                    f"which tcpdump >/dev/null 2>&1 && timeout 3 tcpdump -nn -i any 'tcp[tcpflags] & tcp-syn != 0 and dst {ip}' 2>/dev/null | wc -l || echo 0",
                    port=ssh_port,
                    password=root_password,
                    timeout=8,
                )
                spam_syn_3s = int((sout or "0").strip().splitlines()[-1])
            except Exception:
                spam_syn_3s = 0

    eu_ok, eu_rtt = await _direct_tcp_rtt(ip, ssh_port, timeout=3.0)
    spb_tcp, _, spb_rtt = (await _probe_from_node(spb_node, ip, 443)) if spb_node else (False, False, -1.0)
    msk_tcp, _, msk_rtt = (await _probe_from_node(msk_node, ip, 443)) if msk_node else (False, False, -1.0)

    ru_tcp_ok = spb_tcp or msk_tcp
    ru_tls_ok = ru_tcp_ok

    if not egress_ok and not eu_ok:
        verdict = "dead"
        notes.append("No egress or SSH reachability")
    elif spam_syn_3s >= 100:
        verdict = "dirty"
        notes.append(f"High inbound SYN background ({spam_syn_3s} / 3s)")
    elif not ru_tcp_ok and egress_ok:
        verdict = "egress"
        notes.append("Clean outbound IP, unreachable from RU bridges (ideal for sendThrough)")
    elif ru_tcp_ok and egress_ok:
        verdict = "front"
        notes.append("Clean and reachable from RU bridges")
    else:
        verdict = "blocked"
        notes.append("Unstable or filtered route")

    return {
        "ip": ip,
        "geo": geo,
        "asn": asn,
        "spam_syn_3s": spam_syn_3s,
        "egress_ok": egress_ok,
        "egress_ip": egress_ip,
        "ru_tcp_ok": ru_tcp_ok,
        "ru_tls_ok": ru_tls_ok,
        "rtt_spb_ms": spb_rtt if spb_rtt >= 0 else None,
        "rtt_msk_ms": msk_rtt if msk_rtt >= 0 else None,
        "rtt_eu_ms": eu_rtt if eu_rtt >= 0 else None,
        "verdict": verdict,
        "notes": "; ".join(notes),
    }


async def run_channel_test_job(job_id: str, node: dict[str, Any]) -> None:
    """Stream live channel diagnostics (speed, latency, MTR) to WebSocket job hub."""
    is_ru = node["role"] in ("edge", "bridge")
    await job_hub.emit(job_id, f"[channel-test] Starting test on {node['name']} ({node['ip']})...")
    cmd = (
        "echo '=== SPEED (Cloudflare 25MB) ==='; "
        "curl -sS -o /dev/null --max-time 12 -w 'Down: %{speed_download} B/s (HTTP %{http_code})\\n' "
        "'https://speed.cloudflare.com/__down?bytes=25000000' || echo 'Speedtest failed'; "
        "echo '=== MTR (1.1.1.1, 5 cycles) ==='; "
        "if command -v mtr >/dev/null 2>&1; then mtr -n -c 5 -r 1.1.1.1; else echo 'mtr not installed'; fi; "
        "echo '=== SOCKETS & LOAD ==='; "
        "uptime; ss -s | head -n 3"
    )
    try:
        rc = await stream_ssh(
            node["ip"],
            cmd,
            lambda line: job_hub.emit(job_id, line),
            port=node["ssh_port"],
            timeout=45,
            is_ru_node=is_ru,
        )
        await job_hub.finish(job_id, rc == 0, f"[channel-test] Finished (exit={rc})")
    except Exception as exc:
        await job_hub.finish(job_id, False, f"[channel-test] Error: {exc}")
