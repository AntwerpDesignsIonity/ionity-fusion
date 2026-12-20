import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  BrainCircuit,
  FolderOpen,
  FileText,
  Globe,
  House,
  Lock,
  MessageSquare,
  Minus,
  PanelLeftClose,
  Plug,
  Settings,
  Square,
  X,
  type LucideIcon,
} from "lucide-react";
import type { Bootstrap, Dashboard, ViewId } from "../lib/types";
import { cls, truncate } from "../lib/format";

const isTauri = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export function TitleBar({ context, onSettings, onBrowser }: { context: string; onSettings?: () => void; onBrowser?: () => void }) {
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
      <div className="titlebar-controls">
        {onBrowser ? (
          <button type="button" className="win-btn" onClick={onBrowser} aria-label="In-app Browser" title="In-app Browser — Canva, Google, GitHub and more">
            <Globe size={15} />
          </button>
        ) : null}
        {onSettings ? (
          <button type="button" className="win-btn" onClick={onSettings} aria-label="Settings" title="Settings">
            <Settings size={15} />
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
  icon: LucideIcon;
}

const PRIMARY_NAV: NavDef[] = [
  { id: "home", label: "Home", icon: House },
  { id: "chat", label: "Chat", icon: MessageSquare },
  { id: "workspace", label: "Workspace", icon: FolderOpen },
  { id: "aedi", label: "AEDi", icon: BrainCircuit },
  { id: "connectors", label: "Connections", icon: Plug },
  { id: "settings", label: "Settings", icon: Settings },
];

export function Sidebar({
  view,
  onNavigate,
  bootstrap,
  dashboard,
  onOpenFolder,
  onOpenRootNote,
  onLock,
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
  opening: boolean;
  open: boolean;
  onClose: () => void;
  onOpenBrowser?: () => void;
}) {
  const workspace = dashboard?.workspace ?? null;
  const activeView: ViewId = view === "memory" ? "workspace" : view;
  const counts: Partial<Record<ViewId, string>> = {
    workspace: dashboard && dashboard.memories > 0 ? `${dashboard.memories} mem` : undefined,
    connectors: dashboard && dashboard.mcp_total > 0 ? `${dashboard.mcp_online}/${dashboard.mcp_total}` : undefined,
  };
  const engine = dashboard?.engine;

  return (
    <>
      {open ? <div className="sidebar-backdrop" onClick={onClose} aria-hidden="true" /> : null}
      <aside className={cls("sidebar drawer", open && "open")} aria-hidden={!open} aria-label="Navigation drawer">
      <div className="side-brand">
        <img className="wordmark" src="/brand/ionity-wordmark.png" alt="Ionity" draggable={false} />
        <span className="fusion-pill">FUSION</span>
        <span className="grow" />
        <button type="button" className="icon-btn side-close" onClick={onClose} aria-label="Close navigation" title="Close navigation">
          <PanelLeftClose size={16} />
        </button>
      </div>

      <div className="workspace-card">
        <div className="wc-label">
          <span className={cls("status-dot", workspace ? "green" : "")} />
          {workspace ? "Active workspace" : "No workspace open"}
        </div>
        {workspace ? (
          <>
            <div className="wc-name"><FolderOpen size={15} /> {workspace.name}</div>
            <div className="wc-path" title={workspace.path}>{workspace.path}</div>
            <div className="wc-actions">
              <button type="button" className="btn btn-soft btn-sm grow" onClick={onOpenFolder} disabled={opening}>
                {opening ? <span className="spinner" /> : <FolderOpen size={14} />} Open folder
              </button>
              <button type="button" className="icon-btn bordered" title="Open .ionity.ai folder memory" onClick={onOpenRootNote}>
                <FileText size={15} />
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="wc-name">Give AEDi a folder</div>
            <div className="wc-path">Every folder you open gets an append-only .ionity.ai memory.</div>
            <div className="wc-actions">
              <button type="button" className="btn btn-primary btn-sm btn-block" onClick={onOpenFolder} disabled={opening}>
                {opening ? <span className="spinner" /> : <FolderOpen size={14} />} Open folder
              </button>
            </div>
          </>
        )}
      </div>

      <nav className="nav" aria-label="Main">
        {PRIMARY_NAV.map((item) => {
          const Icon = item.icon;
          return (
            <button key={item.id} type="button" className={cls("nav-item", activeView === item.id && "active")} onClick={() => { onNavigate(item.id); onClose(); }}>
              <Icon size={17} />
              <span>{item.label}</span>
              {counts[item.id] ? <span className="nav-count">{counts[item.id]}</span> : null}
            </button>
          );
        })}
      </nav>

      <div className="sidebar-foot">
        <div className="engine-pill" title={engine?.note ?? "Checking OpenCode engine"}>
          <span className={cls("status-dot", engine ? (engine.available ? "green" : "amber") : "")} />
          <span className="grow ellipsis">
            {engine ? (engine.available ? <><b>OpenCode</b> engine ready</> : <><b>Engine</b> needs attention</>) : "Checking engine…"}
          </span>
        </div>
        {onOpenBrowser ? (
          <button type="button" className="btn btn-soft btn-sm btn-block" onClick={() => { onClose(); onOpenBrowser(); }}>
            <Globe size={14} /> In-app Browser
          </button>
        ) : null}
        <button type="button" className="btn btn-secondary btn-sm btn-block" onClick={() => { onClose(); onLock(); }}>
          <Lock size={14} /> Lock vault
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
