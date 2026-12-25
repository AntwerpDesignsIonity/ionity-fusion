import { useCallback, useEffect, useState } from "react";
import {
  ArrowRight,
  Brain,
  CircleAlert,
  Cpu,
  Database,
  Fingerprint,
  Globe2,
  HardDrive,
  KeyRound,
  Lock,
  MapPin,
  RefreshCw,
  ShieldCheck,
  WifiOff,
} from "lucide-react";
import { api } from "../lib/api";
import type { Bootstrap, Dashboard, IntegrityReport, ViewId } from "../lib/types";
import { cls, formatBytes, formatDate, formatShortDate, relativeTime, truncate } from "../lib/format";
import { CopyButton, Spinner, Toggle, useToast } from "./ui";
import { ActivityRow } from "./Dashboard";

export function VaultPrivacy({
  bootstrap,
  dashboard,
  onRefresh,
  onLock,
  onNavigate,
}: {
  bootstrap: Bootstrap;
  dashboard: Dashboard;
  onRefresh: () => Promise<void>;
  onLock: () => void;
  onNavigate: (view: ViewId) => void;
}) {
  const toast = useToast();
  const device = bootstrap.settings.device;
  const geo = device.geo;
  const geoOn = bootstrap.settings.geo_consent;
  const noNetwork = !!bootstrap.settings.no_network_mode;
  const [netBusy, setNetBusy] = useState(false);
  const [geoBusy, setGeoBusy] = useState(false);
  const [integrity, setIntegrity] = useState<IntegrityReport | null>(null);
  const [integrityBusy, setIntegrityBusy] = useState(false);
  const [integrityError, setIntegrityError] = useState("");
  const [lockBusy, setLockBusy] = useState(false);
  const [lockScreenBusy, setLockScreenBusy] = useState(false);
  const [newPass, setNewPass] = useState("");
  const [newPass2, setNewPass2] = useState("");
  const requirePassphrase = bootstrap.settings.require_passphrase;
  const lockScreenEnabled = !!bootstrap.settings.lock_screen_enabled;
  const lockAvailable = lockScreenEnabled || requirePassphrase;

  const toggleLockScreen = async (next: boolean) => {
    setLockScreenBusy(true);
    try {
      await api.updatePreferences({ lock_screen_enabled: next });
      toast("success", next
        ? "Lock screen enabled. Fusion will show Unlock Ionity Fusion on launch and when locking the vault."
        : "Lock screen off. Fusion now lands straight inside the app using this PC's device key.");
      await onRefresh();
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setLockScreenBusy(false);
    }
  };

  const enablePassphraseLogin = async () => {
    if (newPass.length < 8) { toast("error", "Use a passphrase of at least 8 characters."); return; }
    if (newPass !== newPass2) { toast("error", "The passphrases do not match."); return; }
    setLockBusy(true);
    try {
      await api.configureVaultLock(true, newPass);
      setNewPass("");
      setNewPass2("");
      toast("success", "Passphrase login enabled. The vault was re-encrypted and the device key removed.");
      await onRefresh();
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setLockBusy(false);
    }
  };

  const disablePassphraseLogin = async () => {
    if (!window.confirm("Disable the launch passphrase and switch back to automatic OS device-key unlock on this PC? The vault stays AES-256-GCM encrypted.")) return;
    setLockBusy(true);
    try {
      await api.configureVaultLock(false, null);
      toast("success", "Passphrase login disabled. Fusion now unlocks automatically with the Windows-protected device key.");
      await onRefresh();
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setLockBusy(false);
    }
  };

  const loadIntegrity = useCallback(async () => {
    setIntegrityBusy(true);
    setIntegrityError("");
    try {
      setIntegrity(await api.getIntegrityReport());
    } catch (err) {
      setIntegrityError(err instanceof Error ? err.message : String(err));
    } finally {
      setIntegrityBusy(false);
    }
  }, []);
  useEffect(() => { void loadIntegrity(); }, [loadIntegrity, dashboard.workspace?.path]);

  const toggleNoNetwork = async (next: boolean) => {
    if (next && !window.confirm("Enable no-network mode? Fusion will turn off ML sharing, MCP auto-connect, location lookups and Autopilot, and will block non-local model routes (OpenCode accounts and cloud API keys). Local runtimes such as Ollama, LM Studio, llama.cpp, vLLM and Jan keep working. Folder memory, RAG, vault and local tools stay on. For a hard guarantee also block outbound traffic for Fusion at your firewall.")) return;
    setNetBusy(true);
    try {
      await api.updatePreferences({ no_network_mode: next });
      toast("success", next ? "No-network mode is ON. Only local model routes and local tools can run." : "No-network mode is off. Cloud routes and opt-in services are available again.");
      await onRefresh();
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setNetBusy(false);
    }
  };

  const toggleGeo = async (next: boolean) => {
    setGeoBusy(true);
    try {
      await api.updatePreferences({ geo_consent: next });
      if (next) {
        const result = await api.refreshGeolocation();
        if (result.status === "ok") toast("success", `Approximate location remembered: ${[result.city, result.region, result.country].filter(Boolean).join(", ")}.`);
        else toast("error", `Location lookup failed: ${result.message || "unknown error"}`);
      } else {
        toast("info", "Location metadata turned off. Existing .ionity.ai entries keep what was already recorded.");
      }
      await onRefresh();
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setGeoBusy(false);
    }
  };

  const refreshGeo = async () => {
    setGeoBusy(true);
    try {
      const result = await api.refreshGeolocation();
      if (result.status === "ok") toast("success", `Location refreshed via ${result.source}.`);
      else toast("error", `Location lookup failed: ${result.message || "unknown error"}`);
      await onRefresh();
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setGeoBusy(false);
    }
  };

  const place = geo ? [geo.city, geo.region, geo.country].filter(Boolean).join(", ") : "";

  return (
    <div className="page fade-in">
      <div className="page-head">
        <div>
          <div className="eyebrow"><ShieldCheck size={13} /> Vault &amp; privacy</div>
          <h1 className="page-title" style={{ marginTop: 6 }}>Your data, your PC, your rules</h1>
          <p className="page-sub">Ionity Fusion keeps memory, index, conversations and credentials on this device. Know exactly what is stored, what is sent and when.</p>
        </div>
        <button type="button" className="btn btn-secondary" onClick={onLock} style={{ flex: "none" }} disabled={!lockAvailable} title={lockAvailable ? "Lock the vault now" : "Lock screen is off. Enable it below first."}><Lock size={15} /> Lock vault now</button>
      </div>

      <div className="grid-2">
        <section className="card section-card" style={{ gridColumn: "1 / -1" }}>
          <div className="section-title"><WifiOff size={17} /> No-network mode <span className="badge badge-blue" style={{ marginLeft: 6 }}>{noNetwork ? "ON - local only" : "Opt-in - default off"}</span></div>
          <div className="section-desc">A strict local-only switch. When ON, Fusion refuses non-local model routes for chat, agent runs, sub-agents and background missions, and turns off de-identified ML sharing, MCP auto-connect, approximate location lookups and Autopilot. Local runtimes (Ollama, LM Studio, llama.cpp, vLLM, Jan) and local features (folder memory, RAG, vault, Scope, Dropzone, PTY) keep working.</div>
          <div className="toggle-row" style={{ paddingTop: 0 }}>
            <div>
              <div className="tr-title">Block cloud routes and network-capable services</div>
              <div className="tr-desc">Enforced in the Rust backend (not just hidden in the UI). For a hard guarantee, also block outbound connections for Ionity Fusion at your operating-system firewall. Details: <span className="mono">ai.ionity.co.za/trust</span>.</div>
            </div>
            <Toggle checked={noNetwork} onChange={(next) => void toggleNoNetwork(next)} disabled={netBusy} label="Toggle no-network mode" />
          </div>
          {noNetwork ? (
            <div className="banner info mt-12">
              <Globe2 size={15} />
              <span><b>No-network mode is ON.</b> To use Fusion with AI, connect a local runtime in Connections → AI Providers (for example Ollama on 127.0.0.1:11434) and assign it to Main AI / AEDi. Cloud keys and OpenCode accounts are refused until you turn this off.</span>
            </div>
          ) : null}
        </section>

        <section className="card section-card">
          <div className="section-title"><Cpu size={17} /> This device &amp; client</div>
          <div className="section-desc">Attached automatically to every <span className="mono">.ionity.ai</span> entry and activity record so work can always be traced to a client and machine.</div>
          <div className="kv-grid">
            <div className="kv"><span className="k">PC / hostname</span><span className="v strong">{device.hostname}</span></div>
            <div className="kv"><span className="k">Windows user</span><span className="v">{device.username}</span></div>
            <div className="kv"><span className="k">Operating system</span><span className="v">{device.os}</span></div>
            <div className="kv"><span className="k">Locale · timezone</span><span className="v">{device.locale} · {device.timezone}</span></div>
            <div className="kv span-2">
              <span className="k">Client ID</span>
              <span className="v row gap-6"><span className="mono" style={{ fontSize: 11.5 }}>{device.client_id}</span><CopyButton value={device.client_id} /></span>
            </div>
            <div className="kv span-2">
              <span className="k">Device ID</span>
              <span className="v row gap-6"><span className="mono" style={{ fontSize: 11.5 }}>{device.device_id}</span><CopyButton value={device.device_id} /></span>
            </div>
            <div className="kv"><span className="k">First seen</span><span className="v">{formatDate(device.first_seen)}</span></div>
            <div className="kv"><span className="k">Last seen</span><span className="v">{formatDate(device.last_seen)}</span></div>
          </div>
        </section>

        <section className="card section-card">
          <div className="section-title"><MapPin size={17} /> Approximate location metadata</div>
          <div className="section-desc">Optional and off by default. When enabled, Fusion asks ipwho.is for a coarse location derived from your public IP and stores it with this device's metadata. No IP address is saved.</div>
          <div className="toggle-row" style={{ paddingTop: 0 }}>
            <div>
              <div className="tr-title">Remember approximate location</div>
              <div className="tr-desc">Adds city, region, country, coarse coordinates and timezone to new .ionity.ai entries and activity. You can turn it off at any time.</div>
            </div>
            <Toggle checked={geoOn} onChange={(next) => void toggleGeo(next)} disabled={geoBusy || noNetwork} label="Toggle approximate location metadata" />
          </div>

          <div className="location-card">
            <div className="location-pin"><MapPin size={17} /></div>
            <div className="grow">
              {geoBusy ? (
                <div className="row small muted"><Spinner /> {geoOn ? "Looking up approximate location…" : "Updating preference…"}</div>
              ) : !geoOn ? (
                <><div className="strong" style={{ fontSize: 13.5 }}>Location lookups are off</div><div className="small muted">Nothing is requested from ipwho.is while this is off.</div></>
              ) : geo && geo.status === "ok" ? (
                <><div className="strong" style={{ fontSize: 13.5 }}>{place || "Location saved"}</div><div className="small muted">{geo.latitude != null && geo.longitude != null ? `${geo.latitude.toFixed(2)}, ${geo.longitude.toFixed(2)} · ` : ""}{geo.source} · {relativeTime(geo.updated_at)}</div></>
              ) : geo && geo.status === "error" ? (
                <><div className="strong" style={{ fontSize: 13.5, color: "var(--red)" }}>Last lookup failed</div><div className="small muted">{geo.message || "The geolocation service could not be reached."}</div></>
              ) : (
                <><div className="strong" style={{ fontSize: 13.5 }}>Consent given — not looked up yet</div><div className="small muted">Refresh to fetch coarse location metadata.</div></>
              )}
            </div>
            {geoOn ? (
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => void refreshGeo()} disabled={geoBusy || noNetwork}>
                {geoBusy ? <span className="spinner" /> : <RefreshCw size={14} />} Refresh
              </button>
            ) : null}
          </div>

          {geoOn && geo && geo.updated_at ? <div className="field-hint mt-8">Last updated {formatDate(geo.updated_at)}{geo.timezone ? ` · service timezone ${geo.timezone}` : ""}.</div> : null}
          <div className="banner info mt-12">
            <Globe2 size={15} />
            <span>This is the only feature that contacts a service you did not configure. It is a convenience for note metadata, not tracking — and it never runs without this switch.</span>
          </div>
        </section>

        <section className="card section-card">
          <div className="section-title"><KeyRound size={17} /> Encrypted vault</div>
          <div className="section-desc">Your memory, index, chats, connector tokens and API key live in one encrypted file. By default it is protected by a random key wrapped with Windows DPAPI (current user) and opens automatically — no login prompt. A launch passphrase is optional.</div>
          <div className="kv-grid mb-12">
            <div className="kv"><span className="k">Encryption</span><span className="v">AES-256-GCM · random 96-bit nonce per save</span></div>
            <div className="kv"><span className="k">Unlock mode</span><span className="v">{requirePassphrase ? "Passphrase login ON · Argon2id" : "OS device-key auto-unlock (DPAPI) · passphrase OFF"}</span></div>
            <div className="kv"><span className="k">Vault file</span><span className="v mono" style={{ fontSize: 11.5 }}>{bootstrap.vault_path}</span></div>
            <div className="kv"><span className="k">Contents now</span><span className="v">{dashboard.memories} memories · {dashboard.chunks} chunks · {dashboard.chats} chats · {dashboard.mcp_total} connectors</span></div>
          </div>
          <div className="row wrap gap-8">
            <button type="button" className="btn btn-secondary btn-sm" onClick={onLock} disabled={!lockAvailable} title={lockAvailable ? "Lock the vault now" : "Lock screen is off. Enable it below first."}><Lock size={14} /> Lock vault</button>
            {!lockAvailable ? <span className="small muted" style={{ alignSelf: "center" }}>Lock screen is off — Fusion lands inside the app itself. Enable it below if you want a lock screen.</span> : null}
          </div>
          <div className="toggle-row" style={{ marginTop: 12 }}>
            <div>
              <div className="tr-title">Show lock screen on launch <span className="badge badge-blue" style={{ marginLeft: 6 }}>{requirePassphrase ? "Always on with passphrase" : lockScreenEnabled ? "On" : "Optional · default off"}</span></div>
              <div className="tr-desc">Off by default: Fusion opens straight into the app itself using this PC&apos;s OS-protected device key. Turn it on to show the <b>Unlock Ionity Fusion</b> lock screen on launch and when locking the vault (recommended on shared PCs).</div>
            </div>
            <Toggle checked={requirePassphrase || lockScreenEnabled} onChange={(next) => void toggleLockScreen(next)} disabled={lockScreenBusy || requirePassphrase} label="Show lock screen on launch" />
          </div>
          <div className="toggle-row" style={{ marginTop: 12 }}>
            <div>
              <div className="tr-title">Require a passphrase on launch <span className="badge badge-blue" style={{ marginLeft: 6 }}>{requirePassphrase ? "On" : "Optional · default off"}</span></div>
              <div className="tr-desc">Off by default: Fusion opens instantly on this trusted PC using the OS-protected device key. Turn it on to re-encrypt the vault with a passphrase (Argon2id) and require it every launch — recommended on shared PCs.</div>
            </div>
          </div>
          {requirePassphrase ? (
            <div className="row wrap gap-8 mt-8">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => void disablePassphraseLogin()} disabled={lockBusy}>
                {lockBusy ? <span className="spinner" /> : <KeyRound size={14} />} Disable passphrase login (use device key)
              </button>
            </div>
          ) : (
            <div className="row wrap gap-8 mt-8" style={{ alignItems: "flex-end" }}>
              <div className="field" style={{ minWidth: 190, flex: 1 }}>
                <label className="field-label" htmlFor="settings-pass">New launch passphrase</label>
                <input id="settings-pass" className="input" type="password" value={newPass} onChange={(e) => setNewPass(e.target.value)} placeholder="At least 8 characters" disabled={lockBusy} autoComplete="new-password" />
              </div>
              <div className="field" style={{ minWidth: 190, flex: 1 }}>
                <label className="field-label" htmlFor="settings-pass2">Confirm passphrase</label>
                <input id="settings-pass2" className="input" type="password" value={newPass2} onChange={(e) => setNewPass2(e.target.value)} placeholder="Type it again" disabled={lockBusy} autoComplete="new-password" />
              </div>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => void enablePassphraseLogin()} disabled={lockBusy || !newPass || !newPass2}>
                {lockBusy ? <span className="spinner" /> : <KeyRound size={14} />} Set passphrase &amp; enable login
              </button>
            </div>
          )}
          <div className="banner warn mt-12">
            <CircleAlert size={15} />
            <span>{requirePassphrase ? <><b>Passphrase login is on.</b> If you forget the passphrase, Ionity cannot decrypt the vault. Keep it safe and export an encrypted backup regularly.</> : <><b>Device-key mode:</b> anyone who can use your unlocked Windows account can open Fusion. Enable a launch passphrase on shared PCs. Exports and cloud backups still use their own passphrases.</>}</span>
          </div>
        </section>

        <section className="card section-card">
          <div className="section-title"><HardDrive size={17} /> Import, export &amp; backup</div>
          <div className="section-desc">Take your AI's memory and index with you. Exports are encrypted with a separate passphrase and can be imported on any PC where Fusion is installed.</div>
          <div className="col gap-10">
            <div className="info-tile"><Database size={15} /><span><b>Encrypted export</b> carries memories, indexed chunks and vectors, conversations, activity and custom skills inside an <span className="mono">.ionityvault</span> file. API keys and connector tokens are excluded.</span></div>
            <div className="info-tile"><Brain size={15} /><span><b>Portable recall</b> importing restores the index for the exported workspaces immediately; re-index local folders to pick up files changed since the export.</span></div>
            <div className="info-tile"><ShieldCheck size={15} /><span><b>Machine-specific by design</b> device/client IDs and location metadata stay with each installation, while memories keep their original authorship in activity history.</span></div>
          </div>
          <div className="row wrap gap-8 mt-12">
            <button type="button" className="btn btn-primary btn-sm" onClick={() => onNavigate("memory")}>Open export &amp; import <ArrowRight size={14} /></button>
            <span className="small muted" style={{ alignSelf: "center" }}>Also available on the Memory &amp; RAG page.</span>
          </div>
        </section>
      </div>

      <section className="card section-card mt-16">
        <div className="card-head">
          <div>
            <div className="section-title"><ShieldCheck size={17} /> Security model at a glance</div>
            <div className="section-desc" style={{ marginBottom: 0 }}>What leaves your PC, what stays local, and which protections are on by default.</div>
          </div>
        </div>
        <div className="grid-2">
          <div className="info-tile"><Globe2 size={15} /><span><b>Network egress is explicit.</b> Prompts and retrieved context go only to the model provider you configure (or local Ollama). Connectors are fetched by npx on first connect. Location lookups happen only with consent. There is no Ionity telemetry endpoint.</span></div>
          <div className="info-tile"><KeyRound size={15} /><span><b>Secrets stay sealed.</b> API keys and connector tokens live inside the encrypted vault, are never written to <span className="mono">.ionity.ai</span>, logs or exports, and are only passed to the process that needs them.</span></div>
          <div className="info-tile"><ShieldCheck size={15} /><span><b>Rendered safely.</b> Notes and AI markdown render with scripts blocked; <span className="mono">.ionity.ai</span> HTML opens in a sandboxed iframe. A strict Content-Security-Policy is applied to the app window.</span></div>
          <div className="info-tile"><CircleAlert size={15} /><span><b>Agent approval is yours.</b> Auto-approving OpenCode tools is off by default. MCP servers run locally with your Windows user permissions — only add servers and skills you trust, and review them like any dependency.</span></div>
        </div>
      </section>

      <section className="card section-card mt-16">
        <div className="card-head">
          <div>
            <div className="section-title"><Fingerprint size={17} /> 2027-ready: vectors &amp; SHA-256 integrity</div>
            <div className="section-desc" style={{ marginBottom: 0 }}>Proof that what AEDi remembers is intact: SHA-256 manifest of the encrypted vault, the vector index, the Ionity Index snapshot and every .ionity.ai hash chain in the active workspace.</div>
          </div>
          <div className="row gap-8">
            {integrity ? <span className={cls("badge", integrity.notes.length === integrity.notes_valid ? "badge-green" : "badge-red")}><ShieldCheck size={11} /> {integrity.notes_valid}/{integrity.notes.length} note chains valid</span> : null}
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadIntegrity()} disabled={integrityBusy}>
              {integrityBusy ? <span className="spinner" /> : <RefreshCw size={14} />} {integrityBusy ? "Verifying…" : "Re-verify"}
            </button>
          </div>
        </div>
        {integrityError ? <div className="banner error"><CircleAlert size={15} /> {integrityError}</div> : null}
        {integrity ? (
          <>
            <div className="kv-grid mb-12">
              <div className="kv" style={{ gridColumn: "1 / -1" }}>
                <span className="k">Vault file SHA-256</span>
                <span className="v row gap-6"><span className="mono" style={{ fontSize: 11.5, overflowWrap: "anywhere" }}>{integrity.vault_sha256}</span><CopyButton value={integrity.vault_sha256} /></span>
              </div>
              <div className="kv" style={{ gridColumn: "1 / -1" }}>
                <span className="k">Vector index SHA-256 · {integrity.chunk_vectors} chunk vectors + {integrity.memory_vectors} memory vectors · {integrity.vector_dim} dimensions · {integrity.vector_engine}</span>
                <span className="v row gap-6"><span className="mono" style={{ fontSize: 11.5, overflowWrap: "anywhere" }}>{integrity.vector_index_sha256}</span><CopyButton value={integrity.vector_index_sha256} /></span>
              </div>
              <div className="kv" style={{ gridColumn: "1 / -1" }}>
                <span className="k">Ionity Index snapshot SHA-256 · {integrity.index_snapshot_docs} documents</span>
                <span className="v row gap-6"><span className="mono" style={{ fontSize: 11.5, overflowWrap: "anywhere" }}>{integrity.index_snapshot_sha256}</span><CopyButton value={integrity.index_snapshot_sha256} /></span>
              </div>
            </div>
            {integrity.notes.length ? (
              <div className="col gap-8 mb-12">
                {integrity.notes.slice(0, 8).map((note) => (
                  <div className="row-between" key={note.path} style={{ padding: "7px 10px", border: "1px solid var(--line)", borderRadius: 10, background: "var(--surface-2)" }}>
                    <div className="grow" style={{ minWidth: 0 }}>
                      <div className="strong ellipsis" style={{ fontSize: 12.5 }} title={note.path}>{note.folder === dashboard.workspace?.path ? "Workspace root" : note.folder.split(/[\\/]/).slice(-2).join("/")} · .ionity.ai</div>
                      <div className="small muted mono" style={{ fontSize: 10.8, overflowWrap: "anywhere" }}>head {note.head_hash.slice(0, 24)}… · {note.entries} entries</div>
                    </div>
                    <span className={cls("badge", note.valid_chain ? "badge-green" : "badge-red")}>{note.valid_chain ? "Chain intact" : "Broken"}</span>
                  </div>
                ))}
                {integrity.notes.length > 8 ? <div className="small muted">+ {integrity.notes.length - 8} more notes verified</div> : null}
              </div>
            ) : <div className="small muted mb-12">Open and index a workspace to verify its .ionity.ai chains here.</div>}
            <div className="small muted">Formats: {integrity.export_format} · verified {formatDate(integrity.generated_at)} · vault {formatBytes(integrity.vault_bytes)}. All hashes are computed locally.</div>
          </>
        ) : !integrityError ? <div className="row muted small"><Spinner /> Computing SHA-256 manifests…</div> : null}
      </section>

      <section className="card section-card mt-16">
        <div className="card-head">
          <div>
            <div className="section-title"><Database size={17} /> Recent activity</div>
            <div className="section-desc" style={{ marginBottom: 0 }}>Every action is remembered in the encrypted vault with device and client metadata. Newest first.</div>
          </div>
          <span className="badge badge-blue">{dashboard.activity.length} shown</span>
        </div>
        {dashboard.activity.length ? (
          <div className="timeline">
            {dashboard.activity.map((activity) => <ActivityRow key={activity.id} activity={activity} />)}
          </div>
        ) : (
          <div className="small muted">No activity recorded yet.</div>
        )}
        <div className="small muted mt-12">Tip: each workspace's <span className="mono">.ionity.ai</span> holds the folder-specific subset of this history as plain HTML you can open in any browser. Last device sync {formatShortDate(device.last_seen)}{truncate("", 0)}.</div>
      </section>
    </div>
  );
}
