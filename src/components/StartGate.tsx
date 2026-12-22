import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { api } from "../lib/api";
import type { CloudStatus } from "../lib/types";
import { cls } from "../lib/format";

function GoogleMark() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
      <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.76h3.56c2.08-1.92 3.28-4.74 3.28-8.09z" />
      <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.56-2.76c-.98.66-2.24 1.06-3.72 1.06-2.86 0-5.29-1.93-6.15-4.53H2.18v2.84A11 11 0 0 0 12 23z" />
      <path fill="#FBBC05" d="M5.85 14.11a6.6 6.6 0 0 1 0-4.22V7.05H2.18a11 11 0 0 0 0 9.9l3.67-2.84z" />
      <path fill="#EA4335" d="M12 5.36c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1A11 11 0 0 0 2.18 7.05l3.67 2.84C6.71 7.29 9.14 5.36 12 5.36z" />
    </svg>
  );
}

function playUnlockChime(audio: AudioContext | null) {
  try {
    const ctx = audio ?? new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
    if (ctx.state === "suspended") void ctx.resume();
    const now = ctx.currentTime + 0.02;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      const t = now + idx * 0.09;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.17, t + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.48);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.5);
    });
    window.setTimeout(() => { if (!audio) void ctx.close().catch(() => {}); }, 1800);
  } catch {
    /* sound is a nice-to-have; never block sign-in */
  }
}

const CONFETTI = [
  { left: "6%", top: "18%", rotate: 28, delay: 0, color: "#5746e3" },
  { left: "14%", top: "64%", rotate: -32, delay: 1.6, color: "#00b39c" },
  { left: "22%", top: "34%", rotate: 18, delay: 0.8, color: "#4285f4" },
  { left: "11%", top: "84%", rotate: 55, delay: 2.3, color: "#8b7cf6" },
  { left: "29%", top: "12%", rotate: -14, delay: 1.2, color: "#21b8a6" },
  { left: "36%", top: "76%", rotate: 36, delay: 0.4, color: "#6d5ce8" },
  { left: "64%", top: "16%", rotate: -40, delay: 1.9, color: "#27a7e7" },
  { left: "71%", top: "62%", rotate: 22, delay: 0.6, color: "#5746e3" },
  { left: "78%", top: "30%", rotate: 60, delay: 2.6, color: "#00b39c" },
  { left: "86%", top: "72%", rotate: -20, delay: 1.1, color: "#4285f4" },
  { left: "92%", top: "22%", rotate: 42, delay: 0.2, color: "#8b7cf6" },
  { left: "83%", top: "88%", rotate: 12, delay: 1.7, color: "#21b8a6" },
  { left: "44%", top: "90%", rotate: -55, delay: 2.0, color: "#a78bfa" },
  { left: "57%", top: "8%", rotate: 32, delay: 0.9, color: "#7dd3fc" },
];

/** First landing screen: official Ionity branding, clean TaxPilot-style light backdrop, one lock,
 *  one Google button and compact in-place Google/Firebase configuration when needed. */
