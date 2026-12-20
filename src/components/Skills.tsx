import { useCallback, useEffect, useState, type FormEvent } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import {
  BookOpen,
  CircleAlert,
  Eye,
  FolderInput,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  Wrench,
} from "lucide-react";
import { api } from "../lib/api";
import type { SkillDetail, SkillRecord } from "../lib/types";
import { cls, formatShortDate, relativeTime, truncate } from "../lib/format";
import { EmptyState, Markdown, Modal, Spinner, Toggle, useToast } from "./ui";

export function Skills({ onRefresh, embedded }: { onRefresh: () => Promise<void>; embedded?: boolean }) {
  const toast = useToast();
  const [skills, setSkills] = useState<SkillRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [importing, setImporting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [viewSkill, setViewSkill] = useState<SkillDetail | null>(null);
  const [viewLoadingId, setViewLoadingId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [instructions, setInstructions] = useState("");
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setSkills(await api.listSkills());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const importFolder = async () => {
    try {
      const picked = await open({ title: "Choose a skill folder containing SKILL.md", directory: true, multiple: false });
      if (typeof picked !== "string") return;
      setImporting(true);
      const record = await api.importSkill(picked);
      await load();
      await onRefresh();
      toast("success", `Skill “${record.name}” imported and enabled. Its instructions are now available to AEDi and OpenCode.`);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setImporting(false);
    }
  };

  const toggle = async (skill: SkillRecord, enabled: boolean) => {
    setBusyId(skill.id);
    try {
      const updated = await api.toggleSkill(skill.id, enabled);
      setSkills((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
      if (viewSkill?.record.id === updated.id) setViewSkill({ ...viewSkill, record: updated });
      await onRefresh();
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (skill: SkillRecord) => {
    if (!window.confirm(`Delete the custom skill “${skill.name}”? Its folder in Fusion's skills directory is removed.`)) return;
    setBusyId(skill.id);
    try {
      await api.deleteSkill(skill.id);
      await load();
      await onRefresh();
      toast("success", `Skill “${skill.name}” deleted.`);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const view = async (skill: SkillRecord) => {
    setViewLoadingId(skill.id);
    try {
      setViewSkill(await api.readSkill(skill.id));
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setViewLoadingId(null);
    }
  };

  const openCreate = () => {
    setName("");
    setDescription("");
    setInstructions("");
    setCreateOpen(true);
  };

  const create = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim() || !instructions.trim()) return;
    setCreating(true);
    try {
      const record = await api.createSkill(name.trim(), description.trim(), instructions.trim());
      setCreateOpen(false);
      await load();
      await onRefresh();
      toast("success", `Skill “${record.name}” created and enabled.`);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setCreating(false);
    }
  };

  const enabledCount = skills.filter((s) => s.enabled).length;

  return (
    <div className={cls(!embedded && "page", "fade-in")}>
      <div className="page-head" style={embedded ? { marginBottom: 14 } : undefined}>
        <div>
          <div className="eyebrow"><Sparkles size={13} /> Skills</div>
          <h1 className="page-title" style={{ marginTop: 6 }}>Expertise AEDi can pick up and use</h1>
          <p className="page-sub">Skills are reusable instructions in the open <span className="mono">SKILL.md</span> convention (YAML frontmatter + Markdown). Enabled skills are injected into chat and discovered by the OpenCode engine on every agent run.</p>
        </div>
        <div className="row wrap gap-8" style={{ flex: "none", justifyContent: "flex-end" }}>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void importFolder()} disabled={importing}>
            {importing ? <span className="spinner" /> : <FolderInput size={14} />} {importing ? "Importing…" : "Import folder"}
          </button>
          <button type="button" className="btn btn-primary btn-sm" onClick={openCreate}><Plus size={15} /> New skill</button>
        </div>
      </div>

      <div className="banner info mb-16">
        <BookOpen size={16} />
        <span><b>{enabledCount} of {skills.length} skills enabled.</b> Drop any folder containing a <span className="mono">SKILL.md</span> into Fusion — Claude- and OpenCode-style skills work as-is. Built-in skills cover folder notes, RAG memory, security review, MCP connectors and Ionity brand rules.</span>
      </div>

      {error ? <div className="banner error mb-16"><CircleAlert size={15} /> {error}</div> : null}

      {loading ? (
        <div className="card card-pad row muted"><Spinner /> Loading skills…</div>
      ) : skills.length === 0 ? (
        <EmptyState
          icon={<Sparkles size={22} />}
          title="No skills yet"
          action={<button type="button" className="btn btn-primary" onClick={openCreate}><Plus size={15} /> Create a skill</button>}
        >
          Create a skill from scratch or import a folder with a SKILL.md file.
        </EmptyState>
      ) : (
        <div className="grid-3">
          {skills.map((skill) => (
            <article key={skill.id} className={cls("card skill-card", !skill.enabled && "disabled")}>
              <div className="row-between" style={{ alignItems: "flex-start" }}>
                <div className={cls("skill-icon", !skill.builtin && "custom")}>
                  {skill.builtin ? <BookOpen size={17} /> : <Wrench size={17} />}
                </div>
                <div className="row gap-6">
                  <span className={cls("badge", skill.builtin ? "badge-blue" : "badge-violet")}>{skill.builtin ? "Built-in" : "Custom"}</span>
                  <Toggle checked={skill.enabled} onChange={(next) => void toggle(skill, next)} disabled={busyId === skill.id} label={`${skill.enabled ? "Disable" : "Enable"} ${skill.name}`} />
                </div>
              </div>
              <div>
                <div className="skill-name">{skill.name}</div>
                <div className="small muted mono" style={{ fontSize: 10.5, marginTop: 2 }}>{skill.id}</div>
              </div>
              <div className="skill-desc">{truncate(skill.description, 190)}</div>
              <div className="skill-foot">
                <span className={cls("badge", skill.enabled ? "badge-green" : "")}>{skill.enabled ? "Enabled" : "Disabled"}</span>
                <span className="small muted" title={formatShortDate(skill.updated_at)}>{relativeTime(skill.updated_at)}</span>
                <span className="grow" />
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => void view(skill)} disabled={viewLoadingId === skill.id}>
                  {viewLoadingId === skill.id ? <span className="spinner" /> : <Eye size={14} />} View
                </button>
                {!skill.builtin ? (
                  <button type="button" className="icon-btn danger" title="Delete custom skill" onClick={() => void remove(skill)} disabled={busyId === skill.id}>
                    <Trash2 size={14} />
                  </button>
                ) : null}
              </div>
            </article>
          ))}
        </div>
      )}

      {createOpen ? (
        <Modal
          title="New skill"
          subtitle="Write the instructions AEDi should follow when this skill applies. It becomes available immediately."
          icon={<Pencil size={18} />}
          size="lg"
          onClose={() => setCreateOpen(false)}
          footer={
            <>
              <button type="button" className="btn btn-ghost" onClick={() => setCreateOpen(false)}>Cancel</button>
              <button type="submit" form="skill-create-form" className="btn btn-primary" disabled={creating || !name.trim() || !instructions.trim()}>
                {creating ? <span className="spinner" /> : <Sparkles size={15} />} Create skill
              </button>
            </>
          }
        >
          <form id="skill-create-form" className="col gap-12" onSubmit={create}>
            <div className="form-grid">
              <div className="field">
                <label className="field-label" htmlFor="skill-name">Name</label>
                <input id="skill-name" className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Release captain" autoFocus disabled={creating} />
              </div>
              <div className="field">
                <label className="field-label" htmlFor="skill-desc">When should AEDi use it?</label>
                <input id="skill-desc" className="input" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Use when preparing or reviewing a release." disabled={creating} />
              </div>
            </div>
            <div className="field">
              <label className="field-label" htmlFor="skill-instructions">Instructions (Markdown)</label>
              <textarea id="skill-instructions" className="textarea mono" rows={10} value={instructions} onChange={(e) => setInstructions(e.target.value)} placeholder={"# Release checklist\n\n1. Run the full test suite and record the result.\n2. Check the changelog and version numbers.\n3. Verify secrets are not committed.\n4. Append a summary entry to the folder's .ionity.ai note."} disabled={creating} />
              <div className="field-hint">Fusion writes this into <span className="mono">skills/&lt;id&gt;/SKILL.md</span> with YAML frontmatter, compatible with OpenCode and Claude skills.</div>
            </div>
          </form>
        </Modal>
      ) : null}

      {viewSkill ? (
        <Modal
          title={viewSkill.record.name}
          subtitle={viewSkill.record.description}
          icon={viewSkill.record.builtin ? <BookOpen size={18} /> : <Wrench size={18} />}
          size="lg"
          onClose={() => setViewSkill(null)}
          footer={
            <>
              <span className="small muted grow" style={{ textAlign: "left" }}>id: <span className="mono">{viewSkill.record.id}</span> · updated {formatShortDate(viewSkill.record.updated_at)}</span>
              <button type="button" className="btn btn-secondary" onClick={() => void toggle(viewSkill.record, !viewSkill.record.enabled)} disabled={busyId === viewSkill.record.id}>
                {viewSkill.record.enabled ? "Disable skill" : "Enable skill"}
              </button>
              <button type="button" className="btn btn-primary" onClick={() => setViewSkill(null)}>Done</button>
            </>
          }
        >
          <div className="row wrap gap-6 mb-12">
            <span className={cls("badge", viewSkill.record.builtin ? "badge-blue" : "badge-violet")}>{viewSkill.record.builtin ? "Built-in" : "Custom"}</span>
            <span className={cls("badge", viewSkill.record.enabled ? "badge-green" : "")}>{viewSkill.record.enabled ? "Enabled — injected into AEDi and OpenCode" : "Disabled"}</span>
          </div>
          <div className="legal-md"><Markdown content={viewSkill.instructions} /></div>
        </Modal>
      ) : null}
    </div>
  );
}
