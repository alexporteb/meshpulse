import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  ShieldCheck,
  Rocket,
  Sliders,
  SlidersHorizontal,
  History,
  Users,
  AlertTriangle,
  Radio,
} from 'lucide-react';
import { api, HealthResponse, NodeTelemetry, TopologyEdge, TopologySummary } from './api';
import { TopologyMap } from './components/TopologyMap';
import { PreFlightPanel } from './components/PreFlightPanel';
import { DeployWizard } from './components/DeployWizard';
import { BalancePanel } from './components/BalancePanel';
import { VlessEditor } from './components/VlessEditor';
import { AuditLog } from './components/AuditLog';
import { LogStreamModal } from './components/LogStreamModal';

type ViewId = 'topology' | 'preflight' | 'deploy' | 'balance' | 'vless' | 'audit';

const NAV_ITEMS: Array<{ id: ViewId; label: string; icon: typeof Activity }> = [
  { id: 'topology', label: 'Topology Map', icon: Activity },
  { id: 'preflight', label: 'Pre-Flight Check', icon: ShieldCheck },
  { id: 'deploy', label: 'Deploy & Replace', icon: Rocket },
  { id: 'balance', label: 'Balance & Tune', icon: Sliders },
  { id: 'vless', label: 'VLESS / XHTTP', icon: SlidersHorizontal },
  { id: 'audit', label: 'Audit & Backups', icon: History },
];

