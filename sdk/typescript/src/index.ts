// Ionity Fusion TypeScript SDK - works in Node 18+, Bun, Deno and browsers.
// Calls a local `fusion serve` instance; no dependencies, no telemetry.

export interface FusionClientOptions {
  endpoint?: string;
  token?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export interface PlanNode { id?: string | number; label?: string; title?: string; kind?: string; text?: string; [key: string]: unknown }
export interface PlanRelation { from?: string | number; source?: string | number; to?: string | number; target?: string | number; kind?: string; [key: string]: unknown }
export interface PlanPayload { query: string; nodes?: PlanNode[]; relations?: PlanRelation[]; remote?: boolean }
export interface GraphAttention { id: string; label: string; kind: string; score: number; relation_boost: number }
export interface PlanResult {
  ok: boolean;
  engine: string;
  policy?: string;
  source?: string;
  deterministic: boolean;
  deidentified_preview: string;
  symbols: { id: string; tags: string[]; confidence: number }[];
  route: string[];
  guardrails: { id: string; rule: string }[];
  graph_attention: GraphAttention[];
  relations: { from: string; to: string; kind: string }[];
  hints: string[];
  latency_budget_ms?: number;
}

export interface RunOptions {
  workspace?: string;
  model?: string;
  mini?: boolean;
  auto?: boolean;
  local?: boolean;
  allowFallback?: boolean;
  engine?: string;
}

export interface RunResult {
  ok: boolean;
  name?: string;
  version?: string;
  mode?: string;
  workspace?: string;
  prompt?: string;
  engine: string;
  engine_source?: string;
  engine_path?: string;
  engine_error?: string;
  model: string | null;
  answer: string;
  tools: { tool: string; status: string; title: string }[];
  duration_ms?: number;
  timestamp?: string;
  error?: string;
}

export interface HealthResult {
  ok: boolean;
  name: string;
  version: string;
  started_at?: string;
  engine: { available: boolean; source: string; fallback?: string };
  capabilities: string[];
  token_required: boolean;
}

export type StreamEvent =
  | { type: "start"; timestamp?: string; workspace?: string }
  | { type: "text"; text: string }
  | { type: "tool"; tool: string; status: string; title?: string }
  | { type: "step"; phase?: string }
  | { type: "fallback"; engine: string; reason?: string }
  | { type: "event"; event: unknown }
  | { type: "result"; result: RunResult }
  | { type: string; [key: string]: unknown };

export class FusionError extends Error {
  status?: number;
  body?: unknown;
  constructor(message: string, status?: number, body?: unknown) {
    super(message);
    this.name = "FusionError";
    this.status = status;
    this.body = body;
  }
}

export class FusionClient {
  readonly endpoint: string;
  private readonly token?: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(endpointOrOptions: string | FusionClientOptions = {}) {
    const opts: FusionClientOptions = typeof endpointOrOptions === "string" ? { endpoint: endpointOrOptions } : endpointOrOptions;
    const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env || {};
    this.endpoint = String(opts.endpoint || env.FUSION_ENDPOINT || "http://127.0.0.1:8791").replace(/\/+$/, "");
    this.token = opts.token ?? env.FUSION_SERVER_TOKEN;
    this.fetchImpl = opts.fetch || globalThis.fetch.bind(globalThis);
    this.timeoutMs = opts.timeoutMs ?? 240_000;
  }

  private headers(hasBody = false): Record<string, string> {
    const h: Record<string, string> = { accept: "application/json", "user-agent": "ionity-fusion-ts/1.0.0" };
    if (hasBody) h["content-type"] = "application/json";
    if (this.token) h.authorization = `Bearer ${this.token}`;
    return h;
  }

