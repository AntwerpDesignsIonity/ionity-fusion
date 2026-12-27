import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  BookOpen,
  Boxes,
  BrainCircuit,
  Check,
  CircleAlert,
  Cloud,
  Cpu,
  Crosshair,
  Database,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Globe2,
  HardDrive,
  KeyRound,
  Network,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
  Zap,
} from "lucide-react";
import { api } from "../lib/api";
import type { AiHubView, Bootstrap, Dashboard, DiscoveredSource, EnvScanResult, IndexDoc, IonityIndexStatus, LocalAiInfo, ProviderConnectionView, ScanResult } from "../lib/types";
import { cls, formatDate, relativeTime, truncate } from "../lib/format";
import { clearPointerGlare, trackPointerGlare } from "../lib/pointer";
import { Connectors } from "./Connectors";
import { CliProvidersPanel } from "./CliProviders";
import { CopyButton, EmptyState, Modal, Spinner, Toggle, useToast } from "./ui";

type HubTab = "providers" | "mcp" | "cli" | "environment" | "index";

export function ConnectionsHub({
  bootstrap,
  dashboard,
  onRefresh,
  refreshTick,
}: {
  bootstrap: Bootstrap;
  dashboard: Dashboard;
  onRefresh: () => Promise<void>;
  refreshTick: number;
}) {
  const [tab, setTab] = useState<HubTab>("providers");
  const systems: { id: string; label: string; sub: string; icon: ReactNode; tone: string; url?: string; tab?: HubTab; title: string }[] = [
    { id: "int", label: "INT + Roadmap", sub: "ai.ionity.co.za", icon: <BrainCircuit size={15} />, tone: "violet", url: "https://ai.ionity.co.za/neuro-technology", title: "Ionity-Neuro-Technology INT + top-level roadmap.ionity server memory (ai.ionity.co.za)" },
    { id: "hub", label: "MCP Hub", sub: "mcp.ionity.co.za", icon: <Boxes size={15} />, tone: "blue", url: "https://mcp.ionity.co.za/", title: "Ionity MCP Hub: PDFPilot, SEOPilot, Scope, Sky AIOS, NFT, TaxPilot and Scraper MCP endpoints" },
    { id: "index", label: "Ionity Index", sub: "index.ionity.co.za", icon: <BookOpen size={15} />, tone: "cyan", url: "https://index.ionity.co.za", title: "Ionity Index: public knowledge, ML curriculum, guardrails and RAG" },
    { id: "seo", label: "SEOPilot", sub: "seo.ionity.co.za", icon: <Search size={15} />, tone: "green", url: "https://seo.ionity.co.za", title: "SEOPilot: zero-mutation SEO and AEO audits" },
    { id: "scope", label: "Scope", sub: "scope.ionity.co.za", icon: <Crosshair size={15} />, tone: "amber", url: "https://scope.ionity.co.za", title: "Scope: forensic software analysis workbench" },
    { id: "cli", label: "CLI Providers", sub: "Connect cloud CLIs", icon: <Terminal size={15} />, tone: "slate", tab: "cli" as HubTab, title: "Connect CLI providers (gcloud, az, wrangler, gh, AWS, Docker, npm and more)" },
  ];
  return (
    <div className="fade-in">
      <div className="ionity-systems" data-guide="systems-row" aria-label="Ionity systems and hub relations">
        <div className="ionity-systems-label"><Sparkles size={12} /> Ionity systems <span className="help-q" tabIndex={0} role="note" aria-label="About Ionity systems" data-tip="These are the Ionity subdomains wired into Fusion. The MCP Hub at mcp.ionity.co.za federates PDFPilot, SEOPilot, Scope, Sky AIOS, IONITY NFT, TaxPilot and Scraper. INT runs on ai.ionity.co.za; CLI providers connect local cloud CLIs to Agent runs." title="What are the Ionity systems?">?</span></div>
        <div className="ionity-systems-grid">
          {systems.map((s) => (
            <button key={s.id} type="button" className={`sys-node tone-${s.tone}`} title={s.title} onClick={() => { if (s.tab) setTab(s.tab); else if (s.url) api.openExternal(s.url).catch(() => {}); }}>
              <span className="sys-node-ico">{s.icon}</span>
              <span className="sys-node-copy"><b>{s.label}</b><small>{s.sub}</small></span>
            </button>
          ))}
        </div>
      </div>
      <div className="hub-topbar">
        <div className="hub-tabs glare-tabs" data-guide="hub-tabs" onPointerMove={trackPointerGlare} onPointerLeave={clearPointerGlare}>
          <button type="button" className={tab === "providers" ? "active" : ""} onClick={() => setTab("providers")}><Cloud size={14} /> AI Providers</button>
          <button type="button" data-guide="mcp-tab" className={tab === "mcp" ? "active" : ""} onClick={() => setTab("mcp")}><Network size={14} /> MCP Tools{dashboard.mcp_total ? <span className="badge">{dashboard.mcp_online}/{dashboard.mcp_total}</span> : null}</button>
          <button type="button" className={tab === "cli" ? "active" : ""} onClick={() => setTab("cli")}><Terminal size={14} /> CLI Providers</button>
          <button type="button" className={tab === "environment" ? "active" : ""} onClick={() => setTab("environment")}><Database size={14} /> Environment</button>
          <button type="button" className={tab === "index" ? "active" : ""} onClick={() => setTab("index")}><Globe2 size={14} /> Ionity Index</button>
        </div>
      </div>
      {tab === "providers" ? <AiProvidersPanel bootstrap={bootstrap} dashboard={dashboard} onRefresh={onRefresh} /> : null}
      {tab === "mcp" ? <Connectors dashboard={dashboard} bootstrap={bootstrap} onRefresh={onRefresh} refreshTick={refreshTick} /> : null}
      {tab === "cli" ? <CliProvidersPanel /> : null}
      {tab === "environment" ? <EnvironmentPanel bootstrap={bootstrap} onRefresh={onRefresh} onGoProviders={() => setTab("providers")} /> : null}
      {tab === "index" ? <IonityIndexPanel /> : null}
    </div>
  );
}

const PRESETS = [
  { id: "anthropic", label: "Anthropic Claude", base: "https://api.anthropic.com", auth: "api_key", hint: "Console API key (sk-ant-…). Native Messages API." },
  { id: "google", label: "Google Gemini", base: "https://generativelanguage.googleapis.com", auth: "api_key", hint: "Google AI Studio API key (AIza…). Native Gemini API." },
  { id: "openai", label: "OpenAI", base: "https://api.openai.com/v1", auth: "api_key", hint: "OpenAI platform API key (sk-…)." },
  { id: "openrouter", label: "OpenRouter", base: "https://openrouter.ai/api/v1", auth: "api_key", hint: "One key for hundreds of models." },
  { id: "deepseek", label: "DeepSeek", base: "https://api.deepseek.com/v1", auth: "api_key", hint: "DeepSeek platform API key." },
  { id: "groq", label: "Groq", base: "https://api.groq.com/openai/v1", auth: "api_key", hint: "Groq Cloud API key." },
  { id: "mistral", label: "Mistral AI", base: "https://api.mistral.ai/v1", auth: "api_key", hint: "Mistral platform API key." },
  { id: "xai", label: "xAI Grok", base: "https://api.x.ai/v1", auth: "api_key", hint: "xAI API key." },
  { id: "together", label: "Together AI", base: "https://api.together.xyz/v1", auth: "api_key", hint: "Together API key." },
  { id: "custom", label: "Custom OpenAI-compatible", base: "", auth: "api_key", hint: "LM Studio, vLLM, Azure gateway or any /chat/completions server." },
  { id: "ollama", label: "Ollama (local)", base: "http://127.0.0.1:11434", auth: "local", hint: "Uses your running Ollama server. No key needed — pull a small model such as llama3.2:1b or qwen2.5:1.5b below." },
  { id: "lmstudio", label: "LM Studio (local)", base: "http://127.0.0.1:1234/v1", auth: "local", hint: "Uses LM Studio's local OpenAI-compatible server. Load any small GGUF model in LM Studio." },
  { id: "llamacpp", label: "llama.cpp server (local)", base: "http://127.0.0.1:8080/v1", auth: "local", hint: "llama-server with a small GGUF model (for example Qwen2.5-1.5B-Instruct or Llama-3.2-1B). No key needed." },
  { id: "vllm", label: "vLLM server (local)", base: "http://127.0.0.1:8000/v1", auth: "local", hint: "vLLM OpenAI-compatible server running locally." },
  { id: "jan", label: "Jan (local)", base: "http://127.0.0.1:1337/v1", auth: "local", hint: "Jan's local OpenAI-compatible API server." },
  { id: "local-openai", label: "Local OpenAI-compatible", base: "http://127.0.0.1:8080/v1", auth: "local", hint: "Any local /v1/chat/completions server — no cloud key needed." },
];

