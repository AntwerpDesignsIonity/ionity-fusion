import { useCallback, useEffect, useState } from "react";
import {
  Camera,
  Check,
  GitBranch,
  History,
  RefreshCw,
  RotateCcw,
  Undo2,
} from "lucide-react";
import { api } from "../lib/api";
import type { CheckpointRecord, GitFileDiff, GitStatusSummary } from "../lib/types";
import { cls, relativeTime } from "../lib/format";
import { Spinner, useToast } from "./ui";

export function GitPanel({ onRefresh }: { onRefresh: () => Promise<void> }) {
  const toast = useToast();
  const [status, setStatus] = useState<GitStatusSummary | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [diff, setDiff] = useState<GitFileDiff | null>(null);
  const [checkpoints, setCheckpoints] = useState<CheckpointRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [diffLoading, setDiffLoading] = useState(false);
  const [snapBusy, setSnapBusy] = useState(false);
  const [snapLabel, setSnapLabel] = useState("");

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [st, cps] = await Promise.all([api.gitStatusSummary(), api.checkpointList()]);
      setStatus(st);
      setCheckpoints(cps);
      if (st.files.length && (!selected || !st.files.some((f) => f.path === selected))) {
        setSelected(st.files[0].path);
      } else if (!st.files.length) {
        setSelected(null);
        setDiff(null);
      }
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [selected, toast]);

  useEffect(() => {
    void loadAll();
  }, []);

  useEffect(() => {
    if (!selected) {
      setDiff(null);
      return;
    }
    let cancelled = false;
    setDiffLoading(true);
    api.gitFileDiff(selected)
      .then((d) => { if (!cancelled) setDiff(d); })
      .catch(() => { if (!cancelled) setDiff(null); })
      .finally(() => { if (!cancelled) setDiffLoading(false); });
    return () => { cancelled = true; };
  }, [selected]);

  const revertFile = async (path: string) => {
    if (!window.confirm(`Revert all uncommitted changes in "${path}"?`)) return;
    try {
      const msg = await api.gitRevertFile(path);
      toast("success", msg);
      await loadAll();
      await onRefresh();
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    }
  };

  const createCheckpoint = async () => {
    setSnapBusy(true);
    try {
      const rec = await api.checkpointCreate(snapLabel.trim() || "Manual checkpoint");
      setSnapLabel("");
      toast("success", `Checkpoint saved (${rec.file_count} files).`);
      await loadAll();
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setSnapBusy(false);
    }
  };

  const restoreCheckpoint = async (cp: CheckpointRecord) => {
    if (!window.confirm(`Restore ${cp.file_count} file(s) from checkpoint "${cp.label}"?`)) return;
    setSnapBusy(true);
    try {
      const msg = await api.checkpointRestore(cp.id);
      toast("success", msg);
      await loadAll();
      await onRefresh();
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setSnapBusy(false);
    }
  };

  return (
    <div className="page fade-in">
      <div className="page-head">
        <div>
          <div className="eyebrow"><GitBranch size={13} /> Git Diff &amp; Checkpoints</div>
          <h1 className="page-title glare-head" style={{ marginTop: 6 }}>Review every change &amp; roll back in one click</h1>
        </div>
        <div className="row wrap gap-8" style={{ flex: "none" }}>
          <input
            className="input"
            style={{ width: 210, padding: "6px 10px", fontSize: 12 }}
            placeholder="Checkpoint label…"
            value={snapLabel}
            onChange={(e) => setSnapLabel(e.target.value)}
          />
          <button type="button" className="btn btn-primary btn-sm" onClick={() => void createCheckpoint()} disabled={snapBusy}>
            {snapBusy ? <span className="spinner" /> : <Camera size={13} />} Save checkpoint
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadAll()} disabled={loading}>
            <RefreshCw size={13} className={loading ? "spin" : ""} /> Refresh
          </button>
        </div>
      </div>

      <div className="ws-grid">
        <div className="col gap-12">
          <div className="card card-pad">
            <div className="row-between mb-12">
              <div className="card-title"><span className="head-ico"><GitBranch size={13} /></span><span className="glare-head">Changed files</span></div>
              {status ? <span className={cls("badge", status.clean ? "badge-green" : "badge-blue")}>{status.branch}</span> : null}
            </div>
            {loading ? (
              <div className="row muted small"><Spinner /> Inspecting Git tree…</div>
            ) : !status?.is_repo ? (
              <div className="small muted">{status?.raw_summary || "Not a Git repo — use Checkpoints below for 1-click rollback."}</div>
            ) : status.files.length === 0 ? (
              <div className="row gap-6 small muted"><Check size={14} color="var(--green)" /> Working tree is clean.</div>
            ) : (
              <div className="col gap-4">
                {status.files.map((f) => (
                  <div
                    key={f.path}
                    className={cls("tree-row", selected === f.path && "selected")}
                    onClick={() => setSelected(f.path)}
                    style={{ cursor: "pointer" }}
                  >
                    <span className={cls("badge", f.status === "D" ? "badge-red" : f.status === "??" || f.status === "A" ? "badge-green" : "badge-amber")} style={{ minWidth: 24, justifyContent: "center" }}>{f.status}</span>
                    <span className="tr-name mono" style={{ fontSize: 11.5 }}>{f.path}</span>
                    {f.additions > 0 ? <span className="small" style={{ color: "var(--green)" }}>+{f.additions}</span> : null}
                    {f.deletions > 0 ? <span className="small" style={{ color: "var(--red)" }}>-{f.deletions}</span> : null}
                    <button
                      type="button"
                      className="icon-btn"
                      style={{ width: 22, height: 22 }}
                      title={`Revert ${f.path}`}
                      onClick={(e) => { e.stopPropagation(); void revertFile(f.path); }}
                    >
                      <Undo2 size={12} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="card card-pad">
            <div className="row-between mb-12">
              <div className="card-title"><span className="head-ico"><History size={13} /></span><span className="glare-head">Checkpoints ({checkpoints.length})</span></div>
            </div>
            {checkpoints.length === 0 ? (
              <div className="small muted">Checkpoints are saved automatically before every Agent turn, or manually above.</div>
            ) : (
              <div className="col gap-6">
                {checkpoints.map((cp) => (
                  <div key={cp.id} className="row-between" style={{ padding: "7px 9px", borderRadius: 9, background: "var(--surface-2)", border: "1px solid var(--line)" }}>
                    <div className="grow" style={{ minWidth: 0 }}>
                      <div className="ellipsis" style={{ fontSize: 12, fontWeight: 640 }}>{cp.label}</div>
                      <div className="small muted">{cp.file_count} files · {relativeTime(cp.created_at)}</div>
                    </div>
                    <button type="button" className="btn btn-soft btn-sm" onClick={() => void restoreCheckpoint(cp)} disabled={snapBusy}>
                      <RotateCcw size={12} /> Restore
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="card preview-card">
          <div className="preview-head">
            <div className="grow">
              <div className="card-title"><span className="head-ico"><GitBranch size={13} /></span><span className="ellipsis">{selected ?? "Unified Diff"}</span></div>
            </div>
            {diff ? (
              <div className="row gap-6">
                <span className="badge badge-green">+{diff.additions}</span>
                <span className="badge badge-red">-{diff.deletions}</span>
                {selected ? (
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => void revertFile(selected)}>
                    <Undo2 size={12} /> Revert file
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
          <div className="preview-body">
            {diffLoading ? (
              <div className="row muted"><Spinner /> Loading diff…</div>
            ) : !diff ? (
              <div className="small muted" style={{ padding: 18 }}>Select a changed file on the left to inspect its diff hunks.</div>
            ) : (
              <div className="git-diff-view">
                {diff.lines.map((line, i) => (
                  <div key={i} className={cls("gd-line", `gd-${line.kind}`)}>
                    <span className="gd-ln">{line.old_line ?? ""}</span>
                    <span className="gd-ln">{line.new_line ?? ""}</span>
                    <span className="gd-sign">{line.kind === "add" ? "+" : line.kind === "del" ? "-" : " "}</span>
                    <span className="gd-code">{line.text}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
