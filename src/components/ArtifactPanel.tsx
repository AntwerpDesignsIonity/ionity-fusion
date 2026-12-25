import { useMemo, useState } from "react";
import { CheckCircle2, FileText, ListChecks, MessageSquarePlus, Send, Trash2, X } from "lucide-react";
import type { ChatMessage } from "../lib/types";
import { cls } from "../lib/format";

export interface ArtifactComment {
  id: string;
  lineIndex: number;
  linePreview: string;
  note: string;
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

  const kind = useMemo(() => {
    const low = message.content.toLowerCase();
    if (/##\s*(implementation )?plan|step 1|^\s*1\.\s+/m.test(low)) return "Implementation Plan";
    if (/-\s*\[[ x]\]/i.test(message.content)) return "Task List";
    if (message.tools.some((t) => t.kind === "edit")) return "Walkthrough & Changes";
    return "Structured Artifact";
  }, [message.content, message.tools]);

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

  return (
    <div className="artifact-overlay" role="dialog" aria-modal="true" aria-label={kind}>
      <div className="artifact-sheet">
        <div className="artifact-head">
          <div className="row gap-8" style={{ alignItems: "center" }}>
            <span className="head-ico">{kind === "Task List" ? <ListChecks size={13} /> : <FileText size={13} />}</span>
            <div>
              <b className="glare-head" style={{ fontSize: 14.5 }}>{kind}</b>
              <div className="small muted">Click any line to leave an inline review comment before approving.</div>
            </div>
          </div>
          <div className="row gap-6">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => {
                onApprovePlan("Plan approved — proceed to execute these steps now in Agent mode and verify the result.");
                onClose();
              }}
            >
              <CheckCircle2 size={13} /> Approve &amp; Execute
            </button>
            {comments.length > 0 ? (
              <button type="button" className="btn btn-soft btn-sm" onClick={submitAllComments}>
                <Send size={13} /> Send {comments.length} comment{comments.length === 1 ? "" : "s"}
              </button>
            ) : null}
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><X size={15} /></button>
          </div>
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
                        placeholder={`Inline comment on line ${idx + 1}…`}
                        autoFocus
                      />
                      <button type="button" className="btn btn-primary btn-sm" onClick={addComment} disabled={!draftComment.trim()}>Add</button>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
