import { useCallback, useEffect, useState, type FormEvent } from "react";
import { openPath, openUrl } from "@tauri-apps/plugin-opener";
import {
  BookOpen,
  Check,
  CircleAlert,
  Cloud,
  CloudDownload,
  CloudUpload,
  ExternalLink,
  FolderOpen,
  KeyRound,
  LogOut,
  RefreshCw,
  ShieldCheck,
  UserRound,
} from "lucide-react";
import { api } from "../lib/api";
import type { Bootstrap, CloudBackup, CloudStatus } from "../lib/types";
import { cls, formatBytes, formatDate, relativeTime } from "../lib/format";
import { CopyButton, Modal, Spinner, useToast } from "./ui";

export function CloudBackupPanel({ bootstrap, onRefresh }: { bootstrap: Bootstrap; onRefresh: () => Promise<void> }) {
  const toast = useToast();
  const [status, setStatus] = useState<CloudStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [guideOpen, setGuideOpen] = useState(false);
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [firebaseKey, setFirebaseKey] = useState("");
  const [projectId, setProjectId] = useState("");
  const [saving, setSaving] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [backups, setBackups] = useState<CloudBackup[] | null>(null);
  const [listBusy, setListBusy] = useState(false);
  const [passphrase, setPassphrase] = useState("");
  const [passphrase2, setPassphrase2] = useState("");
  const [label, setLabel] = useState("");
  const [backingUp, setBackingUp] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [lastDownloaded, setLastDownloaded] = useState("");

  const applyStatus = useCallback((s: CloudStatus) => {
    setStatus(s);
    setClientId(s.client_id || "");
    setProjectId(s.project_id || "");
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const s = await api.getCloudStatus();
      applyStatus(s);
      if (s.signed_in) {
        try { setBackups(await api.cloudListBackups()); } catch { setBackups([]); }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [applyStatus]);

  useEffect(() => { void load(); }, [load]);

  const formInput = () => ({
    client_id: clientId.trim(),
    client_secret: clientSecret.trim() || null,
    firebase_api_key: firebaseKey.trim() || null,
    project_id: projectId.trim(),
  });

  const saveConfig = async (event?: FormEvent) => {
    event?.preventDefault();
    setSaving(true);
    try {
      const s = await api.saveCloudConfig(formInput());
      applyStatus(s);
      setClientSecret("");
      setFirebaseKey("");
      toast("success", "Google / Firebase configuration saved encrypted in your vault.");
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const signIn = async () => {
    if (!clientId.trim() || !projectId.trim()) { toast("error", "Enter the Google OAuth Client ID and Firebase Project ID first."); return; }
    if ((!status?.has_client_secret && !clientSecret.trim()) || (!status?.has_firebase_api_key && !firebaseKey.trim())) {
      toast("error", "Client secret and Firebase Web API key are required.");
      return;
    }
    setSigningIn(true);
    try {
      await api.saveCloudConfig(formInput());
      setClientSecret("");
      setFirebaseKey("");
      toast("info", "Opening Google sign-in in your default browser. Complete consent, then return here.");
      const s = await api.googleSignIn();
      applyStatus(s);
      await onRefresh();
      toast("success", `Signed in with Google as ${s.email || s.name || s.uid}.`);
      setListBusy(true);
      setBackups(await api.cloudListBackups().catch(() => []));
      setListBusy(false);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setSigningIn(false);
    }
  };

  const signOut = async () => {
    if (!window.confirm("Disconnect this Google account from Ionity Fusion? Backups already stored in Firebase remain there.")) return;
    try {
      const s = await api.cloudSignOut();
      applyStatus(s);
      setBackups(null);
      await onRefresh();
      toast("success", "Google account disconnected from this vault.");
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    }
  };

  const refreshBackups = async () => {
    setListBusy(true);
    try {
      setBackups(await api.cloudListBackups());
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setListBusy(false);
    }
  };

  const backup = async (event: FormEvent) => {
    event.preventDefault();
    if (passphrase.length < 8) { toast("error", "Use a backup passphrase of at least 8 characters."); return; }
    if (passphrase !== passphrase2) { toast("error", "The backup passphrases do not match."); return; }
    setBackingUp(true);
    try {
      const result = await api.cloudBackup(passphrase, label.trim() || null);
      setPassphrase("");
      setPassphrase2("");
      setLabel("");
      toast("success", `Encrypted backup uploaded (${formatBytes(result.bytes)}) · id ${result.id}.`);
      await onRefresh();
      await refreshBackups();
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBackingUp(false);
    }
  };

  const download = async (item: CloudBackup) => {
    setDownloadingId(item.id);
    try {
      const saved = await api.cloudDownloadBackup(item.id, null);
      setLastDownloaded(saved);
      toast("success", `Backup downloaded to ${saved}`);
      await onRefresh();
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setDownloadingId(null);
    }
  };

  if (loading && !status) {
    return <div className="page narrow"><div className="card card-pad row muted"><Spinner /> Loading cloud settings…</div></div>;
  }

  return (
    <div className="page narrow fade-in">
      <div className="page-head">
        <div>
          <div className="eyebrow"><Cloud size={13} /> Settings · Google &amp; cloud backup</div>
          <h1 className="page-title" style={{ marginTop: 6 }}>Google Sign-In + Firebase, free-tier ready</h1>
          <p className="page-sub">Optional. Sign in with Google through your system browser, verified by Firebase Authentication. Backups are encrypted on this PC first — Firebase Firestore only ever stores ciphertext. Your local vault remains the source of truth.</p>
        </div>
        <div className="row gap-8" style={{ flex: "none" }}>
          <button type="button" className="btn btn-ghost" onClick={() => setGuideOpen(true)}><BookOpen size={15} /> Setup steps</button>
          <button type="button" className="btn btn-secondary" onClick={() => openUrl("https://console.firebase.google.com").catch(() => {})}><ExternalLink size={15} /> Firebase console</button>
        </div>
      </div>

      {error ? <div className="banner error mb-16"><CircleAlert size={15} /> {error}</div> : null}

      <div className="settings-stack">
        <section className="card section-card">
          <div className="row-between mb-8">
            <div className="section-title"><UserRound size={17} /> Google account</div>
            <span className={cls("badge", status?.signed_in ? "badge-green" : status?.configured ? "badge-blue" : "badge")}>
              {status?.signed_in ? <><Check size={11} /> Signed in</> : status?.configured ? "Configured" : "Not configured"}
            </span>
          </div>
          <div className="section-desc">OAuth 2.0 Authorization Code + PKCE runs in your default browser with a loopback redirect (no embedded WebView login, no passwords seen by Fusion). The Google ID token is exchanged with Firebase Identity Toolkit. Your Firebase refresh token stays inside the encrypted vault.</div>

          {status?.signed_in ? (
            <div className="location-card" style={{ marginTop: 0 }}>
              {status.picture ? <img src={status.picture} alt="" width={38} height={38} style={{ borderRadius: "50%" }} referrerPolicy="no-referrer" /> : <div className="location-pin"><UserRound size={17} /></div>}
              <div className="grow">
                <div className="strong" style={{ fontSize: 13.5 }}>{status.name || status.email || "Google user"}</div>
                <div className="small muted">{status.email} · Firebase uid <span className="mono">{status.uid.slice(0, 12)}…</span> · project <span className="mono">{status.project_id}</span></div>
              </div>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => void signOut()}><LogOut size={14} /> Sign out</button>
            </div>
          ) : (
            <form className="col gap-12" onSubmit={saveConfig}>
              <div className="form-grid">
                <div className="field">
                  <label className="field-label" htmlFor="cloud-client">Google OAuth Client ID</label>
                  <input id="cloud-client" className="input mono" style={{ fontSize: 12 }} value={clientId} onChange={(e) => setClientId(e.target.value)} placeholder="1234567890-abc.apps.googleusercontent.com" disabled={signingIn} />
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="cloud-project">Firebase Project ID</label>
                  <input id="cloud-project" className="input mono" style={{ fontSize: 12 }} value={projectId} onChange={(e) => setProjectId(e.target.value)} placeholder="my-ionity-fusion" disabled={signingIn} />
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="cloud-secret"><KeyRound size={13} /> Google OAuth Client secret</label>
                  <input id="cloud-secret" className="input mono" style={{ fontSize: 12 }} type="password" value={clientSecret} onChange={(e) => setClientSecret(e.target.value)} placeholder={status?.has_client_secret ? "•••••••• saved — leave blank to keep" : "GOCSPX-…"} autoComplete="off" disabled={signingIn} />
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="cloud-fbkey"><KeyRound size={13} /> Firebase Web API key</label>
                  <input id="cloud-fbkey" className="input mono" style={{ fontSize: 12 }} type="password" value={firebaseKey} onChange={(e) => setFirebaseKey(e.target.value)} placeholder={status?.has_firebase_api_key ? "•••••••• saved — leave blank to keep" : "AIza…"} autoComplete="off" disabled={signingIn} />
                </div>
              </div>
              <div className="row wrap gap-8">
                <button type="submit" className="btn btn-secondary" disabled={saving || signingIn}>{saving ? <span className="spinner" /> : <Check size={15} />} Save configuration</button>
                <button type="button" className="btn btn-primary" onClick={() => void signIn()} disabled={signingIn}>
                  {signingIn ? <span className="spinner" /> : <UserRound size={15} />} {signingIn ? "Waiting for Google in your browser…" : "Sign in with Google"}
                </button>
                <span className="small muted" style={{ alignSelf: "center" }}>Uses your Firebase project's free Spark plan — no server or VM to run.</span>
              </div>
              {signingIn ? <div className="banner info"><span className="spinner" /><span>Complete the Google consent screen in your browser. This window will update automatically when you return (up to 3 minutes).</span></div> : null}
            </form>
          )}
          <div className="banner info mt-12">
            <ShieldCheck size={15} />
            <span><b>Zero-knowledge backup.</b> Backups are exported and encrypted locally with your backup passphrase (AES-256-GCM + Argon2id) before upload. API keys, provider connections, connectors and this Google session are never included. Ionity cannot read your cloud backups.</span>
          </div>
        </section>

        {status?.signed_in ? (
          <>
            <section className="card section-card">
              <div className="section-title"><CloudUpload size={17} /> Back up encrypted vault to Firebase</div>
              <div className="section-desc">Creates a sealed <span className="mono">.ionityvault</span> bundle (memories, index chunks + vectors, chats, custom skills, Ionity Index snapshot) and stores it in Firestore at <span className="mono">users/{status.uid.slice(0, 8)}…/backups</span>. Keep the backup passphrase safe — without it the backup cannot be restored.</div>
              <form className="col gap-12" onSubmit={backup}>
                <div className="form-grid">
                  <div className="field">
                    <label className="field-label" htmlFor="cloud-pass">Backup passphrase</label>
                    <input id="cloud-pass" className="input" type="password" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} placeholder="At least 8 characters" autoComplete="new-password" disabled={backingUp} />
                  </div>
                  <div className="field">
                    <label className="field-label" htmlFor="cloud-pass2">Confirm passphrase</label>
                    <input id="cloud-pass2" className="input" type="password" value={passphrase2} onChange={(e) => setPassphrase2(e.target.value)} placeholder="Repeat it" autoComplete="new-password" disabled={backingUp} />
                  </div>
                  <div className="field span-2">
                    <label className="field-label" htmlFor="cloud-label">Label <span className="muted" style={{ fontWeight: 400 }}>(optional)</span></label>
                    <input id="cloud-label" className="input" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Before laptop upgrade" disabled={backingUp} />
                  </div>
                </div>
                <div className="row wrap gap-8">
                  <button type="submit" className="btn btn-primary" disabled={backingUp || !passphrase || !passphrase2}>
                    {backingUp ? <span className="spinner" /> : <CloudUpload size={15} />} {backingUp ? "Encrypting & uploading…" : "Back up encrypted vault"}
                  </button>
                  <span className="small muted" style={{ alignSelf: "center" }}>One Firestore document (free-tier friendly; limit ~900 KB encoded per backup).</span>
                </div>
              </form>
            </section>

            <section className="card section-card">
              <div className="row-between mb-8">
                <div className="section-title"><CloudDownload size={17} /> Cloud backups</div>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => void refreshBackups()} disabled={listBusy}>{listBusy ? <span className="spinner" /> : <RefreshCw size={14} />} Refresh</button>
              </div>
              <div className="section-desc">Downloading saves an encrypted <span className="mono">.ionityvault</span> to your download folder. Restore it from <b>Workspace → Memory &amp; RAG → Import</b> with the backup passphrase.</div>
              {!backups || backups.length === 0 ? (
                <div className="small muted">{listBusy ? "Reading backups from Firestore…" : "No cloud backups yet for this account."}</div>
              ) : (
                <div className="col gap-8">
                  {backups.map((item) => (
                    <div className="provider-row" key={item.id}>
                      <div className="connector-icon"><Cloud size={16} /></div>
                      <div className="grow">
                        <div className="strong" style={{ fontSize: 13.5 }}>{item.label || "Encrypted backup"}</div>
                        <div className="small muted mt-4">{formatDate(item.created_at)} · {relativeTime(item.created_at)} · {formatBytes(item.bytes)} · v{item.app_version} · <span className="mono">{item.id}</span></div>
                      </div>
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => void download(item)} disabled={downloadingId === item.id}>
                        {downloadingId === item.id ? <span className="spinner" /> : <CloudDownload size={14} />} Download
                      </button>
                    </div>
                  ))}
                </div>
              )}
              {lastDownloaded ? (
                <div className="banner success mt-12">
                  <Check size={15} />
                  <div className="grow"><b>Saved:</b> <span className="mono">{lastDownloaded}</span><div className="mt-8"><button type="button" className="btn btn-secondary btn-sm" onClick={() => openPath(lastDownloaded).catch((e) => toast("error", String(e)))}><FolderOpen size={14} /> Show file</button></div></div>
                </div>
              ) : null}
            </section>
          </>
        ) : null}

        <div className="small muted">Local app data: <span className="mono">{bootstrap.data_dir}</span> · Cloud backup is optional; everything works offline without it.</div>
      </div>

      {guideOpen ? (
        <Modal
          title="Set up Google Sign-In + Firebase free backend"
          subtitle="About 10 minutes in the Firebase and Google Cloud consoles. No VM, no server — Firebase Spark (free) is enough for sign-in and small encrypted backups."
          icon={<BookOpen size={18} />}
          size="lg"
          onClose={() => setGuideOpen(false)}
          footer={<button type="button" className="btn btn-primary" onClick={() => setGuideOpen(false)}>Got it</button>}
        >
          <div className="guide-steps">
            <div className="guide-step"><span className="gs-num">1</span><div><b>Create the Firebase project</b><p>In <span className="mono">console.firebase.google.com</span> create a project (Spark free plan). Add a Web app (<span className="mono">&lt;/&gt;</span>) and copy the <b>apiKey</b> and <b>projectId</b>.</p></div></div>
            <div className="guide-step"><span className="gs-num">2</span><div><b>Enable Google sign-in</b><p>Firebase Console → Build → Authentication → Sign-in method → enable <b>Google</b>, choose a support email and save. Add your Google account as a test user if the app is in testing mode.</p></div></div>
            <div className="guide-step"><span className="gs-num">3</span><div><b>Create an OAuth desktop client</b><p>Google Cloud Console → APIs &amp; Services → OAuth consent screen (External, add your email as test user) → Credentials → Create credentials → OAuth client ID → <b>Desktop app</b>. Copy the Client ID and Client secret. No redirect URI needs to be registered — Fusion uses the loopback <span className="mono">http://127.0.0.1:&lt;random port&gt;</span> flow with PKCE.</p></div></div>
            <div className="guide-step"><span className="gs-num">4</span><div><b>Enable Firestore</b><p>Firebase Console → Build → Firestore Database → Create database (production mode, choose a region close to you, e.g. <span className="mono">africa-south1</span> or <span className="mono">eur3</span>). Add rules so each user can only read/write under their own <span className="mono">{"users/{uid}"}</span> path.</p></div></div>
            <div className="guide-step"><span className="gs-num">5</span><div><b>Paste, sign in, back up</b><p>Paste the four values above, press <b>Sign in with Google</b>, finish consent in your browser, then create an encrypted backup. Only ciphertext is stored in Firestore; the passphrase never leaves this PC.</p></div></div>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
