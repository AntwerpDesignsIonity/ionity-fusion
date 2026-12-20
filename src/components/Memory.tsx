import { useCallback, useEffect, useState, type FormEvent } from "react";
import { open, save } from "@tauri-apps/plugin-dialog";
import {
  Brain,
  CircleAlert,
  Database,
  Download,
  FileText,
  KeyRound,
  Link2,
  Network,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
} from "lucide-react";
import { api } from "../lib/api";
import type { Bootstrap, Dashboard, MemoryView, Relation, SearchHit } from "../lib/types";
import { cls, formatBytes, formatDate, parseList, relativeTime, truncate } from "../lib/format";
import { EmptyState, Modal, SearchResults, Spinner, useToast } from "./ui";

type MemoryModal = { mode: "new" } | { mode: "edit"; memory: MemoryView } | null;
type TransferModal = "export" | "import" | null;

export function Memory({
  dashboard,
  bootstrap,
  onRefresh,
}: {
  dashboard: Dashboard;
  bootstrap: Bootstrap;
  onRefresh: () => Promise<void>;
}) {
  const toast = useToast();
  const [memories, setMemories] = useState<MemoryView[]>([]);
  const [relations, setRelations] = useState<Relation[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [memoryModal, setMemoryModal] = useState<MemoryModal>(null);
  const [transferModal, setTransferModal] = useState<TransferModal>(null);
  const [importingFiles, setImportingFiles] = useState(false);

  // Retrieval test panel
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [retrieving, setRetrieving] = useState(false);
  const [searched, setSearched] = useState(false);
  const [workspaceOnly, setWorkspaceOnly] = useState(false);

  // Memory form
  const [mId, setMId] = useState<string | null>(null);
  const [mTitle, setMTitle] = useState("");
  const [mContent, setMContent] = useState("");
  const [mTags, setMTags] = useState("");
  const [mPaths, setMPaths] = useState("");
  const [mLinks, setMLinks] = useState<string[]>([]);
  const [mBusy, setMBusy] = useState(false);

  // Transfer forms
  const [passphrase, setPassphrase] = useState("");
  const [passphrase2, setPassphrase2] = useState("");
  const [merge, setMerge] = useState(true);
  const [importPath, setImportPath] = useState("");
  const [transferBusy, setTransferBusy] = useState(false);
  const [transferError, setTransferError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const [list, rels] = await Promise.all([api.listMemories(), api.getMemoryRelations()]);
      setMemories(list);
      setRelations(rels);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const openNew = () => {
    setMId(null);
    setMTitle("");
    setMContent("");
    setMTags("");
    setMPaths("");
    setMLinks([]);
    setMemoryModal({ mode: "new" });
  };

  const openEdit = (memory: MemoryView) => {
    setMId(memory.id);
    setMTitle(memory.title);
    setMContent(memory.content);
    setMTags(memory.tags.join(", "));
    setMPaths(memory.related_paths.join(", "));
    setMLinks(memory.links);
    setMemoryModal({ mode: "edit", memory });
  };

  const saveMemory = async (event: FormEvent) => {
    event.preventDefault();
    if (!mTitle.trim() || !mContent.trim()) return;
    setMBusy(true);
    try {
      const editing = memoryModal?.mode === "edit" ? memoryModal.memory : null;
      await api.saveMemory({
        id: mId,
        title: mTitle.trim(),
        content: mContent.trim(),
        tags: parseList(mTags),
        links: mLinks,
        related_paths: parseList(mPaths),
        workspace_path: editing ? editing.workspace_path : null,
      });
      setMemoryModal(null);
      await load();
      await onRefresh();
      toast("success", mId ? "Memory updated and re-embedded." : "Memory saved to the encrypted vault.");
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setMBusy(false);
    }
  };

  const removeMemory = async (memory: MemoryView) => {
    if (!window.confirm(`Remove “${memory.title}” from the memory vault? Existing .ionity.ai log entries stay as evidence.`)) return;
    try {
      await api.deleteMemory(memory.id);
      await load();
      await onRefresh();
      toast("success", "Memory removed from the vault.");
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    }
  };

  const retrieve = async (event?: FormEvent) => {
    event?.preventDefault();
    if (!query.trim()) return;
    setRetrieving(true);
    setSearched(true);
    try {
      setHits(await api.ragSearch(query, 8, workspaceOnly));
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setRetrieving(false);
    }
  };

  const openTransfer = (kind: TransferModal) => {
    setPassphrase("");
    setPassphrase2("");
    setMerge(true);
    setTransferError("");
    setImportPath("");
    setTransferModal(kind);
  };

  const doExport = async (event: FormEvent) => {
    event.preventDefault();
    if (passphrase.length < 8) { setTransferError("Use an export passphrase of at least 8 characters."); return; }
    if (passphrase !== passphrase2) { setTransferError("The passphrases do not match."); return; }
    setTransferBusy(true);
    setTransferError("");
    try {
      const target = await save({
        title: "Save encrypted Ionity vault export",
        defaultPath: `ionity-fusion-export-${new Date().toISOString().slice(0, 10)}.ionityvault`,
        filters: [{ name: "Ionity encrypted vault", extensions: ["ionityvault"] }],
      });
      if (!target) return;
      const result = await api.exportVault(typeof target === "string" ? target : String(target), passphrase);
      setTransferModal(null);
      await load();
      await onRefresh();
      toast("success", `Encrypted export saved (${formatBytes(result.bytes)}): ${result.memories} memories, ${result.chunks} chunks, ${result.skills} custom skills. Credentials excluded.`);
    } catch (err) {
      setTransferError(err instanceof Error ? err.message : String(err));
    } finally {
      setTransferBusy(false);
    }
  };

  const pickImport = async () => {
    try {
      const picked = await open({ title: "Choose an Ionity vault export", multiple: false, filters: [{ name: "Ionity encrypted vault", extensions: ["ionityvault"] }] });
      if (typeof picked === "string") setImportPath(picked);
    } catch (err) {
      setTransferError(err instanceof Error ? err.message : String(err));
    }
  };

  const doImport = async (event: FormEvent) => {
    event.preventDefault();
    if (!importPath) { setTransferError("Choose an .ionityvault export first."); return; }
    if (!passphrase) { setTransferError("Enter the export passphrase."); return; }
    setTransferBusy(true);
    setTransferError("");
    try {
      const result = await api.importVault(importPath, passphrase, merge);
      setTransferModal(null);
      await load();
      await onRefresh();
      toast("success", `Vault imported: ${result.memories_added} memories added, ${result.memories_updated} updated, ${result.chunks_loaded} chunks loaded, ${result.chats_added} chats, ${result.skills_loaded} custom skills.`);
    } catch (err) {
      setTransferError(err instanceof Error ? err.message : String(err));
    } finally {
      setTransferBusy(false);
    }
  };

  const importMemoryFiles = async () => {
    if (importingFiles) return;
    try {
      const picked = await open({
        title: "Import memories from Markdown, text, JSON, JSONL or CSV",
        multiple: true,
        filters: [{ name: "Memory files", extensions: ["md", "markdown", "txt", "json", "jsonl", "csv"] }],
      });
      const list = Array.isArray(picked) ? picked : picked ? [picked] : [];
      if (!list.length) return;
      setImportingFiles(true);
      const result = await api.importMemories(list);
      await load();
      await onRefresh();
      if (result.imported > 0) toast("success", `Imported ${result.imported} memories from ${result.files} file${result.files === 1 ? "" : "s"}.${result.errors.length ? ` ${result.errors.length} item(s) skipped.` : ""}`);
      else toast("error", result.errors[0] ?? "No readable memories were found in those files.");
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setImportingFiles(false);
    }
  };

  const activeWs = dashboard.workspace?.path ?? null;

  return (
    <div className="page fade-in">
      <div className="page-head">
        <div>
          <div className="eyebrow"><Brain size={13} /> Memory &amp; RAG</div>
          <h1 className="page-title" style={{ marginTop: 6 }}>A memory vault AEDi actually uses</h1>
          <p className="page-sub">Save durable facts, preferences and decisions. Memories are encrypted at rest, linked to files and other memories, and retrieved first in every grounded answer.</p>
        </div>
        <div className="row wrap gap-8" style={{ flex: "none", justifyContent: "flex-end" }}>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void importMemoryFiles()} disabled={importingFiles} title="Import memories from Markdown, text, JSON, JSONL or CSV files"><Upload size={14} /> {importingFiles ? "Importing…" : "Import files"}</button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => openTransfer("import")} title="Import an encrypted .ionityvault export"><Download size={14} /> Import vault</button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => openTransfer("export")}><Upload size={14} /> Export</button>
          <button type="button" className="btn btn-primary btn-sm" onClick={openNew}><Plus size={15} /> Add memory</button>
        </div>
      </div>

      <div className="grid-3 mb-16">
        <div className="card stat-card">
          <div className="stat-top"><span>Memories in vault</span><span className="stat-icon violet"><Brain size={15} /></span></div>
          <div className="stat-value">{memories.length}</div>
          <div className="stat-sub">Durable knowledge, not file copies</div>
        </div>
        <div className="card stat-card">
          <div className="stat-top"><span>Indexed chunks</span><span className="stat-icon"><Database size={15} /></span></div>
          <div className="stat-value">{dashboard.chunks}</div>
          <div className="stat-sub">From {dashboard.workspace?.files_indexed ?? 0} files in {dashboard.workspace?.name ?? "no workspace"}</div>
        </div>
        <div className="card stat-card">
          <div className="stat-top"><span>Vector engine</span><span className="stat-icon green"><ShieldCheck size={15} /></span></div>
          <div className="stat-value" style={{ fontSize: 19, paddingTop: 5 }}>{bootstrap.settings.embedding.engine === "ollama" ? `Ollama ${bootstrap.settings.embedding.ollama_model}` : "Local vectors"}</div>
          <div className="stat-sub">{bootstrap.settings.embedding.engine === "ollama" ? "Real embeddings via your local Ollama server" : "Offline concept-hash vectors · no download"}</div>
        </div>
      </div>

      {loadError ? <div className="banner error mb-16"><CircleAlert size={15} /> {loadError}</div> : null}

      <div className="split-main">
        <div className="col gap-14">
          {loading ? (
            <div className="card card-pad row muted"><Spinner /> Loading memories…</div>
          ) : memories.length === 0 ? (
            <EmptyState
              icon={<Brain size={22} />}
              title="Nothing worth remembering yet"
              action={
                <div className="row wrap gap-8" style={{ justifyContent: "center" }}>
                  <button type="button" className="btn btn-primary" onClick={openNew}><Plus size={15} /> Add your first memory</button>
                  <button type="button" className="btn btn-secondary" onClick={() => void importMemoryFiles()} disabled={importingFiles}><Upload size={15} /> {importingFiles ? "Importing…" : "Import memories"}</button>
                </div>
              }
            >
              Try “The client prefers Afrikaans summaries”, “Production deploys need Johan's approval” or “This repo uses pnpm, not npm”. AEDi retrieves these before answering and cites them as [M1], [M2]…
            </EmptyState>
          ) : (
            memories.map((memory) => (
              <article className="card memory-card" key={memory.id}>
                <div className="row-between" style={{ alignItems: "flex-start" }}>
                  <div className="grow">
                    <div className="mc-title">{memory.title}</div>
                    {memory.tags.length ? (
                      <div className="row wrap gap-6 mt-4">
                        {memory.tags.map((tag) => <span key={tag} className="tag">#{tag}</span>)}
                      </div>
                    ) : null}
                  </div>
                  <div className="row gap-4" style={{ flex: "none" }}>
                    <button type="button" className="icon-btn" title="Edit memory" onClick={() => openEdit(memory)}><Pencil size={14} /></button>
                    <button type="button" className="icon-btn danger" title="Remove memory" onClick={() => void removeMemory(memory)}><Trash2 size={14} /></button>
                  </div>
                </div>
                <div className="mc-content">{memory.content}</div>
                {memory.linked_titles.length || memory.related_paths.length ? (
                  <div className="row wrap gap-6">
                    {memory.linked_titles.map((title, i) => (
                      <span key={`${title}-${i}`} className="badge badge-violet"><Link2 size={11} /> {title}</span>
                    ))}
                    {memory.related_paths.map((path) => (
                      <span key={path} className="badge"><FileText size={11} /> {path}</span>
                    ))}
                  </div>
                ) : null}
                <div className="mc-foot">
                  <span className="badge badge-blue">{memory.embed_engine === "ollama" ? "Ollama vectors" : "Local vectors"}</span>
                  {memory.workspace_path ? <span className="ellipsis" title={memory.workspace_path}>scoped to {truncate(memory.workspace_path, 34)}</span> : <span>global memory</span>}
                  <span style={{ marginLeft: "auto" }} title={formatDate(memory.updated_at)}>updated {relativeTime(memory.updated_at)}</span>
                </div>
              </article>
            ))
          )}
        </div>

        <div className="col gap-14">
          <div className="card card-pad">
            <div className="card-head">
              <div>
                <div className="card-title"><Search size={16} /> Test retrieval</div>
                <div className="card-sub">See exactly what AEDi pulls from the index, memories and notes before answering</div>
              </div>
            </div>
            <form className="col gap-8" onSubmit={retrieve}>
              <div className="retrieval-box">
                <div className="input-wrap grow">
                  <Search size={15} />
                  <input className="input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="e.g. How does authentication work?" />
                </div>
                <button type="submit" className="btn btn-primary" disabled={retrieving || !query.trim()}>
                  {retrieving ? <span className="spinner" /> : <Search size={14} />} Retrieve
                </button>
              </div>
              <label className="row gap-6 small muted" style={{ cursor: "pointer" }}>
                <input type="checkbox" checked={workspaceOnly} onChange={(e) => setWorkspaceOnly(e.target.checked)} disabled={!activeWs} />
                Only {dashboard.workspace ? dashboard.workspace.name : "the active workspace"}{activeWs ? "" : " (open a folder first)"}
              </label>
            </form>
            {searched ? (
              <div className="mt-12" style={{ paddingTop: 10, borderTop: "1px solid var(--line)" }}>
                <div className="row-between mb-8">
                  <span className="eyebrow">Top results</span>
                  <span className="small muted">{retrieving ? "Retrieving…" : `${hits.length} hits · blended score`}</span>
                </div>
                <SearchResults hits={hits} loading={retrieving} query={query} emptyText="Nothing relevant yet. Save a memory here, or open and index a workspace." />
              </div>
            ) : (
              <div className="banner info mt-12">
                <Database size={15} />
                <span>Retrieval blends <b>vector cosine similarity</b> with <b>keyword coverage</b>. Memories get a small priority boost so your durable preferences are not drowned out by files.</span>
              </div>
            )}
          </div>

          <div className="card card-pad">
            <div className="card-head">
              <div>
                <div className="card-title"><Network size={16} /> Links &amp; relations</div>
                <div className="card-sub">Explicit links, related files and shared tags</div>
              </div>
              <span className="badge">{relations.length}</span>
            </div>
            {relations.length === 0 ? (
              <div className="small muted">Add tags, link memories to each other or relate them to files — the connections appear here and help AEDi follow context.</div>
            ) : (
              <div>
                {relations.slice(0, 14).map((rel, idx) => (
                  <div className="relation-row" key={`${rel.from}-${rel.to}-${idx}`}>
                    <span className={cls("badge", rel.kind === "link" ? "badge-violet" : rel.kind === "file" ? "badge-blue" : "")}>{rel.kind === "link" ? "memory link" : rel.kind === "file" ? "file" : "shared tag"}</span>
                    <span className="rr-label" title={rel.label}>{rel.label}</span>
                  </div>
                ))}
                {relations.length > 14 ? <div className="small muted mt-8">+ {relations.length - 14} more relations</div> : null}
              </div>
            )}
          </div>

          <div className="card card-pad">
            <div className="row-start gap-10">
              <div className="stat-icon violet" style={{ width: 34, height: 34 }}><ShieldCheck size={16} /></div>
              <div className="small muted" style={{ lineHeight: 1.6 }}>
                <b style={{ color: "var(--ink)" }}>Encrypted and portable.</b> The vault is sealed with AES-256-GCM. Export bundles carry memories, chunks, chats and custom skills inside a fresh passphrase-encrypted file — API keys and connector secrets are never included.
              </div>
            </div>
          </div>
        </div>
      </div>

      {memoryModal ? (
        <Modal
          title={memoryModal.mode === "edit" ? "Edit memory" : "Add a memory"}
          subtitle="Stored encrypted in your vault and retrieved before answers. Do not paste secrets or API keys."
          icon={<Brain size={18} />}
          size="lg"
          onClose={() => setMemoryModal(null)}
          footer={
            <>
              <button type="button" className="btn btn-ghost" onClick={() => setMemoryModal(null)}>Cancel</button>
              <button type="submit" form="memory-form" className="btn btn-primary" disabled={mBusy || !mTitle.trim() || !mContent.trim()}>
                {mBusy ? <span className="spinner" /> : <Brain size={15} />} {mId ? "Save changes" : "Save memory"}
              </button>
            </>
          }
        >
          <form id="memory-form" className="col gap-12" onSubmit={saveMemory}>
            <div className="field">
              <label className="field-label" htmlFor="mem-title">Title</label>
              <input id="mem-title" className="input" value={mTitle} onChange={(e) => setMTitle(e.target.value)} placeholder="Short, memorable heading" autoFocus disabled={mBusy} />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="mem-content">What should AEDi remember?</label>
              <textarea id="mem-content" className="textarea" rows={5} value={mContent} onChange={(e) => setMContent(e.target.value)} placeholder="A preference, decision, client fact or correction — with enough context to be useful later." disabled={mBusy} />
            </div>
            <div className="form-grid">
              <div className="field">
                <label className="field-label" htmlFor="mem-tags">Tags</label>
                <input id="mem-tags" className="input" value={mTags} onChange={(e) => setMTags(e.target.value)} placeholder="client, preference, pricing" disabled={mBusy} />
                <div className="field-hint">Comma separated. Tags create shared-tag relations.</div>
              </div>
              <div className="field">
                <label className="field-label" htmlFor="mem-paths">Related files</label>
                <input id="mem-paths" className="input" value={mPaths} onChange={(e) => setMPaths(e.target.value)} placeholder="src/auth.rs, docs/pricing.md" disabled={mBusy} />
                <div className="field-hint">Workspace-relative paths, comma separated.</div>
              </div>
            </div>
            <div className="field">
              <span className="field-label">Link to other memories</span>
              {memories.filter((m) => m.id !== mId).length === 0 ? (
                <div className="small muted">Save another memory first to link them.</div>
              ) : (
                <div className="row wrap gap-8" style={{ maxHeight: 132, overflowY: "auto", padding: 2 }}>
                  {memories.filter((m) => m.id !== mId).map((m) => {
                    const checked = mLinks.includes(m.id);
                    return (
                      <label key={m.id} className={cls("tag", checked && "badge-blue")} style={{ cursor: "pointer", padding: "5px 9px", fontSize: 12 }}>
                        <input type="checkbox" checked={checked} onChange={(e) => setMLinks((prev) => e.target.checked ? [...prev, m.id] : prev.filter((id) => id !== m.id))} style={{ marginRight: 5 }} />
                        {m.title}
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
            {memoryModal.mode === "edit" && memoryModal.memory.workspace_path ? (
              <div className="banner info"><FileText size={15} /><span>Scoped to <b>{memoryModal.memory.workspace_path}</b>. Scoped memories are still available globally, but are preferred when that workspace is active.</span></div>
            ) : null}
          </form>
        </Modal>
      ) : null}

      {transferModal === "export" ? (
        <Modal
          title="Export encrypted vault"
          subtitle="Creates an .ionityvault file you can move to another PC. API keys and connector secrets are not exported."
          icon={<Download size={18} />}
          size="md"
          onClose={() => setTransferModal(null)}
          footer={
            <>
              <button type="button" className="btn btn-ghost" onClick={() => setTransferModal(null)}>Cancel</button>
              <button type="submit" form="export-form" className="btn btn-primary" disabled={transferBusy}>
                {transferBusy ? <span className="spinner" /> : <Download size={15} />} {transferBusy ? "Encrypting…" : "Choose file & export"}
              </button>
            </>
          }
        >
          <form id="export-form" className="col gap-12" onSubmit={doExport}>
            <div className="banner info">
              <ShieldCheck size={15} />
              <span>Includes memories, indexed chunks and vectors, conversations, activity and custom skills. Built-in skills travel with the app. The export gets its own AES-256-GCM key derived from this passphrase.</span>
            </div>
            <div className="field">
              <label className="field-label" htmlFor="exp-pass"><KeyRound size={13} /> Export passphrase</label>
              <input id="exp-pass" className="input" type="password" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} placeholder="At least 8 characters" autoFocus disabled={transferBusy} />
              <div className="field-hint">You will need this passphrase to import the file. Ionity cannot recover it.</div>
            </div>
            <div className="field">
              <label className="field-label" htmlFor="exp-pass2">Confirm passphrase</label>
              <input id="exp-pass2" className="input" type="password" value={passphrase2} onChange={(e) => setPassphrase2(e.target.value)} placeholder="Repeat it" disabled={transferBusy} />
            </div>
            {transferError ? <div className="banner error"><CircleAlert size={15} /> {transferError}</div> : null}
          </form>
        </Modal>
      ) : null}

      {transferModal === "import" ? (
        <Modal
          title="Import encrypted vault"
          subtitle="Loads memories, chunks, conversations and custom skills from an .ionityvault export. Your local API keys stay untouched."
          icon={<Upload size={18} />}
          size="md"
          onClose={() => setTransferModal(null)}
          footer={
            <>
              <button type="button" className="btn btn-ghost" onClick={() => setTransferModal(null)}>Cancel</button>
              <button type="submit" form="import-form" className="btn btn-primary" disabled={transferBusy || !importPath || !passphrase}>
                {transferBusy ? <span className="spinner" /> : <Upload size={15} />} {transferBusy ? "Decrypting & indexing…" : "Import vault"}
              </button>
            </>
          }
        >
          <form id="import-form" className="col gap-12" onSubmit={doImport}>
            <div className="field">
              <span className="field-label">Export file</span>
              <div className="row gap-8">
                <input className="input mono" style={{ fontSize: 12 }} readOnly value={importPath} placeholder="No .ionityvault file selected" />
                <button type="button" className="btn btn-secondary" onClick={() => void pickImport()} disabled={transferBusy}><FileText size={14} /> Choose…</button>
              </div>
            </div>
            <div className="field">
              <label className="field-label" htmlFor="imp-pass"><KeyRound size={13} /> Export passphrase</label>
              <input id="imp-pass" className="input" type="password" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} placeholder="The passphrase used when exporting" disabled={transferBusy} />
            </div>
            <div className="check-row">
              <input id="imp-merge" type="checkbox" checked={merge} onChange={(e) => setMerge(e.target.checked)} disabled={transferBusy} />
              <label htmlFor="imp-merge" style={{ cursor: "pointer" }}>
                <b>Merge with what is already here</b>
                <div className="field-hint" style={{ marginTop: 2 }}>Newer versions of the same memory win and missing memories are added. Indexed vectors replace the imported workspaces so the AI can search them immediately. Turn off to import memories and skills only when they do not already exist.</div>
              </label>
            </div>
            {transferError ? <div className="banner error"><CircleAlert size={15} /> {transferError}</div> : null}
          </form>
        </Modal>
      ) : null}
    </div>
  );
}
