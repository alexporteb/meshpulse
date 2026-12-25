export type NodeRole = 'edge' | 'bridge' | 'exit' | 'panel';
export type NodeStatus = 'online' | 'degraded' | 'offline' | 'quarantine';
export type EdgeStatus = 'ok' | 'warn' | 'down';
export type PreFlightVerdict = 'front' | 'egress' | 'dirty' | 'blocked' | 'dead';

export interface HealthResponse {
  status: string;
  version: string;
  panel_connected: boolean;
}

export interface NodeTelemetry {
  id: string;
  name: string;
  role: NodeRole;
  ip: string;
  egress_ip?: string | null;
  domain?: string | null;
  ssh_port: number;
  status: NodeStatus;
  cpu_pct: number;
  ram_used_mb: number;
  ram_total_mb: number;
  load_1m: number;
  kernel: string;
  aes_ni: boolean;
  online_users: number;
  weight: number;
  is_backup: boolean;
  is_disabled: boolean;
  last_checked: string;
}

export interface TopologyEdge {
  id: string;
  source: string;
  target: string;
  rtt_ms: number;
  jitter_ms: number;
  tls_ok: boolean;
  status: EdgeStatus;
  proto: 'TLS 1.3 h2' | 'L7 H2' | string;
}

export interface TopologySummary {
  total: number;
  online: number;
  degraded: number;
  offline: number;
  total_online_users: number;
}

export interface TopologyResponse {
  nodes: NodeTelemetry[];
  edges: TopologyEdge[];
  summary: TopologySummary;
}

export interface NodeItem {
  id: string;
  name: string;
  role: NodeRole;
  ip: string;
  egress_ip?: string | null;
  domain?: string | null;
  ssh_port: number;
  weight: number;
  is_backup: boolean;
  is_disabled?: boolean;
  status?: NodeStatus;
}

export interface CreateNodePayload {
  name: string;
  role: NodeRole;
  ip: string;
  egress_ip?: string;
  domain?: string;
  ssh_port: number;
  weight: number;
  is_backup: boolean;
}

export interface BalancePayload {
  weight: number;
  is_backup: boolean;
  is_disabled: boolean;
}

export interface BalanceResponse {
  ok: boolean;
  diff?: string;
  backup_id?: string;
}

export interface PreFlightResult {
  ip: string;
  geo: string;
  asn: string;
  spam_syn_3s: number;
  egress_ok: boolean;
  egress_ip?: string | null;
  ru_tcp_ok: boolean;
  ru_tls_ok: boolean;
  rtt_spb_ms: number | null;
  rtt_msk_ms: number | null;
  rtt_eu_ms: number | null;
  verdict: PreFlightVerdict;
  notes: string;
}

export interface DeployPayload {
  role: NodeRole;
  name: string;
  ip: string;
  egress_ip?: string;
  domain: string;
  ssh_port: number;
  root_password?: string;
}

export interface ReplacePayload {
  old_node_id: string;
  new_ip: string;
  new_egress_ip?: string;
  new_domain: string;
  ssh_port: number;
  root_password?: string;
}

export interface AuditItem {
  id: string;
  ts: string;
  actor: string;
  action: string;
  target: string;
  status: string;
  details: string;
}

export interface BackupItem {
  id: string;
  node_id: string;
  node_name: string;
  created_at: string;
  summary: string;
}

export interface SSHKeyItem {
  id: string;
  name: string;
  public_key: string;
  created_at: string;
}

export interface AuditResponse {
  items: AuditItem[];
  backups: BackupItem[];
}

export interface LogWsMessage {
  type: 'log' | 'done' | 'error';
  line?: string;
  ok?: boolean;
}

export interface VlessParamDef {
  key: string;
  label: string;
  scope: 'host' | 'inbound' | string;
  type?: 'select' | 'text' | 'number' | 'boolean' | string;
  default?: string | number | boolean | null;
  options?: Array<string | { value: string; label?: string }>;
  description?: string;
  placeholder?: string;
}

export interface VlessPreset {
  id: string;
  name: string;
  description?: string;
  badge?: string;
  patch: Record<string, unknown>;
}

export interface VlessCatalogResponse {
  params: VlessParamDef[];
  presets: VlessPreset[];
}

export interface VlessHostItem {
  uuid: string;
  remark?: string;
  address?: string;
  port?: number;
  is_disabled?: boolean;
  isDisabled?: boolean;
  sni?: string;
  fingerprint?: string;
  alpn?: string;
  [key: string]: unknown;
}

export interface VlessHostsResponse {
  hosts: VlessHostItem[];
  configured: boolean;
}

export interface VlessBulkPatchResponse {
  ok?: boolean;
  dry_run?: boolean;
  updated?: number;
  diffs?: Array<{
    uuid?: string;
    host?: string;
    remark?: string;
    address?: string;
    changes?: Record<string, { before?: unknown; after?: unknown }>;
    before?: Record<string, unknown>;
    after?: Record<string, unknown>;
  }>;
  message?: string;
  error?: string;
  [key: string]: unknown;
}

let cachedCsrf: string | null = null;

