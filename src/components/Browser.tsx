import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  ArrowLeft,
  Bot,
  Camera,
  CheckCircle2,
  CircleAlert,
  Cookie,
  ExternalLink,
  Globe,
  KeyRound,
  Play,
  Plug,
  Plus,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  Zap,
} from "lucide-react";
import { api } from "../lib/api";
import type { BrowserAction, BrowserAgentResult, McpInstance, McpTemplate } from "../lib/types";
import { cls } from "../lib/format";
import { Modal, Spinner, useToast } from "./ui";

interface BrowserApp {
  name: string;
  url: string;
  domain: string;
  description: string;
  mark: string;
  color: string;
  logo?: string;
  /** MCP template that gives the AI tools for this platform. */
  mcp: string;
}

interface BrowserGroup {
  label: string;
  apps: BrowserApp[];
}

const APP_GROUPS: BrowserGroup[] = [
  {
    label: "Design & creative",
    apps: [
      { name: "Canva", logo: "canva", url: "https://www.canva.com/", domain: "canva.com", description: "Designs, brand kits, presentations and Canva docs", mark: "C", color: "#00C4CC", mcp: "canva-remote" },
      { name: "Figma", logo: "figma", url: "https://www.figma.com/files/", domain: "figma.com", description: "Design files, frames and prototypes", mark: "F", color: "#A259FF", mcp: "figma-remote" },
    ],
  },
  {
    label: "Google Workspace",
    apps: [
      { name: "Gmail", logo: "gmail", url: "https://mail.google.com/", domain: "mail.google.com", description: "Inbox, threads and drafts", mark: "M", color: "#EA4335", mcp: "google-gmail" },
      { name: "Google Drive", logo: "googledrive", url: "https://drive.google.com/", domain: "drive.google.com", description: "Files, folders and shared drives", mark: "D", color: "#1A73E8", mcp: "google-drive" },
      { name: "Google Calendar", logo: "googlecalendar", url: "https://calendar.google.com/", domain: "calendar.google.com", description: "Events, schedules and availability", mark: "31", color: "#4285F4", mcp: "google-calendar" },
      { name: "Google Docs", logo: "googledocs", url: "https://docs.google.com/", domain: "docs.google.com", description: "Docs, Sheets and Slides", mark: "G", color: "#34A853", mcp: "google-docs" },
    ],
  },
  {
    label: "Build, sell & coordinate",
    apps: [
      { name: "GitHub", logo: "github", url: "https://github.com/", domain: "github.com", description: "Repositories, pull requests and issues", mark: "GH", color: "#24292F", mcp: "github-remote" },
      { name: "Slack", logo: "slack", url: "https://app.slack.com/client", domain: "app.slack.com", description: "Channels, DMs and workspace search", mark: "S", color: "#4A154B", mcp: "slack-remote" },
      { name: "Notion", logo: "notion", url: "https://www.notion.so/", domain: "notion.so", description: "Docs, wikis and project databases", mark: "N", color: "#111827", mcp: "notion-remote" },
      { name: "Linear", logo: "linear", url: "https://linear.app/", domain: "linear.app", description: "Issues, cycles and roadmaps", mark: "L", color: "#5E6AD2", mcp: "linear-remote" },
      { name: "Stripe", logo: "stripe", url: "https://dashboard.stripe.com/", domain: "stripe.com", description: "Payments, customers and invoices", mark: "St", color: "#635BFF", mcp: "stripe-remote" },
      { name: "Supabase", logo: "supabase", url: "https://supabase.com/dashboard", domain: "supabase.com", description: "Projects, tables and edge functions", mark: "Sb", color: "#3ECF8E", mcp: "supabase-remote" },
    ],
  },
];

