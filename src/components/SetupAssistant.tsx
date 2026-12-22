import { useState } from "react";
import { Check, Cloud, Eye, FolderOpen, Plug, ShieldCheck, Sparkles, X } from "lucide-react";
import { api } from "../lib/api";
import type { Bootstrap, Dashboard, ViewId } from "../lib/types";
import { Toggle, useToast } from "./ui";
import { cls } from "../lib/format";

/** Friendly post-gate setup helper: workspace folder, AI connection, optional AEDi Sight OCR,
 *  optional Google sign-in / backup, with always-on WIPO + GDPR guardrails. */
export function SetupAssistant({
  bootstrap,
  dashboard,
  profileName,
  onClose,
  onOpenFolder,
  onRefresh,
  onNavigate,
}: {
  bootstrap: Bootstrap;
  dashboard: Dashboard;
  profileName: string;
  onClose: () => void;
  onOpenFolder: () => void;
  onRefresh: () => Promise<void>;
  onNavigate: (view: ViewId) => void;
}) {
  const toast = useToast();
  const [sightBusy, setSightBusy] = useState(false);
  const [error, setError] = useState("");
  const sightOn = !!bootstrap.settings.aedi_sight_enabled;
  const workspace = dashboard.workspace;

  const toggleSight = async (next: boolean) => {
    setSightBusy(true);
    setError("");
    try {
      await api.updatePreferences({ aedi_sight_enabled: next });
      await onRefresh();
      toast("success", next ? "AEDi Sight local OCR is on." : "AEDi Sight OCR is off.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSightBusy(false);
    }
  };

  return (
    <div className="setup-overlay" role="dialog" aria-modal="true" aria-label="Setup assistant">
      <div className="setup-card">
        <div className="setup-head">
          <div>
            <div className="eyebrow"><Sparkles size={13} /> Setup assistant</div>
            <h1>Hi {profileName || "there"} — let&apos;s get you set up.</h1>
            <p>Everything here is optional. Do a step now or skip and change it later in Settings.</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close setup assistant"><X size={16} /></button>
        </div>

        {error ? <div className="banner error mb-12">{error}</div> : null}

        <div className="setup-steps">
          <div className={cls("setup-step", workspace && "done")}>
            <div className="setup-step-icon"><FolderOpen size={17} /></div>
            <div className="grow">
              <b>1 · Choose your project folder</b>
              <span>{workspace ? <>Workspace ready: <span className="mono">{workspace.name}</span> — AEDi will index it and keep local folder memory.</> : "Pick the folder you want AEDi to work in. It gets a local .ionity.ai memory and an AEDi/ folder; nothing leaves this PC."}</span>
            </div>
            {workspace ? <span className="badge badge-green"><Check size={11} /> Ready</span> : (
              <button type="button" className="btn btn-primary btn-sm" onClick={onOpenFolder}>Choose folder</button>
            )}
          </div>

          <div className={cls("setup-step", bootstrap.has_api_key && "done")}>
            <div className="setup-step-icon"><Plug size={17} /></div>
            <div className="grow">
              <b>2 · Connect an AI provider</b>
              <span>{bootstrap.has_api_key ? <>Main AI is connected with <span className="mono">{bootstrap.settings.provider.model || bootstrap.settings.provider.style}</span>.</> : "Autopilot checks OpenCode accounts, environment keys and local runtimes automatically. You can also connect a provider or local model yourself."}</span>
            </div>
            {bootstrap.has_api_key ? <span className="badge badge-green"><Check size={11} /> Ready</span> : (
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => { onNavigate("connectors"); onClose(); }}>Open Connections</button>
            )}
          </div>

          <div className="setup-step">
            <div className="setup-step-icon"><Eye size={17} /></div>
            <div className="grow">
              <b>3 · AEDi Sight OCR <span className="badge" style={{ marginLeft: 6 }}>optional · off by default</span></b>
              <span>Small built-in OCR (~18 MB, English) that reads attached images locally on this PC and guides the AI. Nothing is uploaded.</span>
            </div>
            <Toggle checked={sightOn} onChange={(v) => void toggleSight(v)} disabled={sightBusy} label="Toggle AEDi Sight OCR" />
          </div>

          <div className="setup-step">
            <div className="setup-step-icon"><Cloud size={17} /></div>
            <div className="grow">
              <b>4 · Google sign-in &amp; encrypted backup <span className="badge" style={{ marginLeft: 6 }}>optional</span></b>
              <span>Sign in with Google to remember your profile across devices and back up the encrypted vault to your Firebase Spark project.</span>
            </div>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => { onNavigate("settings"); onClose(); }}>Google &amp; cloud</button>
          </div>

          <div className="setup-step done">
            <div className="setup-step-icon"><ShieldCheck size={17} /></div>
            <div className="grow">
              <b>5 · Privacy &amp; guardrails</b>
              <span>WIPO + GDPR/POPIA guardrails are always on. Vault, memories, folder notes and AEDi/ folder stay encrypted or local on this PC.</span>
            </div>
            <span className="badge badge-green"><Check size={11} /> Active</span>
          </div>
        </div>

        <div className="setup-foot">
          <span className="small muted">Profile <b>{profileName}</b> is saved locally on this PC.</span>
          <span className="grow" />
          <button type="button" className="btn btn-primary" onClick={onClose}>Finish</button>
        </div>
      </div>
    </div>
  );
}
