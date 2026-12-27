import { useMemo, useState, type FormEvent } from "react";
import { ArrowRight, BookOpen, Boxes, Crosshair, Eye, EyeOff, Globe2, KeyRound, MapPin, Search, ShieldCheck, Sparkles } from "lucide-react";
import { IonAedi, IonBrowser, IonLock, IonNote } from "./icons";
import { api } from "../lib/api";
import type { Bootstrap } from "../lib/types";
import { basename, cls } from "../lib/format";

function passwordScore(value: string): number {
  if (!value) return 0;
  let score = 0;
  if (value.length >= 8) score += 1;
  if (value.length >= 12) score += 1;
  if (/[A-Z]/.test(value) && /[a-z]/.test(value)) score += 1;
  if (/\d/.test(value) || /[^A-Za-z0-9]/.test(value)) score += 1;
  return Math.min(4, score);
}

function AuthArt({ mode, workspaceName }: { mode: "onboard" | "lock"; workspaceName?: string }) {
  const isOnboard = mode === "onboard";
  return (
    <div className="auth-art">
      <div className="auth-art-bg" />
      <div className="auth-art-content">
        <div>
          <div className="auth-logo">
            <img className="wordmark" src="/brand/ionity-wordmark-white.png" alt="Ionity Global" />
            <img className="fusion-word" src="/brand/ionity-fusion-word-white.png" alt="FUSION" />
          </div>
          <div className="auth-eco" style={{ marginTop: 12 }}>
            <img src="/brand/ionity-mark.png" alt="" /> An Ionity Global ecosystem product · Policy 986 AED
          </div>
        </div>

        <div>
          <div className="hero-eyebrow" style={{ color: "#93c5fd", marginBottom: 12 }}>
            <Sparkles size={13} /> {isOnboard ? "The software of 2027" : "Your workspace remembers"}
          </div>
          {isOnboard ? (
            <>
              <h1 className="auth-headline">Your folders, finally <span>alive with memory.</span></h1>
              <p className="auth-lead">A native-AI workspace that remembers what happened where, retrieves what matters, and keeps every secret encrypted on your PC.</p>
              <div className="auth-features">
                <div className="auth-feature">
                  <div className="af-icon"><IonNote size={16} /></div>
                  <div><b>Append-only .ionity.ai memory</b><span>Every folder logs its own work — timestamped, hash-chained, never reduced.</span></div>
                </div>
                <div className="auth-feature">
                  <div className="af-icon"><IonAedi size={16} /></div>
                  <div><b>Hybrid RAG + OpenCode agent</b><span>Semantic recall and real agentic work over the folders you open.</span></div>
                </div>
                <div className="auth-feature">
                  <div className="af-icon"><IonLock size={16} /></div>
                  <div><b>Encrypted vault, MCP connectors, skills</b><span>AES-256-GCM memory, one-click tools and reusable expertise.</span></div>
                </div>
              </div>
            </>
          ) : (
            <>
              <h1 className="auth-headline">Welcome back to <span>your second brain.</span></h1>
              <p className="auth-lead">
                {workspaceName ? <>Your workspace <b style={{ color: "#e2e8f0" }}>{workspaceName}</b> and its encrypted memory are waiting.</> : "Your memory, index, conversations and connector settings are sealed in an encrypted vault on this PC."}
              </p>
              <div className="auth-features">
                <div className="auth-feature">
                  <div className="af-icon"><IonLock size={16} /></div>
                  <div><b>Encrypted at rest</b><span>AES-256-GCM with an Argon2id-derived key. Nothing leaves this PC unless you send it to a provider you chose.</span></div>
                </div>
                <div className="auth-feature">
                  <div className="af-icon"><IonNote size={16} /></div>
                  <div><b>Plain HTML folder notes</b><span>.ionity.ai logs open in any browser and stay with your folders.</span></div>
                </div>
              </div>
            </>
          )}
        </div>

        <div>
          <div className="auth-relations" aria-label="Official Ionity ecosystem relations">
            {[
              ["ionity.co.za", "https://www.ionity.co.za", <Globe2 key="i" size={12} />],
              ["ai.ionity.co.za", "https://ai.ionity.co.za/neuro-technology", <Sparkles key="i" size={12} />],
              ["index.ionity.co.za", "https://index.ionity.co.za", <BookOpen key="i" size={12} />],
              ["seo.ionity.co.za", "https://seo.ionity.co.za", <Search key="i" size={12} />],
              ["mcp.ionity.co.za", "https://mcp.ionity.co.za/", <Boxes key="i" size={12} />],
              ["scope.ionity.co.za", "https://scope.ionity.co.za", <Crosshair key="i" size={12} />],
            ].map(([label, url, icon]) => (
              <button key={String(url)} type="button" className="auth-relation" onClick={() => api.openExternal(String(url)).catch(() => {})} title={String(url)}>
                {icon} {label}
              </button>
            ))}
          </div>
          <div className="auth-art-foot" style={{ marginTop: 10 }}>
            <span><b>Policy 986 AED</b></span>
            <span><b>Licence AED 900</b></span>
            <span>Ionity Global (Pty) Ltd · Centurion, South Africa</span>
          </div>
        </div>
      </div>
    </div>
  );
}