const SMALL_MODELS = [
  { tag: "llama3.2:1b", label: "Llama 3.2 1B", hint: "~1.3 GB · fastest all-round small model" },
  { tag: "qwen2.5:1.5b", label: "Qwen 2.5 1.5B", hint: "~1 GB · great at concise answers and code snippets" },
  { tag: "gemma3:1b", label: "Gemma 3 1B", hint: "~0.8 GB · tiny general assistant" },
  { tag: "phi4-mini", label: "Phi-4 mini", hint: "~2.5 GB · stronger reasoning on small hardware" },
  { tag: "smollm2:360m", label: "SmolLM2 360M", hint: "~0.3 GB · ultra-light helper for weak PCs" },
];

function LocalAiPanel({ onRefresh, refreshHub }: { onRefresh: () => Promise<void>; refreshHub: () => Promise<void> }) {
  const toast = useToast();
  const [runtimes, setRuntimes] = useState<LocalAiInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [smallModel, setSmallModel] = useState(SMALL_MODELS[0].tag);
  const [pulling, setPulling] = useState<string | null>(null);

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const scan = await api.envScan();
      setRuntimes(scan.local_ai ?? []);
    } catch (err) {
      if (!quiet) toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      if (!quiet) setLoading(false);
    }
  }, [toast]);

  useEffect(() => { void load(); }, [load]);

  const useLocal = async (info: LocalAiInfo, role: Role) => {
    setBusyKey(`${info.id}:${role}`);
    try {
      const conn = await api.connectAiSource(`local:${info.provider_id}`);
      const model = info.models[0] || defaultModel(conn);
      let assigned = "";
      if (model) {
        await api.setRole(role, conn.id, model);
        assigned = ` → ${role === "aedi" ? "AEDi" : "Main AI"}`;
      }
      await refreshHub();
      await onRefresh();
      toast("success", `${conn.label} connected${assigned} (local · no key).`);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyKey(null);
    }
  };

  const pull = async (tag: string) => {
    const clean = tag.trim();
    if (!clean || pulling) return;
    setPulling(clean);
    try {
      const message = await api.pullOllamaModel(clean);
      toast("success", message);
      await load(true);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setPulling(null);
    }
  };

  const online = runtimes.filter((r) => r.online);
  const offline = runtimes.filter((r) => !r.online);
  const ollama = runtimes.find((r) => r.id === "ollama");

  return (
    <section className="card card-pad mb-16 local-ai-card" id="local-ai">
      <div className="card-head">
        <div>
          <div className="card-title"><Cpu size={16} /> Local AI &amp; smaller models <span className={cls("badge", online.length ? "badge-green" : "")} style={{ marginLeft: 6 }}>{online.length ? `${online.length} running` : "None running"}</span></div>
          <div className="card-sub">Private, key-free AI on this PC. Assign a local runtime to Main AI or AEDi, or pull a small Ollama model for offline use.</div>
        </div>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => void load()} disabled={loading}>
          {loading ? <span className="spinner" /> : <RefreshCw size={14} />} Scan local AI
        </button>
      </div>

      {loading && runtimes.length === 0 ? (
        <div className="row muted small" style={{ gap: 8, padding: "4px 0" }}><Spinner /> Checking local runtimes…</div>
      ) : online.length === 0 ? (
        <div className="local-ai-empty local-ai-empty-clean">
          <span className="status-dot" />
          <span>No local AI runtime detected</span>
          <span className="help-q" tabIndex={0} role="note" aria-label="About local AI runtimes" data-tip={`Fusion works with Ollama, LM Studio, llama.cpp server, vLLM and Jan.${offline.length ? ` Not detected on this PC: ${offline.map((r) => r.name).join(", ")}.` : ""} Start one, then press Scan local AI - no API key needed.`} title="Which local runtimes does Fusion support?">?</span>
        </div>
      ) : (
        <div className="col gap-6">
          {online.map((info) => (
            <div className="scan-row local-ai-row" key={info.id}>
              <div className="scan-icon green"><Cpu size={16} /></div>
              <div className="grow">
                <div className="row wrap gap-6" style={{ alignItems: "center" }}>
                  <span className="strong" style={{ fontSize: 13.5 }}>{info.name}</span>
                  <span className="badge badge-green">Running</span>
                  {info.models.length ? <span className="badge badge-blue">{info.models.length} model{info.models.length === 1 ? "" : "s"}</span> : null}
                  <span className="mono small muted">{info.base_url}</span>
                </div>
                {info.models.length ? (
                  <div className="row wrap gap-6 mt-5">
                    {info.models.slice(0, 4).map((m) => <span key={m} className="badge mono">{m}</span>)}
                    {info.models.length > 4 ? <span className="small muted">+{info.models.length - 4} more</span> : null}
                  </div>
                ) : <div className="small muted mt-4">{info.detail}</div>}
              </div>
              <div className="row wrap gap-6" style={{ flex: "none" }}>
                <button type="button" className="btn btn-secondary btn-sm" disabled={!!busyKey} onClick={() => void useLocal(info, "orchestrator")} title="Use this local runtime for Main AI">
                  {busyKey === `${info.id}:orchestrator` ? <span className="spinner" /> : null} Main AI
                </button>
                <button type="button" className="btn btn-secondary btn-sm" disabled={!!busyKey} onClick={() => void useLocal(info, "aedi")} title="Use this local runtime for AEDi / the Agent">
                  {busyKey === `${info.id}:aedi` ? <span className="spinner" /> : null} AEDi / Agent
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="local-ai-pull compact">
        <div className="row wrap gap-8" style={{ alignItems: "center" }}>
          <div className="strong" style={{ fontSize: 12.5 }}>
            <Download size={13} style={{ verticalAlign: -2 }} /> Small Ollama models
            {ollama?.online ? <span className="badge badge-green" style={{ marginLeft: 6 }}>Ollama ready</span> : <span className="badge" style={{ marginLeft: 6 }}>Ollama offline</span>}
            <span className="help-q" tabIndex={0} role="note" aria-label="About small local models" data-tip="Pull a small model into your local Ollama runtime. Fusion runs `ollama pull <tag>` on this PC; nothing is sent to Ionity and no API key is needed. Install Ollama from ollama.com first if it is offline." title="How do local model pulls work?">?</span>
          </div>
          <span className="grow" />
          <select className="select local-ai-model-select" value={smallModel} onChange={(e) => setSmallModel(e.target.value)} aria-label="Choose a small Ollama model to pull" disabled={!!pulling}>
            {SMALL_MODELS.map((m) => <option key={m.tag} value={m.tag}>{m.label} — {m.hint.replace(/^~[^·]*·\s*/, "")}</option>)}
          </select>
          <button type="button" className="btn btn-primary btn-sm" disabled={!!pulling || !smallModel} onClick={() => void pull(smallModel)} title={SMALL_MODELS.find((m) => m.tag === smallModel)?.hint}>
            {pulling ? <span className="spinner" /> : <Download size={12} />} {pulling ? "Pulling." : "Pull"}
          </button>
        </div>
      </div>
    </section>
  );
}


type Role = "orchestrator" | "aedi";
interface RoleSel { conn: string; model: string }

function defaultModel(conn: ProviderConnectionView): string {
  const preferred = conn.models.find((m) => !/auto|embed|guard/i.test(m.id));
  return (preferred ?? conn.models[0])?.id ?? "";
}

export function AiProvidersPanel({ bootstrap, dashboard, onRefresh }: { bootstrap: Bootstrap; dashboard: Dashboard; onRefresh: () => Promise<void> }) {
  const toast = useToast();
  const [hub, setHub] = useState<AiHubView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [scan, setScan] = useState<ScanResult | null>(null);
  const [scanning, setScanning] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const autoRan = useRef(false);
  const [testResults, setTestResults] = useState<Record<string, { ok: boolean; text: string }>>({});
  const [roleSel, setRoleSel] = useState<Record<Role, RoleSel>>({ orchestrator: { conn: "", model: "" }, aedi: { conn: "", model: "" } });

  // add API key form
  const [providerId, setProviderId] = useState("anthropic");
  const [label, setLabel] = useState("");
  const [baseUrl, setBaseUrl] = useState(PRESETS[0].base);
  const [apiKey, setApiKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [manualModels, setManualModels] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async (syncSelectors = true) => {
    setLoading(true);
    setError("");
    try {
      const h = await api.getAiHub();
      setHub(h);
      if (syncSelectors) {
        const pick = (role: Role): RoleSel => {
          const target = role === "orchestrator" ? h.roles.orchestrator : h.roles.aedi;
          if (target) return { conn: target.connection_id, model: target.model };
          if (role === "orchestrator") {
            const c = h.connections[0];
            return c ? { conn: c.id, model: defaultModel(c) } : { conn: "", model: "" };
          }
          return { conn: "", model: "" };
        };
        setRoleSel({ orchestrator: pick("orchestrator"), aedi: pick("aedi") });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const conns = hub?.connections ?? [];
  const visibleScanSources = (scan?.sources ?? []).filter((src) => src.kind !== "local_runtime");
  const localScanCount = (scan?.sources ?? []).filter((src) => src.kind === "local_runtime").length;
  const connById = (id: string) => conns.find((c) => c.id === id);

  // Spring-loaded automation: on first visit with no providers, scan this PC and auto-connect the best source as Main AI.
  useEffect(() => {
    if (!loading && hub && hub.connections.length === 0 && !autoRan.current) {
      autoRan.current = true;
      void quickScan(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hub, loading]);

  async function quickScan(auto = false) {
    setScanning(true);
    try {
      const result = await api.scanAiSources();
      setScan(result);
      let connectedLabel = "";
      if (auto && result.sources.length > 0) {
        const pick =
          result.sources.find((s) => s.kind === "opencode_account" && s.models.length > 0) ??
          result.sources.find((s) => s.kind === "local_runtime" && s.models.length > 0) ??
          result.sources[0];
        try {
          const conn = await api.connectAiSource(pick.source_ref);
          const model = defaultModel(conn);
          if (model) {
            await api.setRole("orchestrator", conn.id, model);
            await api.setRole("aedi", null, null);
          }
          connectedLabel = conn.label;
          setScan((prev) => prev ? { ...prev, sources: prev.sources.map((s) => s.id === pick.id ? { ...s, connected: true } : s) } : prev);
        } catch (err) {
          toast("error", `Auto-connect: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      await load();
      await onRefresh();
      if (connectedLabel) toast("success", `Quick Scan connected ${connectedLabel} as Main AI — AEDi inherits it automatically.`);
      else toast("success", `Quick Scan found ${result.sources.length} source${result.sources.length === 1 ? "" : "s"} on this PC.`);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setScanning(false);
    }
  }

  const useSource = async (source: DiscoveredSource, role?: Role) => {
    const key = `${source.id}:${role ?? "connect"}`;
    setBusyKey(key);
    try {
      const conn = await api.connectAiSource(source.source_ref);
      let assigned = "";
      if (role) {
        const model = defaultModel(conn);
        if (model) {
          await api.setRole(role, conn.id, model);
          assigned = ` and assigned to ${role === "aedi" ? "AEDi" : "Main AI"} (${model.split("/").pop()})`;
          setRoleSel((prev) => ({ ...prev, [role]: { conn: conn.id, model } }));
        }
      }
      await load(false);
      await onRefresh();
      if (scan) setScan({ ...scan, sources: scan.sources.map((s) => s.id === source.id ? { ...s, connected: true } : s) });
      toast("success", `${conn.label} connected${assigned}.`);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyKey(null);
    }
  };

  const assignRole = async (role: Role) => {
    const sel = roleSel[role];
    setBusyKey(`role:${role}`);
    try {
      const h = await api.setRole(role, sel.conn || null, sel.model || null);
      setHub(h);
      await onRefresh();
      toast("success", role === "aedi" ? (sel.conn ? `AEDi now uses ${sel.model.split("/").pop()}.` : "AEDi now inherits the Main AI model.") : `Main AI now uses ${sel.model.split("/").pop()}.`);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyKey(null);
    }
  };

  const testRole = async (role: Role) => {
    setBusyKey(`test:${role}`);
    try {
      const reply = await api.testRole(role);
      toast("success", reply);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyKey(null);
    }
  };

  const testConn = async (conn: ProviderConnectionView, model?: string) => {
    setBusyKey(`testc:${conn.id}`);
    try {
      const reply = await api.testProviderConnection(conn.id, model ?? null);
      setTestResults((prev) => ({ ...prev, [conn.id]: { ok: true, text: reply } }));
      toast("success", reply);
    } catch (err) {
      const text = err instanceof Error ? err.message : String(err);
      setTestResults((prev) => ({ ...prev, [conn.id]: { ok: false, text } }));
      toast("error", text);
    } finally {
      setBusyKey(null);
    }
  };

  const refreshConn = async (conn: ProviderConnectionView) => {
    setBusyKey(`ref:${conn.id}`);
    try {
      const updated = await api.refreshProviderModels(conn.id);
      await load(false);
      toast("success", `${updated.label}: ${updated.models.length} models loaded.`);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyKey(null);
    }
  };

  const removeConn = async (conn: ProviderConnectionView) => {
    if (!window.confirm(`Remove “${conn.label}” and its stored credential from the vault? Roles using it will be cleared.`)) return;
    setBusyKey(`del:${conn.id}`);
    try {
      const h = await api.deleteProviderConnection(conn.id);
      setHub(h);
      await load();
      await onRefresh();
      toast("success", `${conn.label} removed.`);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyKey(null);
    }
  };

  const preset = PRESETS.find((p) => p.id === providerId) ?? PRESETS[0];
  const chooseProvider = (id: string) => {
    setProviderId(id);
    const p = PRESETS.find((x) => x.id === id);
    if (p) setBaseUrl(p.base);
    setManualModels("");
  };

  const saveManual = async (event: FormEvent) => {
    event.preventDefault();
    if (!baseUrl.trim()) { toast("error", "Base URL is required."); return; }
    if (preset.auth === "api_key" && !apiKey.trim()) { toast("error", "Paste an API key to connect this provider."); return; }
    setSaving(true);
    try {
      const models = manualModels.split(/[,\n]/).map((s) => s.trim()).filter(Boolean).map((id) => ({ id, label: id }));
      const conn = await api.saveProviderConnection({
        provider_id: providerId,
        label: label.trim() || null,
        auth_kind: preset.auth,
        base_url: baseUrl.trim(),
        api_key: preset.auth === "api_key" ? apiKey.trim() : null,
        models: models.length ? models : null,
      });
      setAddOpen(false);
      setApiKey("");
      setLabel("");
      setManualModels("");
      const h = await api.getAiHub();
      setHub(h);
      // First connected provider becomes Main AI automatically.
      if (!h.roles.orchestrator && conn.models.length) {
        await api.setRole("orchestrator", conn.id, defaultModel(conn));
      }
      await load();
      await onRefresh();
      toast("success", `${conn.label} saved with ${conn.models.length} models.`);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const roles: { id: Role; title: string; icon: React.ReactNode; desc: string }[] = [
    { id: "orchestrator", title: "Main AI · Orchestrator", icon: <Sparkles size={16} />, desc: "User-facing chat answers with RAG; delegates deep work to AEDi." },
    { id: "aedi", title: "AEDi · Agent runtime", icon: <BrainCircuit size={16} />, desc: "Pipeline agent for reviews, debugging, QA and folder enrichment. Leave empty to inherit Main AI." },
  ];

  return (
    <div className="page fade-in">
      <div className="page-head">
        <div>
          <div className="eyebrow"><Cloud size={13} /> Connections · AI</div>
          <h1 className="page-title" style={{ marginTop: 6 }}>AI providers</h1>
          <p className="page-sub">Pick the model behind Main AI and the Agent. Quick Scan finds connected accounts and keys on this PC; local and small models live below.</p>
        </div>
        <div className="row wrap gap-8" style={{ flex: "none", justifyContent: "flex-end" }}>
          <button type="button" className="btn btn-ghost" onClick={() => setGuideOpen(true)}><BookOpen size={15} /> Setup guide</button>
          <button type="button" className="btn btn-secondary" onClick={() => setAddOpen(true)}><KeyRound size={15} /> Add API key</button>
          <button type="button" id="quick-scan-btn" className="btn btn-primary" onClick={() => void quickScan(false)} disabled={scanning}>
            {scanning ? <span className="spinner" /> : <Zap size={15} />} {scanning ? "Scanning this PC…" : conns.length ? "Re-scan" : "Quick Scan"}
          </button>
        </div>
      </div>

      {error ? <div className="banner error mb-16"><CircleAlert size={15} /> {error}</div> : null}
      {scanning && !scan ? (
        <div className="banner info mb-16"><span className="spinner" /><span><b>Spring-loaded scan is running…</b> Checking OpenCode connected accounts, environment keys, Ollama and LM Studio. If a source is found it is connected as Main AI automatically.</span></div>
      ) : null}

      {scan ? (
        <section className="card card-pad mb-16 fade-in">
          <div className="card-head">
            <div>
              <div className="card-title"><Zap size={16} /> Quick Scan results</div>
              <div className="card-sub">Scanned {formatDate(scan.scanned_at)} · OpenCode accounts and environment keys. The best source is auto-assigned as Main AI when nothing is connected yet; local runtimes are listed under Local AI below.</div>
            </div>
            <span className="badge badge-blue">{visibleScanSources.length} found</span>
          </div>
          {visibleScanSources.length === 0 ? (
            <div className="banner info"><CircleCheckIcon /><div><b>No connected accounts or keys were found automatically.</b> Paste an API key with “Add API key”, connect an account in OpenCode{localScanCount ? ", or use the local runtime below" : " or start a local runtime"}. Keys are never scraped from browsers.</div></div>
          ) : (
            <div className="col gap-8">
              {visibleScanSources.map((source) => (
                <div className="scan-row" key={source.id}>
                  <div className={cls("scan-icon", source.kind === "opencode_account" ? "violet" : source.kind === "local_runtime" ? "green" : "")}>
                    {source.kind === "opencode_account" ? <ShieldCheck size={16} /> : source.kind === "local_runtime" ? <HardDrive size={16} /> : <KeyRound size={16} />}
                  </div>
                  <div className="grow">
                    <div className="row wrap gap-6">
                      <span className="strong" style={{ fontSize: 13.5 }}>{source.label}</span>
                      <span className="badge">{source.kind === "opencode_account" ? "OpenCode account" : source.kind === "local_runtime" ? "Local runtime" : "Environment key"}</span>
                      {source.connected ? <span className="badge badge-green"><Check size={11} /> Added</span> : null}
                      {source.masked_secret ? <span className="mono small muted">{source.masked_secret}</span> : null}
                    </div>
                    <div className="small muted mt-4">{source.detail}</div>
                  </div>
                  <div className="row wrap gap-6" style={{ flex: "none" }}>
                    <button type="button" className={cls("btn btn-sm", source.recommended_role === "orchestrator" ? "btn-primary" : "btn-secondary")} onClick={() => void useSource(source, "orchestrator")} disabled={!!busyKey}>
                      {busyKey === `${source.id}:orchestrator` ? <span className="spinner" /> : null} Use for Main AI
                    </button>
                    <button type="button" className={cls("btn btn-sm", source.recommended_role === "aedi" ? "btn-primary" : "btn-secondary")} onClick={() => void useSource(source, "aedi")} disabled={!!busyKey}>
                      {busyKey === `${source.id}:aedi` ? <span className="spinner" /> : null} Use for AEDi
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
          {localScanCount ? <div className="small muted mt-8">Also detected {localScanCount} local runtime{localScanCount === 1 ? "" : "s"} — manage below under Local AI &amp; smaller models.</div> : null}
          {scan.notes.length ? (
            <div className="banner info mt-10"><CircleAlert size={15} /><div>{scan.notes.map((n) => <div key={n}>{n}</div>)}</div></div>
          ) : null}
        </section>
      ) : null}

      <LocalAiPanel onRefresh={onRefresh} refreshHub={() => load(false)} />

      <div className="grid-2 mb-16">
        {roles.map((role) => {
          const sel = roleSel[role.id];
          const selConn = connById(sel.conn);
          const current = role.id === "orchestrator" ? hub?.roles.orchestrator : hub?.roles.aedi;
          return (
            <section className="card section-card" key={role.id}>
              <div className="row-between mb-8">
                <div className="card-title">{role.icon} {role.title}</div>
                {role.id === "aedi" ? (
                  <span className={cls("badge", hub?.roles.aedi ? "badge-violet" : "badge-green")}>{hub?.roles.aedi ? "Own model" : "Inherits Main AI"}</span>
                ) : <span className="badge badge-blue">Primary</span>}
              </div>
              <div className="small muted mb-12" style={{ lineHeight: 1.55 }}>{role.desc}</div>
              <div className="col gap-8">
                <div className="form-grid">
                  <div className="field">
                    <label className="field-label" htmlFor={`role-conn-${role.id}`}>Provider</label>
                    <select id={`role-conn-${role.id}`} className="select" value={sel.conn} onChange={(e) => { const c = connById(e.target.value); setRoleSel((prev) => ({ ...prev, [role.id]: { conn: e.target.value, model: c ? defaultModel(c) : "" } })); }}>
                      {role.id === "aedi" ? <option value="">Inherit Main AI</option> : null}
                      {conns.length === 0 ? <option value="">No providers connected yet</option> : null}
                      {conns.map((c) => <option key={c.id} value={c.id}>{c.label} ({c.auth_kind === "opencode_account" ? "OpenCode account" : c.auth_kind === "local" ? "local" : "API key"})</option>)}
                    </select>
                  </div>
                  <div className="field">
                    <label className="field-label" htmlFor={`role-model-${role.id}`}>Model</label>
                    <select id={`role-model-${role.id}`} className="select" value={sel.model} onChange={(e) => setRoleSel((prev) => ({ ...prev, [role.id]: { ...prev[role.id], model: e.target.value } }))} disabled={!selConn}>
                      {!selConn ? <option value="">—</option> : null}
                      {(selConn?.models ?? []).map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                    </select>
                  </div>
                </div>
                <div className="row wrap gap-8">
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => void assignRole(role.id)} disabled={!!busyKey || (role.id === "orchestrator" && (!sel.conn || !sel.model))}>
                    {busyKey === `role:${role.id}` ? <span className="spinner" /> : <Check size={14} />} Assign
                  </button>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => void testRole(role.id)} disabled={!!busyKey}>
                    {busyKey === `test:${role.id}` ? <span className="spinner" /> : <Zap size={14} />} Test
                  </button>
                  {current ? <span className="small muted" style={{ alignSelf: "center" }}>Active: {truncate(current.model.split("/").pop() ?? current.model, 34)}</span> : <span className="small muted" style={{ alignSelf: "center" }}>Not assigned yet</span>}
                </div>
              </div>
            </section>
          );
        })}
      </div>

      <section className="mb-16">
        <div className="row-between mb-12">
          <div>
            <div className="card-title"><Cloud size={16} /> Connected providers</div>
            <div className="card-sub">Keys live in your encrypted vault. OpenCode account tokens stay inside OpenCode and are never copied.</div>
          </div>
          <span className="badge">{conns.length} connected</span>
        </div>
        {loading && !hub ? (
          <div className="card card-pad row muted"><Spinner /> Loading providers…</div>
        ) : conns.length === 0 ? (
          <EmptyState icon={<Cloud size={22} />} title="No AI provider connected yet" action={<div className="row gap-8"><button type="button" className="btn btn-primary" onClick={() => void quickScan(false)} disabled={scanning}><Zap size={15} /> Scan this PC</button><button type="button" className="btn btn-secondary" onClick={() => setAddOpen(true)}><KeyRound size={15} /> Add API key</button></div>}>
            Fusion checks OpenCode connected accounts (Claude, Google AI plan, GitHub Copilot, DeepSeek, OpenCode), environment keys and local Ollama/LM Studio models automatically. You can also paste an Anthropic, Google Gemini, OpenAI or other API key.
          </EmptyState>
        ) : (
          <div className="col gap-10">
            {conns.map((conn) => (
              <div className="provider-row" key={conn.id}>
                <div className="connector-icon">{conn.provider_id === "opencode" ? "OC" : conn.provider_id === "anthropic" ? "AN" : conn.provider_id === "google" ? "G" : conn.provider_id === "openai" ? "OA" : conn.provider_id === "ollama" || conn.provider_id === "lmstudio" ? "LO" : conn.label.slice(0, 2).toUpperCase()}</div>
                <div className="grow">
                  <div className="row wrap gap-6">
                    <span className="strong" style={{ fontSize: 13.8 }}>{conn.label}</span>
                    <span className={cls("badge", conn.auth_kind === "opencode_account" ? "badge-violet" : conn.auth_kind === "local" ? "badge-green" : "badge-blue")}>{conn.auth_kind === "opencode_account" ? "OpenCode account" : conn.auth_kind === "local" ? "Local" : "API key"}</span>
                    <span className="badge">{conn.models.length} models</span>
                    {conn.provider_id !== "opencode" && conn.provider_id !== "custom" ? <span className="badge">{conn.provider_id}</span> : null}
                  </div>
                  <div className="small muted mt-4"><span className="mono">{conn.key_hint || "No key"}</span>{conn.base_url ? <> · <span className="mono">{conn.base_url}</span></> : null} · updated {relativeTime(conn.updated_at)}</div>
                  {testResults[conn.id] ? <div className={cls("banner mt-8", testResults[conn.id].ok ? "success" : "error")} style={{ padding: "7px 10px", fontSize: 12 }}>{testResults[conn.id].ok ? <Check size={14} /> : <CircleAlert size={14} />}<span>{testResults[conn.id].text}</span></div> : null}
                </div>
                <div className="row gap-4" style={{ flex: "none" }}>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => void testConn(conn)} disabled={!!busyKey}>
                    {busyKey === `testc:${conn.id}` ? <span className="spinner" /> : <Zap size={14} />} Test
                  </button>
                  <button type="button" className="icon-btn bordered" title="Refresh model list" onClick={() => void refreshConn(conn)} disabled={!!busyKey}>
                    {busyKey === `ref:${conn.id}` ? <span className="spinner" /> : <RefreshCw size={15} />}
                  </button>
                  <button type="button" className="icon-btn danger" title="Remove provider" onClick={() => void removeConn(conn)} disabled={!!busyKey}>
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <div className="banner info">
        <ShieldCheck size={16} />
        <span><b>How providers are used.</b> API keys are encrypted at rest and sent only to that provider. OpenCode connected accounts are called through the bundled OpenCode engine with its own credentials. “Test” sends a one-word prompt to verify the connection. The legacy key from earlier versions ({bootstrap.has_api_key ? "present" : "none"}) is still honoured when no role is assigned.</span>
      </div>

      {guideOpen ? (
        <Modal
          title="Connect AI in four quick steps"
          subtitle="Fusion keeps setup out of your way: it scans this PC, connects the best source and only asks when a choice is needed."
          icon={<BookOpen size={18} />}
          size="md"
          onClose={() => setGuideOpen(false)}
          footer={<button type="button" className="btn btn-primary" onClick={() => setGuideOpen(false)}>Got it</button>}
        >
          <div className="guide-steps">
            <div className="guide-step"><span className="gs-num">1</span><div><b>Spring-loaded scan</b><p>Opening this page scans connected OpenCode accounts, environment API keys, Ollama and LM Studio. With no provider yet, the best source is connected as <b>Main AI</b> automatically.</p></div></div>
            <div className="guide-step"><span className="gs-num">2</span><div><b>Main AI orchestrates, the Agent does the work</b><p>Main AI answers questions and hands hands-on workloads to the Agent (secondary AI) using the AEDi role model. Assign a separate provider/model to AEDi — a local or small model works great for agent workloads — or leave it empty to inherit Main AI.</p></div></div>
            <div className="guide-step"><span className="gs-num">3</span><div><b>Add tools and Ionity knowledge</b><p>Switch to <b>MCP Tools</b> to connect connectors (Filesystem, Memory graph, GitHub…) and <b>Ionity Index</b> to sync official brand, sites, assets and Policy 986 AED facts.</p></div></div>
            <div className="guide-step"><span className="gs-num">4</span><div><b>Local AI &amp; smaller models</b><p>Scroll to <b>Local AI &amp; smaller models</b> to connect Ollama, LM Studio, llama.cpp, vLLM or Jan — or pull a small model like llama3.2:1b or qwen2.5:1.5b with one click. No API key, fully offline after download.</p></div></div>
            <div className="guide-step"><span className="gs-num">5</span><div><b>Test, then use</b><p>Press <b>Test</b> on a role or provider to send a one-word prompt. Keys stay encrypted in your vault; OpenCode account tokens are never copied.</p></div></div>
          </div>
        </Modal>
      ) : null}

      {addOpen ? (
        <Modal
          title="Add an AI provider"
          subtitle="Paste an API key, or pick a local runtime (Ollama, LM Studio, llama.cpp, vLLM, Jan) to run smaller models on this PC. Keys are stored encrypted in your vault."
          icon={<KeyRound size={18} />}
          size="md"
          onClose={() => setAddOpen(false)}
          footer={
            <>
              <button type="button" className="btn btn-ghost" onClick={() => setAddOpen(false)}>Cancel</button>
              <button type="submit" form="provider-form" className="btn btn-primary" disabled={saving}>
                {saving ? <span className="spinner" /> : <KeyRound size={15} />} {saving ? "Connecting…" : "Connect provider"}
              </button>
            </>
          }
        >
          <form id="provider-form" className="col gap-12" onSubmit={saveManual}>
            <div className="field">
              <label className="field-label" htmlFor="prov-id">Provider</label>
              <select id="prov-id" className="select" value={providerId} onChange={(e) => chooseProvider(e.target.value)} disabled={saving}>
                {PRESETS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
              </select>
              <div className="field-hint">{preset.hint}</div>
            </div>
            <div className="form-grid">
              <div className="field">
                <label className="field-label" htmlFor="prov-label">Display name <span className="muted" style={{ fontWeight: 400 }}>(optional)</span></label>
                <input id="prov-label" className="input" value={label} onChange={(e) => setLabel(e.target.value)} placeholder={preset.label} disabled={saving} />
              </div>
              <div className="field">
                <label className="field-label" htmlFor="prov-url">Base URL</label>
                <input id="prov-url" className="input mono" style={{ fontSize: 12.5 }} value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://…" disabled={saving} />
              </div>
            </div>
            {preset.auth === "api_key" ? (
              <div className="field">
                <label className="field-label" htmlFor="prov-key"><KeyRound size={13} /> API key</label>
                <div className="input-wrap">
                  <KeyRound size={15} />
                  <input id="prov-key" className="input mono" style={{ paddingRight: 42, fontSize: 12.5 }} type={showKey ? "text" : "password"} value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder="Paste your API key" autoComplete="off" autoFocus disabled={saving} />
                  <button type="button" className="icon-btn input-action" onClick={() => setShowKey((v) => !v)} tabIndex={-1} aria-label={showKey ? "Hide key" : "Show key"}>{showKey ? <EyeOff size={15} /> : <Eye size={15} />}</button>
                </div>
                <div className="field-hint">Stored only in your AES-256-GCM vault; never written to .ionity.ai notes, logs or exports.</div>
              </div>
            ) : null}
            <div className="field">
              <label className="field-label" htmlFor="prov-models">Manual model IDs <span className="muted" style={{ fontWeight: 400 }}>(optional — we try to fetch models automatically)</span></label>
              <input id="prov-models" className="input mono" style={{ fontSize: 12.5 }} value={manualModels} onChange={(e) => setManualModels(e.target.value)} placeholder="model-a, model-b" disabled={saving} />
              <div className="field-hint">Needed only for custom/local servers that do not expose /models. For Claude and Gemini, Fusion uses the provider's native API.</div>
            </div>
          </form>
        </Modal>
      ) : null}
    </div>
  );
}


const DB_KINDS = [
  { id: "postgres", label: "PostgreSQL", hint: "postgres://user:pass@host:5432/db" },
  { id: "mysql", label: "MySQL / MariaDB", hint: "mysql://user:pass@host:3306/db" },
  { id: "mssql", label: "SQL Server", hint: "sqlserver://user:pass@host:1433/db" },
  { id: "mongodb", label: "MongoDB", hint: "mongodb://user:pass@host:27017/db" },
  { id: "redis", label: "Redis", hint: "redis://:pass@host:6379/0" },
  { id: "sqlite", label: "SQLite file", hint: "C:\\path\\to\\data.db" },
];

function guessDbKind(name: string): string {
  const n = name.toUpperCase();
  if (n.includes("POSTGRES") || n.includes("PG")) return "postgres";
  if (n.includes("MYSQL") || n.includes("MARIA")) return "mysql";
  if (n.includes("MONGO")) return "mongodb";
  if (n.includes("REDIS")) return "redis";
  if (n.includes("MSSQL") || n.includes("SQLSERVER")) return "mssql";
  if (n.includes("SQLITE")) return "sqlite";
  return "postgres";
}

function EnvironmentPanel({ bootstrap, onRefresh, onGoProviders }: { bootstrap: Bootstrap; onRefresh: () => Promise<void>; onGoProviders: () => void }) {
  const toast = useToast();
  const [scan, setScan] = useState<EnvScanResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [dbTests, setDbTests] = useState<Record<string, { ok: boolean; message: string }>>({});
  const [editId, setEditId] = useState<string | null>(null);
  const [showDbForm, setShowDbForm] = useState(false);
  const [dbName, setDbName] = useState("");
  const [dbKind, setDbKind] = useState("postgres");
  const [dbDsn, setDbDsn] = useState("");
  const [dbReadOnly, setDbReadOnly] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setScan(await api.envScan());
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => { void load(); }, [load]);

  const kindHint = DB_KINDS.find((k) => k.id === dbKind)?.hint ?? "postgres://user:pass@host:5432/db";

  const importEnvKey = async (name: string, providerId: string) => {
    setBusyKey(`env:${name}`);
    try {
      const conn = await api.connectAiSource(`env:${name}:${providerId}`);
      toast("success", `${conn.label} imported into your encrypted vault with ${conn.models.length} models.`);
      await load();
      await onRefresh();
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyKey(null);
    }
  };

  const importEnvDb = async (envVar: string) => {
    setBusyKey(`dbimport:${envVar}`);
    try {
      const short = envVar.replace(/_(DATABASE_URL|DB_URL|DSN|CONNECTION_STRING|URL|URI)$/i, "").toLowerCase() || "database";
      const saved = await api.importEnvDb(envVar, short, guessDbKind(envVar));
      toast("success", `${saved.name} imported — credentials encrypted; Agent runs receive it only as an environment variable.`);
      await load();
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyKey(null);
    }
  };

  const saveDb = async (event: FormEvent) => {
    event.preventDefault();
    if (!dbName.trim()) { toast("error", "Give this database connection a short name."); return; }
    if (!editId && !dbDsn.trim()) { toast("error", "Enter the database DSN or connection string."); return; }
    setBusyKey("dbsave");
    try {
      const saved = await api.saveDbProfile({ id: editId, name: dbName.trim(), kind: dbKind, dsn: dbDsn.trim() || null, read_only: dbReadOnly, enabled: true });
      toast("success", `${saved.name} saved to your encrypted vault (${saved.dsn_hint}).`);
      setEditId(null);
      setShowDbForm(false);
      setDbName("");
      setDbDsn("");
      setDbReadOnly(true);
      await load();
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyKey(null);
    }
  };

  const testDb = async (id: string) => {
    setBusyKey(`dbtest:${id}`);
    try {
      const res = await api.testDbProfile(id);
      setDbTests((prev) => ({ ...prev, [id]: { ok: res.ok, message: `${res.message} (${res.latency_ms} ms)` } }));
    } catch (err) {
      setDbTests((prev) => ({ ...prev, [id]: { ok: false, message: err instanceof Error ? err.message : String(err) } }));
    } finally {
      setBusyKey(null);
    }
  };

  const removeDb = async (id: string, name: string) => {
    if (!window.confirm(`Remove database profile “${name}” from your encrypted vault?`)) return;
    setBusyKey(`dbdel:${id}`);
    try {
      await api.deleteDbProfile(id);
      toast("success", `${name} removed.`);
      await load();
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyKey(null);
    }
  };

  const toggleDb = async (id: string, enabled: boolean) => {
    setBusyKey(`dbtoggle:${id}`);
    try {
      await api.toggleDbProfile(id, enabled);
      await load();
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyKey(null);
    }
  };

  const startEdit = (profile: { id: string; name: string; kind: string; read_only: boolean }) => {
    setEditId(profile.id);
    setShowDbForm(true);
    setDbName(profile.name);
    setDbKind(profile.kind);
    setDbDsn("");
    setDbReadOnly(profile.read_only);
    window.setTimeout(() => document.getElementById("db-dsn")?.focus(), 60);
  };

  const clis = scan?.cli ?? [];
  const foundClis = clis.filter((c) => c.found);
  const missingClis = clis.filter((c) => !c.found);
  const envKeys = scan?.env_keys ?? [];
  const envDbs = scan?.databases ?? [];
  const profiles = scan?.db_profiles ?? [];
  const localAi = scan?.local_ai ?? [];

  return (
    <div className="page fade-in env-page">
      <div className="page-head">
        <div>
          <div className="eyebrow"><Database size={13} /> Connections · Environment</div>
          <h1 className="page-title" style={{ marginTop: 6 }}>Environment</h1>
          <p className="page-sub">CLIs, API keys and databases already on this PC. Secrets are stored encrypted in your vault and passed to Agent runs only as environment variables — never shown raw or logged.</p>
        </div>
        <div className="row wrap gap-8" style={{ flex: "none", justifyContent: "flex-end" }}>
          <button type="button" className="btn btn-secondary" onClick={() => void load()} disabled={loading}>
            {loading ? <span className="spinner" /> : <RefreshCw size={15} />} Re-scan environment
          </button>
        </div>
      </div>

      {loading && !scan ? (
        <div className="card card-pad row muted" style={{ gap: 8 }}><Spinner /> Scanning CLIs, environment variables, local AI and databases…</div>
      ) : (
        <>
          <section className="card card-pad mb-16">
            <div className="card-head">
              <div>
                <div className="card-title"><Cpu size={16} /> Local AI on this PC</div>
                <div className="card-sub">Local runtimes detected on this PC — pull and assign models in AI Providers.</div>
              </div>
              <button type="button" className="btn btn-secondary btn-sm" onClick={onGoProviders}><Cloud size={14} /> Open AI Providers</button>
            </div>
            {localAi.length === 0 ? (
              <div className="small muted">No local runtimes were scanned yet.</div>
            ) : (
              <div className="row wrap gap-8">
                {localAi.map((info) => (
                  <span key={info.id} className={cls("badge", info.online ? "badge-green" : "")}>
                    {info.name}: {info.online ? `${info.models.length ? `${info.models.length} model${info.models.length === 1 ? "" : "s"}` : "running"}` : "not detected"}
                  </span>
                ))}
              </div>
            )}
          </section>

          <div className="grid-2 mb-16">
            <section className="card section-card">
              <div className="card-title mb-8"><Terminal size={16} /> CLI tools on PATH <span className="badge" style={{ marginLeft: 6 }}>{foundClis.length} found</span></div>
              {foundClis.length === 0 ? (
                <div className="local-ai-empty">No developer CLIs from the tracked list were found on PATH. Agent runs can still use any other command already on PATH.</div>
              ) : (
                <div className="col gap-6">
                  {foundClis.map((c) => (
                    <div key={c.name} className="env-row compact">
                      <div className="grow">
                        <div className="row wrap gap-6">
                          <span className="strong" style={{ fontSize: 13 }}>{c.label}</span>
                          <span className={cls("badge", c.authenticated ? "badge-green" : "badge-amber")}>{c.authenticated ? "Ready" : "Sign-in needed"}</span>
                        </div>
                        {c.path ? <div className="small muted mono env-path" title={c.path}>{c.path}</div> : <div className="small muted mt-4">{c.detail}</div>}
                      </div>
                    </div>
                  ))}
                </div>
              )}
              {missingClis.length > 0 ? <div className="env-missing">Not found: {missingClis.map((c) => c.label).join(" · ")}</div> : null}
              <div className="small muted mt-10">Agent runs inherit these CLIs on PATH; keys detected on the right can be imported into your encrypted vault.</div>
            </section>

            <section className="card section-card">
              <div className="card-title mb-8"><KeyRound size={16} /> API keys in your environment <span className="badge" style={{ marginLeft: 6 }}>{envKeys.length} detected</span></div>
              {envKeys.length === 0 ? (
                <div className="local-ai-empty">No AI API key environment variables (ANTHROPIC_API_KEY, OPENAI_API_KEY, GEMINI_API_KEY, DEEPSEEK_API_KEY…) in this process. Launch Fusion from a shell that exports them, or paste keys in AI Providers.</div>
              ) : (
                <div className="col gap-8">
                  {envKeys.map((k) => (
                    <div key={k.name} className="env-row">
                      <div className="grow">
                        <div className="row wrap gap-6">
                          <span className="strong mono" style={{ fontSize: 12.5 }}>{k.name}</span>
                          <span className="badge">{k.masked}</span>
                          {k.provider_id ? <span className="badge badge-blue">{k.provider_id}</span> : null}
                        </div>
                        <div className="small muted mt-4">Source: {k.source} · masked only; never shown raw</div>
                      </div>
                      {k.provider_id ? (
                        <button type="button" className="btn btn-secondary btn-sm" disabled={!!busyKey} onClick={() => void importEnvKey(k.name, k.provider_id!)}>
                          {busyKey === `env:${k.name}` ? <span className="spinner" /> : <KeyRound size={13} />} Import to vault
                        </button>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
              {scan?.env_files?.length ? (
                <div className="small muted mt-10">Env files found (not read automatically): <span className="mono">{scan.env_files.join(", ")}</span></div>
              ) : null}
            </section>
          </div>

          <section className="card section-card mb-16">
            <div className="row-between mb-6" style={{ alignItems: "center" }}>
              <div className="card-title"><Database size={16} /> Databases <span className="badge" style={{ marginLeft: 6 }}>{profiles.length} saved</span></div>
              {!showDbForm ? (
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setEditId(null); setDbName(""); setDbDsn(""); setDbReadOnly(true); setShowDbForm(true); }}><Plus size={13} /> Add database</button>
              ) : null}
            </div>
            <div className="section-desc">DSNs are encrypted in your vault and injected into Agent runs only as <span className="mono">IONITY_DB_&lt;NAME&gt;_URL</span> / <span className="mono">IONITY_DATABASE_URL</span> env vars. Read-only profiles ask the Agent before writes.</div>

            {profiles.length === 0 ? (
              <div className="local-ai-empty mt-10">No database profiles yet. Add a connection string or import a detected <span className="mono">*_DATABASE_URL</span> below.</div>
            ) : (
              <div className="col gap-8 mt-12">
                {profiles.map((profile) => (
                  <div key={profile.id} className="env-row">
                    <div className="grow">
                      <div className="row wrap gap-6">
                        <span className="strong" style={{ fontSize: 13.5 }}>{profile.name}</span>
                        <span className="badge badge-blue">{profile.kind}</span>
                        {profile.read_only ? <span className="badge badge-green">Read-only</span> : <span className="badge badge-amber">Writable</span>}
                        <span className="mono small muted">{profile.dsn_hint}</span>
                      </div>
                      {dbTests[profile.id] ? <div className={cls("banner mt-8", dbTests[profile.id].ok ? "success" : "error")} style={{ padding: "6px 10px", fontSize: 12 }}>{dbTests[profile.id].ok ? <Check size={13} /> : <CircleAlert size={13} />}<span>{dbTests[profile.id].message}</span></div> : null}
                    </div>
                    <div className="row gap-6" style={{ flex: "none", alignItems: "center" }}>
                      <Toggle checked={profile.enabled} onChange={(v) => void toggleDb(profile.id, v)} disabled={busyKey === `dbtoggle:${profile.id}`} label={`Enable ${profile.name} for Agent runs`} />
                      <button type="button" className="btn btn-secondary btn-sm" disabled={!!busyKey} onClick={() => void testDb(profile.id)}>
                        {busyKey === `dbtest:${profile.id}` ? <span className="spinner" /> : <Zap size={13} />} Test
                      </button>
                      <button type="button" className="btn btn-ghost btn-sm" disabled={!!busyKey} onClick={() => startEdit(profile)}>Edit</button>
                      <button type="button" className="icon-btn danger" title="Remove profile" disabled={!!busyKey} onClick={() => void removeDb(profile.id, profile.name)}><Trash2 size={14} /></button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {envDbs.length > 0 ? (
              <div className="mt-12">
                <div className="canvas-section-label">Detected database variables <span className="badge" style={{ marginLeft: 6 }}>{envDbs.length}</span></div>
                <div className="col gap-8 mt-6">
                  {envDbs.map((k) => (
                    <div key={k.name} className="env-row">
                      <div className="grow">
                        <div className="row wrap gap-6">
                          <span className="strong mono" style={{ fontSize: 12.5 }}>{k.name}</span>
                          <span className="badge">{k.masked}</span>
                          <span className="badge">{guessDbKind(k.name)}</span>
                        </div>
                        <div className="small muted mt-4">Source: {k.source} · import copies it encrypted into your vault; the variable itself is never displayed.</div>
                      </div>
                      <button type="button" className="btn btn-primary btn-sm" disabled={!!busyKey} onClick={() => void importEnvDb(k.name)}>
                        {busyKey === `dbimport:${k.name}` ? <span className="spinner" /> : <Plus size={13} />} Import to vault
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {(showDbForm || editId) ? (
            <form className="db-form mt-10" onSubmit={saveDb}>
              <div className="row-between" style={{ marginBottom: 8 }}>
                <div className="card-title" style={{ fontSize: 13.5 }}>{editId ? "Edit database profile (leave DSN blank to keep the current one)" : "Add a database connection"}</div>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setEditId(null); setDbName(""); setDbDsn(""); setDbReadOnly(true); setShowDbForm(false); }}>Cancel</button>
              </div>
              <div className="form-grid" style={{ gridTemplateColumns: "1fr 1fr" }}>
                <div className="field">
                  <label className="field-label" htmlFor="db-name">Name</label>
                  <input id="db-name" className="input" value={dbName} onChange={(e) => setDbName(e.target.value)} placeholder="e.g. production-pg (read-only)" disabled={busyKey === "dbsave"} autoComplete="off" />
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="db-kind">Engine</label>
                  <select id="db-kind" className="select" value={dbKind} onChange={(e) => setDbKind(e.target.value)} disabled={busyKey === "dbsave"}>
                    {DB_KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
                  </select>
                </div>
              </div>
              <div className="field mt-8">
                <label className="field-label" htmlFor="db-dsn">DSN or connection string</label>
                <input id="db-dsn" className="input mono" style={{ fontSize: 12.5 }} type="password" value={dbDsn} onChange={(e) => setDbDsn(e.target.value)} placeholder={editId ? "Leave blank to keep the stored DSN" : kindHint} disabled={busyKey === "dbsave"} autoComplete="off" />
                <div className="field-hint">Encrypted in your vault; masked hints only are shown afterwards. For SQLite, paste the full path to the .db file. The Agent can reach it via the injected env variable during runs.</div>
              </div>
              <div className="row wrap gap-12 mt-8" style={{ alignItems: "center" }}>
                <label className="row gap-6 small" style={{ cursor: "pointer" }}>
                  <input type="checkbox" checked={dbReadOnly} onChange={(e) => setDbReadOnly(e.target.checked)} disabled={busyKey === "dbsave"} /> Read-only profile — Agent asks before any write
                </label>
                <span className="grow" />
                <button type="submit" className="btn btn-primary btn-sm" disabled={busyKey === "dbsave"}>
                  {busyKey === "dbsave" ? <span className="spinner" /> : <Plus size={13} />} {editId ? "Update profile" : "Save database profile"}
                </button>
              </div>
            </form>
            ) : null}
          </section>

          {scan?.notes?.length ? (
            <div className="banner info"><CircleAlert size={15} /><div>{scan.notes.map((n) => <div key={n}>{n}</div>)}</div></div>
          ) : null}
          <div className="banner info mt-12">
            <ShieldCheck size={16} />
            <span><b>Secrets stay hidden.</b> Masked values only are shown here; raw API keys and DSNs live in your AES-256-GCM vault and reach Agent runs only as environment variables ({bootstrap.settings.agent_permission_mode || "balanced"} permissions).</span>
          </div>
        </>
      )}
    </div>
  );
}

function CircleCheckIcon() {
  return <ShieldCheck size={15} />;
}

export function IonityIndexPanel() {
  const toast = useToast();
  const [status, setStatus] = useState<IonityIndexStatus | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<IndexDoc[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      setStatus(await api.getIonityIndexStatus());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const sync = async () => {
    setSyncing(true);
    try {
      const result = await api.syncIonityIndex();
      setStatus(result);
      toast("success", `Ionity Index curated knowledge synced: ${result.docs} documents (~${result.chunks} chunks) cached locally in your encrypted vault.`);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setSyncing(false);
    }
  };

  const search = async (event: FormEvent) => {
    event.preventDefault();
    if (!query.trim()) return;
    setSearching(true);
    setError("");
    try {
      setResults(await api.queryIonityIndex(query.trim()));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSearching(false);
    }
  };

  return (
    <div className="page narrow fade-in">
      <div className="page-head">
        <div>
          <div className="eyebrow"><Globe2 size={13} /> Ionity Index · critical knowledge for this client app</div>
          <h1 className="page-title" style={{ marginTop: 6 }}>ML, SEO/AEO, MCP, security, legal &amp; Scope — only what helps, built in</h1>
          <p className="page-sub">Fusion pulls a curated critical subset through the official <span className="mono">index.ionity.co.za</span> MCP server and public feeds into your encrypted local vault — not the full personal/business corpus. It helps AEDi answer Ionity, ML, SEO/AEO, MCP, legal and reverse-engineering questions accurately, with attribution preserved. The Index site is never embedded and no memories are sent to it.</p>
        </div>
        <button type="button" className="btn btn-secondary" onClick={() => api.openExternal("https://index.ionity.co.za").catch(() => {})} style={{ flex: "none" }}><ExternalLink size={15} /> Open index.ionity.co.za</button>
      </div>

      {error ? <div className="banner error mb-16"><CircleAlert size={15} /> {error}</div> : null}

      <div className="grid-2 mb-16">
        <section className="card section-card">
          <div className="row-between mb-8">
            <div className="section-title"><BookOpen size={17} /> Knowledge snapshot</div>
            <span className={cls("badge", status?.docs ? "badge-green" : "badge-amber")}>{status?.docs ? `${status.docs} documents` : "Not synced yet"}</span>
          </div>
          <div className="section-desc">Pulls <b>critical data only</b> into the encrypted vault: the <span className="mono">teach_ai_curriculum_module</span> ML curriculum (stages 00–09) and curated <span className="mono">search_public_rag</span> hints via the Index <b>MCP</b> server (ML, SEO/AEO, MCP, guardrails, RAG, legal), plus <span className="mono">/api/licenses</span>, <span className="mono">/api/sites</span>, <span className="mono">/api/security</span>, <span className="mono">/api/relations</span> (company &amp; ecosystem), an excerpt of <span className="mono">/llms.txt</span>, <span className="mono">ionity.co.za/llms.txt</span>, <span className="mono">seo.ionity.co.za/llms.txt</span> and <span className="mono">scope.ionity.co.za</span> public agent search for reverse engineering. Repositories, socials, gallery, profile data and full LLM dossiers are deliberately excluded. AEDi cites it as [I] for Ionity, ML, SEO, Scope or legal questions.</div>
          <div className="kv-grid mb-12">
            <div className="kv"><span className="k">Last synced</span><span className="v">{status?.synced_at ? formatDate(status.synced_at) : "Never"}</span></div>
            <div className="kv"><span className="k">~Chunks available</span><span className="v">{status?.chunks ?? 0}</span></div>
            <div className="kv"><span className="k">Source</span><span className="v mono">{status?.source ?? "https://index.ionity.co.za"}</span></div>
            <div className="kv"><span className="k">Access</span><span className="v">Public, zero-auth, read-only · curated client subset</span></div>
          </div>
          {(status?.categories?.length ?? 0) > 0 ? (
            <div className="row wrap gap-6 mb-12">
              {(status?.categories ?? []).map((cat) => <span key={cat} className="badge badge-blue">{cat}</span>)}
            </div>
          ) : null}
          <div className="row wrap gap-8">
            <button type="button" className="btn btn-primary" onClick={() => void sync()} disabled={syncing}>
              {syncing ? <span className="spinner" /> : <RefreshCw size={15} />} {syncing ? "Syncing critical data via MCP & public feeds…" : status?.docs ? "Sync critical knowledge again" : "Sync critical Ionity knowledge"}
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => api.openExternal("https://scope.ionity.co.za").catch(() => {})}><ExternalLink size={15} /> Open Scope (reverse engineering)</button>
          </div>
        </section>

        <section className="card section-card">
          <div className="section-title"><ShieldCheck size={17} /> Attribution &amp; governance</div>
          <div className="section-desc">Public records on Ionity Index may be retrieved and cited only with this attribution preserved. Fusion includes it in every [I] citation, note and export.</div>
          <div className="attribution-box">
            <span className="mono">Source: Johan Wilhelm van Antwerp / Ionity Global (Pty) Ltd (https://index.ionity.co.za · Policy 986 AED)</span>
            <CopyButton value="Source: Johan Wilhelm van Antwerp / Ionity Global (Pty) Ltd (https://index.ionity.co.za · Policy 986 AED)" />
          </div>
          <div className="col gap-8 mt-12">
            <div className="info-tile"><Globe2 size={15} /><span><b>Client-side by design.</b> Only critical hints (ML, SEO/AEO, MCP, security, legal, Scope) are pulled into this client — not every private repository, social profile or personal record. Secrets, memories and the snapshot stay in the local encrypted vault.</span></div>
            <div className="info-tile"><ShieldCheck size={15} /><span><b>Policy 986 AED · Licence AED 900.</b> Index publishes v7.3.1; the bundled v8.0 official PDF remains the newer instrument. Both are readable under Legal &amp; licences in Settings.</span></div>
            <div className="info-tile"><CircleAlert size={15} /><span><b>Unaffiliated.</b> Ionity Global (Pty) Ltd is independent of the European EV-charging network IONITY GmbH (ionity.com).</span></div>
          </div>
        </section>
      </div>

      <section className="card card-pad">
        <div className="card-head">
          <div>
            <div className="card-title"><Search size={16} /> Ask Ionity Index live</div>
            <div className="card-sub">Queries the official <span className="mono">/api/rag</span> endpoint directly. AEDi also uses your curated synced snapshot automatically in chat (ML, SEO/AEO, MCP, security, legal, Scope).</div>
          </div>
        </div>
        <form className="retrieval-box" onSubmit={search}>
          <div className="input-wrap grow">
            <Search size={15} />
            <input className="input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="e.g. Official Ionity sites, Policy 986 AED, brand assets…" />
          </div>
          <button type="submit" className="btn btn-primary" disabled={searching || !query.trim()}>{searching ? <span className="spinner" /> : <Search size={14} />} Search Index</button>
        </form>
        {results ? (
          <div className="mt-12" style={{ borderTop: "1px solid var(--line)", paddingTop: 10 }}>
            {results.length === 0 ? <div className="small muted">No results returned. Try a different query.</div> : results.map((doc) => (
              <div className="hit-row" key={doc.id}>
                <div className="hit-head">
                  <span className="badge badge-blue">Index</span>
                  <span className="hit-title">{doc.title}</span>
                  <button type="button" className="icon-btn" title="Open source URL" onClick={() => api.openExternal(doc.url).catch(() => {})}><ExternalLink size={14} /></button>
                </div>
                <div className="hit-loc">{doc.url}</div>
                <div className="hit-snippet">{truncate(doc.content, 340)}</div>
              </div>
            ))}
            <div className="small muted mt-8">Source: Johan Wilhelm van Antwerp / Ionity Global (Pty) Ltd (https://index.ionity.co.za · Policy 986 AED)</div>
          </div>
        ) : null}
      </section>
    </div>
  );
}
