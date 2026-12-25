export interface FusionClientOptions {
    endpoint?: string;
    token?: string;
    fetch?: typeof fetch;
    timeoutMs?: number;
}
export interface PlanNode {
    id?: string | number;
    label?: string;
    title?: string;
    kind?: string;
    text?: string;
    [key: string]: unknown;
}
export interface PlanRelation {
    from?: string | number;
    source?: string | number;
    to?: string | number;
    target?: string | number;
    kind?: string;
    [key: string]: unknown;
}
export interface PlanPayload {
    query: string;
    nodes?: PlanNode[];
    relations?: PlanRelation[];
    remote?: boolean;
}
export interface GraphAttention {
    id: string;
    label: string;
    kind: string;
    score: number;
    relation_boost: number;
}
export interface PlanResult {
    ok: boolean;
    engine: string;
    policy?: string;
    source?: string;
    deterministic: boolean;
    deidentified_preview: string;
    symbols: {
        id: string;
        tags: string[];
        confidence: number;
    }[];
    route: string[];
    guardrails: {
        id: string;
        rule: string;
    }[];
    graph_attention: GraphAttention[];
    relations: {
        from: string;
        to: string;
        kind: string;
    }[];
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
    tools: {
        tool: string;
        status: string;
        title: string;
    }[];
    duration_ms?: number;
    timestamp?: string;
    error?: string;
}
export interface HealthResult {
    ok: boolean;
    name: string;
    version: string;
    started_at?: string;
    engine: {
        available: boolean;
        source: string;
        fallback?: string;
    };
    capabilities: string[];
    token_required: boolean;
}
export type StreamEvent = {
    type: "start";
    timestamp?: string;
    workspace?: string;
} | {
    type: "text";
    text: string;
} | {
    type: "tool";
    tool: string;
    status: string;
    title?: string;
} | {
    type: "step";
    phase?: string;
} | {
    type: "fallback";
    engine: string;
    reason?: string;
} | {
    type: "event";
    event: unknown;
} | {
    type: "result";
    result: RunResult;
} | {
    type: string;
    [key: string]: unknown;
};
export declare class FusionError extends Error {
    status?: number;
    body?: unknown;
    constructor(message: string, status?: number, body?: unknown);
}
export declare class FusionClient {
    readonly endpoint: string;
    private readonly token?;
    private readonly fetchImpl;
    private readonly timeoutMs;
    constructor(endpointOrOptions?: string | FusionClientOptions);
    private headers;
    private request;
    /** Server version, engine availability and capabilities. */
    health(): Promise<HealthResult>;
    /** Deterministic Neumathway plan (symbols, route, guardrails, GAT-lite attention). */
    plan(query: string, options?: Omit<PlanPayload, "query">): Promise<PlanResult>;
    /** Run a prompt headlessly; resolves with the complete result object. */
    run(prompt: string, workspaceOrOptions?: string | RunOptions): Promise<RunResult>;
    /** Stream NDJSON events from POST /v1/run/stream; the last event is `result`. */
    stream(prompt: string, workspaceOrOptions?: string | RunOptions): AsyncGenerator<StreamEvent, void, void>;
    /** WebSocket URL for `/v1/ws` (use the native WebSocket or `ws` package). */
    wsUrl(): string;
}
export default FusionClient;
