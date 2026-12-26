import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { openPath, revealItemInDir } from "@tauri-apps/plugin-opener";
import {
  ArrowLeft,
  CircleAlert,
  Copy,
  ExternalLink,
  File as FileIcon,
  FileCode2,
  FileImage,
  FileText,
  FolderOpen,
  Globe,
  Image as ImageIcon,
  ListChecks,
  Network,
  PanelRightClose,
  Play,
  RefreshCw,
  Search,
  Terminal,
  X,
} from "lucide-react";
import { api } from "../lib/api";
import type { CanvasFileEntry, CanvasNode, CanvasOverview, ChatSession, CliResult, LocalFileView, PreviewInfo, WslStatus } from "../lib/types";
import { basename, cls, formatBytes, truncate, workspaceLabel } from "../lib/format";
import { Spinner, useToast } from "./ui";
import { FileTree, isCleanTreePath, type FileTreeInput } from "./FileTree";
import { TerminalPanel } from "./TerminalPanel";
import { IonBrowser, IonFile, IonFileCode, IonFileImage, IonFileText, IonNote, IonOpenFile, IonReview, IonTerminal } from "./icons";

export interface CanvasFileTarget {
  path: string;
  label?: string;
  nonce: number;
}

type CanvasTab = "files" | "images" | "relations" | "preview" | "cli";

const TABS: { id: CanvasTab; label: string; icon: typeof FileText }[] = [
  { id: "files", label: "Files", icon: FileText },
  { id: "images", label: "Images", icon: ImageIcon },
  { id: "relations", label: "Relations", icon: Network },
  { id: "preview", label: "Preview", icon: Globe },
  { id: "cli", label: "CLI", icon: Terminal },
];

const FILE_KIND_LABEL: Record<string, string> = {
  image: "Image",
  pdf: "PDF",
  note: "Folder memory",
  markdown: "Markdown",
  text: "Text",
  code: "Code",
  binary: "Binary",
};

function fileIcon(kind: string) {
  switch (kind) {
    case "image": return <IonFileImage size={14} />;
    case "pdf": case "binary": return <IonFile size={14} />;
    case "note": return <IonNote size={14} />;
    case "markdown": case "text": return <IonFileText size={14} />;
    case "code": return <IonFileCode size={14} />;
    default: return <IonFile size={14} />;
  }
}
function joinPath(root: string, relative: string): string {
  const sep = root.includes("\\") ? "\\" : "/";
  return `${root.replace(/[\\/]+$/, "")}${sep}${relative.replace(/^[\\/]+/, "").replace(/\//g, sep)}`;
}

interface PositionedNode extends CanvasNode {
  x: number;
  y: number;
  depth: number;
  chatLinked?: boolean;
}

