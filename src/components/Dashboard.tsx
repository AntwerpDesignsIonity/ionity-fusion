import { useState, type FormEvent } from "react";
import {
  Activity as ActivityIcon,
  ArrowRight,
  ArrowUpRight,
  Brain,
  Database,
  FileText,
  FolderOpen,
  Globe2,
  KeyRound,
  Layers,
  MapPin,
  MessageSquare,
  Plug,
  RefreshCw,
  Search,
  Settings as SettingsIcon,
  ShieldCheck,
  Sparkles,
  Terminal,
  Upload,
  Download,
  type LucideIcon,
} from "lucide-react";
import { api } from "../lib/api";
import type { Activity, Bootstrap, Dashboard as DashboardData, ViewId } from "../lib/types";
import { cls, formatDuration, formatShortDate, greeting, relativeTime, truncate, workspaceLabel } from "../lib/format";
import { SearchResults, Spinner } from "./ui";

const ACTIVITY_ICONS: Record<string, LucideIcon> = {
  index: Database,
  chat: MessageSquare,
  agent: Terminal,
  memory: Brain,
  mcp: Plug,
  skill: Sparkles,
  workspace: FolderOpen,
  note: FileText,
  files: Layers,
  security: ShieldCheck,
  export: Upload,
  import: Download,
  settings: SettingsIcon,
  engine: Terminal,
  metadata: MapPin,
};

export function ActivityRow({ activity }: { activity: Activity }) {
  const Icon = ACTIVITY_ICONS[activity.kind] ?? ActivityIcon;
  return (
    <div className="timeline-item">
      <div className={cls("timeline-icon", activity.kind)}><Icon size={14} /></div>
      <div>
        <div className="timeline-title">{activity.title}</div>
        {activity.detail ? <div className="timeline-detail">{truncate(activity.detail, 190)}</div> : null}
      </div>
      <div className="timeline-time" title={formatShortDate(activity.timestamp)}>{relativeTime(activity.timestamp)}</div>
    </div>
  );
}

export function LandingHome({
  dashboard,
  bootstrap,
  opening,
  onBegin,
  onOpenFolder,
  onOpenStats,
}: {
  dashboard: DashboardData;
  bootstrap: Bootstrap;
  opening: boolean;
  onBegin: () => void;
  onOpenFolder: () => void;
  onOpenStats: () => void;
}) {
  const workspace = dashboard.workspace;
  const username = bootstrap.settings.device.username || "there";

  return (
    <div className="landing-open fade-in">
      <div className="landing-core">
        <div className="landing-lockup" aria-label="Ionity Fusion">
          <img className="landing-wordmark" src="/brand/ionity-wordmark-white.png" alt="Ionity" draggable={false} />
          <img className="landing-fusion" src="/brand/ionity-fusion-word-white.png" alt="Fusion" draggable={false} />
        </div>

        <h1 className="landing-title glare-head">
          {greeting()}, {username}
        </h1>

        <button type="button" className="btn btn-primary landing-begin" onClick={onBegin}>
          <Sparkles size={17} />
          <span>Click to begin</span>
          <ArrowRight size={17} />
        </button>

        <div className="landing-links">
          <button type="button" className="landing-link" onClick={onOpenFolder} disabled={opening}>
            <FolderOpen size={13} />
            <span>{workspace ? workspaceLabel(workspace.name) : "Open folder"}</span>
          </button>
          <span className="landing-sep" aria-hidden="true">·</span>
          <button type="button" className="landing-link" onClick={onOpenStats}>
            <Layers size={13} />
            <span>Folders &amp; stats</span>
          </button>
        </div>
      </div>
    </div>
  );
}

