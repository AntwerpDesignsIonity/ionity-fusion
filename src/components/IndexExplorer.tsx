import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, FolderPlus, Layers, RefreshCw, Search } from "lucide-react";
import { api } from "../lib/api";
import type { Dashboard, IndexFolderNode, NestStatus } from "../lib/types";
import { cls, relativeTime } from "../lib/format";
import { Spinner, useToast } from "./ui";

export function IndexExplorer({
  dashboard,
  onRefresh,
}: {
  dashboard: Dashboard;
  onRefresh: () => Promise<void>;
}) {
  const toast = useToast();
  const [folders, setFolders] = useState<IndexFolderNode[]>([]);
  const [loading, setLoading] = useState(true);
  const [newFolder, setNewFolder] = useState("");
  const [newLabel, setNewLabel] = useState("");
  const [creating, setCreating] = useState(false);
  const [filter, setFilter] = useState("");
  const [nest, setNest] = useState<NestStatus | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [foldersList, nestStatus] = await Promise.all([
        api.indexFoldersList(),
        api.nestStatus().catch(() => null),
      ]);
      setFolders(foldersList);
      setNest(nestStatus);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => { void load(); }, [load, dashboard.workspace?.path, dashboard.workspace?.last_indexed]);

  const createRagFolder = async () => {
    if (!newFolder.trim() || creating) return;
    setCreating(true);
    try {
      await api.indexEnsureFolderNote(newFolder.trim(), newLabel.trim() || "RAG folder");
      toast("success", `Created ${newFolder.trim()} with .ionity.ai + AEDi/INDEX.json`);
      setNewFolder("");
      setNewLabel("");
      await load();
      await onRefresh();
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setCreating(false);
    }
  };

  const visible = folders.filter((f) => {
    const q = filter.trim().toLowerCase();
    return !q || f.path.toLowerCase().includes(q) || f.name.toLowerCase().includes(q);
  });

  return (
    <div className="page fade-in">
      <div className="page-head">
        <div>
          <div className="eyebrow"><Layers size={13} /> Vector Metadata · RAG Speed Index · .ionity.ai</div>
          <h1 className="page-title glare-head" style={{ marginTop: 6 }}>Folder index map &amp; auto framework</h1>
        </div>
        <div className="row gap-8">
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void load()} disabled={loading}>
            <RefreshCw size={13} className={loading ? "spin" : ""} /> Refresh
          </button>
        </div>
      </div>

      <div className="grid-2 mb-16">
        <div className="card card-pad col gap-6">
          <div className="card-title"><span className="head-ico"><Layers size={13} /></span><span className="glare-head">Human side · structured folders</span></div>
          <div className="small muted">Normal project folders and files you organise — every folder gets an append-only <b>.ionity.ai</b> note.</div>
          <div className="mono small" style={{ overflowWrap: "anywhere" }}>{nest?.human_root || dashboard.workspace?.path || "No workspace open"}</div>
        </div>
        <div className="card card-pad col gap-6">
          <div className="card-title"><span className="head-ico"><Layers size={13} /></span><span className="glare-head">AI side · nested RAG &amp; ML</span></div>
          <div className="small muted">Vectors, ML model/dataset, relations, telemetry, presets and documents live in the AI Nest{!nest?.enabled ? " (currently OFF — app-data fallback)" : ""}.</div>
          <div className="mono small" style={{ overflowWrap: "anywhere" }}>{nest?.root_dir || "Open Settings → AI Nest & training"}</div>
        </div>
      </div>

      <div className="fusion-relations mb-16">
        <div className="card relation-node rn-blue" style={{ cursor: "default" }}>
          <div className="rn-top"><span className="head-ico"><Layers size={13} /></span><span className="rn-label">Indexed chunks</span></div>
          <div className="rn-value">{dashboard.chunks}</div>
          <div className="rn-meta">Hybrid vector + keyword RAG</div>
        </div>
        <div className="card relation-node rn-violet" style={{ cursor: "default" }}>
          <div className="rn-top"><span className="head-ico"><CheckCircle2 size={13} /></span><span className="rn-label">.ionity.ai notes</span></div>
          <div className="rn-value">{folders.filter((f) => f.has_ionity_ai).length}<span className="rn-unit"> / {folders.length}</span></div>
          <div className="rn-meta">Append-only folder logs active</div>
        </div>
        <div className="card relation-node rn-cyan" style={{ cursor: "default" }}>
          <div className="rn-top"><span className="head-ico"><CheckCircle2 size={13} /></span><span className="rn-label">AEDi/ index folders</span></div>
          <div className="rn-value">{folders.filter((f) => f.has_aedi_folder).length}</div>
          <div className="rn-meta">INDEX.json vector metadata</div>
        </div>
        <div className="card relation-node rn-emerald" style={{ cursor: "default" }}>
          <div className="rn-top"><span className="head-ico"><CheckCircle2 size={13} /></span><span className="rn-label">Policy</span></div>
          <div className="rn-value">POL 986 <span className="rn-unit">AED</span></div>
          <div className="rn-meta">Timestamped change logging</div>
        </div>
      </div>

      <form className="card card-pad mb-16 row wrap gap-8" onSubmit={(e) => { e.preventDefault(); void createRagFolder(); }}>
        <input className="input" style={{ width: 210 }} placeholder="New RAG folder path, e.g. docs/rag" value={newFolder} onChange={(e) => setNewFolder(e.target.value)} />
        <input className="input grow" placeholder="Manifest label / relations note…" value={newLabel} onChange={(e) => setNewLabel(e.target.value)} />
        <button type="submit" className="btn btn-primary btn-sm" disabled={creating || !newFolder.trim()}>
          {creating ? <Spinner /> : <FolderPlus size={13} />} Make RAG folder
        </button>
      </form>

      <div className="card card-pad">
        <div className="row-between mb-12">
          <div className="card-title"><span className="head-ico"><Layers size={13} /></span><span className="glare-head">Folder Structure &amp; Auto-Index ({visible.length})</span></div>
          <div className="input-wrap" style={{ width: 200 }}>
            <Search size={13} />
            <input className="input" style={{ padding: "6px 10px 6px 30px", fontSize: 12 }} placeholder="Filter folders…" value={filter} onChange={(e) => setFilter(e.target.value)} />
          </div>
        </div>
        {loading ? (
          <div className="row muted small"><Spinner /> Scanning folder index map…</div>
        ) : visible.length === 0 ? (
          <div className="small muted">No subfolders yet. Create a RAG folder above or let the AI touch folders to auto-generate .ionity.ai + AEDi/INDEX.json.</div>
        ) : (
          <div className="col gap-6">
            {visible.map((f) => (
              <div key={f.path} className="row-between" style={{ padding: "8px 10px", borderRadius: 10, background: "var(--surface-2)", border: "1px solid var(--line)" }}>
                <div className="grow" style={{ minWidth: 0 }}>
                  <div className="row gap-6" style={{ alignItems: "center" }}>
                    <b className="mono" style={{ fontSize: 12.5 }}>{f.path}</b>
                    {f.has_ionity_ai ? <span className="badge badge-green"><CheckCircle2 size={10} /> .ionity.ai</span> : <span className="badge badge-amber">no note</span>}
                    {f.has_aedi_folder ? <span className="badge badge-blue">AEDi/INDEX</span> : null}
                  </div>
                  <div className="small muted mt-4">
                    {f.file_count} files · {f.indexed_files} indexed · {f.chunk_count} chunks {f.last_updated ? `· updated ${relativeTime(f.last_updated)}` : ""}
                  </div>
                </div>
                <button
                  type="button"
                  className={cls("btn btn-soft btn-sm")}
                  onClick={async () => {
                    await api.indexEnsureFolderNote(f.path, "Re-sync manifest").catch(() => {});
                    toast("success", `Refreshed .ionity.ai in ${f.path}`);
                    await load();
                  }}
                >
                  Re-sync note
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
