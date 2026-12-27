import { useEffect, useMemo, useState, type ReactElement, type ReactNode } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { FolderOpen, FileText, Gauge, LogOut, Minus, Moon, PanelLeftClose, Rocket, ShieldAlert, Square, Sun, Crosshair, X } from "lucide-react";
import { api } from "../lib/api";
import type { Bootstrap, Dashboard, TreeEntry, ViewId } from "../lib/types";
import { cls, truncate, workspaceLabel } from "../lib/format";
import { FileTree, isCleanTreePath, type FileTreeInput } from "./FileTree";
import {
  IonAedi,
  IonBrowser,
  IonChat,
  IonConnections,
  IonFile,
  IonHome,
  IonLock,
  IonSandbox,
  IonSearch,
  IonSettings,
  IonWorkspace,
} from "./icons";

const isTauri = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export function TitleBar({
  context,
  onSettings,
  onBrowser,
  onPalette,
  isDark,
  onToggleTheme,
  notifications,
  profile,
}: {
  context: string;
  onSettings?: () => void;
  onBrowser?: () => void;
  onPalette?: () => void;
  isDark?: boolean;
  onToggleTheme?: () => void;
  notifications?: ReactNode;
  profile?: ReactNode;
}) {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!isTauri()) return;
    const win = getCurrentWindow();
    let cancelled = false;
    const sync = () => {
      win.isMaximized().then((value) => { if (!cancelled) setMaximized(value); }).catch(() => {});
    };
    sync();
    const unlisten = win.onResized(sync);
    return () => {
      cancelled = true;
      unlisten.then((fn) => fn()).catch(() => {});
    };
  }, []);

  const minimize = () => { if (isTauri()) getCurrentWindow().minimize().catch(() => {}); };
  const toggleMaximize = () => {
    if (!isTauri()) return;
    getCurrentWindow().toggleMaximize().then(() => getCurrentWindow().isMaximized().then(setMaximized).catch(() => {})).catch(() => {});
  };
  const close = () => { if (isTauri()) getCurrentWindow().close().catch(() => {}); };

  return (
    <div className="titlebar" data-tauri-drag-region onDoubleClick={toggleMaximize}>
      <div className="titlebar-brand" data-tauri-drag-region>
        <img src="/brand/app-icon-256.png" alt="" draggable={false} data-tauri-drag-region />
        <span data-tauri-drag-region>Ionity Fusion</span>
        <span className="tb-sep" data-tauri-drag-region>·</span>
        <span className="tb-context" data-tauri-drag-region>{truncate(context, 70)}</span>
      </div>
      <div className="titlebar-spacer" data-tauri-drag-region />
      {onPalette ? (
        <button type="button" className="tb-command" onClick={onPalette} title="Search pages and run actions (Ctrl+K)" aria-label="Search or run a command">
          <IonSearch size={14} />
          <span>Search or run a command</span>
          <kbd>Ctrl K</kbd>
        </button>
      ) : null}
      <div className="titlebar-controls">
        {profile}
        {notifications}
        {onToggleTheme ? (
          <button type="button" className="win-btn" onClick={onToggleTheme} aria-label="Toggle theme" title={isDark ? "Switch to light theme" : "Switch to dark theme"}>
            {isDark ? <Sun size={16} /> : <Moon size={16} />}
          </button>
        ) : null}
        {onBrowser ? (
          <button type="button" className="win-btn" onClick={onBrowser} aria-label="In-app Browser" title="In-app Browser — Canva, Google, GitHub and more">
            <IonBrowser size={16} />
          </button>
        ) : null}
        {onSettings ? (
          <button type="button" className="win-btn" onClick={onSettings} aria-label="Settings" title="Settings">
            <IonSettings size={16} />
          </button>
        ) : null}
        <button type="button" className="win-btn" onClick={minimize} aria-label="Minimize" title="Minimize">
          <Minus size={15} />
        </button>
        <button type="button" className="win-btn" onClick={toggleMaximize} aria-label={maximized ? "Restore" : "Maximize"} title={maximized ? "Restore" : "Maximize"}>
          <Square size={12} />
        </button>
        <button type="button" className="win-btn close" onClick={close} aria-label="Close" title="Close">
          <X size={16} />
        </button>
      </div>
    </div>
  );
}

interface NavDef {
  id: ViewId;
  label: string;
  icon: (props: { size?: number }) => ReactElement;
}