export function Dashboard({
  dashboard,
  bootstrap,
  opening,
  indexing,
  onOpenFolder,
  onOpenWorkspace,
  onOpenRootNote,
  onNavigate,
  onIndex,
  onAsk,
}: {
  dashboard: DashboardData;
  bootstrap: Bootstrap;
  opening: boolean;
  indexing: boolean;
  onOpenFolder: () => void;
  onOpenWorkspace: (path: string) => void;
  onOpenRootNote: () => void;
  onNavigate: (view: ViewId) => void;
  onIndex: () => void;
  onAsk: (question: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<Awaited<ReturnType<typeof api.ragSearch>>>([]);
  const [searching, setSearching] = useState(false);
  const [searched, setSearched] = useState(false);
  const [searchError, setSearchError] = useState("");
  const workspace = dashboard.workspace;
  const username = bootstrap.settings.device.username || "there";
  const chunksSub = dashboard.chunks === 0 ? "Open a folder and index it" : `${workspaceLabel(workspace?.name) || "Workspace"} · hybrid vectors + keywords`;
  const providerReady = bootstrap.has_api_key || bootstrap.settings.provider.style === "ollama" || bootstrap.settings.provider.base_url.includes("localhost") || bootstrap.settings.provider.base_url.includes("127.0.0.1");

  const runSearch = async (text: string) => {
    const q = text.trim();
    if (!q) return;
    setSearching(true);
    setSearched(true);
    setSearchError("");
    try {
      setHits(await api.ragSearch(q, 6, false));
    } catch (err) {
      setHits([]);
      setSearchError(err instanceof Error ? err.message : String(err));
    } finally {
      setSearching(false);
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void runSearch(query);
  };

  const suggestions = workspace
    ? ["What is alive in this workspace?", "Summarise the latest changes", "How is my vault secured?"]
    : ["How is my vault secured?", "What is Ionity Fusion?", "How does .ionity.ai memory work?"];

  return (
    <div className="page fade-in">
      <div className="page-head">
        <div>
          <div className="eyebrow"><Sparkles size={13} /> Ionity Fusion · {bootstrap.app_version}</div>
          <h1
            className="page-title glare-head"
            style={{ marginTop: 6 }}
            title={workspace
              ? `AEDi is grounded in ${workspace.name} — ${dashboard.memories} memories, ${dashboard.chunks} indexed chunks and an append-only folder note.`
              : "Open a folder to give AEDi a workspace. Every folder you work in gets an append-only .ionity.ai memory."}
          >
            {greeting()}, {username}
          </h1>
        </div>
        <div className="row gap-8" style={{ flex: "none" }}>
          <button type="button" className="btn btn-secondary" onClick={() => onAsk("")}>
            <MessageSquare size={15} /> Ask AEDi
          </button>
          <button type="button" className="btn btn-primary" onClick={onOpenFolder} disabled={opening}>
            {opening ? <span className="spinner" /> : <FolderOpen size={15} />} Open folder
          </button>
        </div>
      </div>

      <section className="hero">
        <div className="hero-inner">
          <div className="hero-eyebrow"><span className="status-dot blue" /> Cross-system AI workspace</div>
          <h2 className="hero-title" title="Search indexed files, memories, folder notes and Ionity Index before you open a chat.">
            Ask your folders. AEDi remembers what happened where.
          </h2>

          <form className="hero-search" onSubmit={submit}>
            <Search size={17} />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search memory, files and notes…"
              aria-label="Search memory, files and notes"
            />
            <button type="submit" className="btn btn-white btn-sm" disabled={searching || !query.trim()}>
              {searching ? <span className="spinner" /> : <Search size={14} />} Retrieve
            </button>
            <button type="button" className="btn btn-sm" style={{ background: "rgba(255,255,255,0.12)", color: "#e0efff", borderColor: "rgba(191,219,254,0.25)" }} onClick={() => onAsk(query)}>
              Ask AEDi <ArrowRight size={14} />
            </button>
          </form>

          <div className="hero-chips">
            {suggestions.map((s) => (
              <button key={s} type="button" className="hero-chip" onClick={() => { setQuery(s); void runSearch(s); }}>{s}</button>
            ))}
          </div>

          {searched ? (
            <div className="hero-results">
              <div className="hero-results-head">
                <span>{searching ? "Retrieving…" : `${hits.length} result${hits.length === 1 ? "" : "s"} for “${truncate(query, 48)}”`}</span>
                <button type="button" className="hero-chip" style={{ padding: "3px 9px" }} onClick={() => onAsk(query || "Tell me about this workspace")}>Continue in chat <ArrowRight size={12} /></button>
              </div>
              {searchError ? <div className="hit-empty">{searchError}</div> : <SearchResults hits={hits} loading={searching} query={query} emptyText="Nothing matched yet. Index a workspace or add a memory, then try again." />}
            </div>
          ) : null}

          <div className="hero-meta">
            <span><ShieldCheck size={13} /> Encrypted vault {bootstrap.has_api_key || providerReady ? "ready" : "· add an AI key in Settings"}</span>
            <span><Globe2 size={13} /> {bootstrap.settings.embedding.engine === "ollama" ? `Embeddings: Ollama ${bootstrap.settings.embedding.ollama_model}` : "Embeddings: offline local vectors"}</span>
            <span><MapPin size={13} /> {bootstrap.settings.geo_consent ? "Location metadata on" : "Location metadata off"}</span>
          </div>
        </div>
      </section>

      <div className="fusion-relations section-gap" role="navigation" aria-label="Workspace relations">
        <button type="button" className="card relation-node rn-blue" onClick={() => onNavigate("workspace")} title={chunksSub}>
          <div className="rn-top">
            <span className="head-ico"><Database size={13} /></span>
            <span className="rn-label">Workspace</span>
            <span className="rn-arrow" aria-hidden="true"><ArrowRight size={13} /></span>
          </div>
          <div className="rn-value">{dashboard.chunks} <span className="rn-unit">chunks</span></div>
          <div className="rn-meta">{workspace ? workspaceLabel(workspace.name) : "No folder open"}</div>
        </button>

        <button type="button" className="card relation-node rn-violet" onClick={() => onNavigate("aedi")} title="Durable facts in the encrypted vault and active AEDi skills">
          <div className="rn-top">
            <span className="head-ico"><Brain size={13} /></span>
            <span className="rn-label">AEDi &amp; Memory</span>
            <span className="rn-arrow" aria-hidden="true"><ArrowRight size={13} /></span>
          </div>
          <div className="rn-value">{dashboard.memories} <span className="rn-unit">mem · {dashboard.skills_enabled}/{dashboard.skills_total} skills</span></div>
          <div className="rn-meta">Local .ionity.ai + vault</div>
        </button>

        <button type="button" className="card relation-node rn-cyan" onClick={() => onNavigate("connectors")} title="Online MCP connectors and AI providers wired into agent runs">
          <div className="rn-top">
            <span className="head-ico"><Plug size={13} /></span>
            <span className="rn-label">Connections</span>
            <span className="rn-arrow" aria-hidden="true"><ArrowRight size={13} /></span>
          </div>
          <div className="rn-value">{dashboard.mcp_online}<span className="rn-unit"> / {dashboard.mcp_total} MCP</span></div>
          <div className="rn-meta">{providerReady ? "AI provider connected" : "Configure provider"}</div>
        </button>

        <button type="button" className="card relation-node rn-emerald" onClick={() => onNavigate("sandbox")} title="WIPO + GDPR/POPIA guardrails and scoped folder permissions">
          <div className="rn-top">
            <span className="head-ico"><ShieldCheck size={13} /></span>
            <span className="rn-label">Sandbox &amp; Guard</span>
            <span className="rn-arrow" aria-hidden="true"><ArrowUpRight size={13} /></span>
          </div>
          <div className="rn-value">Active <span className="rn-unit">WIPO · GDPR</span></div>
          <div className="rn-meta">Encrypted on this PC</div>
        </button>
      </div>

      <div className="split-main section-gap">
        <div className="card card-pad ecosystem-card">
          <div className="card-head">
            <div className="card-title" title="What is alive in this folder right now">
              <span className="head-ico"><FolderOpen size={13} /></span>
              <span className="glare-head">{workspace ? workspaceLabel(workspace.name) : "Active workspace"}</span>
            </div>
            {workspace ? <span className="badge badge-green"><span className="status-dot green" /> .ionity.ai active</span> : null}
          </div>

          {workspace ? (
            <>
              <div className="eco-row">
                <div className="eco-icon"><FolderOpen size={16} /></div>
                <div className="grow">
                  <div className="eco-title ellipsis" title={workspace.path}>{workspace.path}</div>
                  <div className="eco-sub">{workspace.files_indexed} files indexed · {workspace.chunks} chunks · {workspace.last_indexed ? `indexed ${relativeTime(workspace.last_indexed)}` : "not indexed yet"}</div>
                </div>
              </div>
              <div className="eco-row">
                <div className="eco-icon"><FileText size={16} /></div>
                <div className="grow">
                  <div className="eco-title">{workspace.note ? workspace.note.alive.headline : ".ionity.ai folder memory"}</div>
                  <div className="eco-sub">
                    {workspace.note
                      ? `${workspace.note.total_entries} append-only entries · hash chain ${workspace.note.valid_chain ? "intact" : "needs review"}`
                      : "Opening the folder memory…"}
                  </div>
                </div>
              </div>

              {workspace.note && workspace.note.entries.length ? (
                <div style={{ marginTop: 6, paddingTop: 10, borderTop: "1px solid var(--line)" }}>
                  {workspace.note.entries.slice(0, 3).map((entry) => (
                    <div className="row-start" key={entry.seq} style={{ padding: "6px 0" }}>
                      <span className="badge badge-blue" style={{ flex: "none" }}>#{entry.seq}</span>
                      <div className="grow">
                        <div className="eco-title" style={{ fontWeight: 600 }}>{entry.title}</div>
                        <div className="eco-sub">{relativeTime(entry.timestamp)} · {entry.kind}{entry.actor ? ` · ${entry.actor.hostname}` : ""}</div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : null}

              <div className="row wrap gap-8 mt-12">
                <button type="button" className="btn btn-primary btn-sm" onClick={() => onNavigate("workspace")}>
                  <FolderOpen size={14} /> Open workspace
                </button>
                <button type="button" className="btn btn-secondary btn-sm" onClick={onOpenRootNote}>
                  <FileText size={14} /> Folder note
                </button>
                <button type="button" className="btn btn-secondary btn-sm" onClick={onIndex} disabled={indexing}>
                  {indexing ? <span className="spinner" /> : <RefreshCw size={14} />} {indexing ? "Indexing…" : "Re-index"}
                </button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => onNavigate("chat")}>
                  <MessageSquare size={14} /> Chat with AEDi
                </button>
              </div>
            </>
          ) : (
            <div className="empty-state" style={{ background: "var(--surface)" }}>
              <div className="es-icon"><FolderOpen size={22} /></div>
              <h3>Open a folder to begin</h3>
              <p>Fusion writes a <span className="mono">.ionity.ai</span> note in the folder, indexes its text files, and gives AEDi grounded context for every question.</p>
              <div className="mt-16">
                <button type="button" className="btn btn-primary" onClick={onOpenFolder} disabled={opening}>
                  {opening ? <span className="spinner" /> : <FolderOpen size={15} />} Open folder
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="card card-pad">
          <div className="card-head">
            <div className="card-title" title="Every action is logged with device and client metadata">
              <span className="head-ico"><ActivityIcon size={13} /></span>
              <span className="glare-head">All activity, remembered</span>
            </div>
            <button type="button" className="icon-btn" title="Open Vault & privacy" onClick={() => onNavigate("vault")}><ArrowUpRight size={16} /></button>
          </div>
          {dashboard.activity.length ? (
            <div className="timeline">
              {dashboard.activity.slice(0, 8).map((activity) => <ActivityRow key={activity.id} activity={activity} />)}
            </div>
          ) : (
            <div className="muted small" style={{ padding: "18px 0" }}>Activity appears here as you index folders, chat with AEDi, save memories and connect tools.</div>
          )}
        </div>
      </div>

      {dashboard.recent_workspaces.length ? (
        <section className="section-gap">
          <div className="row-between mb-12">
            <div className="card-title" title="Each one carries its own .ionity.ai memory and encrypted index">
              <span className="head-ico"><Layers size={13} /></span>
              <span className="glare-head">Recent folder ecosystems</span>
            </div>
          </div>
          <div className="grid-3">
            {dashboard.recent_workspaces.slice(0, 6).map((ws) => (
              <button key={ws.workspace_id} type="button" className="recent-item" onClick={() => onOpenWorkspace(ws.path)}>
                <div className="ri-icon"><FolderOpen size={16} /></div>
                <div className="grow">
                  <div className="ri-name ellipsis">{workspaceLabel(ws.name)}</div>
                  <div className="ri-path ellipsis" title={ws.path}>{ws.path}</div>
                  <div className="row wrap gap-6 mt-4">
                    {ws.path === workspace?.path ? <span className="badge badge-blue">Active</span> : null}
                    <span className="badge">{ws.files_indexed} files</span>
                    <span className="badge">{ws.chunks} chunks</span>
                  </div>
                </div>
                <div className="ri-meta">
                  {relativeTime(ws.last_opened)}
                  <div style={{ marginTop: 6 }}><ArrowUpRight size={14} /></div>
                </div>
              </button>
            ))}
          </div>
        </section>
      ) : null}

    </div>
  );
}