/** Layered radial layout: workspace in the centre, folders/memories/notes on middle rings, files outside. */
function layoutGraph(baseNodes: CanvasNode[], baseEdges: { from: string; to: string; label: string }[], session: ChatSession | null) {
  const nodes: CanvasNode[] = baseNodes.map((n) => ({ ...n }));
  const edges = baseEdges.map((e) => ({ ...e }));
  const ids = new Set(nodes.map((n) => n.id));
  const edgeKeys = new Set(edges.map((e) => `${e.from}|${e.to}|${e.label}`));

  // Add files touched in this chat to the relations map.
  const chatFiles = new Map<string, { label: string; path: string }>();
  if (session) {
    for (const msg of session.messages) {
      for (const tool of msg.tools ?? []) {
        if (tool.path && tool.abs_path) {
          const key = tool.path;
          if (!chatFiles.has(key)) chatFiles.set(key, { label: basename(tool.path), path: tool.abs_path });
        }
      }
    }
  }
  let chatCount = 0;
  for (const [rel, info] of chatFiles) {
    if (chatCount >= 10) break;
    const existing = nodes.find((n) => n.kind === "file" && n.path && (n.path.endsWith(rel.replace(/\//g, "\\")) || n.path.endsWith(rel)));
    const targetId = existing ? existing.id : `chat:${rel}`;
    if (!existing) {
      nodes.push({ id: targetId, label: info.label, kind: "file", path: info.path, detail: `Opened in this chat · ${rel}` });
      ids.add(targetId);
    }
    if (ids.has("ws")) {
      const key = `ws|${targetId}|used in chat`;
      if (!edgeKeys.has(key)) {
        edges.push({ from: "ws", to: targetId, label: "used in chat" });
        edgeKeys.add(key);
      }
    }
    chatCount += 1;
  }

  // Keep the graph legible: all non-file nodes plus up to 18 file nodes (prefer chat-linked files).
  const fileNodes = nodes.filter((n) => n.kind === "file");
  const linkedIds = new Set(edges.filter((e) => e.label === "used in chat" || e.label === "about").map((e) => e.to));
  const keepFileIds = new Set(
    [...fileNodes]
      .sort((a, b) => Number(linkedIds.has(b.id)) - Number(linkedIds.has(a.id)) || a.label.localeCompare(b.label))
      .slice(0, 18)
      .map((n) => n.id),
  );
  const visible = nodes.filter((n) => n.kind !== "file" || keepFileIds.has(n.id));
  const visibleIds = new Set(visible.map((n) => n.id));
  const visibleEdges = edges.filter((e) => visibleIds.has(e.from) && visibleIds.has(e.to));

  // Undirected adjacency for BFS depth from the workspace node.
  const adj = new Map<string, Set<string>>();
  for (const n of visible) adj.set(n.id, new Set());
  for (const e of visibleEdges) {
    adj.get(e.from)?.add(e.to);
    adj.get(e.to)?.add(e.from);
  }
  const root = visible.find((n) => n.kind === "workspace") ?? visible[0];
  const depth = new Map<string, number>();
  if (root) {
    depth.set(root.id, 0);
    const queue = [root.id];
    while (queue.length) {
      const id = queue.shift()!;
      const d = depth.get(id) ?? 0;
      for (const next of adj.get(id) ?? []) {
        if (!depth.has(next)) {
          depth.set(next, Math.min(d + 1, 3));
          queue.push(next);
        }
      }
    }
  }
  for (const n of visible) {
    if (!depth.has(n.id)) depth.set(n.id, n.kind === "file" ? 3 : 1);
  }

  const layers: CanvasNode[][] = [[], [], [], []];
  for (const n of visible) layers[depth.get(n.id) ?? 1].push(n);
  // Put notes/memories and folders first on their rings so files sit at the outer edge.
  const order = (n: CanvasNode) => (n.kind === "folder" ? 0 : n.kind === "memory" ? 1 : n.kind === "note" ? 2 : n.kind === "index" ? 3 : 4);
  for (const layer of layers) layer.sort((a, b) => order(a) - order(b));

  const cx = 210;
  const cy = 188;
  const radii = [0, 68, 122, 162];
  const positioned: PositionedNode[] = [];
  layers.forEach((layer, d) => {
    const r = radii[d];
    layer.forEach((n, i) => {
      const angle = d === 0 ? 0 : (Math.PI * 2 * i) / Math.max(layer.length, 1) - Math.PI / 2 + (d === 2 ? 0.18 : 0);
      positioned.push({
        ...n,
        x: cx + Math.cos(angle) * r,
        y: cy + Math.sin(angle) * r,
        depth: d,
        chatLinked: linkedIds.has(n.id),
      });
    });
  });
  const byId = new Map(positioned.map((n) => [n.id, n]));

  // Labels: avoid clutter on outer rings by shortening file labels.
  const labelFor = (n: PositionedNode) => {
    if (n.depth === 0) return truncate(n.label, 26);
    if (n.depth === 1) return truncate(n.label, 18);
    return truncate(n.label, n.kind === "file" ? 12 : 16);
  };

  return { positioned, byId, edgeList: visibleEdges, labelFor, chatCount };
}

/** Canvas "Files" shows only real project files: raw .ionity.ai notes and bulky generated AEDi
 *  artifacts stay out of the tree (notes have their own link/citations; the AEDi folder has its own quick link). */
function isMainCanvasFile(file: { name: string; relative_path: string }): boolean {
  return isCleanTreePath(file.relative_path, file.name);
}

export function ChatCanvas({
  workspacePath,
  workspaceName,
  session,
  fileTarget,
  onClose,
  onOpenFolder,
  onReview,
  onOpenBrowser,
}: {
  workspacePath: string | null;
  workspaceName: string | null;
  session: ChatSession | null;
  fileTarget: CanvasFileTarget | null;
  onClose: () => void;
  onOpenFolder?: () => void;
  onReview?: () => void;
  onOpenBrowser?: () => void;
}) {
  const toast = useToast();
  const [tab, setTab] = useState<CanvasTab>("files");
  const [overview, setOverview] = useState<CanvasOverview | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(false);
  const [overviewError, setOverviewError] = useState("");
  const [search, setSearch] = useState("");
  const [preview, setPreview] = useState<LocalFileView | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState("");
  const [previewNoteView, setPreviewNoteView] = useState<"rendered" | "source">("rendered");
  const [imgData, setImgData] = useState<Record<string, string>>({});
  const [imgLoading, setImgLoading] = useState(false);
  const [cliCmd, setCliCmd] = useState("");
  const [cliBusy, setCliBusy] = useState(false);
  const [cliEntries, setCliEntries] = useState<{ id: number; command: string; result?: CliResult; error?: string; running: boolean }[]>([]);
  const [showActions, setShowActions] = useState<boolean>(() => !(session?.messages?.length));
  const [reviewBusy, setReviewBusy] = useState(false);
  // Backend live preview app (native static server + optional WSL/Linux server)
  const [previewRel, setPreviewRel] = useState("");
  const [liveInfo, setLiveInfo] = useState<PreviewInfo | null>(null);
  const [liveBusy, setLiveBusy] = useState(false);
  const [liveErr, setLiveErr] = useState("");
  const [wsl, setWsl] = useState<WslStatus | null>(null);
  // Per-file live HTML preview inside Canvas
  const [fileLiveUrl, setFileLiveUrl] = useState<string | null>(null);
  const [fileLiveBusy, setFileLiveBusy] = useState(false);
  const [fileLiveErr, setFileLiveErr] = useState("");
  const [fileViewMode, setFileViewMode] = useState<"code" | "live">("code");

  const isHtmlPreview = !!preview && ( /\.(html?|svg)$/i.test(preview.name) || /<!doctype html|<html[\s>]/i.test(preview.content) );

  const startLivePreview = useCallback(async (useWsl: boolean, relOverride?: string) => {
    setLiveBusy(true);
    setLiveErr("");
    try {
      const rel = relOverride !== undefined ? relOverride : previewRel;
      const info = useWsl ? await api.previewWslStart(rel || null) : await api.previewStart(rel || null);
      setLiveInfo(info);
      toast("success", useWsl ? `WSL/Linux preview live at ${info.url}` : `Backend preview live at ${info.url}`);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setLiveErr(message);
      toast("error", message);
    } finally {
      setLiveBusy(false);
    }
  }, [previewRel, toast]);

  const stopLivePreview = useCallback(async () => {
    await api.previewStop().catch(() => {});
    await api.previewWslStop().catch(() => {});
    setLiveInfo(null);
    toast("info", "Preview servers stopped.");
  }, [toast]);

  useEffect(() => {
    if (tab !== "preview") return;
    if (wsl === null) {
      api.wslStatus().then(setWsl).catch(() => setWsl({ available: false, distros: [] }));
    }
  }, [tab, wsl]);

  const inPreview = previewLoading || !!preview || !!previewError;
  const selectedRelativePath = preview?.relative_path ?? null;
  const isWindows = !!workspacePath && /^[A-Za-z]:/.test(workspacePath);

  const loadOverview = useCallback(async (showSpinner: boolean) => {
    if (showSpinner) setLoadingOverview(true);
    setOverviewError("");
    try {
      setOverview(await api.getCanvasOverview(workspacePath ?? null));
    } catch (err) {
      setOverviewError(err instanceof Error ? err.message : String(err));
    } finally {
      if (showSpinner) setLoadingOverview(false);
    }
  }, [workspacePath]);

  useEffect(() => {
    setPreview(null);
    setPreviewError("");
    setImgData({});
    setCliEntries([]);
    setSearch("");
    void loadOverview(true);
  }, [workspacePath, loadOverview]);

  // Refresh file/image lists when the chat produces new artifacts (works with or without a folder).
  useEffect(() => {
    void loadOverview(false);
  }, [session?.messages.length, workspacePath, loadOverview]);

  // Without a folder, Canvas works from Fusion's downloads / pasted / captures folder.
  const canvasRoot = workspacePath || overview?.workspace_path || overview?.downloads_dir || null;

  const openPreview = useCallback(async (path: string) => {
    setPreviewLoading(true);
    setPreviewError("");
    setPreviewNoteView("rendered");
    setFileLiveUrl(null);
    setFileLiveErr("");
    setFileViewMode("code");
    try {
      const view = await api.readLocalFile(path);
      setPreview(view);
    } catch (err) {
      setPreview(null);
      setPreviewError(err instanceof Error ? err.message : String(err));
    } finally {
      setPreviewLoading(false);
    }
  }, []);

  const startFileLivePreview = useCallback(async () => {
    if (!preview) return;
    setFileViewMode("live");
    if (fileLiveUrl) return;
    setFileLiveBusy(true);
    setFileLiveErr("");
    try {
      const info = await api.previewStart(preview.abs_path);
      setFileLiveUrl(info.url);
    } catch (err) {
      setFileLiveErr(err instanceof Error ? err.message : String(err));
    } finally {
      setFileLiveBusy(false);
    }
  }, [preview, fileLiveUrl]);

  useEffect(() => {
    if (!fileTarget?.path) return;
    setTab("files");
    void openPreview(fileTarget.path);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileTarget?.nonce]);

  const pickAndPreviewFile = useCallback(async () => {
    try {
      const picked = await open({ title: "Open a local file in Canvas", multiple: false, directory: false });
      const path = Array.isArray(picked) ? picked[0] : picked;
      if (!path) return;
      setTab("files");
      await openPreview(path);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openPreview, toast]);

  const triggerReview = async () => {
    if (!onReview || reviewBusy) return;
    setReviewBusy(true);
    try {
      await Promise.resolve(onReview());
    } finally {
      setReviewBusy(false);
    }
  };

  // Quick actions — same shortcuts as the right-side panel: Ctrl+Alt+R / B / T / P.
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (!event.ctrlKey || !event.altKey || event.shiftKey) return;
      const key = event.key.toLowerCase();
      if (key === "r") { event.preventDefault(); setShowActions(true); if (onReview) void triggerReview(); }
      else if (key === "b") { event.preventDefault(); onOpenBrowser?.(); }
      else if (key === "t") { event.preventDefault(); setShowActions(true); setTab("cli"); setPreview(null); }
      else if (key === "p") { event.preventDefault(); setShowActions(true); void pickAndPreviewFile(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onReview, onOpenBrowser, reviewBusy, pickAndPreviewFile]);

  useEffect(() => {
    if (session?.messages?.length) setShowActions(false);
  }, [session?.messages?.length]);

  const closePreview = () => {
    setPreview(null);
    setPreviewError("");
    setPreviewLoading(false);
  };

  // Lazy-load image thumbnails when the Images tab is active.
  useEffect(() => {
    if (tab !== "images" || !overview) return;
    const missing = overview.images.filter((img) => !(img.abs_path in imgData)).slice(0, 24);
    if (!missing.length) return;
    let cancelled = false;
    setImgLoading(true);
    (async () => {
      const loaded = await Promise.all(
        missing.map(async (img) => {
          try {
            const view = await api.readLocalFile(img.abs_path);
            return [img.abs_path, view.data_url ?? ""] as const;
          } catch {
            return [img.abs_path, ""] as const;
          }
        }),
      );
      if (!cancelled) {
        setImgData((prev) => {
          const next = { ...prev };
          for (const [k, v] of loaded) next[k] = v;
          return next;
        });
      }
      if (!cancelled) setImgLoading(false);
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, overview]);

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast("success", `${label} copied.`);
    } catch {
      toast("error", "Could not copy to the clipboard.");
    }
  };

  const openExternal = async (path: string) => {
    try {
      await openPath(path);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    }
  };

  const reveal = async (path: string) => {
    try {
      await revealItemInDir(path);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    }
  };

  const runCommand = async (override?: string) => {
    const command = (override ?? cliCmd).trim();
    if (!command || cliBusy || !canvasRoot) return;
    const id = Date.now();
    setCliCmd("");
    setCliBusy(true);
    setCliEntries((prev) => [{ id, command, running: true }, ...prev].slice(0, 12));
    try {
      const result = await api.runLocalCli(command, canvasRoot);
      setCliEntries((prev) => prev.map((entry) => entry.id === id ? { ...entry, running: false, result } : entry));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setCliEntries((prev) => prev.map((entry) => entry.id === id ? { ...entry, running: false, error: message } : entry));
    } finally {
      setCliBusy(false);
    }
  };

  const submitCli = (event: FormEvent) => {
    event.preventDefault();
    void runCommand();
  };

  const openSystemTerminal = async () => {
    if (!canvasRoot) return;
    try {
      await api.openTerminal(canvasRoot);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    }
  };

  const chatFiles = useMemo(() => {
    const map = new Map<string, { path: string; label: string; rel: string }>();
    if (session) {
      for (const msg of session.messages) {
        for (const tool of msg.tools ?? []) {
          if (tool.abs_path && tool.path && !map.has(tool.abs_path)) {
            map.set(tool.abs_path, { path: tool.abs_path, label: basename(tool.path), rel: tool.path });
          }
        }
      }
    }
    return [...map.values()];
  }, [session]);

  const filteredFiles = useMemo(() => {
    const list = (overview?.files ?? []).filter(isMainCanvasFile);
    const query = search.trim().toLowerCase();
    return query ? list.filter((f) => f.relative_path.toLowerCase().includes(query)) : list;
  }, [overview, search]);
  const mainFileCount = useMemo(() => (overview?.files ?? []).filter(isMainCanvasFile).length, [overview]);
  const treeInputs = useMemo<FileTreeInput<CanvasFileEntry>[]>(
    () => filteredFiles.map((file) => ({ path: file.relative_path, name: file.name, isDir: false, data: file })),
    [filteredFiles],
  );

  const graph = useMemo(() => layoutGraph(overview?.nodes ?? [], overview?.edges ?? [], session), [overview, session]);
  const kindColors: Record<string, string> = {
    workspace: "#1565c0",
    folder: "#64748b",
    file: "#0ea5e9",
    note: "#8b5cf6",
    memory: "#10b981",
    index: "#f59e0b",
  };
  const quickCommands = isWindows
    ? ["dir", "git status", "git log -5 --oneline", "git branch --show-current"]
    : ["ls -la", "git status", "git log -5 --oneline", "git branch --show-current"];

  const canPreviewNode = (n: PositionedNode) => !!n.path && (n.kind === "file" || n.kind === "note");

  return (
    <aside className="canvas-panel" aria-label="Chat Canvas">
      <button
        type="button"
        className="canvas-edge-tab open"
        onClick={onClose}
        aria-label="Slide Canvas closed"
        title="Slide Canvas closed"
      >
        <PanelRightClose size={15} />
        <span>CANVAS</span>
      </button>
      <div className="canvas-head">
        <div className="canvas-title">
          <span className="canvas-eyebrow">Canvas</span>
          <b title={workspacePath ?? overview?.workspace_path ?? overview?.downloads_dir ?? ""}>{workspaceLabel(workspaceName || overview?.workspace_name) || (overview ? "Downloads & chat artifacts" : "No folder open")}</b>
        </div>
        <div className="canvas-head-actions">
          <button
            type="button"
            className={cls("icon-btn", showActions && "active-tint")}
            style={{ width: 28, height: 28 }}
            onClick={() => { setShowActions((v) => !v); setTab("files"); setPreview(null); }}
            title="Quick actions — Review (Ctrl+Alt+R), Browser (Ctrl+Alt+B), Terminal (Ctrl+Alt+T), Open file (Ctrl+Alt+P)"
            aria-label="Toggle quick actions"
          >
            <IonReview size={15} />
          </button>
          <button type="button" className="icon-btn" style={{ width: 28, height: 28 }} onClick={() => void loadOverview(true)} title="Refresh files and relations" aria-label="Refresh Canvas">
            <RefreshCw size={14} />
          </button>
          <button type="button" className="icon-btn" style={{ width: 28, height: 28 }} onClick={onClose} title="Close Canvas" aria-label="Close Canvas">
            <X size={16} />
          </button>
        </div>
      </div>

      <div className="canvas-tabs" role="tablist">
        {TABS.map((t) => {
          const Icon = t.icon;
          const count = t.id === "files" ? (overview ? mainFileCount : undefined) : t.id === "images" ? overview?.images.length : undefined;
          return (
            <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} className={cls("canvas-tab", tab === t.id && "active")} onClick={() => { setTab(t.id); if (t.id !== "files") closePreview(); }}>
              <Icon size={13} /> {t.label}
              {count !== undefined && count > 0 ? <span className="canvas-tab-count">{count}</span> : null}
            </button>
          );
        })}
      </div>

      <div className="canvas-body">
        {inPreview ? (
          <div className="canvas-preview">
            <div className="canvas-preview-bar">
              <button type="button" className="btn btn-soft btn-sm" onClick={closePreview}><ArrowLeft size={13} /> Back</button>
              {preview ? (
                <>
                  <span className="canvas-kind">{FILE_KIND_LABEL[preview.kind] ?? preview.kind}</span>
                  <span className="grow" />
                  <button type="button" className="icon-btn" style={{ width: 28, height: 28 }} title="Copy local path" aria-label="Copy local path" onClick={() => void copyText(preview.abs_path, "Local path")}><Copy size={13} /></button>
                  <button type="button" className="icon-btn" style={{ width: 28, height: 28 }} title="Show in folder" aria-label="Show in folder" onClick={() => void reveal(preview.abs_path)}><FolderOpen size={14} /></button>
                  <button type="button" className="icon-btn" style={{ width: 28, height: 28 }} title="Open in default app" aria-label="Open in default app" onClick={() => void openExternal(preview.abs_path)}><ExternalLink size={14} /></button>
                </>
              ) : null}
            </div>
            {previewLoading ? (
              <div className="canvas-state"><Spinner /> Reading file…</div>
            ) : previewError ? (
              <div className="canvas-state error">
                <CircleAlert size={20} />
                <b>Could not open this file</b>
                <p>{previewError}</p>
                <p className="small muted">Files can be previewed when they sit inside your workspace, a granted folder or the download folder.</p>
              </div>
            ) : preview ? (
              <>
                <div className="canvas-file-head">
                  <div className="canvas-file-name">{fileIcon(preview.kind)} {preview.name}</div>
                  <div className="canvas-file-path mono" title={preview.abs_path}>{preview.abs_path}</div>
                  <div className="row wrap gap-6 mt-6">
                    <span className="badge">{formatBytes(preview.size)}</span>
                    {preview.lines > 0 ? <span className="badge">{preview.lines} lines</span> : null}
                    {preview.relative_path && preview.relative_path !== preview.name ? <span className="badge badge-blue">{preview.relative_path}</span> : null}
                    {preview.truncated ? <span className="badge badge-amber">Preview truncated</span> : null}
                  </div>
                </div>
                <div className="canvas-preview-content">
                  {preview.kind === "image" ? (
                    preview.data_url ? (
                      <div className="canvas-image-wrap"><img src={preview.data_url} alt={preview.name} /></div>
                    ) : (
                      <div className="canvas-state"><ImageIcon size={22} /><p>Image is too large for inline preview. Use “Open in default app”.</p></div>
                    )
                  ) : isHtmlPreview && preview.kind !== "note" ? (
                    <>
                      <div className="row-between" style={{ marginBottom: 8 }}>
                        <div className="segmented">
                          <button type="button" className={fileViewMode === "code" ? "active" : ""} onClick={() => setFileViewMode("code")}>Code</button>
                          <button type="button" className={fileViewMode === "live" ? "active" : ""} onClick={() => void startFileLivePreview()}>Live Preview</button>
                        </div>
                        {fileViewMode === "live" ? (
                          <button type="button" className="btn btn-soft btn-sm" onClick={() => void startFileLivePreview()} disabled={fileLiveBusy} title="Serve on the local backend server with same-origin scripts and external assets">
                            {fileLiveBusy ? <Spinner /> : <Play size={12} />} Restart server
                          </button>
                        ) : null}
                      </div>
                      {fileLiveErr ? <div className="banner error" style={{ fontSize: 11.5 }}>{fileLiveErr}</div> : null}
                      {fileViewMode === "live" ? (
                        fileLiveBusy && !fileLiveUrl ? (
                          <div className="canvas-state compact"><Spinner /> Starting backend preview server…</div>
                        ) : (
                          <iframe
                            key={fileLiveUrl ?? preview.abs_path}
                            className="note-iframe canvas-live-frame"
                            title={`Live preview: ${preview.name}`}
                            src={fileLiveUrl ?? undefined}
                            sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-popups"
                          />
                        )
                      ) : (
                        <pre className="canvas-code">{preview.content}</pre>
                      )}
                    </>
                  ) : preview.kind === "note" ? (
                    <>
                      <div className="segmented" style={{ marginBottom: 8 }}>
                        <button type="button" className={previewNoteView === "rendered" ? "active" : ""} onClick={() => setPreviewNoteView("rendered")}>Rendered</button>
                        <button type="button" className={previewNoteView === "source" ? "active" : ""} onClick={() => setPreviewNoteView("source")}>Source</button>
                      </div>
                      {previewNoteView === "rendered" && preview.html ? (
                        <iframe className="note-iframe canvas-note-frame" title={preview.name} sandbox="" srcDoc={preview.html} />
                      ) : (
                        <pre className="canvas-code">{preview.content}</pre>
                      )}
                    </>
                  ) : preview.kind === "pdf" || preview.kind === "binary" ? (
                    <div className="canvas-state">
                      <FileIcon size={24} />
                      <b>{preview.kind === "pdf" ? "PDF document" : "Binary file"}</b>
                      <p className="small muted">This file type opens in your default app. The local path is shown above.</p>
                      <button type="button" className="btn btn-primary btn-sm" onClick={() => void openExternal(preview.abs_path)}><ExternalLink size={13} /> Open in default app</button>
                    </div>
                  ) : (
                    <pre className="canvas-code">{preview.content}</pre>
                  )}
                </div>
              </>
            ) : null}
          </div>
        ) : tab === "files" ? (
          <div className="canvas-tab-body">
            {!workspacePath ? (
              <div className="banner info mb-10 canvas-nofolder">
                <FolderOpen size={14} />
                <span className="grow"><b>No folder open.</b> Canvas is showing Fusion&apos;s downloads, pasted images, captures and chat artifacts — folders are optional. Open one to add project files and relations.</span>
                {onOpenFolder ? <button type="button" className="btn btn-secondary btn-sm" onClick={onOpenFolder}>Open folder</button> : null}
              </div>
            ) : null}
            {showActions ? (
              <div className="qa-panel">
                <div className="canvas-section-label">Quick actions</div>
                <div className="qa-list">
                  <button type="button" className="qa-row" onClick={() => void triggerReview()}>
                    <span className="qa-ic">{reviewBusy ? <span className="spinner" style={{ width: 12, height: 12, borderWidth: 1.5 }} /> : <IonReview size={15} />}</span>
                    <span className="qa-label">{reviewBusy ? "Reviewing…" : "Review"}</span>
                    <span className="qa-kbd"><kbd>CTRL</kbd><kbd>ALT</kbd><kbd>R</kbd></span>
                  </button>
                  <button type="button" className="qa-row" onClick={() => onOpenBrowser?.()}>
                    <span className="qa-ic"><IonBrowser size={15} /></span>
                    <span className="qa-label">Browser</span>
                    <span className="qa-kbd"><kbd>CTRL</kbd><kbd>ALT</kbd><kbd>B</kbd></span>
                  </button>
                  <button type="button" className="qa-row" onClick={() => { setTab("cli"); setPreview(null); }}>
                    <span className="qa-ic"><IonTerminal size={15} /></span>
                    <span className="qa-label">Terminal</span>
                    <span className="qa-kbd"><kbd>CTRL</kbd><kbd>ALT</kbd><kbd>T</kbd></span>
                  </button>
                  <button type="button" className="qa-row" onClick={() => void pickAndPreviewFile()}>
                    <span className="qa-ic"><IonOpenFile size={15} /></span>
                    <span className="qa-label">Open file</span>
                    <span className="qa-kbd"><kbd>CTRL</kbd><kbd>ALT</kbd><kbd>P</kbd></span>
                  </button>
                </div>
              </div>
            ) : null}
            {overviewError ? <div className="banner error mb-10"><CircleAlert size={14} /><span>{overviewError}</span></div> : null}
            <div className="canvas-search">
              <Search size={14} />
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search local files…" aria-label="Search local files" />
              {search ? <button type="button" className="icon-btn" style={{ width: 22, height: 22 }} onClick={() => setSearch("")} aria-label="Clear file search"><X size={12} /></button> : null}
            </div>
            {chatFiles.length > 0 ? (
              <div className="canvas-section">
                <div className="canvas-section-label">From this chat · {chatFiles.length}</div>
                <div className="canvas-chat-files">
                  {chatFiles.map((f) => (
                    <button key={f.path} type="button" className="canvas-chat-file" title={f.rel} onClick={() => void openPreview(f.path)}>
                      <FileCode2 size={13} /><span>{f.label}</span><small>{f.rel}</small>
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
            {overview && overview.links.length > 0 ? (
              <div className="canvas-section">
                <div className="canvas-section-label">Local locations</div>
                <div className="canvas-locations">
                  {overview.links.map((link, idx) => (
                    <button
                      key={`${link.path}-${idx}`}
                      type="button"
                      className="canvas-location"
                      title={link.path}
                      onClick={() => {
                        if (link.kind === "note" && link.path.toLowerCase().endsWith(".ionity.ai")) void openPreview(link.path);
                        else void openExternal(link.path);
                      }}
                    >
                      {link.kind === "note" ? <FileText size={13} /> : <FolderOpen size={13} />}
                      <span>{link.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
            <div className="canvas-section grow canvas-tree-section">
              <div className="canvas-section-label row" style={{ justifyContent: "space-between" }}>
                <span>Files {overview ? `· ${filteredFiles.length}` : ""}</span>
                {loadingOverview ? <span className="row gap-6 small muted"><Spinner /> Scanning…</span> : null}
              </div>
              {!overview && loadingOverview ? (
                <div className="canvas-state"><Spinner /> Loading workspace files…</div>
              ) : filteredFiles.length === 0 ? (
                <div className="canvas-state">
                  <FileIcon size={22} />
                  <b>{search ? "No files match that search" : "No files yet"}</b>
                  <p className="small muted">{search ? "Try a shorter name or clear the search." : workspacePath ? "Files in this folder appear here after they are created or indexed." : "Paste an image into Chat, capture a page with the extension or attach a file — artifacts appear here automatically, no folder needed."}</p>
                </div>
              ) : (
                <FileTree<CanvasFileEntry>
                  items={treeInputs}
                  selectedPath={selectedRelativePath}
                  defaultExpandDepth={1}
                  storageKey={`fusion.filetree.canvas.${workspacePath ?? "downloads"}`}
                  className="canvas-tree"
                  emptyLabel="No files yet"
                  renderFileIcon={(file) => fileIcon(file?.kind ?? "text")}
                  onOpenFile={(file) => { if (file) void openPreview(file.abs_path); }}
                />
              )}
            </div>
          </div>
        ) : tab === "images" ? (
          <div className="canvas-tab-body">
            {!overview || overview.images.length === 0 ? (
              <div className="canvas-state">
                <ImageIcon size={26} />
                <b>No images yet</b>
                <p className="small muted">Paste an image into Chat, capture with the browser extension, or open a folder — screenshots, diagrams and generated images appear here automatically with their local paths.</p>
              </div>
            ) : (
              <>
                <div className="canvas-section-label row" style={{ justifyContent: "space-between" }}>
                  <span>Images · {overview.images.length}</span>
                  {imgLoading ? <span className="row gap-6 small muted"><Spinner /> Loading previews…</span> : null}
                </div>
                <div className="canvas-image-grid">
                  {overview.images.map((img) => (
                    <button key={img.abs_path} type="button" className="canvas-image-card" title={img.abs_path} onClick={() => void openPreview(img.abs_path)}>
                      {imgData[img.abs_path] ? (
                        <img src={imgData[img.abs_path]} alt={img.name} loading="lazy" />
                      ) : (
                        <span className="canvas-image-placeholder"><ImageIcon size={18} /></span>
                      )}
                      <span className="canvas-image-meta">
                        <b>{img.name}</b>
                        <small>{formatBytes(img.size)}</small>
                      </span>
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        ) : tab === "relations" ? (
          <div className="canvas-tab-body">
            {graph.positioned.length === 0 ? (
              <div className="canvas-state">
                <Network size={26} />
                <b>No relations yet</b>
                <p className="small muted">Open or index a folder and save a memory. Folders, folder notes, files, memories and files used in this chat are connected here — chat artifacts show up even without a folder.</p>
              </div>
            ) : (
              <>
                <div className="canvas-section-label row" style={{ justifyContent: "space-between" }}>
                  <span>Workspace relations</span>
                  <span className="small muted">{graph.positioned.length} nodes · {graph.chatCount} from chat</span>
                </div>
                <div className="canvas-graph-wrap">
                  <svg viewBox="0 0 420 376" className="canvas-graph" role="img" aria-label="Workspace relation graph">
                    {graph.edgeList.map((edge, idx) => {
                      const a = graph.byId.get(edge.from);
                      const b = graph.byId.get(edge.to);
                      if (!a || !b) return null;
                      const chatEdge = edge.label === "used in chat";
                      return (
                        <line
                          key={`${edge.from}-${edge.to}-${idx}`}
                          x1={a.x}
                          y1={a.y}
                          x2={b.x}
                          y2={b.y}
                          className={cls("cg-edge", chatEdge && "chat")}
                        />
                      );
                    })}
                    {graph.positioned.map((node) => {
                      const clickable = canPreviewNode(node);
                      const radius = node.kind === "workspace" ? 13 : node.kind === "folder" ? 8 : node.kind === "memory" || node.kind === "note" ? 7 : 6;
                      return (
                        <g
                          key={node.id}
                          className={cls("cg-node", clickable && "clickable", node.chatLinked && "chat-linked")}
                          transform={`translate(${node.x}, ${node.y})`}
                          onClick={() => { if (clickable && node.path) { setTab("files"); void openPreview(node.path); } }}
                        >
                          <title>{`${node.label}${node.detail ? ` — ${node.detail}` : ""}${node.path ? `\n${node.path}` : ""}`}</title>
                          <circle r={radius} fill={kindColors[node.kind] ?? "#64748b"} stroke={node.chatLinked ? "#0f172a" : "var(--surface)"} strokeWidth={node.chatLinked ? 2 : 1.5} />
                          {node.chatLinked ? <circle r={radius + 4} fill="none" stroke={kindColors[node.kind] ?? "#64748b"} strokeWidth={1} opacity={0.45} /> : null}
                          <text y={radius + 10} textAnchor="middle" className="cg-label">{graph.labelFor(node)}</text>
                        </g>
                      );
                    })}
                  </svg>
                </div>
                <div className="canvas-legend">
                  {[["workspace", "Workspace"], ["folder", "Folder"], ["file", "File"], ["note", "Memory note"], ["memory", "Memory"], ["index", "Ionity Index"]].map(([kind, label]) => (
                    <span key={kind}><i style={{ background: kindColors[kind] }} /> {label}</span>
                  ))}
                  <span><i className="ring" /> Used in chat</span>
                </div>
                <p className="small muted" style={{ marginTop: 8 }}>Click a file or note node to preview it. The graph combines folders, .ionity.ai notes, saved memories, related files and files opened in this chat.</p>
              </>
            )}
          </div>
        ) : tab === "preview" ? (
          <div className="canvas-tab-body col gap-10">
            <div className="card card-pad col gap-8">
              <div className="row-between">
                <div className="card-title"><span className="head-ico"><Globe size={13} /></span><span className="glare-head">Live Preview Apps (Backend)</span></div>
                {wsl ? (
                  <span className={cls("badge", wsl.available ? "badge-green" : "")} title={wsl.distros.join(", ") || "WSL not installed"}>
                    {wsl.available ? `WSL/Linux: ${wsl.distros[0] || "ready"}` : "WSL not detected"}
                  </span>
                ) : null}
              </div>
              <input
                className="input mono"
                style={{ fontSize: 12 }}
                placeholder="Folder or HTML file inside workspace (blank = workspace root)…"
                value={previewRel}
                onChange={(e) => setPreviewRel(e.target.value)}
              />
              <div className="row wrap gap-6">
                <button type="button" className="btn btn-primary btn-sm" onClick={() => void startLivePreview(false)} disabled={liveBusy}>
                  {liveBusy ? <Spinner /> : <Play size={12} />} Start backend preview
                </button>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => void startLivePreview(true)} disabled={liveBusy} title="Run static server inside WSL/Linux (python3/npx) — falls back with message if WSL is absent">
                  <Terminal size={12} /> Run on WSL / Linux
                </button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => void stopLivePreview()} disabled={!liveInfo && !liveBusy}>Stop</button>
                {liveInfo ? (
                  <>
                    <button type="button" className="btn btn-soft btn-sm" onClick={() => void api.openExternal(liveInfo.url).catch(() => {})}>Open externally</button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setLiveInfo({ ...liveInfo }); }} title="Reload iframe"><RefreshCw size={12} /></button>
                  </>
                ) : null}
              </div>
              {liveInfo ? (
                <div className="small muted mono" style={{ overflowWrap: "anywhere" }}>
                  {liveInfo.url} · {liveInfo.root} · {liveInfo.wsl ? "WSL/Linux process" : "native Rust backend"} · {liveInfo.note}
                </div>
              ) : null}
              {liveErr ? <div className="banner error" style={{ fontSize: 11.5 }}><CircleAlert size={13} /> <span>{liveErr}</span></div> : null}
            </div>
            {liveInfo ? (
              <iframe
                key={liveInfo.url + liveInfo.id}
                className="canvas-live-frame"
                title="Backend preview app"
                src={liveInfo.url}
                sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-popups"
              />
            ) : (
              <div className="canvas-state compact">
                <Globe size={22} />
                <b>Preview HTML apps &amp; folders right in the Canvas</b>
                <p className="small muted">Runs on Fusion&apos;s local backend server (no external hosting), with optional WSL/Linux execution for dev servers. Relative assets, JS and CSS work inside the sandboxed frame.</p>
              </div>
            )}
          </div>
        ) : (
          <div className="canvas-tab-body">
            <div className="canvas-cli-intro">
              <div>
                <b>Local CLI in {workspaceName || (workspacePath ? "workspace" : "Downloads & chat folder")}</b>
                <div className="small muted mono canvas-cwd" title={canvasRoot ?? ""}>{canvasRoot ?? "loading…"}</div>
              </div>
              <div className="row gap-6">
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => void openSystemTerminal()} disabled={!canvasRoot} title="Open a new system terminal window here"><Terminal size={13} /> System terminal</button>
                <button type="button" className="btn btn-soft btn-sm" onClick={() => void copyText(overview?.cli_hint ?? canvasRoot ?? "", "CLI hint")} disabled={!canvasRoot}><Copy size={13} /> Copy hint</button>
              </div>
            </div>
            <TerminalPanel cwd={canvasRoot} />
            <div className="canvas-quick-cmds mt-8">
              {quickCommands.map((cmd) => (
                <button key={cmd} type="button" className="canvas-cmd-chip" disabled={cliBusy} onClick={() => void runCommand(cmd)}><Play size={11} /> {cmd}</button>
              ))}
            </div>
            <form className="canvas-cli-form" onSubmit={submitCli}>
              <span className="mono canvas-prompt">$</span>
              <input value={cliCmd} onChange={(e) => setCliCmd(e.target.value)} placeholder={isWindows ? "Type a command, e.g. git diff --stat" : "Type a command, e.g. ls -la"} aria-label="Local command" disabled={cliBusy} />
              <button type="submit" className="btn btn-primary btn-sm" disabled={cliBusy || !cliCmd.trim() || !canvasRoot}>
                {cliBusy ? <span className="spinner" /> : <Play size={13} />} Run
              </button>
            </form>
            <p className="small muted canvas-cli-note">Commands run locally in your {workspacePath ? "workspace" : "Fusion download/chat folder"} (60 s limit){workspacePath ? " and every run is logged to the folder's .ionity.ai memory" : ""}. The same tools and CLI are available to AEDi and Agent mode in Chat.</p>
            <div className="canvas-cli-output">
              {cliEntries.length === 0 ? (
                <div className="canvas-state compact">
                  <Terminal size={22} />
                  <b>Run a local command</b>
                  <p className="small muted">Output, exit code and timing appear here. Try “git status” or “{isWindows ? "dir" : "ls -la"}”.</p>
                </div>
              ) : (
                cliEntries.map((entry) => (
                  <div key={entry.id} className="cli-entry">
                    <div className="cli-entry-head">
                      <span className="mono">$ {entry.command}</span>
                      <span className="grow" />
                      {entry.running ? <span className="row gap-6 small muted"><Spinner /> running…</span> : entry.error ? (
                        <span className="badge badge-red">error</span>
                      ) : entry.result ? (
                        <>
                          <span className={cls("badge", entry.result.exit_code === 0 ? "badge-green" : "badge-red")}>{entry.result.timed_out ? "timed out" : `exit ${entry.result.exit_code}`}</span>
                          <span className="small muted">{entry.result.duration_ms} ms</span>
                        </>
                      ) : null}
                    </div>
                    {entry.error ? <pre className="cli-stderr">{entry.error}</pre> : entry.running ? null : entry.result ? (
                      <>
                        {entry.result.stdout.trim() ? <pre className="cli-stdout">{entry.result.stdout}</pre> : <div className="small muted" style={{ padding: "6px 2px" }}>(no output)</div>}
                        {entry.result.stderr.trim() ? <pre className="cli-stderr">{entry.result.stderr}</pre> : null}
                      </>
                    ) : null}
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