async function fetchCsrfToken(force = false): Promise<string> {
  if (cachedCsrf && !force) return cachedCsrf;
  const res = await fetch('./api/csrf', {
    method: 'GET',
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch CSRF token (${res.status})`);
  }
  const data = (await res.json()) as { csrf_token: string };
  cachedCsrf = data.csrf_token;
  return cachedCsrf;
}

async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
  retryCsrf = true
): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const isMutating = method === 'POST' || method === 'PUT' || method === 'DELETE' || method === 'PATCH';

  const headers = new Headers(options.headers || {});
  headers.set('Accept', 'application/json');
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  if (isMutating) {
    const token = await fetchCsrfToken();
    headers.set('X-CSRF-Token', token);
  }

  const res = await fetch(path, {
    ...options,
    method,
    headers,
    credentials: 'same-origin',
  });

  if (res.status === 403 && isMutating && retryCsrf) {
    cachedCsrf = null;
    await fetchCsrfToken(true);
    return apiRequest<T>(path, options, false);
  }

  if (!res.ok) {
    let message = `HTTP ${res.status}`;
    try {
      const errBody = await res.json();
      message = errBody?.detail || errBody?.error || errBody?.message || message;
    } catch {
      const text = await res.text().catch(() => '');
      if (text) message = text.slice(0, 200);
    }
    throw new Error(message);
  }

  if (res.status === 204) {
    return {} as T;
  }

  return (await res.json()) as T;
}

export const api = {
  health: () => apiRequest<HealthResponse>('./api/health'),
  topology: () => apiRequest<TopologyResponse>('./api/topology'),
  listNodes: () => apiRequest<{ nodes: NodeItem[] }>('./api/nodes'),
  createNode: (payload: CreateNodePayload) =>
    apiRequest<{ node?: NodeItem; id?: string; ok?: boolean }>('./api/nodes', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteNode: (id: string) =>
    apiRequest<{ ok: boolean }>(`./api/nodes/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  retuneNode: (id: string) =>
    apiRequest<{ job_id: string }>(`./api/nodes/${encodeURIComponent(id)}/retune`, {
      method: 'POST',
    }),
  channelTest: (id: string) =>
    apiRequest<{ job_id: string }>(`./api/nodes/${encodeURIComponent(id)}/channel-test`, {
      method: 'POST',
    }),
  updateNode: (id: string, upgradeOs = false) =>
    apiRequest<{ job_id: string }>(
      `./api/nodes/${encodeURIComponent(id)}/update?upgrade_os=${upgradeOs ? 'true' : 'false'}`,
      {
        method: 'POST',
      }
    ),
  balanceNode: (id: string, payload: BalancePayload) =>
    apiRequest<BalanceResponse>(`./api/nodes/${encodeURIComponent(id)}/balance`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  quarantineNode: (id: string, days: 3 | 5) =>
    apiRequest<{ ok: boolean }>(`./api/nodes/${encodeURIComponent(id)}/quarantine`, {
      method: 'POST',
      body: JSON.stringify({ days }),
    }),
  rollbackNode: (id: string, backup_id?: string) =>
    apiRequest<{ ok: boolean }>(`./api/nodes/${encodeURIComponent(id)}/rollback`, {
      method: 'POST',
      body: JSON.stringify(backup_id ? { backup_id } : {}),
    }),
  preflightCheck: (payload: { ips: string[]; ssh_port?: number; root_password?: string }) =>
    apiRequest<{ results: PreFlightResult[] }>('./api/preflight/check', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deployRun: (payload: DeployPayload) =>
    apiRequest<{ job_id: string }>('./api/deploy/run', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deployReplace: (payload: ReplacePayload) =>
    apiRequest<{ job_id: string }>('./api/deploy/replace', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  audit: () => apiRequest<AuditResponse>('./api/audit'),
  sshKeys: () => apiRequest<{ keys: SSHKeyItem[] }>('./api/ssh-keys'),
  createSshKey: (name: string, public_key: string) =>
    apiRequest<{ key: SSHKeyItem }>('./api/ssh-keys', {
      method: 'POST',
      body: JSON.stringify({ name, public_key }),
    }),
  deleteSshKey: (id: string) =>
    apiRequest<{ ok: boolean }>(`./api/ssh-keys/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  vlessCatalog: () => apiRequest<VlessCatalogResponse>('./api/vless/catalog'),
  vlessHosts: () => apiRequest<VlessHostsResponse>('./api/vless/hosts'),
  vlessBulkPatch: (payload: {
    host_uuids: string[];
    patch: Record<string, unknown>;
    dry_run: boolean;
  }) =>
    apiRequest<VlessBulkPatchResponse>('./api/vless/hosts/bulk-patch', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};

export function buildWsLogUrl(jobId: string): string {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const pathname = window.location.pathname;
  const currentDir = pathname.endsWith('/')
    ? pathname
    : pathname.replace(/[^/]*$/, '');
  return `${proto}//${window.location.host}${currentDir}api/ws/logs/${encodeURIComponent(jobId)}`;
}

export function subscribeJobLogs(
  jobId: string,
  onMessage: (msg: LogWsMessage) => void,
  onClose?: () => void
): () => void {
  const url = buildWsLogUrl(jobId);
  let closedByCaller = false;
  const ws = new WebSocket(url);

  ws.onmessage = (ev) => {
    try {
      const parsed = JSON.parse(ev.data) as LogWsMessage;
      onMessage(parsed);
    } catch {
      onMessage({ type: 'log', line: String(ev.data) });
    }
  };

  ws.onerror = () => {
    if (!closedByCaller) {
      onMessage({ type: 'error', line: 'WebSocket connection error while streaming logs.' });
    }
  };

  ws.onclose = () => {
    if (onClose) onClose();
  };

  return () => {
    closedByCaller = true;
    if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
      ws.close();
    }
  };
}
