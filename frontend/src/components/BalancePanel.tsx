import { useEffect, useState } from 'react';
import {
  Sliders,
  Zap,
  RotateCcw,
  ShieldAlert,
  Save,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  ArrowUpCircle,
} from 'lucide-react';
import { api, NodeTelemetry } from '../api';

interface BalancePanelProps {
  nodes: NodeTelemetry[];
  onRefresh: () => void;
  onStartJob: (jobId: string, title: string) => void;
}

interface DraftState {
  weight: number;
  is_backup: boolean;
  is_disabled: boolean;
}

export function BalancePanel({ nodes, onRefresh, onStartJob }: BalancePanelProps) {
  const [drafts, setDrafts] = useState<Record<string, DraftState>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [upgradeOs, setUpgradeOs] = useState(false);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    const next: Record<string, DraftState> = {};
    for (const n of nodes) {
      next[n.id] = {
        weight: n.weight ?? 100,
        is_backup: Boolean(n.is_backup),
        is_disabled: Boolean(n.is_disabled),
      };
    }
    setDrafts(next);
  }, [nodes]);

  function notify(kind: 'ok' | 'err', text: string) {
    setToast({ kind, text });
    window.setTimeout(() => setToast(null), 4000);
  }

  function updateDraft(id: string, patch: Partial<DraftState>) {
    setDrafts((prev) => ({
      ...prev,
      [id]: { ...(prev[id] || { weight: 100, is_backup: false, is_disabled: false }), ...patch },
    }));
  }

  async function saveBalance(node: NodeTelemetry) {
    const d = drafts[node.id];
    if (!d) return;
    setBusyId(node.id);
    try {
      const res = await api.balanceNode(node.id, d);
      notify(
        'ok',
        `Saved balance for ${node.name}${res.backup_id ? ` (backup ${res.backup_id.slice(0, 8)})` : ''}.`
      );
      onRefresh();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Balance update failed.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleQuarantine(node: NodeTelemetry, days: 3 | 5) {
    setBusyId(node.id);
    try {
      await api.quarantineNode(node.id, days);
      notify('ok', `${node.name} quarantined for ${days} days.`);
      onRefresh();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Quarantine failed.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleRollback(node: NodeTelemetry) {
    setBusyId(node.id);
    try {
      await api.rollbackNode(node.id);
      notify('ok', `Rolled back ${node.name} to latest config backup.`);
      onRefresh();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Rollback failed.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleRetune(node: NodeTelemetry) {
    setBusyId(node.id);
    try {
      const res = await api.retuneNode(node.id);
      onStartJob(res.job_id, `Hardware Re-Tune — ${node.name}`);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Re-Tune failed.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleUpdate(node: NodeTelemetry) {
    setBusyId(node.id);
    try {
      const res = await api.updateNode(node.id, upgradeOs);
      onStartJob(res.job_id, `Update Node${upgradeOs ? ' + Upgrade OS' : ''} — ${node.name}`);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Node update failed.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-base font-semibold text-white">
            <Sliders className="h-5 w-5 text-cyan-400" />
            Load Balance &amp; Lifecycle
          </h2>
          <p className="mt-0.5 text-xs text-slate-400">
            Adjust weights, toggle Active / Backup / Drain modes, quarantine degraded IPs, run hardware-aware auto-tuning, or roll back safely.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-white/10 bg-[#0D1220] px-3 py-1.5 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={upgradeOs}
              onChange={(e) => setUpgradeOs(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-white/20 bg-[#070A12] accent-violet-500"
            />
            Upgrade OS on Update
          </label>
          <button
            onClick={onRefresh}
            className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-slate-300 transition hover:bg-white/10"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Sync State
          </button>
        </div>
      </div>

      {toast && (
        <div
          className={`flex items-center gap-2 rounded-xl border px-4 py-2.5 text-xs ${
            toast.kind === 'ok'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
              : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
          }`}
        >
          {toast.kind === 'ok' ? (
            <CheckCircle2 className="h-4 w-4" />
          ) : (
            <AlertTriangle className="h-4 w-4" />
          )}
          {toast.text}
        </div>
      )}

      <div className="glass-card overflow-hidden rounded-2xl">
        {nodes.length === 0 ? (
          <div className="px-6 py-14 text-center text-xs text-slate-500">
            No nodes registered yet. Deploy or add a node to manage balancing.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-white/10 bg-white/[0.02] text-[11px] uppercase tracking-wider text-slate-400">
                  <th className="px-4 py-3 font-medium">Node</th>
                  <th className="px-4 py-3 font-medium">Role / Status</th>
                  <th className="px-4 py-3 font-medium">Users</th>
                  <th className="px-4 py-3 font-medium">Weight</th>
                  <th className="px-4 py-3 font-medium">Mode</th>
                  <th className="px-4 py-3 font-medium">Quick Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {nodes.map((node) => {
                  const d = drafts[node.id] || {
                    weight: node.weight ?? 100,
                    is_backup: Boolean(node.is_backup),
                    is_disabled: Boolean(node.is_disabled),
                  };
                  const changed =
                    d.weight !== node.weight ||
                    d.is_backup !== node.is_backup ||
                    d.is_disabled !== node.is_disabled;
                  const busy = busyId === node.id;

                  return (
                    <tr key={node.id} className="transition hover:bg-white/[0.025]">
                      <td className="px-4 py-3.5">
                        <div className="font-medium text-slate-100">{node.name}</div>
                        <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                          {node.ip}
                          {node.domain ? ` · ${node.domain}` : ''}
                        </div>
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[10px] uppercase text-slate-300">
                            {node.role}
                          </span>
                          <span
                            className={`rounded-full px-2 py-0.5 font-mono text-[10px] ${
                              node.status === 'online'
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : node.status === 'degraded'
                                  ? 'bg-amber-500/15 text-amber-300'
                                  : 'bg-rose-500/15 text-rose-300'
                            }`}
                          >
                            {node.status}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-3.5 font-mono text-slate-200">
                        {node.online_users}
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="flex min-w-[150px] items-center gap-2.5">
                          <input
                            type="range"
                            min={0}
                            max={200}
                            step={5}
                            value={d.weight}
                            onChange={(e) =>
                              updateDraft(node.id, { weight: Number(e.target.value) })
                            }
                            className="mp-slider w-24"
                          />
                          <span className="w-8 font-mono text-xs text-cyan-300">
                            {d.weight}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="inline-flex rounded-lg border border-white/10 bg-[#070A12] p-0.5">
                          <button
                            onClick={() =>
                              updateDraft(node.id, { is_backup: false, is_disabled: false })
                            }
                            className={`rounded-md px-2 py-1 text-[10px] font-medium transition ${
                              !d.is_backup && !d.is_disabled
                                ? 'bg-emerald-500/20 text-emerald-300'
                                : 'text-slate-400 hover:text-slate-200'
                            }`}
                          >
                            Active
                          </button>
                          <button
                            onClick={() =>
                              updateDraft(node.id, { is_backup: true, is_disabled: false })
                            }
                            className={`rounded-md px-2 py-1 text-[10px] font-medium transition ${
                              d.is_backup && !d.is_disabled
                                ? 'bg-violet-500/20 text-violet-300'
                                : 'text-slate-400 hover:text-slate-200'
                            }`}
                          >
                            Backup
                          </button>
                          <button
                            onClick={() => updateDraft(node.id, { is_disabled: true })}
                            className={`rounded-md px-2 py-1 text-[10px] font-medium transition ${
                              d.is_disabled
                                ? 'bg-amber-500/20 text-amber-300'
                                : 'text-slate-400 hover:text-slate-200'
                            }`}
                          >
                            Drain
                          </button>
                        </div>
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            disabled={busy || !changed}
                            onClick={() => saveBalance(node)}
                            className="inline-flex items-center gap-1 rounded-lg bg-cyan-500 px-2.5 py-1 text-[11px] font-semibold text-[#070A12] transition hover:bg-cyan-400 disabled:cursor-not-allowed disabled:opacity-35"
                            title="Apply weight & mode changes"
                          >
                            <Save className="h-3 w-3" />
                            Save
                          </button>
                          <button
                            disabled={busy}
                            onClick={() => handleRetune(node)}
                            className="inline-flex items-center gap-1 rounded-lg border border-cyan-500/25 bg-cyan-500/10 px-2 py-1 text-[11px] text-cyan-300 transition hover:bg-cyan-500/20 disabled:opacity-40"
                            title="Hardware-aware auto-tuner (nproc/RAM/AES-NI/dual-IP)"
                          >
                            <Zap className="h-3 w-3" />
                            Re-Tune
                          </button>
                          <button
                            disabled={busy}
                            onClick={() => handleUpdate(node)}
                            className="inline-flex items-center gap-1 rounded-lg border border-violet-500/25 bg-violet-500/10 px-2 py-1 text-[11px] text-violet-300 transition hover:bg-violet-500/20 disabled:opacity-40"
                            title={`Update node${upgradeOs ? ' + Upgrade OS' : ''}`}
                          >
                            <ArrowUpCircle className="h-3 w-3" />
                            Update
                          </button>
                          <button
                            disabled={busy}
                            onClick={() => handleQuarantine(node, 3)}
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-500/25 bg-rose-500/10 px-2 py-1 text-[11px] text-rose-300 transition hover:bg-rose-500/20 disabled:opacity-40"
                            title="Quarantine node for 3 days"
                          >
                            <ShieldAlert className="h-3 w-3" />
                            3d
                          </button>
                          <button
                            disabled={busy}
                            onClick={() => handleRollback(node)}
                            className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2 py-1 text-[11px] text-slate-300 transition hover:bg-white/10 disabled:opacity-40"
                            title="Rollback to previous config backup"
                          >
                            <RotateCcw className="h-3 w-3" />
                            Rollback
                          </button>
                        </div>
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