  private async request<T>(method: string, path: string, payload?: unknown): Promise<T> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.endpoint}${path}`, {
        method,
        headers: this.headers(payload !== undefined),
        body: payload === undefined ? undefined : JSON.stringify(payload),
        signal: ctrl.signal,
      });
    } catch (err) {
      throw new FusionError(`Cannot reach Fusion server at ${this.endpoint}: ${err instanceof Error ? err.message : String(err)}. Start one with: fusion serve --port 8791`);
    } finally {
      clearTimeout(timer);
    }
    const text = await res.text();
    let data: any = {};
    try { data = text ? JSON.parse(text) : {}; } catch { data = text; }
    if (!res.ok) {
      const detail = data && typeof data === "object" && "error" in data ? (data as { error?: string }).error : text.slice(0, 300);
      throw new FusionError(`Fusion server returned HTTP ${res.status}: ${detail || res.statusText}`, res.status, data);
    }
    return data as T;
  }

  /** Server version, engine availability and capabilities. */
  health(): Promise<HealthResult> {
    return this.request<HealthResult>("GET", "/health");
  }

  /** Deterministic Neumathway plan (symbols, route, guardrails, GAT-lite attention). */
  plan(query: string, options: Omit<PlanPayload, "query"> = {}): Promise<PlanResult> {
    return this.request<PlanResult>("POST", "/v1/plan", { query, nodes: options.nodes || [], relations: options.relations || [], ...(options.remote ? { remote: true } : {}) });
  }

  /** Run a prompt headlessly; resolves with the complete result object. */
  async run(prompt: string, workspaceOrOptions?: string | RunOptions): Promise<RunResult> {
    const opts: RunOptions = typeof workspaceOrOptions === "string" ? { workspace: workspaceOrOptions } : workspaceOrOptions || {};
    const payload: Record<string, unknown> = {
      prompt,
      mini: Boolean(opts.mini),
      auto: Boolean(opts.auto),
      local: Boolean(opts.local),
      allow_fallback: opts.allowFallback !== false,
    };
    if (opts.workspace) payload.workspace = opts.workspace;
    if (opts.model) payload.model = opts.model;
    if (opts.engine) payload.engine = opts.engine;
    const result = await this.request<RunResult>("POST", "/v1/run", payload);
    if (result.ok === false) throw new FusionError(result.error || "Run failed", undefined, result);
    return result;
  }

  /** Stream NDJSON events from POST /v1/run/stream; the last event is `result`. */
  async *stream(prompt: string, workspaceOrOptions?: string | RunOptions): AsyncGenerator<StreamEvent, void, void> {
    const opts: RunOptions = typeof workspaceOrOptions === "string" ? { workspace: workspaceOrOptions } : workspaceOrOptions || {};
    const payload: Record<string, unknown> = {
      prompt,
      mini: Boolean(opts.mini),
      auto: Boolean(opts.auto),
      local: Boolean(opts.local),
      allow_fallback: opts.allowFallback !== false,
    };
    if (opts.workspace) payload.workspace = opts.workspace;
    if (opts.model) payload.model = opts.model;
    if (opts.engine) payload.engine = opts.engine;
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.endpoint}/v1/run/stream`, { method: "POST", headers: { ...this.headers(true), accept: "application/x-ndjson" }, body: JSON.stringify(payload) });
    } catch (err) {
      throw new FusionError(`Cannot reach Fusion server at ${this.endpoint}: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (!res.ok || !res.body) {
      const text = await res.text().catch(() => "");
      throw new FusionError(`Fusion server returned HTTP ${res.status}: ${text.slice(0, 300)}`, res.status, text);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let idx: number;
        while ((idx = buffer.indexOf("\n")) !== -1) {
          const line = buffer.slice(0, idx).trim();
          buffer = buffer.slice(idx + 1);
          if (line) yield JSON.parse(line) as StreamEvent;
        }
      }
      buffer += decoder.decode();
      const tail = buffer.trim();
      if (tail) yield JSON.parse(tail) as StreamEvent;
    } finally {
      reader.releaseLock();
    }
  }

  /** WebSocket URL for `/v1/ws` (use the native WebSocket or `ws` package). */
  wsUrl(): string {
    return this.endpoint.replace(/^http/i, "ws") + "/v1/ws";
  }
}

export default FusionClient;
