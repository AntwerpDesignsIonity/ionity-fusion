import { useEffect, useMemo, useState, type FormEvent } from "react";
import { openPath, revealItemInDir } from "@tauri-apps/plugin-opener";
import {
  BookOpen,
  CircleAlert,
  ExternalLink,
  FileCode2,
  FileText,
  FolderOpen,
  Plus,
  Scale,
  ShieldCheck,
} from "lucide-react";
import { api } from "../lib/api";
import type { IonityFileView, LegalDocContent, LegalDocMeta } from "../lib/types";
import { basename, cls, formatBytes, formatDate, renderMarkdown, truncate } from "../lib/format";
import { CopyButton, Modal, Spinner, useToast } from "./ui";

function legalGroup(id: string): string {
  if (["summary", "eula", "ai-terms"].includes(id)) return "Fusion agreement";
  if (["terms", "privacy"].includes(id)) return "www.ionity.co.za";
  if (id.startsWith("policy986")) return "Policy 986 AED";
  if (id.startsWith("licence900") || id.startsWith("ionity-eula")) return "Licence AED 900 & Ionity EULA";
  return "Open-source licences";
}

export function LegalModal({
  initialDoc,
  onClose,
}: {
  initialDoc?: string;
  onClose: () => void;
}) {
  const [docs, setDocs] = useState<LegalDocMeta[]>([]);
  const [selected, setSelected] = useState(initialDoc ?? "eula");
  const [content, setContent] = useState<LegalDocContent | null>(null);
  const [loadingDocs, setLoadingDocs] = useState(true);
  const [loadingDoc, setLoadingDoc] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    api.getLegalDocuments()
      .then(setDocs)
      .catch((err) => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => setLoadingDocs(false));
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoadingDoc(true);
    setError("");
    api.readLegalDocument(selected)
      .then((doc) => { if (!cancelled) setContent(doc); })
      .catch((err) => { if (!cancelled) { setContent(null); setError(err instanceof Error ? err.message : String(err)); } })
      .finally(() => { if (!cancelled) setLoadingDoc(false); });
    return () => { cancelled = true; };
  }, [selected]);

  const groups = useMemo(() => {
    const map = new Map<string, LegalDocMeta[]>();
    for (const doc of docs) {
      const key = legalGroup(doc.id);
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(doc);
    }
    return [...map.entries()];
  }, [docs]);

  const meta = content?.meta ?? docs.find((d) => d.id === selected) ?? null;
  const isMarkdown = meta?.kind === "md";
  const isPdf = meta?.kind === "pdf";

  const openPdf = async () => {
    if (!meta?.abs_path) return;
    try {
      await openPath(meta.abs_path);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <Modal
      title="Ionity Fusion legal pack"
      subtitle="IF-LEGAL-2026.1 · Policy 986 AED · Licence AED 900 · originals prevail"
      icon={<Scale size={18} />}
      size="xl"
      flush
      onClose={onClose}
      footer={
        <>
          <span className="small muted grow" style={{ textAlign: "left" }}>
            Original instruments and the live pages at ionity.co.za control if this pack differs. Not legal advice.
          </span>
          <button type="button" className="btn btn-secondary" onClick={onClose}>Done</button>
        </>
      }
    >
      <div className="legal-layout" style={{ height: "min(72vh, 700px)" }}>
        <div className="legal-nav">
          {loadingDocs ? (
            <div className="row muted small" style={{ padding: 12 }}><Spinner /> Loading documents…</div>
          ) : (
            groups.map(([group, items]) => (
              <div key={group}>
                <div className="legal-group-label">{group}</div>
                {items.map((doc) => (
                  <button key={doc.id} type="button" className={cls("legal-item", selected === doc.id && "active")} onClick={() => setSelected(doc.id)}>
                    {doc.kind === "pdf" ? <BookOpen size={14} /> : <FileText size={14} />}
                    <span className="grow">{doc.title}</span>
                    {doc.optional ? <span className="badge badge-red">missing</span> : doc.kind === "pdf" ? <span className="badge">PDF</span> : null}
                  </button>
                ))}
              </div>
            ))
          )}
        </div>

        <div className="legal-content">
          {error ? <div className="banner error mb-12"><CircleAlert size={15} /> <span>{error}</span></div> : null}
          {loadingDoc ? (
            <div className="row muted"><Spinner /> Reading document…</div>
          ) : content && meta ? (
            <>
              <div className="lc-head">
                <div>
                  <div className="lc-title">{meta.title}</div>
                  <div className="lc-desc">{meta.description}</div>
                  <div className="row wrap gap-6 mt-8">
                    <span className="badge badge-blue">{meta.file}</span>
                    <span className="badge">{formatBytes(meta.bytes)}</span>
                    {isPdf ? <span className="badge badge-violet">Original PDF</span> : null}
                  </div>
                </div>
                {isPdf ? (
                  <button type="button" className="btn btn-primary btn-sm" onClick={openPdf}>
                    <ExternalLink size={14} /> Open PDF
                  </button>
                ) : null}
              </div>
              {isMarkdown ? (
                <div className="legal-md" dangerouslySetInnerHTML={{ __html: renderMarkdown(content.content) }} />
              ) : (
                <pre className="legal-pre">{content.content}</pre>
              )}
            </>
          ) : null}
        </div>
      </div>
    </Modal>
  );
}

