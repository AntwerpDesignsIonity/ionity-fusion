import { useEffect, useRef, useState } from "react";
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

/** Minimal first landing screen: just a lock and the Google button. On successful Firebase/Google
 *  sign-in the lock opens with a short animation and chime, then the app appears. */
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
  const audioRef = useRef<AudioContext | null>(null);
  const openTimer = useRef<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    api.getCloudStatus().then((s) => { if (!cancelled) setStatus(s); }).catch(() => {});
    return () => {
      cancelled = true;
      if (openTimer.current) window.clearTimeout(openTimer.current);
    };
  }, []);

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
      setError("Google / Firebase sign-in is not configured yet. Add your OAuth client + Firebase details in Settings → Google & cloud backup, or continue offline.");
      return;
    }
    setBusy(true);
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
      setError(message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={cls("start-gate", opening && "open", error && "has-error")}>
      <div className="start-gate-glow" aria-hidden="true" />
      <div className="start-gate-card">
        <div className="start-gate-lock" aria-hidden="true">
          <span className="start-gate-ring" />
          <svg viewBox="0 0 120 136" width="112" height="126">
            <path className="gate-shackle" d="M34 58V42a26 26 0 0 1 52 0v16" fill="none" stroke="currentColor" strokeWidth="10" strokeLinecap="round" />
            <rect className="gate-body" x="20" y="56" width="80" height="66" rx="16" fill="currentColor" />
            <circle cx="60" cy="84" r="7" className="gate-keyhole" />
            <rect x="57" y="88" width="6" height="17" rx="3" className="gate-keyhole" />
          </svg>
        </div>

        <div className="start-gate-brand">
          <span className="start-gate-mark">IONITY</span>
          <span className="start-gate-fusion">FUSION</span>
        </div>

        {opening ? (
          <div className="start-gate-welcome">
            <div className="start-gate-title">Welcome{userName ? `, ${userName}` : ""}</div>
            <div className="start-gate-sub">Signed in with Google — opening Ionity Fusion…</div>
          </div>
        ) : (
          <>
            <button type="button" className="start-gate-google" onClick={() => void begin()} disabled={busy}>
              {busy ? <span className="spinner dark" /> : <GoogleMark />}
              <span>{busy ? "Waiting for Google sign-in…" : "Continue with Google"}</span>
            </button>
            {busy ? <div className="start-gate-hint">Complete the Google consent page in your browser. This screen opens automatically once you are signed in.</div> : null}
            {error ? (
              <div className="start-gate-error" role="alert">
                <div>{error}</div>
                <div className="start-gate-error-actions">
                  <button type="button" className="btn btn-secondary btn-sm" onClick={onConfigure}>Open Google &amp; cloud setup</button>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={onSkip}>Continue without Google</button>
                </div>
              </div>
            ) : null}
          </>
        )}
      </div>
      <div className="start-gate-foot">Policy 986 AED · Licence AED 900 · Local vault encrypted on this PC</div>
    </div>
  );
}
