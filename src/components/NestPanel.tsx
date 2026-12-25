import { useCallback, useEffect, useState, type FormEvent } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import {
  BrainCircuit,
  Database,
  FilePlus2,
  FolderOpen,
  FolderTree,
  HardDrive,
  Lock,
  RefreshCw,
  Save,
  ShieldCheck,
  Sparkles,
  Upload,
} from "lucide-react";
import { api } from "../lib/api";
import type { Bootstrap, NestDataItem, NestStatus } from "../lib/types";
import { cls, formatBytes, relativeTime } from "../lib/format";
import { Spinner, Toggle, useToast } from "./ui";

export function NestPanel({
  bootstrap,
  onRefresh,
}: {
  bootstrap: Bootstrap;
  onRefresh: () => Promise<void>;
}) {
  const toast = useToast();
  const settings = bootstrap.settings;
  const [status, setStatus] = useState<NestStatus | null>(null);
  const [items, setItems] = useState<NestDataItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [addKind, setAddKind] = useState<"document" | "preset" | "memory">("memory");
  const [addName, setAddName] = useState("");
  const [addBody, setAddBody] = useState("");
  const [addTags, setAddTags] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [st, list] = await Promise.all([api.nestStatus(), api.nestListData()]);
      setStatus(st);
      setItems(list);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => { void load(); }, [load, bootstrap.settings.active_workspace, bootstrap.settings.nest_enabled, bootstrap.settings.nest_dir, bootstrap.settings.share_ml_telemetry]);

  const chooseNestDir = async () => {
    try {
      const picked = await open({ title: "Choose where to NEST AI files (RAG, ML, vectors, relations, telemetry)", directory: true, multiple: false, defaultPath: status?.root_dir || undefined });
      if (typeof picked !== "string" || !picked) return;
      setBusyKey("dir");
      await api.nestSetDir(picked);
      toast("success", "AI Nest location updated and RAG/ML synchronized.");
      await onRefresh();
      await load();
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyKey(null);
    }
  };

  const resetNestDir = async () => {
    setBusyKey("dir");
    try {
      await api.nestSetDir(null);
      toast("success", "AI Nest reset to the default .Ionity Fusion/AEDi location.");
      await onRefresh();
      await load();
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyKey(null);
    }
  };

  const updatePref = async (key: string, patch: Record<string, unknown>, msg: string) => {
    setBusyKey(key);
    try {
      await api.updatePreferences(patch);
      toast("success", msg);
      await onRefresh();
      await load();
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyKey(null);
    }
  };

  const submitAdd = async (event: FormEvent) => {
    event.preventDefault();
    if (!addName.trim() || !addBody.trim()) { toast("error", "Add a name/title and content first."); return; }
    setSaving(true);
    try {
      if (addKind === "memory") {
        await api.saveMemory({
          title: addName.trim(),
          content: addBody.trim(),
          tags: addTags.split(/[,\n]/).map((t) => t.trim()).filter(Boolean),
        });
        toast("success", "Memory added to the encrypted vault.");
      } else {
        const saved = await api.nestAddData(addKind, addName.trim(), addBody.trim());
        toast("success", `${addKind === "preset" ? "Preset" : "Document"} saved → ${saved}`);
      }
      setAddName("");
      setAddBody("");
      setAddTags("");
      await load();
      await onRefresh();
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  if (loading && !status) {
    return <div className="page fade-in"><div className="card card-pad row muted"><Spinner /> Reading AI Nest layout…</div></div>;
  }

  return (
    <div className="page fade-in">
      <div className="page-head">
        <div>
          <div className="eyebrow"><FolderTree size={13} /> AI Nest · Human side vs AI side · RAG &amp; ML storage</div>
          <h1 className="page-title glare-head" style={{ marginTop: 6 }}>AI Nest &amp; training data</h1>
        </div>
        <div className="row gap-8">
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void load()} disabled={loading}>
            <RefreshCw size={13} className={loading ? "spin" : ""} /> Refresh
          </button>
        </div>
      </div>

      {status ? (
        <>
          <div className="fusion-relations mb-16">
            <div className="card relation-node rn-blue" style={{ cursor: "default" }}>
              <div className="rn-top"><span className="head-ico"><HardDrive size={13} /></span><span className="rn-label">Human side · structured</span></div>
              <div className="rn-value" style={{ fontSize: 13 }}>{status.human_root}</div>
              <div className="rn-meta">Your folders &amp; files — human structure</div>
            </div>
            <div className="card relation-node rn-violet" style={{ cursor: "default" }}>
              <div className="rn-top"><span className="head-ico"><Database size={13} /></span><span className="rn-label">AI side · nested</span></div>
              <div className="rn-value" style={{ fontSize: 13 }}>{status.root_dir}</div>
              <div className="rn-meta">{status.machine_tag} / {status.workspace_tag}</div>
            </div>
            <div className="card relation-node rn-cyan" style={{ cursor: "default" }}>
              <div className="rn-top"><span className="head-ico"><FolderOpen size={13} /></span><span className="rn-label">NEST toggle</span></div>
              <div className="rn-value">{status.enabled ? "ON" : "OFF"}</div>
              <div className="rn-meta">{status.configured ? "Custom location" : "Default .Ionity Fusion/AEDi"}</div>
            </div>
            <div className="card relation-node rn-emerald" style={{ cursor: "default" }}>
              <div className="rn-top"><span className="head-ico"><ShieldCheck size={13} /></span><span className="rn-label">ML training outbox</span></div>
              <div className="rn-value">{status.telemetry_lines} <span className="rn-unit">examples · {status.telemetry_deep_files} deep shards</span></div>
              <div className="rn-meta">{status.share_ml_telemetry ? "Opted-in sharing ON" : "Sharing OFF (opt-in)"}</div>
            </div>
          </div>

          <div className="grid-2 mb-16">
            <div className="card card-pad col gap-10">
              <div className="card-title"><span className="head-ico"><FolderTree size={13} /></span><span className="glare-head">NEST location &amp; structure</span></div>
              <div className="kv-grid">
                <div className="kv"><span className="k">Base folder</span><span className="v mono" style={{ overflowWrap: "anywhere" }}>{status.base_dir}</span></div>
                <div className="kv"><span className="k">Nested AI root</span><span className="v mono" style={{ overflowWrap: "anywhere" }}>{status.root_dir}</span></div>
                {status.configured ? <div className="kv"><span className="k">Custom override</span><span className="v mono">{status.configured}</span></div> : null}
                <div className="kv"><span className="k">Layers</span><span className="v mono">{status.subfolders.join(" / ")}</span></div>
              </div>
              <div className="row wrap gap-8">
                <button type="button" className="btn btn-primary btn-sm" onClick={() => void chooseNestDir()} disabled={busyKey !== null}>
                  {busyKey === "dir" ? <Spinner /> : <FolderOpen size={13} />} Change nest location…
                </button>
                {status.configured ? (
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => void resetNestDir()} disabled={busyKey !== null}>Reset to default</button>
                ) : null}
              </div>
              <div className="row wrap gap-12" style={{ alignItems: "center", marginTop: 2 }}>
                <label className="row gap-8 small" style={{ alignItems: "center" }}>
                  <Toggle checked={!!settings.nest_enabled} onChange={(v) => void updatePref("nest", { nest_enabled: v }, v ? "NEST ON — AI files nest under .Ionity Fusion/AEDi/<device>/<workspace>/…" : "NEST OFF — AI files stay in Fusion's local app-data AEDi folder.")} disabled={busyKey !== null} label="NEST enabled" />
                  <span><b>NEST</b> {status.enabled ? "on" : "off"}</span>
                </label>
                <label className="row gap-8 small" style={{ alignItems: "center" }}>
                  <Toggle checked={!!settings.share_ml_telemetry} onChange={(v) => void updatePref("mlshare", { share_ml_telemetry: v }, v ? "Opted in: stripped, de-identified examples save to the Firebase-style deep ML outbox." : "De-identified ML sharing turned off.")} disabled={busyKey !== null || !!settings.no_network_mode} label="Share de-identified ML data" />
                  <span><b>Allow sharing de-identified ML telemetry</b> {settings.share_ml_telemetry ? "· ON" : "· OFF"}</span>
                </label>
              </div>
              <div className="small muted">{status.note} When enabled, stripped (emails/tokens/phones redacted) examples are saved to <span className="mono">telemetry/firebase/deep/aa/bb/*.json</span> plus the app-data Firebase ML outbox to feed deeper relations. Never contains API keys or raw personal data.</div>
            </div>

            <div className="card card-pad col gap-10">
              <div className="card-title"><span className="head-ico"><FilePlus2 size={13} /></span><span className="glare-head">Add memory, AI document or preset</span></div>
              <div className="row wrap gap-6">
                {(["memory", "document", "preset"] as const).map((k) => (
                  <button key={k} type="button" className={cls("btn btn-sm", addKind === k ? "btn-primary" : "btn-secondary")} onClick={() => setAddKind(k)}>
                    {k === "memory" ? "Add memory" : k === "document" ? "AI document" : "Preset"}
                  </button>
                ))}
              </div>
              <form className="col gap-8" onSubmit={(e) => void submitAdd(e)}>
                <input className="input" placeholder={addKind === "memory" ? "Memory title" : addKind === "preset" ? "Preset name (e.g. release-checklist)" : "Document name (e.g. client-brief)"} value={addName} onChange={(e) => setAddName(e.target.value)} />
                {addKind === "memory" ? <input className="input" placeholder="Tags (comma separated, optional)" value={addTags} onChange={(e) => setAddTags(e.target.value)} /> : null}
                <textarea className="textarea" rows={4} placeholder={addKind === "memory" ? "Type what AEDi should remember…" : addKind === "preset" ? "Preset prompt / instructions…" : "AI reference document text / Markdown…"} value={addBody} onChange={(e) => setAddBody(e.target.value)} />
                <div className="row-between">
                  <span className="small muted"><Lock size={11} /> AEDi name &amp; folder structure stay locked — add data only.</span>
                  <button type="submit" className="btn btn-primary btn-sm" disabled={saving || !addName.trim() || !addBody.trim()}>
                    {saving ? <Spinner /> : <Save size={13} />} Save to AI
                  </button>
                </div>
              </form>
            </div>
          </div>

          <div className="card card-pad">
            <div className="row-between mb-12">
              <div className="card-title"><span className="head-ico"><BrainCircuit size={13} /></span><span className="glare-head">AI Nest data ({items.length})</span></div>
              <span className="small muted">Stored under {status.root_dir}</span>
            </div>
            {items.length === 0 ? (
              <div className="small muted">No documents or presets added yet. Use the form above or type <b>Remember this…</b> / <b>Notify me…</b> in Chat.</div>
            ) : (
              <div className="col gap-6">
                {items.map((it) => (
                  <div key={it.path} className="row-between" style={{ padding: "7px 10px", borderRadius: 9, background: "var(--surface-2)", border: "1px solid var(--line)" }}>
                    <div className="row gap-8" style={{ alignItems: "center", minWidth: 0 }}>
                      <span className="badge badge-blue">{it.kind}</span>
                      <b style={{ fontSize: 12.5 }}>{it.name}</b>
                      <span className="small muted mono ellipsis">{it.path}</span>
                    </div>
                    <span className="small muted">{formatBytes(it.size)} · {relativeTime(it.updated_at)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="banner info mt-14">
            <ShieldCheck size={15} />
            <span><b>Human side vs AI side.</b> Your structured project folders are the human side. The AI side holds nested RAG metadata, vectors, ML model/dataset/preferences, relations, telemetry and presets under <span className="mono">{status.root_dir}</span>. AEDi&apos;s identity and folder structure are fixed by the system and cannot be renamed by clients.</span>
          </div>
        </>
      ) : null}
    </div>
  );
}
