"""VLESS / XHTTP / Host / Inbound parameter catalog, presets, and bulk-patch helpers."""
from __future__ import annotations

from typing import Any

from app import db, remnawave_client

VLESS_PARAM_CATALOG: list[dict[str, Any]] = [
    # Client Host Parameters
    {"key": "fingerprint", "scope": "host", "label": "uTLS Fingerprint", "type": "select", "options": ["firefox", "chrome", "safari", "ios", "random"], "default": "firefox", "desc": "TLS ClientHello fingerprint. Firefox avoids Chrome 133 PQC 2-segment fragmentation."},
    {"key": "alpn", "scope": "host", "label": "ALPN", "type": "select", "options": ["h2", "h2,http/1.1", "http/1.1"], "default": "h2", "desc": "Application-Layer Protocol Negotiation."},
    {"key": "userAgent", "scope": "host", "label": "User-Agent (XHTTP)", "type": "text", "default": "firefox", "desc": "HTTP User-Agent sent on XHTTP requests (keep matched with uTLS fingerprint)."},
    {"key": "sni", "scope": "host", "label": "SNI", "type": "text", "default": "", "desc": "TLS Server Name Indication (use your own subdomain)."},
    {"key": "xmux.maxConcurrency", "scope": "host", "label": "xmux maxConcurrency", "type": "text", "default": "16-32", "desc": "Streams multiplexed per H2 connection (mutually exclusive with maxConnections)."},
    {"key": "xmux.hKeepAlivePeriod", "scope": "host", "label": "xmux hKeepAlivePeriod (s)", "type": "number", "default": 58, "desc": "HTTP/2 PING interval in seconds (58s matches Firefox Necko)."},
    {"key": "xmux.hMaxRequestTimes", "scope": "host", "label": "xmux hMaxRequestTimes", "type": "text", "default": "600-900", "desc": "Max requests per H2 connection before clean rotation."},
    {"key": "xmux.hMaxReusableSecs", "scope": "host", "label": "xmux hMaxReusableSecs", "type": "text", "default": "900-1800", "desc": "Max lifetime of H2 connection in seconds (15–30 min refreshes mobile TCP/BBR)."},
    {"key": "xmux.cMaxReuseTimes", "scope": "host", "label": "xmux cMaxReuseTimes", "type": "number", "default": 0, "desc": "0 = unlimited reuse until time/request cap."},
    {"key": "xPaddingBytes", "scope": "host", "label": "xPaddingBytes", "type": "text", "default": "100-400", "desc": "Random padding range to blur packet-size signature (e.g. 64-256 or 150-600)."},
    {"key": "xPaddingPlacement", "scope": "host", "label": "xPaddingPlacement", "type": "select", "options": ["cookie", "header", "query"], "default": "cookie", "desc": "Avoid 'query' in production; prefer 'cookie' or 'header'."},
    {"key": "xPaddingMethod", "scope": "host", "label": "xPaddingMethod", "type": "select", "options": ["tokenish", "repeat-x"], "default": "tokenish", "desc": "Padding content generator ('tokenish' blends in with session tokens)."},
    {"key": "sockopt.tcpKeepAliveIdle", "scope": "host", "label": "tcpKeepAliveIdle (s)", "type": "number", "default": 75, "desc": "Keep > hKeepAlivePeriod (75 > 58) so H2 PING runs first."},
    {"key": "sockopt.tcpKeepAliveInterval", "scope": "host", "label": "tcpKeepAliveInterval (s)", "type": "number", "default": 15, "desc": "Probe interval after idle threshold (iOS/macOS/Windows)."},
    {"key": "sockopt.tcpUserTimeout", "scope": "host", "label": "tcpUserTimeout (ms)", "type": "number", "default": 15000, "desc": "Fast dead-socket teardown on Android/Linux (15000 ms)."},
    # Server Inbound / Profile Parameters (Reference & Audit)
    {"key": "flow", "scope": "inbound", "label": "VLESS Flow", "type": "select", "options": ["xtls-rprx-vision", ""], "default": "xtls-rprx-vision", "desc": "Keep xtls-rprx-vision with vlessenc."},
    {"key": "decryption", "scope": "inbound", "label": "vlessenc Decryption", "type": "readonly", "default": "mlkem768x25519plus.xorpub.600s.*", "desc": "Mandatory E2E encryption behind any TLS termination (HAProxy/Caddy)."},
    {"key": "h2Params.MaxReadFrameSize", "scope": "inbound", "label": "H2 MaxReadFrameSize", "type": "number", "default": 16384, "desc": "16384 prevents iOS 50MB Jetsam kills."},
    {"key": "h2Params.MaxConcurrentStreams", "scope": "inbound", "label": "H2 MaxConcurrentStreams", "type": "number", "default": 64, "desc": "Per-connection concurrent stream ceiling."},
    {"key": "xhttpSettings.mode", "scope": "inbound", "label": "XHTTP Mode", "type": "select", "options": ["stream-one", "auto", "packet-up", "stream-up"], "default": "stream-one", "desc": "stream-one for direct L7 hubs; packet-up/auto for CDN."},
    {"key": "outbound.sendThrough", "scope": "inbound", "label": "Egress IP (sendThrough)", "type": "text", "default": "", "desc": "Dedicated closed outbound IP on dual-IP exit servers."},
]

