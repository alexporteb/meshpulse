import { useState } from 'react';
import {
  ShieldCheck,
  Search,
  Loader2,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Globe,
  Activity,
} from 'lucide-react';
import { api, PreFlightResult, PreFlightVerdict } from '../api';

const VERDICT_META: Record<
  PreFlightVerdict,
  { label: string; badge: string; dot: string }
> = {
  front: {
    label: 'FRONT READY',
    badge: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    dot: 'bg-emerald-400',
  },
  egress: {
    label: 'EGRESS ONLY',
    badge: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30',
    dot: 'bg-cyan-400',
  },
  dirty: {
    label: 'DIRTY / SPAM',
    badge: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    dot: 'bg-amber-400',
  },
  blocked: {
    label: 'RU BLOCKED',
    badge: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
    dot: 'bg-rose-400',
  },
  dead: {
    label: 'DEAD / UNREACHABLE',
    badge: 'bg-slate-500/15 text-slate-300 border-slate-500/30',
    dot: 'bg-slate-400',
  },
};

function rttColor(ms: number | null): string {
  if (ms === null || ms === undefined) return 'text-slate-500';
  if (ms < 45) return 'text-emerald-400';
  if (ms <= 90) return 'text-amber-400';
  return 'text-rose-400';
}

export function PreFlightPanel() {
  const [ipText, setIpText] = useState('203.0.113.10\n198.51.100.20');
  const [sshPort, setSshPort] = useState('22');
  const [rootPassword, setRootPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<PreFlightResult[]>([]);

  async function handleRun(e: React.FormEvent) {
    e.preventDefault();
    const ips = ipText
      .split(/[\s,;]+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 3);

    if (ips.length === 0) {
      setError('Enter 1 to 3 IPv4 addresses to probe.');
      return;
    }

    setError(null);
    setLoading(true);
    try {
      const payload: { ips: string[]; ssh_port?: number; root_password?: string } = { ips };
      const parsedPort = Number(sshPort);
      if (Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535) {
        payload.ssh_port = parsedPort;
      }
      if (rootPassword.trim()) {
        payload.root_password = rootPassword;
      }
      const res = await api.preflightCheck(payload);
      setResults(res.results || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Pre-flight check failed.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="glass-card rounded-2xl p-5">
        <div className="mb-4 flex items-start justify-between gap-4">
          <div>
            <h2 className="flex items-center gap-2 text-base font-semibold text-white">
              <ShieldCheck className="h-5 w-5 text-cyan-400" />
              Pre-Flight IP Screening
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              Screen 1–3 candidate IPs for GeoIP/ASN, inbound SYN spam, clean egress, and RU SPB/MSK/EU TLS 1.3 reachability before deploying.
            </p>
          </div>
          <span className="rounded-full border border-cyan-500/20 bg-cyan-500/10 px-2.5 py-1 font-mono text-[11px] text-cyan-300">
            max 3 IPs / batch
          </span>
        </div>

        <form onSubmit={handleRun} className="grid gap-4 lg:grid-cols-[1fr_140px_220px_auto] lg:items-end">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-300">
              Candidate IPs (one per line)
            </label>
            <textarea
              rows={3}
              value={ipText}
              onChange={(e) => setIpText(e.target.value)}
              placeholder={'203.0.113.10\n198.51.100.20\n192.0.2.30'}
              className="w-full rounded-xl border border-white/10 bg-[#070A12] px-3.5 py-2.5 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-cyan-500/60 focus:outline-none focus:ring-1 focus:ring-cyan-500/40"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-300">
              SSH Port <span className="text-slate-500">(opt)</span>
            </label>
            <input
              type="number"
              min={1}
              max={65535}
              value={sshPort}
              onChange={(e) => setSshPort(e.target.value)}
              placeholder="22"
              className="w-full rounded-xl border border-white/10 bg-[#070A12] px-3 py-2.5 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-cyan-500/60 focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-300">
              Root Password <span className="text-slate-500">(opt)</span>
            </label>
            <input
              type="password"
              value={rootPassword}
              onChange={(e) => setRootPassword(e.target.value)}
              placeholder="For egress / SYN probe"
              className="w-full rounded-xl border border-white/10 bg-[#070A12] px-3 py-2.5 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-cyan-500/60 focus:outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="flex h-[42px] items-center justify-center gap-2 rounded-xl bg-cyan-500 px-5 text-xs font-semibold text-[#070A12] shadow-lg shadow-cyan-500/20 transition hover:bg-cyan-400 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {loading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Probing...
              </>
            ) : (
              <>
                <Search className="h-4 w-4" />
                Run Screening
              </>
            )}
          </button>
        </form>

        {error && (
          <div className="mt-4 flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            {error}
          </div>
        )}
      </div>

      {/* Results Table */}
      <div className="glass-card overflow-hidden rounded-2xl">
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-3.5">
          <div className="flex items-center gap-2 text-sm font-medium text-slate-200">
            <Activity className="h-4 w-4 text-emerald-400" />
            Screening Results
          </div>
          {results.length > 0 && (
            <span className="font-mono text-xs text-slate-400">
              {results.length} host{results.length === 1 ? '' : 's'} checked
            </span>
          )}
        </div>

        {results.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 px-6 py-14 text-center">
            <Globe className="h-8 w-8 text-slate-600" />
            <p className="text-sm text-slate-400">No screening results yet</p>
            <p className="max-w-sm text-xs text-slate-500">
              Paste 1–3 candidate server IPs above and run screening to inspect traffic-light suitability verdicts.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-white/10 bg-white/[0.02] text-[11px] uppercase tracking-wider text-slate-400">
                  <th className="px-4 py-3 font-medium">IP / Egress</th>
                  <th className="px-4 py-3 font-medium">Geo / ASN</th>
                  <th className="px-4 py-3 font-medium">SYN Spam (3s)</th>
                  <th className="px-4 py-3 font-medium">Egress</th>
                  <th className="px-4 py-3 font-medium">RU TCP / TLS 1.3</th>
                  <th className="px-4 py-3 font-medium">RTT (SPB / MSK / EU)</th>
                  <th className="px-4 py-3 font-medium">Verdict</th>
                  <th className="px-4 py-3 font-medium">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {results.map((row) => {
                  const meta = VERDICT_META[row.verdict] || VERDICT_META.dead;
                  return (
                    <tr key={row.ip} className="transition hover:bg-white/[0.025]">
                      <td className="px-4 py-3.5 font-mono">
                        <div className="font-medium text-slate-100">{row.ip}</div>
                        {row.egress_ip && row.egress_ip !== row.ip && (
                          <div className="mt-0.5 text-[11px] text-slate-500">
                            out: {row.egress_ip}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="text-slate-200">{row.geo || '—'}</div>
                        <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                          {row.asn || '—'}
                        </div>
                      </td>
                      <td className="px-4 py-3.5 font-mono">
                        <span
                          className={
                            row.spam_syn_3s > 15
                              ? 'text-rose-400'
                              : row.spam_syn_3s > 5
                                ? 'text-amber-400'
                                : 'text-emerald-400'
                          }
                        >
                          {row.spam_syn_3s} pkts
                        </span>
                      </td>
                      <td className="px-4 py-3.5">
                        {row.egress_ok ? (
                          <span className="inline-flex items-center gap-1 text-emerald-400">
                            <CheckCircle2 className="h-3.5 w-3.5" /> Clean
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-rose-400">
                            <XCircle className="h-3.5 w-3.5" /> Fail
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="flex items-center gap-2 font-mono text-[11px]">
                          <span
                            className={`rounded px-1.5 py-0.5 ${
                              row.ru_tcp_ok
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : 'bg-rose-500/15 text-rose-300'
                            }`}
                          >
                            TCP {row.ru_tcp_ok ? 'OK' : 'DROP'}
                          </span>
                          <span
                            className={`rounded px-1.5 py-0.5 ${
                              row.ru_tls_ok
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : 'bg-rose-500/15 text-rose-300'
                            }`}
                          >
                            TLS1.3 {row.ru_tls_ok ? 'OK' : 'FAIL'}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-3.5 font-mono text-[11px]">
                        <span className={rttColor(row.rtt_spb_ms)}>
                          {row.rtt_spb_ms != null ? `${row.rtt_spb_ms}ms` : '—'}
                        </span>
                        <span className="mx-1 text-slate-600">/</span>
                        <span className={rttColor(row.rtt_msk_ms)}>
                          {row.rtt_msk_ms != null ? `${row.rtt_msk_ms}ms` : '—'}
                        </span>
                        <span className="mx-1 text-slate-600">/</span>
                        <span className={rttColor(row.rtt_eu_ms)}>
                          {row.rtt_eu_ms != null ? `${row.rtt_eu_ms}ms` : '—'}
                        </span>
                      </td>
                      <td className="px-4 py-3.5">
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[10px] font-semibold tracking-wide ${meta.badge}`}
                        >
                          <span className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} />
                          {meta.label}
                        </span>
                      </td>
                      <td className="max-w-xs px-4 py-3.5 text-slate-400">
                        {row.notes || '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
