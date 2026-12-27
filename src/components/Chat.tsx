import { useCallback, useEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open } from "@tauri-apps/plugin-dialog";
import {
  ArrowRightLeft,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  CircleAlert,
  Clock,
  Database,
  Download,
  Eye,
  FileText,
  Flame,
  FolderKanban,
  FolderOpen,
  Gauge,
  GitBranch,
  GitFork,
  Globe,
  Hammer,
  Hash,
  Image as ImageIcon,
  KeyRound,
  ListChecks,
  MessageSquare,
  MessagesSquare,
  PackagePlus,
  PanelRight,
  Paperclip,
  Pencil,
  Play,
  Plug,
  Plus,
  Repeat,
  Search,
  Send,
  ShieldAlert,
  Sparkles,
  Square,
  SquareTerminal,
  Terminal,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  Upload,
  Wrench,
  X,
} from "lucide-react";
import { api } from "../lib/api";
import type { Bootstrap, ChatMessage, ChatProject, ChatSession, ChatStreamEvent, ChatTask, Citation, Dashboard, TaskRunResult, ToolActivity, TreeEntry, WorkspaceSymbol } from "../lib/types";
import { basename, cls, formatTime, relativeTime, truncate, workspaceLabel } from "../lib/format";
import { clearPointerGlare, trackPointerGlare } from "../lib/pointer";
import { aediSightOcr, isImagePath } from "../lib/ocr";
import { ChatCanvas, type CanvasFileTarget } from "./ChatCanvas";
import { ArtifactPanel } from "./ArtifactPanel";
import { MindmapPanel } from "./MindmapPanel";
import { IonAedi, IonAgent, IonSandbox, IonSpark } from "./icons";
import { Markdown, Modal, Spinner, useToast } from "./ui";

type ChatMode = "answer" | "plan" | "prep" | "work" | "aedi" | "agent";
type EffortLevel = "auto" | "low" | "medium" | "high" | "max";

const MODE_LABEL: Record<string, string> = {
  answer: "Main AI",
  plan: "Plan",
  prep: "Prep",
  work: "Workmode",
  aedi: "AEDi",
  agent: "Agent",
};

/** In-chat attachment references: images become @image1, @image2...; other files @file1, @file2... */
function attachmentRefs(paths: string[]): string[] {
  let image = 0;
  let file = 0;
  return paths.map((p) => {
    if (isImagePath(p)) { image += 1; return `@image${image}`; }
    file += 1;
    return `@file${file}`;
  });
}
// Tracks chat turns actually in flight in this app runtime, so navigating away and back keeps the
// "still working" state for the real request only (and old unanswered messages from a previous app
// session are not mistaken for live work).
const inflightChats = new Map<string, number>();

/** Publish AI state to the top-right NotificationCenter (icon colour + history + Windows toast). */
function emitAiStatus(detail: {
  status?: "idle" | "working" | "waiting" | "attention";
  label?: string;
  title?: string;
  detail?: string;
  addNotice?: boolean;
  notify?: boolean;
  kind?: "ai" | "system" | "update" | "error" | "message";
}) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent("fusion:ai-status", { detail }));
}

/** Rough token estimate (about 4 characters per token) used for per-message metrics. */
function estimateTokens(text: string): number {
  const clean = String(text || "").trim();
  if (!clean) return 0;
  return Math.max(1, Math.ceil(clean.length / 4));
}

/** Compact duration label: 420ms, 3.2s, 1m 08s. */
function formatDurationMs(ms: number): string {
  const safe = Math.max(0, Math.round(ms));
  if (safe < 1000) return `${safe}ms`;
  const seconds = safe / 1000;
  if (seconds < 60) return `${seconds.toFixed(seconds < 10 ? 1 : 0)}s`;
  const minutes = Math.floor(seconds / 60);
  const rest = Math.round(seconds % 60);
  return `${minutes}m ${String(rest).padStart(2, "0")}s`;
}

function formatTaskDue(iso: string | null): { text: string; overdue: boolean } {
  if (!iso) return { text: "No due time", overdue: false };
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return { text: iso, overdue: false };
  const overdue = date.getTime() < Date.now();
  return {
    text: `${overdue ? "Overdue · " : ""}${date.toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}`,
    overdue,
  };
}

function recurrenceLabel(value: string): string {
  switch (value) {
    case "daily": return "Daily";
    case "weekly": return "Weekly";
    case "once": return "Once";
    default: return "No repeat";
  }
}

function isAbsolutePath(path: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(path) || path.startsWith("\\\\") || path.startsWith("/");
}

function joinPath(root: string, relative: string): string {
  const sep = root.includes("\\") ? "\\" : "/";
  return `${root.replace(/[\\/]+$/, "")}${sep}${relative.replace(/^[\\/]+/, "").replace(/\//g, sep)}`;
}

function toolIcon(kind: string) {
  switch (kind) {
    case "read": return <Eye size={12} />;
    case "edit": return <Pencil size={12} />;
    case "command": return <Terminal size={12} />;
    case "search": return <Search size={12} />;
    case "web": return <Globe size={12} />;
    case "mcp": return <Plug size={12} />;
    default: return <Wrench size={12} />;
  }
}

function toolLabel(kind: string): string {
  switch (kind) {
    case "read": return "Read";
    case "edit": return "Edited";
    case "command": return "Command";
    case "search": return "Searched";
    case "web": return "Web";
    case "mcp": return "Connector";
    default: return "Tool";
  }
}