VLESS_PRESETS: list[dict[str, Any]] = [
    {
        "id": "firefox_safe",
        "name": "Firefox Safe (Prod)",
        "desc": "Recommended anti-TSPU profile: Firefox uTLS, 58s H2 PING, 75s/15s sockopt, 900-1800s rotation.",
        "patch": {
            "fingerprint": "firefox",
            "userAgent": "firefox",
            "alpn": "h2",
            "xmux": {
                "maxConcurrency": "16-32",
                "hKeepAlivePeriod": 58,
                "hMaxRequestTimes": "600-900",
                "hMaxReusableSecs": "900-1800",
                "cMaxReuseTimes": 0,
            },
            "sockoptParams": {
                "tcpKeepAliveIdle": 75,
                "tcpKeepAliveInterval": 15,
                "tcpUserTimeout": 15000,
            },
        },
    },
    {
        "id": "mobile_low_rtt",
        "name": "Mobile Fast Rotate",
        "desc": "Aggressive H2 rotation (600-1200s) and faster dead-socket detection (10s) for unstable 4G/5G.",
        "patch": {
            "fingerprint": "firefox",
            "userAgent": "firefox",
            "xmux": {
                "maxConcurrency": "16-32",
                "hKeepAlivePeriod": 45,
                "hMaxRequestTimes": "300-600",
                "hMaxReusableSecs": "600-1200",
                "cMaxReuseTimes": 0,
            },
            "sockoptParams": {
                "tcpKeepAliveIdle": 60,
                "tcpKeepAliveInterval": 10,
                "tcpUserTimeout": 10000,
            },
        },
    },
    {
        "id": "whitelist_padding",
        "name": "Whitelist Padding (64-256)",
        "desc": "Compact padding for strict whitelist/edge routes with cookie placement & tokenish method.",
        "patch": {
            "xPaddingBytes": "64-256",
            "xPaddingPlacement": "cookie",
            "xPaddingMethod": "tokenish",
            "xPaddingObfsMode": True,
        },
    },
]


def summarize_hosts(hosts: list[dict[str, Any]]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for h in hosts:
        extra = h.get("xhttpExtraParams") or {}
        xmux = extra.get("xmux") if isinstance(extra, dict) else {}
        out.append({
            "uuid": h.get("uuid"),
            "remark": h.get("remark") or "",
            "address": h.get("address") or "",
            "port": h.get("port"),
            "sni": h.get("sni") or "",
            "fingerprint": h.get("fingerprint") or "",
            "alpn": h.get("alpn") or "",
            "isDisabled": bool(h.get("isDisabled")),
            "sockoptParams": h.get("sockoptParams") or {},
            "xmux": xmux or {},
            "xPaddingBytes": extra.get("xPaddingBytes") if isinstance(extra, dict) else "",
        })
    return out


async def apply_hosts_patch_preview(uuids: list[str], patch: dict[str, Any], dry_run: bool = True) -> dict[str, Any]:
    """Preview or apply a VLESS/XHTTP host parameter patch via Remnawave API."""
    if not remnawave_client.is_configured():
        return {"ok": False, "detail": "Remnawave API is not configured", "changes": []}

    all_hosts = await remnawave_client.get_hosts()
    target_set = set(uuids)
    matched = [h for h in all_hosts if h.get("uuid") in target_set]
    changes: list[dict[str, Any]] = []

    for h in matched:
        before: dict[str, Any] = {}
        after: dict[str, Any] = {}
        for k, v in patch.items():
            if k in ("fingerprint", "alpn", "sni", "sockoptParams"):
                before[k] = h.get(k)
                after[k] = v
            else:
                extra = h.get("xhttpExtraParams") or {}
                before[k] = extra.get(k)
                after[k] = v
        changes.append({"uuid": h["uuid"], "remark": h.get("remark", ""), "before": before, "after": after})

    if not dry_run and matched:
        import json
        await db.save_backup("remnawave", "Remnawave Hosts", "/api/hosts", json.dumps(matched), f"Bulk patch {len(matched)} hosts")
        for h in matched:
            body: dict[str, Any] = {"uuid": h["uuid"]}
            extra = dict(h.get("xhttpExtraParams") or {})
            extra_changed = False
            for k, v in patch.items():
                if k in ("fingerprint", "alpn", "sni", "sockoptParams"):
                    body[k] = v
                elif k == "userAgent":
                    headers = dict(extra.get("headers") or {})
                    headers["User-Agent"] = v
                    extra["headers"] = headers
                    extra_changed = True
                else:
                    extra[k] = v
                    extra_changed = True
            if extra_changed:
                body["xhttpExtraParams"] = extra
            await remnawave_client._req("PATCH", "/api/hosts", json_body=body)
        await db.add_audit("admin", "vless_bulk_patch", f"{len(matched)} hosts", "ok", str(list(patch.keys())))

    return {"ok": True, "dry_run": dry_run, "matched": len(matched), "changes": changes}