export function NoteViewer({
  path,
  onClose,
  onChanged,
}: {
  path: string;
  onClose: () => void;
  onChanged?: () => void;
}) {
  const toast = useToast();
  const [view, setView] = useState<IonityFileView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<"rendered" | "source">("rendered");
  const [title, setTitle] = useState("");
  const [details, setDetails] = useState("");
  const [appending, setAppending] = useState(false);

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      setView(await api.readIonityFile(path));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);

  const append = async (event: FormEvent) => {
    event.preventDefault();
    if (!view?.note || !title.trim()) return;
    setAppending(true);
    try {
      await api.appendFolderNote(view.note.folder, title.trim(), details.trim(), ["note"], undefined);
      setTitle("");
      setDetails("");
      await load();
      onChanged?.();
      toast("success", "Entry appended to .ionity.ai — history was preserved.");
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setAppending(false);
    }
  };

  const note = view?.note ?? null;
  const folderLabel = note ? (note.folder === note.workspace ? "workspace root" : basename(note.folder)) : "";

  return (
    <Modal
      title={view ? view.name : basename(path)}
      subtitle={view?.note ? `${view.note.folder} · append-only folder memory` : truncate(path, 96)}
      icon={<img src="/brand/ionity-ai-file-64.png" alt="" width={26} height={26} />}
      size="xl"
      flush
      onClose={onClose}
    >
      <div className="note-viewer" style={{ height: "min(80vh, 780px)" }}>
        <div className="note-toolbar">
          <div className="segmented">
            <button type="button" className={tab === "rendered" ? "active" : ""} onClick={() => setTab("rendered")}>
              <FileText size={13} /> Rendered HTML
            </button>
            <button type="button" className={tab === "source" ? "active" : ""} onClick={() => setTab("source")}>
              <FileCode2 size={13} /> Source / text
            </button>
          </div>
          {note ? (
            <>
              <span className={cls("badge", note.valid_chain ? "badge-green" : "badge-red")}>
                <ShieldCheck size={11} /> {note.valid_chain ? "Hash chain intact" : "Chain broken"}
              </span>
              <span className="badge badge-blue">{note.total_entries} entries</span>
              <span className="badge">{formatBytes(note.html_size)}</span>
              {note.folder !== note.workspace ? <span className="badge">folder: {folderLabel}</span> : null}
            </>
          ) : (
            <span className="badge badge-violet">HTML .ai document</span>
          )}
          <span className="grow" />
          <CopyButton value={path} label="Copy file path" />
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => revealItemInDir(path).catch((e) => toast("error", String(e)))}>
            <FolderOpen size={14} /> Show in Explorer
          </button>
        </div>

        <div className="note-body" style={{ padding: tab === "rendered" && !loading ? 12 : 16, background: tab === "rendered" ? "var(--surface-2)" : undefined }}>
          {loading ? (
            <div className="row muted" style={{ padding: 16 }}><Spinner /> Reading {basename(path)}…</div>
          ) : error ? (
            <div className="banner error"><CircleAlert size={15} /> <span>{error}</span></div>
          ) : view ? (
            <>
              {note && !note.valid_chain ? (
                <div className="banner warn mb-12">
                  <CircleAlert size={15} />
                  <span><b>Integrity check failed.</b> {note.chain_error ?? "The hash chain did not verify."} Fusion will refuse to append to this note until you review or restore it.</span>
                </div>
              ) : null}
              {tab === "rendered" ? (
                <iframe className="note-iframe" title={view.name} sandbox="" srcDoc={view.html} style={{ height: "100%" }} />
              ) : (
                <pre className="source-pre">{view.html}</pre>
              )}
            </>
          ) : null}
        </div>

        {note && view ? (
          <form className="note-append" onSubmit={append}>
            <div className="field">
              <label className="field-label" htmlFor="note-title">Append a note</label>
              <input id="note-title" className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="What did you do here?" disabled={appending || !note.valid_chain} />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="note-details">&nbsp;</label>
              <input id="note-details" className="input" value={details} onChange={(e) => setDetails(e.target.value)} placeholder="Optional detail — files, decisions, follow-ups" disabled={appending || !note.valid_chain} />
            </div>
            <button type="submit" className="btn btn-primary" disabled={appending || !title.trim() || !note.valid_chain}>
              {appending ? <span className="spinner" /> : <Plus size={15} />} Append
            </button>
          </form>
        ) : null}
      </div>
    </Modal>
  );
}
