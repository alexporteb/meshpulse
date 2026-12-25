import { useEffect, useMemo, useState } from 'react';
import {
  SlidersHorizontal,
  Sparkles,
  Eye,
  Check,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Server,
  Shield,
} from 'lucide-react';
import {
  api,
  VlessBulkPatchResponse,
  VlessHostItem,
  VlessParamDef,
  VlessPreset,
} from '../api';

function isHostDisabled(host: VlessHostItem): boolean {
  return Boolean(host.is_disabled ?? host.isDisabled);
}

function getHostLabel(host: VlessHostItem): string {
  return host.remark || host.address || host.uuid.slice(0, 8);
}

function formatVal(val: unknown): string {
  if (val === undefined || val === null || val === '') return '—';
  if (typeof val === 'object') return JSON.stringify(val);
  return String(val);
}

export function VlessEditor() {
  const [params, setParams] = useState<VlessParamDef[]>([]);
  const [presets, setPresets] = useState<VlessPreset[]>([]);
  const [hosts, setHosts] = useState<VlessHostItem[]>([]);
  const [configured, setConfigured] = useState(true);

  const [patchValues, setPatchValues] = useState<Record<string, string>>({});
  const [activePresetId, setActivePresetId] = useState<string | null>(null);
  const [selectedUuids, setSelectedUuids] = useState<string[]>([]);

  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [previewResult, setPreviewResult] = useState<VlessBulkPatchResponse | null>(null);

  async function loadAll() {
    setLoading(true);
    setError(null);
    try {
      const [cat, hostRes] = await Promise.all([api.vlessCatalog(), api.vlessHosts()]);
      setParams(cat.params || []);
      setPresets(cat.presets || []);
      const list = hostRes.hosts || [];
      setHosts(list);
      setConfigured(hostRes.configured !== false);
      setSelectedUuids(list.filter((h) => !isHostDisabled(h)).map((h) => h.uuid));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load VLESS/XHTTP catalog.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  const hostParams = useMemo(
    () => params.filter((p) => (p.scope || 'host').toLowerCase() === 'host'),
    [params]
  );
  const inboundParams = useMemo(
    () => params.filter((p) => (p.scope || '').toLowerCase() === 'inbound'),
    [params]
  );

  function applyPreset(preset: VlessPreset) {
    setActivePresetId(preset.id);
    const next: Record<string, string> = {};
    for (const [k, v] of Object.entries(preset.patch || {})) {
      if (v !== undefined && v !== null) {
        next[k] = typeof v === 'object' ? JSON.stringify(v) : String(v);
      }
    }
    setPatchValues(next);
    setPreviewResult(null);
    setNotice(`Loaded preset "${preset.name}". Review values and preview diff before applying.`);
  }

  function updateField(key: string, value: string) {
    setActivePresetId(null);
    setPatchValues((prev) => {
      const next = { ...prev };
      if (value === '') {
        delete next[key];
      } else {
        next[key] = value;
      }
      return next;
    });
  }

  function buildPatchObject(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [key, raw] of Object.entries(patchValues)) {
      const trimmed = raw.trim();
      if (trimmed === '') continue;
      const def = params.find((p) => p.key === key);
      if (def?.type === 'number') {
        const n = Number(trimmed);
        out[key] = Number.isNaN(n) ? trimmed : n;
      } else if (def?.type === 'boolean') {
        out[key] = trimmed === 'true';
      } else if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
        try {
          out[key] = JSON.parse(trimmed);
        } catch {
          out[key] = trimmed;
        }
      } else {
        out[key] = trimmed;
      }
    }
    return out;
  }

  function toggleHost(uuid: string) {
    setSelectedUuids((prev) =>
      prev.includes(uuid) ? prev.filter((id) => id !== uuid) : [...prev, uuid]
    );
  }

  function selectAllHosts() {
    setSelectedUuids(hosts.map((h) => h.uuid));
  }

  function selectActiveOnly() {
    setSelectedUuids(hosts.filter((h) => !isHostDisabled(h)).map((h) => h.uuid));
  }

  async function runBulkPatch(dryRun: boolean) {
    setError(null);
    setNotice(null);
    const patch = buildPatchObject();

    if (selectedUuids.length === 0) {
      setError('Select at least one target host.');
      return;
    }
    if (Object.keys(patch).length === 0) {
      setError('Set at least one parameter or choose a preset before patching.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.vlessBulkPatch({
        host_uuids: selectedUuids,
        patch,
        dry_run: dryRun,
      });
      setPreviewResult(res);
      if (dryRun) {
        setNotice(`Dry-run preview generated for ${selectedUuids.length} host(s).`);
      } else {
        setNotice(
          res.message ||
            `Applied patch to ${res.updated ?? selectedUuids.length} host(s) successfully.`
        );
        loadAll();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bulk patch request failed.');
    } finally {
      setSubmitting(false);
    }
  }

  const patchJsonPreview = JSON.stringify(buildPatchObject(), null, 2);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-base font-semibold text-white">
            <SlidersHorizontal className="h-5 w-5 text-cyan-400" />
            VLESS / XHTTP Parameter Editor
          </h2>
          <p className="mt-0.5 text-xs text-slate-400">
            Bulk-tune host transport parameters with safe presets, dry-run diff previews, and inbound audit reference.
          </p>
        </div>

        <button
          onClick={loadAll}
          disabled={loading}
          className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-slate-300 transition hover:bg-white/10 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Reload Catalog
        </button>
      </div>

      {!configured && (
        <div className="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
          Panel API is not connected yet — showing catalog &amp; presets in preview mode. Connect panel credentials to patch live hosts.
        </div>
      )}

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-300">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          {error}
        </div>
      )}

      {notice && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-300">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          {notice}
        </div>
      )}

      {/* Preset Cards */}
      <div className="space-y-2.5">
        <div className="flex items-center gap-2 text-xs font-medium text-slate-300">
          <Sparkles className="h-3.5 w-3.5 text-violet-400" />
          One-Click Presets
        </div>
        {presets.length === 0 ? (
          <div className="glass-card rounded-2xl p-4 text-xs text-slate-500">
            {loading ? 'Loading presets...' : 'No presets returned by catalog endpoint.'}
          </div>
        ) : (
          <div className="grid gap-3 md:grid-cols-3">
            {presets.map((preset) => {
              const active = activePresetId === preset.id;
              return (
                <button
                  key={preset.id}
                  onClick={() => applyPreset(preset)}
                  className={`glass-card rounded-2xl p-4 text-left transition ${
                    active
                      ? 'border-cyan-500/50 bg-cyan-500/10 ring-1 ring-cyan-500/30'
                      : 'hover:border-white/20 hover:bg-white/[0.03]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-xs font-semibold text-white">{preset.name}</span>
                    {active && (
                      <span className="rounded-full bg-cyan-500/20 px-2 py-0.5 font-mono text-[10px] text-cyan-300">
                        ACTIVE
                      </span>
                    )}
                  </div>
                  {preset.description && (
                    <p className="mt-1.5 text-[11px] leading-relaxed text-slate-400">
                      {preset.description}
                    </p>
                  )}
                  <div className="mt-2.5 flex flex-wrap gap-1">
                    {Object.entries(preset.patch || {})
                      .slice(0, 4)
                      .map(([k, v]) => (
                        <span
                          key={k}
                          className="rounded bg-white/5 px-1.5 py-0.5 font-mono text-[10px] text-slate-300"
                        >
                          {k}={formatVal(v)}
                        </span>
                      ))}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Main Split: Host Selection + Action Bar vs Parameter Tables */}
      <div className="grid gap-5 xl:grid-cols-[1.45fr_1fr]">
        {/* Left: Host & Inbound Parameter Tables */}
        <div className="space-y-5">
          {/* Editable Host Parameters */}
          <div className="glass-card overflow-hidden rounded-2xl">
            <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-white">
                <Server className="h-4 w-4 text-cyan-400" />
                Host Parameters (Editable)
              </div>
              <span className="font-mono text-[10px] text-slate-400">
                {hostParams.length} params
              </span>
            </div>

            {hostParams.length === 0 ? (
              <div className="px-4 py-10 text-center text-xs text-slate-500">
                {loading ? 'Loading parameters...' : 'No editable host parameters found.'}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-white/10 bg-white/[0.02] text-[10px] uppercase tracking-wider text-slate-400">
                      <th className="px-4 py-2.5 font-medium">Parameter</th>
                      <th className="px-4 py-2.5 font-medium">Default</th>
                      <th className="px-4 py-2.5 font-medium">New Value</th>
                      <th className="px-4 py-2.5 font-medium">Description</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {hostParams.map((p) => {
                      const val = patchValues[p.key] ?? '';
                      return (
                        <tr key={p.key} className="transition hover:bg-white/[0.02]">
                          <td className="px-4 py-3">
                            <div className="font-medium text-slate-100">{p.label || p.key}</div>
                            <div className="mt-0.5 font-mono text-[10px] text-cyan-400/80">
                              {p.key}
                            </div>
                          </td>
                          <td className="px-4 py-3 font-mono text-[11px] text-slate-400">
                            {formatVal(p.default)}
                          </td>
                          <td className="px-4 py-3 min-w-[160px]">
                            {p.options && p.options.length > 0 ? (
                              <select
                                value={val}
                                onChange={(e) => updateField(p.key, e.target.value)}
                                className="w-full rounded-lg border border-white/10 bg-[#070A12] px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-500/60 focus:outline-none"
                              >
                                <option value="">(unchanged)</option>
                                {p.options.map((opt) => {
                                  const ov = typeof opt === 'string' ? opt : opt.value;
                                  const ol = typeof opt === 'string' ? opt : opt.label || opt.value;
                                  return (
                                    <option key={ov} value={ov}>
                                      {ol}
                                    </option>
                                  );
                                })}
                              </select>
                            ) : p.type === 'boolean' ? (
                              <select
                                value={val}
                                onChange={(e) => updateField(p.key, e.target.value)}
                                className="w-full rounded-lg border border-white/10 bg-[#070A12] px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-500/60 focus:outline-none"
                              >
                                <option value="">(unchanged)</option>
                                <option value="true">true</option>
                                <option value="false">false</option>
                              </select>
                            ) : (
                              <input
                                type={p.type === 'number' ? 'number' : 'text'}
                                value={val}
                                onChange={(e) => updateField(p.key, e.target.value)}
                                placeholder={p.placeholder || 'unchanged'}
                                className="w-full rounded-lg border border-white/10 bg-[#070A12] px-2.5 py-1.5 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-cyan-500/60 focus:outline-none"
                              />
                            )}
                          </td>
                          <td className="max-w-xs px-4 py-3 text-[11px] text-slate-400">
                            {p.description || '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Inbound Audit Reference Table */}
          {inboundParams.length > 0 && (
            <div className="glass-card overflow-hidden rounded-2xl">
              <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-white">
                  <Shield className="h-4 w-4 text-violet-400" />
                  Inbound Parameters (Reference / Audit)
                </div>
                <span className="rounded-full bg-violet-500/15 px-2 py-0.5 font-mono text-[10px] text-violet-300">
                  READ-ONLY
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-white/10 bg-white/[0.02] text-[10px] uppercase tracking-wider text-slate-400">
                      <th className="px-4 py-2.5 font-medium">Parameter</th>
                      <th className="px-4 py-2.5 font-medium">Recommended Default</th>
                      <th className="px-4 py-2.5 font-medium">Description</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {inboundParams.map((p) => (
                      <tr key={p.key} className="transition hover:bg-white/[0.02]">
                        <td className="px-4 py-2.5">
                          <div className="font-medium text-slate-200">{p.label || p.key}</div>
                          <div className="font-mono text-[10px] text-violet-400/80">{p.key}</div>
                        </td>
                        <td className="px-4 py-2.5 font-mono text-[11px] text-emerald-300">
                          {formatVal(p.default)}
                        </td>
                        <td className="px-4 py-2.5 text-[11px] text-slate-400">
                          {p.description || '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* Right: Host Picker + Patch JSON + Preview/Apply */}
        <div className="space-y-4">
          {/* Host Multi-Select */}
          <div className="glass-card overflow-hidden rounded-2xl">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-4 py-3">
              <div className="text-xs font-semibold text-white">
                Target Hosts ({selectedUuids.length}/{hosts.length})
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  onClick={selectAllHosts}
                  className="rounded-md border border-white/10 bg-white/5 px-2 py-1 text-[10px] text-slate-300 transition hover:bg-white/10"
                >
                  Select All
                </button>
                <button
                  onClick={selectActiveOnly}
                  className="rounded-md border border-emerald-500/25 bg-emerald-500/10 px-2 py-1 text-[10px] text-emerald-300 transition hover:bg-emerald-500/20"
                >
                  Active Only
                </button>
              </div>
            </div>

            <div className="max-h-64 divide-y divide-white/5 overflow-y-auto">
              {hosts.length === 0 ? (
                <div className="px-4 py-8 text-center text-xs text-slate-500">
                  {loading ? 'Loading hosts...' : 'No panel hosts available.'}
                </div>
              ) : (
                hosts.map((host) => {
                  const checked = selectedUuids.includes(host.uuid);
                  const disabled = isHostDisabled(host);
                  return (
                    <label
                      key={host.uuid}
                      className="flex cursor-pointer items-center gap-3 px-4 py-2.5 transition hover:bg-white/[0.025]"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleHost(host.uuid)}
                        className="h-3.5 w-3.5 rounded border-white/20 bg-[#070A12] accent-cyan-500"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-xs font-medium text-slate-100">
                            {getHostLabel(host)}
                          </span>
                          <span
                            className={`rounded-full px-1.5 py-0.5 font-mono text-[9px] ${
                              disabled
                                ? 'bg-amber-500/15 text-amber-300'
                                : 'bg-emerald-500/15 text-emerald-300'
                            }`}
                          >
                            {disabled ? 'disabled' : 'active'}
                          </span>
                        </div>
                        <div className="truncate font-mono text-[10px] text-slate-500">
                          {host.address || 'edge.example.com'}
                          {host.port ? `:${host.port}` : ''}
                        </div>
                      </div>
                    </label>
                  );
                })
              )}
            </div>
          </div>

          {/* Patch Payload Preview */}
          <div className="glass-card overflow-hidden rounded-2xl">
            <div className="border-b border-white/10 px-4 py-2.5 text-xs font-medium text-slate-300">
              Patch Payload Preview
            </div>
            <pre className="max-h-40 overflow-auto bg-[#05070D] p-3 font-mono text-[11px] text-cyan-300">
              {patchJsonPreview}
            </pre>
          </div>

          {/* Actions */}
          <div className="grid grid-cols-2 gap-2.5">
            <button
              disabled={submitting || !configured}
              onClick={() => runBulkPatch(true)}
              className="flex items-center justify-center gap-2 rounded-xl border border-cyan-500/35 bg-cyan-500/10 px-4 py-2.5 text-xs font-semibold text-cyan-300 transition hover:bg-cyan-500/20 disabled:cursor-not-allowed disabled:opacity-45"
            >
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Eye className="h-4 w-4" />}
              Preview Diff
            </button>
            <button
              disabled={submitting || !configured}
              onClick={() => runBulkPatch(false)}
              className="flex items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-xs font-semibold text-[#070A12] shadow-lg shadow-emerald-500/20 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-45"
            >
              {submitting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Check className="h-4 w-4" />
              )}
              Apply Changes
            </button>
          </div>

          {/* Dry-run / Apply Diff Output */}
          {previewResult && (
            <div className="glass-card overflow-hidden rounded-2xl">
              <div className="flex items-center justify-between border-b border-white/10 px-4 py-2.5 text-xs font-semibold text-white">
                <span>{previewResult.dry_run ? 'Diff Preview (Dry Run)' : 'Applied Result'}</span>
                <span className="rounded bg-white/10 px-2 py-0.5 font-mono text-[10px] text-slate-300">
                  {previewResult.dry_run ? 'DRY-RUN' : 'LIVE'}
                </span>
              </div>
              <div className="max-h-72 overflow-y-auto bg-[#05070D] p-3.5 text-[11px]">
                {previewResult.diffs && previewResult.diffs.length > 0 ? (
                  <div className="space-y-3">
                    {previewResult.diffs.map((d, idx) => (
                      <div
                        key={d.uuid || idx}
                        className="rounded-lg border border-white/10 bg-[#0A0F1C] p-2.5"
                      >
                        <div className="font-semibold text-slate-200">
                          {d.remark || d.host || d.address || d.uuid || `Host #${idx + 1}`}
                        </div>
                        {d.changes && Object.keys(d.changes).length > 0 ? (
                          <div className="mt-1.5 space-y-1 font-mono text-[10px]">
                            {Object.entries(d.changes).map(([k, ch]) => (
                              <div key={k} className="flex flex-wrap items-center gap-1.5">
                                <span className="text-slate-400">{k}:</span>
                                <span className="text-rose-400 line-through">
                                  {formatVal(ch.before)}
                                </span>
                                <span className="text-slate-600">→</span>
                                <span className="text-emerald-400">{formatVal(ch.after)}</span>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <pre className="mt-1.5 overflow-x-auto font-mono text-[10px] text-slate-400">
                            {JSON.stringify(d, null, 2)}
                          </pre>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <pre className="overflow-x-auto font-mono text-[10px] text-slate-300">
                    {JSON.stringify(previewResult, null, 2)}
                  </pre>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
