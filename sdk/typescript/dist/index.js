// Ionity Fusion TypeScript SDK - works in Node 18+, Bun, Deno and browsers.
// Calls a local `fusion serve` instance; no dependencies, no telemetry.
export class FusionError extends Error {
    status;
    body;
    constructor(message, status, body) {
        super(message);
        this.name = "FusionError";
        this.status = status;
        this.body = body;
    }
}
export class FusionClient {
    endpoint;
    token;
    fetchImpl;
    timeoutMs;
    constructor(endpointOrOptions = {}) {
        const opts = typeof endpointOrOptions === "string" ? { endpoint: endpointOrOptions } : endpointOrOptions;
        const env = globalThis.process?.env || {};
        this.endpoint = String(opts.endpoint || env.FUSION_ENDPOINT || "http://127.0.0.1:8791").replace(/\/+$/, "");
        this.token = opts.token ?? env.FUSION_SERVER_TOKEN;
        this.fetchImpl = opts.fetch || globalThis.fetch.bind(globalThis);
        this.timeoutMs = opts.timeoutMs ?? 240_000;
    }
    headers(hasBody = false) {
        const h = { accept: "application/json", "user-agent": "ionity-fusion-ts/1.0.0" };
        if (hasBody)
            h["content-type"] = "application/json";
        if (this.token)
            h.authorization = `Bearer ${this.token}`;
        return h;
    }
    async request(method, path, payload) {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
        let res;
        try {
            res = await this.fetchImpl(`${this.endpoint}${path}`, {
                method,
                headers: this.headers(payload !== undefined),
                body: payload === undefined ? undefined : JSON.stringify(payload),
                signal: ctrl.signal,
            });
        }
        catch (err) {
            throw new FusionError(`Cannot reach Fusion server at ${this.endpoint}: ${err instanceof Error ? err.message : String(err)}. Start one with: fusion serve --port 8791`);
        }
        finally {
            clearTimeout(timer);
        }
        const text = await res.text();
        let data = {};
        try {
            data = text ? JSON.parse(text) : {};
        }
        catch {
            data = text;
        }
        if (!res.ok) {
            const detail = data && typeof data === "object" && "error" in data ? data.error : text.slice(0, 300);
            throw new FusionError(`Fusion server returned HTTP ${res.status}: ${detail || res.statusText}`, res.status, data);
        }
        return data;
    }
    /** Server version, engine availability and capabilities. */
    health() {
        return this.request("GET", "/health");
    }
    /** Deterministic Neumathway plan (symbols, route, guardrails, GAT-lite attention). */
    plan(query, options = {}) {
        return this.request("POST", "/v1/plan", { query, nodes: options.nodes || [], relations: options.relations || [], ...(options.remote ? { remote: true } : {}) });
    }
    /** Run a prompt headlessly; resolves with the complete result object. */
    async run(prompt, workspaceOrOptions) {
        const opts = typeof workspaceOrOptions === "string" ? { workspace: workspaceOrOptions } : workspaceOrOptions || {};
        const payload = {
            prompt,
            mini: Boolean(opts.mini),
            auto: Boolean(opts.auto),
            local: Boolean(opts.local),
            allow_fallback: opts.allowFallback !== false,
        };
        if (opts.workspace)
            payload.workspace = opts.workspace;
        if (opts.model)
            payload.model = opts.model;
        if (opts.engine)
            payload.engine = opts.engine;
        const result = await this.request("POST", "/v1/run", payload);
        if (result.ok === false)
            throw new FusionError(result.error || "Run failed", undefined, result);
        return result;
    }
    /** Stream NDJSON events from POST /v1/run/stream; the last event is `result`. */
    async *stream(prompt, workspaceOrOptions) {
        const opts = typeof workspaceOrOptions === "string" ? { workspace: workspaceOrOptions } : workspaceOrOptions || {};
        const payload = {
            prompt,
            mini: Boolean(opts.mini),
            auto: Boolean(opts.auto),
            local: Boolean(opts.local),
            allow_fallback: opts.allowFallback !== false,
        };
        if (opts.workspace)
            payload.workspace = opts.workspace;
        if (opts.model)
            payload.model = opts.model;
        if (opts.engine)
            payload.engine = opts.engine;
        let res;
        try {
            res = await this.fetchImpl(`${this.endpoint}/v1/run/stream`, { method: "POST", headers: { ...this.headers(true), accept: "application/x-ndjson" }, body: JSON.stringify(payload) });
        }
        catch (err) {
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
                if (done)
                    break;
                buffer += decoder.decode(value, { stream: true });
                let idx;
                while ((idx = buffer.indexOf("\n")) !== -1) {
                    const line = buffer.slice(0, idx).trim();
                    buffer = buffer.slice(idx + 1);
                    if (line)
                        yield JSON.parse(line);
                }
            }
            buffer += decoder.decode();
            const tail = buffer.trim();
            if (tail)
                yield JSON.parse(tail);
        }
        finally {
            reader.releaseLock();
        }
    }
    /** WebSocket URL for `/v1/ws` (use the native WebSocket or `ws` package). */
    wsUrl() {
        return this.endpoint.replace(/^http/i, "ws") + "/v1/ws";
    }
}
export default FusionClient;
