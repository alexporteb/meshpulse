import { useMemo, useState } from 'react';
import {
  Activity,
  Cpu,
  Gauge,
  HardDrive,
  RefreshCw,
  ShieldAlert,
  Sliders,
  Users,
  X,
  Zap,
  CheckCircle2,
  AlertTriangle,
  Wifi,
  ArrowUpCircle,
} from 'lucide-react';
import { api, NodeTelemetry, TopologyEdge } from '../api';

interface TopologyMapProps {
  nodes: NodeTelemetry[];
  edges: TopologyEdge[];
  lastUpdated: Date | null;
  loading: boolean;
  onRefresh: () => void;
  onStartJob: (jobId: string, title: string) => void;
}

interface PositionedNode {
  node: NodeTelemetry;
  x: number;
  y: number;
}

const ROLE_ACCENT: Record<string, string> = {
  edge: '#8b5cf6',
  bridge: '#22d3ee',
  exit: '#10b981',
  panel: '#f59e0b',
};

const NODE_STATUS_COLOR: Record<string, string> = {
  online: '#10b981',
  degraded: '#f59e0b',
  offline: '#f43f5e',
  quarantine: '#f43f5e',
};

function edgeStrokeColor(edge: TopologyEdge): string {
  if (edge.status === 'down' || !edge.tls_ok) return '#f43f5e';
  if (edge.rtt_ms < 45 && edge.status === 'ok') return '#10b981';
  if (edge.rtt_ms <= 90 || edge.status === 'warn') return '#f59e0b';
  return '#f43f5e';
}

function packetDurationSec(edge: TopologyEdge): number {
  if (edge.status === 'down') return 0;
  // Faster packet travel for lower RTT
  return Math.max(1.4, Math.min(4.8, 1.3 + edge.rtt_ms / 28));
}

