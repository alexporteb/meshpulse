import { useEffect, useState } from 'react';
import { History, Archive, RefreshCw, AlertTriangle } from 'lucide-react';
import { api, AuditItem, BackupItem } from '../api';

function formatTs(ts: string): string {
  try {
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return ts;
    return d.toLocaleString(undefined, {
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return ts;
  }
}

export function AuditLog() {
  const [items, setItems] = useState<AuditItem[]>([]);
  const [backups, setBackups] = useState<BackupItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<'events' | 'backups'>('events');

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const res = await api.audit();
      setItems(res.items || []);
      setBackups(res.backups || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load audit log.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 rounded-xl border border-white/10 bg-[#0D1220] p-1">
          <button
            onClick={() => setTab('events')}
            className={`flex items-center gap-2 rounded-lg px-3.5 py-1.5 text-xs font-medium transition ${
              tab === 'events'
                ? 'bg-cyan-500/15 text-cyan-300'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <History className="h-3.5 w-3.5" />
            Audit Events
            <span className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[10px]">
              {items.length}
            </span>
          </button>
          <button
            onClick={() => setTab('backups')}
            className={`flex items-center gap-2 rounded-lg px-3.5 py-1.5 text-xs font-medium transition ${
              tab === 'backups'
                ? 'bg-violet-500/15 text-violet-300'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Archive className="h-3.5 w-3.5" />
            Config Backups
            <span className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[10px]">
              {backups.length}
            </span>
          </button>
        </div>

        <button
          onClick={load}
          disabled={loading}
          className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-slate-300 transition hover:bg-white/10 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-300">
          <AlertTriangle className="h-4 w-4" />
          {error}
        </div>
      )}

      <div className="glass-card overflow-hidden rounded-2xl">
        {tab === 'events' ? (
          items.length === 0 ? (
            <div className="px-6 py-14 text-center text-xs text-slate-500">
              {loading ? 'Loading audit history...' : 'No audit events recorded yet.'}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-white/10 bg-white/[0.02] text-[11px] uppercase tracking-wider text-slate-400">
                    <th className="px-4 py-3 font-medium">Timestamp</th>
                    <th className="px-4 py-3 font-medium">Actor</th>
                    <th className="px-4 py-3 font-medium">Action</th>
                    <th className="px-4 py-3 font-medium">Target</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 font-medium">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {items.map((item) => {
                    const ok = /ok|success|done/i.test(item.status);
                    const bad = /err|fail|block/i.test(item.status);
                    return (
                      <tr key={item.id} className="transition hover:bg-white/[0.025]">
                        <td className="whitespace-nowrap px-4 py-3 font-mono text-[11px] text-slate-400">
                          {formatTs(item.ts)}
                        </td>
                        <td className="px-4 py-3 text-slate-300">{item.actor}</td>
                        <td className="px-4 py-3 font-mono text-cyan-300">{item.action}</td>
                        <td className="px-4 py-3 font-mono text-slate-200">{item.target}</td>
                        <td className="px-4 py-3">
                          <span
                            className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-medium ${
                              ok
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : bad
                                  ? 'bg-rose-500/15 text-rose-300'
                                  : 'bg-slate-500/15 text-slate-300'
                            }`}
                          >
                            {item.status}
                          </span>
                        </td>
                        <td className="max-w-md truncate px-4 py-3 text-slate-400" title={item.details}>
                          {item.details || '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )
        ) : backups.length === 0 ? (
          <div className="px-6 py-14 text-center text-xs text-slate-500">
            {loading ? 'Loading config backups...' : 'No configuration backups saved yet.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-white/10 bg-white/[0.02] text-[11px] uppercase tracking-wider text-slate-400">
                  <th className="px-4 py-3 font-medium">Created</th>
                  <th className="px-4 py-3 font-medium">Node</th>
                  <th className="px-4 py-3 font-medium">Backup ID</th>
                  <th className="px-4 py-3 font-medium">Summary</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {backups.map((b) => (
                  <tr key={b.id} className="transition hover:bg-white/[0.025]">
                    <td className="whitespace-nowrap px-4 py-3 font-mono text-[11px] text-slate-400">
                      {formatTs(b.created_at)}
                    </td>
                    <td className="px-4 py-3 font-medium text-slate-100">{b.node_name}</td>
                    <td className="px-4 py-3 font-mono text-[11px] text-violet-300">{b.id}</td>
                    <td className="px-4 py-3 text-slate-400">{b.summary}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
