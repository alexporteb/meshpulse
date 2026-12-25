"""Hardware-aware parameter calculator and tuning script generator."""
from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class HardwareSpec:
    vcpu: int
    ram_mb: int
    has_aes: bool
    dual_ip: bool
    role: str  # edge | bridge | exit | panel


@dataclass(frozen=True)
class TunedProfile:
    gomemlimit_mib: int
    zram_percent: int
    nf_conntrack_max: int
    somaxconn: int
    rp_filter: int
    haproxy_nbthread: int
    haproxy_maxconn: int
    haproxy_pool_max_conn: int


def compute_tuned_profile(spec: HardwareSpec) -> TunedProfile:
    """Compute safe, high-throughput kernel/HAProxy/Go limits from real hardware."""
    vcpu = max(1, int(spec.vcpu))
    ram_mb = max(512, int(spec.ram_mb))

    # Reserve RAM for OS/panel/monitoring when role == panel
    if spec.role == "panel":
        gomemlimit = max(500, min(1500, int(ram_mb * 0.22)))
    elif spec.role == "exit":
        gomemlimit = max(500, min(2800, int(ram_mb * 0.55)))
    else:
        gomemlimit = max(350, min(1200, int(ram_mb * 0.40)))

    # Conntrack scales with RAM (~300 bytes/entry; keep <= 4% of RAM)
    if ram_mb <= 1200:
        conntrack = 262144
    elif ram_mb <= 2500:
        conntrack = 524288
    elif ram_mb <= 5000:
        conntrack = 1048576
    else:
        conntrack = 2097152

    somaxconn = 8192 if ram_mb <= 2500 else 16384
    rp_filter = 2 if spec.dual_ip else 1
    nbthread = max(1, min(8, vcpu))
    maxconn = min(60000, max(10000, int(ram_mb * 16)))
    pool_max_conn = 64 if vcpu <= 2 else 128

    return TunedProfile(
        gomemlimit_mib=gomemlimit,
        zram_percent=50,
        nf_conntrack_max=conntrack,
        somaxconn=somaxconn,
        rp_filter=rp_filter,
        haproxy_nbthread=nbthread,
        haproxy_maxconn=maxconn,
        haproxy_pool_max_conn=pool_max_conn,
    )


def build_sysctl_conf(profile: TunedProfile) -> str:
    return f"""net.core.default_qdisc = fq
net.ipv4.tcp_congestion_control = bbr
net.core.somaxconn = {profile.somaxconn}
net.core.netdev_max_backlog = 16384
net.ipv4.tcp_max_syn_backlog = {profile.somaxconn}
net.ipv4.tcp_syncookies = 1
net.ipv4.tcp_syn_retries = 2
net.ipv4.tcp_synack_retries = 2
net.ipv4.tcp_retries2 = 8
net.ipv4.tcp_recovery = 3
net.ipv4.tcp_thin_linear_timeouts = 1
net.ipv4.tcp_slow_start_after_idle = 0
net.ipv4.tcp_mtu_probing = 1
net.ipv4.tcp_ecn = 2
net.ipv4.tcp_fin_timeout = 15
net.ipv4.tcp_tw_reuse = 1
net.ipv4.tcp_notsent_lowat = 131072
net.ipv4.ip_local_port_range = 10240 65535
net.mptcp.enabled = 0
net.ipv4.tcp_migrate_req = 0
net.ipv4.conf.all.rp_filter = {profile.rp_filter}
net.ipv4.conf.default.rp_filter = {profile.rp_filter}
net.ipv4.conf.all.accept_redirects = 0
net.ipv4.conf.default.accept_redirects = 0
net.ipv4.conf.all.send_redirects = 0
net.ipv4.conf.default.send_redirects = 0
net.ipv4.icmp_echo_ignore_broadcasts = 1
net.ipv4.icmp_echo_ignore_all = 1
net.ipv6.icmp.echo_ignore_all = 1
net.netfilter.nf_conntrack_max = {profile.nf_conntrack_max}
fs.file-max = 2097152
vm.swappiness = 80
kernel.panic = 10
kernel.softlockup_panic = 1
"""


def build_retune_script(profile: TunedProfile, role: str) -> str:
    """Return an OPSEC-neutral shell script that applies tuned kernel/system limits."""
    sysctl_body = build_sysctl_conf(profile)
    # Never mention forbidden terms when role in ('edge', 'bridge')
    return f"""set -euo pipefail
cat > /etc/sysctl.d/99-net-tuning.conf <<'EOF'
{sysctl_body}EOF
if [ -f /etc/ufw/sysctl.conf ]; then
  sed -i 's/^net\\/ipv4\\/icmp_echo_ignore_all=.*/net\\/ipv4\\/icmp_echo_ignore_all=1/' /etc/ufw/sysctl.conf
fi
sysctl --system >/dev/null 2>&1 || true
echo "SYSCTL_APPLIED conntrack={profile.nf_conntrack_max} somaxconn={profile.somaxconn} rp_filter={profile.rp_filter}"

if [ -f /etc/default/zramswap ]; then
  cat > /etc/default/zramswap <<'EOF'
ALGO=zstd
PERCENT={profile.zram_percent}
PRIORITY=100
EOF
  systemctl restart zramswap 2>/dev/null || true
  echo "ZRAM_APPLIED {profile.zram_percent}%"
fi

mkdir -p /etc/systemd/journald.conf.d
cat > /etc/systemd/journald.conf.d/99-limit.conf <<'EOF'
[Journal]
SystemMaxUse=50M
RuntimeMaxUse=30M
EOF
systemctl restart systemd-journald 2>/dev/null || true
systemctl enable --now systemd-oomd 2>/dev/null || true
echo "RETUNE_DONE gomemlimit={profile.gomemlimit_mib}MiB maxconn={profile.haproxy_maxconn} nbthread={profile.haproxy_nbthread}"
"""
