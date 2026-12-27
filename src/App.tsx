import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { BarChart3, CircleAlert, FolderOpen, GitBranch, PanelLeftOpen } from "lucide-react";
import { api } from "./lib/api";
import type { Bootstrap, Dashboard, IndexReport, ViewId } from "./lib/types";
import { basename, truncate, workspaceLabel } from "./lib/format";
import { LockScreen, Onboarding } from "./components/Auth";
import { StartGate } from "./components/StartGate";
import { SetupAssistant } from "./components/SetupAssistant";
import { GuidedTour } from "./components/GuidedTour";
import { FloatingAssistant } from "./components/FloatingAssistant";
import { HelpTips } from "./components/HelpTips";
import { NotificationCenter } from "./components/NotificationCenter";
import { ProfileMenu } from "./components/ProfileMenu";
import { CommandPalette } from "./components/CommandPalette";
import { useQuietUi } from "./lib/quiet";
import { Sidebar, TitleBar } from "./components/Chrome";
import { IonMenu } from "./components/icons";
import { Dashboard as DashboardPage, LandingHome } from "./components/Dashboard";
import { Workspace } from "./components/Workspace";
import { Chat } from "./components/Chat";
import { Memory } from "./components/Memory";
import { AediPage } from "./components/AediPage";
import { ConnectionsHub } from "./components/Providers";
import { SandboxPage } from "./components/SandboxPage";
import { ScopePage } from "./components/ScopePage";
import { MissionControl } from "./components/MissionControl";
import { GitPanel } from "./components/GitPanel";
import { ReportPage } from "./components/ReportPage";
import { IndexExplorer } from "./components/IndexExplorer";
import { DropzonePage } from "./components/DropzonePage";
import { SettingsHub } from "./components/SettingsPage";
import { BrowserPage } from "./components/Browser";
import { LegalModal, NoteViewer } from "./components/Modals";
import { useToast } from "./components/ui";

const VIEWS: ViewId[] = ["home", "workspace", "chat", "aedi", "connectors", "sandbox", "settings", "browser"];
const isTauri = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

function DatabaseIcon() {
  return <FolderOpen size={14} style={{ opacity: 0.7 }} />;
}

function viewAccent(view: ViewId): string {
  switch (view) {
    case "home": return "Ionity Fusion";
    case "workspace": return "Workspace";
    case "chat": return "Chat";
    case "aedi": return "AEDi";
    case "connectors": return "Connections";
    case "sandbox": return "Sandbox";
    case "settings": return "Settings";
    case "browser": return "In-app Browser";
    default: return "Ionity Fusion";
  }
}

