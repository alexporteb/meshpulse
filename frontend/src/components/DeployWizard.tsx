import { useEffect, useRef, useState } from 'react';
import {
  Rocket,
  ArrowLeftRight,
  Server,
  Radio,
  Shield,
  LayoutDashboard,
  Terminal,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  KeyRound,
  Plus,
  Trash2,
} from 'lucide-react';
import { api, NodeRole, NodeTelemetry, SSHKeyItem, subscribeJobLogs } from '../api';

interface DeployWizardProps {
  nodes: NodeTelemetry[];
  onRefresh: () => void;
}

const ROLES: Array<{
  id: NodeRole;
  title: string;
  subtitle: string;
  accent: string;
  icon: typeof Server;
  exampleDomain: string;
}> = [
  {
    id: 'exit',
    title: 'EU Exit',
    subtitle: 'Public egress node (TLS 1.3 h2, Xray/core)',
    accent: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300',
    icon: Server,
    exampleDomain: 'exit-01.example.com',
  },
  {
    id: 'bridge',
    title: 'RU L7 Bridge',
    subtitle: 'Low-latency L7 HTTP/2 relay & multiplexer',
    accent: 'border-cyan-500/40 bg-cyan-500/10 text-cyan-300',
    icon: Radio,
    exampleDomain: 'bridge-01.example.com',
  },
  {
    id: 'edge',
    title: 'RU Whitelist Edge',
    subtitle: 'SNI-clean ingress fronting RU traffic',
    accent: 'border-violet-500/40 bg-violet-500/10 text-violet-300',
    icon: Shield,
    exampleDomain: 'edge-01.example.com',
  },
  {
    id: 'panel',
    title: 'Panel',
    subtitle: 'Control plane / subscription endpoint',
    accent: 'border-amber-500/40 bg-amber-500/10 text-amber-300',
    icon: LayoutDashboard,
    exampleDomain: 'panel.example.com',
  },
];