export function StartGate({
  onDone,
  onSkip,
  onConfigure,
}: {
  onDone: () => void;
  onSkip: () => void;
  onConfigure: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState<CloudStatus | null>(null);
  const [userName, setUserName] = useState("");
  const [configOpen, setConfigOpen] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [projectId, setProjectId] = useState("");
  const [firebaseKey, setFirebaseKey] = useState("");
  const audioRef = useRef<AudioContext | null>(null);
  const openTimer = useRef<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    api.getCloudStatus().then((s) => {
      if (cancelled) return;
      setStatus(s);
      setClientId(s.client_id || "");
      setProjectId(s.project_id || "");
    }).catch(() => {});
    return () => {
      cancelled = true;
      if (openTimer.current) window.clearTimeout(openTimer.current);
    };
  }, []);

  const runGoogleSignIn = async () => {
    setBusy(true);
    setError("");
    try {
      const s = await api.googleSignIn();
      const label = (s.name || s.email || "there").split(/[ @]/)[0];
      setUserName(label);
      setStatus(s);
      setOpening(true);
      playUnlockChime(audioRef.current);
      openTimer.current = window.setTimeout(() => onDone(), 1650);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setError(message.toLowerCase().includes("configure") ? "Google sign-in is not configured yet." : message);
      setConfigOpen(true);
    } finally {
      setBusy(false);
    }
  };

  const begin = async () => {
    if (busy || opening) return;
    setError("");
    // Create/resume the audio context synchronously inside the click so the chime is allowed.
    try {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!audioRef.current) audioRef.current = new Ctx();
      if (audioRef.current.state === "suspended") void audioRef.current.resume();
    } catch { /* ignore */ }
    if (status && !status.configured) {
      setError("Google sign-in is not configured yet.");
      setConfigOpen(true);
      return;
    }
    await runGoogleSignIn();
  };

  const saveConfigAndSignIn = async (event: FormEvent) => {
    event.preventDefault();
    if (savingConfig || busy) return;
    setError("");
    if (!clientId.trim() || !projectId.trim()) {
      setError("OAuth Client ID and Firebase Project ID are required.");
      return;
    }
    if ((!status?.has_client_secret && !clientSecret.trim()) || (!status?.has_firebase_api_key && !firebaseKey.trim())) {
      setError("Client secret and Firebase Web API key are required the first time.");
      return;
    }
    setSavingConfig(true);
    try {
      const saved = await api.saveCloudConfig({
        client_id: clientId.trim(),
        client_secret: clientSecret.trim() || null,
        firebase_api_key: firebaseKey.trim() || null,
        project_id: projectId.trim(),
      });
      setStatus(saved);
      setClientSecret("");
      setFirebaseKey("");
      setConfigOpen(false);
      try {
        const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!audioRef.current) audioRef.current = new Ctx();
        if (audioRef.current.state === "suspended") void audioRef.current.resume();
      } catch { /* ignore */ }
      await runGoogleSignIn();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingConfig(false);
    }
  };

  return (
    <div className={cls("start-gate", opening && "open", (error || configOpen) && "has-panel")}>
      <div className="start-gate-confetti" aria-hidden="true">
        {CONFETTI.map((c, i) => (
          <i
            key={i}
            style={{
              left: c.left,
              top: c.top,
              backgroundColor: c.color,
              animationDelay: `${c.delay}s`,
              ["--r" as string]: `${c.rotate}deg`,
            } as CSSProperties}
          />
        ))}
      </div>
      <div className="start-gate-bg" aria-hidden="true" />

      <header className="start-gate-top">
        <div className="start-gate-lockup">
          <img className="start-gate-wordmark" src="/brand/ionity-wordmark.png" alt="Ionity" />
          <div className="start-gate-lockup-sub">
            <img src="/brand/ionity-fusion-word.png" alt="Fusion" />
            <span>WITH AEDi</span>
          </div>
        </div>
      </header>

      <main className="start-gate-main">
        <div className="start-gate-lock" aria-hidden="true">
          <span className="start-gate-halo" />
          <span className="start-gate-ring" />
          <svg viewBox="0 0 120 136" width="92" height="104">
            <path className="gate-shackle" d="M34 58V42a26 26 0 0 1 52 0v16" fill="none" stroke="currentColor" strokeWidth="10" strokeLinecap="round" />
            <rect className="gate-body" x="20" y="56" width="80" height="66" rx="16" fill="currentColor" />
            <circle cx="60" cy="84" r="7" className="gate-keyhole" />
            <rect x="57" y="88" width="6" height="17" rx="3" className="gate-keyhole" />
          </svg>
        </div>

        {opening ? (
          <div className="start-gate-welcome">
            <h1>Welcome{userName ? `, ${userName}` : ""}.</h1>
            <p>Signed in with Google — opening Ionity Fusion.</p>
          </div>
        ) : (
          <>
            <h1 className="start-gate-headline">Your workspace, <span>unlocked.</span></h1>
            <p className="start-gate-subline">Sign in with Google to open Ionity Fusion.</p>

            <div className="start-gate-chips" aria-hidden="true">
              <span>Local encrypted vault</span>
              <span>Policy 986 AED</span>
              <span>Licence AED 900</span>
            </div>

            <button type="button" className="start-gate-google" onClick={() => void begin()} disabled={busy}>
              {busy && !savingConfig ? <span className="spinner dark" /> : <GoogleMark />}
              <span>{busy && !savingConfig ? "Waiting for Google sign-in…" : "Continue with Google"}</span>
            </button>

            {busy && !savingConfig ? <div className="start-gate-hint">Complete the Google consent page in your browser — this screen opens automatically when you return.</div> : null}

            {error ? (
              <div className="start-gate-error" role="alert">
                <span>{error}</span>
                <button type="button" className="start-gate-linkbtn" onClick={() => setConfigOpen((v) => !v)}>{configOpen ? "Hide setup" : "Configure here"}</button>
                <button type="button" className="start-gate-linkbtn muted" onClick={onSkip}>Continue offline</button>
              </div>
            ) : null}

            {!error && !configOpen ? (
              <button type="button" className="start-gate-config-toggle" onClick={() => setConfigOpen(true)}>
                {status?.configured ? "Google sign-in settings" : "Configure Google sign-in"}
              </button>
            ) : null}
          </>
        )}

        {configOpen && !opening ? (
          <form className="start-gate-config" onSubmit={(e) => void saveConfigAndSignIn(e)} autoComplete="off">
            <div className="start-gate-config-head">
              <b>Configure Google / Firebase sign-in</b>
              <button type="button" className="start-gate-linkbtn muted" onClick={() => { setConfigOpen(false); setError(""); }}>Close</button>
            </div>
            <div className="start-gate-config-grid">
              <label>
                <span>Google OAuth Client ID</span>
                <input value={clientId} onChange={(e) => setClientId(e.target.value)} placeholder="1234567890-abc.apps.googleusercontent.com" disabled={savingConfig} />
              </label>
              <label>
                <span>Firebase Project ID</span>
                <input value={projectId} onChange={(e) => setProjectId(e.target.value)} placeholder="my-ionity-fusion" disabled={savingConfig} />
              </label>
              <label>
                <span>OAuth Client Secret{status?.has_client_secret ? " (saved)" : ""}</span>
                <input type="password" value={clientSecret} onChange={(e) => setClientSecret(e.target.value)} placeholder={status?.has_client_secret ? "Saved in encrypted vault — leave blank to keep" : "GOCSPX-…"} disabled={savingConfig} />
              </label>
              <label>
                <span>Firebase Web API Key{status?.has_firebase_api_key ? " (saved)" : ""}</span>
                <input type="password" value={firebaseKey} onChange={(e) => setFirebaseKey(e.target.value)} placeholder={status?.has_firebase_api_key ? "Saved in encrypted vault — leave blank to keep" : "AIza…"} disabled={savingConfig} />
              </label>
            </div>
            <div className="start-gate-config-foot">
              <span className="start-gate-config-note">Encrypted in your local vault. Google Cloud → OAuth desktop client; Firebase → Authentication → Google + Web API key.</span>
              <div className="row gap-6">
                <button type="button" className="start-gate-offline" onClick={onConfigure}>Full guide</button>
                <button type="submit" className="start-gate-save" disabled={savingConfig || busy}>{savingConfig ? <span className="spinner dark" /> : null} Save &amp; sign in</button>
              </div>
            </div>
          </form>
        ) : null}
      </main>

      <footer className="start-gate-foot">
        <span className="start-gate-foot-pill">Local vault encrypted on this PC · Ionity Global (Pty) Ltd</span>
      </footer>
    </div>
  );
}