export function BrowserPage({
  onBack,
  onOpenConnections,
  onAsk,
  initialUrl,
}: {
  onBack: () => void;
  onOpenConnections: () => void;
  onAsk?: (prompt: string) => void;
  /** Pre-fill the address bar when a chat source link is clicked. */
  initialUrl?: string;
}) {
  const toast = useToast();
  const [url, setUrl] = useState(initialUrl || "https://www.canva.com/");
  const [agentUrl, setAgentUrl] = useState("https://ai.ionity.co.za");
  const [agentActions, setAgentActions] = useState<BrowserAction[]>([]);
  const [agentBusy, setAgentBusy] = useState(false);
  const [agentResult, setAgentResult] = useState<BrowserAgentResult | null>(null);
  const [opening, setOpening] = useState<string>("");
  const [lastOpened, setLastOpened] = useState<{ name: string; url: string } | null>(null);
  const [error, setError] = useState("");
  const [catalog, setCatalog] = useState<McpTemplate[]>([]);
  const [instances, setInstances] = useState<McpInstance[]>([]);
  const [aiBusy, setAiBusy] = useState<string>("");
  const [credApp, setCredApp] = useState<BrowserApp | null>(null);
  const [credValues, setCredValues] = useState<Record<string, string>>({});
  const [credBusy, setCredBusy] = useState(false);
  const [batchBusy, setBatchBusy] = useState(false);
  const [batchLog, setBatchLog] = useState<{ name: string; state: "pending" | "working" | "online" | "signin" | "needs_keys" | "needs_signin" | "failed"; note?: string }[]>([]);
  const allApps = useMemo(() => APP_GROUPS.flatMap((g) => g.apps), []);

  const loadMcp = useCallback(async () => {
    try {
      const [list, inst] = await Promise.all([api.mcpCatalog(), api.mcpList()]);
      setCatalog(list);
      setInstances(inst);
    } catch {
      /* MCP list is best-effort; opening pages still works */
    }
  }, []);

  useEffect(() => { void loadMcp(); }, [loadMcp]);

  // When a chat source link targets a URL, keep the in-chat browser pointed at it.
  useEffect(() => {
    if (initialUrl && initialUrl.trim()) {
      setUrl(initialUrl.trim());
      setError("");
    }
  }, [initialUrl]);

  const open = async (target: string, name: string) => {
    const trimmed = target.trim();
    if (!trimmed || opening) return;
    setError("");
    setOpening(name);
    try {
      await api.openAppBrowser(trimmed, name === "Web address" ? undefined : `${name} — Ionity Browser`);
      setLastOpened({ name, url: trimmed });
      setUrl(trimmed);
      toast("success", `${name} opened inside Fusion's in-app browser.`);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setError(message);
      toast("error", message);
    } finally {
      setOpening("");
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    let target = url.trim();
    if (!target) return;
    if (!/^https?:\/\//i.test(target)) target = `https://${target}`;
    void open(target, "Web address");
  };

  const templateFor = (app: BrowserApp) => catalog.find((t) => t.id === app.mcp);
  const instancesFor = (app: BrowserApp) => instances.filter((i) => i.template_id === app.mcp);
  const aiStatus = (app: BrowserApp): { key: string; label: string; tone: string } => {
    const list = instancesFor(app);
    if (!list.length) return { key: "none", label: "", tone: "" };
    if (list.some((i) => i.status === "online")) return { key: "online", label: "AI connected", tone: "badge-green" };
    if (list.some((i) => i.status === "connecting")) return { key: "connecting", label: "AI connecting…", tone: "badge-amber" };
    if (list.some((i) => i.status === "error")) return { key: "error", label: "AI needs sign-in", tone: "badge-red" };
    return { key: "offline", label: "AI offline — reconnect", tone: "badge-amber" };
  };

  /** Connect a tile for the AI: ensure the MCP connector exists, start OAuth/login and open the platform. */
  const finishConnect = async (app: BrowserApp, instanceId: string) => {
    let connected: McpInstance | null = null;
    try {
      connected = await api.mcpConnect(instanceId);
    } catch (err) {
      // The connector is saved even if the first start/OAuth needs another try in MCP Tools.
      toast("error", `${app.name}: MCP start failed — ${err instanceof Error ? err.message : String(err)}. Open MCP Tools to finish OAuth.`);
    }
    await loadMcp();
    try {
      await api.openAppBrowser(app.url, `${app.name} — sign in for AI`);
      setLastOpened({ name: app.name, url: app.url });
      setUrl(app.url);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
    if (connected?.status === "online") {
      toast("success", `${app.name} is connected for the AI (MCP online). Sign in to ${app.name} in the Fusion window if it asks.`);
    } else if (connected) {
      toast("info", `${app.name} was added for the AI (${connected.status}). Complete the sign-in/OAuth prompt${connected.last_error ? ` — ${connected.last_error.slice(0, 160)}` : ""}.`);
    }
  };

  const connectForAi = async (app: BrowserApp) => {
    if (aiBusy) return;
    setError("");
    const template = templateFor(app);
    if (!template) {
      toast("error", `${app.name}: MCP template '${app.mcp}' is not in this build's catalog. Re-scan with Quick Scan or use MCP Tools → custom connector.`);
      return;
    }
    const existing = instancesFor(app)[0];
    if (existing) {
      setAiBusy(app.name);
      try {
        await api.mcpTestConnection(existing.id).catch(() => null);
        await finishConnect(app, existing.id);
      } finally {
        setAiBusy("");
      }
      return;
    }
    if (template.fields.length > 0) {
      // Google Workspace remote servers need a one-time OAuth client (stored encrypted in the vault).
      setCredValues({});
      setCredApp(app);
      return;
    }
    setAiBusy(app.name);
    try {
      const created = await api.addMcpConnector(app.mcp, {}, null);
      await finishConnect(app, created.id);
    } catch (err) {
      toast("error", `${app.name}: ${err instanceof Error ? err.message : String(err)}`);
      await loadMcp();
    } finally {
      setAiBusy("");
    }
  };

  /** Automated connect-all: opens each platform in Fusion, creates/starts its MCP connector one by one,
   *  and handles the OAuth/sign-in window for each. Platforms that need Google OAuth client keys are
   *  flagged so you can add them once in MCP Tools. */
  const connectAll = async () => {
    if (batchBusy) return;
    setBatchBusy(true);
    setError("");
    const sleep = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));
    const initial = allApps.map((app) => ({ name: app.name, state: "pending" as const }));
    setBatchLog(initial);
    const update = (name: string, patch: Partial<{ state: "pending" | "working" | "online" | "signin" | "needs_keys" | "needs_signin" | "failed"; note: string }>) => {
      setBatchLog((prev) => prev.map((item) => item.name === name ? { ...item, ...patch } : item));
    };
    for (const app of allApps) {
      const template = templateFor(app);
      if (!template) {
        update(app.name, { state: "failed", note: `MCP template '${app.mcp}' missing from catalog` });
        continue;
      }
      update(app.name, { state: "working", note: "Starting connector and sign-in window…" });
      setAiBusy(app.name);
      try {
        let instance = instancesFor(app)[0];
        const alreadyOnline = instance?.status === "online";
        if (!instance) {
          if (template.fields.length > 0) {
            // Google Workspace remote servers need a one-time Google OAuth Web client; open the
            // platform so the user can sign in while Fusion marks what is still needed.
            await api.openAppBrowser(app.url, `${app.name} — sign in`).catch(() => null);
            update(app.name, { state: "needs_keys", note: "Add Google OAuth client ID/secret in Browser tile or MCP Tools, then reconnect" });
            await sleep(550);
            continue;
          }
          instance = await api.addMcpConnector(app.mcp, {}, null);
        }
        await api.mcpTestConnection(instance.id).catch(() => null);
        let connected: McpInstance | null = null;
        try {
          connected = await api.mcpConnect(instance.id);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          await api.openAppBrowser(app.url, `${app.name} — sign in`).catch(() => null);
          update(app.name, { state: "needs_signin", note: `Connector saved; finish OAuth/sign-in — ${msg.slice(0, 110)}` });
          await loadMcp();
          await sleep(550);
          setAiBusy("");
          continue;
        }
        await api.openAppBrowser(app.url, `${app.name} — sign in for AI`).catch(() => null);
        setLastOpened({ name: app.name, url: app.url });
        setUrl(app.url);
        if (connected?.status === "online") {
          update(app.name, { state: "online", note: alreadyOnline ? "Already connected — sign-in window opened" : "MCP online — sign in once in its Fusion window" });
        } else {
          update(app.name, { state: "needs_signin", note: `${connected?.status || "saved"} — complete OAuth/sign-in${connected?.last_error ? ` (${connected.last_error.slice(0, 80)})` : ""}` });
        }
        await loadMcp();
      } catch (err) {
        update(app.name, { state: "failed", note: err instanceof Error ? err.message.slice(0, 140) : String(err).slice(0, 140) });
      } finally {
        setAiBusy("");
      }
      await sleep(650);
    }
    await loadMcp();
    setBatchBusy(false);
    toast("success", "Connect-all finished. Sign in once in each Fusion sign-in window that opened — connectors and OAuth callbacks are handled automatically and saved in your vault.");
  };

  const saveCredAndConnect = async (event: FormEvent) => {
    event.preventDefault();
    if (!credApp || credBusy) return;
    const template = templateFor(credApp);
    if (!template) return;
    const missing = template.fields.filter((f) => f.required && !(credValues[f.key] ?? "").trim());
    if (missing.length) {
      toast("error", `Fill in ${missing.map((f) => f.label).join(" and ")} to connect ${credApp.name} for the AI.`);
      return;
    }
    setCredBusy(true);
    try {
      const created = await api.addMcpConnector(credApp.mcp, credValues, null);
      const app = credApp;
      setCredApp(null);
      setAiBusy(app.name);
      try {
        await finishConnect(app, created.id);
      } finally {
        setAiBusy("");
      }
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setCredBusy(false);
    }
  };

  return (
    <div className="page browser-page fade-in">
      <div className="browser-head">
        <button type="button" className="btn btn-soft btn-sm" onClick={onBack}><ArrowLeft size={14} /> Back</button>
        <div className="grow">
          <div className="eyebrow"><Globe size={13} /> Web inside Fusion</div>
          <h1 className="page-title" style={{ marginTop: 5 }}>In-app Browser</h1>
          <p className="page-sub">Open Canva, Google Drive, Gmail, GitHub and the rest of your platforms inside Ionity Fusion. Press <b>Connect for AI</b> on a tile, or <b>Connect all platforms</b> to open every sign-in window and start every connector automatically — OAuth/device codes are copied both ways between the browser and Fusion. Once connected, the AI can use it.</p>
        </div>
        <div className="row wrap gap-8" style={{ flex: "none" }}>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => void connectAll()} disabled={batchBusy}>
            {batchBusy ? <span className="spinner" /> : <Zap size={14} />} {batchBusy ? "Connecting all…" : "Connect all platforms"}
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onOpenConnections}><Plug size={14} /> Connectors</button>
        </div>
      </div>

      <div className="card browser-launch-card">
        <form className="browser-url-form" onSubmit={submit}>
          <div className="browser-url-field">
            <Globe size={16} />
            <input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://www.canva.com/  ·  https://drive.google.com/  ·  any website"
              aria-label="Website address"
              spellCheck={false}
            />
          </div>
          <button type="submit" className="btn btn-primary" disabled={!!opening || !url.trim()}>
            {opening ? <span className="spinner" /> : <ExternalLink size={15} />} Open inside Fusion
          </button>
        </form>
        <div className="browser-launch-hint">
          <span><Cookie size={13} /> Persistent Fusion browser profile (cookies, sign-ins)</span>
          <span><ShieldCheck size={13} /> Separate from your daily browser</span>
          <span><Sparkles size={13} /> Connect for AI starts MCP OAuth/key setup automatically</span>
        </div>
        {error ? <div className="banner error mt-12">{error}</div> : null}
        {lastOpened ? (
          <div className="browser-opened">
            <CheckCircle2 size={15} />
            <span><b>{lastOpened.name}</b> opened in its own window inside Fusion. Sign in there; close the window when done — you can reopen it from here at any time.</span>
          </div>
        ) : null}
      </div>

      <div className="card card-pad mb-16 col gap-10">
        <div className="row-between">
          <div className="card-title"><span className="head-ico"><Bot size={13} /></span><span className="glare-head">Autonomous Browser Subagent (DOM + Visual Verification)</span></div>
          {agentResult ? <span className={cls("badge", agentResult.ok ? "badge-green" : "badge-amber")}>{agentResult.ok ? "Verified clean" : `${agentResult.console_errors.length + agentResult.network_errors.length} issue(s)`}</span> : null}
        </div>
        <div className="row wrap gap-8">
          <input
            className="input grow"
            value={agentUrl}
            onChange={(e) => setAgentUrl(e.target.value)}
            placeholder="https://ai.ionity.co.za or http://localhost:1420"
            spellCheck={false}
          />
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setAgentActions((p) => [...p, { kind: "click", selector: "button", value: "" }])}
          >
            <Plus size={13} /> Add DOM step
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={agentBusy || !agentUrl.trim()}
            onClick={async () => {
              setAgentBusy(true);
              try {
                const res = await api.browserAgentRun(agentUrl, agentActions);
                setAgentResult(res);
                toast("success", `Browser Subagent captured ${res.title || res.final_url}`);
              } catch (err) {
                toast("error", err instanceof Error ? err.message : String(err));
              } finally {
                setAgentBusy(false);
              }
            }}
          >
            {agentBusy ? <Spinner /> : <Play size={13} />} Run Subagent
          </button>
        </div>

        {agentActions.length > 0 ? (
          <div className="col gap-6">
            {agentActions.map((act, idx) => (
              <div key={idx} className="row wrap gap-6">
                <select
                  className="select"
                  style={{ width: 105 }}
                  value={act.kind}
                  onChange={(e) => setAgentActions((p) => p.map((x, i) => (i === idx ? { ...x, kind: e.target.value as BrowserAction["kind"] } : x)))}
                >
                  <option value="click">click</option>
                  <option value="fill">fill</option>
                  <option value="press">press</option>
                  <option value="wait">wait (ms)</option>
                  <option value="eval">eval JS</option>
                </select>
                {(act.kind === "click" || act.kind === "fill") ? (
                  <input
                    className="input mono"
                    style={{ width: 200 }}
                    placeholder="CSS selector, e.g. button.submit"
                    value={act.selector ?? ""}
                    onChange={(e) => setAgentActions((p) => p.map((x, i) => (i === idx ? { ...x, selector: e.target.value } : x)))}
                  />
                ) : null}
                {act.kind !== "click" ? (
                  <input
                    className="input grow mono"
                    placeholder={act.kind === "wait" ? "1000" : act.kind === "eval" ? "document.title" : "value…"}
                    value={act.value ?? ""}
                    onChange={(e) => setAgentActions((p) => p.map((x, i) => (i === idx ? { ...x, value: e.target.value } : x)))}
                  />
                ) : null}
                <button type="button" className="icon-btn danger" onClick={() => setAgentActions((p) => p.filter((_, i) => i !== idx))}><Trash2 size={13} /></button>
              </div>
            ))}
          </div>
        ) : null}

        {agentResult ? (
          <div className="split-main mt-8">
            <div className="col gap-8">
              <div className="row wrap gap-6">
                <span className="badge badge-blue">{agentResult.title || "Untitled page"}</span>
                <span className={cls("badge", agentResult.console_errors.length ? "badge-red" : "badge-green")}>{agentResult.console_errors.length} console errors</span>
                <span className={cls("badge", agentResult.network_errors.length ? "badge-amber" : "badge-green")}>{agentResult.network_errors.length} network issues</span>
              </div>
              {agentResult.steps_log.length ? (
                <div className="tool-chips">
                  {agentResult.steps_log.map((s, i) => <span key={i} className="tool-chip">{s}</span>)}
                </div>
              ) : null}
              {agentResult.console_errors.length ? (
                <div className="banner error" style={{ fontSize: 11.5 }}><CircleAlert size={13} /> <span>{agentResult.console_errors.slice(0, 3).join(" · ")}</span></div>
              ) : null}
              {agentResult.network_errors.length ? (
                <div className="banner warn" style={{ fontSize: 11.5 }}><CircleAlert size={13} /> <span>{agentResult.network_errors.slice(0, 3).join(" · ")}</span></div>
              ) : null}
              <div className="row gap-8">
                {onAsk ? (
                  <button
                    type="button"
                    className="btn btn-soft btn-sm"
                    onClick={() => onAsk(`Review this Browser Subagent visual verification for ${agentResult.final_url} ("${agentResult.title}"):\n- Console errors (${agentResult.console_errors.length}): ${agentResult.console_errors.join("; ") || "none"}\n- Network errors (${agentResult.network_errors.length}): ${agentResult.network_errors.join("; ") || "none"}\n- Screenshot saved at: ${agentResult.screenshot_path ?? "n/a"}\n- Visible text excerpt: ${agentResult.text_preview.slice(0, 600)}`)}
                  >
                    <Send size={12} /> Send proof to AEDi
                  </button>
                ) : null}
              </div>
            </div>
            {agentResult.screenshot_data_url ? (
              <div style={{ borderRadius: 10, overflow: "hidden", border: "1px solid var(--line)" }}>
                <img src={agentResult.screenshot_data_url} alt="Browser subagent proof" style={{ width: "100%", display: "block" }} />
                {agentResult.screenshot_path ? <div className="small muted mono" style={{ padding: "4px 8px" }}><Camera size={11} /> {agentResult.screenshot_path}</div> : null}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {batchLog.length > 0 ? (
        <div className="card browser-batch-card mb-14">
          <div className="row-between mb-8">
            <div className="card-title"><Zap size={16} /> Connect-all progress {batchBusy ? <span className="spinner" /> : null}</div>
            <span className="small muted">Sign in once in each Fusion window as it opens — Chrome-style OAuth callbacks return automatically to the connector.</span>
          </div>
          <div className="browser-batch-grid">
            {batchLog.map((item) => (
              <div key={item.name} className="browser-batch-row">
                <span className={cls("badge", item.state === "online" ? "badge-green" : item.state === "failed" ? "badge-red" : item.state === "working" ? "badge-blue" : "badge-amber")}>
                  {item.state === "pending" ? "Queued" : item.state === "working" ? "Connecting…" : item.state === "online" ? "Online" : item.state === "needs_keys" ? "Needs OAuth keys" : item.state === "failed" ? "Failed" : "Sign in needed"}
                </span>
                <span className="strong">{item.name}</span>
                <span className="small muted grow">{item.note || ""}</span>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {APP_GROUPS.map((group) => (
        <section key={group.label} className="browser-group">
          <div className="browser-group-label">{group.label}</div>
          <div className="browser-grid">
            {group.apps.map((app) => {
              const status = aiStatus(app);
              const busy = aiBusy === app.name;
              return (
                <article key={app.name} className={cls("card browser-app-card", (opening === app.name || busy) && "opening")}>
                  <div className="browser-app-top">
                    <span className={cls("browser-app-mark", app.logo && "logo-badge")} style={{ background: app.logo ? "#fff" : app.color }}>
                      {app.logo ? <img src={`/integrations/${app.logo}.svg`} alt="" /> : app.mark}
                    </span>
                    <div className="grow" style={{ minWidth: 0 }}>
                      <div className="browser-app-name">{app.name}</div>
                      <div className="browser-app-domain">{app.domain}</div>
                    </div>
                    {status.label ? <span className={cls("badge", status.tone)} title="MCP connector status for the AI">{status.label}</span> : null}
                  </div>
                  <p className="browser-app-desc">{app.description}</p>
                  <div className="browser-app-actions">
                    <button type="button" className="btn btn-soft btn-sm" disabled={!!opening || busy} onClick={() => void open(app.url, app.name)}>
                      {opening === app.name ? <span className="spinner" /> : <ExternalLink size={13} />} Open in Fusion
                    </button>
                    <button
                      type="button"
                      className={cls("btn btn-sm", status.key === "online" ? "btn-secondary" : "btn-primary")}
                      disabled={!!aiBusy}
                      onClick={() => void connectForAi(app)}
                      title={status.key === "none" ? `Add the ${templateFor(app)?.name ?? app.name} MCP connector, start OAuth/sign-in and open ${app.name}` : `Reconnect ${app.name} for the AI and reopen the sign-in window`}
                    >
                      {busy ? <span className="spinner" /> : <Zap size={13} />} {status.key === "none" ? "Connect for AI" : busy ? "Connecting…" : "Reconnect for AI"}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      ))}

      <div className="browser-notes">
        <div className="card browser-note-card">
          <div className="card-title"><Cookie size={16} /> Cookies, sessions & privacy</div>
          <p>Each platform opens in a Fusion-owned browser window backed by WebView2 on Windows and WebKitGTK on Linux. Cookies, localStorage and signed-in sessions live in Fusion&apos;s local app data on this PC, not in your everyday browser. AI agent runs reach a platform only through its MCP connector, which you start from the tiles above and govern under your permission mode.</p>
        </div>
        <div className="card browser-note-card">
          <div className="card-title"><Plug size={16} /> Connect for AI — what happens</div>
          <p><b>Connect for AI</b> adds the platform&apos;s official MCP connector to your encrypted vault, starts it right away (remote servers open the OAuth consent page), and opens the platform in Fusion&apos;s browser so you can sign in once. Google Workspace connectors ask for a Google OAuth client ID/secret first — the dialog appears automatically. Tokens stay in the encrypted vault or Fusion&apos;s local mcp-auth cache.</p>
          <div className="mt-8"><button type="button" className="btn btn-secondary btn-sm" onClick={onOpenConnections}><Plug size={13} /> Open MCP Tools</button></div>
        </div>
      </div>

      {credApp ? (
        (() => {
          const template = templateFor(credApp);
          if (!template) return null;
          return (
            <Modal
              title={`Connect ${credApp.name} for the AI`}
              subtitle={template.description}
              icon={<KeyRound size={18} />}
              size="md"
              onClose={() => { if (!credBusy) setCredApp(null); }}
              footer={
                <>
                  <button type="button" className="btn btn-ghost" onClick={() => setCredApp(null)} disabled={credBusy}>Cancel</button>
                  <button type="submit" form="browser-mcp-form" className="btn btn-primary" disabled={credBusy}>
                    {credBusy ? <span className="spinner" /> : <Zap size={14} />} {credBusy ? "Connecting…" : "Save keys & connect"}
                  </button>
                </>
              }
            >
              <form id="browser-mcp-form" className="col gap-12" onSubmit={saveCredAndConnect}>
                <div className="banner info">
                  <ShieldCheck size={15} />
                  <span>Google&apos;s official Workspace MCP servers need your own OAuth Web client once. Keys are encrypted in your vault and never logged. The redirect URI is shown under each field.</span>
                </div>
                {template.fields.map((field, idx) => (
                  <div className="field" key={field.key}>
                    <label className="field-label" htmlFor={`browser-cred-${field.key}`}>{field.label}{field.required ? "" : " (optional)"}</label>
                    <input
                      id={`browser-cred-${field.key}`}
                      className="input mono"
                      style={{ fontSize: 12.5 }}
                      type={field.secret ? "password" : "text"}
                      value={credValues[field.key] ?? ""}
                      onChange={(e) => setCredValues((prev) => ({ ...prev, [field.key]: e.target.value }))}
                      placeholder={field.placeholder}
                      autoComplete="off"
                      autoFocus={idx === 0}
                      disabled={credBusy}
                    />
                    <div className="field-hint" style={{ overflowWrap: "anywhere" }}>{field.help}</div>
                  </div>
                ))}
                <div className="small muted">After saving, Fusion starts the connector, opens the OAuth sign-in page, and opens {credApp.name} in its in-app browser so you can sign in once. You can also manage it later under Connections → MCP Tools.</div>
              </form>
            </Modal>
          );
        })()
      ) : null}
    </div>
  );
}
