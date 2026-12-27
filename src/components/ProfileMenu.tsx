import { useEffect, useRef, useState } from "react";
import { Shuffle, Sparkles, Upload } from "lucide-react";
import { Modal, useToast } from "./ui";
import {
  avatarSrcForValue,
  defaultAetherValue,
  fileToAvatarDataUrl,
  isCustomAvatar,
  newAetherValue,
  readProfileAvatarValue,
  saveProfileAvatarValue,
} from "../lib/aether";

/** Title-bar profile picture button + editor (Ionity AETHER generator or a local custom photo). */
export function ProfileMenu() {
  const toast = useToast();
  const [name, setName] = useState(() => {
    try { return localStorage.getItem("fusion.profile") || "Guest"; } catch { return "Guest"; }
  });
  const [value, setValue] = useState(() => readProfileAvatarValue(name));
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const sync = () => {
      const nextName = (() => { try { return localStorage.getItem("fusion.profile") || "Guest"; } catch { return "Guest"; } })();
      setName(nextName);
      setValue(readProfileAvatarValue(nextName));
    };
    window.addEventListener("fusion:avatar-changed", sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("fusion:avatar-changed", sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const apply = (next: string, message?: string) => {
    saveProfileAvatarValue(name, next);
    setValue(next);
    if (message) toast("success", message);
  };

  const shuffle = () => apply(newAetherValue(name), "AETHER generated a fresh profile picture for you.");

  const upload = async (file?: File) => {
    if (!file) return;
    setBusy(true);
    try {
      const dataUrl = await fileToAvatarDataUrl(file);
      apply(dataUrl, "Custom profile picture saved on this PC.");
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  const reset = () => apply(defaultAetherValue(name), "Back to your Ionity AETHER picture.");

  const src = avatarSrcForValue(value, name);

  return (
    <>
      <button type="button" className="win-btn profile-btn" onClick={() => setOpen(true)} title={`Profile picture — ${name} (AETHER by Ionity)`} aria-label="Open profile picture editor">
        <img className="profile-btn-img" src={src} alt="" draggable={false} />
      </button>
      {open ? (
        <Modal
          title="Profile picture"
          subtitle={`${name} · AETHER by Ionity · stored only on this PC`}
          icon={<Sparkles size={18} />}
          size="sm"
          onClose={() => setOpen(false)}
          footer={
            <>
              <span className="small muted grow" style={{ textAlign: "left" }}>Generated and custom pictures stay on this PC. Nothing is uploaded.</span>
              <button type="button" className="btn btn-primary" onClick={() => setOpen(false)}>Done</button>
            </>
          }
        >
          <div className="profile-avatar-editor">
            <div className="profile-avatar-preview-wrap">
              <img src={src} alt="Profile preview" className="profile-avatar-preview" draggable={false} />
              <span className={isCustomAvatar(value) ? "badge badge-green" : "badge badge-violet"}>{isCustomAvatar(value) ? "Custom photo" : "AETHER generated"}</span>
            </div>
            <div className="profile-avatar-actions">
              <button type="button" className="btn btn-primary" onClick={shuffle}><Shuffle size={14} /> Shuffle AETHER</button>
              <button type="button" className="btn btn-secondary" onClick={() => inputRef.current?.click()} disabled={busy}>
                {busy ? <span className="spinner" /> : <Upload size={14} />} Upload photo
              </button>
              <button type="button" className="btn btn-ghost" onClick={reset}><Sparkles size={14} /> AETHER default</button>
              <input ref={inputRef} type="file" accept="image/*" hidden onChange={(e) => void upload(e.target.files?.[0])} />
            </div>
            <p className="small muted" style={{ margin: 0, lineHeight: 1.55 }}>
              <b>AETHER</b> builds a unique gradient, orbit and particle picture from a local seed — shuffle for a new one. Or upload your own photo (PNG, JPG, WEBP or GIF, up to 20 MB): it is cropped square and resized to 256 px in your browser, then saved locally for this profile.
            </p>
          </div>
        </Modal>
      ) : null}
    </>
  );
}