export function TopologyMap({
  nodes,
  edges,
  lastUpdated,
  loading,
  onRefresh,
  onStartJob,
}: TopologyMapProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [drawerBusy, setDrawerBusy] = useState(false);
  const [drawerMsg, setDrawerMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [weightDraft, setWeightDraft] = useState<number>(100);
  const [upgradeOs, setUpgradeOs] = useState(false);

  const selectedNode = useMemo(
    () => nodes.find((n) => n.id === selectedId) || null,
    [nodes, selectedId]
  );

  // Layout constants
  const width = 1040;
  const cardW = 204;
  const cardH = 88;
  const colX = {
    edge: 150,
    bridge: 520,
    exit: 890,
  };

  const layout = useMemo(() => {
    const edgesCol = nodes.filter((n) => n.role === 'edge');
    const bridgesCol = nodes.filter((n) => n.role === 'bridge' || n.role === 'panel');
    const exitsCol = nodes.filter((n) => n.role === 'exit');

    const maxCount = Math.max(1, edgesCol.length, bridgesCol.length, exitsCol.length);
    const rowGap = 128;
    const topPad = 100;
    const height = Math.max(460, topPad + maxCount * rowGap + 24);

    const place = (list: NodeTelemetry[], cx: number): PositionedNode[] => {
      const span = (list.length - 1) * rowGap;
      const startY = topPad + ((maxCount - 1) * rowGap - span) / 2 + cardH / 2;
      return list.map((node, i) => ({
        node,
        x: cx,
        y: startY + i * rowGap,
      }));
    };

    const positioned = [
      ...place(edgesCol, colX.edge),
      ...place(bridgesCol, colX.bridge),
      ...place(exitsCol, colX.exit),
    ];

    const byId = new Map<string, PositionedNode>();
    for (const p of positioned) byId.set(p.node.id, p);

    return { positioned, byId, height };
  }, [nodes]);

  const hoveredEdge = useMemo(
    () => edges.find((e) => e.id === hoveredEdgeId) || null,
    [edges, hoveredEdgeId]
  );

  function openInspector(node: NodeTelemetry) {
    setSelectedId(node.id);
    setWeightDraft(node.weight ?? 100);
    setDrawerMsg(null);
  }

  async function runAction(kind: 'retune' | 'test' | 'update' | 'balance' | 'quarantine') {
    if (!selectedNode) return;
    setDrawerBusy(true);
    setDrawerMsg(null);
    try {
      if (kind === 'retune') {
        const res = await api.retuneNode(selectedNode.id);
        onStartJob(res.job_id, `Hardware Re-Tune — ${selectedNode.name}`);
      } else if (kind === 'test') {
        const res = await api.channelTest(selectedNode.id);
        onStartJob(res.job_id, `Channel Test (iperf3/CF/mtr) — ${selectedNode.name}`);
      } else if (kind === 'update') {
        const res = await api.updateNode(selectedNode.id, upgradeOs);
        onStartJob(
          res.job_id,
          `Update Node${upgradeOs ? ' + Upgrade OS' : ''} — ${selectedNode.name}`
        );
      } else if (kind === 'balance') {
        await api.balanceNode(selectedNode.id, {
          weight: weightDraft,
          is_backup: selectedNode.is_backup,
          is_disabled: selectedNode.is_disabled,
        });
        setDrawerMsg({ kind: 'ok', text: `Weight updated to ${weightDraft}.` });
        onRefresh();
      } else if (kind === 'quarantine') {
        await api.quarantineNode(selectedNode.id, 3);
        setDrawerMsg({ kind: 'ok', text: 'Node placed into 3-day quarantine.' });
        onRefresh();
      }
    } catch (err) {
      setDrawerMsg({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Action failed.',
      });
    } finally {
      setDrawerBusy(false);
    }
  }

  return (
    <div className="relative flex flex-col gap-4">
      {/* Header strip */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-base font-semibold text-white">
            <Activity className="h-5 w-5 text-cyan-400" />
            Live Mesh Topology
          </h2>
          <p className="mt-0.5 text-xs text-slate-400">
            Edge → RU L7 Bridge → EU Exit packet flow. Click any node to inspect telemetry or trigger actions.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-[#0D1220] px-3 py-1.5 text-[11px] text-slate-400">
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-emerald-400" /> &lt;45ms
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-amber-400" /> 45–90ms
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-rose-400" /> Down / High
            </span>
          </div>

          <button
            onClick={onRefresh}
            disabled={loading}
            className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-slate-300 transition hover:bg-white/10 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            {lastUpdated
              ? `Synced ${lastUpdated.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`
              : 'Refresh'}
          </button>
        </div>
      </div>

      {/* Interactive SVG Canvas */}
      <div className="glass-card mesh-grid-bg relative overflow-hidden rounded-2xl">
        {nodes.length === 0 ? (
          <div className="flex h-[420px] flex-col items-center justify-center gap-2 text-center">
            <Wifi className="h-9 w-9 text-slate-600" />
            <p className="text-sm text-slate-300">No topology data yet</p>
            <p className="max-w-sm text-xs text-slate-500">
              Ensure the MeshPulse backend is reachable at <code className="text-cyan-400">./api/topology</code> or deploy your first node.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <svg
              viewBox={`0 0 ${width} ${layout.height}`}
              className="block min-w-[780px] w-full select-none"
            >
              <defs>
                <filter id="glow-emerald" x="-50%" y="-50%" width="200%" height="200%">
                  <feGaussianBlur stdDeviation="3.5" result="blur" />
                  <feMerge>
                    <feMergeNode in="blur" />
                    <feMergeNode in="SourceGraphic" />
                  </feMerge>
                </filter>
                <filter id="glow-cyan" x="-40%" y="-40%" width="180%" height="180%">
                  <feGaussianBlur stdDeviation="6" result="blur" />
                  <feMerge>
                    <feMergeNode in="blur" />
                    <feMergeNode in="SourceGraphic" />
                  </feMerge>
                </filter>
                <linearGradient id="node-bg" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stopColor="#11182A" stopOpacity="0.96" />
                  <stop offset="100%" stopColor="#0A0F1C" stopOpacity="0.96" />
                </linearGradient>
              </defs>

              {/* Column headers */}
              <g fontFamily="ui-monospace, SFMono-Regular, monospace" fontSize="11" letterSpacing="1.6">
                <text x={colX.edge} y="42" textAnchor="middle" fill="#a78bfa" opacity="0.85">
                  RU WHITELIST EDGE
                </text>
                <text x={colX.bridge} y="42" textAnchor="middle" fill="#22d3ee" opacity="0.85">
                  RU L7 BRIDGE / PANEL
                </text>
                <text x={colX.exit} y="42" textAnchor="middle" fill="#34d399" opacity="0.85">
                  EU EXIT NODES
                </text>
              </g>

              {/* Subtle column guide lines */}
              <line x1={colX.edge} y1="58" x2={colX.edge} y2={layout.height - 20} stroke="rgba(139,92,246,0.12)" strokeDasharray="4 6" />
              <line x1={colX.bridge} y1="58" x2={colX.bridge} y2={layout.height - 20} stroke="rgba(34,211,238,0.12)" strokeDasharray="4 6" />
              <line x1={colX.exit} y1="58" x2={colX.exit} y2={layout.height - 20} stroke="rgba(16,185,129,0.12)" strokeDasharray="4 6" />

              {/* Edges with flowing packets */}
              {edges.map((edge) => {
                const src = layout.byId.get(edge.source);
                const tgt = layout.byId.get(edge.target);
                if (!src || !tgt) return null;

                const forward = tgt.x >= src.x;
                const x1 = forward ? src.x + cardW / 2 : src.x - cardW / 2;
                const y1 = src.y;
                const x2 = forward ? tgt.x - cardW / 2 : tgt.x + cardW / 2;
                const y2 = tgt.y;
                const dx = Math.abs(x2 - x1) * 0.48;
                const c1x = forward ? x1 + dx : x1 - dx;
                const c2x = forward ? x2 - dx : x2 + dx;
                const pathD = `M ${x1} ${y1} C ${c1x} ${y1}, ${c2x} ${y2}, ${x2} ${y2}`;

                const color = edgeStrokeColor(edge);
                const dur = packetDurationSec(edge);
                const isHovered = hoveredEdgeId === edge.id;
                const isDimmed =
                  hoveredNodeId !== null &&
                  edge.source !== hoveredNodeId &&
                  edge.target !== hoveredNodeId;

                const midX = (x1 + x2) / 2;
                const midY = (y1 + y2) / 2;

                return (
                  <g
                    key={edge.id}
                    opacity={isDimmed ? 0.18 : 1}
                    style={{ transition: 'opacity 180ms ease' }}
                    onMouseEnter={() => setHoveredEdgeId(edge.id)}
                    onMouseLeave={() => setHoveredEdgeId(null)}
                    className="cursor-pointer"
                  >
                    {/* Hit target */}
                    <path d={pathD} fill="none" stroke="transparent" strokeWidth="16" />

                    {/* Base curve */}
                    <path
                      d={pathD}
                      fill="none"
                      stroke={color}
                      strokeOpacity={isHovered ? 0.85 : edge.status === 'down' ? 0.45 : 0.35}
                      strokeWidth={isHovered ? 2.8 : 1.8}
                      strokeDasharray={edge.status === 'down' ? '6 6' : undefined}
                    />

                    {/* Subtle animated dash sheen */}
                    {edge.status !== 'down' && (
                      <path
                        d={pathD}
                        fill="none"
                        stroke={color}
                        strokeOpacity={0.55}
                        strokeWidth={1.6}
                        className="edge-flow"
                        style={{ animationDuration: `${dur * 1.4}s` }}
                      />
                    )}

                    {/* Animated glowing packets traveling along Bezier path */}
                    {edge.status !== 'down' && (
                      <>
                        <circle r={isHovered ? 4.5 : 3.5} fill={color} filter="url(#glow-emerald)">
                          <animateMotion dur={`${dur}s`} repeatCount="indefinite" path={pathD} />
                        </circle>
                        <circle
                          r={isHovered ? 3.5 : 2.6}
                          fill="#e2e8f0"
                          opacity="0.85"
                        >
                          <animateMotion
                            dur={`${dur}s`}
                            begin={`-${(dur / 2).toFixed(2)}s`}
                            repeatCount="indefinite"
                            path={pathD}
                          />
                        </circle>
                      </>
                    )}

                    {/* RTT pill on midpoint */}
                    <g transform={`translate(${midX}, ${midY})`}>
                      <rect
                        x="-32"
                        y="-10"
                        width="64"
                        height="20"
                        rx="10"
                        fill="#070A12"
                        stroke={color}
                        strokeOpacity={isHovered ? 0.9 : 0.45}
                        strokeWidth="1"
                      />
                      <text
                        textAnchor="middle"
                        y="3.5"
                        fontSize="10"
                        fontFamily="ui-monospace, SFMono-Regular, monospace"
                        fill={color}
                      >
                        {edge.status === 'down' ? 'DOWN' : `${Math.round(edge.rtt_ms)} ms`}
                      </text>
                    </g>
                  </g>
                );
              })}

              {/* Nodes */}
              {layout.positioned.map(({ node, x, y }) => {
                const statusColor = NODE_STATUS_COLOR[node.status] || '#64748b';
                const roleAccent = ROLE_ACCENT[node.role] || '#22d3ee';
                const isSelected = selectedId === node.id;
                const isHovered = hoveredNodeId === node.id;
                const ramPct =
                  node.ram_total_mb > 0
                    ? Math.round((node.ram_used_mb / node.ram_total_mb) * 100)
                    : 0;

                return (
                  <g
                    key={node.id}
                    transform={`translate(${x - cardW / 2}, ${y - cardH / 2})`}
                    onClick={() => openInspector(node)}
                    onMouseEnter={() => setHoveredNodeId(node.id)}
                    onMouseLeave={() => setHoveredNodeId(null)}
                    className="cursor-pointer"
                  >
                    {/* Selection halo */}
                    {(isSelected || isHovered) && (
                      <rect
                        x="-3"
                        y="-3"
                        width={cardW + 6}
                        height={cardH + 6}
                        rx="16"
                        fill="none"
                        stroke={isSelected ? '#22d3ee' : roleAccent}
                        strokeOpacity="0.65"
                        strokeWidth="1.6"
                        filter="url(#glow-cyan)"
                      />
                    )}

                    {/* Card body */}
                    <rect
                      width={cardW}
                      height={cardH}
                      rx="14"
                      fill="url(#node-bg)"
                      stroke={isSelected ? '#22d3ee' : 'rgba(255,255,255,0.12)'}
                      strokeWidth="1"
                    />

                    {/* Left accent bar */}
                    <rect x="0" y="14" width="3.5" height={cardH - 28} rx="2" fill={roleAccent} />

                    {/* Pulsing status indicator */}
                    <g transform="translate(22, 22)">
                      {node.status === 'online' && (
                        <circle
                          r="5"
                          fill={statusColor}
                          className="status-ping"
                        />
                      )}
                      <circle r="4.5" fill={statusColor} />
                    </g>

                    {/* Name & role badge */}
                    <text
                      x="36"
                      y="26"
                      fontSize="12.5"
                      fontWeight="600"
                      fill="#f1f5f9"
                      fontFamily="Inter, system-ui, sans-serif"
                    >
                      {node.name.length > 16 ? `${node.name.slice(0, 15)}…` : node.name}
                    </text>

                    <rect
                      x={cardW - 56}
                      y="13"
                      width="44"
                      height="17"
                      rx="5"
                      fill="rgba(255,255,255,0.06)"
                    />
                    <text
                      x={cardW - 34}
                      y="24.5"
                      textAnchor="middle"
                      fontSize="9"
                      fontFamily="ui-monospace, SFMono-Regular, monospace"
                      fill={roleAccent}
                    >
                      {node.role.toUpperCase()}
                    </text>

                    {/* IP */}
                    <text
                      x="16"
                      y="46"
                      fontSize="10.5"
                      fontFamily="ui-monospace, SFMono-Regular, monospace"
                      fill="#94a3b8"
                    >
                      {node.ip}
                    </text>

                    {/* Bottom metrics */}
                    <text
                      x="16"
                      y="71"
                      fontSize="10"
                      fontFamily="ui-monospace, SFMono-Regular, monospace"
                      fill="#cbd5e1"
                    >
                      CPU {Math.round(node.cpu_pct)}%
                    </text>
                    <text
                      x="80"
                      y="71"
                      fontSize="10"
                      fontFamily="ui-monospace, SFMono-Regular, monospace"
                      fill="#cbd5e1"
                    >
                      RAM {ramPct}%
                    </text>
                    <text
                      x={cardW - 14}
                      y="71"
                      textAnchor="end"
                      fontSize="10"
                      fontFamily="ui-monospace, SFMono-Regular, monospace"
                      fill="#22d3ee"
                    >
                      {node.online_users}u
                    </text>

                    {/* Backup / Disabled pill */}
                    {(node.is_backup || node.is_disabled || node.status === 'quarantine') && (
                      <g transform={`translate(${cardW - 62}, ${cardH - 50})`}>
                        <rect
                          width="50"
                          height="15"
                          rx="4"
                          fill={
                            node.status === 'quarantine'
                              ? 'rgba(244,63,94,0.2)'
                              : node.is_disabled
                                ? 'rgba(245,158,11,0.2)'
                                : 'rgba(139,92,246,0.2)'
                          }
                        />
                        <text
                          x="25"
                          y="10.5"
                          textAnchor="middle"
                          fontSize="8.5"
                          fontFamily="ui-monospace, SFMono-Regular, monospace"
                          fill={
                            node.status === 'quarantine'
                              ? '#fda4af'
                              : node.is_disabled
                                ? '#fcd34d'
                                : '#c4b5fd'
                          }
                        >
                          {node.status === 'quarantine'
                            ? 'QUAR'
                            : node.is_disabled
                              ? 'DRAIN'
                              : 'BKUP'}
                        </text>
                      </g>
                    )}
                  </g>
                );
              })}
            </svg>
          </div>
        )}

        {/* Hover edge tooltip */}
        {hoveredEdge && (
          <div className="pointer-events-none absolute bottom-3 left-3 rounded-xl border border-white/15 bg-[#070A12]/95 px-3.5 py-2 font-mono text-[11px] shadow-xl backdrop-blur-md">
            <div className="flex items-center gap-2 text-slate-200">
              <span className="font-semibold text-cyan-300">{hoveredEdge.proto}</span>
              <span className="text-slate-500">·</span>
              <span>RTT {hoveredEdge.rtt_ms.toFixed(1)} ms</span>
              <span className="text-slate-500">·</span>
              <span>Jitter {hoveredEdge.jitter_ms.toFixed(1)} ms</span>
              <span className="text-slate-500">·</span>
              <span className={hoveredEdge.tls_ok ? 'text-emerald-400' : 'text-rose-400'}>
                TLS {hoveredEdge.tls_ok ? 'OK' : 'FAIL'}
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Slide-over Inspector Drawer */}
      {selectedNode && (
        <div className="fixed inset-y-0 right-0 z-40 flex w-full max-w-sm flex-col border-l border-white/10 bg-[#0A0F1C]/95 shadow-2xl shadow-black/70 backdrop-blur-xl">
          <div className="flex items-start justify-between border-b border-white/10 px-5 py-4">
            <div>
              <div className="flex items-center gap-2">
                <span
                  className="h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: NODE_STATUS_COLOR[selectedNode.status] || '#64748b' }}
                />
                <h3 className="text-sm font-semibold text-white">{selectedNode.name}</h3>
              </div>
              <div className="mt-1 flex items-center gap-2 font-mono text-[11px] text-slate-400">
                <span>{selectedNode.ip}</span>
                <span>·</span>
                <span className="uppercase text-cyan-300">{selectedNode.role}</span>
              </div>
            </div>
            <button
              onClick={() => setSelectedId(null)}
              className="rounded-lg p-1 text-slate-400 transition hover:bg-white/10 hover:text-white"
              aria-label="Close inspector"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex-1 space-y-5 overflow-y-auto p-5">
            {/* Telemetry Cards */}
            <div className="grid grid-cols-2 gap-2.5">
              <div className="rounded-xl border border-white/10 bg-[#070A12] p-3">
                <div className="flex items-center gap-1.5 text-[10px] uppercase text-slate-400">
                  <Cpu className="h-3.5 w-3.5 text-cyan-400" /> CPU
                </div>
                <div className="mt-1 font-mono text-lg font-semibold text-white">
                  {Math.round(selectedNode.cpu_pct)}%
                </div>
                <div className="text-[10px] font-mono text-slate-500">
                  load {selectedNode.load_1m.toFixed(2)}
                </div>
              </div>
              <div className="rounded-xl border border-white/10 bg-[#070A12] p-3">
                <div className="flex items-center gap-1.5 text-[10px] uppercase text-slate-400">
                  <HardDrive className="h-3.5 w-3.5 text-violet-400" /> RAM
                </div>
                <div className="mt-1 font-mono text-lg font-semibold text-white">
                  {selectedNode.ram_total_mb > 0
                    ? `${Math.round((selectedNode.ram_used_mb / selectedNode.ram_total_mb) * 100)}%`
                    : '—'}
                </div>
                <div className="text-[10px] font-mono text-slate-500">
                  {selectedNode.ram_used_mb} / {selectedNode.ram_total_mb} MB
                </div>
              </div>
              <div className="rounded-xl border border-white/10 bg-[#070A12] p-3">
                <div className="flex items-center gap-1.5 text-[10px] uppercase text-slate-400">
                  <Users className="h-3.5 w-3.5 text-emerald-400" /> Users
                </div>
                <div className="mt-1 font-mono text-lg font-semibold text-white">
                  {selectedNode.online_users}
                </div>
                <div className="text-[10px] font-mono text-slate-500">active sessions</div>
              </div>
              <div className="rounded-xl border border-white/10 bg-[#070A12] p-3">
                <div className="flex items-center gap-1.5 text-[10px] uppercase text-slate-400">
                  <Gauge className="h-3.5 w-3.5 text-amber-400" /> Weight
                </div>
                <div className="mt-1 font-mono text-lg font-semibold text-white">
                  {selectedNode.weight}
                </div>
                <div className="text-[10px] font-mono text-slate-500">
                  {selectedNode.is_backup ? 'backup' : selectedNode.is_disabled ? 'drained' : 'active'}
                </div>
              </div>
            </div>

            {/* Metadata */}
            <div className="space-y-2 rounded-xl border border-white/10 bg-[#070A12] p-3.5 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-500">Domain</span>
                <span className="font-mono text-slate-200">{selectedNode.domain || '—'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Egress IP</span>
                <span className="font-mono text-slate-200">
                  {selectedNode.egress_ip || selectedNode.ip}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">SSH Port</span>
                <span className="font-mono text-slate-200">{selectedNode.ssh_port}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Kernel</span>
                <span className="font-mono text-slate-200">{selectedNode.kernel || '—'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">AES-NI</span>
                <span
                  className={`font-mono ${
                    selectedNode.aes_ni ? 'text-emerald-400' : 'text-amber-400'
                  }`}
                >
                  {selectedNode.aes_ni ? 'enabled' : 'missing'}
                </span>
              </div>
            </div>

            {/* Quick Balance Slider */}
            <div className="space-y-2.5 rounded-xl border border-white/10 bg-[#070A12] p-3.5">
              <div className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-1.5 font-medium text-slate-200">
                  <Sliders className="h-3.5 w-3.5 text-cyan-400" />
                  Balance Weight
                </span>
                <span className="font-mono text-cyan-300">{weightDraft}</span>
              </div>
              <input
                type="range"
                min={0}
                max={200}
                step={5}
                value={weightDraft}
                onChange={(e) => setWeightDraft(Number(e.target.value))}
                className="mp-slider w-full"
              />
              <button
                disabled={drawerBusy}
                onClick={() => runAction('balance')}
                className="w-full rounded-lg bg-white/10 py-1.5 text-xs font-medium text-slate-100 transition hover:bg-white/15 disabled:opacity-40"
              >
                Apply Weight
              </button>
            </div>

            {drawerMsg && (
              <div
                className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs ${
                  drawerMsg.kind === 'ok'
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                    : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
                }`}
              >
                {drawerMsg.kind === 'ok' ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                ) : (
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                )}
                {drawerMsg.text}
              </div>
            )}

            {/* Action buttons */}
            <div className="space-y-2">
              <button
                disabled={drawerBusy}
                onClick={() => runAction('retune')}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-cyan-500 px-4 py-2.5 text-xs font-semibold text-[#070A12] shadow-lg shadow-cyan-500/15 transition hover:bg-cyan-400 disabled:opacity-50"
              >
                <Zap className="h-4 w-4" />
                Hardware Re-Tune
              </button>
              <button
                disabled={drawerBusy}
                onClick={() => runAction('test')}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs font-medium text-emerald-300 transition hover:bg-emerald-500/20 disabled:opacity-50"
              >
                <Activity className="h-4 w-4" />
                Run Channel Test (iperf3 / CF / mtr)
              </button>
              <div className="rounded-xl border border-violet-500/25 bg-violet-500/5 p-2.5 space-y-2">
                <label className="flex cursor-pointer items-center gap-2 text-[11px] text-slate-300">
                  <input
                    type="checkbox"
                    checked={upgradeOs}
                    onChange={(e) => setUpgradeOs(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-white/20 bg-[#070A12] accent-violet-500"
                  />
                  Upgrade OS packages (apt upgrade)
                </label>
                <button
                  disabled={drawerBusy}
                  onClick={() => runAction('update')}
                  className="flex w-full items-center justify-center gap-2 rounded-lg border border-violet-500/35 bg-violet-500/15 px-3 py-2 text-xs font-medium text-violet-200 transition hover:bg-violet-500/25 disabled:opacity-50"
                >
                  <ArrowUpCircle className="h-4 w-4" />
                  Update Node
                </button>
              </div>
              <button
                disabled={drawerBusy}
                onClick={() => runAction('quarantine')}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs font-medium text-rose-300 transition hover:bg-rose-500/20 disabled:opacity-50"
              >
                <ShieldAlert className="h-4 w-4" />
                Quarantine (3 days)
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
