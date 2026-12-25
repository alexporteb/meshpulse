# MeshPulse

Lightweight infrastructure topology monitor, pre-flight IP screener, hardware-aware node tuner, and configuration manager in a single non-root Docker container.

## Features
- Live animated SVG topology map (`Edge → Bridge → Exit`) with RTT / TLS 1.3 telemetry
- Pre-Flight IP screening (GeoIP/ASN, inbound SYN background check, egress test, multi-vantage TCP/TLS check)
- Hardware-aware auto-tuner (`nproc`, RAM, `AES-NI`, dual-IP `rp_filter`, `zram`, `nf_conntrack_max`, `GOMEMLIMIT`)
- Safe HAProxy weight / backup / drain / quarantine balancing with backup → dry-run → reload → auto-rollback
- Transport parameter catalog, safe presets, diff preview, and bulk updates
- 1-click node container & security updates with live WebSocket log streaming

## Security
- Non-root container (`uid 1000`), `cap_drop: ALL`, `no-new-privileges: true`
- Silent `404` on unauthenticated API probes behind reverse-proxy auth
- Sliding-window rate limiting, CSRF tokens, strict CSP & security headers
- Strict Pydantic validation on all IPs, domains, ports, and node names
- Zero secrets or infrastructure addresses stored in Git
