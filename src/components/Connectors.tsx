import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  BookOpen,
  Brain,
  CircleAlert,
  Cloud,
  Code2,
  CreditCard,
  ExternalLink,
  FolderOpen,
  Globe,
  Layers,
  Link2,
  MessageSquare,
  Palette,
  Plug,
  Plus,
  Power,
  PowerOff,
  RefreshCw,
  Server,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { api } from "../lib/api";
import type { Bootstrap, Dashboard, McpInstance, McpTemplate, McpTestResult } from "../lib/types";
import { cls, formatShortDate, relativeTime, truncate } from "../lib/format";
import { EmptyState, Modal, Spinner, useToast } from "./ui";

function initials(name: string): string {
  const parts = name.split(/[\s_-]+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return name.slice(0, 2).toUpperCase();
}

function slugName(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

/** Config keys stay as slugs (e.g. "memory-graph"); cards show the friendly template name. */
function prettyName(instance: McpInstance, template?: McpTemplate): string {
  return template && instance.name === slugName(template.name) ? template.name : instance.name;
}

// Official brand marks (Simple Icons, bundled locally under /public/integrations) for the
// platform connectors. Local utility servers keep their neutral category icons.
const LOGO_BY_TEMPLATE: Record<string, string> = {
  github: "github",
  "github-remote": "github",
  "canva-remote": "canva",
  "notion-remote": "notion",
  "linear-remote": "linear",
  "sentry-remote": "sentry",
  "stripe-remote": "stripe",
  "supabase-remote": "supabase",
  "slack": "slack",
  "slack-remote": "slack",
  "figma-remote": "figma",
  "atlassian-remote": "atlassian",
  "google-gmail": "gmail",
  "google-drive": "googledrive",
  "google-calendar": "googlecalendar",
  "google-docs": "googledocs",
  "google-sheets": "googlesheets",
  "google-tasks": "googletasks",
  "google-chat": "googlechat",
  "google-slides": "googleslides",
  "google-people": "google",
  "gdrive": "googledrive",
  "brave-search": "brave",
};

function IntegrationLogo({ templateId, className }: { templateId: string; className?: string }) {
  const slug = LOGO_BY_TEMPLATE[templateId];
  if (!slug) return null;
  return (
    <span className={cls("integration-logo", className)} title="Official platform mark">
      <img src={`/integrations/${slug}.svg`} alt="" />
    </span>
  );
}

/** Catalog sections render in this order; any new backend category lands after these. */
const CATEGORY_ORDER = [
  "Workspace",
  "Developer",
  "Knowledge",
  "Reasoning",
  "Web",
  "Communication",
  "Design",
  "Google",
  "Google Workspace",
  "Finance",
  "Ionity",
  "Remote",
];

const CATEGORY_ICONS: Record<string, LucideIcon> = {
  Workspace: FolderOpen,
  Developer: Code2,
  Knowledge: BookOpen,
  Reasoning: Brain,
  Web: Globe,
  Communication: MessageSquare,
  Design: Palette,
  Google: Cloud,
  "Google Workspace": Cloud,
  Finance: CreditCard,
  Ionity: Sparkles,
  Remote: Link2,
};

function categoryRank(category: string): number {
  const i = CATEGORY_ORDER.indexOf(category);
  return i === -1 ? CATEGORY_ORDER.length : i;
}

export function Connectors({
  dashboard,
  bootstrap,
  onRefresh,
  refreshTick,
}: {
  dashboard: Dashboard;
  bootstrap: Bootstrap;
  onRefresh: () => Promise<void>;
  refreshTick: number;
}) {
  const toast = useToast();
  const [catalog, setCatalog] = useState<McpTemplate[]>([]);
  const [instances, setInstances] = useState<McpInstance[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [guideOpen, setGuideOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, McpTestResult>>({});
  const [busyAll, setBusyAll] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [modalTemplate, setModalTemplate] = useState<McpTemplate | null>(null);
  const [customOpen, setCustomOpen] = useState(false);
  const [connectorName, setConnectorName] = useState("");
  const [fieldValues, setFieldValues] = useState<Record<string, string>>({});
  const [customName, setCustomName] = useState("");
  const [customCmd, setCustomCmd] = useState("");
  const [customEnv, setCustomEnv] = useState("");

  const workspace = dashboard.workspace;

  const refreshInstances = useCallback(async () => {
    setInstances(await api.mcpList());
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError("");
      try {
        const [cat, list] = await Promise.all([api.mcpCatalog(), api.mcpList()]);
        if (!cancelled) {
          setCatalog(cat);
          setInstances(list);
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (refreshTick === 0) return;
    let cancelled = false;
    api.mcpList()
      .then((list) => { if (!cancelled) setInstances(list); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [refreshTick]);

  const templateFor = (id: string) => catalog.find((t) => t.id === id);

  const connectExisting = async (inst: McpInstance, announce = true) => {
    const label = prettyName(inst, templateFor(inst.template_id));
    setBusyId(inst.id);
    if (announce) toast("info", `Starting ${label} and negotiating MCP tools…`);
    try {
      const connected = await api.mcpConnect(inst.id);
      toast("success", `${label} is online · ${connected.tools.length} tool${connected.tools.length === 1 ? "" : "s"} discovered.`);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
      await refreshInstances().catch(() => {});
      await onRefresh().catch(() => {});
    }
  };

  const addAndConnect = async (templateId: string, fields: Record<string, string>, name?: string) => {
    setModalTemplate(null);
    try {
      const inst = await api.addMcpConnector(templateId, fields, name?.trim() ? name.trim() : null);
      setInstances(await api.mcpList());
      toast("info", `${prettyName(inst, templateFor(templateId))} added. Installing package and starting server — first connect can take a moment…`);
      await connectExisting(inst, false);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
      await refreshInstances().catch(() => {});
    }
  };

  const onAddClick = (template: McpTemplate) => {
    if (template.needs_workspace && !workspace) {
      toast("error", "Open a workspace first so the Filesystem server can be scoped to that folder.");
      return;
    }
    if (template.fields.length === 0) {
      void addAndConnect(template.id, {}, undefined);
      return;
    }
    setConnectorName("");
    setFieldValues({});
    setModalTemplate(template);
  };

  const submitFields = (event: FormEvent) => {
    event.preventDefault();
    if (!modalTemplate) return;
    const missing = modalTemplate.fields.filter((f) => f.required && !(fieldValues[f.key] ?? "").trim());
    if (missing.length) {
      toast("error", `Fill in: ${missing.map((f) => f.label).join(", ")}`);
      return;
    }
    void addAndConnect(modalTemplate.id, fieldValues, connectorName);
  };

  const testConnector = async (inst: McpInstance) => {
    const label = prettyName(inst, templateFor(inst.template_id));
    setTestingId(inst.id);
    try {
      const result = await api.mcpTestConnection(inst.id);
      setTestResults((prev) => ({ ...prev, [inst.id]: result }));
      if (result.ok) toast("success", `${label}: ${result.message} (${result.latency_ms} ms)`);
      else toast("error", `${label}: ${result.message}`);
      await refreshInstances().catch(() => {});
      await onRefresh().catch(() => {});
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setTestingId(null);
    }
  };

  const disconnect = async (inst: McpInstance) => {
    const label = prettyName(inst, templateFor(inst.template_id));
    setBusyId(inst.id);
    try {
      await api.mcpDisconnect(inst.id);
      toast("info", `${label} disconnected.`);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
      await refreshInstances().catch(() => {});
      await onRefresh().catch(() => {});
    }
  };

  const remove = async (inst: McpInstance) => {
    const label = prettyName(inst, templateFor(inst.template_id));
    if (!window.confirm(`Remove the “${label}” connector? Its stored settings and tokens are deleted from the vault.`)) return;
    setBusyId(inst.id);
    try {
      await api.mcpRemove(inst.id);
      toast("success", `${label} removed.`);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
      await refreshInstances().catch(() => {});
      await onRefresh().catch(() => {});
    }
  };

  const connectAll = async () => {
    setBusyAll(true);
    try {
      const list = await api.mcpAutoConnect();
      setInstances(list);
      const online = list.filter((i) => i.status === "online").length;
      toast("success", `Auto-connect finished · ${online} of ${list.length} connector${list.length === 1 ? "" : "s"} online.`);
      await onRefresh();
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAll(false);
    }
  };

  const syncConfig = async () => {
    setSyncing(true);
    try {
      const path = await api.syncOpencodeConfig();
      toast("success", `OpenCode config synced → ${truncate(path, 88)}`);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setSyncing(false);
    }
  };

  const submitCustom = async (event: FormEvent) => {
    event.preventDefault();
    if (!customCmd.trim()) return;
    const env: Record<string, string> = {};
    for (const line of customEnv.split(/\r?\n/)) {
      const idx = line.indexOf("=");
      if (idx > 0) {
        const key = line.slice(0, idx).trim();
        const value = line.slice(idx + 1).trim();
        if (key) env[key] = value;
      }
    }
    setCustomOpen(false);
    try {
      const inst = await api.addCustomConnector(customName, customCmd, env);
      setCustomName("");
      setCustomCmd("");
      setCustomEnv("");
      setInstances(await api.mcpList());
      toast("info", `${inst.name} added. Starting server…`);
      await connectExisting(inst, false);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    }
  };

  const offlineAuto = useMemo(() => instances.filter((i) => i.enabled && i.auto_connect && i.status !== "online").length, [instances]);

  /** Catalog grouped into labelled sections by category, keeping backend order inside each section. */
  const catalogSections = useMemo(() => {
    const groups = new Map<string, McpTemplate[]>();
    for (const template of catalog) {
      const key = template.category?.trim() || "Other";
      const list = groups.get(key);
      if (list) list.push(template);
      else groups.set(key, [template]);
    }
    return [...groups.entries()]
      .map(([category, templates], index) => ({ category, templates, index }))
      .sort((a, b) => categoryRank(a.category) - categoryRank(b.category) || a.index - b.index)
      .map(({ category, templates }) => ({ category, templates }));
  }, [catalog]);

  return (
    <div className="page fade-in">
      <div className="page-head">
        <div>
          <div className="eyebrow"><Plug size={13} /> MCP connectors</div>
          <h1 className="page-title" style={{ marginTop: 6 }}>Tools for the agent, wired in one click</h1>
          <p className="page-sub">Fusion provisions local Model Context Protocol servers, performs a real initialize + tools/list handshake, and injects enabled connectors into every OpenCode agent run. Configured on this PC: {bootstrap.settings.device.hostname}.</p>
        </div>
        <div className="row wrap gap-8" style={{ flex: "none", justifyContent: "flex-end" }}>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setGuideOpen(true)}><BookOpen size={14} /> How MCP works</button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void syncConfig()} disabled={syncing}>
            {syncing ? <span className="spinner" /> : <RefreshCw size={14} />} Sync OpenCode config
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void connectAll()} disabled={busyAll || !!busyId || instances.length === 0}>
            {busyAll ? <span className="spinner" /> : <Power size={14} />} {busyAll ? "Connecting all…" : `Connect all${offlineAuto ? ` (${offlineAuto})` : ""}`}
          </button>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setCustomOpen(true)}><Wrench size={14} /> Custom connector</button>
        </div>
      </div>

      <div className="banner info mb-16">
        <ShieldCheck size={16} />
        <span><b>Automated and local.</b> One click installs, connects and discovers tools. Tokens stay in your encrypted vault; enabled tools are injected into AEDi / OpenCode runs automatically. Use <b>Test</b> on an online connector to perform a real read-only tool call.</span>
      </div>

      {error ? <div className="banner error mb-16"><CircleAlert size={15} /> {error}</div> : null}

      <section className="mb-24">
        <div className="row-between mb-12">
          <div>
            <div className="card-title"><Server size={16} /> Your connectors</div>
            <div className="card-sub">Configured on this client{bootstrap.settings.device.client_id ? ` · ${bootstrap.settings.device.client_id.slice(0, 8)}` : ""}</div>
          </div>
          <div className="row gap-6">
            <span className="badge badge-green"><span className="status-dot green" /> {instances.filter((i) => i.status === "online").length} online</span>
            <span className="badge">{instances.length} installed</span>
          </div>
        </div>

        {loading ? (
          <div className="card card-pad row muted"><Spinner /> Loading connectors…</div>
        ) : instances.length === 0 ? (
          <EmptyState icon={<Plug size={22} />} title="No connectors yet">
            Add one from the catalog below. Good first picks: <b>Filesystem</b> (scoped to your workspace), <b>Memory graph</b> and <b>Sequential thinking</b> — they need no tokens.
          </EmptyState>
        ) : (
          <div className="grid-2">
            {instances.map((inst) => {
              const template = templateFor(inst.template_id);
              const busy = busyId === inst.id;
              const connecting = busy && inst.status !== "online";
              const status = busy ? (inst.status === "online" ? "online" : "connecting") : inst.status;
              return (
                <article className="card connector-card" key={inst.id} title={inst.command.join(" ")}>
                  <div className="connector-head">
                    {LOGO_BY_TEMPLATE[inst.template_id] ? (
                      <IntegrationLogo templateId={inst.template_id} className="connector-row-logo" />
                    ) : (
                      <div className="connector-icon">{initials(template?.name ?? inst.name)}</div>
                    )}
                    <div className="grow">
                      <div className="connector-name">
                        {prettyName(inst, template)}
                        {inst.name !== prettyName(inst, template) ? <span className="mono small muted" style={{ fontWeight: 500 }}>{inst.name}</span> : null}
                        <span className="badge badge-blue">{template?.category ?? "Custom"}</span>
                        {inst.auto_connect ? <span className="badge">Auto-connect</span> : null}
                      </div>
                      <div className="small muted mt-4" style={{ lineHeight: 1.5 }}>{template?.description ?? "Custom local MCP server registered with Ionity Fusion."}</div>
                    </div>
                    <span className={cls("badge", status === "online" ? "badge-green" : status === "error" ? "badge-red" : status === "connecting" ? "badge-amber" : "")}>
                      {status === "connecting" ? <span className="spinner" style={{ width: 10, height: 10, borderWidth: 1.5 }} /> : <span className={cls("status-dot", status === "online" ? "green" : status === "error" ? "red" : status === "connecting" ? "amber" : "")} />}
                      {status === "online" ? "Online" : status === "error" ? "Failed" : status === "connecting" ? "Connecting" : "Offline"}
                    </span>
                  </div>
                  {status === "online" && inst.tools.length > 0 ? (
                    <div className="tool-chips">
                      {inst.tools.slice(0, 6).map((tool) => <span className="tool-chip" key={tool.name} title={tool.description}>{tool.name}</span>)}
                      {inst.tools.length > 6 ? <span className="tool-chip more">+{inst.tools.length - 6} more</span> : null}
                    </div>
                  ) : null}
                  {status === "online" ? (
                    <div className="small muted">{inst.tools.length} tools discovered · checked {inst.last_checked ? relativeTime(inst.last_checked) : "just now"}</div>
                  ) : null}
                  {inst.status === "error" && inst.last_error ? (
                    <div className="banner error" style={{ padding: "8px 10px", fontSize: 12 }}><CircleAlert size={14} /><span>{inst.last_error}</span></div>
                  ) : null}
                  {testResults[inst.id] ? (
                    <div className={cls("banner", testResults[inst.id].ok ? "success" : "error")} style={{ padding: "8px 10px", fontSize: 12 }}>
                      {testResults[inst.id].ok ? <ShieldCheck size={14} /> : <CircleAlert size={14} />}
                      <div>
                        <div><b>{testResults[inst.id].ok ? "MCP test passed" : "MCP test failed"}</b> · {testResults[inst.id].protocol} · {testResults[inst.id].latency_ms} ms{testResults[inst.id].tool_called ? ` · tools/call: ${testResults[inst.id].tool_called}` : ""}</div>
                        <div className="muted" style={{ marginTop: 2 }}>{testResults[inst.id].message}{testResults[inst.id].output ? ` → ${truncate(testResults[inst.id].output, 150)}` : ""}</div>
                      </div>
                    </div>
                  ) : null}
                  <div className="connector-actions">
                    {inst.status === "online" ? (
                      <>
                        <button type="button" className="btn btn-secondary btn-sm" onClick={() => void testConnector(inst)} disabled={busy || testingId === inst.id || !!busyId || busyAll}>
                          {testingId === inst.id ? <span className="spinner" /> : <ShieldCheck size={14} />} {testingId === inst.id ? "Testing…" : "Test"}
                        </button>
                        <button type="button" className="btn btn-secondary btn-sm" onClick={() => void disconnect(inst)} disabled={busy || testingId === inst.id}>
                          {busy ? <span className="spinner" /> : <PowerOff size={14} />} Disconnect
                        </button>
                      </>
                    ) : (
                      <button type="button" className="btn btn-primary btn-sm" onClick={() => void connectExisting(inst)} disabled={!!busyId || busyAll}>
                        {busy ? <span className="spinner" /> : <Power size={14} />} {inst.status === "error" ? "Retry connection" : "Connect"}
                      </button>
                    )}
                    <span className="grow" />
                    {inst.last_checked ? <span className="small muted" title={formatShortDate(inst.last_checked)}>{template?.badge ?? "Custom"}</span> : null}
                    <button type="button" className="icon-btn danger" title="Remove connector" onClick={() => void remove(inst)} disabled={!!busyId || busyAll}>
                      <Trash2 size={15} />
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <section>
        <div className="row-between mb-12">
          <div>
            <div className="card-title"><Plus size={16} /> Connector catalog</div>
            <div className="card-sub">Automated setup. Token-based connectors ask once and keep secrets encrypted in your vault.</div>
          </div>
        </div>
        {loading ? (
          <div className="card card-pad row muted"><Spinner /> Loading catalog…</div>
        ) : catalogSections.length === 0 ? (
          <EmptyState icon={<Plug size={22} />} title="No catalog templates">The backend did not return any MCP templates.</EmptyState>
        ) : (
          <div className="catalog-sections">
            {catalogSections.map((section) => {
              const SectionIcon = CATEGORY_ICONS[section.category] ?? Layers;
              return (
                <section className="catalog-section" key={section.category} data-category={section.category}>
                  <div className="catalog-section-head">
                    <span className="catalog-section-icon"><SectionIcon size={13} /></span>
                    <h2 className="catalog-section-title">{section.category}</h2>
                    <span className="catalog-section-count">{section.templates.length}</span>
                    <span className="catalog-section-line" aria-hidden="true" />
                  </div>
                  <div className="catalog-grid">
                    {section.templates.map((template) => {
                      const installed = instances.filter((i) => i.template_id === template.id).length;
                      const blocked = template.needs_workspace && !workspace;
                      return (
                        <article className="card catalog-card" key={template.id} title={`${template.name} — ${template.description}`}>
                          <div className="row-between" style={{ justifyContent: "flex-end" }}>
                            <span className="row gap-6" style={{ alignItems: "center" }}>
                              <span
                                className="quiet-compact cc-info"
                                data-tip={`${template.description} — ${template.command_preview}`}
                                title={`${template.description} — ${template.command_preview}`}
                                aria-label={template.description}
                              />
                              <span className="badge badge-blue">{template.badge}</span>
                            </span>
                          </div>
                          <div className="row gap-10" style={{ alignItems: "center" }}>
                            <IntegrationLogo templateId={template.id} />
                            <div className="connector-name grow" style={{ fontSize: 15 }}>{template.name}{installed ? <span className="badge badge-green">{installed} installed</span> : null}</div>
                          </div>
                          <div className="row-between mt-4">
                            <button type="button" className="btn btn-ghost btn-sm" style={{ paddingLeft: 4 }} onClick={() => api.openExternal(template.website).catch(() => {})}>
                              <ExternalLink size={13} /> Docs
                            </button>
                            <button type="button" className="btn btn-soft btn-sm" onClick={() => onAddClick(template)} disabled={!!busyId || busyAll || blocked} title={blocked ? "Open a workspace first" : "Install and connect"}>
                              <Plus size={14} /> {template.fields.length ? "Configure & add" : "Add & connect"}
                            </button>
                          </div>
                          {blocked ? <div className="small" style={{ color: "var(--amber)" }}>Open a workspace first — this server is scoped to the active folder.</div> : null}
                        </article>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        )}
      </section>

      {guideOpen ? (
        <Modal
          title="How MCP connectors work"
          subtitle="Four steps from catalog to live tools — Fusion automates the plumbing."
          icon={<BookOpen size={18} />}
          size="md"
          onClose={() => setGuideOpen(false)}
          footer={<button type="button" className="btn btn-primary" onClick={() => setGuideOpen(false)}>Got it</button>}
        >
          <div className="guide-steps">
            <div className="guide-step"><span className="gs-num">1</span><div><b>Add &amp; connect</b><p>Pick a connector. Fusion runs <span className="mono">npx -y</span> on first use, caches packages in your chosen download folder, then starts the server hidden.</p></div></div>
            <div className="guide-step"><span className="gs-num">2</span><div><b>Real handshake</b><p>Fusion sends MCP <span className="mono">initialize</span>, then <span className="mono">tools/list</span>, and shows the tools the server exposes.</p></div></div>
            <div className="guide-step"><span className="gs-num">3</span><div><b>Test with a safe call</b><p>The Test button performs a harmless read-only <span className="mono">tools/call</span> when available (e.g. Memory graph's <span className="mono">read_graph</span>) and reports latency and protocol.</p></div></div>
            <div className="guide-step"><span className="gs-num">4</span><div><b>Use in AEDi / OpenCode</b><p>Enabled connectors sync into <span className="mono">opencode/fusion-config.json</span> and every agent run automatically. Tokens are never written to notes.</p></div></div>
          </div>
        </Modal>
      ) : null}

      {modalTemplate ? (
        <Modal
          title={`Add ${modalTemplate.name}`}
          subtitle={modalTemplate.description}
          icon={<Plug size={18} />}
          size="md"
          onClose={() => setModalTemplate(null)}
          footer={
            <>
              <button type="button" className="btn btn-ghost" onClick={() => setModalTemplate(null)}>Cancel</button>
              <button type="submit" form="mcp-add-form" className="btn btn-primary"><Plus size={15} /> Add &amp; connect</button>
            </>
          }
        >
          <form id="mcp-add-form" className="col gap-12" onSubmit={submitFields}>
            <div className="field">
              <label className="field-label" htmlFor="mcp-name">Connector name <span className="muted" style={{ fontWeight: 400 }}>(optional)</span></label>
              <input id="mcp-name" className="input" value={connectorName} onChange={(e) => setConnectorName(e.target.value)} placeholder={`${modalTemplate.name} (default)`} autoFocus />
              <div className="field-hint">Used in the OpenCode config and tool list. Leave blank to use the template name.</div>
            </div>
            {modalTemplate.fields.map((f) => (
              <div className="field" key={f.key}>
                <label className="field-label" htmlFor={`mcp-field-${f.key}`}>{f.label}{f.required ? " *" : ""}</label>
                <input
                  id={`mcp-field-${f.key}`}
                  className="input"
                  type={f.secret ? "password" : "text"}
                  value={fieldValues[f.key] ?? ""}
                  onChange={(e) => setFieldValues((prev) => ({ ...prev, [f.key]: e.target.value }))}
                  placeholder={f.placeholder}
                  autoComplete="off"
                />
                <div className="field-hint">{f.help} {f.env_var ? <span className="mono">→ {f.env_var}</span> : null}</div>
              </div>
            ))}
            <div className="banner info">
              <ShieldCheck size={15} />
              <span>Secret values are stored inside your encrypted vault and only passed to this child process when it runs.</span>
            </div>
          </form>
        </Modal>
      ) : null}

      {customOpen ? (
        <Modal
          title="Add a custom MCP connector"
          subtitle="For any local stdio MCP server you already trust. Fusion will start it, initialize the session and list tools."
          icon={<Wrench size={18} />}
          size="md"
          onClose={() => setCustomOpen(false)}
          footer={
            <>
              <button type="button" className="btn btn-ghost" onClick={() => setCustomOpen(false)}>Cancel</button>
              <button type="submit" form="custom-mcp-form" className="btn btn-primary" disabled={!customCmd.trim()}><Plus size={15} /> Add &amp; connect</button>
            </>
          }
        >
          <form id="custom-mcp-form" className="col gap-12" onSubmit={submitCustom}>
            <div className="field">
              <label className="field-label" htmlFor="custom-name">Name</label>
              <input id="custom-name" className="input" value={customName} onChange={(e) => setCustomName(e.target.value)} placeholder="my-internal-tools" autoFocus />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="custom-cmd">Command</label>
              <input id="custom-cmd" className="input mono" value={customCmd} onChange={(e) => setCustomCmd(e.target.value)} placeholder="npx -y @modelcontextprotocol/server-everything" />
              <div className="field-hint">Executable followed by arguments, separated by spaces. A package manager command such as <span className="mono">npx</span> or <span className="mono">uvx</span> is provisioned automatically.</div>
            </div>
            <div className="field">
              <label className="field-label" htmlFor="custom-env">Environment variables <span className="muted" style={{ fontWeight: 400 }}>(optional)</span></label>
              <textarea id="custom-env" className="textarea mono" rows={4} value={customEnv} onChange={(e) => setCustomEnv(e.target.value)} placeholder={"API_KEY=…\nANOTHER_SETTING=value"} />
              <div className="field-hint">One KEY=VALUE per line. Stored encrypted in the vault; never written into .ionity.ai notes.</div>
            </div>
            <div className="banner warn">
              <CircleAlert size={15} />
              <span>Only add servers you trust. A local MCP server runs with your Windows user permissions and can read whatever you give it access to.</span>
            </div>
          </form>
        </Modal>
      ) : null}
    </div>
  );
}
