import { useState, type FormEvent } from "react";
import {
  ArrowLeft,
  CheckCircle2,
  Cookie,
  ExternalLink,
  Globe,
  Plug,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { api } from "../lib/api";
import { cls } from "../lib/format";
import { Spinner, useToast } from "./ui";

interface BrowserApp {
  name: string;
  url: string;
  domain: string;
  description: string;
  mark: string;
  color: string;
  logo?: string;
}

interface BrowserGroup {
  label: string;
  apps: BrowserApp[];
}

const APP_GROUPS: BrowserGroup[] = [
  {
    label: "Design & creative",
    apps: [
      { name: "Canva", logo: "canva", url: "https://www.canva.com/", domain: "canva.com", description: "Designs, brand kits, presentations and Canva docs", mark: "C", color: "#00C4CC" },
      { name: "Figma", logo: "figma", url: "https://www.figma.com/files/", domain: "figma.com", description: "Design files, frames and prototypes", mark: "F", color: "#A259FF" },
    ],
  },
  {
    label: "Google Workspace",
    apps: [
      { name: "Gmail", logo: "gmail", url: "https://mail.google.com/", domain: "mail.google.com", description: "Inbox, threads and drafts", mark: "M", color: "#EA4335" },
      { name: "Google Drive", logo: "googledrive", url: "https://drive.google.com/", domain: "drive.google.com", description: "Files, folders and shared drives", mark: "D", color: "#1A73E8" },
      { name: "Google Calendar", logo: "googlecalendar", url: "https://calendar.google.com/", domain: "calendar.google.com", description: "Events, schedules and availability", mark: "31", color: "#4285F4" },
      { name: "Google Docs", logo: "googledocs", url: "https://docs.google.com/", domain: "docs.google.com", description: "Docs, Sheets and Slides", mark: "G", color: "#34A853" },
    ],
  },
  {
    label: "Build, sell & coordinate",
    apps: [
      { name: "GitHub", logo: "github", url: "https://github.com/", domain: "github.com", description: "Repositories, pull requests and issues", mark: "GH", color: "#24292F" },
      { name: "Slack", logo: "slack", url: "https://app.slack.com/client", domain: "app.slack.com", description: "Channels, DMs and workspace search", mark: "S", color: "#4A154B" },
      { name: "Notion", logo: "notion", url: "https://www.notion.so/", domain: "notion.so", description: "Docs, wikis and project databases", mark: "N", color: "#111827" },
      { name: "Linear", logo: "linear", url: "https://linear.app/", domain: "linear.app", description: "Issues, cycles and roadmaps", mark: "L", color: "#5E6AD2" },
      { name: "Stripe", logo: "stripe", url: "https://dashboard.stripe.com/", domain: "stripe.com", description: "Payments, customers and invoices", mark: "St", color: "#635BFF" },
      { name: "Supabase", logo: "supabase", url: "https://supabase.com/dashboard", domain: "supabase.com", description: "Projects, tables and edge functions", mark: "Sb", color: "#3ECF8E" },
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

  return (
    <div className="page browser-page fade-in">
      <div className="browser-head">
        <button type="button" className="btn btn-soft btn-sm" onClick={onBack}><ArrowLeft size={14} /> Back</button>
        <div className="grow">
          <div className="eyebrow"><Globe size={13} /> Web inside Fusion</div>
          <h1 className="page-title" style={{ marginTop: 5 }}>In-app Browser</h1>
          <p className="page-sub">Open Canva, Google Drive, Gmail, GitHub and the rest of your platforms inside Ionity Fusion. Sign in once in Fusion&apos;s own browser window — cookies and sessions stay on this device and persist between launches.</p>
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
          <span><Sparkles size={13} /> Works even when the vault is unlocked and Canvas is open</span>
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
            {group.apps.map((app) => (
              <article key={app.name} className={cls("card browser-app-card", opening === app.name && "opening")}>
                <div className="browser-app-top">
                  <span className={cls("browser-app-mark", app.logo && "logo-badge")} style={{ background: app.logo ? "#fff" : app.color }}>
                    {app.logo ? <img src={`/integrations/${app.logo}.svg`} alt="" /> : app.mark}
                  </span>
                  <div className="grow" style={{ minWidth: 0 }}>
                    <div className="browser-app-name">{app.name}</div>
                    <div className="browser-app-domain">{app.domain}</div>
                  </div>
                </div>
                <p className="browser-app-desc">{app.description}</p>
                <button type="button" className="btn btn-soft btn-sm btn-block" disabled={!!opening} onClick={() => void open(app.url, app.name)}>
                  {opening === app.name ? <span className="spinner" /> : <ExternalLink size={13} />} Open in Fusion
                </button>
              </article>
            ))}
          </div>
        </section>
      ))}

      <div className="browser-notes">
        <div className="card browser-note-card">
          <div className="card-title"><Cookie size={16} /> Cookies, sessions & privacy</div>
          <p>Each platform opens in a Fusion-owned browser window backed by WebView2 on Windows and WebKitGTK on Linux. Cookies, localStorage and signed-in sessions live in Fusion&apos;s local app data on this PC, not in your everyday browser. AI agent runs still only reach a platform when you connect its MCP connector and grant tools under your permission mode.</p>
        </div>
        <div className="card browser-note-card">
          <div className="card-title"><Plug size={16} /> Platform vs connector</div>
          <p><b>In-app Browser</b> lets you work in Canva, Drive, Gmail, GitHub and other sites with your own signed-in session. <b>MCP connectors</b> (Connections → MCP Tools) give AEDi and Agent the tools to read or act on that platform; remote connectors authorise once through <code>mcp-remote</code>. Use both together for a complete Canva or Google workflow.</p>
          <div className="mt-8"><button type="button" className="btn btn-secondary btn-sm" onClick={onOpenConnections}><Plug size={13} /> Set up connectors</button></div>
        </div>
      </div>
    </div>
  );
}