export function DeployWizard({ nodes, onRefresh }: DeployWizardProps) {
  const [mode, setMode] = useState<'deploy' | 'replace'>('deploy');

  // Deploy state
  const [role, setRole] = useState<NodeRole>('exit');
  const [name, setName] = useState('');
  const [ip, setIp] = useState('');
  const [egressIp, setEgressIp] = useState('');
  const [domain, setDomain] = useState('');
  const [sshPort, setSshPort] = useState('22');
  const [rootPassword, setRootPassword] = useState('');

  // Replace state
  const [oldNodeId, setOldNodeId] = useState('');
  const [newIp, setNewIp] = useState('');
  const [newEgressIp, setNewEgressIp] = useState('');
  const [newDomain, setNewDomain] = useState('');

  // SSH Keys Manager state
  const [sshKeys, setSshKeys] = useState<SSHKeyItem[]>([]);
  const [newKeyName, setNewKeyName] = useState('');
  const [newKeyPub, setNewKeyPub] = useState('');
  const [keyBusy, setKeyBusy] = useState(false);
  const [keyError, setKeyError] = useState<string | null>(null);

  // Live terminal log state
  const [jobId, setJobId] = useState<string | null>(null);
  const [jobStatus, setJobStatus] = useState<'idle' | 'running' | 'ok' | 'error'>('idle');
  const [logs, setLogs] = useState<Array<{ kind: 'log' | 'error' | 'done'; text: string }>>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const logEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api.sshKeys()
      .then((res) => setSshKeys(res.keys || []))
      .catch(() => {});
  }, []);

  async function handleAddSshKey(e: React.FormEvent) {
    e.preventDefault();
    setKeyError(null);
    if (!newKeyName.trim() || !newKeyPub.trim()) {
      setKeyError('Enter both a key label and an SSH public key.');
      return;
    }
    setKeyBusy(true);
    try {
      const res = await api.createSshKey(newKeyName.trim(), newKeyPub.trim());
      setSshKeys((prev) => [res.key, ...prev]);
      setNewKeyName('');
      setNewKeyPub('');
    } catch (err) {
      setKeyError(err instanceof Error ? err.message : 'Failed to save SSH key.');
    } finally {
      setKeyBusy(false);
    }
  }

  async function handleDeleteSshKey(id: string) {
    setKeyError(null);
    try {
      await api.deleteSshKey(id);
      setSshKeys((prev) => prev.filter((k) => k.id !== id));
    } catch (err) {
      setKeyError(err instanceof Error ? err.message : 'Failed to delete SSH key.');
    }
  }

  useEffect(() => {
    if (!oldNodeId && nodes.length > 0) {
      setOldNodeId(nodes[0].id);
    }
  }, [nodes, oldNodeId]);

  useEffect(() => {
    if (!jobId) return;
    setJobStatus('running');
    setLogs([{ kind: 'log', text: `[job:${jobId}] Stream opened. Waiting for runner output...` }]);

    const unsub = subscribeJobLogs(
      jobId,
      (msg) => {
        if (msg.type === 'log' && msg.line !== undefined) {
          setLogs((prev) => [...prev, { kind: 'log', text: msg.line! }]);
        } else if (msg.type === 'error') {
          setLogs((prev) => [
            ...prev,
            { kind: 'error', text: msg.line || 'Deployment error.' },
          ]);
          setJobStatus('error');
        } else if (msg.type === 'done') {
          const ok = msg.ok !== false;
          setLogs((prev) => [
            ...prev,
            {
              kind: ok ? 'done' : 'error',
              text: msg.line || (ok ? '✓ Completed successfully.' : '✗ Finished with errors.'),
            },
          ]);
          setJobStatus(ok ? 'ok' : 'error');
          if (ok) onRefresh();
        }
      },
      () => {
        setJobStatus((prev) => (prev === 'running' ? 'ok' : prev));
      }
    );
    return unsub;
  }, [jobId]);

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [logs]);

  async function handleDeploy(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!name.trim() || !ip.trim() || !domain.trim()) {
      setError('Name, IP, and domain are required.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.deployRun({
        role,
        name: name.trim(),
        ip: ip.trim(),
        egress_ip: egressIp.trim() || undefined,
        domain: domain.trim(),
        ssh_port: Number(sshPort) || 22,
        root_password: rootPassword || undefined,
      });
      setJobId(res.job_id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start deploy job.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleReplace(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!oldNodeId || !newIp.trim() || !newDomain.trim()) {
      setError('Select a target node and enter the new IP and domain.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.deployReplace({
        old_node_id: oldNodeId,
        new_ip: newIp.trim(),
        new_egress_ip: newEgressIp.trim() || undefined,
        new_domain: newDomain.trim(),
        ssh_port: Number(sshPort) || 22,
        root_password: rootPassword || undefined,
      });
      setJobId(res.job_id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start replace job.');
    } finally {
      setSubmitting(false);
    }
  }

  const activeRole = ROLES.find((r) => r.id === role) || ROLES[0];

  return (
    <div className="grid gap-5 xl:grid-cols-[1.15fr_1fr]">
      {/* Left: Wizard Form */}
      <div className="space-y-4">
        <div className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#0D1220] p-1 w-fit">
          <button
            onClick={() => setMode('deploy')}
            className={`flex items-center gap-2 rounded-lg px-4 py-1.5 text-xs font-medium transition ${
              mode === 'deploy'
                ? 'bg-cyan-500/15 text-cyan-300'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Rocket className="h-3.5 w-3.5" />
            Deploy Node
          </button>
          <button
            onClick={() => setMode('replace')}
            className={`flex items-center gap-2 rounded-lg px-4 py-1.5 text-xs font-medium transition ${
              mode === 'replace'
                ? 'bg-violet-500/15 text-violet-300'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <ArrowLeftRight className="h-3.5 w-3.5" />
            Replace Node
          </button>
        </div>

        <div className="glass-card rounded-2xl p-5">
          {mode === 'deploy' ? (
            <form onSubmit={handleDeploy} className="space-y-5">
              <div>
                <h2 className="text-sm font-semibold text-white">1. Select Node Role</h2>
                <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
                  {ROLES.map((r) => {
                    const Icon = r.icon;
                    const selected = role === r.id;
                    return (
                      <button
                        type="button"
                        key={r.id}
                        onClick={() => setRole(r.id)}
                        className={`rounded-xl border p-3.5 text-left transition ${
                          selected
                            ? `${r.accent} ring-1 ring-white/15`
                            : 'border-white/10 bg-[#070A12]/70 text-slate-300 hover:border-white/20 hover:bg-white/[0.03]'
                        }`}
                      >
                        <div className="flex items-center gap-2 font-medium text-xs">
                          <Icon className="h-4 w-4" />
                          {r.title}
                        </div>
                        <p className="mt-1.5 text-[11px] leading-relaxed text-slate-400">
                          {r.subtitle}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-3 border-t border-white/10 pt-4">
                <h2 className="text-sm font-semibold text-white">2. Connection Details</h2>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs text-slate-300">Node Name</label>
                    <input
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder={`${role}-01`}
                      className="w-full rounded-xl border border-white/10 bg-[#070A12] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-600 focus:border-cyan-500/60 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs text-slate-300">Domain (SNI / TLS)</label>
                    <input
                      value={domain}
                      onChange={(e) => setDomain(e.target.value)}
                      placeholder={activeRole.exampleDomain}
                      className="w-full rounded-xl border border-white/10 bg-[#070A12] px-3 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-cyan-500/60 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs text-slate-300">Primary IP</label>
                    <input
                      value={ip}
                      onChange={(e) => setIp(e.target.value)}
                      placeholder="203.0.113.10"
                      className="w-full rounded-xl border border-white/10 bg-[#070A12] px-3 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-cyan-500/60 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs text-slate-300">
                      Egress IP <span className="text-slate-500">(optional dual-IP)</span>
                    </label>
                    <input
                      value={egressIp}
                      onChange={(e) => setEgressIp(e.target.value)}
                      placeholder="198.51.100.20"
                      className="w-full rounded-xl border border-white/10 bg-[#070A12] px-3 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-cyan-500/60 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs text-slate-300">SSH Port</label>
                    <input
                      type="number"
                      min={1}
                      max={65535}
                      value={sshPort}
                      onChange={(e) => setSshPort(e.target.value)}
                      placeholder="22"
                      className="w-full rounded-xl border border-white/10 bg-[#070A12] px-3 py-2 font-mono text-xs text-slate-100 focus:border-cyan-500/60 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs text-slate-300">
                      Root Password <span className="text-slate-500">(auto-hardens SSH)</span>
                    </label>
                    <input
                      type="password"
                      value={rootPassword}
                      onChange={(e) => setRootPassword(e.target.value)}
                      placeholder="Paste root password"
                      className="w-full rounded-xl border border-white/10 bg-[#070A12] px-3 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-cyan-500/60 focus:outline-none"
                    />
                  </div>
                </div>
                <p className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 px-3 py-2 text-[11px] leading-relaxed text-emerald-300/90">
                  Password-only onboarding: MeshPulse installs its runner key + all saved SSH keys below, picks a random high SSH port (20000–54999), disables password login, closes port 22, and enables fail2ban.
                </p>
              </div>

              {error && (
                <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-300">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-cyan-500 px-4 py-2.5 text-xs font-semibold text-[#070A12] shadow-lg shadow-cyan-500/20 transition hover:bg-cyan-400 disabled:opacity-60"
              >
                {submitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Rocket className="h-4 w-4" />
                )}
                Deploy {activeRole.title}
              </button>
            </form>
          ) : (
            <form onSubmit={handleReplace} className="space-y-4">
              <div>
                <h2 className="text-sm font-semibold text-white">Hot-Replace Existing Node</h2>
                <p className="mt-1 text-xs text-slate-400">
                  Provision a clean replacement host and migrate role configuration from the old node.
                </p>
              </div>

              <div>
                <label className="mb-1 block text-xs text-slate-300">Node to Replace</label>
                <select
                  value={oldNodeId}
                  onChange={(e) => setOldNodeId(e.target.value)}
                  className="w-full rounded-xl border border-white/10 bg-[#070A12] px-3 py-2 text-xs text-slate-100 focus:border-violet-500/60 focus:outline-none"
                >
                  {nodes.length === 0 && <option value="">No nodes available</option>}
                  {nodes.map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.name} ({n.role.toUpperCase()} · {n.ip})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs text-slate-300">New Primary IP</label>
                  <input
                    value={newIp}
                    onChange={(e) => setNewIp(e.target.value)}
                    placeholder="198.51.100.42"
                    className="w-full rounded-xl border border-white/10 bg-[#070A12] px-3 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-violet-500/60 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-slate-300">
                    New Egress IP <span className="text-slate-500">(optional)</span>
                  </label>
                  <input
                    value={newEgressIp}
                    onChange={(e) => setNewEgressIp(e.target.value)}
                    placeholder="192.0.2.42"
                    className="w-full rounded-xl border border-white/10 bg-[#070A12] px-3 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-violet-500/60 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-slate-300">New Domain</label>
                  <input
                    value={newDomain}
                    onChange={(e) => setNewDomain(e.target.value)}
                    placeholder="exit-02.example.com"
                    className="w-full rounded-xl border border-white/10 bg-[#070A12] px-3 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-violet-500/60 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-slate-300">SSH Port</label>
                  <input
                    type="number"
                    min={1}
                    max={65535}
                    value={sshPort}
                    onChange={(e) => setSshPort(e.target.value)}
                    className="w-full rounded-xl border border-white/10 bg-[#070A12] px-3 py-2 font-mono text-xs text-slate-100 focus:border-violet-500/60 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs text-slate-300">
                  Root Password <span className="text-slate-500">(optional)</span>
                </label>
                <input
                  type="password"
                  value={rootPassword}
                  onChange={(e) => setRootPassword(e.target.value)}
                  placeholder="Or use SSH key"
                  className="w-full rounded-xl border border-white/10 bg-[#070A12] px-3 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-violet-500/60 focus:outline-none"
                />
              </div>

              {error && (
                <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-300">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting || nodes.length === 0}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-violet-500 px-4 py-2.5 text-xs font-semibold text-white shadow-lg shadow-violet-500/20 transition hover:bg-violet-400 disabled:opacity-50"
              >
                {submitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <ArrowLeftRight className="h-4 w-4" />
                )}
                Start Node Replacement
              </button>
            </form>
          )}
        </div>

        {/* Saved SSH Public Keys */}
        <div className="glass-card rounded-2xl p-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-cyan-400" />
              <h2 className="text-sm font-semibold text-white">SSH Public Keys</h2>
            </div>
            <span className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] font-medium text-slate-300">
              {sshKeys.length} saved
            </span>
          </div>
          <p className="mt-1 text-[11px] text-slate-400">
            Automatically added to <code className="text-slate-300">/root/.ssh/authorized_keys</code> during password-based deploy/replace.
          </p>

          <form onSubmit={handleAddSshKey} className="mt-3 space-y-2.5">
            <div className="grid gap-2 sm:grid-cols-[160px_1fr_auto]">
              <input
                value={newKeyName}
                onChange={(e) => setNewKeyName(e.target.value)}
                placeholder="Label (e.g. laptop)"
                className="rounded-xl border border-white/10 bg-[#070A12] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-600 focus:border-cyan-500/60 focus:outline-none"
              />
              <input
                value={newKeyPub}
                onChange={(e) => setNewKeyPub(e.target.value)}
                placeholder="ssh-ed25519 AAAAC3NzaC1l..."
                className="rounded-xl border border-white/10 bg-[#070A12] px-3 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-cyan-500/60 focus:outline-none"
              />
              <button
                type="submit"
                disabled={keyBusy}
                className="flex items-center justify-center gap-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/15 px-3.5 py-2 text-xs font-medium text-cyan-300 transition hover:bg-cyan-500/25 disabled:opacity-50"
              >
                {keyBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                Add
              </button>
            </div>
            {keyError && (
              <div className="text-[11px] text-rose-400">{keyError}</div>
            )}
          </form>

          {sshKeys.length > 0 && (
            <div className="mt-3 space-y-2">
              {sshKeys.map((k) => (
                <div
                  key={k.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#070A12]/80 px-3 py-2"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-slate-200">{k.name}</div>
                    <div className="truncate font-mono text-[10px] text-slate-500">
                      {k.public_key}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDeleteSshKey(k.id)}
                    className="shrink-0 rounded-lg border border-white/10 p-1.5 text-slate-400 transition hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-300"
                    title="Delete key"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Right: Live Streaming Terminal Log */}
      <div className="glass-card flex min-h-[420px] flex-col overflow-hidden rounded-2xl">
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
          <div className="flex items-center gap-2">
            <Terminal className="h-4 w-4 text-emerald-400" />
            <span className="text-xs font-medium text-slate-200">Deployment Console</span>
            {jobId && (
              <span className="rounded bg-white/5 px-2 py-0.5 font-mono text-[10px] text-slate-400">
                {jobId.slice(0, 12)}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 text-[11px]">
            {jobStatus === 'running' && (
              <span className="flex items-center gap-1.5 text-cyan-400">
                <Loader2 className="h-3 w-3 animate-spin" /> Running
              </span>
            )}
            {jobStatus === 'ok' && (
              <span className="flex items-center gap-1.5 text-emerald-400">
                <CheckCircle2 className="h-3 w-3" /> Success
              </span>
            )}
            {jobStatus === 'error' && (
              <span className="flex items-center gap-1.5 text-rose-400">
                <AlertTriangle className="h-3 w-3" /> Failed
              </span>
            )}
            {jobStatus === 'idle' && <span className="text-slate-500">Idle</span>}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto bg-[#05070D] p-4 font-mono text-xs leading-relaxed">
          {logs.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-slate-600">
              <Terminal className="h-7 w-7 opacity-50" />
              <p>Live WebSocket output will stream here once you launch a deploy or replace job.</p>
            </div>
          ) : (
            logs.map((line, i) => (
              <div
                key={i}
                className={
                  line.kind === 'error'
                    ? 'whitespace-pre-wrap text-rose-400'
                    : line.kind === 'done'
                      ? 'whitespace-pre-wrap font-semibold text-emerald-400'
                      : 'whitespace-pre-wrap text-slate-300'
                }
              >
                {line.text}
              </div>
            ))
          )}
          <div ref={logEndRef} />
        </div>
      </div>
    </div>
  );
}