export default function App() {
  const [view, setView] = useState<ViewId>('topology');
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [nodes, setNodes] = useState<NodeTelemetry[]>([]);
  const [edges, setEdges] = useState<TopologyEdge[]>([]);
  const [summary, setSummary] = useState<TopologySummary>({
    total: 0,
    online: 0,
    degraded: 0,
    offline: 0,
    total_online_users: 0,
  });
  const [loading, setLoading] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [activeJob, setActiveJob] = useState<{ id: string; title: string } | null>(null);

  const fetchTopology = useCallback(async () => {
    setLoading(true);
    try {
      const [h, topo] = await Promise.all([
        api.health().catch(() => null),
        api.topology(),
      ]);
      if (h) setHealth(h);
      setNodes(topo.nodes || []);
      setEdges(topo.edges || []);
      setSummary(
        topo.summary || {
          total: topo.nodes?.length || 0,
          online: topo.nodes?.filter((n) => n.status === 'online').length || 0,
          degraded: topo.nodes?.filter((n) => n.status === 'degraded').length || 0,
          offline: topo.nodes?.filter((n) => n.status === 'offline' || n.status === 'quarantine').length || 0,
          total_online_users: topo.nodes?.reduce((s, n) => s + (n.online_users || 0), 0) || 0,
        }
      );
      setLastUpdated(new Date());
      setApiError(null);
    } catch (err) {
      setApiError(err instanceof Error ? err.message : 'Unable to reach MeshPulse API.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchTopology();
    const timer = window.setInterval(fetchTopology, 15000);
    return () => window.clearInterval(timer);
  }, [fetchTopology]);

  return (
    <div className="relative flex min-h-screen bg-[#070A12] text-slate-100">
      {/* Ambient background gradients */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute -left-32 -top-32 h-96 w-96 rounded-full bg-cyan-500/10 blur-[120px]" />
        <div className="absolute right-0 top-1/4 h-96 w-96 rounded-full bg-violet-500/10 blur-[120px]" />
        <div className="absolute bottom-0 left-1/3 h-80 w-80 rounded-full bg-emerald-500/5 blur-[120px]" />
      </div>

      {/* Compact Sidebar */}
      <aside className="relative z-10 hidden w-56 shrink-0 flex-col border-r border-white/10 bg-[#0A0E19]/90 backdrop-blur-xl md:flex">
        <div className="flex items-center gap-2.5 border-b border-white/10 px-5 py-4">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-400 to-violet-500 shadow-lg shadow-cyan-500/20">
            <Radio className="h-4 w-4 text-[#070A12]" />
          </div>
          <div>
            <div className="text-sm font-bold tracking-tight text-white">MeshPulse</div>
            <div className="font-mono text-[10px] text-slate-500">
              {health?.version ? `v${health.version}` : 'control plane'}
            </div>
          </div>
        </div>

        <nav className="flex-1 space-y-1 p-3">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = view === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setView(item.id)}
                className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-xs font-medium transition ${
                  active
                    ? 'border border-cyan-500/25 bg-cyan-500/10 text-cyan-300 shadow-sm shadow-cyan-500/10'
                    : 'border border-transparent text-slate-400 hover:bg-white/[0.04] hover:text-slate-100'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="border-t border-white/10 p-4 text-[11px]">
          <div className="flex items-center justify-between text-slate-400">
            <span>Panel link</span>
            <span
              className={`flex items-center gap-1.5 font-mono ${
                health?.panel_connected ? 'text-emerald-400' : 'text-amber-400'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  health?.panel_connected ? 'bg-emerald-400' : 'bg-amber-400'
                }`}
              />
              {health?.panel_connected ? 'connected' : 'offline'}
            </span>
          </div>
          <div className="mt-1.5 flex items-center justify-between text-slate-500">
            <span>Auto-sync</span>
            <span className="font-mono">15s</span>
          </div>
        </div>
      </aside>

      {/* Main Column */}
      <div className="relative z-10 flex min-w-0 flex-1 flex-col">
        {/* Top Bar */}
        <header className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 border-b border-white/10 bg-[#070A12]/80 px-5 py-3 backdrop-blur-xl">
          {/* Mobile nav pills */}
          <div className="flex items-center gap-2 overflow-x-auto md:hidden">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  onClick={() => setView(item.id)}
                  className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs whitespace-nowrap ${
                    view === item.id
                      ? 'bg-cyan-500/15 text-cyan-300'
                      : 'text-slate-400 hover:bg-white/5'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {item.label}
                </button>
              );
            })}
          </div>

          <div className="hidden text-xs font-medium text-slate-300 md:block">
            {NAV_ITEMS.find((n) => n.id === view)?.label}
          </div>

          {/* Live Summary Pills */}
          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
            <span className="flex items-center gap-1.5 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1 text-emerald-300">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              {summary.online} online
            </span>
            {summary.degraded > 0 && (
              <span className="flex items-center gap-1.5 rounded-full border border-amber-500/25 bg-amber-500/10 px-2.5 py-1 text-amber-300">
                <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
                {summary.degraded} degraded
              </span>
            )}
            <span className="flex items-center gap-1.5 rounded-full border border-rose-500/25 bg-rose-500/10 px-2.5 py-1 text-rose-300">
              <span className="h-1.5 w-1.5 rounded-full bg-rose-400" />
              {summary.offline} offline
            </span>
            <span className="flex items-center gap-1.5 rounded-full border border-cyan-500/25 bg-cyan-500/10 px-2.5 py-1 text-cyan-300">
              <Users className="h-3 w-3" />
              {summary.total_online_users} users
            </span>
          </div>
        </header>

        {/* Content */}
        <main className="mx-auto w-full max-w-[1400px] flex-1 p-5">
          {apiError && (
            <div className="mb-4 flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
              <span>API status: {apiError}</span>
            </div>
          )}

          {view === 'topology' && (
            <TopologyMap
              nodes={nodes}
              edges={edges}
              lastUpdated={lastUpdated}
              loading={loading}
              onRefresh={fetchTopology}
              onStartJob={(id, title) => setActiveJob({ id, title })}
            />
          )}
          {view === 'preflight' && <PreFlightPanel />}
          {view === 'deploy' && <DeployWizard nodes={nodes} onRefresh={fetchTopology} />}
          {view === 'balance' && (
            <BalancePanel
              nodes={nodes}
              onRefresh={fetchTopology}
              onStartJob={(id, title) => setActiveJob({ id, title })}
            />
          )}
          {view === 'vless' && <VlessEditor />}
          {view === 'audit' && <AuditLog />}
        </main>
      </div>

      {/* Shared WebSocket log modal for Re-Tune / Channel Test */}
      <LogStreamModal
        jobId={activeJob?.id || null}
        title={activeJob?.title || 'Job Log'}
        onClose={() => setActiveJob(null)}
        onComplete={(ok) => {
          if (ok) fetchTopology();
        }}
      />
    </div>
  );
}
