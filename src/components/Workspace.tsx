import { useEffect, useMemo, useState, type FormEvent } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { save } from "@tauri-apps/plugin-dialog";
import {
  CircleAlert,
  Database,
  Download,
  FileCode2,
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  Pencil,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { api } from "../lib/api";
import type { Bootstrap, Dashboard, FilePreview, IndexReport, NoteView, TreeEntry, WorkspaceSummary } from "../lib/types";
import { cls, formatBytes, formatDuration, formatShortDate, relativeTime, truncate, workspaceLabel } from "../lib/format";
import { Modal, Spinner, useToast } from "./ui";
import { CodeEditor } from "./CodeEditor";

export function Workspace({
  dashboard,
  bootstrap,
  opening,
  indexing,
  scanReport,
  onOpenFolder,
  onIndex,
  onOpenNote,
  onRefresh,
}: {
  dashboard: Dashboard;
  bootstrap: Bootstrap;
  opening: boolean;
  indexing: boolean;
  scanReport: IndexReport | null;
  onOpenFolder: () => void;
  onIndex: () => void;
  onOpenNote: (path: string) => void;
  onRefresh: () => Promise<void>;
}) {
  const toast = useToast();
  const workspace: WorkspaceSummary | null = dashboard.workspace;
  const [tree, setTree] = useState<TreeEntry[]>([]);
  const [treeLoading, setTreeLoading] = useState(false);
  const [treeError, setTreeError] = useState("");
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState<TreeEntry | null>(null);
  const [preview, setPreview] = useState<FilePreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState("");
  const [noteOpen, setNoteOpen] = useState(false);
  const [noteTitle, setNoteTitle] = useState("");
  const [noteDetails, setNoteDetails] = useState("");
  const [noteTags, setNoteTags] = useState("");
  const [noteBusy, setNoteBusy] = useState(false);
  const [localNote, setLocalNote] = useState<NoteView | null>(null);
  const [newFileOpen, setNewFileOpen] = useState(false);
  const [newFileName, setNewFileName] = useState("");
  const [newFileBody, setNewFileBody] = useState("");
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [fsBusy, setFsBusy] = useState(false);
  const [dropActive, setDropActive] = useState(false);
  const [treeReload, setTreeReload] = useState(0);
  const [editing, setEditing] = useState(false);
  const [editDraft, setEditDraft] = useState("");
  const [openTabs, setOpenTabs] = useState<Array<{ entry: TreeEntry; content: string; savedContent: string }>>([]);

  const activeTab = openTabs.find((t) => t.entry.relative_path === selected?.relative_path) ?? null;

  useEffect(() => {
    if (!selected || selected.is_dir || selected.is_ionity_note || !preview) return;
    setOpenTabs((prev) => {
      if (prev.some((t) => t.entry.relative_path === selected.relative_path)) return prev;
      return [...prev.slice(-7), { entry: selected, content: preview.content, savedContent: preview.content }];
    });
    setEditDraft(preview.content);
  }, [selected?.relative_path, preview?.content]);

  const wsPath = workspace?.path ?? "";
  const wsKey = `${wsPath}|${workspace?.last_indexed ?? ""}|${workspace?.files_indexed ?? 0}|${workspace?.note?.total_entries ?? 0}|${treeReload}`;

  // Native OS drag-and-drop: drop files or folders from Explorer directly into the active workspace.
  useEffect(() => {
    if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window) || !wsPath) return;
    let unlisten: (() => void) | null = null;
    let active = true;
    getCurrentWindow()
      .onDragDropEvent(async (event) => {
        if (!active) return;
        const p = event.payload;
        if (p.type === "enter" || p.type === "over") {
          setDropActive(true);
        } else if (p.type === "leave") {
          setDropActive(false);
        } else if (p.type === "drop") {
          setDropActive(false);
          const paths = p.paths ?? [];
          if (!paths.length) return;
          try {
            const targetDir = selected?.is_dir ? selected.relative_path : null;
            const imported = await api.workspaceImportFiles(paths, targetDir);
            if (imported.length) {
              toast("success", `Added ${imported.length} item${imported.length === 1 ? "" : "s"} to ${workspaceLabel(workspace?.name) || "workspace"}.`);
              setTreeReload((n) => n + 1);
              await onRefresh();
            }
          } catch (err) {
            toast("error", err instanceof Error ? err.message : String(err));
          }
        }
      })
      .then((fn) => {
        if (active) unlisten = fn;
        else fn();
      })
      .catch(() => {});
    return () => {
      active = false;
      if (unlisten) unlisten();
    };
  }, [wsPath, selected?.is_dir, selected?.relative_path, workspace?.name, onRefresh, toast]);

  const createFile = async (event: FormEvent) => {
    event.preventDefault();
    if (!newFileName.trim()) return;
    setFsBusy(true);
    try {
      const created = await api.workspaceCreateFile(newFileName.trim(), newFileBody);
      toast("success", `Created ${newFileName.trim()}`);
      setNewFileOpen(false);
      setNewFileName("");
      setNewFileBody("");
      setTreeReload((n) => n + 1);
      await onRefresh();
      void created;
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setFsBusy(false);
    }
  };

  const createFolder = async (event: FormEvent) => {
    event.preventDefault();
    if (!newFolderName.trim()) return;
    setFsBusy(true);
    try {
      await api.workspaceCreateFolder(newFolderName.trim());
      toast("success", `Created folder ${newFolderName.trim()}`);
      setNewFolderOpen(false);
      setNewFolderName("");
      setTreeReload((n) => n + 1);
      await onRefresh();
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setFsBusy(false);
    }
  };

  const downloadSelected = async () => {
    if (!selected || selected.is_dir || !workspace) return;
    const sep = workspace.path.includes("\\") ? "\\" : "/";
    const sourcePath = `${workspace.path}${sep}${selected.relative_path.replace(/\//g, sep)}`;
    try {
      const dest = await save({ defaultPath: selected.name, title: `Save ${selected.name}` });
      if (!dest) return;
      const saved = await api.downloadFileTo(sourcePath, dest);
      toast("success", `Saved to ${saved}`);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    }
  };

  const renameSelected = async () => {
    if (!selected) return;
    const next = window.prompt("Rename / move relative path:", selected.relative_path);
    if (!next?.trim() || next.trim() === selected.relative_path) return;
    try {
      await api.workspaceRenameEntry(selected.relative_path, next.trim());
      toast("success", `Renamed to ${next.trim()}`);
      setSelected(null);
      setPreview(null);
      setEditing(false);
      setTreeReload((n) => n + 1);
      await onRefresh();
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    }
  };

  const deleteSelected = async () => {
    if (!selected) return;
    if (!window.confirm(`Delete "${selected.relative_path}" from disk? This cannot be undone.`)) return;
    try {
      await api.workspaceDeleteEntry(selected.relative_path);
      toast("success", `Deleted ${selected.name}`);
      setSelected(null);
      setPreview(null);
      setEditing(false);
      setTreeReload((n) => n + 1);
      await onRefresh();
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    }
  };

  const saveEditedFile = async () => {
    if (!selected || selected.is_dir) return;
    const textToSave = activeTab ? activeTab.content : editDraft;
    setFsBusy(true);
    try {
      await api.workspaceCreateFile(selected.relative_path, textToSave);
      setPreview((prev) => (prev ? { ...prev, content: textToSave, lines: textToSave.split(/\r?\n/).length, size: textToSave.length, truncated: false } : prev));
      setOpenTabs((prev) => prev.map((t) => (t.entry.relative_path === selected.relative_path ? { ...t, savedContent: textToSave } : t)));
      setEditing(false);
      toast("success", `Saved ${selected.name}`);
      setTreeReload((n) => n + 1);
      await onRefresh();
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setFsBusy(false);
    }
  };

  useEffect(() => {
    if (!wsPath) {
      setTree([]);
      return;
    }
    let cancelled = false;
    setTreeLoading(true);
    setTreeError("");
    api.workspaceTree(wsPath)
      .then((entries) => { if (!cancelled) setTree(entries); })
      .catch((err) => { if (!cancelled) setTreeError(err instanceof Error ? err.message : String(err)); })
      .finally(() => { if (!cancelled) setTreeLoading(false); });
    return () => { cancelled = true; };
  }, [wsKey, wsPath]);

  useEffect(() => {
    if (workspace?.note) setLocalNote(workspace.note);
    else setLocalNote(null);
  }, [workspace?.note]);

  useEffect(() => {
    setSelected(null);
    setPreview(null);
    setPreviewError("");
  }, [wsPath]);

  const visibleTree = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return tree;
    return tree.filter((entry) => entry.name.toLowerCase().includes(q) || entry.relative_path.toLowerCase().includes(q));
  }, [tree, filter]);

  const selectEntry = async (entry: TreeEntry) => {
    if (entry.is_dir) return;
    if (!workspace) return;
    // Notes and HTML .ai documents open in the folder-memory viewer; keep the current file preview in place.
    if (entry.is_ionity_note || entry.name.toLowerCase().endsWith(".ai")) {
      onOpenNote(`${workspace.path}/${entry.relative_path}`);
      return;
    }
    setSelected(entry);
    setPreview(null);
    setPreviewError("");
    setPreviewLoading(true);
    try {
      setPreview(await api.readWorkspaceFile(entry.relative_path, workspace.path));
    } catch (err) {
      setPreviewError(err instanceof Error ? err.message : String(err));
    } finally {
      setPreviewLoading(false);
    }
  };

  const appendNote = async (event: FormEvent) => {
    event.preventDefault();
    if (!workspace || !noteTitle.trim()) return;
    setNoteBusy(true);
    try {
      const tags = noteTags.split(/[,\s]+/).map((t) => t.trim().replace(/^#/, "")).filter(Boolean);
      const note = await api.appendFolderNote(workspace.path, noteTitle.trim(), noteDetails.trim(), tags, undefined);
      setLocalNote(note);
      setNoteTitle("");
      setNoteDetails("");
      setNoteTags("");
      setNoteOpen(false);
      await onRefresh();
      toast("success", "Note appended to .ionity.ai — existing history was kept intact.");
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setNoteBusy(false);
    }
  };

  if (!workspace) {
    return (
      <div className="page fade-in">
        <div className="page-head">
          <div>
            <div className="eyebrow"><FolderOpen size={13} /> Workspace</div>
            <h1 className="page-title" style={{ marginTop: 6 }}>Give AEDi a folder to work in</h1>
            <p className="page-sub">Open any folder. Fusion creates its <span className="mono">.ionity.ai</span> memory, indexes the text files it can read, and keeps everything local and encrypted.</p>
          </div>
        </div>
        <div className="empty-state" style={{ padding: "64px 24px" }}>
          <div className="es-icon"><FolderOpen size={24} /></div>
          <h3>No workspace is open</h3>
          <p>Choose a project, client folder or notes directory. Subfolders get their own .ionity.ai notes during indexing, so every part of the ecosystem remembers what happened there.</p>
          <div className="mt-16">
            <button type="button" className="btn btn-primary btn-lg" onClick={onOpenFolder} disabled={opening}>
              {opening ? <span className="spinner" /> : <FolderOpen size={16} />} Open folder
            </button>
          </div>
        </div>
      </div>
    );
  }

  const note = localNote ?? workspace.note;
  const report = scanReport && scanReport.workspace_path === workspace.path ? scanReport : null;

  return (
    <div className={cls("page fade-in", dropActive && "drop-target-active")}>
      {dropActive ? (
        <div className="drop-overlay">
          <div className="drop-overlay-card">
            <span className="head-ico"><Upload size={14} /></span>
            <b>Drop files or folders to copy into {workspaceLabel(workspace.name)}</b>
            <span>They are copied straight into {selected?.is_dir ? selected.relative_path : "the workspace root"}.</span>
          </div>
        </div>
      ) : null}
      <div className="page-head">
        <div>
          <div className="eyebrow"><FolderOpen size={13} /> Workspace</div>
          <h1 className="page-title" style={{ marginTop: 6 }}>{workspaceLabel(workspace.name)}</h1>
          <p className="page-sub ellipsis" title={workspace.path}>{workspace.path}</p>
        </div>
        <div className="row wrap gap-8" style={{ flex: "none", justifyContent: "flex-end" }}>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setNewFileOpen(true)}><FilePlus2 size={14} /> New file</button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setNewFolderOpen(true)}><FolderPlus size={14} /> New folder</button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onOpenFolder} disabled={opening}>
            {opening ? <span className="spinner" /> : <FolderOpen size={14} />} Open folder
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setNoteOpen(true)} disabled={!note?.valid_chain && !!note}>
            <FileText size={14} /> Append note
          </button>
          <button type="button" className="btn btn-primary btn-sm" onClick={onIndex} disabled={indexing}>
            {indexing ? <span className="spinner" /> : <RefreshCw size={14} className={indexing ? "spin" : ""} />} {indexing ? "Indexing…" : "Re-index workspace"}
          </button>
        </div>
      </div>

      {report ? (
        <div className="banner success mb-16 fade-in">
          <ShieldCheck size={16} />
          <div className="grow">
            <b>Index refreshed in {formatDuration(report.duration_ms)}.</b>{" "}
            {report.files_scanned} files scanned · {report.files_indexed} new · {report.files_updated} updated · {report.files_unchanged} unchanged · {report.files_removed} removed · {report.chunks} chunks · {report.folders_noted} folder notes created · engine <span className="mono">{report.engine_used}</span>.
            {report.warnings.length ? (
              <div className="mt-4" style={{ color: "var(--amber)" }}>{report.warnings.map((w) => <div key={w}>• {w}</div>)}</div>
            ) : null}
          </div>
        </div>
      ) : null}

      <div className="ws-grid">
        <div className="card tree-card">
          <div className="tree-head">
            <div className="grow">
              <div className="card-title"><FolderOpen size={16} /> Files</div>
              <div className="card-sub">{tree.filter((e) => !e.is_dir).length} files · {tree.filter((e) => e.is_dir).length} folders · read-only browse</div>
            </div>
            <div className="input-wrap" style={{ width: 178 }}>
              <Search size={14} />
              <input className="input" style={{ padding: "7px 10px 7px 31px", fontSize: 12.5 }} placeholder="Filter files…" value={filter} onChange={(e) => setFilter(e.target.value)} />
            </div>
          </div>
          <div className="tree-scroll">
            {treeLoading ? (
              <div className="row muted small" style={{ padding: 14 }}><Spinner /> Reading folder…</div>
            ) : treeError ? (
              <div className="banner error"><CircleAlert size={15} /> {treeError}</div>
            ) : visibleTree.length === 0 ? (
              <div className="muted small" style={{ padding: 14 }}>{filter ? "No files match that filter." : "This folder has no readable files yet."}</div>
            ) : (
              visibleTree.map((entry) => (
                <button
                  key={entry.relative_path}
                  type="button"
                  className={cls("tree-row", entry.is_dir && "dir", selected?.relative_path === entry.relative_path && "selected")}
                  style={{ paddingLeft: 9 + entry.depth * 15 }}
                  onClick={() => void selectEntry(entry)}
                  title={entry.relative_path}
                >
                  {entry.is_dir ? (
                    <Folder size={15} />
                  ) : entry.is_ionity_note ? (
                    <img className="tree-note-icon" src="/brand/ionity-ai-file-64.png" alt="" />
                  ) : entry.is_skill ? (
                    <Sparkles size={14} color="var(--violet)" />
                  ) : (
                    <FileText size={14} />
                  )}
                  <span className="tr-name">{entry.name}</span>
                  {!entry.is_dir && entry.is_ionity_note ? <span className="badge badge-blue" style={{ padding: "0 6px", fontSize: 9.5 }}>memory</span> : null}
                  {!entry.is_dir && entry.indexed && !entry.is_ionity_note ? <span className="tr-indexed" title="Indexed for RAG" /> : null}
                  {!entry.is_dir ? <span className="tr-size">{formatBytes(entry.size)}</span> : null}
                </button>
              ))
            )}
          </div>
        </div>

        <div className="card preview-card">
          {openTabs.length > 0 ? (
            <div className="editor-tabs">
              {openTabs.map((tab) => {
                const isAct = tab.entry.relative_path === selected?.relative_path;
                const dirty = tab.content !== tab.savedContent;
                return (
                  <button
                    key={tab.entry.relative_path}
                    type="button"
                    className={cls("editor-tab", isAct && "active")}
                    onClick={() => void selectEntry(tab.entry)}
                    title={tab.entry.relative_path}
                  >
                    <span className="ellipsis">{tab.entry.name}</span>
                    {dirty ? <span className="editor-dirty" title="Unsaved changes" /> : null}
                    <span
                      className="pty-tab-x"
                      onClick={(e) => {
                        e.stopPropagation();
                        setOpenTabs((prev) => {
                          const next = prev.filter((x) => x.entry.relative_path !== tab.entry.relative_path);
                          if (isAct && next[0]) void selectEntry(next[0].entry);
                          else if (isAct) { setSelected(null); setPreview(null); }
                          return next;
                        });
                      }}
                    >
                      <X size={11} />
                    </span>
                  </button>
                );
              })}
            </div>
          ) : null}
          <div className="preview-head">
            <div className="grow">
              <div className="card-title">
                {selected ? (selected.is_ionity_note ? <img src="/brand/ionity-ai-file-64.png" alt="" width={17} height={17} /> : <FileCode2 size={16} />) : <FileCode2 size={16} />}
                <span className="ellipsis">{selected ? selected.name : "File preview"}</span>
              </div>
              <div className="card-sub ellipsis" title={selected?.relative_path}>{selected ? selected.relative_path : "Select a file to read it here without leaving Fusion"}</div>
            </div>
            {selected && !selected.is_dir ? (
              <div className="row gap-6" style={{ flex: "none", alignItems: "center" }}>
                {preview && !selected.is_ionity_note ? (
                  <button
                    type="button"
                    className={cls("btn btn-sm", activeTab && activeTab.content !== activeTab.savedContent ? "btn-primary" : "btn-secondary")}
                    onClick={() => void saveEditedFile()}
                    disabled={fsBusy}
                    title="Save file (Ctrl+S)"
                  >
                    <Save size={13} /> {activeTab && activeTab.content !== activeTab.savedContent ? "Save*" : "Save"}
                  </button>
                ) : null}
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => void downloadSelected()} title="Save a copy of this file">
                  <Download size={13} /> Download
                </button>
                <button type="button" className="icon-btn" title="Rename file" onClick={() => void renameSelected()}><Pencil size={13} /></button>
                <button type="button" className="icon-btn danger" title="Delete file" onClick={() => void deleteSelected()}><Trash2 size={13} /></button>
              </div>
            ) : null}
          </div>
          <div className="preview-body">
            {!selected ? (
              <div className="preview-placeholder">
                <div className="pp-icon"><FileCode2 size={22} /></div>
                <b>Your files, in context</b>
                <span>Click any text file to preview it. <span className="mono">.ionity.ai</span> notes open in the folder-memory viewer, and HTML <span className="mono">.ai</span> documents render as their normal HTML.</span>
                <div className="row wrap gap-6 mt-8" style={{ justifyContent: "center" }}>
                  <span className="badge badge-blue">{workspace.files_indexed} files indexed</span>
                  <span className="badge">{workspace.chunks} chunks</span>
                  {workspace.last_indexed ? <span className="badge">indexed {relativeTime(workspace.last_indexed)}</span> : null}
                </div>
              </div>
            ) : previewLoading ? (
              <div className="row muted"><Spinner /> Reading file…</div>
            ) : previewError ? (
              <div className="banner error"><CircleAlert size={15} /> <span>{previewError}</span></div>
            ) : preview ? (
              <>
                <div className="row wrap gap-6 mb-12">
                  <span className="badge">{formatBytes(preview.size)}</span>
                  <span className="badge">{preview.lines} lines</span>
                  {preview.truncated ? <span className="badge badge-amber">Truncated preview</span> : null}
                  {selected.is_skill ? <span className="badge badge-violet">Agent instruction</span> : null}
                </div>
                {!selected.is_ionity_note ? (
                  <CodeEditor
                    filePath={selected.relative_path}
                    value={activeTab ? activeTab.content : preview.content}
                    onChange={(next) => {
                      setEditDraft(next);
                      setOpenTabs((prev) => prev.map((t) => (t.entry.relative_path === selected.relative_path ? { ...t, content: next } : t)));
                    }}
                    onSave={() => void saveEditedFile()}
                  />
                ) : (
                  <pre className="preview-pre">{preview.content}</pre>
                )}
              </>
            ) : null}
          </div>
        </div>
      </div>

      <div className="split-main section-gap">
        <div className="card card-pad">
          <div className="card-head">
            <div>
              <div className="card-title"><FileText size={16} /> Folder memory · .ionity.ai</div>
              <div className="card-sub">{note ? note.alive.headline : "No folder note yet"}</div>
            </div>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => onOpenNote(`${workspace.path}/.ionity.ai`)}>
              Open full note
            </button>
          </div>

          {note ? (
            <>
              <div className="row wrap gap-6 mb-12">
                <span className={cls("badge", note.valid_chain ? "badge-green" : "badge-red")}><ShieldCheck size={11} /> {note.valid_chain ? "Append-only chain intact" : "Chain needs review"}</span>
                <span className="badge badge-blue">{note.total_entries} entries</span>
                <span className="badge">{formatBytes(note.html_size)}</span>
                <span className="badge">updated {relativeTime(note.updated_at)}</span>
              </div>
              {note.alive.recent_tags.length ? (
                <div className="row wrap gap-6 mb-12">
                  {note.alive.recent_tags.slice(0, 8).map((tag) => <span key={tag} className="tag">#{tag}</span>)}
                </div>
              ) : null}
              <div className="timeline">
                {note.entries.slice(0, 5).map((entry) => (
                  <div className="timeline-item" key={entry.seq}>
                    <div className={cls("timeline-icon", entry.kind)}><FileText size={14} /></div>
                    <div>
                      <div className="timeline-title"><span className="muted mono" style={{ fontWeight: 500, marginRight: 6 }}>#{entry.seq}</span>{entry.title}</div>
                      <div className="timeline-detail">{truncate(entry.summary || entry.details || "—", 160)}</div>
                      <div className="row wrap gap-6 mt-4">
                        <span className="badge">{entry.kind}</span>
                        {entry.actor ? <span className="badge">{entry.actor.hostname}</span> : null}
                        {entry.actor?.geo ? <span className="badge">{entry.actor.geo.city || entry.actor.geo.country}</span> : null}
                      </div>
                    </div>
                    <div className="timeline-time" title={formatShortDate(entry.timestamp)}>{relativeTime(entry.timestamp)}</div>
                  </div>
                ))}
              </div>
              <div className="row wrap gap-8 mt-12">
                <button type="button" className="btn btn-soft btn-sm" onClick={() => setNoteOpen(true)}><FilePlus2 size={14} /> Append note</button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => onOpenNote(`${workspace.path}/.ionity.ai`)}>View rendered HTML</button>
              </div>
            </>
          ) : (
            <div className="small muted">The folder note will be created the next time this workspace is opened or indexed.</div>
          )}
        </div>

        <div className="card card-pad">
          <div className="card-head">
            <div>
              <div className="card-title"><Database size={16} /> The living index</div>
              <div className="card-sub">How AEDi recalls this workspace</div>
            </div>
          </div>
          <div className="kv-grid">
            <div className="kv"><span className="k">Embedding engine</span><span className="v">{bootstrap.settings.embedding.engine === "ollama" ? `Ollama · ${bootstrap.settings.embedding.ollama_model}` : "Local concept vectors (offline)"}</span></div>
            <div className="kv"><span className="k">Retrieval</span><span className="v">Hybrid: vector cosine + keyword coverage</span></div>
            <div className="kv"><span className="k">Indexed files</span><span className="v">{workspace.files_indexed} files · {workspace.chunks} chunks</span></div>
            <div className="kv"><span className="k">Last indexed</span><span className="v">{workspace.last_indexed ? formatShortDate(workspace.last_indexed) : "Not yet"}</span></div>
            <div className="kv"><span className="k">Per-folder notes</span><span className="v">{bootstrap.settings.notes_per_folder ? "Every indexed folder" : "Workspace root only"}</span></div>
            <div className="kv"><span className="k">Auto-index on open</span><span className="v">{bootstrap.settings.auto_index ? "On" : "Off"}</span></div>
          </div>
          <div className="banner info mt-12">
            <Sparkles size={15} />
            <span>Every chat turn and agent run receives the latest entries from this <span className="mono">.ionity.ai</span> note, plus the most relevant indexed chunks and vault memories. Re-index after big changes to refresh the vectors.</span>
          </div>
          <div className="row wrap gap-8 mt-12">
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => onOpenNote(workspace.note_path)}><FileText size={14} /> Open .ionity.ai</button>
            <span className="small muted" style={{ alignSelf: "center" }}>Plain HTML · opens in any browser</span>
          </div>
        </div>
      </div>

      {newFileOpen ? (
        <Modal
          title="Create file in workspace"
          subtitle={workspace.path}
          icon={<FilePlus2 size={18} />}
          size="md"
          onClose={() => setNewFileOpen(false)}
          footer={
            <>
              <button type="button" className="btn btn-ghost" onClick={() => setNewFileOpen(false)}>Cancel</button>
              <button type="submit" form="ws-new-file-form" className="btn btn-primary" disabled={fsBusy || !newFileName.trim()}>
                {fsBusy ? <span className="spinner" /> : <FilePlus2 size={14} />} Create file
              </button>
            </>
          }
        >
          <form id="ws-new-file-form" className="col gap-12" onSubmit={createFile}>
            <div className="field">
              <label className="field-label" htmlFor="ws-new-file-name">File path</label>
              <input id="ws-new-file-name" className="input mono" value={newFileName} onChange={(e) => setNewFileName(e.target.value)} placeholder="notes/summary.md" autoFocus disabled={fsBusy} />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="ws-new-file-body">Content <span className="muted" style={{ fontWeight: 400 }}>(optional)</span></label>
              <textarea id="ws-new-file-body" className="textarea mono" rows={7} value={newFileBody} onChange={(e) => setNewFileBody(e.target.value)} placeholder="Write file content here…" disabled={fsBusy} />
            </div>
          </form>
        </Modal>
      ) : null}

      {newFolderOpen ? (
        <Modal
          title="Create folder in workspace"
          subtitle={workspace.path}
          icon={<FolderPlus size={18} />}
          size="sm"
          onClose={() => setNewFolderOpen(false)}
          footer={
            <>
              <button type="button" className="btn btn-ghost" onClick={() => setNewFolderOpen(false)}>Cancel</button>
              <button type="submit" form="ws-new-folder-form" className="btn btn-primary" disabled={fsBusy || !newFolderName.trim()}>
                {fsBusy ? <span className="spinner" /> : <FolderPlus size={14} />} Create folder
              </button>
            </>
          }
        >
          <form id="ws-new-folder-form" className="col gap-12" onSubmit={createFolder}>
            <div className="field">
              <label className="field-label" htmlFor="ws-new-folder-name">Folder path</label>
              <input id="ws-new-folder-name" className="input mono" value={newFolderName} onChange={(e) => setNewFolderName(e.target.value)} placeholder="docs/specs" autoFocus disabled={fsBusy} />
            </div>
          </form>
        </Modal>
      ) : null}

      {noteOpen ? (
        <Modal
          title="Append to folder memory"
          subtitle={`${workspace.path}\\.ionity.ai · new entry is hash-chained onto the existing log`}
          icon={<FilePlus2 size={18} />}
          size="md"
          onClose={() => setNoteOpen(false)}
          footer={
            <>
              <button type="button" className="btn btn-ghost" onClick={() => setNoteOpen(false)}>Cancel</button>
              <button type="submit" form="append-note-form" className="btn btn-primary" disabled={noteBusy || !noteTitle.trim()}>
                {noteBusy ? <span className="spinner" /> : <FilePlus2 size={15} />} Append entry
              </button>
            </>
          }
        >
          <form id="append-note-form" className="col gap-14" onSubmit={appendNote}>
            <div className="field">
              <label className="field-label" htmlFor="ws-note-title">What did you do?</label>
              <input id="ws-note-title" className="input" value={noteTitle} onChange={(e) => setNoteTitle(e.target.value)} placeholder="e.g. Reviewed auth flow and fixed token refresh" autoFocus disabled={noteBusy} />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="ws-note-details">Details</label>
              <textarea id="ws-note-details" className="textarea" value={noteDetails} onChange={(e) => setNoteDetails(e.target.value)} placeholder="Files touched, decisions, follow-ups…" rows={4} disabled={noteBusy} />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="ws-note-tags">Tags <span className="muted" style={{ fontWeight: 400 }}>(optional, comma separated)</span></label>
              <input id="ws-note-tags" className="input" value={noteTags} onChange={(e) => setNoteTags(e.target.value)} placeholder="review, auth, client" disabled={noteBusy} />
            </div>
            <div className="banner info">
              <ShieldCheck size={15} />
              <span>Appending never removes or rewrites earlier entries. Device, client, timezone{note?.entries[0]?.actor?.geo ? " and approximate location" : ""} are attached automatically.</span>
            </div>
          </form>
        </Modal>
      ) : null}
    </div>
  );
}