const PRIMARY_NAV: NavDef[] = [
  { id: "home", label: "Home", icon: (p) => <IonHome {...p} /> },
  { id: "chat", label: "Chat", icon: (p) => <IonChat {...p} /> },
  { id: "workspace", label: "Folders & stats", icon: (p) => <IonWorkspace {...p} /> },
  { id: "aedi", label: "AEDi", icon: (p) => <IonAedi {...p} /> },
  { id: "missions", label: "Missions", icon: (p) => <Rocket size={p.size ?? 16} /> },
  { id: "index", label: "Index map", icon: (p) => <Gauge size={p.size ?? 16} /> },
  { id: "report", label: "Report", icon: (p) => <FileText size={p.size ?? 16} /> },
  { id: "connectors", label: "Connections", icon: (p) => <IonConnections {...p} /> },
  { id: "scope", label: "Scope", icon: (p) => <Crosshair size={p.size ?? 16} /> },
  { id: "dropzone", label: "Dropzone", icon: (p) => <ShieldAlert size={p.size ?? 16} /> },
  { id: "sandbox", label: "Sandbox", icon: (p) => <IonSandbox {...p} /> },
  { id: "settings", label: "Settings", icon: (p) => <IonSettings {...p} /> },
];

export function Sidebar({
  view,
  onNavigate,
  bootstrap,
  dashboard,
  onOpenFolder,
  onOpenRootNote,
  onLock,
  onLogout,
  opening,
  open,
  onClose,
  onOpenBrowser,
}: {
  view: ViewId;
  onNavigate: (view: ViewId) => void;
  bootstrap: Bootstrap;
  dashboard: Dashboard | null;
  onOpenFolder: () => void;
  onOpenRootNote: () => void;
  onLock: () => void;
  onLogout: () => void;
  opening: boolean;
  open: boolean;
  onClose: () => void;
  onOpenBrowser?: () => void;
}) {
  const workspace = dashboard?.workspace ?? null;
  const [tree, setTree] = useState<TreeEntry[]>([]);
  const [treeQuery, setTreeQuery] = useState("");
  const [treeLoading, setTreeLoading] = useState(false);
  const [treeError, setTreeError] = useState("");

  // Side folder tree: lazily load the workspace tree whenever the drawer opens or the folder changes.
  useEffect(() => {
    if (!open || !workspace?.path) {
      setTree([]);
      setTreeQuery("");
      setTreeError("");
      return;
    }
    let cancelled = false;
    setTreeLoading(true);
    setTreeError("");
    api.workspaceTree(workspace.path)
      .then((entries) => { if (!cancelled) setTree(entries); })
      .catch((err) => { if (!cancelled) setTreeError(err instanceof Error ? err.message : String(err)); })
      .finally(() => { if (!cancelled) setTreeLoading(false); });
    return () => { cancelled = true; };
  }, [open, workspace?.path]);

  const treeInputs = useMemo<FileTreeInput<unknown>[]>(
    () => tree
      .filter((entry) => isCleanTreePath(entry.relative_path, entry.name))
      .map((entry) => ({ path: entry.relative_path, name: entry.name, isDir: entry.is_dir })),
    [tree],
  );

  const activeView: ViewId = view === "memory" ? "workspace" : view;
  const counts: Partial<Record<ViewId, string>> = {
    workspace: dashboard && dashboard.memories > 0 ? `${dashboard.memories} mem` : undefined,
    connectors: dashboard && dashboard.mcp_total > 0 ? `${dashboard.mcp_online}/${dashboard.mcp_total}` : undefined,
    sandbox: dashboard?.active_sandbox_name ? "ON" : undefined,
  };
  const engine = dashboard?.engine;

  return (
    <>
      {open ? <div className="sidebar-backdrop" onClick={onClose} aria-hidden="true" /> : null}
      <aside className={cls("sidebar drawer", open && "open")} aria-hidden={!open} aria-label="Navigation drawer">
      <div className="side-brand">
        <img className="wordmark brand-light-only" src="/brand/ionity-wordmark.png" alt="Ionity" draggable={false} />
        <img className="wordmark brand-dark-only" src="/brand/ionity-wordmark-white.png" alt="Ionity" draggable={false} />
        <img className="fusion-word brand-light-only" src="/brand/ionity-fusion-word.png" alt="FUSION" draggable={false} />
        <img className="fusion-word brand-dark-only" src="/brand/ionity-fusion-word-white.png" alt="FUSION" draggable={false} />
        <span className="grow" />
        <button type="button" className="icon-btn side-close" onClick={onClose} aria-label="Close navigation" title="Close navigation">
          <PanelLeftClose size={16} />
        </button>
      </div>

      <div className="workspace-card compact">
        <div className="wc-row">
          <span className={cls("status-dot", workspace ? "green" : "")} />
          <div className="grow" style={{ minWidth: 0 }}>
            <div className="wc-name small" title={workspace ? workspaceLabel(workspace.name) : "No folder open"}>
              <IonWorkspace size={14} /> {workspace ? workspaceLabel(workspace.name) : "No folder open"}
            </div>
            <div className="wc-path" title={workspace?.path ?? "Folders are optional"}>
              {workspace ? workspace.path : "Optional — Chat, Canvas, Browser and Agent work without a folder."}
            </div>
          </div>
          {workspace ? (
            <button type="button" className="icon-btn bordered" title="Open .ionity.ai folder memory" aria-label="Open folder memory" onClick={onOpenRootNote}>
              <FileText size={14} />
            </button>
          ) : null}
          <button
            type="button"
            className={cls("icon-btn", "bordered")}
            title={workspace ? "Switch folder" : "Open a folder (optional)"}
            aria-label={workspace ? "Switch folder" : "Open folder"}
            onClick={onOpenFolder}
            disabled={opening}
          >
            {opening ? <span className="spinner" /> : <FolderOpen size={14} />}
          </button>
        </div>

        {workspace ? (
          <div className="wc-tree">
            <div className="wc-tree-search">
              <IonSearch size={13} />
              <input
                value={treeQuery}
                onChange={(e) => setTreeQuery(e.target.value)}
                placeholder="Search this folder…"
                aria-label="Search files in the workspace"
                spellCheck={false}
              />
              {treeQuery ? <button type="button" onClick={() => setTreeQuery("")} aria-label="Clear folder search"><X size={12} /></button> : null}
            </div>
            <div className="wc-tree-list">
              {treeLoading ? (
                <div className="wc-tree-note row gap-6"><span className="spinner" style={{ width: 11, height: 11, borderWidth: 1.5 }} /> Loading files…</div>
              ) : treeError ? (
                <div className="wc-tree-note">{treeError}</div>
              ) : (
                <FileTree
                  items={treeInputs}
                  search={treeQuery}
                  defaultExpandDepth={0}
                  storageKey={`fusion.filetree.side.${workspace.path}`}
                  className="wc-tree-tree"
                  emptyLabel="No project files yet."
                  renderFileIcon={() => <IonFile size={12} />}
                  onOpenFile={() => { onNavigate("workspace"); onClose(); }}
                />
              )}
            </div>
          </div>
        ) : null}
      </div>

      <nav className="nav" aria-label="Main">
        {PRIMARY_NAV.map((item) => {
          const Icon = item.icon;
          return (
            <button key={item.id} type="button" data-guide={`nav-${item.id}`} className={cls("nav-item", activeView === item.id && "active")} onClick={() => { onNavigate(item.id); onClose(); }}>
              <Icon size={18} />
              <span>{item.label}</span>
              {counts[item.id] ? <span className="nav-count">{counts[item.id]}</span> : null}
            </button>
          );
        })}
      </nav>

      <div className="sidebar-foot">
        <div className="engine-pill" title={engine?.note ?? "Checking the AI engine"}>
          <span className={cls("status-dot", engine ? (engine.available ? "green" : "amber") : "")} />
          <span className="grow ellipsis">
            {engine ? (engine.available ? <><b>AI</b> engine ready</> : <><b>Engine</b> needs attention</>) : "Checking engine…"}
          </span>
        </div>
        {onOpenBrowser ? (
          <button type="button" className="btn btn-soft btn-sm btn-block" onClick={() => { onClose(); onOpenBrowser(); }}>
            <IonBrowser size={15} /> In-app Browser
          </button>
        ) : null}
        <button
          type="button"
          className="btn btn-secondary btn-sm btn-block"
          onClick={() => { onClose(); onLock(); }}
          disabled={!bootstrap.settings.lock_screen_enabled && !bootstrap.settings.require_passphrase}
          title={bootstrap.settings.lock_screen_enabled || bootstrap.settings.require_passphrase ? "Lock the vault now" : "Lock screen is off. Enable it in Settings → Vault & privacy."}
        >
          <IonLock size={15} /> Lock vault
        </button>
        <button type="button" className="btn btn-ghost btn-sm btn-block" onClick={() => { onClose(); onLogout(); }} title="Log out to the profile picker">
          <LogOut size={15} /> Log out
        </button>
        <div className="foot-meta">
          <span>v{bootstrap.app_version}</span>
          <span>Policy 986 AED</span>
        </div>
      </div>
      </aside>
    </>
  );
}
