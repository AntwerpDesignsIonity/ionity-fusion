// SPDX-License-Identifier: LicenseRef-CP-ionity
import { useCallback, useEffect, useMemo, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import {
  Check,
  CircleAlert,
  Copy,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Play,
  Plus,
  Power,
  RefreshCw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { api } from "../lib/api";
import type { Bootstrap, Dashboard, SandboxFolderGrant, SandboxView } from "../lib/types";
import { cls, relativeTime } from "../lib/format";
import { Modal, Spinner, useToast } from "./ui";
import { IonSandbox } from "./icons";

const COPY_GROUPS = [
  { id: "os_env", label: "Operating system environment", detail: "All environment variables from this PC (secret values included, encrypted)." },
  { id: "security", label: "Security & signing credentials", detail: "Additional token, secret, password, certificate, signing and encryption variables not covered by the groups below (encrypted, never shown raw)." },
  { id: "cli_providers", label: "CLI Providers", detail: "Validated CLI Provider credentials (GH_TOKEN, CLOUDFLARE_API_TOKEN, GODADDY_*, …)." },
  { id: "databases", label: "Database profiles", detail: "DSNs from Environment · Databases, injected as IONITY_DB_<NAME>_URL." },
  { id: "ai_providers", label: "AI provider keys", detail: "API keys from Connections · AI Providers for Agent runs." },
];

const PRESETS: { id: string; label: string; lines: string[] }[] = [
  { id: "web", label: "Web app", lines: ["src/", "src/components/", "public/", "docs/", "tests/", "inbox/", "README.md"] },
  { id: "python", label: "Python / data", lines: ["src/", "data/", "notebooks/", "tests/", "docs/", "inbox/", "README.md"] },
  { id: "ml", label: "ML workspace", lines: ["data/", "models/", "notebooks/", "frames/", "docs/", "inbox/", "README.md"] },
  { id: "empty", label: "Empty", lines: [] },
];

type EditorState = {
  id: string | null;
  name: string;
  rootPath: string;
  scope: "sandbox" | "folders" | "machine";
  structureText: string;
  extraFolders: SandboxFolderGrant[];
  copyGroups: string[];
  machineAck: boolean;
};

function freshEditor(): EditorState {
  return {
    id: null,
    name: "",
    rootPath: "",
    scope: "sandbox",
    structureText: PRESETS[0].lines.join("\n"),
    extraFolders: [],
    copyGroups: COPY_GROUPS.map((g) => g.id),
    machineAck: false,
  };
}

function structureLines(text: string): string[] {
  return text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
}

/** Render a simple indented tree preview from relative paths. */
function treePreview(entries: string[]): { depth: number; label: string; dir: boolean }[] {
  const nodes = new Map<string, { depth: number; label: string; dir: boolean }>();
  for (const raw of entries) {
    const clean = raw.replace(/\\/g, "/").replace(/^\/+/, "");
    const isDir = clean.endsWith("/");
    const parts = clean.split("/").filter(Boolean);
    let acc = "";
    parts.forEach((part, idx) => {
      acc = acc ? `${acc}/${part}` : part;
      const last = idx === parts.length - 1;
      const dir = !last || isDir;
      if (!nodes.has(acc)) nodes.set(acc, { depth: idx, label: part, dir });
    });
  }
  return [...nodes.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([, v]) => v);
}

export function SandboxPage({
  bootstrap,
  dashboard,
  onRefresh,
  onNavigate,
}: {
  bootstrap: Bootstrap;
  dashboard: Dashboard;
  onRefresh: () => Promise<void>;
  onNavigate: (view: "chat" | "connectors") => void;
}) {
  const toast = useToast();
  const [sandboxes, setSandboxes] = useState<SandboxView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmMachine, setConfirmMachine] = useState<SandboxView | null>(null);
  const [machineChecked, setMachineChecked] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setSandboxes(await api.sandboxList());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const activeSandbox = useMemo(() => sandboxes.find((s) => s.active) ?? null, [sandboxes]);
  const preview = useMemo(() => (editor ? treePreview(structureLines(editor.structureText)) : []), [editor]);

  const openNew = () => setEditor(freshEditor());

  const openEdit = (s: SandboxView) => {
    setEditor({
      id: s.id,
      name: s.name,
      rootPath: s.root_path,
      scope: (s.scope as EditorState["scope"]) || "sandbox",
      structureText: s.structure.join("\n"),
      extraFolders: s.extra_folders.map((f) => ({ ...f })),
      copyGroups: s.copy_groups.length ? [...s.copy_groups] : [],
      machineAck: false,
    });
  };

  const toggleGroup = (id: string) => {
    setEditor((prev) => prev ? { ...prev, copyGroups: prev.copyGroups.includes(id) ? prev.copyGroups.filter((g) => g !== id) : [...prev.copyGroups, id] } : prev);
  };

  const browseRoot = async () => {
    if (!editor) return;
    try {
      const picked = await open({ title: "Choose sandbox root folder", directory: true, multiple: false, defaultPath: editor.rootPath.trim() || undefined });
      if (typeof picked === "string" && picked) setEditor({ ...editor, rootPath: picked });
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    }
  };

  const browseExtraFolder = async (idx: number) => {
    if (!editor) return;
    try {
      const picked = await open({ title: "Choose an extra folder for this sandbox", directory: true, multiple: false, defaultPath: editor.extraFolders[idx]?.path || undefined });
      if (typeof picked === "string" && picked) updateFolder(idx, { path: picked });
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    }
  };

  const updateFolder = (idx: number, patch: Partial<SandboxFolderGrant>) => {
    setEditor((prev) => prev ? { ...prev, extraFolders: prev.extraFolders.map((f, i) => i === idx ? { ...f, ...patch } : f) } : prev);
  };

  const save = async () => {
    if (!editor || saving) return;
    if (!editor.name.trim()) { toast("error", "Give this sandbox a name."); return; }
    if (editor.scope === "machine" && !editor.machineAck) { toast("error", "Confirm the whole-machine access warning before saving."); return; }
    setSaving(true);
    try {
      const saved = await api.sandboxSave({
        id: editor.id,
        name: editor.name.trim(),
        root_path: editor.rootPath.trim() || null,
        structure: structureLines(editor.structureText),
        scope: editor.scope,
        extra_folders: editor.extraFolders.filter((f) => f.path.trim()),
        copy_groups: editor.copyGroups,
        recapture_env: editor.id ? undefined : true,
      });
      await load();
      setEditor(null);
      await onRefresh();
      toast("success", `${saved.name} saved — ${saved.env_count} environment variables copied encrypted, ${saved.structure.length} structure entries applied.`);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const applyStructure = async (s: SandboxView) => {
    setBusy(`struct:${s.id}`);
    try {
      await api.sandboxApplyStructure(s.id);
      await load();
      toast("success", `${s.name}: folder structure applied inside ${s.root_path}.`);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const recapture = async (s: SandboxView) => {
    const groups = s.copy_groups.length ? s.copy_groups : COPY_GROUPS.map((g) => g.id);
    if (!window.confirm(`Refresh the encrypted environment snapshot for “${s.name}”? This copies ${groups.join(", ")} — including secret values — into the encrypted vault. Values are never shown raw.`)) return;
    setBusy(`env:${s.id}`);
    try {
      const updated = await api.sandboxCaptureEnv(s.id, groups);
      await load();
      toast("success", `${updated.name}: ${updated.env_count} environment variables copied encrypted.`);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const activate = async (s: SandboxView) => {
    if (s.scope === "machine") {
      setMachineChecked(false);
      setConfirmMachine(s);
      return;
    }
    setBusy(`act:${s.id}`);
    try {
      await api.sandboxActivate(s.id, false);
      await load();
      await onRefresh();
      toast("success", `Sandbox active: ${s.name}. Agent and CLI runs now use ${s.root_path} (${s.scope === "folders" ? "sandbox + extra folders" : "sandbox only"}).`);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const confirmActivateMachine = async () => {
    if (!confirmMachine || !machineChecked) return;
    const s = confirmMachine;
    setBusy(`act:${s.id}`);
    try {
      await api.sandboxActivate(s.id, true);
      setConfirmMachine(null);
      await load();
      await onRefresh();
      toast("success", `Whole-machine sandbox active: ${s.name}. This grant is logged and can be revoked any time.`);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const deactivate = async () => {
    setBusy("deactivate");
    try {
      await api.sandboxDeactivate();
      await load();
      await onRefresh();
      toast("success", "Sandbox deactivated — Agent runs are back to the normal workspace scope.");
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const remove = async (s: SandboxView) => {
    if (!window.confirm(`Remove sandbox “${s.name}” and its encrypted environment snapshot from the vault? Files on disk in ${s.root_path} are kept.`)) return;
    setBusy(`del:${s.id}`);
    try {
      await api.sandboxDelete(s.id);
      await load();
      await onRefresh();
      toast("success", `${s.name} removed from the vault (files kept on disk).`);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="page fade-in sandbox-page">
      <div className="page-head">
        <div>
          <div className="eyebrow"><IonSandbox size={13} /> Sandbox <span className="cp-pill">CP-ionity</span></div>
          <h1 className="page-title" style={{ marginTop: 6 }}>Sandbox</h1>
          <p className="page-sub">Create a managed working folder with a copied environment snapshot and a folder structure — or grant it extra folders / whole-machine access. Everything sensitive stays encrypted in your vault, values are never shown raw, and Agent runs only receive the snapshot as environment variables.</p>
        </div>
        <div className="row wrap gap-8" style={{ flex: "none", justifyContent: "flex-end" }}>
          <button type="button" className="btn btn-secondary" onClick={() => void load()} disabled={loading}><RefreshCw size={15} /> Refresh</button>
          <button type="button" className="btn btn-primary" onClick={openNew}><Plus size={15} /> New sandbox</button>
        </div>
      </div>

      <div className="cp-legend card card-pad mb-14">
        <div className="row wrap gap-14" style={{ alignItems: "center" }}>
          <span className="row gap-6 small"><i className="sd-dot green" /> <b>Green</b> ready / verified</span>
          <span className="row gap-6 small"><i className="sd-dot orange" /> <b>Orange</b> needs action</span>
          <span className="row gap-6 small"><i className="sd-dot red" /> <b>Red</b> missing / blocked / high risk</span>
          <span className="grow" />
          <span className="small muted">Personal data stays on this PC · no telemetry</span>
        </div>
      </div>

      {error ? <div className="banner error mb-14"><CircleAlert size={15} /> {error}</div> : null}

      {activeSandbox ? (
        <div className={cls("banner mb-14", activeSandbox.scope === "machine" ? "sb-banner-machine" : "success")}>
          {activeSandbox.scope === "machine" ? <ShieldAlert size={16} /> : <ShieldCheck size={16} />}
          <div className="grow">
            <b>Active sandbox: {activeSandbox.name}</b> — scope <span className="mono">{activeSandbox.scope}</span> · root <span className="mono">{activeSandbox.root_path}</span> · {activeSandbox.env_count} env vars injected into Agent/CLI runs.
            {activeSandbox.scope === "machine" ? <div className="small" style={{ marginTop: 3 }}>Whole-machine access is ON (explicitly confirmed). The Agent and CLIs can reach anything your OS user can. Deactivate or delete to revoke.</div> : null}
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void deactivate()} disabled={busy === "deactivate"}>{busy === "deactivate" ? <span className="spinner" /> : <Power size={13} />} Deactivate</button>
        </div>
      ) : null}

      {loading && sandboxes.length === 0 ? (
        <div className="card card-pad row muted" style={{ gap: 8 }}><Spinner /> Loading sandboxes…</div>
      ) : sandboxes.length === 0 && !editor ? (
        <div className="card card-pad sb-empty">
          <div className="sb-empty-icon"><IonSandbox size={26} /></div>
          <b>No sandbox yet</b>
          <p className="small muted">A sandbox gives the Agent a clean folder with a copied environment (OS vars, Security & signing credentials, CLI Providers, databases, AI keys) and an access scope you control. Start from a template, then activate it from Chat.</p>
          <button type="button" className="btn btn-primary" onClick={openNew}><Plus size={15} /> Create your first sandbox</button>
        </div>
      ) : null}

      <div className="sb-grid">
        {sandboxes.map((s) => (
          <article key={s.id} className={cls("card sb-card", s.active && "active", s.scope === "machine" && "machine")} data-sandbox={s.id}>
            <div className="sb-head">
              <div className={cls("sb-icon", s.active && "active")}><IonSandbox size={18} /></div>
              <div className="grow" style={{ minWidth: 0 }}>
                <div className="row wrap gap-6" style={{ alignItems: "center" }}>
                  <span className="sb-name">{s.name}</span>
                  {s.active ? <span className="badge badge-green"><Check size={11} /> Active</span> : null}
                  <span className={cls("badge", s.scope === "machine" ? "badge-red" : s.scope === "folders" ? "badge-amber" : "badge-blue")}>{s.scope === "machine" ? "Whole machine" : s.scope === "folders" ? "Sandbox + folders" : "Sandbox only"}</span>
                </div>
                <div className="small muted mono sb-root" title={s.root_path}>{s.root_path}</div>
              </div>
            </div>

            <div className="sb-lines">
              {s.status_lines.map((line) => (
                <div className="cp-line" key={line.label}>
                  <i className={`sd-dot ${line.state}`} />
                  <span className="cp-line-k">{line.label}</span>
                  <span className="cp-line-v">{line.detail}</span>
                </div>
              ))}
            </div>

            <div className="sb-env">
              <b>Environment snapshot</b>
              <span className="small muted"> · {s.env_count} variables encrypted · groups: {s.copy_groups.length ? s.copy_groups.join(", ") : "none"}</span>
              {s.env_count > 0 ? (
                <div className="row wrap gap-6 mt-6">
                  {s.env_names.slice(0, 10).map((name) => <span className="badge mono" key={name}>{name}</span>)}
                  {s.env_names.length > 10 ? <span className="small muted">+{s.env_names.length - 10} more names (values hidden)</span> : null}
                </div>
              ) : null}
            </div>

            <div className="row wrap gap-6 sb-actions">
              {s.active ? (
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => void deactivate()} disabled={!!busy}><Power size={13} /> Deactivate</button>
              ) : (
                <button type="button" className={cls("btn btn-sm", s.scope === "machine" ? "btn-danger-soft" : "btn-primary")} onClick={() => void activate(s)} disabled={!!busy}>
                  {busy === `act:${s.id}` ? <span className="spinner" /> : s.scope === "machine" ? <ShieldAlert size={13} /> : <Play size={13} />} Activate
                </button>
              )}
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => openEdit(s)}><Save size={13} /> Edit</button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => void applyStructure(s)} disabled={!!busy}>{busy === `struct:${s.id}` ? <span className="spinner" /> : <FolderPlus size={13} />} Apply structure</button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => void recapture(s)} disabled={!!busy}>{busy === `env:${s.id}` ? <span className="spinner" /> : <RefreshCw size={13} />} Refresh env</button>
              <span className="grow" />
              <button type="button" className="icon-btn danger" title="Delete sandbox profile" onClick={() => void remove(s)} disabled={!!busy}><Trash2 size={14} /></button>
            </div>
            {s.last_used_at ? <div className="small muted mt-6">Last activated {relativeTime(s.last_used_at)}</div> : null}
          </article>
        ))}
      </div>

      {sandboxes.length > 0 && !editor ? (
        <div className="row wrap gap-8 mt-12" style={{ alignItems: "center" }}>
          <span className="small muted">Sandbox runs show a <b>SANDBOX</b> badge in Chat. Active sandbox: {activeSandbox?.name ?? "none"} · Agent target: {activeSandbox ? activeSandbox.root_path : (dashboard.workspace?.path ?? "no workspace")}.</span>
          <span className="grow" />
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => onNavigate("chat")}>Open Chat</button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => onNavigate("connectors")}>CLI Providers</button>
        </div>
      ) : null}

      <div className="banner info mt-14">
        <ShieldCheck size={16} />
        <span><b>Permissions &amp; privacy.</b> Copying all environments (including the Security & signing credentials group) includes secret values — they are stored encrypted in your AES-256-GCM vault, shown only as variable names, and injected into Agent/CLI child processes as environment variables. Missing root folders are created automatically (mkdir) on save/activate, and the always-on WIPO + GDPR/POPIA guardrails apply to every Agent run. Whole-machine scope requires explicit confirmation every time it is turned on and is recorded in your activity log. Files on disk are kept when a sandbox profile is deleted.</span>
      </div>

      {editor ? (
        <Modal
          title={editor.id ? `Edit sandbox` : "New sandbox"}
          subtitle="Copy environments, shape the folder tree and choose how much of the machine the Agent may reach."
          icon={<IonSandbox size={18} />}
          size="lg"
          onClose={() => { if (!saving) setEditor(null); }}
          footer={
            <>
              <button type="button" className="btn btn-ghost" onClick={() => setEditor(null)} disabled={saving}>Cancel</button>
              <span className="grow" />
              <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={saving || (editor.scope === "machine" && !editor.machineAck)}>
                {saving ? <span className="spinner" /> : <Save size={14} />} {saving ? "Saving…" : editor.id ? "Save changes" : "Create sandbox"}
              </button>
            </>
          }
        >
          <div className="sb-form">
            <div className="form-grid">
              <div className="field">
                <label className="field-label" htmlFor="sb-name">Sandbox name</label>
                <input id="sb-name" className="input" value={editor.name} onChange={(e) => setEditor({ ...editor, name: e.target.value })} placeholder="e.g. client-portal-sandbox" disabled={saving} autoFocus />
              </div>
              <div className="field">
                <label className="field-label" htmlFor="sb-root">Root folder <span className="muted" style={{ fontWeight: 400 }}>(optional)</span></label>
                <div className="row gap-6">
                  <input id="sb-root" className="input mono grow" style={{ fontSize: 12 }} value={editor.rootPath} onChange={(e) => setEditor({ ...editor, rootPath: e.target.value })} placeholder="Default: <app data>/sandboxes/<name>" disabled={saving} />
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => void browseRoot()} disabled={saving} title="Browse for a folder"><FolderOpen size={14} /> Browse…</button>
                </div>
                <div className="field-hint">Choose any folder as the sandbox root, or leave empty for the default. Missing folders are created automatically (mkdir) when you save or activate.</div>
              </div>
            </div>

            <div className="sb-block">
              <div className="sb-block-title"><HardDrive size={15} /> Copy all environments <span className="badge badge-blue" style={{ marginLeft: 6 }}>encrypted · optional per group</span></div>
              <p className="small muted">All groups are selected by default. Secret values are copied into the encrypted vault snapshot, never displayed raw and only exposed to Agent runs as environment variables.</p>
              <div className="col gap-6 mt-8">
                {COPY_GROUPS.map((g) => (
                  <label className="sb-check" key={g.id}>
                    <input type="checkbox" checked={editor.copyGroups.includes(g.id)} onChange={() => toggleGroup(g.id)} disabled={saving || (!!editor.id)} />
                    <span><b>{g.label}</b><span className="small muted"> — {g.detail}</span></span>
                  </label>
                ))}
              </div>
              {editor.id ? <div className="small muted mt-6">Changing copied groups for an existing sandbox uses <b>Refresh env</b> after saving.</div> : null}
            </div>

            <div className="sb-block">
              <div className="sb-block-title"><FolderOpen size={15} /> Folder structure</div>
              <div className="row wrap gap-6 mt-6">
                {PRESETS.map((p) => (
                  <button type="button" key={p.id} className="canvas-cmd-chip" onClick={() => setEditor({ ...editor, structureText: p.lines.join("\n") })} disabled={saving}>{p.label}</button>
                ))}
              </div>
              <div className="sb-structure-grid mt-8">
                <div className="field" style={{ margin: 0 }}>
                  <label className="field-label" htmlFor="sb-structure">Paths — one per line, end with / for a folder</label>
                  <textarea id="sb-structure" className="input mono" rows={8} style={{ fontSize: 12, lineHeight: 1.55, resize: "vertical" }} value={editor.structureText} onChange={(e) => setEditor({ ...editor, structureText: e.target.value })} placeholder={"src/\nsrc/components/\ndocs/\nREADME.md"} disabled={saving} spellCheck={false} />
                </div>
                <div>
                  <div className="field-label">Preview</div>
                  <pre className="sb-tree-preview" aria-label="Folder structure preview">
                    {preview.length === 0
                      ? "(empty sandbox)"
                      : preview.map((node, idx) => `${"  ".repeat(node.depth)}${node.dir ? "📁" : "📄"} ${node.label}${node.dir ? "/" : ""}`).join("\n")}
                  </pre>
                </div>
              </div>
            </div>

            <div className="sb-block">
              <div className="sb-block-title"><ShieldAlert size={15} /> Access scope</div>
              <div className="sb-scope-grid mt-8">
                <button type="button" className={cls("sb-scope", editor.scope === "sandbox" && "selected green")} onClick={() => setEditor({ ...editor, scope: "sandbox" })} disabled={saving}>
                  <span className="row gap-6"><i className="sd-dot green" /> <b>Sandbox only</b></span>
                  <span className="small muted">Agent works only inside the sandbox root with the copied environment. Safest default.</span>
                </button>
                <button type="button" className={cls("sb-scope", editor.scope === "folders" && "selected orange")} onClick={() => setEditor({ ...editor, scope: "folders" })} disabled={saving}>
                  <span className="row gap-6"><i className="sd-dot orange" /> <b>Sandbox + extra folders</b></span>
                  <span className="small muted">Also grant specific host folders read-only or read/write.</span>
                </button>
                <button type="button" className={cls("sb-scope", editor.scope === "machine" && "selected red")} onClick={() => setEditor({ ...editor, scope: "machine", machineAck: false })} disabled={saving}>
                  <span className="row gap-6"><i className="sd-dot red" /> <b>Whole machine</b></span>
                  <span className="small muted">Full host filesystem access under your OS user. Requires explicit confirmation and is logged.</span>
                </button>
              </div>

              {editor.scope === "folders" ? (
                <div className="mt-8">
                  {editor.extraFolders.map((folder, idx) => (
                    <div className="row gap-6 mt-6" key={idx}>
                      <input className="input mono grow" style={{ fontSize: 12 }} value={folder.path} onChange={(e) => updateFolder(idx, { path: e.target.value })} placeholder="C:\Projects\client-a or /home/me/project" disabled={saving} />
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => void browseExtraFolder(idx)} disabled={saving} title="Browse for a folder"><FolderOpen size={13} /> Browse…</button>
                      <select className="select" style={{ width: 130 }} value={folder.mode} onChange={(e) => updateFolder(idx, { mode: e.target.value })} disabled={saving}>
                        <option value="read">Read only</option>
                        <option value="write">Read + write</option>
                      </select>
                      <button type="button" className="icon-btn danger" onClick={() => setEditor({ ...editor, extraFolders: editor.extraFolders.filter((_, i) => i !== idx) })} title="Remove folder"><X size={14} /></button>
                    </div>
                  ))}
                  <button type="button" className="btn btn-secondary btn-sm mt-8" onClick={() => setEditor({ ...editor, extraFolders: [...editor.extraFolders, { path: "", mode: "read" }] })} disabled={saving}><Plus size={13} /> Add folder</button>
                </div>
              ) : null}

              {editor.scope === "machine" ? (
                <div className="sb-machine-warning mt-8">
                  <div className="row gap-8" style={{ alignItems: "flex-start" }}>
                    <ShieldAlert size={18} />
                    <div>
                      <b>Whole-machine access gives the Agent and CLIs full filesystem access under your OS user.</b>
                      <div className="small" style={{ marginTop: 4 }}>They can read, change or delete any file your user account can reach outside the sandbox. This is not OS-level isolation; it still follows your permission mode (Strict / Balanced / Speedy).</div>
                      <label className="row gap-8 mt-8 small" style={{ cursor: "pointer", alignItems: "flex-start" }}>
                        <input type="checkbox" id="sb-machine-ack" checked={editor.machineAck} onChange={(e) => setEditor({ ...editor, machineAck: e.target.checked })} disabled={saving} />
                        <span>I understand and allow full machine access for this sandbox. Granting it will also ask for confirmation when I activate the sandbox.</span>
                      </label>
                    </div>
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </Modal>
      ) : null}

      {confirmMachine ? (
        <Modal
          title="Allow whole-machine access?"
          subtitle={`Sandbox: ${confirmMachine.name}`}
          icon={<ShieldAlert size={18} />}
          size="sm"
          onClose={() => { if (busy !== `act:${confirmMachine.id}`) setConfirmMachine(null); }}
          footer={
            <>
              <button type="button" className="btn btn-ghost" onClick={() => setConfirmMachine(null)} disabled={busy === `act:${confirmMachine.id}`}>Deny</button>
              <button type="button" className="btn btn-danger" onClick={() => void confirmActivateMachine()} disabled={!machineChecked || busy === `act:${confirmMachine.id}`}>
                {busy === `act:${confirmMachine.id}` ? <span className="spinner" /> : <ShieldAlert size={14} />} Allow whole-machine access
              </button>
            </>
          }
        >
          <div className="sb-machine-warning">
            <div className="row gap-8" style={{ alignItems: "flex-start" }}>
              <ShieldAlert size={18} />
              <div className="small">
                With this sandbox active, Main AI, the Agent and CLIs can read and write anywhere your OS user can reach — not only <span className="mono">{confirmMachine.root_path}</span>. The grant is recorded in your activity log and can be revoked by deactivating or deleting the sandbox.
                <label className="row gap-8 mt-10 small" style={{ cursor: "pointer", alignItems: "flex-start" }}>
                  <input type="checkbox" id="sb-confirm-machine" checked={machineChecked} onChange={(e) => setMachineChecked(e.target.checked)} />
                  <span>I allow whole-machine access for “{confirmMachine.name}”.</span>
                </label>
              </div>
            </div>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