export function Onboarding({
  bootstrap,
  onDone,
  onOpenLegal,
}: {
  bootstrap: Bootstrap;
  onDone: (next: Bootstrap) => void;
  onOpenLegal: (docId?: string) => void;
}) {
  const [acceptLegal, setAcceptLegal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError("");
    if (!acceptLegal) {
      setError("Please accept the EULA, Policy 986 AED and Licence AED 900 to continue.");
      return;
    }
    setBusy(true);
    try {
      const next = await api.initializeVault("", true, false, false);
      onDone(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth fade-in">
      <AuthArt mode="onboard" />
      <div className="auth-panel">
        <div className="auth-card">
          <div className="eyebrow" style={{ marginBottom: 8 }}><ShieldCheck size={13} /> First run · {bootstrap.legal_version}</div>
          <h1>Create your encrypted vault</h1>
          <p className="auth-sub">Your memory, index, conversations and keys are encrypted on this PC with AES-256-GCM and unlock automatically with your OS device key — no login needed.</p>

          <form className="auth-form" onSubmit={submit} autoComplete="off">
            <div className="check-row">
              <input id="accept-legal" type="checkbox" checked={acceptLegal} onChange={(e) => setAcceptLegal(e.target.checked)} disabled={busy} />
              <label htmlFor="accept-legal" style={{ cursor: "pointer" }}>
                <b>I accept the Ionity Fusion EULA</b>, which incorporates the www.ionity.co.za Terms of Use &amp; Privacy Notice, <b>Policy 986 AED v8.0</b> and <b>Licence AED 900</b>.
                <div className="check-links">
                  <button type="button" onClick={(e) => { e.preventDefault(); e.stopPropagation(); onOpenLegal("eula"); }}>Read EULA</button>
                  <button type="button" onClick={(e) => { e.preventDefault(); e.stopPropagation(); onOpenLegal("policy986"); }}>Policy 986 AED</button>
                  <button type="button" onClick={(e) => { e.preventDefault(); e.stopPropagation(); onOpenLegal("licence900"); }}>Licence AED 900</button>
                  <button type="button" onClick={(e) => { e.preventDefault(); e.stopPropagation(); onOpenLegal("summary"); }}>Legal pack</button>
                </div>
              </label>
            </div>

            {error ? <div className="banner error" role="alert">{error}</div> : null}

            <button type="submit" className="btn btn-primary btn-lg btn-block" disabled={busy}>
              {busy ? <><span className="spinner" /> Creating encrypted vault…</> : <>Create vault &amp; enter Fusion <ArrowRight size={16} /></>}
            </button>
            <div className="field-hint" style={{ textAlign: "center" }}>Passphrase login is off by default. You can enable it anytime in <b>Settings → Vault &amp; privacy</b>.</div>
          </form>

          <div className="auth-foot">
            <ShieldCheck size={14} />
            <span><b style={{ color: "var(--ink-2)" }}>AES-256-GCM</b> · OS device-key auto-unlock · local-only vault</span>
            <span style={{ marginLeft: "auto" }}>v{bootstrap.app_version}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

export function LockScreen({
  bootstrap,
  onUnlocked,
  onOpenLegal,
}: {
  bootstrap: Bootstrap;
  onUnlocked: (next: Bootstrap) => void;
  onOpenLegal: (docId?: string) => void;
}) {
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [usePassphrase, setUsePassphrase] = useState(bootstrap.settings.require_passphrase);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const device = bootstrap.settings.device;
  const requirePassphrase = bootstrap.settings.require_passphrase;
  const workspaceName = bootstrap.settings.active_workspace ? basename(bootstrap.settings.active_workspace) : undefined;

  const unlockDevice = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const next = await api.unlockWithDeviceKey();
      onUnlocked(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!password) {
      setError("Enter your vault passphrase.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const next = await api.unlockVault(password);
      onUnlocked(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setPassword("");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth fade-in">
      <AuthArt mode="lock" workspaceName={workspaceName} />
      <div className="auth-panel">
        <div className="auth-card">
          <div className="eyebrow" style={{ marginBottom: 8 }}><ShieldCheck size={13} /> Vault locked</div>
          <h1>Unlock Ionity Fusion</h1>
          <p className="auth-sub">{requirePassphrase ? "Enter your vault passphrase to decrypt your memory, index, conversations and connector secrets on this PC." : "Passphrase login is off — unlock instantly on this trusted PC with the OS-protected device key (Windows DPAPI). The vault stays AES-256-GCM encrypted."}</p>

          <div className="device-chip">
            <span className="status-dot green" />
            <span className="grow ellipsis">
              <b>{device.hostname || "This PC"}</b> · {device.username} · {device.os}
            </span>
            <span className="mono" title={device.client_id}>client {device.client_id.slice(0, 8)}</span>
          </div>

          {!requirePassphrase ? (
            <div className="auth-form">
              <button type="button" id="unlock-device-btn" className="btn btn-primary btn-lg btn-block" onClick={() => void unlockDevice()} disabled={busy}>
                {busy ? <><span className="spinner" /> Unlocking vault…</> : <><ShieldCheck size={16} /> Unlock with this PC&apos;s device key</>}
              </button>
              {error ? <div className="banner error" role="alert">{error}</div> : null}
              {!usePassphrase ? (
                <button type="button" className="btn btn-ghost btn-sm btn-block" onClick={() => setUsePassphrase(true)}>Use a passphrase instead</button>
              ) : null}
            </div>
          ) : null}

          {requirePassphrase || usePassphrase ? (
          <form className="auth-form" onSubmit={submit}>
            <div className="field">
              <label className="field-label" htmlFor="unlock-password">Vault passphrase</label>
              <div className="input-wrap">
                <KeyRound size={16} />
                <input
                  id="unlock-password"
                  className="input"
                  type={show ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Your passphrase"
                  autoFocus={requirePassphrase || usePassphrase}
                  disabled={busy}
                  style={{ paddingRight: 40 }}
                />
                <button type="button" className="icon-btn input-action" onClick={() => setShow((v) => !v)} aria-label={show ? "Hide passphrase" : "Show passphrase"} tabIndex={-1}>
                  {show ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>
            {error && requirePassphrase ? <div className="banner error" role="alert">{error}</div> : null}
            <button type="submit" className="btn btn-primary btn-lg btn-block" disabled={busy}>
              {busy ? <><span className="spinner" /> Unlocking vault…</> : <>Unlock vault <ArrowRight size={16} /></>}
            </button>
          </form>
          ) : null}

          <div className="row-between mt-16" style={{ fontSize: 12, color: "var(--muted)" }}>
            <span className="row gap-6"><MapPin size={13} /> {device.geo && bootstrap.settings.geo_consent && device.geo.status === "ok" ? `${device.geo.city}, ${device.geo.country}` : device.timezone}</span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => onOpenLegal("summary")}>Legal pack</button>
          </div>

          <div className="auth-foot">
            <ShieldCheck size={14} />
            <span>{requirePassphrase ? "Forgot your passphrase? For your privacy, Ionity cannot reset it — the vault is encrypted with your key alone." : "Device key unavailable (moved PC or vault)? Use a passphrase if you set one, or import an encrypted backup. Manual Lock always requires an unlock."}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