export default function App() {
  useQuietUi();
  const toast = useToast();
  const [bootstrap, setBootstrap] = useState<Bootstrap | null>(null);
  const [bootError, setBootError] = useState("");
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [autoLandFailed, setAutoLandFailed] = useState(false);
  const [gate, setGate] = useState<"checking" | "show" | "done">("checking");
  const [setupAssistant, setSetupAssistant] = useState(false);
  const [tourOpen, setTourOpen] = useState(false);
  const navHistoryRef = useRef<ViewId[]>([]);
  const [backLabel, setBackLabel] = useState("");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [view, setView] = useState<ViewId>(() => {
    const saved = localStorage.getItem("fusion.view") as ViewId | null;
    if (saved === "memory") return "workspace";
    if (saved === "skills") return "aedi";
    if (saved === "vault" || saved === "legal") return "settings";
    return saved && VIEWS.includes(saved) ? saved : "home";
  });
  const [workspaceTab, setWorkspaceTab] = useState<"stats" | "files" | "git" | "memory">(() => (localStorage.getItem("fusion.view") === "memory" ? "memory" : "stats"));
  const [opening, setOpening] = useState(false);
  const [indexing, setIndexing] = useState(false);
  const [scanReport, setScanReport] = useState<IndexReport | null>(null);
  const [legalDoc, setLegalDoc] = useState<string | null>(null);
  const [notePath, setNotePath] = useState<string | null>(null);
  const [chatDraft, setChatDraft] = useState("");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [mcpTick, setMcpTick] = useState(0);
  const autoConnected = useRef(false);
  const autoPilotRan = useRef(false);
  const unlockingRef = useRef(false);
  const schedulerBusy = useRef(false);

  const boot = useCallback(async () => {
    setBootError("");
    try {
      const next = await api.getBootstrap();
      setBootstrap(next);
      if (!next.first_run && !next.locked) {
        setDashboard(await api.getDashboard());
      }
    } catch (err) {
      setBootError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    void boot();
  }, [boot]);

  // The navigation drawer slides in from the screen edge; Escape or a backdrop click closes it.
  useEffect(() => {
    if (!sidebarOpen) return;
    const onKey = (event: globalThis.KeyboardEvent) => { if (event.key === "Escape") setSidebarOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sidebarOpen]);

  // Command palette: Ctrl+K / Cmd+K toggles it. Escape is handled inside the palette.
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Theme application (light / dark / follow Windows).
  useEffect(() => {
    if (!bootstrap) return;
    const preference = bootstrap.settings.theme || "light";
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const effective = preference === "system" ? (media.matches ? "dark" : "light") : preference;
      document.documentElement.dataset.theme = effective;
    };
    apply();
    if (preference === "system") {
      media.addEventListener("change", apply);
      return () => media.removeEventListener("change", apply);
    }
  }, [bootstrap]);

  // First landing screen: Google/Firebase sign-in gate. Once signed in (or skipped for this
  // session), Fusion lands inside the app. The vault itself is already unlocked with the device key.
  useEffect(() => {
    if (!bootstrap || bootstrap.first_run || bootstrap.locked || !dashboard) return;
    try {
      if (sessionStorage.getItem("fusion.gate.skip") === "1") { setGate("done"); return; }
    } catch { /* sessionStorage unavailable */ }
    let cancelled = false;
    setGate("checking");
    api.getCloudStatus()
      .then((s) => { if (!cancelled) setGate(s.signed_in ? "done" : "show"); })
      .catch(() => { if (!cancelled) setGate("show"); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bootstrap?.locked, bootstrap?.first_run, dashboard ? 1 : 0]);

  const refreshAll = useCallback(async () => {
    try {
      const next = await api.getBootstrap();
      setBootstrap(next);
      if (!next.locked && !next.first_run) {
        setDashboard(await api.getDashboard());
      }
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    }
  }, [toast]);

  const mapView = (next: ViewId): ViewId => (next === "memory" ? "workspace" : next === "skills" ? "aedi" : next === "vault" || next === "legal" ? "settings" : next);
  const viewRef = useRef<ViewId>(view);
  viewRef.current = view;
  const viewTitle = (v: ViewId): string => (({
    home: "Home", workspace: "Folders & stats", chat: "Chat", aedi: "AEDi", connectors: "Connections",
    sandbox: "Sandbox", settings: "Settings", scope: "Scope", missions: "Mission Control", report: "Chat Report", dropzone: "Dropzone",
  } as Partial<Record<ViewId, string>>)[v] ?? "the previous page");

  const navigate = useCallback((next: ViewId) => {
    const mapped = mapView(next);
    const current = viewRef.current;
    if (current !== mapped) {
      navHistoryRef.current.push(current);
      if (navHistoryRef.current.length > 25) navHistoryRef.current.shift();
    }
    viewRef.current = mapped;
    if (next === "memory") setWorkspaceTab("memory");
    setView(mapped);
    localStorage.setItem("fusion.view", next === "memory" ? "memory" : mapped);
    const prev = navHistoryRef.current[navHistoryRef.current.length - 1];
    setBackLabel(prev ? viewTitle(prev) : "");
  }, []);

  // Tour steps move between pages without filling the Back history.
  const tourNavigate = useCallback((next: ViewId) => {
    const mapped = mapView(next);
    viewRef.current = mapped;
    setView(mapped);
    localStorage.setItem("fusion.view", mapped);
  }, []);

  const goBack = useCallback(() => {
    const prev = navHistoryRef.current.pop();
    if (!prev) return;
    viewRef.current = prev;
    setView(prev);
    localStorage.setItem("fusion.view", prev);
    const before = navHistoryRef.current[navHistoryRef.current.length - 1];
    setBackLabel(before ? viewTitle(before) : "");
  }, []);

  const openLegal = useCallback((docId?: string) => setLegalDoc(docId ?? "eula"), []);

  // Auto-connect enabled MCP connectors once per unlock, in the background.
  useEffect(() => {
    if (!bootstrap || bootstrap.locked || bootstrap.first_run) return;
    if (!dashboard || !bootstrap.settings.auto_connect_mcp || bootstrap.mcp_instances === 0) return;
    if (autoConnected.current) return;
    autoConnected.current = true;
    (async () => {
      try {
        await api.mcpAutoConnect();
        setMcpTick((t) => t + 1);
        const next = await api.getDashboard();
        setDashboard(next);
      } catch (err) {
        console.error("auto-connect failed", err);
      }
    })();
  }, [bootstrap, dashboard]);

  // A client-side desktop app should land inside the app itself: the lock screen is optional and off
  // by default. When it is disabled (and no passphrase is required), auto-unlock with the OS device
  // key even if the vault was locked manually; fall back to the lock screen only if that fails.
  useEffect(() => {
    if (!bootstrap || bootstrap.first_run || !bootstrap.locked) return;
    if (bootstrap.settings.lock_screen_enabled || bootstrap.settings.require_passphrase) return;
    if (unlockingRef.current) return;
    unlockingRef.current = true;
    setAutoLandFailed(false);
    (async () => {
      try {
        const next = await api.unlockWithDeviceKey();
        await handleUnlocked(next);
      } catch (err) {
        console.warn("automatic landing unlock failed; showing lock screen as fallback", err);
        setAutoLandFailed(true);
      } finally {
        unlockingRef.current = false;
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bootstrap?.locked, bootstrap?.first_run, bootstrap?.settings?.lock_screen_enabled, bootstrap?.settings?.require_passphrase]);

  // AI-owned AEDi folder: publish/index vectors, memories, breadcrumbs and segmented frames every 30 seconds and on unlock.
  useEffect(() => {
    if (!bootstrap || bootstrap.locked || bootstrap.first_run || !dashboard) return;
    let cancelled = false;
    const publish = async () => {
      if (cancelled) return;
      try {
        const report = await api.publishMlFolder();
        if (!cancelled && report && !report.skipped) {
          window.dispatchEvent(new CustomEvent("fusion-ml-published", { detail: report }));
        }
      } catch (err) {
        console.warn("ML folder publish failed", err);
      }
    };
    const first = window.setTimeout(() => void publish(), 2000);
    const timer = window.setInterval(() => void publish(), 30000);
    return () => {
      cancelled = true;
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bootstrap?.locked, bootstrap?.first_run, dashboard?.workspace?.path]);

  // Autopilot: once per unlock, import env API keys and auto-assign Main AI if none is set.
  useEffect(() => {
    if (!bootstrap || bootstrap.locked || bootstrap.first_run || !dashboard) return;
    if (!bootstrap.settings.autopilot) { autoPilotRan.current = false; return; }
    if (autoPilotRan.current) return;
    autoPilotRan.current = true;
    (async () => {
      try {
        const res = await api.autoSetupAi();
        if (res.enabled && (res.newly_configured || res.imported_keys > 0)) {
          toast("success", res.message);
          const next = await api.getDashboard();
          setDashboard(next);
        }
      } catch (err) {
        console.warn("autopilot setup failed", err);
      }
    })();
  }, [bootstrap, dashboard, toast]);

  // Scheduled Chat tasks: while the vault is unlocked, poll for due tasks. The backend claims each
  // task atomically, runs its prompt on the OpenCode engine, saves a new chat and updates the task.
  useEffect(() => {
    if (!bootstrap || bootstrap.locked || bootstrap.first_run || !dashboard) return;
    let cancelled = false;
    const tick = async () => {
      if (schedulerBusy.current || cancelled) return;
      schedulerBusy.current = true;
      try {
        const results = await api.runDueTasks();
        if (!cancelled && results.length) {
          for (const result of results) {
            if (result.ok) toast("success", result.message);
            else toast("error", `Scheduled task failed: ${result.message}`);
          }
          await refreshAll();
        }
      } catch (err) {
        console.error("scheduled task poll failed", err);
      } finally {
        schedulerBusy.current = false;
      }
    };
    const first = window.setTimeout(() => void tick(), 5000);
    const timer = window.setInterval(() => void tick(), 25000);
    return () => {
      cancelled = true;
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [bootstrap, dashboard, refreshAll, toast]);

  const handleUnlocked = useCallback(async (next: Bootstrap) => {
    autoConnected.current = false;
    autoPilotRan.current = false;
    setScanReport(null);
    setDashboard(null);
    setBootstrap(next);
    try {
      setDashboard(await api.getDashboard());
      navigate("home");
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    }
  }, [navigate, toast]);

  const lock = useCallback(async () => {
    if (indexing) {
      toast("info", "Wait for the index scan to finish before locking.");
      return;
    }
    try {
      await api.lockVault();
      autoConnected.current = false;
      autoPilotRan.current = false;
      setDashboard(null);
      setScanReport(null);
      setLegalDoc(null);
      setNotePath(null);
      setSetupAssistant(false);
      setBootstrap(await api.getBootstrap());
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    }
  }, [indexing, toast]);

  const logout = useCallback(async () => {
    try { await api.cloudSignOut(); } catch { /* Google may not be connected */ }
    try {
      localStorage.removeItem("fusion.profile");
      sessionStorage.removeItem("fusion.gate.skip");
    } catch { /* storage unavailable */ }
    setSetupAssistant(false);
    setGate("show");
    navigate("home");
    toast("info", "Logged out — choose a profile or continue with Google on the start screen.");
  }, [navigate, toast]);

  const toggleTheme = useCallback(async () => {
    const current = document.documentElement.dataset.theme === "dark" ? "dark" : "light";
    const next = current === "dark" ? "light" : "dark";
    try {
      await api.updatePreferences({ theme: next });
      await refreshAll();
      toast("success", `Theme switched to ${next}.`);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    }
  }, [refreshAll, toast]);

  const newChatFromPalette = useCallback(() => {
    navigate("chat");
    window.setTimeout(() => window.dispatchEvent(new CustomEvent("fusion:new-chat")), 90);
  }, [navigate]);

  // Opt-in AEDi pipeline: enrich folder notes and/or review changed files after indexing.
  const triggerAutoAedi = useCallback(async (wsPath: string) => {
    const prefs = bootstrap?.settings;
    if (!prefs || (!prefs.aedi_auto_enrich && !prefs.aedi_auto_review)) return;
    if (prefs.aedi_auto_enrich) {
      try {
        const result = await api.runAedi("enrich", wsPath, null);
        toast("success", `AEDi enriched the folder memory (${result.run.agents_used.join(", ")}).`);
        await refreshAll();
      } catch (err) {
        toast("info", `AEDi auto-enrich skipped: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (prefs.aedi_auto_review) {
      try {
        const result = await api.runAedi("review", wsPath, null);
        toast("success", `AEDi review finished: ${result.run.summary}`);
        await refreshAll();
      } catch (err) {
        toast("info", `AEDi auto-review skipped: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }, [bootstrap?.settings, refreshAll, toast]);

  const openWorkspacePath = useCallback(async (path: string) => {
    if (opening || indexing) return;
    setOpening(true);
    setScanReport(null);
    try {
      await api.openWorkspace(path);
      if (bootstrap?.settings.auto_index) {
        setIndexing(true);
        try {
          const report = await api.indexWorkspace(path);
          setScanReport(report);
          toast("success", `Indexed ${report.files_scanned} files → ${report.chunks} chunks in ${(report.duration_ms / 1000).toFixed(1)}s.`);
        } catch (err) {
          toast("error", `Folder opened, but indexing failed: ${err instanceof Error ? err.message : String(err)}`);
        } finally {
          setIndexing(false);
        }
      }
      const [dash, next] = await Promise.all([api.getDashboard(), api.getBootstrap()]);
      setDashboard(dash);
      setBootstrap(next);
      navigate("workspace");
      void triggerAutoAedi(path);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setOpening(false);
    }
  }, [bootstrap?.settings.auto_index, indexing, navigate, opening, toast, triggerAutoAedi]);

  const chooseFolder = useCallback(async () => {
    if (opening || indexing) return;
    try {
      const picked = await open({ title: "Open a folder as an Ionity Fusion workspace", directory: true, multiple: false });
      if (typeof picked === "string" && picked) await openWorkspacePath(picked);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    }
  }, [indexing, opening, openWorkspacePath, toast]);

  const reindexActive = useCallback(async () => {
    if (indexing) return;
    if (!dashboard?.workspace) {
      await chooseFolder();
      return;
    }
    setIndexing(true);
    try {
      const report = await api.indexWorkspace(null);
      setScanReport(report);
      await refreshAll();
      toast("success", `Index refreshed · ${report.files_scanned} files, ${report.chunks} chunks, ${report.folders_noted} new folder notes.`);
      if (dashboard.workspace) void triggerAutoAedi(dashboard.workspace.path);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setIndexing(false);
    }
  }, [chooseFolder, dashboard?.workspace, indexing, refreshAll, toast, triggerAutoAedi]);

  const ask = useCallback((question: string) => {
    setChatDraft(question);
    navigate("chat");
  }, [navigate]);

  const consumeDraft = useCallback(() => setChatDraft(""), []);

  // Pick up a folder or .ai document passed on the command line (Explorer "Open with" / folder verb) once unlocked.
  const pendingChecked = useRef(false);
  useEffect(() => {
    pendingChecked.current = false;
  }, [bootstrap?.locked]);
  useEffect(() => {
    if (!bootstrap || bootstrap.locked || bootstrap.first_run || !dashboard || pendingChecked.current) return;
    pendingChecked.current = true;
    (async () => {
      try {
        const pending = await api.takePendingOpen();
        if (!pending) return;
        if (pending.kind === "file") {
          if (dashboard.workspace) navigate("workspace");
          setNotePath(pending.path);
          toast("info", `Opened ${basename(pending.path)} from Explorer.`);
        } else if (pending.kind === "workspace") {
          await openWorkspacePath(pending.path);
        }
      } catch (err) {
        toast("error", err instanceof Error ? err.message : String(err));
      }
    })();
  }, [bootstrap, dashboard, navigate, openWorkspacePath, toast]);

  const rightContext = useMemo(() => {
    if (!bootstrap) return "";
    if (bootstrap.first_run) return "First run · creating your encrypted vault";
    if (bootstrap.locked) return "Vault locked";
    if (view === "home") return dashboard?.workspace ? `Workspace · ${workspaceLabel(dashboard.workspace.name)}` : "Home";
    if (view === "workspace") return dashboard?.workspace ? `Folders & stats · ${workspaceLabel(dashboard.workspace.name)}` : "Folders & stats";
    if (view === "chat") return dashboard?.workspace ? `Chat · ${workspaceLabel(dashboard.workspace.name)}` : "Chat with AEDi";
    if (view === "browser") return "In-app Browser";
    if (view === "scope") return "Scope · Forensic Analysis";
    if (view === "missions") return "Mission Control · Parallel Agents";
    if (view === "report") return "Chat Report · Audit & Screen Control";
    if (view === "index") return "Index Map · RAG Speed & .ionity.ai";
    if (view === "dropzone") return "Dropzone · Isolated Security";
    return viewAccent(view);
  }, [bootstrap, dashboard, view]);

  if (bootError) {
    return (
      <div className="app">
        <TitleBar context="Startup error" />
        <div className="center-screen">
          <div className="es-icon" style={{ width: 52, height: 52, borderRadius: 15, display: "grid", placeItems: "center", background: "var(--red-soft)", color: "var(--red)" }}><CircleAlert size={24} /></div>
          <h2 style={{ color: "var(--ink)", fontSize: 20, letterSpacing: "-0.02em" }}>Ionity Fusion could not start</h2>
          <p style={{ maxWidth: 520 }}>{bootError}</p>
          <button type="button" className="btn btn-primary" onClick={() => void boot()}>Try again</button>
        </div>
      </div>
    );
  }

  if (!bootstrap) {
    return (
      <div className="app">
        <TitleBar context="Starting…" />
        <div className="center-screen">
          <img src="/brand/app-icon-256.png" alt="" width={64} height={64} style={{ borderRadius: 18, boxShadow: "var(--shadow-md)" }} />
          <div className="row gap-8 muted"><span className="spinner" /> Opening Ionity Fusion…</div>
        </div>
      </div>
    );
  }

  if (bootstrap.first_run) {
    return (
      <div className="app">
        <TitleBar context={rightContext} />
        <Onboarding bootstrap={bootstrap} onDone={(next) => void handleUnlocked(next)} onOpenLegal={openLegal} />
        {legalDoc ? <LegalModal key={legalDoc} initialDoc={legalDoc} onClose={() => setLegalDoc(null)} /> : null}
      </div>
    );
  }

  if (bootstrap.locked) {
    const autoLanding = !bootstrap.settings.lock_screen_enabled && !bootstrap.settings.require_passphrase && !autoLandFailed;
    return (
      <div className="app">
        <TitleBar context={autoLanding ? "Opening Ionity Fusion" : rightContext} />
        {autoLanding ? (
          <div className="center-screen">
            <img src="/brand/app-icon-256.png" alt="" width={64} height={64} style={{ borderRadius: 18, boxShadow: "var(--shadow-md)" }} />
            <div className="row gap-8 muted"><span className="spinner" /> Opening Ionity Fusion…</div>
          </div>
        ) : (
        <LockScreen
          bootstrap={bootstrap}
          onUnlocked={(next) => { if (!unlockingRef.current) { unlockingRef.current = true; void handleUnlocked(next).finally(() => { unlockingRef.current = false; }); } }}
          onOpenLegal={openLegal}
        />
        )}
        {legalDoc ? <LegalModal key={legalDoc} initialDoc={legalDoc} onClose={() => setLegalDoc(null)} /> : null}
      </div>
    );
  }

  if (gate !== "done") {
    return (
      <div className="app">
        <TitleBar context={gate === "show" ? "Sign in" : "Opening Ionity Fusion"} />
        {gate === "show" ? (
          <StartGate
            onDone={(profileName) => {
              if (profileName) { try { localStorage.setItem("fusion.profile", profileName); } catch { /* ignore */ } }
              setGate("done");
            }}
            onSetup={(profileName) => {
              if (profileName) { try { localStorage.setItem("fusion.profile", profileName); } catch { /* ignore */ } }
              setGate("done");
              setSetupAssistant(true);
              navigate("home");
            }}
            onSkip={() => {
              try { sessionStorage.setItem("fusion.gate.skip", "1"); } catch { /* ignore */ }
              setGate("done");
            }}
            onConfigure={() => {
              try { sessionStorage.setItem("fusion.gate.skip", "1"); } catch { /* ignore */ }
              setGate("done");
              navigate("settings");
            }}
            onOpenLegal={openLegal}
          />
        ) : (
          <div className="start-gate checking">
            <div className="start-gate-glow" aria-hidden="true" />
            <div className="start-gate-card">
              <div className="start-gate-lock" aria-hidden="true">
                <svg viewBox="0 0 120 136" width="108" height="122">
                  <path d="M34 58V42a26 26 0 0 1 52 0v16" fill="none" stroke="currentColor" strokeWidth="10" strokeLinecap="round" />
                  <rect x="20" y="56" width="80" height="66" rx="16" fill="currentColor" />
                </svg>
              </div>
              <div className="row gap-8 muted" style={{ justifyContent: "center", marginTop: 14 }}><span className="spinner" /> Preparing your workspace…</div>
            </div>
          </div>
        )}
        {legalDoc ? <LegalModal key={legalDoc} initialDoc={legalDoc} onClose={() => setLegalDoc(null)} /> : null}
      </div>
    );
  }

  return (
    <div className="app">
      <TitleBar
        context={rightContext}
        onSettings={() => navigate("settings")}
        onBrowser={() => navigate("browser")}
        onPalette={() => setPaletteOpen(true)}
        isDark={document.documentElement.dataset.theme === "dark"}
        onToggleTheme={() => void toggleTheme()}
        profile={<ProfileMenu />}
        notifications={<NotificationCenter appVersion={bootstrap.app_version} />}
      />
      <div className="shell">
        {!sidebarOpen ? (
          <button type="button" className="side-edge-tab" onClick={() => setSidebarOpen(true)} aria-label="Open navigation" title="Open navigation">
            <IonMenu size={16} />
            <span>MENU</span>
          </button>
        ) : null}
        <Sidebar
          view={view}
          onNavigate={navigate}
          bootstrap={bootstrap}
          dashboard={dashboard}
          onOpenFolder={() => void chooseFolder()}
          onOpenRootNote={() => { if (dashboard?.workspace?.note_path) setNotePath(dashboard.workspace.note_path); }}
          onLock={() => void lock()}
          onLogout={() => void logout()}
          opening={opening}
          open={sidebarOpen}
          onClose={() => setSidebarOpen(false)}
          onOpenBrowser={() => navigate("browser")}
        />

        <main className={view === "chat" ? "main chat-mode" : "main"}>
          {!dashboard ? (
            <div className="center-screen" style={{ height: "100%" }}>
              <span className="spinner lg" />
              <div className="row gap-8 muted">Decrypting workspace…</div>
            </div>
          ) : view === "home" ? (
            <LandingHome
              dashboard={dashboard}
              bootstrap={bootstrap}
              opening={opening}
              onBegin={() => navigate("chat")}
              onOpenFolder={() => void chooseFolder()}
              onOpenStats={() => { setWorkspaceTab("stats"); navigate("workspace"); }}
            />
          ) : view === "workspace" ? (
            <div className="fade-in">
              <div className="hub-topbar">
                <div className="hub-tabs">
                  <button type="button" className={workspaceTab === "stats" ? "active" : ""} onClick={() => { setWorkspaceTab("stats"); localStorage.setItem("fusion.view", "workspace"); }}><BarChart3 size={14} /> Folders &amp; stats</button>
                  <button type="button" className={workspaceTab === "files" ? "active" : ""} onClick={() => { setWorkspaceTab("files"); localStorage.setItem("fusion.view", "workspace"); }}><FolderOpen size={14} /> Files &amp; Code Editor</button>
                  <button type="button" className={workspaceTab === "git" ? "active" : ""} onClick={() => { setWorkspaceTab("git"); localStorage.setItem("fusion.view", "workspace"); }}><GitBranch size={14} /> Git Diff &amp; Checkpoints</button>
                  <button type="button" className={workspaceTab === "memory" ? "active" : ""} onClick={() => { setWorkspaceTab("memory"); localStorage.setItem("fusion.view", "workspace"); }}><DatabaseIcon /> Memory &amp; RAG</button>
                </div>
              </div>
              {workspaceTab === "stats" ? (
                <DashboardPage
                  dashboard={dashboard}
                  bootstrap={bootstrap}
                  opening={opening}
                  indexing={indexing}
                  onOpenFolder={() => void chooseFolder()}
                  onOpenWorkspace={(path) => void openWorkspacePath(path)}
                  onOpenRootNote={() => { if (dashboard.workspace?.note_path) setNotePath(dashboard.workspace.note_path); }}
                  onNavigate={(v) => { if (v === "workspace") setWorkspaceTab("files"); else navigate(v); }}
                  onIndex={() => void reindexActive()}
                  onAsk={ask}
                />
              ) : workspaceTab === "files" ? (
                <Workspace
                  dashboard={dashboard}
                  bootstrap={bootstrap}
                  opening={opening}
                  indexing={indexing}
                  scanReport={scanReport}
                  onOpenFolder={() => void chooseFolder()}
                  onIndex={() => void reindexActive()}
                  onOpenNote={setNotePath}
                  onRefresh={refreshAll}
                />
              ) : workspaceTab === "git" ? (
                <GitPanel onRefresh={refreshAll} />
              ) : (
                <Memory dashboard={dashboard} bootstrap={bootstrap} onRefresh={refreshAll} />
              )}
            </div>
          ) : view === "chat" ? (
            <Chat
              bootstrap={bootstrap}
              dashboard={dashboard}
              draft={chatDraft}
              onDraftConsumed={consumeDraft}
              onOpenSettings={() => navigate("connectors")}
              onOpenFolder={() => void chooseFolder()}
              onOpenWorkspace={(path) => void openWorkspacePath(path)}
              onOpenBrowser={() => navigate("browser")}
              onRefresh={refreshAll}
            />
          ) : view === "browser" ? (
            <BrowserPage onBack={() => navigate("chat")} onOpenConnections={() => navigate("connectors")} onAsk={ask} />
          ) : view === "aedi" ? (
            <AediPage bootstrap={bootstrap} dashboard={dashboard} onRefresh={refreshAll} onNavigate={navigate} onOpenFolder={() => void chooseFolder()} />
          ) : view === "missions" ? (
            <MissionControl dashboard={dashboard} onAsk={ask} />
          ) : view === "report" ? (
            <ReportPage />
          ) : view === "index" ? (
            <IndexExplorer dashboard={dashboard} onRefresh={refreshAll} />
          ) : view === "dropzone" ? (
            <DropzonePage />
          ) : view === "connectors" ? (
            <ConnectionsHub bootstrap={bootstrap} dashboard={dashboard} onRefresh={refreshAll} refreshTick={mcpTick} />
          ) : view === "scope" ? (
            <ScopePage dashboard={dashboard} onAsk={ask} />
          ) : view === "sandbox" ? (
            <SandboxPage bootstrap={bootstrap} dashboard={dashboard} onRefresh={refreshAll} onNavigate={(v) => navigate(v)} />
          ) : (
            <SettingsHub bootstrap={bootstrap} dashboard={dashboard} onRefresh={refreshAll} onOpenLegal={openLegal} onLock={() => void lock()} onNavigate={navigate} />
          )}
        </main>
      </div>

      {legalDoc ? <LegalModal key={legalDoc} initialDoc={legalDoc} onClose={() => setLegalDoc(null)} /> : null}
      {notePath ? <NoteViewer key={notePath} path={notePath} onClose={() => setNotePath(null)} onChanged={() => void refreshAll()} /> : null}
      {setupAssistant && bootstrap && dashboard ? (
        <SetupAssistant
          bootstrap={bootstrap}
          dashboard={dashboard}
          profileName={(() => { try { return localStorage.getItem("fusion.profile") || ""; } catch { return ""; } })()}
          onClose={() => setSetupAssistant(false)}
          onOpenFolder={() => { setSetupAssistant(false); void chooseFolder(); }}
          onRefresh={refreshAll}
          onNavigate={navigate}
          onStartTour={() => { setSetupAssistant(false); setTourOpen(true); }}
        />
      ) : null}

      {bootstrap && dashboard && gate === "done" ? (
        <>
          <HelpTips />
          <FloatingAssistant
            canGoBack={backLabel !== ""}
            backLabel={backLabel}
            onBack={goBack}
            onStartTour={() => { setSetupAssistant(false); setTourOpen(true); }}
            onOpenSetup={() => setSetupAssistant(true)}
            onAskAedi={() => navigate("chat")}
          />
          <GuidedTour
            open={tourOpen}
            onClose={() => setTourOpen(false)}
            onNavigate={tourNavigate}
            onOpenSetup={() => setSetupAssistant(true)}
          />
        </>
      ) : null}

      {opening && !dashboard?.workspace ? (
        <div className="toasts"><div className="toast info"><FolderOpen size={16} /><span>Opening folder and creating its .ionity.ai memory…</span></div></div>
      ) : null}
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onNavigate={navigate}
        onOpenFolder={() => void chooseFolder()}
        onOpenWorkspace={(path) => void openWorkspacePath(path)}
        onNewChat={newChatFromPalette}
        onReindex={() => void reindexActive()}
        onToggleTheme={() => void toggleTheme()}
        onLock={() => void lock()}
        onLogout={() => void logout()}
        isDark={document.documentElement.dataset.theme === "dark"}
        recentWorkspaces={bootstrap.settings.recent_workspaces ?? []}
        canLock={!!(bootstrap.settings.lock_screen_enabled || bootstrap.settings.require_passphrase)}
        workspaceName={dashboard?.workspace?.name}
      />
    </div>
  );
}
