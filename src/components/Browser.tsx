import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  ArrowLeft,
  CheckCircle2,
  Cookie,
  ExternalLink,
  Globe,
  KeyRound,
  Plug,
  ShieldCheck,
  Sparkles,
  Zap,
} from "lucide-react";
import { api } from "../lib/api";
import type { McpInstance, McpTemplate } from "../lib/types";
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
}: {
  onBack: () => void;
  onOpenConnections: () => void;
}) {
  const toast = useToast();
  const [url, setUrl] = useState("https://www.canva.com/");
  const [opening, setOpening] = useState<string>("");
  const [lastOpened, setLastOpened] = useState<{ name: string; url: string } | null>(null);
  const [error, setError] = useState("");
  const [catalog, setCatalog] = useState<McpTemplate[]>([]);
  const [instances, setInstances] = useState<McpInstance[]>([]);
  const [aiBusy, setAiBusy] = useState<string>("");
  const [credApp, setCredApp] = useState<BrowserApp | null>(null);
  const [credValues, setCredValues] = useState<Record<string, string>>({});
  const [credBusy, setCredBusy] = useState(false);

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
          <p className="page-sub">Open Canva, Google Drive, Gmail, GitHub and the rest of your platforms inside Ionity Fusion. Press <b>Connect for AI</b> on a tile to add and start its MCP connector, trigger OAuth/keys automatically and open a sign-in window for that platform — once connected, the AI can use it.</p>
        </div>
        <button type="button" className="btn btn-secondary btn-sm" onClick={onOpenConnections}><Plug size={14} /> Connectors</button>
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
