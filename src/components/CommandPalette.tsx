import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CornerDownLeft, FolderOpen, Globe, LockKeyhole, LogOut, Moon, Plus, RefreshCw, Search, Sun } from "lucide-react";
import type { RecentWorkspace, ViewId } from "../lib/types";
import { cls } from "../lib/format";
import {
  IonAedi,
  IonBrowser,
  IonChat,
  IonConnections,
  IonHome,
  IonSandbox,
  IonSettings,
  IonWorkspace,
} from "./icons";

interface CommandItem {
  id: string;
  group: string;
  label: string;
  hint?: string;
  icon: ReactNode;
  keywords?: string;
  run: () => void;
}

export function CommandPalette({
  open,
  onClose,
  onNavigate,
  onOpenFolder,
  onOpenWorkspace,
  onNewChat,
  onReindex,
  onToggleTheme,
  onLock,
  onLogout,
  isDark,
  recentWorkspaces,
  canLock,
  workspaceName,
}: {
  open: boolean;
  onClose: () => void;
  onNavigate: (view: ViewId) => void;
  onOpenFolder: () => void;
  onOpenWorkspace: (path: string) => void;
  onNewChat: () => void;
  onReindex: () => void;
  onToggleTheme: () => void;
  onLock: () => void;
  onLogout: () => void;
  isDark: boolean;
  recentWorkspaces: RecentWorkspace[];
  canLock: boolean;
  workspaceName?: string;
}) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const runAndClose = (fn: () => void) => {
    onClose();
    // Let the palette close before triggering native dialogs / navigation.
    window.setTimeout(() => fn(), 20);
  };

  const items = useMemo<CommandItem[]>(() => {
    const nav = (view: ViewId) => () => onNavigate(view);
    const base: CommandItem[] = [
      { id: "go-home", group: "Navigate", label: "Home", hint: "Dashboard and folder search", keywords: "dashboard start", icon: <IonHome size={16} />, run: nav("home") },
      { id: "go-chat", group: "Navigate", label: "Chat", hint: "Talk to Main AI, AEDi and the Agent", keywords: "conversation ask agent", icon: <IonChat size={16} />, run: nav("chat") },
      { id: "go-workspace", group: "Navigate", label: "Workspace", hint: workspaceName ? `Open ${workspaceName}` : "Open a project folder", keywords: "files folder memory", icon: <IonWorkspace size={16} />, run: nav("workspace") },
      { id: "go-aedi", group: "Navigate", label: "AEDi", hint: "Agents, automation, learning & skills", keywords: "learning skills runs", icon: <IonAedi size={16} />, run: nav("aedi") },
      { id: "go-connections", group: "Navigate", label: "Connections", hint: "AI providers, MCP tools, CLI & Index", keywords: "providers models mcp tools cli environment index", icon: <IonConnections size={16} />, run: nav("connectors") },
      { id: "go-sandbox", group: "Navigate", label: "Sandbox", hint: "Managed working folders & environments", keywords: "scope security env", icon: <IonSandbox size={16} />, run: nav("sandbox") },
      { id: "go-settings", group: "Navigate", label: "Settings", hint: "Appearance, vault, Google & cloud", keywords: "preferences theme vault privacy account", icon: <IonSettings size={16} />, run: nav("settings") },
      { id: "go-browser", group: "Navigate", label: "In-app Browser", hint: "Open and connect platforms", keywords: "web canva gmail github", icon: <IonBrowser size={16} />, run: nav("browser") },
      { id: "act-new-chat", group: "Actions", label: "New chat", hint: "Start a fresh conversation", keywords: "create conversation", icon: <Plus size={16} />, run: onNewChat },
      { id: "act-open-folder", group: "Actions", label: "Open project folder…", hint: "Choose a folder for AEDi to work in", keywords: "workspace directory browse location", icon: <FolderOpen size={16} />, run: onOpenFolder },
      { id: "act-reindex", group: "Actions", label: "Re-index workspace", hint: "Refresh files, folder notes and context", keywords: "scan refresh index rag", icon: <RefreshCw size={16} />, run: onReindex },
      { id: "act-theme", group: "Actions", label: isDark ? "Switch to light theme" : "Switch to dark theme", hint: "Change the app appearance", keywords: "appearance dark light mode", icon: isDark ? <Sun size={16} /> : <Moon size={16} />, run: onToggleTheme },
      { id: "act-lock", group: "Actions", label: "Lock vault", hint: canLock ? "Show the optional lock screen" : "Lock screen is off in Settings → Vault & privacy", keywords: "security lock screen", icon: <LockKeyhole size={16} />, run: canLock ? onLock : () => {} },
      { id: "act-logout", group: "Actions", label: "Log out", hint: "Return to the profile / Google start screen", keywords: "sign out profile switch", icon: <LogOut size={16} />, run: onLogout },
    ];
    const recent: CommandItem[] = (recentWorkspaces ?? []).slice(0, 5).map((w) => ({
      id: `ws-${w.path}`,
      group: "Recent folders",
      label: w.name || w.path,
      hint: w.path,
      keywords: `workspace folder recent ${w.path}`,
      icon: <Globe size={16} />,
      run: () => onOpenWorkspace(w.path),
    }));
    return [...base, ...recent];
  }, [isDark, canLock, workspaceName, recentWorkspaces, onNavigate, onNewChat, onOpenFolder, onReindex, onToggleTheme, onLock, onLogout, onOpenWorkspace]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    const terms = q.split(/\s+/).filter(Boolean);
    return items.filter((item) => {
      const hay = `${item.label} ${item.hint ?? ""} ${item.keywords ?? ""} ${item.group}`.toLowerCase();
      return terms.every((t) => hay.includes(t));
    });
  }, [items, query]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActive(0);
    const t = window.setTimeout(() => inputRef.current?.focus(), 40);
    return () => window.clearTimeout(t);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setActive(0);
  }, [query, open]);

  useEffect(() => {
    if (!open) return;
    const activeEl = listRef.current?.querySelector<HTMLElement>(`[data-cmd-index="${active}"]`);
    activeEl?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  if (!open) return null;

  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") { event.preventDefault(); onClose(); return; }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((i) => (filtered.length ? (i + 1) % filtered.length : 0));
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((i) => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0));
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      const item = filtered[active];
      if (item) runAndClose(item.run);
    }
  };

  let lastGroup = "";
  return createPortal(
    <div className="command-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="command-card" role="dialog" aria-modal="true" aria-label="Command palette">
        <div className="command-search">
          <Search size={18} />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Search pages, actions, folders…"
            aria-label="Search commands"
            spellCheck={false}
          />
          <kbd>Esc</kbd>
        </div>
        <div className="command-list" ref={listRef} role="listbox">
          {filtered.length === 0 ? (
            <div className="command-empty">No matching commands.</div>
          ) : filtered.map((item, idx) => {
            const showGroup = item.group !== lastGroup;
            lastGroup = item.group;
            return (
              <div key={item.id}>
                {showGroup ? <div className="command-group">{item.group}</div> : null}
                <button
                  type="button"
                  role="option"
                  aria-selected={idx === active}
                  data-cmd-index={idx}
                  className={cls("command-item", idx === active && "active")}
                  onMouseEnter={() => setActive(idx)}
                  onClick={() => runAndClose(item.run)}
                >
                  <span className="command-icon">{item.icon}</span>
                  <span className="command-text">
                    <b>{item.label}</b>
                    {item.hint ? <small>{item.hint}</small> : null}
                  </span>
                  {idx === active ? <CornerDownLeft size={14} className="command-enter" /> : null}
                </button>
              </div>
            );
          })}
        </div>
        <div className="command-foot">
          <span><kbd>↑</kbd><kbd>↓</kbd> Navigate</span>
          <span><kbd>↵</kbd> Select</span>
          <span><kbd>Esc</kbd> Close</span>
          <span className="grow" />
          <span><kbd>Ctrl</kbd><kbd>K</kbd> Quick open</span>
        </div>
      </div>
    </div>,
    document.body,
  );
}
