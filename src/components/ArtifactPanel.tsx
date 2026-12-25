import { useMemo, useState } from "react";
import { CheckCircle2, Code2, Download, FileText, Image as ImageIcon, ListChecks, MessageSquarePlus, Send, ShieldCheck, Terminal, Trash2, X } from "lucide-react";
import type { ChatMessage, ToolActivity } from "../lib/types";
import { cls } from "../lib/format";

export interface ArtifactComment {
  id: string;
  lineIndex: number;
  linePreview: string;
  note: string;
}

type ArtifactKind = "Implementation Plan" | "Task List" | "Walkthrough & Changes" | "Test Report" | "Structured Artifact";

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch] || ch));
}

function downloadFile(name: string, content: string, mime: string) {
  const blob = new Blob([content], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function slug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "artifact";
}

const MEDIA_EXT = /\.(png|jpe?g|gif|webp|bmp|svg|mp4|webm|mov|mkv|avi|m4v)$/i;

function evidenceBuckets(tools: ToolActivity[], attachments: string[]) {
  const edits = tools.filter((t) => t.kind === "edit");
  const commands = tools.filter((t) => t.kind === "command");
  const other = tools.filter((t) => t.kind !== "edit" && t.kind !== "command");
  const media = attachments.filter((p) => MEDIA_EXT.test(p));
  const files = attachments.filter((p) => !MEDIA_EXT.test(p));
  return { edits, commands, other, media, files };
}

export function ArtifactPanel({
  message,
  onClose,
  onApprovePlan,
  onSendComments,
}: {
  message: ChatMessage;
  onClose: () => void;
  onApprovePlan: (text: string) => void;
  onSendComments: (feedbackPrompt: string) => void;
}) {
  const lines = useMemo(() => message.content.split(/\r?\n/), [message.content]);
  const [checkedTasks, setCheckedTasks] = useState<Record<number, boolean>>({});
  const [activeLine, setActiveLine] = useState<number | null>(null);
  const [draftComment, setDraftComment] = useState("");
  const [comments, setComments] = useState<ArtifactComment[]>([]);
  const [reviewed, setReviewed] = useState(false);

  const kind: ArtifactKind = useMemo(() => {
    const low = message.content.toLowerCase();
    if (/##\s*(implementation )?plan|step 1|^\s*1\.\s+/m.test(low)) return "Implementation Plan";
    if (/-\s*\[[ x]\]/i.test(message.content)) return "Task List";
    if (message.tools.some((t) => t.kind === "edit")) return "Walkthrough & Changes";
    if (message.tools.some((t) => t.kind === "command") && /\b(test|tests|passed|failed|build|check|verify|lint)\b/i.test(message.content)) return "Test Report";
    return "Structured Artifact";
  }, [message.content, message.tools]);

  const evidence = useMemo(() => evidenceBuckets(message.tools, message.attachments || []), [message.tools, message.attachments]);
  const hasEvidence = evidence.edits.length + evidence.commands.length + evidence.other.length + evidence.media.length + evidence.files.length > 0;

  const addComment = () => {
    if (activeLine === null || !draftComment.trim()) return;
    const preview = (lines[activeLine] ?? "").trim().slice(0, 90);
    setComments((prev) => [
      ...prev,
      { id: `${Date.now()}-${activeLine}`, lineIndex: activeLine, linePreview: preview, note: draftComment.trim() },
    ]);
    setDraftComment("");
    setActiveLine(null);
  };

  const submitAllComments = () => {
    if (!comments.length) return;
    const body = comments
      .map((c, idx) => `${idx + 1}. Line ${c.lineIndex + 1} (\`${c.linePreview}\`): ${c.note}`)
      .join("\n");
    onSendComments(`Review comments on your ${kind}:\n${body}\n\nPlease update the plan/implementation to address each comment.`);
    onClose();
  };

  const approve = () => {
    if (!reviewed) return;
    const prompt = kind === "Implementation Plan"
      ? "Plan approved - proceed to execute these steps now in Agent mode and verify the result."
      : kind === "Walkthrough & Changes" || kind === "Test Report"
        ? "Changes approved - verify the edits listed, run the relevant tests and checks, and report any remaining issues with exact file paths."
        : "Artifact approved - proceed and verify the result.";
    onApprovePlan(prompt);
    onClose();
  };

  const artifactMarkdown = () => {
    const out: string[] = [];
    out.push(`# ${kind}`, "");
    out.push(`- Source: Ionity Fusion chat ${message.id}`);
    out.push(`- Message mode: ${message.mode}`);
    out.push(`- Created: ${message.created_at}`);
    out.push(`- Reviewed in the approval gate: ${reviewed ? "yes" : "no"}`);
    out.push("", "## Content", "", message.content || "_(empty)_", "");
    if (hasEvidence) {
      out.push("## Evidence", "");
      if (evidence.edits.length) {
        out.push("### Edits");
        for (const e of evidence.edits) out.push(`- [${e.status}] ${e.path || e.title || e.tool}${e.summary ? ` - ${e.summary}` : ""}`);
        out.push("");
      }
      if (evidence.commands.length) {
        out.push("### Commands & tests");
        for (const c of evidence.commands) {
          out.push(`- [${c.status}] \`${c.command || c.title || "command"}\`${c.summary ? ` - ${c.summary}` : ""}`);
          if (c.output_preview) out.push("", "```", c.output_preview.trim(), "```", "");
        }
        out.push("");
      }
      if (evidence.media.length) {
        out.push("### Screenshots & recordings");
        for (const m of evidence.media) out.push(`- ${m}`);
        out.push("");
      }
      if (evidence.files.length) {
        out.push("### Files");
        for (const f of evidence.files) out.push(`- ${f}`);
        out.push("");
      }
      if (evidence.other.length) {
        out.push("### Other tools");
        for (const t of evidence.other) out.push(`- [${t.status}] ${t.tool}${t.summary ? ` - ${t.summary}` : ""}`);
        out.push("");
      }
    }
    if (comments.length) {
      out.push("## Review comments", "");
      for (const c of comments) out.push(`- Line ${c.lineIndex + 1} (\`${c.linePreview}\`): ${c.note}`);
      out.push("");
    }
    out.push("---", "Exported from Ionity Fusion - local artifact viewer. No telemetry was sent.");
    return out.join("\n");
  };

  const artifactHtml = () => {
    const toolRows = [
      ...evidence.edits.map((e) => `<tr><td>Edit</td><td>${escapeHtml(e.path || e.title || e.tool)}</td><td>${escapeHtml(e.status)}</td><td>${escapeHtml(e.summary || "")}</td></tr>`),
      ...evidence.commands.map((c) => `<tr><td>Command</td><td><code>${escapeHtml(c.command || c.title || "command")}</code></td><td>${escapeHtml(c.status)}</td><td>${escapeHtml(c.summary || "")}${c.output_preview ? `<pre>${escapeHtml(c.output_preview)}</pre>` : ""}</td></tr>`),
      ...evidence.other.map((t) => `<tr><td>${escapeHtml(t.kind || "tool")}</td><td>${escapeHtml(t.tool)}</td><td>${escapeHtml(t.status)}</td><td>${escapeHtml(t.summary || "")}</td></tr>`),
    ].join("");
    const media = evidence.media.length ? `<h2>Screenshots &amp; recordings</h2><ul>${evidence.media.map((m) => `<li><code>${escapeHtml(m)}</code></li>`).join("")}</ul>` : "";
    const files = evidence.files.length ? `<h2>Files</h2><ul>${evidence.files.map((f) => `<li><code>${escapeHtml(f)}</code></li>`).join("")}</ul>` : "";
    const commentHtml = comments.length ? `<h2>Review comments</h2><ul>${comments.map((c) => `<li><b>Line ${c.lineIndex + 1}</b> (<code>${escapeHtml(c.linePreview)}</code>): ${escapeHtml(c.note)}</li>`).join("")}</ul>` : "";
    return `<!doctype html>
<html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(kind)} - Ionity Fusion</title>
<style>
  body{margin:0;font-family:"Inter","Segoe UI",system-ui,sans-serif;color:#13233b;background:#f6f9fd;line-height:1.6}
  main{max-width:920px;margin:0 auto;padding:28px 22px 44px}
  header{border-bottom:3px solid #1565c0;padding-bottom:12px;margin-bottom:18px}
  .kicker{font-size:11px;font-weight:800;letter-spacing:.12em;text-transform:uppercase;color:#1565c0}
  h1{margin:4px 0 6px;font-size:26px;letter-spacing:-.03em;color:#0b1b33}
  h2{margin:26px 0 8px;font-size:17px;color:#0b1b33}
  .meta{font-size:12px;color:#64748b}
  .card{background:#fff;border:1px solid #e2e9f3;border-radius:12px;padding:16px 18px;margin:12px 0;box-shadow:0 12px 28px -24px rgba(15,50,100,.35)}
  .content{white-space:pre-wrap;overflow-wrap:anywhere}
  table{width:100%;border-collapse:collapse;font-size:12.5px}
  th,td{text-align:left;padding:8px 9px;border-bottom:1px solid #e2e9f3;vertical-align:top}
  th{background:#f6f9fd;font-size:10.5px;text-transform:uppercase;letter-spacing:.06em;color:#64748b}
  code{font-family:"JetBrains Mono",Consolas,monospace;font-size:11.5px;background:#f1f5fb;border:1px solid #e2e9f3;border-radius:5px;padding:1px 5px;overflow-wrap:anywhere}
  pre{font-family:Consolas,monospace;font-size:11px;background:#071127;color:#dbe7f8;padding:9px 10px;border-radius:8px;overflow:auto;white-space:pre-wrap;margin:6px 0 0}
  .tag{display:inline-flex;padding:2px 9px;border-radius:99px;font-size:11px;font-weight:700;border:1px solid #c4e8d7;background:#edf9f3;color:#0c6f4d}
  footer{margin-top:26px;border-top:1px solid #e2e9f3;padding-top:10px;font-size:11.5px;color:#64748b}
</style></head><body><main>
  <header><div class="kicker">Ionity Fusion - local artifact</div><h1>${escapeHtml(kind)}</h1><div class="meta">Chat ${escapeHtml(message.id)} · mode ${escapeHtml(message.mode)} · ${escapeHtml(message.created_at)} · <span class="tag">${reviewed ? "Reviewed in approval gate" : "Exported before review"}</span></div></header>
  <section class="card"><h2 style="margin-top:0">Content</h2><div class="content">${escapeHtml(message.content || "_(empty)_")}</div></section>
  ${toolRows ? `<section class="card"><h2 style="margin-top:0">Evidence</h2><table><thead><tr><th>Kind</th><th>Target</th><th>Status</th><th>Detail</th></tr></thead><tbody>${toolRows}</tbody></table></section>` : ""}
  ${media}${files}${commentHtml}
  <footer>Exported from Ionity Fusion - local artifact viewer. The export was generated in your browser and never left this device.</footer>
</main></body></html>`;
  };

  const exportName = (ext: string) => `${slug(kind)}-${message.id.slice(0, 8)}.${ext}`;

  return (
    <div className="artifact-overlay" role="dialog" aria-modal="true" aria-label={kind}>
      <div className="artifact-sheet">
        <div className="artifact-head">
          <div className="row gap-8" style={{ alignItems: "center", minWidth: 0 }}>
            <span className="head-ico">{kind === "Task List" ? <ListChecks size={13} /> : kind === "Walkthrough & Changes" ? <Code2 size={13} /> : kind === "Test Report" ? <Terminal size={13} /> : <FileText size={13} />}</span>
            <div style={{ minWidth: 0 }}>
              <b className="glare-head" style={{ fontSize: 14.5 }}>{kind}</b>
              <div className="small muted">Click any line to leave an inline review comment. Export as Markdown or standalone HTML, then approve once reviewed.</div>
            </div>
          </div>
          <div className="row gap-6 wrap" style={{ alignItems: "center" }}>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => downloadFile(exportName("md"), artifactMarkdown(), "text/markdown")} title="Download this artifact with evidence and comments as Markdown">
              <Download size={13} /> MD
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => downloadFile(exportName("html"), artifactHtml(), "text/html")} title="Download this artifact as a standalone HTML report">
              <Download size={13} /> HTML
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={approve} disabled={!reviewed} title={reviewed ? "Approve and continue with verification" : "Tick 'I reviewed this' to unlock approval"}>
              <CheckCircle2 size={13} /> {kind === "Implementation Plan" ? "Approve & Execute" : "Approve & Verify"}
            </button>
            {comments.length > 0 ? (
              <button type="button" className="btn btn-soft btn-sm" onClick={submitAllComments}>
                <Send size={13} /> Send {comments.length} comment{comments.length === 1 ? "" : "s"}
              </button>
            ) : null}
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><X size={15} /></button>
          </div>
        </div>

        <div className="art-gate">
          <label className="row gap-6" style={{ alignItems: "center", cursor: "pointer" }}>
            <input type="checkbox" checked={reviewed} onChange={(e) => setReviewed(e.target.checked)} />
            <ShieldCheck size={14} color="var(--brand)" />
            <span><b>I reviewed this {kind.toLowerCase()}</b> - approval unlocks only after this gate. {comments.length ? `${comments.length} inline comment${comments.length === 1 ? "" : "s"} will be sent separately.` : "Nothing runs until you approve."}</span>
          </label>
        </div>

        <div className="artifact-body">
          <div className="artifact-lines">
            {lines.map((line, idx) => {
              const taskMatch = line.match(/^(\s*[-*]\s*)\[([ xX])\]\s*(.*)$/);
              const lineComments = comments.filter((c) => c.lineIndex === idx);
              return (
                <div key={idx} className="art-line-wrap">
                  <div
                    className={cls("art-line", activeLine === idx && "active", lineComments.length > 0 && "commented")}
                    onClick={() => setActiveLine(activeLine === idx ? null : idx)}
                  >
                    <span className="art-ln">{idx + 1}</span>
                    {taskMatch ? (
                      <label className="row gap-6 grow" onClick={(e) => e.stopPropagation()} style={{ alignItems: "center" }}>
                        <input
                          type="checkbox"
                          checked={checkedTasks[idx] ?? taskMatch[2].toLowerCase() === "x"}
                          onChange={(e) => setCheckedTasks((p) => ({ ...p, [idx]: e.target.checked }))}
                        />
                        <span>{taskMatch[3]}</span>
                      </label>
                    ) : (
                      <span className="art-text">{line || "\u00A0"}</span>
                    )}
                    <button
                      type="button"
                      className="art-add-btn"
                      title="Add inline comment"
                      onClick={(e) => { e.stopPropagation(); setActiveLine(idx); }}
                    >
                      <MessageSquarePlus size={12} />
                    </button>
                  </div>

                  {lineComments.map((c) => (
                    <div key={c.id} className="art-comment-chip">
                      <span className="grow">{c.note}</span>
                      <button type="button" className="icon-btn" style={{ width: 20, height: 20 }} onClick={() => setComments((p) => p.filter((x) => x.id !== c.id))}><Trash2 size={11} /></button>
                    </div>
                  ))}

                  {activeLine === idx ? (
                    <div className="art-comment-box">
                      <input
                        className="input grow"
                        style={{ padding: "5px 9px", fontSize: 12 }}
                        value={draftComment}
                        onChange={(e) => setDraftComment(e.target.value)}
                        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addComment(); } }}
                        placeholder={`Inline comment on line ${idx + 1}.`}
                        autoFocus
                      />
                      <button type="button" className="btn btn-primary btn-sm" onClick={addComment} disabled={!draftComment.trim()}>Add</button>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>

          {hasEvidence ? (
            <div className="art-evidence">
              <div className="art-evidence-title"><ShieldCheck size={13} /> Evidence attached to this artifact</div>
              {evidence.edits.length > 0 ? (
                <div className="art-evidence-group">
                  <span className="art-evidence-label"><Code2 size={12} /> Edits ({evidence.edits.length})</span>
                  {evidence.edits.map((e) => (
                    <div key={e.id} className="art-evidence-row">
                      <span className={cls("badge", e.status === "completed" || e.status === "done" ? "badge-green" : e.status === "error" || e.status === "failed" ? "badge-amber" : "")}>{e.status}</span>
                      <span className="mono ellipsis grow" title={e.abs_path || e.path || e.title}>{e.path || e.title || e.tool}</span>
                    </div>
                  ))}
                </div>
              ) : null}
              {evidence.commands.length > 0 ? (
                <div className="art-evidence-group">
                  <span className="art-evidence-label"><Terminal size={12} /> Commands &amp; tests ({evidence.commands.length})</span>
                  {evidence.commands.map((c) => (
                    <details key={c.id} className="art-evidence-cmd">
                      <summary>
                        <span className={cls("badge", c.status === "completed" || c.status === "done" ? "badge-green" : c.status === "error" || c.status === "failed" ? "badge-amber" : "")}>{c.status}</span>
                        <span className="mono">{c.command || c.title || "command"}</span>
                      </summary>
                      {c.output_preview ? <pre className="preview-pre" style={{ marginTop: 6, maxHeight: 160 }}>{c.output_preview}</pre> : <div className="small muted">No output preview recorded.</div>}
                    </details>
                  ))}
                </div>
              ) : null}
              {evidence.media.length > 0 ? (
                <div className="art-evidence-group">
                  <span className="art-evidence-label"><ImageIcon size={12} /> Screenshots &amp; recordings ({evidence.media.length})</span>
                  {evidence.media.map((m) => <div key={m} className="art-evidence-row"><span className="mono ellipsis grow" title={m}>{m}</span></div>)}
                </div>
              ) : null}
              {evidence.files.length > 0 ? (
                <div className="art-evidence-group">
                  <span className="art-evidence-label"><FileText size={12} /> Attached files ({evidence.files.length})</span>
                  {evidence.files.map((f) => <div key={f} className="art-evidence-row"><span className="mono ellipsis grow" title={f}>{f}</span></div>)}
                </div>
              ) : null}
              {evidence.other.length > 0 ? (
                <div className="art-evidence-group">
                  <span className="art-evidence-label">Other tool activity ({evidence.other.length})</span>
                  <div className="row wrap gap-6">
                    {evidence.other.map((t) => <span key={t.id} className="tool-chip" title={t.summary}>{t.tool}: {t.summary.slice(0, 48)}</span>)}
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