function ToolStrip({ tools, onOpenFile }: { tools: ToolActivity[]; onOpenFile: (path: string, label?: string) => void }) {
  const [expanded, setExpanded] = useState(false);
  if (!tools?.length) return null;
  return (
    <div className="msg-tools">
      <div className="msg-tools-head">
        <Wrench size={12} />
        <span>{tools.length} tool call{tools.length === 1 ? "" : "s"} · click a file to preview</span>
        <button type="button" className="msg-tools-toggle" onClick={() => setExpanded((v) => !v)}>
          {expanded ? "Hide" : "Details"} <ChevronDown size={12} style={{ transform: expanded ? "rotate(180deg)" : undefined }} />
        </button>
      </div>
      <div className="tool-chips">
        {tools.map((tool) => {
          const label = tool.path ?? tool.summary ?? tool.title;
          const title = `${tool.tool} · ${tool.status}${tool.abs_path ? `\n${tool.abs_path}` : ""}${tool.command ? `\n$ ${tool.command}` : ""}`;
          return tool.abs_path ? (
            <button key={tool.id} type="button" className="tool-chip link" title={title} onClick={() => onOpenFile(tool.abs_path!, tool.path ?? tool.title)}>
              {toolIcon(tool.kind)}<span>{truncate(label, 42)}</span>
            </button>
          ) : (
            <span key={tool.id} className="tool-chip" title={title}>
              {toolIcon(tool.kind)}<span>{truncate(label, 42)}</span>
            </span>
          );
        })}
      </div>
      {expanded ? (
        <div className="tool-detail-list">
          {tools.map((tool) => (
            <div key={`${tool.id}-detail`} className="tool-detail-row">
              <div className="tool-detail-top">
                <b>{toolLabel(tool.kind)}</b>
                <span className="mono">{tool.tool}</span>
                <span className={cls("badge", tool.status === "completed" ? "badge-green" : "badge-amber")}>{tool.status}</span>
              </div>
              {tool.command ? <div className="tool-detail-path mono">$ {tool.command}</div> : null}
              {tool.abs_path ? <div className="tool-detail-path mono">{tool.abs_path}</div> : null}
              {tool.output_preview ? <pre className="tool-detail-output">{tool.output_preview}</pre> : null}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function Chat({
  bootstrap,
  dashboard,
  draft,
  onDraftConsumed,
  onOpenSettings,
  onOpenFolder,
  onOpenWorkspace,
  onOpenBrowser,
  onRefresh,
}: {
  bootstrap: Bootstrap;
  dashboard: Dashboard;
  draft: string;
  onDraftConsumed: () => void;
  onOpenSettings: () => void;
  onOpenFolder: () => void;
  onOpenWorkspace: (path: string) => void;
  onOpenBrowser: () => void;
  onRefresh: () => Promise<void>;
}) {
  const toast = useToast();
  const [chats, setChats] = useState<ChatSession[]>([]);
  const [activeId, setActiveId] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [attachments, setAttachments] = useState<string[]>([]);
  const [mode, setMode] = useState<ChatMode>("answer");
  const [effort, setEffort] = useState<EffortLevel>(() => (localStorage.getItem("fusion.effort") as EffortLevel) || "auto");
  const [horseMode, setHorseMode] = useState<boolean>(() => localStorage.getItem("fusion.horse") === "1");
  const [mindmapOpen, setMindmapOpen] = useState(false);
  const [useRag, setUseRag] = useState(true);
  const [pendingMode, setPendingMode] = useState<ChatMode>("answer");
  const [feedback, setFeedback] = useState<Record<string, "up" | "down" | "busy">>({});
  const [convsOpen, setConvsOpen] = useState(false);
  const [canvasOpen, setCanvasOpen] = useState<boolean>(() => localStorage.getItem("fusion.canvas") !== "0");
  const [canvasFile, setCanvasFile] = useState<CanvasFileTarget | null>(null);
  const [modeOpen, setModeOpen] = useState(false);
  const modeSwitchRef = useRef<HTMLDivElement | null>(null);
  const modeCloseTimer = useRef<number | null>(null);
  const [deniedPath, setDeniedPath] = useState<string | null>(null);
  const [orchBusy, setOrchBusy] = useState(false);
  const lastTurnRef = useRef<{ text: string; mode: ChatMode } | null>(null);
  const [elapsed, setElapsed] = useState(0);
  // Projects, tasks and scheduling
  const [projects, setProjects] = useState<ChatProject[]>([]);
  const [tasks, setTasks] = useState<ChatTask[]>([]);
  const [projectFilter, setProjectFilter] = useState<string>("all");
  const [tasksOpen, setTasksOpen] = useState(false);
  const [projectModal, setProjectModal] = useState<ChatProject | "new" | null>(null);
  const [projName, setProjName] = useState("");
  const [projDesc, setProjDesc] = useState("");
  const [projInstr, setProjInstr] = useState("");
  const [projSaving, setProjSaving] = useState(false);
  const [taskTitle, setTaskTitle] = useState("");
  const [taskDue, setTaskDue] = useState("");
  const [taskRecurrence, setTaskRecurrence] = useState("once");
  const [taskPrompt, setTaskPrompt] = useState("");
  const [taskProjectId, setTaskProjectId] = useState("");
  const [taskSaving, setTaskSaving] = useState(false);
  const [taskRunningId, setTaskRunningId] = useState("");
  const endRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const attachmentRefTokens = useMemo(() => attachmentRefs(attachments), [attachments]);
  const chatRootRef = useRef<HTMLDivElement | null>(null);
  const emptyTimerRef = useRef<number | null>(null);
  const [emptyHidden, setEmptyHidden] = useState(false);

  // Welcome wordmark + suggestions fade in on open, fade out while typing, and return only after 15s idle with an empty draft.
  useEffect(() => {
    if (emptyTimerRef.current) { window.clearTimeout(emptyTimerRef.current); emptyTimerRef.current = null; }
    if (message.trim().length > 0 || attachments.length > 0) {
      setEmptyHidden(true);
      return;
    }
    if (emptyHidden) {
      emptyTimerRef.current = window.setTimeout(() => setEmptyHidden(false), 15000);
    }
    return () => {
      if (emptyTimerRef.current) { window.clearTimeout(emptyTimerRef.current); emptyTimerRef.current = null; }
    };
  }, [message, attachments.length, emptyHidden]);

  useEffect(() => {
    setEmptyHidden(false);
    if (emptyTimerRef.current) { window.clearTimeout(emptyTimerRef.current); emptyTimerRef.current = null; }
  }, [activeId]);

  // The chat surface follows the pointer: subtle 3D view + moving gradient light.
  useEffect(() => {
    const el = chatRootRef.current;
    if (!el) return;
    const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const fine = window.matchMedia && window.matchMedia("(pointer: fine)").matches;
    if (reduce || !fine) return;
    let raf = 0;
    let tx = 0, ty = 0, cx = 0, cy = 0;
    let px = 50, py = 50, cpx = 50, cpy = 50;
    const tick = () => {
      raf = 0;
      cx += (tx - cx) * 0.12; cy += (ty - cy) * 0.12;
      cpx += (px - cpx) * 0.12; cpy += (py - cpy) * 0.12;
      el.style.setProperty("--chat-mx", cx.toFixed(3));
      el.style.setProperty("--chat-my", cy.toFixed(3));
      el.style.setProperty("--chat-gx", `${cpx.toFixed(1)}%`);
      el.style.setProperty("--chat-gy", `${cpy.toFixed(1)}%`);
      if (Math.abs(tx - cx) > 0.002 || Math.abs(ty - cy) > 0.002 || Math.abs(px - cpx) > 0.05 || Math.abs(py - cpy) > 0.05) raf = requestAnimationFrame(tick);
    };
    const queue = () => { if (!raf) raf = requestAnimationFrame(tick); };
    const onMove = (event: PointerEvent) => {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return;
      tx = Math.max(-1, Math.min(1, (event.clientX - (r.left + r.width / 2)) / (r.width / 2)));
      ty = Math.max(-1, Math.min(1, (event.clientY - (r.top + r.height / 2)) / (r.height / 2)));
      px = ((event.clientX - r.left) / r.width) * 100;
      py = ((event.clientY - r.top) / r.height) * 100;
      queue();
    };
    const onLeave = () => { tx = 0; ty = 0; px = 50; py = 50; queue(); };
    window.addEventListener("pointermove", onMove, { passive: true });
    document.addEventListener("pointerleave", onLeave);
    return () => {
      window.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerleave", onLeave);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);

  const active = useMemo(() => chats.find((c) => c.id === activeId) ?? null, [chats, activeId]);
  const activeProject = useMemo(() => projects.find((p) => p.id === active?.project_id) ?? null, [projects, active]);
  const workspace = dashboard.workspace;
  const engineReady = dashboard.engine.available;
  const agentAvailable = engineReady;
  const orchestrationOn = !!bootstrap.settings.auto_delegate;
  const lastActiveMessage = active?.messages.length ? active.messages[active.messages.length - 1] : null;
  // If a turn is genuinely still running in the backend while the user navigated away and back,
  // recover the pending state by polling the vault until the assistant reply lands.
  const lastMessageAgeMs = lastActiveMessage ? Date.now() - new Date(lastActiveMessage.created_at).getTime() : 0;
  const awaitingBackground = !!(!sending && !error && active && lastActiveMessage?.role === "user" && inflightChats.has(active.id));
  const staleUnanswered = !!(!sending && !error && active && lastActiveMessage?.role === "user" && !inflightChats.has(active.id) && lastMessageAgeMs > 90 * 1000);

  const sortChats = (list: ChatSession[]) => [...list].sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  const projectIdFor = (filter: string) => (filter !== "all" && filter !== "none" ? filter : null);
  const matchesProjectFilter = (chat: ChatSession, filter: string) => filter === "all" ? true : filter === "none" ? !chat.project_id : chat.project_id === filter;
  const visibleChats = useMemo(() => chats.filter((c) => matchesProjectFilter(c, projectFilter)), [chats, projectFilter]);
  const openTaskCount = tasks.filter((t) => t.status !== "done").length;
  const filterProject = projectFilter !== "all" && projectFilter !== "none" ? projects.find((p) => p.id === projectFilter) ?? null : null;

  const loadProjectsAndTasks = useCallback(async () => {
    try {
      const [nextProjects, nextTasks] = await Promise.all([api.listProjects(), api.listTasks()]);
      setProjects(nextProjects);
      setTasks(nextTasks);
    } catch {
      /* best-effort refresh; the chat itself still works */
    }
  }, []);

  useEffect(() => {
    void loadProjectsAndTasks();
    const timer = window.setInterval(() => void loadProjectsAndTasks(), 20000);
    return () => window.clearInterval(timer);
  }, [loadProjectsAndTasks]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const list = sortChats(await api.listChats());
        if (cancelled) return;
        if (!list.length) {
          const chat = await api.newChat(null);
          if (cancelled) return;
          setChats([chat]);
          setActiveId(chat.id);
        } else {
          setChats(list);
          setActiveId(list[0].id);
          await api.selectChat(list[0].id).catch(() => {});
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
    if (draft) {
      setMessage(draft);
      onDraftConsumed();
      window.setTimeout(() => inputRef.current?.focus(), 60);
    }
  }, [draft, onDraftConsumed]);

  useEffect(() => {
    if (!awaitingBackground) return;
    let cancelled = false;
    const tick = async () => {
      try {
        const list = sortChats(await api.listChats());
        if (!cancelled) setChats(list);
      } catch { /* best-effort recovery poll */ }
    };
    const timer = window.setInterval(() => void tick(), 2500);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [awaitingBackground, activeId]);

  useEffect(() => {
    const onSettled = () => {
      api.listChats().then((list) => setChats(sortChats(list))).catch(() => {});
    };
    window.addEventListener("fusion-chat-settled", onSettled);
    return () => window.removeEventListener("fusion-chat-settled", onSettled);
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [active?.messages.length, sending, awaitingBackground, activeId]);

  useEffect(() => {
    if (mode === "agent" && !agentAvailable) setMode("answer");
  }, [agentAvailable, mode]);

  // Show elapsed time while a turn runs so the wait is visible (and easier to compare after tuning).
  useEffect(() => {
    if (!sending) { setElapsed(0); return; }
    setElapsed(0);
    const timer = window.setInterval(() => setElapsed((n) => n + 1), 1000);
    return () => window.clearInterval(timer);
  }, [sending]);

  const resizeInput = () => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 190)}px`;
  };

  const openCanvasFile = useCallback((path: string, label?: string) => {
    setCanvasFile({ path, label, nonce: Date.now() + Math.random() });
    setCanvasOpen(true);
    localStorage.setItem("fusion.canvas", "1");
  }, []);

  /** Add attachments and insert their @imageN / @fileN references into the draft at the cursor. */
  const addAttachmentPaths = (paths: string[]) => {
    if (!paths.length) return;
    const existing = attachments;
    const existingSet = new Set(existing);
    const merged = Array.from(new Set([...existing, ...paths])).slice(0, 8);
    const refs = attachmentRefs(merged);
    const newRefs = merged.filter((p) => !existingSet.has(p)).map((p) => refs[merged.indexOf(p)]);
    setAttachments(merged);
    const fresh = newRefs.join(" ");
    if (fresh) insertTextAtCursor(`${fresh} `);
  };

  const attachFiles = async () => {
    if (sending || loading) return;
    try {
      const picked = await open({ title: "Attach local files for this turn", multiple: true, directory: false });
      const list = Array.isArray(picked) ? picked : picked ? [picked] : [];
      if (list.length) {
        addAttachmentPaths(list);
        window.setTimeout(() => inputRef.current?.focus(), 50);
      }
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    }
  };

  function insertTextAtCursor(text: string) {
    const el = inputRef.current;
    if (!el) {
      setMessage((m) => m + text);
      return;
    }
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? start;
    const next = el.value.slice(0, start) + text + el.value.slice(end);
    setMessage(next);
    window.setTimeout(() => {
      el.focus();
      const pos = start + text.length;
      el.setSelectionRange(pos, pos);
      resizeInput();
    }, 0);
  }

  const readImageDataUrl = (file: File) => new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("Could not read the pasted image."));
    reader.readAsDataURL(file);
  });

  const attachPastedImages = async (files: File[]) => {
    if (!files.length) return;
    try {
      const saved: string[] = [];
      for (const file of files.slice(0, 8)) {
        const dataUrl = await readImageDataUrl(file);
        saved.push(await api.savePastedImage(dataUrl));
      }
      if (saved.length) {
        addAttachmentPaths(saved);
        const merged = Array.from(new Set([...attachments, ...saved])).slice(0, 8);
        const added = attachmentRefs(merged).slice(attachments.length).join(", ");
        toast("success", `${saved.length} pasted image${saved.length === 1 ? "" : "s"} attached as ${added || "attachment"} - use the @ reference in your message.`);
        window.setTimeout(() => inputRef.current?.focus(), 50);
      }
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    }
  };

  const onPaste = async (event: ClipboardEvent<HTMLTextAreaElement>) => {
    if (sending || loading) return;
    const cd = event.clipboardData;
    const imageFiles = Array.from(cd.items || [])
      .filter((item) => item.kind === "file" && item.type.startsWith("image/"))
      .map((item) => item.getAsFile())
      .filter((file): file is File => !!file);
    if (imageFiles.length) {
      event.preventDefault();
      await attachPastedImages(imageFiles);
      return;
    }
    let text = cd.getData("text/plain");
    if (!text && navigator.clipboard?.readText) {
      event.preventDefault();
      try {
        text = await navigator.clipboard.readText();
      } catch {
        return;
      }
    }
    if (text) {
      event.preventDefault();
      insertTextAtCursor(text);
    }
  };

  const allowDeniedPath = async () => {
    if (!deniedPath) return;
    const path = deniedPath;
    try {
      await api.addPathGrant(path, "read");
      setDeniedPath(null);
      toast("success", `Read access granted for ${path}. Retrying the turn…`);
      const turn = lastTurnRef.current;
      if (turn) await send(turn.text, { mode: turn.mode, approved: true });
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    }
  };

  const toggleCanvas = () => {
    setCanvasOpen((prev) => {
      const next = !prev;
      localStorage.setItem("fusion.canvas", next ? "1" : "0");
      return next;
    });
  };

  // Mode dropdown: opens on hover or click, closes on mouse-leave, outside click, Escape or selection.
  const openModeMenu = () => {
    if (modeCloseTimer.current) window.clearTimeout(modeCloseTimer.current);
    setModeOpen(true);
  };
  const scheduleModeClose = () => {
    if (modeCloseTimer.current) window.clearTimeout(modeCloseTimer.current);
    modeCloseTimer.current = window.setTimeout(() => setModeOpen(false), 150);
  };
  const chooseMode = (next: ChatMode) => {
    setMode(next);
    setModeOpen(false);
  };
  useEffect(() => {
    if (!modeOpen) return;
    const onDown = (event: PointerEvent) => {
      if (modeSwitchRef.current && !modeSwitchRef.current.contains(event.target as Node)) setModeOpen(false);
    };
    const onKey = (event: globalThis.KeyboardEvent) => { if (event.key === "Escape") setModeOpen(false); };
    document.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [modeOpen]);
  useEffect(() => () => { if (modeCloseTimer.current) window.clearTimeout(modeCloseTimer.current); }, []);
  useEffect(() => { if (sending) setModeOpen(false); }, [sending]);

  const newChat = async (filterOverride?: string) => {
    if (sending) return;
    try {
      const chat = await api.newChat(projectIdFor(filterOverride ?? projectFilter));
      setChats((prev) => sortChats([chat, ...prev.filter((c) => c.id !== chat.id)]));
      setActiveId(chat.id);
      setError("");
      setMessage("");
      setConvsOpen(false);
      window.setTimeout(() => inputRef.current?.focus(), 60);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    const onNewChat = () => { void newChat(); };
    window.addEventListener("fusion:new-chat", onNewChat);
    return () => window.removeEventListener("fusion:new-chat", onNewChat);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sending, projectFilter]);

  const changeProjectFilter = async (value: string) => {
    if (sending) return;
    setProjectFilter(value);
    const match = chats.find((c) => matchesProjectFilter(c, value));
    if (match) {
      setActiveId(match.id);
      setError("");
      try { await api.selectChat(match.id); } catch { /* next send re-selects */ }
    } else {
      // No conversation in this project yet: create one right away so the project is ready to use.
      try {
        const chat = await api.newChat(projectIdFor(value));
        setChats((prev) => sortChats([chat, ...prev.filter((c) => c.id !== chat.id)]));
        setActiveId(chat.id);
        setError("");
      } catch (err) {
        toast("error", err instanceof Error ? err.message : String(err));
      }
    }
  };

  const assignChatProject = async (chatId: string, projectId: string | null) => {
    try {
      const updated = await api.setChatProject(chatId, projectId);
      setChats((prev) => prev.map((c) => c.id === chatId ? { ...c, project_id: updated.project_id } : c));
      toast("success", projectId ? `Moved to ${projects.find((p) => p.id === projectId)?.name ?? "project"}.` : "Removed from project.");
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    }
  };

  const openProjectModal = (project: ChatProject | "new") => {
    if (project === "new") {
      setProjName("");
      setProjDesc("");
      setProjInstr("");
    } else {
      setProjName(project.name);
      setProjDesc(project.description);
      setProjInstr(project.instructions);
    }
    setProjectModal(project);
  };

  const saveProjectForm = async () => {
    if (!projName.trim() || projSaving) return;
    setProjSaving(true);
    try {
      const editing = projectModal && projectModal !== "new" ? projectModal : null;
      const saved = await api.saveProject({ id: editing?.id ?? null, name: projName.trim(), description: projDesc.trim(), instructions: projInstr.trim() });
      await loadProjectsAndTasks();
      setProjectModal(null);
      setProjectFilter(saved.id);
      toast("success", editing ? `Project “${saved.name}” updated.` : `Project “${saved.name}” created.`);
      // Put the current conversation in the new project if it is still empty, otherwise create one.
      if (!editing) {
        if (active && active.messages.length === 0) {
          await assignChatProject(active.id, saved.id);
        } else {
          const chat = await api.newChat(saved.id);
          setChats((prev) => sortChats([chat, ...prev.filter((c) => c.id !== chat.id)]));
          setActiveId(chat.id);
        }
      }
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setProjSaving(false);
    }
  };

  const removeProject = async (project: ChatProject) => {
    if (!window.confirm(`Delete project “${project.name}”? Its conversations are kept and moved to No project.`)) return;
    try {
      const next = await api.deleteProject(project.id);
      setProjects(next);
      setProjectFilter("all");
      setProjectModal(null);
      setChats((prev) => prev.map((c) => c.project_id === project.id ? { ...c, project_id: null } : c));
      await loadProjectsAndTasks();
      toast("success", `Project “${project.name}” deleted. Conversations were kept.`);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    }
  };

  const addTask = async () => {
    if (!taskTitle.trim() || taskSaving) return;
    setTaskSaving(true);
    try {
      let dueIso: string | null = null;
      if (taskDue) {
        const date = new Date(taskDue);
        if (Number.isNaN(date.getTime())) throw new Error("That due date is not valid.");
        dueIso = date.toISOString();
      }
      await api.saveTask({
        title: taskTitle.trim(),
        due_at: dueIso,
        recurrence: dueIso ? taskRecurrence : "none",
        prompt: taskPrompt.trim(),
        project_id: taskProjectId || projectIdFor(projectFilter) || null,
      });
      setTaskTitle("");
      setTaskDue("");
      setTaskRecurrence("once");
      setTaskPrompt("");
      await loadProjectsAndTasks();
      toast("success", dueIso ? "Task scheduled." : "Task added.");
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setTaskSaving(false);
    }
  };

  const toggleTaskDone = async (task: ChatTask) => {
    try {
      await api.toggleTask(task.id, task.status !== "done");
      await loadProjectsAndTasks();
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    }
  };

  const removeTask = async (task: ChatTask) => {
    try {
      await api.deleteTask(task.id);
      await loadProjectsAndTasks();
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    }
  };

  const runTaskNow = async (task: ChatTask) => {
    if (taskRunningId) return;
    setTaskRunningId(task.id);
    try {
      const result: TaskRunResult = await api.runTaskNow(task.id);
      if (result.ok) toast("success", result.message);
      else toast("error", `Task failed: ${result.message}`);
      await loadProjectsAndTasks();
      if (result.chat_id) {
        const list = sortChats(await api.listChats());
        setChats(list);
      }
      await onRefresh();
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setTaskRunningId("");
    }
  };

  const openTaskChat = async (chatId: string) => {
    try {
      const list = sortChats(await api.listChats());
      setChats(list);
      setProjectFilter("all");
      setActiveId(chatId);
      await api.selectChat(chatId);
      setTasksOpen(false);
      setConvsOpen(false);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    }
  };

  const selectChat = async (id: string) => {
    if (sending || id === activeId) { setConvsOpen(false); setTasksOpen(false); return; }
    setActiveId(id);
    setError("");
    setConvsOpen(false);
    setTasksOpen(false);
    try {
      await api.selectChat(id);
    } catch {
      /* selection is best-effort; the next send re-selects server-side by id */
    }
  };

  const removeChat = async (id: string) => {
    if (sending) return;
    const target = chats.find((c) => c.id === id);
    if (!window.confirm(`Delete “${target?.title ?? "this conversation"}”? Its messages are removed from the encrypted vault; .ionity.ai log entries are kept.`)) return;
    try {
      const remaining = sortChats(await api.deleteChat(id));
      if (!remaining.length) {
        const chat = await api.newChat();
        setChats([chat]);
        setActiveId(chat.id);
      } else {
        setChats(remaining);
        if (id === activeId) {
          setActiveId(remaining[0].id);
          await api.selectChat(remaining[0].id).catch(() => {});
        }
      }
      await onRefresh();
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    }
  };

  const send = async (override?: string, opts?: { mode?: ChatMode; approved?: boolean }) => {
    const text = (override ?? message).trim();
    const modeNow = opts?.mode ?? mode;
    if (!text || sending || !activeId) return;
    if (modeNow === "agent" && !agentAvailable) {
      setError("The local engine is not available. Check Settings → Agent.");
      return;
    }
    // The OpenCode engine runs every mode. Answer is Main AI (read-only); hands-on workloads in
    // Answer mode are delegated to the Agent (secondary AI) when auto-delegate is on. AEDi (with a
    // folder) and Agent use tools and follow the Strict / Balanced / Speedy permission mode.
    const usesTools = horseMode || modeNow === "prep" || modeNow === "work" || modeNow === "agent" || (modeNow === "aedi" && !!workspace);
    let approved = opts?.approved ?? false;
    if (usesTools && opts?.approved === undefined) {
      const perm = bootstrap.settings.agent_permission_mode || "balanced";
      const scope = "file edits, shell commands and MCP/connector tools in this workspace and any granted drives/folders";
      if (perm === "speedy") {
        approved = true;
      } else if (perm === "balanced") {
        if (!window.confirm(`Allow ${modeNow === "agent" ? "Agent" : "AEDi"} to use tools for this run?\n\nBalanced mode asks before critical actions: ${scope}. Choose Cancel to keep everything read-only.`)) return;
        approved = true;
      } else {
        if (!window.confirm(`Strict mode: tools will not be auto-approved.\n\nContinue?\n\nTool calls that need permission may be refused.`)) return;
        approved = false;
      }
    }
    setSending(true);
    setError("");
    setDeniedPath(null);
    setPendingMode(modeNow);
    setMessage("");
    emitAiStatus({
      status: "waiting",
      label: "Waiting for AI response",
      detail: `Waiting for ${modeNow === "agent" ? "Agent" : modeNow === "aedi" ? "AEDi" : "Main AI"} to answer: “${truncate(text.replace(/\s+/g, " "), 90)}”`,
    });
    lastTurnRef.current = { text, mode: modeNow };
    const outgoingAttachments = [...attachments];
    setAttachments([]);
    if (inputRef.current) inputRef.current.style.height = "auto";
    // Optimistically show the user's message immediately.
    setChats((prev) => prev.map((c) => c.id === activeId ? {
      ...c,
      title: c.title === "New conversation" || !c.title ? truncate(text.split(/\s+/).join(" "), 56) : c.title,
      updated_at: new Date().toISOString(),
      messages: [...c.messages, { id: `local-${Date.now()}`, role: "user", content: text, created_at: new Date().toISOString(), citations: [], mode: modeNow, tools: [], attachments: outgoingAttachments }],
    } : c));
    let statusTerminal = false;
    try {
      // AEDi Sight: optional, off by default. When enabled, small on-device OCR reads attached
      // images locally and passes the text to the AI as supporting evidence. Nothing is uploaded.
      let sightText: string | null = null;
      if (bootstrap.settings.aedi_sight_enabled) {
        const imagePaths = outgoingAttachments.filter(isImagePath);
        if (imagePaths.length) {
          toast("info", `AEDi Sight is reading ${imagePaths.length} image${imagePaths.length === 1 ? "" : "s"} locally (OCR) to guide the AI…`);
          const parts: string[] = [];
          for (const imagePath of imagePaths) {
            try {
              const view = await api.readLocalFile(imagePath);
              if (view.data_url) {
                const extracted = await aediSightOcr(view.data_url);
                if (extracted.trim()) parts.push(`--- ${basename(imagePath)} ---\n${extracted.trim()}`);
              }
            } catch (sightErr) {
              console.warn("AEDi Sight OCR failed for", imagePath, sightErr);
            }
          }
          if (parts.length) sightText = parts.join("\n\n");
          else toast("info", "AEDi Sight finished but found no readable text in the image(s).");
        }
      }
      inflightChats.set(activeId, Date.now());
      const result = await api.sendChat(activeId, text, modeNow, useRag, approved || horseMode, outgoingAttachments, sightText, effort, horseMode);
      setChats((prev) => sortChats([result.session, ...prev.filter((c) => c.id !== result.session.id)]));
      if (result.delegated) {
        toast("info", "Main AI handed this workload to the Agent (secondary AI) with the shared thread context.");
      }
      const denied = (result.tools ?? []).find((tool) => tool.requested_path && !tool.abs_path && /(permission|denied|not allowed|outside|blocked|rejected|external)/i.test(`${tool.status} ${tool.output_preview ?? ""} ${tool.summary ?? ""}`));
      if (denied?.requested_path) {
        setDeniedPath(denied.requested_path);
        toast("info", `Agent asked for an external folder: ${denied.requested_path}. Grant read access below to retry.`);
        emitAiStatus({
          status: "attention",
          label: "Needs attention — permission required",
          title: "Permission needed",
          detail: `Agent asked for ${denied.requested_path}. Open Fusion to grant read access and retry.`,
          addNotice: true,
          notify: true,
          kind: "system",
        });
      }
      const reply = [...(result.session.messages ?? [])].reverse().find((m) => m.role === "assistant");
      const replyText = truncate((reply?.content || "Reply ready").replace(/\s+/g, " "), 130);
      const sourceCount = (result.citations ?? []).length;
      statusTerminal = true;
      emitAiStatus({
        status: denied?.requested_path ? "attention" : "idle",
        label: denied?.requested_path ? "Waiting for your permission" : "Idle",
        title: denied?.requested_path ? "AEDi replied — permission needed" : "AEDi replied",
        detail: `${replyText} · ${sourceCount} source${sourceCount === 1 ? "" : "s"} · ${result.engine}`,
        addNotice: true,
        notify: true,
        kind: "message",
      });
      await onRefresh();
    } catch (err) {
      statusTerminal = true;
      const message = err instanceof Error ? err.message : String(err);
      setAttachments(outgoingAttachments);
      setError(message);
      emitAiStatus({
        status: "attention",
        label: "Needs attention — request failed",
        title: "AI request failed",
        detail: truncate(message, 200),
        addNotice: true,
        notify: true,
        kind: "error",
      });
      try {
        const fresh = sortChats(await api.listChats());
        setChats(fresh);
      } catch {
        /* keep optimistic state if reload fails */
      }
    } finally {
      if (!statusTerminal) emitAiStatus({ status: "idle", label: "Idle" });
      inflightChats.delete(activeId);
      window.dispatchEvent(new CustomEvent("fusion-chat-settled", { detail: activeId }));
      setSending(false);
    }
  };

  const toggleOrchestration = async () => {
    if (orchBusy) return;
    setOrchBusy(true);
    try {
      await api.updatePreferences({ auto_delegate: !orchestrationOn });
      await onRefresh();
      toast("success", !orchestrationOn ? "Orchestration ON — Main AI now hands hands-on work to the Agent and both share this thread." : "Orchestration OFF — Main AI answers read-only; switch to Agent mode manually for edits.");
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setOrchBusy(false);
    }
  };

  const runQuickReview = useCallback(async () => {
    try {
      toast("info", "AEDi review started from Quick actions…");
      await api.runAedi("review", workspace?.path ?? null, null);
      toast("success", "AEDi review finished — report saved to the run history and .ionity.ai.");
      await onRefresh();
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    }
  }, [workspace?.path, onRefresh, toast]);

  const handoffTo = (target: "answer" | "agent") => {
    setMode(target);
    const starter = target === "agent"
      ? "Main AI handed this over to the Agent. Continue from the thread above and carry the work through with tools."
      : "Agent handed this back to Main AI. Verify and summarise what was done above, then continue with the next step.";
    setMessage((prev) => (prev.trim() ? prev : starter));
    window.setTimeout(() => { inputRef.current?.focus(); resizeInput(); }, 60);
    toast("info", target === "agent"
      ? "Handoff ready — the Agent has the full Main AI thread, workspace and memory. Press Send to continue."
      : "Handoff ready — Main AI has the Agent's results and the full thread. Press Send to verify or continue.");
  };

  const [dropActive, setDropActive] = useState(false);
  const [streamText, setStreamText] = useState("");
  const [streamTools, setStreamTools] = useState<ToolActivity[]>([]);
  const [streamStatus, setStreamStatus] = useState("");
  const [artifactMsg, setArtifactMsg] = useState<ChatMessage | null>(null);

  // Live @ mention & symbol autocomplete state
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionFiles, setMentionFiles] = useState<TreeEntry[]>([]);
  const [mentionSymbols, setMentionSymbols] = useState<WorkspaceSymbol[]>([]);
  const [mentionIdx, setMentionIdx] = useState(0);

  // Subscribe to real-time token + tool telemetry stream from the Rust OpenCode runner.
  useEffect(() => {
    if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) return;
    let unlisten: (() => void) | null = null;
    listen<ChatStreamEvent>("chat-stream", (ev) => {
      const p = ev.payload;
      if (active?.id && p.session_id !== active.id) return;
      if (p.kind === "status" && p.text) {
        setStreamStatus(p.text);
        emitAiStatus({ status: "working", label: "AEDi is working", detail: p.text });
      } else if (p.kind === "text" && p.text) {
        setStreamText((prev) => (prev ? `${prev}\n\n${p.text}` : p.text!));
        emitAiStatus({ status: "working", label: "AEDi is writing the reply", detail: truncate(p.text.replace(/\s+/g, " "), 90) });
      } else if (p.kind === "tool" && p.tool) {
        setStreamTools((prev) => {
          const idx = prev.findIndex((t) => t.id === p.tool!.id);
          return idx === -1 ? [...prev, p.tool!] : prev.map((t, i) => (i === idx ? p.tool! : t));
        });
        emitAiStatus({ status: "working", label: "AEDi is using tools", detail: `${p.tool.tool || "tool"}: ${truncate((p.tool.summary || p.tool.title || "working").replace(/\s+/g, " "), 90)}` });
      } else if (p.kind === "done" || p.kind === "cancelled" || p.kind === "error") {
        setStreamStatus("");
      }
    }).then((fn) => { unlisten = fn; }).catch(() => {});
    return () => { if (unlisten) unlisten(); };
  }, [active?.id]);

  // Reset streaming buffer whenever a new send starts or finishes.
  useEffect(() => {
    if (!sending) {
      setStreamText("");
      setStreamTools([]);
      setStreamStatus("");
    }
  }, [sending]);

  // Cache workspace file tree for fast @file autocomplete.
  useEffect(() => {
    if (!workspace?.path) { setMentionFiles([]); return; }
    api.workspaceTree(workspace.path)
      .then((entries) => setMentionFiles(entries.filter((e) => !e.is_dir)))
      .catch(() => setMentionFiles([]));
  }, [workspace?.path]);

  // Load code symbols when user types @#...
  useEffect(() => {
    if (mentionQuery === null || !workspace?.path) { setMentionSymbols([]); return; }
    const symQ = mentionQuery.startsWith("#") ? mentionQuery.slice(1) : mentionQuery;
    if (symQ.length < 1 && !mentionQuery.startsWith("#")) { setMentionSymbols([]); return; }
    let cancelled = false;
    api.workspaceSymbols(symQ, 12)
      .then((syms) => { if (!cancelled) setMentionSymbols(syms); })
      .catch(() => { if (!cancelled) setMentionSymbols([]); });
    return () => { cancelled = true; };
  }, [mentionQuery, workspace?.path]);

  type MentionOption = { id: string; kind: "special" | "file" | "symbol"; label: string; detail: string; value: string };
  const mentionOptions = useMemo<MentionOption[]>(() => {
    if (mentionQuery === null) return [];
    const q = mentionQuery.toLowerCase();
    const out: MentionOption[] = [];
    const specials: MentionOption[] = [
      { id: "sp-git", kind: "special", label: "@git", detail: "Inject live Git status & modified files", value: "@git" },
      { id: "sp-term", kind: "special", label: "@terminal", detail: "Inject recent live PTY terminal output", value: "@terminal" },
      { id: "sp-folder", kind: "special", label: "@folder", detail: `Active folder: ${workspace ? workspaceLabel(workspace.name) : "none"}`, value: "@folder" },
    ];
    for (const sp of specials) {
      if (!q || sp.label.slice(1).includes(q)) out.push(sp);
    }
    if (!q.startsWith("#")) {
      for (const f of mentionFiles) {
        if (!q || f.relative_path.toLowerCase().includes(q) || f.name.toLowerCase().includes(q)) {
          out.push({ id: `f-${f.relative_path}`, kind: "file", label: f.name, detail: f.relative_path, value: f.relative_path });
          if (out.length >= 10) break;
        }
      }
    }
    for (const sym of mentionSymbols) {
      out.push({ id: `s-${sym.path}:${sym.line}:${sym.name}`, kind: "symbol", label: `#${sym.name}`, detail: `${sym.kind} · ${sym.path}:${sym.line}`, value: `${sym.path}:${sym.line} (${sym.kind} ${sym.name})` });
      if (out.length >= 14) break;
    }
    return out;
  }, [mentionQuery, mentionFiles, mentionSymbols, workspace]);

  const applyMention = async (opt: MentionOption) => {
    const cleaned = message.replace(/@[^\s@]*$/, "");
    setMentionQuery(null);
    setMentionIdx(0);
    if (opt.kind === "file" && workspace?.path) {
      const sep = workspace.path.includes("\\") ? "\\" : "/";
      const full = `${workspace.path}${sep}${opt.value.replace(/\//g, sep)}`;
      const merged = Array.from(new Set([...attachments, full])).slice(0, 8);
      const ref = attachmentRefs(merged)[merged.indexOf(full)] || "@file1";
      setAttachments(merged);
      setMessage(`${cleaned}@${opt.value} ${ref} `);
      toast("info", `Attached ${opt.label} via @mention as ${ref}.`);
    } else if (opt.value === "@git") {
      try {
        const st = await api.gitStatusSummary();
        const files = st.files.slice(0, 12).map((f) => `${f.status} ${f.path} (+${f.additions}/-${f.deletions})`).join(", ");
        setMessage(`${cleaned}[@git: ${st.raw_summary}${files ? ` — ${files}` : ""}] `);
      } catch {
        setMessage(`${cleaned}@git `);
      }
    } else if (opt.value === "@terminal") {
      try {
        const out = await api.ptyRecentOutput(null, 1500);
        setMessage(`${cleaned}[@terminal output:\n${out.trim() || "(terminal empty)"}\n] `);
      } catch {
        setMessage(`${cleaned}@terminal `);
      }
    } else if (opt.value === "@folder") {
      setMessage(`${cleaned}[@folder: ${workspace ? `${workspaceLabel(workspace.name)} (${workspace.path})` : "no folder open"}] `);
    } else {
      setMessage(`${cleaned}@${opt.value} `);
    }
    window.setTimeout(() => { inputRef.current?.focus(); resizeInput(); }, 30);
  };

  const stopActiveTurn = async () => {
    if (!active?.id) return;
    await api.cancelChatTurn(active.id).catch(() => {});
    toast("info", "Stopping active turn…");
  };

  // Native OS drag-and-drop: drop files anywhere on Chat to attach them to this turn.
  useEffect(() => {
    if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) return;
    let unlisten: (() => void) | null = null;
    let mounted = true;
    getCurrentWindow()
      .onDragDropEvent((event) => {
        if (!mounted) return;
        const p = event.payload;
        if (p.type === "enter" || p.type === "over") {
          setDropActive(true);
        } else if (p.type === "leave") {
          setDropActive(false);
        } else if (p.type === "drop") {
          setDropActive(false);
          const dropped = (p.paths ?? []).filter(Boolean);
          if (!dropped.length) return;
          addAttachmentPaths(dropped);
          toast("success", `Attached ${dropped.length} dropped file${dropped.length === 1 ? "" : "s"} to Chat - @ references inserted.`);
        }
      })
      .then((fn) => {
        if (mounted) unlisten = fn;
        else fn();
      })
      .catch(() => {});
    return () => {
      mounted = false;
      if (unlisten) unlisten();
    };
  }, [toast]);

  const saveReplyToFolder = async (msg: ChatMessage) => {
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
    const suggested = `aedi-reply-${stamp}.md`;
    const rel = window.prompt("Save reply as file in workspace folder:", suggested);
    if (!rel?.trim()) return;
    try {
      const saved = await api.workspaceCreateFile(rel.trim(), msg.content);
      toast("success", `Saved to ${saved}`);
      await onRefresh();
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    }
  };

  const giveFeedback = async (msgId: string, rating: "up" | "down") => {
    let note: string | null = null;
    if (rating === "down") note = window.prompt("What should AEDi do differently next time? (optional)") ?? "";
    setFeedback((prev) => ({ ...prev, [msgId]: "busy" }));
    try {
      const status = await api.recordFeedback(msgId, rating, note);
      setFeedback((prev) => ({ ...prev, [msgId]: rating }));
      toast(
        "success",
        `AEDi learned from your feedback · RAG blend ${Math.round(status.vector_weight * 100)}% vector / ${Math.round(status.keyword_weight * 100)}% keyword · ${status.examples} stripped example${status.examples === 1 ? "" : "s"} in ml/ and the learning-profile memory.`,
      );
      await onRefresh();
    } catch (err) {
      setFeedback((prev) => { const next = { ...prev }; delete next[msgId]; return next; });
      toast("error", err instanceof Error ? err.message : String(err));
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void send();
    }
  };

  // Personalised "about Ionity Fusion" prompt built from local, consented setup facts.
  const personalPrompt = useMemo(() => {
    const device = bootstrap.settings.device;
    const profile = (() => { try { return localStorage.getItem("fusion.profile") || ""; } catch { return ""; } })() || device.username || "local user";
    const provider = bootstrap.settings.provider;
    const cookies = typeof navigator !== "undefined" ? (navigator.cookieEnabled ? "browser cookies enabled" : "browser cookies disabled") : "";
    const facts = [
      `profile ${profile}`,
      `PC ${device.hostname || "unknown"} running ${device.os || "unknown OS"}`,
      `locale ${device.locale || "unknown"}, timezone ${device.timezone || "unknown"}`,
      workspace ? `open folder "${workspaceLabel(workspace.name)}" with ${workspace.files_indexed} indexed files` : "no project folder open yet",
      `${dashboard.memories} memories, ${dashboard.chunks} indexed chunks, ${dashboard.chats} chats, ${dashboard.recent_workspaces.length} recent workspaces`,
      `${dashboard.mcp_online}/${dashboard.mcp_total} MCP connectors online`,
      `Main AI route ${provider.model || provider.style || "auto"}`,
      bootstrap.settings.no_network_mode ? "no-network mode is ON" : "no-network mode is OFF",
      bootstrap.settings.geo_consent ? "location sharing is ON with consent" : "location sharing is OFF",
      cookies,
    ].filter(Boolean);
    return `Hi AEDi — tell me about Ionity Fusion and what you can do for me beyond normal RAG. Personalise the answer for my setup using only local data I have consented to share: ${facts.join("; ")}. Legally review only the data I am allowed to share — local folder memory (.ionity.ai), roadmap.ionity, Fusion caches, relation graphs, connected MCP tools, and browser cookies/session data where you have my consent under POPIA and GDPR/PDPR. Summarise what you can see, how those relations and caches help my work, what stays on this PC, and anything that needs my explicit consent.`;
  }, [bootstrap, dashboard, workspace]);

  // Suggestion cards: short, human labels on screen; the full prompt is what gets sent when clicked.
  const suggestions: { label: string; prompt: string; featured?: boolean }[] = [
    { label: "Ask AEDi about Ionity Fusion", prompt: personalPrompt, featured: true },
    ...(workspace ? [
      { label: "Where is auth handled?", prompt: "Find where authentication is implemented and show me the exact files." },
      { label: "What changed in git?", prompt: "Run git status and summarise what changed." },
      { label: "Write an onboarding note", prompt: "Create a short onboarding note for this folder." },
    ] : [
      { label: "How does memory work?", prompt: "How does .ionity.ai memory work?" },
      { label: "Is my vault secure?", prompt: "How is my vault secured?" },
      { label: "Which local AI models can I run?", prompt: "Which local or small AI models can I run?" },
    ]),
  ];

  // Composer glow follows the pointer across the box.
  const onComposerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "touch") return;
    const box = event.currentTarget.querySelector<HTMLElement>(".composer-box");
    if (!box) return;
    const r = box.getBoundingClientRect();
    if (!r.width || !r.height) return;
    box.style.setProperty("--comp-mx", `${(((event.clientX - r.left) / r.width) * 100).toFixed(1)}%`);
    box.style.setProperty("--comp-my", `${(((event.clientY - r.top) / r.height) * 100).toFixed(1)}%`);
  };
  const onComposerLeave = (event: ReactPointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.querySelector<HTMLElement>(".composer-box");
    box?.style.removeProperty("--comp-mx");
    box?.style.removeProperty("--comp-my");
  };

  const citationLocalPath = (citation: Citation): string | null => {
    if (!citation.path || !workspace) return null;
    if (citation.kind === "note" && citation.path === ".ionity.ai") {
      return workspace.note_path || joinPath(workspace.path, ".ionity.ai");
    }
    if (citation.kind === "file" || citation.kind === "doc") {
      return isAbsolutePath(citation.path) ? citation.path : joinPath(workspace.path, citation.path);
    }
    return null;
  };

  const openSourceUrl = (url: string) => {
    void api.openExternal(url).catch(() => {});
  };

  const renderCitations = (citations: Citation[]) => {
    if (!citations.length) {
      return (
        <div className="sources-block sources-empty">
          <div className="sources-head">
            <span><Sparkles size={12} /> Sources &amp; context</span>
            <small>No external sources were retrieved for this reply — treat it as model reasoning and verify critical facts.</small>
          </div>
        </div>
      );
    }
    return (
      <div className="sources-block">
        <div className="sources-head">
          <span><Sparkles size={12} /> Sources &amp; context</span>
          <small>{citations.length} reference{citations.length === 1 ? "" : "s"} · local files open in Canvas, online sources open in the browser</small>
        </div>
        <div className="sources-grid">
          {citations.map((c, idx) => {
            const rawPath = c.path ?? "";
            const isWeb = /^https?:\/\//i.test(rawPath);
            const localPath = citationLocalPath(c);
            const kindLabel = isWeb || c.kind === "web"
              ? "Online source"
              : c.kind === "index"
                ? "Ionity Index"
                : c.kind === "file" || c.kind === "doc"
                  ? "Local file"
                  : c.kind === "note"
                    ? "Folder memory"
                    : c.kind === "memory"
                      ? "Saved memory"
                      : c.kind === "ocr"
                        ? "Local OCR"
                        : "Source";
            const title = c.title || rawPath || kindLabel;
            const relevance = c.score > 0 && c.score < 0.999 ? ` · relevance ${Math.round(c.score * 100)}%` : "";
            const detail = isWeb ? rawPath : rawPath ? `${rawPath}${relevance}` : `Retrieved context${relevance}`;
            const tip = `${c.label} ${title}${rawPath ? ` · ${rawPath}` : ""}${relevance}${isWeb ? "\nOpens the online source" : localPath ? "\nOpens in Canvas" : ""}`;
            const icon = isWeb || c.kind === "web" ? <Globe size={12} /> : c.kind === "file" || c.kind === "doc" ? <FileText size={12} /> : c.kind === "index" ? <Sparkles size={12} /> : <Database size={12} />;
            const content = (
              <>
                <span className="source-kind">{icon} {kindLabel} <b>{c.label}</b></span>
                <span className="source-title">{title}</span>
                <span className="source-detail">{detail}</span>
              </>
            );
            return localPath ? (
              <button type="button" className="source-card kind-local" key={`${c.label}-${idx}`} title={tip} onClick={() => openCanvasFile(localPath, c.path ?? c.title)}>
                {content}
              </button>
            ) : isWeb ? (
              <button type="button" className="source-card kind-web" key={`${c.label}-${idx}`} title={tip} onClick={() => openSourceUrl(rawPath)}>
                {content}
              </button>
            ) : (
              <div className="source-card" key={`${c.label}-${idx}`} title={tip}>
                {content}
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  const renderMessage = (msg: ChatMessage) => {
    if (msg.role === "user") {
      return (
        <div key={msg.id} className="cm-row user">
          <div className="cm-user-wrap">
            <div className="cm-user-bubble" onPointerMove={trackPointerGlare} onPointerLeave={clearPointerGlare}>
              <span className="cm-user-text">{msg.content}</span>
            </div>
            {msg.attachments?.length ? (
              <div className="cm-attach-row">
                {msg.attachments.map((path, idx) => {
                  const ref = attachmentRefs(msg.attachments)[idx] || "@file";
                  return (
                    <button key={path} type="button" className="cm-attach-chip" title={`${ref} - ${path} (click to open in Canvas)`} onClick={() => openCanvasFile(path)}>
                      {isImagePath(path) ? <ImageIcon size={11} /> : <Paperclip size={11} />} <b>{ref}</b> {basename(path)}
                    </button>
                  );
                })}
              </div>
            ) : null}
            <div className="cm-time">{formatTime(msg.created_at)}</div>
          </div>
        </div>
      );
    }
    const turnMessages = active?.messages ?? [];
    const turnIndex = turnMessages.findIndex((m) => m.id === msg.id);
    let prevUser: ChatMessage | null = null;
    for (let i = turnIndex - 1; i >= 0; i -= 1) {
      if (turnMessages[i].role === "user") { prevUser = turnMessages[i]; break; }
    }
    const aiDurationMs = prevUser ? Math.max(0, new Date(msg.created_at).getTime() - new Date(prevUser.created_at).getTime()) : 0;
    const turnTokens = estimateTokens(`${prevUser?.content ?? ""} ${msg.content}`);
    const processCount = (msg.tools ?? []).length;
    return (
      <div key={msg.id} className="cm-row assistant">
        <div className="cm-avatar"><img src="/brand/app-icon-256.png" alt="AEDi" /></div>
        <div className="cm-main">
          <div className="cm-meta">
            <span className="cm-mode">{MODE_LABEL[msg.mode] ?? "Main AI"}</span>
            {(() => {
              const list = active?.messages ?? [];
              const idx = list.findIndex((m) => m.id === msg.id);
              const prev = idx > 0 ? list[idx - 1] : null;
              const delegated = msg.mode === "agent" && prev?.role === "user" && prev.mode === "answer";
              return delegated ? <span className="badge badge-violet" title="Main AI assessed this as a hands-on workload and handed it to the Agent (secondary AI)">Main AI → Agent · delegated</span> : null;
            })()}
            <span className="cm-meta-right">
              <span className="cm-time">{formatTime(msg.created_at)}</span>
              <span className="cm-metrics" title={`AI turn metrics: took ${formatDurationMs(aiDurationMs)} · ~${turnTokens} tokens (prompt + reply estimate) · ${processCount} tool process${processCount === 1 ? "" : "es"}`}>
                <span className="cm-metric cm-metric-time" title={`Time AI took: ${formatDurationMs(aiDurationMs)}`}><Clock size={11} /> {formatDurationMs(aiDurationMs)}</span>
                <span className="cm-metric cm-metric-tokens" title={`Estimated tokens (prompt + reply): ~${turnTokens}`}><Hash size={11} /> ~{turnTokens.toLocaleString()} tokens</span>
                <span className="cm-metric cm-metric-processes" title={`${processCount} tool process${processCount === 1 ? "" : "es"} executed for this reply`}><Wrench size={11} /> {processCount} process{processCount === 1 ? "" : "es"}</span>
              </span>
            </span>
          </div>
          <div className="cm-bubble">
            <Markdown content={msg.content} />
          </div>
          <ToolStrip tools={msg.tools ?? []} onOpenFile={openCanvasFile} />
          {(() => {
            const base = msg.citations ?? [];
            const seen = new Set(base.map((c) => c.path ?? ""));
            const webExtras: Citation[] = [];
            (msg.tools ?? []).forEach((t) => {
              const url = (t.summary || "").trim();
              if (t.kind === "web" && /^https?:\/\//i.test(url) && !seen.has(url)) {
                seen.add(url);
                const host = url.split("://")[1]?.split("/")[0] || "online source";
                webExtras.push({ label: `[W${webExtras.length + 1}]`, title: `Online: ${host}`, path: url, kind: "web", score: 1, memory_id: null });
              }
            });
            return renderCitations([...base, ...webExtras]);
          })()}
          <div className="feedback-row">
            <button
              type="button"
              className="feedback-btn handoff-btn"
              title={msg.mode === "answer" ? "Hand this thread to the Agent (secondary AI) with the full Main AI context" : "Hand this thread back to Main AI with the Agent's results and full context"}
              onClick={() => handoffTo(msg.mode === "answer" ? "agent" : "answer")}
            >
              <ArrowRightLeft size={12} /> {msg.mode === "answer" ? "Hand off to Agent" : "Hand off to Main AI"}
            </button>
            <button
              type="button"
              className="feedback-btn"
              title="Open Structured Artifact Reviewer (inline comments + Approve & Execute)"
              onClick={() => setArtifactMsg(msg)}
            >
              <FileText size={12} /> Review Artifact
            </button>
            <button
              type="button"
              className="feedback-btn"
              title="Save this reply as a file inside your workspace folder"
              onClick={() => void saveReplyToFolder(msg)}
            >
              <Download size={12} /> Save to folder
            </button>
            <span className="small muted">Help AEDi learn:</span>
            <button type="button" className={cls("feedback-btn", feedback[msg.id] === "up" && "active")} title="Helpful — tune retrieval toward these sources" onClick={() => void giveFeedback(msg.id, "up")} disabled={feedback[msg.id] === "busy"}>
              {feedback[msg.id] === "busy" ? <span className="spinner" style={{ width: 11, height: 11, borderWidth: 1.5 }} /> : <ThumbsUp size={12} />} Helpful
            </button>
            <button type="button" className={cls("feedback-btn", feedback[msg.id] === "down" && "active down")} title="Not helpful — demote these sources and learn from your note" onClick={() => void giveFeedback(msg.id, "down")} disabled={feedback[msg.id] === "busy"}>
              <ThumbsDown size={12} /> Not helpful
            </button>
          </div>
        </div>
      </div>
    );
  };

  const modeOptions: { id: ChatMode; label: string; desc: string; icon: ReactNode; disabled: boolean; hint: string }[] = [
    { id: "answer", label: "Answer", desc: "Main AI · grounded Q&A; auto-delegates hands-on work", icon: <IonSpark size={15} />, disabled: sending, hint: "Read-only answers, RAG context and automatic handoff to the Agent when Orchestration is ON." },
    { id: "plan", label: "Plan", desc: "Read-only structured plan and task artifact", icon: <ListChecks size={15} />, disabled: sending, hint: "Creates an Implementation Plan and Task List artifact you can review, comment on and approve." },
    { id: "prep", label: "Prep", desc: "RAG folders, SDKs, extensions, software and relations", icon: <PackagePlus size={15} />, disabled: sending || !agentAvailable, hint: !agentAvailable ? "Local engine offline." : "Prepares the workspace: RAG folders, required SDKs/extensions, software and relation mapping." },
    { id: "work", label: "Work", desc: "Full execution, downloads, builds, tests and verification", icon: <Hammer size={15} />, disabled: sending || !agentAvailable, hint: !agentAvailable ? "Local engine offline." : "Workmode: build, download, test and ship end to end, then verify every deliverable." },
    { id: "aedi", label: "AEDi", desc: "Agent runtime with workspace tools and your permission mode", icon: <IonAedi size={15} />, disabled: sending, hint: "AEDi inspects, debugs and enriches this folder with its tools under your permission mode." },
    { id: "agent", label: "Agent", desc: "Full workspace tools, MCP connectors and CLI", icon: <IonAgent size={15} />, disabled: sending || !agentAvailable, hint: !agentAvailable ? "Local engine offline." : "Agent: full workspace tools, MCP connectors and CLI." },
  ];
  const activeModeOption = modeOptions.find((option) => option.id === mode) ?? modeOptions[0];

  return (
    <div ref={chatRootRef} className={cls("chat-page-v2", canvasOpen && "canvas-open", dropActive && "drop-target-active")}>
      {dropActive ? (
        <div className="drop-overlay">
          <div className="drop-overlay-card">
            <span className="head-ico"><Upload size={14} /></span>
            <b>Drop files to attach to Chat</b>
            <span>Attached files are shared with AEDi / Agent for this turn.</span>
          </div>
        </div>
      ) : null}
      {!canvasOpen ? (
        <button
          type="button"
          className="canvas-edge-tab"
          onClick={toggleCanvas}
          aria-label="Slide out Canvas"
          title="Slide out Canvas - files, images, relations, preview and local CLI"
        >
          <PanelRight size={15} />
          <span>CANVAS</span>
        </button>
      ) : null}
      <section className="chat-main">
        <header className="chat-top">
          <button type="button" className={cls("chat-top-btn", convsOpen && "active")} onClick={() => { setConvsOpen((v) => !v); setTasksOpen(false); }} title="Conversations and projects">
            <MessagesSquare size={15} /> <span>Chats</span>
            {chats.length > 1 ? <small>{chats.length}</small> : null}
          </button>
          <button type="button" className={cls("chat-top-btn", tasksOpen && "active")} onClick={() => { setTasksOpen((v) => !v); setConvsOpen(false); }} title="Tasks, reminders and schedules">
            <CalendarClock size={15} /> <span>Tasks</span>
            {openTaskCount > 0 ? <small>{openTaskCount}</small> : null}
          </button>
          <div className="chat-title-wrap">
            <div className="chat-top-title" title={active?.title ?? ""}>{active?.title || "New conversation"}</div>
            {activeProject ? (
              <span className="chat-project-chip" title={activeProject.instructions || activeProject.description || "Project"}>
                <FolderKanban size={11} /> {activeProject.name}
              </span>
            ) : null}
            {dashboard.active_sandbox_name ? (
              <span className="chat-project-chip sandbox-chip" title={`Sandbox active: ${dashboard.active_sandbox_name}. Agent and CLI runs use the sandbox folder, scope and copied environment.`}>
                <IonSandbox size={11} /> SANDBOX · {dashboard.active_sandbox_name}
              </span>
            ) : null}
          </div>
          <div className="chat-top-actions">
            <button
              type="button"
              className={cls("chat-top-btn", orchestrationOn && "orch-on")}
              onClick={() => void toggleOrchestration()}
              disabled={orchBusy}
              title="Orchestration — Main AI decides when to hand hands-on work to the Agent (using the AEDi/secondary model). Both share this thread, workspace, memory and tools. Click to toggle."
            >
              <ArrowRightLeft size={15} /> <span>Orchestration {orchestrationOn ? "ON" : "OFF"}</span>
            </button>
            <button type="button" className={cls("chat-top-btn", mindmapOpen && "active")} onClick={() => setMindmapOpen((v) => !v)} title="Live interactive Mindmap of this conversation, plan, folders and relations">
              <GitFork size={15} /> <span>Mindmap</span>
            </button>
            <button type="button" className="chat-top-btn" onClick={onOpenBrowser} title="In-app Browser — Canva, Google Drive, Gmail, GitHub and more">
              <Globe size={15} /> <span>Browser</span>
            </button>
            <button type="button" className={cls("chat-top-btn", canvasOpen && "active")} onClick={toggleCanvas} title={canvasOpen ? "Hide Canvas" : "Show Canvas: files, images, relations and local CLI"}>
              <PanelRight size={15} /> <span>Canvas</span>
            </button>
          </div>
        </header>

        {convsOpen || tasksOpen ? (
          <div className="chat-popover-backdrop" onClick={() => { setConvsOpen(false); setTasksOpen(false); }} />
        ) : null}

        {convsOpen ? (
          <div className="chat-convs-popover card">
            <div className="chat-list-head">
              <span className="strong" style={{ fontSize: 13 }}>Conversations</span>
              <button type="button" className="btn btn-soft btn-sm" onClick={() => void newChat()} disabled={sending}>
                <Plus size={14} /> New chat
              </button>
            </div>
            <div className="chat-project-bar">
              <FolderKanban size={14} />
              <select value={projectFilter} onChange={(e) => void changeProjectFilter(e.target.value)} aria-label="Project filter">
                <option value="all">All projects</option>
                <option value="none">No project</option>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              {filterProject ? (
                <button type="button" className="icon-btn" style={{ width: 26, height: 26 }} title="Edit project" aria-label="Edit project" onClick={() => openProjectModal(filterProject)}>
                  <Pencil size={13} />
                </button>
              ) : null}
              <button type="button" className="btn btn-soft btn-sm" onClick={() => openProjectModal("new")} title="Create a project with its own instructions">
                <Plus size={13} /> Project
              </button>
            </div>
            {filterProject && (filterProject.description || filterProject.instructions) ? (
              <div className="chat-project-note" title={filterProject.instructions}>
                {truncate(filterProject.description || filterProject.instructions, 150)}
              </div>
            ) : null}
            <div className="chat-list">
              {loading ? (
                <div className="row muted small" style={{ padding: 10 }}><Spinner /> Loading…</div>
              ) : visibleChats.length === 0 ? (
                <div className="muted small" style={{ padding: 10 }}>
                  {projectFilter === "all" ? "No conversations yet." : "No conversations here yet — press New chat."}
                </div>
              ) : (
                visibleChats.map((chat) => (
                  <div key={chat.id} className="chat-item-wrap">
                    <div className={cls("chat-item", chat.id === activeId && "active")} onClick={() => void selectChat(chat.id)} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter") void selectChat(chat.id); }}>
                      <MessageSquare size={14} style={{ flex: "none", opacity: 0.7 }} />
                      <div className="grow" style={{ minWidth: 0 }}>
                        <div className="ci-title">{chat.title || "New conversation"}</div>
                        <div className="ci-meta">{chat.messages.length} message{chat.messages.length === 1 ? "" : "s"} · {relativeTime(chat.updated_at)}</div>
                      </div>
                      <button
                        type="button"
                        className="icon-btn ci-del"
                        style={{ width: 24, height: 24 }}
                        title="Delete conversation"
                        onClick={(e) => { e.stopPropagation(); void removeChat(chat.id); }}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                    <div className="chat-item-project-row" onClick={(e) => e.stopPropagation()}>
                      <FolderKanban size={11} />
                      <select
                        value={chat.project_id ?? ""}
                        onChange={(e) => void assignChatProject(chat.id, e.target.value || null)}
                        aria-label={`Project for ${chat.title}`}
                        disabled={projects.length === 0}
                      >
                        <option value="">No project</option>
                        {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                      </select>
                    </div>
                  </div>
                ))
              )}
            </div>
            <div className="small muted chat-list-foot">Projects add instructions to every chat and task inside them. Conversations stay encrypted in your vault and every turn is logged to .ionity.ai.</div>
          </div>
        ) : null}

        {tasksOpen ? (
          <div className="chat-tasks-popover card">
            <div className="chat-list-head">
              <span className="strong" style={{ fontSize: 13, display: "inline-flex", alignItems: "center", gap: 6 }}><CalendarClock size={14} /> Tasks &amp; schedule</span>
              <span className="badge">{openTaskCount} open</span>
            </div>
            <div className="task-form">
              <input className="input" value={taskTitle} onChange={(e) => setTaskTitle(e.target.value)} placeholder="Task or reminder title…" aria-label="Task title" />
              <div className="task-form-row">
                <label className="task-field grow"><span>When</span><input className="input" type="datetime-local" value={taskDue} onChange={(e) => setTaskDue(e.target.value)} aria-label="Due date and time" /></label>
                <label className="task-field"><span>Repeat</span>
                  <select className="input" value={taskRecurrence} onChange={(e) => setTaskRecurrence(e.target.value)} disabled={!taskDue} aria-label="Repeat">
                    <option value="once">Once</option>
                    <option value="daily">Daily</option>
                    <option value="weekly">Weekly</option>
                  </select>
                </label>
              </div>
              <label className="task-field"><span>Project</span>
                <select className="input" value={taskProjectId} onChange={(e) => setTaskProjectId(e.target.value)} aria-label="Task project">
                  <option value="">{projectIdFor(projectFilter) ? `Current project (${filterProject?.name ?? "project"})` : "No project"}</option>
                  {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </label>
              <textarea className="input task-prompt" rows={2} value={taskPrompt} onChange={(e) => setTaskPrompt(e.target.value)} placeholder="Optional: tell AEDi what to do at that time. Leave empty for a reminder." aria-label="Task prompt" />
              <div className="task-form-foot">
                <span className="small muted">Due tasks run automatically while Fusion is unlocked.</span>
                <button type="button" className="btn btn-primary btn-sm" onClick={() => void addTask()} disabled={taskSaving || !taskTitle.trim()}>
                  {taskSaving ? <span className="spinner" /> : <Plus size={13} />} Add task
                </button>
              </div>
            </div>
            <div className="chat-list task-list">
              {tasks.length === 0 ? (
                <div className="muted small" style={{ padding: 12 }}>No tasks yet. Add a reminder or a scheduled AEDi prompt above.</div>
              ) : tasks.map((task) => {
                const due = formatTaskDue(task.due_at);
                const projectName = projects.find((p) => p.id === task.project_id)?.name;
                const done = task.status === "done";
                const running = taskRunningId === task.id;
                return (
                  <div key={task.id} className={cls("task-item", done && "done")}>
                    <button type="button" className={cls("task-check", done && "checked")} onClick={() => void toggleTaskDone(task)} title={done ? "Reopen task" : "Mark done"} aria-label={done ? "Reopen task" : "Mark task done"}>
                      {done ? <Check size={13} /> : null}
                    </button>
                    <div className="task-main">
                      <div className="task-title-row">
                        <b>{task.title}</b>
                        {task.due_at ? <span className={cls("task-due", due.overdue && !done && "overdue")}>{due.text}</span> : null}
                      </div>
                      <div className="task-meta">
                        {task.recurrence !== "none" ? <span><Repeat size={11} /> {recurrenceLabel(task.recurrence)}</span> : null}
                        {projectName ? <span><FolderKanban size={11} /> {projectName}</span> : null}
                        {task.prompt ? <span><Sparkles size={11} /> AEDi prompt</span> : <span><Clock size={11} /> Reminder</span>}
                      </div>
                      {task.prompt ? <div className="task-prompt-preview">{truncate(task.prompt, 140)}</div> : null}
                      {task.detail ? <div className="task-detail">{truncate(task.detail, 140)}</div> : null}
                      {task.last_result ? (
                        <div className={cls("task-result", /^Failed/.test(task.last_result) && "error")}>
                          {done ? <CheckCircle2 size={11} /> : <Clock size={11} />}
                          <span>{truncate(task.last_result, 120)}</span>
                          {task.last_chat_id ? <button type="button" onClick={() => void openTaskChat(task.last_chat_id!)}>Open chat</button> : null}
                        </div>
                      ) : null}
                    </div>
                    <div className="task-actions">
                      <button type="button" className="icon-btn" style={{ width: 26, height: 26 }} title="Run now" aria-label="Run task now" onClick={() => void runTaskNow(task)} disabled={running || done}>
                        {running ? <span className="spinner" style={{ width: 12, height: 12 }} /> : <Play size={13} />}
                      </button>
                      <button type="button" className="icon-btn" style={{ width: 26, height: 26 }} title="Delete task" aria-label="Delete task" onClick={() => void removeTask(task)}>
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="small muted chat-list-foot">Scheduled tasks run on the OpenCode engine when Fusion is unlocked. Results are saved as a new chat in the task&apos;s project and logged to .ionity.ai.</div>
          </div>
        ) : null}

        <div className="chat-scroll">
          <div className="chat-thread">
            {!active || active.messages.length === 0 ? (
              <div className={cls("chat-empty", emptyHidden && "is-hidden")} aria-hidden={emptyHidden}>
                <div className="chat-brand-lockup" aria-label="Ionity Fusion">
                  <img className="cb-wordmark cb-light" src="/brand/ionity-wordmark.png" alt="Ionity" draggable={false} />
                  <img className="cb-fusion cb-light" src="/brand/ionity-fusion-word.png" alt="Fusion" draggable={false} />
                  <img className="cb-wordmark cb-dark" src="/brand/ionity-wordmark-white.png" alt="Ionity" draggable={false} />
                  <img className="cb-fusion cb-dark" src="/brand/ionity-fusion-word-white.png" alt="Fusion" draggable={false} />
                </div>
                <p className="chat-empty-tagline">More than RAG — AEDi reads files, understands folders, runs tools, connects MCP systems and works with agents.</p>
                <div className="suggestion-grid">
                  {suggestions.map((s) => (
                    <button
                      key={s.label}
                      type="button"
                      className={cls("suggestion", s.featured && "suggestion-featured")}
                      title={s.featured ? "Personalised from your local setup, caches, relations and connected tools — used only with your consent under POPIA and GDPR/PDPR." : s.prompt}
                      onClick={() => void send(s.prompt)}
                      disabled={sending}
                    >
                      <span className="suggestion-glare" aria-hidden="true" />
                      <Sparkles size={14} /> <span>{s.label}</span>
                    </button>
                  ))}
                </div>
                {!workspace ? (
                  <button type="button" className="btn btn-secondary btn-sm mt-16" onClick={onOpenFolder}><FolderOpen size={14} /> Open a folder</button>
                ) : null}
              </div>
            ) : (
              active.messages.map(renderMessage)
            )}

            {sending ? (
              <div className="cm-row assistant">
                <div className="cm-avatar"><img src="/brand/app-icon-256.png" alt="AEDi" /></div>
                <div className="cm-main">
                  <div className="cm-bubble">
                    <div className="typing">
                      <span className="typing-dots"><i /><i /><i /></span>
                      {streamStatus || (pendingMode === "agent" ? "Agent is working in your workspace…" : pendingMode === "aedi" ? "AEDi is working in your workspace…" : useRag ? "Reading your workspace and thinking…" : "Thinking…")}
                      <span className="typing-metrics" title="Live AI turn timer, estimated tokens and tool processes">
                        <span className="typing-elapsed"><Clock size={11} /> {formatDurationMs(elapsed * 1000)}</span>
                        <span className="typing-elapsed"><Hash size={11} /> ~{estimateTokens(`${lastTurnRef.current?.text ?? ""} ${streamText || message}`).toLocaleString()} tokens</span>
                        <span className="typing-elapsed"><Wrench size={11} /> {streamTools.length} process{streamTools.length === 1 ? "" : "es"}</span>
                      </span>
                    </div>
                    {streamTools.length > 0 ? (
                      <div className="tool-chips mt-8">
                        {streamTools.map((t) => (
                          <span key={t.id} className="tool-chip" title={t.summary}>
                            <Wrench size={11} /> {t.tool}: {truncate(t.summary, 42)}
                          </span>
                        ))}
                      </div>
                    ) : null}
                    {streamText ? (
                      <div className="mt-8"><Markdown content={streamText} /></div>
                    ) : null}
                  </div>
                </div>
              </div>
            ) : null}
            {awaitingBackground ? (
              <div className="cm-row assistant">
                <div className="cm-avatar"><img src="/brand/app-icon-256.png" alt="AEDi" /></div>
                <div className="cm-main">
                  <div className="cm-bubble">
                    <div className="typing">
                      <span className="typing-dots"><i /><i /><i /></span>
                      Still working in the background &mdash; this chat updates automatically when the reply arrives.
                    </div>
                  </div>
                </div>
              </div>
            ) : null}
            {staleUnanswered ? (
              <div className="cm-row assistant">
                <div className="cm-avatar"><img src="/brand/app-icon-256.png" alt="AEDi" /></div>
                <div className="cm-main">
                  <div className="cm-bubble chat-stale-note">
                    <div className="row wrap gap-8" style={{ alignItems: "center" }}>
                      <span>No reply was recorded for this message. It may have been interrupted when the app restarted.</span>
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => void send(lastActiveMessage?.content || "")} disabled={sending}>
                        Send again
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ) : null}
            <div ref={endRef} />
          </div>
        </div>

        {deniedPath ? (
          <div className="chat-error-wrap">
            <div className="banner warn chat-permission">
              <ShieldAlert size={16} />
              <div className="grow">
                <b>Agent needs permission to read a folder outside the workspace.</b>
                <div className="small mono" style={{ marginTop: 4, overflowWrap: "anywhere" }}>{deniedPath}</div>
                <div className="small muted" style={{ marginTop: 3 }}>Granting read access adds a path grant to your encrypted vault and retries this turn with permission.</div>
                <div className="row wrap gap-8 mt-8">
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => void allowDeniedPath()}><Check size={13} /> Allow read &amp; retry</button>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDeniedPath(null)}>Deny</button>
                </div>
              </div>
            </div>
          </div>
        ) : null}

        {error ? (
          <div className="chat-error-wrap">
            <div className="banner error">
              <CircleAlert size={15} />
              <div className="grow">
                <b>That request did not complete.</b> {error}
                {/api key|no api key|provider|401|unauthorized|model|credential|connections|not configured|engine/i.test(error) ? (
                  <div className="mt-8"><button type="button" className="btn btn-secondary btn-sm" onClick={onOpenSettings}><KeyRound size={13} /> Open Connections → AI Providers</button></div>
                ) : null}
              </div>
              <button type="button" className="icon-btn" style={{ width: 24, height: 24 }} onClick={() => setError("")} aria-label="Dismiss error"><X size={14} /></button>
            </div>
          </div>
        ) : null}

        <div className="chat-composer-wrap" onPointerMove={onComposerMove} onPointerLeave={onComposerLeave}>
          <div className="chat-composer-inner">
            <div className="composer-box" data-guide="chat-composer" style={{ position: "relative" }}>
              {mentionQuery !== null && mentionOptions.length > 0 ? (
                <div className="mention-popover" role="listbox" aria-label="Context mentions">
                  {mentionOptions.map((opt, idx) => (
                    <button
                      key={opt.id}
                      type="button"
                      className={cls("mention-item", idx === mentionIdx && "active")}
                      onMouseDown={(e) => { e.preventDefault(); void applyMention(opt); }}
                    >
                      <span className="mention-ico">
                        {opt.kind === "special" ? (opt.value === "@git" ? <GitBranch size={12} /> : opt.value === "@terminal" ? <SquareTerminal size={12} /> : <FolderOpen size={12} />) : opt.kind === "symbol" ? <Hash size={12} /> : <FileText size={12} />}
                      </span>
                      <b>{opt.label}</b>
                      <span className="mention-detail ellipsis">{opt.detail}</span>
                    </button>
                  ))}
                </div>
              ) : null}
              {attachments.length > 0 ? (
                <div className="composer-attachments">
                  {attachments.map((path, idx) => (
                    <span key={path} className="composer-attach-chip" title={`${attachmentRefTokens[idx] || "@file"} - ${path}`}>
                      <button type="button" className="attach-ref-btn" onClick={() => { insertTextAtCursor(`${attachmentRefTokens[idx] || "@file"} `); inputRef.current?.focus(); }} title={`Insert ${attachmentRefTokens[idx] || "@file"} into the message`}>
                        {isImagePath(path) ? <ImageIcon size={11} /> : <Paperclip size={11} />}
                        <b>{attachmentRefTokens[idx] || "@file"}</b>
                        <span>{basename(path)}</span>
                      </button>
                      <button type="button" className="attach-remove-btn" onClick={() => setAttachments((prev) => prev.filter((p) => p !== path))} aria-label={`Remove ${basename(path)}`} title="Remove attachment"><X size={11} /></button>
                    </span>
                  ))}
                </div>
              ) : null}
              <textarea
                ref={inputRef}
                value={message}
                onChange={(e) => {
                  const val = e.target.value;
                  setMessage(val);
                  const m = val.match(/(?:^|\s)@([^\s@]*)$/);
                  setMentionQuery(m ? m[1] : null);
                  setMentionIdx(0);
                  resizeInput();
                }}
                onKeyDown={(e) => {
                  if (mentionQuery !== null && mentionOptions.length > 0) {
                    if (e.key === "ArrowDown") { e.preventDefault(); setMentionIdx((i) => (i + 1) % mentionOptions.length); return; }
                    if (e.key === "ArrowUp") { e.preventDefault(); setMentionIdx((i) => (i - 1 + mentionOptions.length) % mentionOptions.length); return; }
                    if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); void applyMention(mentionOptions[mentionIdx] ?? mentionOptions[0]); return; }
                    if (e.key === "Escape") { e.preventDefault(); setMentionQuery(null); return; }
                  }
                  onKeyDown(e);
                }}
                onPaste={(e) => void onPaste(e)}
                placeholder={
                  horseMode
                    ? `Ionity Horse ON — all approvals skipped, pushes until verified complete in ${workspace ? workspaceLabel(workspace.name) : "workspace"}…`
                    : mode === "plan"
                      ? "Plan mode — architect phases, files, SDKs and checklist without editing yet…"
                      : mode === "prep"
                        ? "Prep mode — scaffold RAG folders, install SDKs/extensions/software and map relations…"
                        : mode === "work"
                          ? `Workmode — build, download, test and ship end-to-end in ${workspace ? workspaceLabel(workspace.name) : "workspace"}…`
                          : mode === "agent"
                            ? `Ask Agent to work in ${workspace ? workspaceLabel(workspace.name) : "Fusion's download/chat folder"}…`
                            : mode === "aedi"
                              ? "Ask AEDi to inspect, debug or enrich this folder…"
                              : "Ask about this folder, your documents or your code…"
                }
                rows={1}
                disabled={sending || loading}
                aria-label="Message AEDi"
              />
              <div className="composer-tools">
                <label className="composer-folder-picker" title={workspace ? `Project folder location: ${workspace.path}` : "Choose the project folder location"}>
                  <FolderOpen size={13} />
                  <select
                    className="composer-folder-select"
                    aria-label="Project folder location"
                    value={workspace?.path || "__browse__"}
                    onChange={(e) => {
                      const next = e.target.value;
                      if (next === "__browse__") { onOpenFolder(); return; }
                      if (next && next !== workspace?.path) onOpenWorkspace(next);
                    }}
                    disabled={sending || loading}
                  >
                    {workspace ? <option value={workspace.path}>{workspaceLabel(workspace.name)}</option> : <option value="__browse__">Choose folder location…</option>}
                    {(bootstrap.settings.recent_workspaces ?? []).filter((r) => r.path !== workspace?.path).slice(0, 8).map((r) => (
                      <option key={r.path} value={r.path}>{workspaceLabel(r.name)}</option>
                    ))}
                    {workspace ? <option value="__browse__">Browse for folder…</option> : null}
                  </select>
                  <ChevronDown size={11} className="composer-folder-chev" />
                </label>
                <div
                  className={cls("mode-switch", modeOpen && "open")}
                  ref={modeSwitchRef}
                  onMouseEnter={openModeMenu}
                  onMouseLeave={scheduleModeClose}
                >
                  <button
                    type="button"
                    className="mode-trigger"
                    onClick={() => setModeOpen((open) => !open)}
                    disabled={sending}
                    aria-haspopup="menu"
                    aria-expanded={modeOpen}
                    title={`${activeModeOption.hint} Click or hover to switch mode.`}
                  >
                    <span className="mode-trigger-ico">{activeModeOption.icon}</span>
                    <span className="mode-trigger-copy">
                      <small>Mode</small>
                      <b>{activeModeOption.label}</b>
                    </span>
                    <ChevronDown size={13} />
                  </button>
                  {modeOpen ? (
                    <div className="mode-menu" role="menu" aria-label="Chat mode">
                      <div className="mode-menu-head"><span>Choose a mode</span><span>Hover or click</span></div>
                      {modeOptions.map((option, idx) => (
                        <button
                          key={option.id}
                          type="button"
                          role="menuitemradio"
                          aria-checked={mode === option.id}
                          className={cls("mode-option", mode === option.id && "active")}
                          disabled={option.disabled}
                          onClick={() => chooseMode(option.id)}
                          title={option.hint}
                        >
                          <span className={`mode-option-ico tone-${idx + 1}`}>{option.icon}</span>
                          <span className="mode-option-copy">
                            <b>{option.id === "answer" ? "Answer \u00b7 Main AI" : option.label}</b>
                            <small>{option.desc}</small>
                          </span>
                          {mode === option.id ? <Check size={14} className="mode-option-check" /> : null}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
                <label className="composer-effort-picker" title="Effort Force: Auto calculates reasoning depth automatically, or lock Low / Med / High / Max">
                  <Gauge size={12} />
                  <select
                    className="composer-effort-select"
                    aria-label="Effort force"
                    value={effort}
                    onChange={(e) => {
                      const next = e.target.value as EffortLevel;
                      setEffort(next);
                      localStorage.setItem("fusion.effort", next);
                    }}
                    disabled={sending}
                  >
                    <option value="auto">Effort: Auto</option>
                    <option value="low">Effort: Low</option>
                    <option value="medium">Effort: Med</option>
                    <option value="high">Effort: High</option>
                    <option value="max">Effort: Max</option>
                  </select>
                </label>
                <button
                  type="button"
                  className={cls("horse-btn", horseMode && "active")}
                  onClick={() => {
                    const next = !horseMode;
                    setHorseMode(next);
                    localStorage.setItem("fusion.horse", next ? "1" : "0");
                    toast(next ? "success" : "info", next
                      ? "Ionity Horse ON — all approvals skipped, pushes AI across multi-pass loops until verified complete."
                      : "Ionity Horse OFF — standard approval & turn limits restored.");
                  }}
                  disabled={sending}
                  title="Ionity Horse — skips all approvals and pushes the AI across up to 6 autonomous passes until every deliverable is verified complete"
                >
                  <Flame size={13} /> Ionity Horse
                </button>
                <button type="button" className={cls("tool-toggle", useRag && "active")} onClick={() => setUseRag((v) => !v)} disabled={sending} title="Toggle retrieval-augmented context from indexed files, memory vault, folder note and Ionity Index">
                  <Database size={13} /> {useRag ? "Fusion context on" : "Fusion context off"}
                </button>
                <button type="button" className="tool-toggle" onClick={() => void attachFiles()} disabled={sending || loading} title="Attach local files for this turn (passed to the OpenCode engine with --file; workspace, granted folders and downloads only)">
                  <Paperclip size={13} /> Attach{attachments.length ? ` (${attachments.length})` : ""}
                </button>
                {bootstrap.settings.aedi_sight_enabled ? <span className="badge badge-blue" title="AEDi Sight local OCR is on: attached images are read on this PC to guide the AI">AEDi Sight OCR on</span> : null}
                {mode !== "answer" && bootstrap.settings.auto_approve_agent ? <span className="badge badge-amber">Tools auto-approved</span> : null}
                <span className="grow" />
                {sending ? (
                  <button type="button" className="btn btn-sm" style={{ background: "var(--red)", color: "#fff", borderColor: "transparent" }} onClick={() => void stopActiveTurn()} title="Stop current turn immediately">
                    <Square size={12} /> Stop
                  </button>
                ) : (
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => void send()} disabled={sending || !message.trim() || loading}>
                    <Send size={14} /> Send
                  </button>
                )}
              </div>
            </div>
            <div className="composer-hint">
              <span>AI can make mistakes &mdash; verify important details.</span>
            </div>
          </div>
        </div>
      </section>

      {canvasOpen ? (
        <ChatCanvas
          workspacePath={workspace?.path ?? null}
          workspaceName={workspace?.name ?? null}
          session={active}
          fileTarget={canvasFile}
          onClose={() => { setCanvasOpen(false); localStorage.setItem("fusion.canvas", "0"); }}
          onOpenFolder={onOpenFolder}
          onReview={() => void runQuickReview()}
          onOpenBrowser={onOpenBrowser}
        />
      ) : null}

      {projectModal ? (
        <Modal
          title={projectModal === "new" ? "New project" : `Edit ${projectModal.name}`}
          subtitle="Projects group conversations and scheduled tasks, and add custom instructions to every reply inside them."
          icon={<FolderKanban size={18} />}
          size="lg"
          onClose={() => setProjectModal(null)}
          footer={
            <>
              {projectModal !== "new" ? (
                <button type="button" className="btn btn-ghost" onClick={() => void removeProject(projectModal)}>
                  <Trash2 size={14} /> Delete project
                </button>
              ) : null}
              <span className="grow" />
              <button type="button" className="btn btn-ghost" onClick={() => setProjectModal(null)}>Cancel</button>
              <button type="submit" form="project-form" className="btn btn-primary" disabled={projSaving || !projName.trim()}>
                {projSaving ? <span className="spinner" /> : <Check size={14} />} Save project
              </button>
            </>
          }
        >
          <form id="project-form" className="col gap-12" onSubmit={(e) => { e.preventDefault(); void saveProjectForm(); }}>
            <div className="field">
              <label className="field-label" htmlFor="project-name">Project name</label>
              <input id="project-name" className="input" value={projName} onChange={(e) => setProjName(e.target.value)} placeholder="e.g. Naledi Logistics portal" autoFocus />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="project-desc">Short description</label>
              <input id="project-desc" className="input" value={projDesc} onChange={(e) => setProjDesc(e.target.value)} placeholder="What is this project about?" />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="project-instructions">Project instructions</label>
              <textarea
                id="project-instructions"
                className="input"
                rows={6}
                value={projInstr}
                onChange={(e) => setProjInstr(e.target.value)}
                placeholder="How should AEDi answer inside this project? For example: use ZAR amounts, be concise, always cite source files, ask before suggesting billing changes."
              />
            </div>
            <p className="small muted" style={{ margin: 0 }}>Instructions are prepended to every conversation and scheduled task in this project. Chats remain encrypted in your vault.</p>
          </form>
        </Modal>
      ) : null}

      {artifactMsg ? (
        <ArtifactPanel
          message={artifactMsg}
          onClose={() => setArtifactMsg(null)}
          onApprovePlan={(text) => { setMode("work"); void send(text); }}
          onSendComments={(feedbackPrompt) => void send(feedbackPrompt)}
        />
      ) : null}

      {mindmapOpen ? (
        <MindmapPanel
          session={active}
          dashboard={dashboard}
          onClose={() => setMindmapOpen(false)}
          onSelectTopic={(topic) => {
            setMindmapOpen(false);
            setMessage(topic);
            window.setTimeout(() => { inputRef.current?.focus(); resizeInput(); }, 40);
          }}
        />
      ) : null}
    </div>
  );
}
