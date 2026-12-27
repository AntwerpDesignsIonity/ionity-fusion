// Ionity AETHER — deterministic / random local profile avatar generator.
// No network, no uploads: every picture is either generated locally as an SVG
// data URL from a seed, or a resized local photo stored on this PC.

export const AETHER_VERSION = "1.0.0";
const AVATAR_PREFIX = "fusion.avatar.";
const AETHER_PREFIX = "aether:";

function hashString(value: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < value.length; i += 1) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function seededRandom(seed: string): () => number {
  let t = hashString(seed) || 1;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

const PALETTES: string[][] = [
  ["#312e81", "#2563eb", "#06b6d4", "#a5f3fc", "#c4b5fd"],
  ["#4c1d95", "#7c3aed", "#db2777", "#fbcfe8", "#fde68a"],
  ["#052e16", "#059669", "#0d9488", "#99f6e4", "#bbf7d0"],
  ["#0b1b33", "#1d4ed8", "#4f46e5", "#38bdf8", "#e0e7ff"],
  ["#3b0764", "#9333ea", "#2563eb", "#22d3ee", "#f0abfc"],
  ["#7c2d12", "#ea580c", "#e11d48", "#fde68a", "#fecdd3"],
  ["#0f172a", "#0f766e", "#0284c7", "#67e8f9", "#d9f99d"],
];

export function initialsFor(name: string): string {
  return name.trim().split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase() || "").join("") || "?";
}

function randomSeed(): string {
  try {
    const bytes = new Uint8Array(8);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  } catch {
    return `${Date.now().toString(36)}${Math.floor(Math.random() * 1e9).toString(36)}`;
  }
}

export function defaultAetherSeed(name: string): string {
  return `aether-${hashString(name.trim().toLowerCase() || "ionity").toString(16)}`;
}

export function defaultAetherValue(name: string): string {
  return `${AETHER_PREFIX}${defaultAetherSeed(name)}`;
}

export function newAetherValue(name?: string): string {
  const base = name ? defaultAetherSeed(name).split("-")[0] : "aether";
  return `${AETHER_PREFIX}${base}-${randomSeed()}`;
}

export function isCustomAvatar(value: string): boolean {
  return /^data:image\//i.test(value) || /^blob:/i.test(value);
}

export function aetherAvatarDataUrl(seed: string, name?: string): string {
  const rand = seededRandom(seed || "ionity");
  const palette = PALETTES[Math.floor(rand() * PALETTES.length) % PALETTES.length];
  const [c0, c1, c2, c3, c4] = palette;
  const angle = Math.round(20 + rand() * 140);
  const orbCount = 5 + Math.floor(rand() * 4);
  const orbs: string[] = [];
  for (let i = 0; i < orbCount; i += 1) {
    const cx = Math.round(rand() * 256);
    const cy = Math.round(rand() * 256);
    const r = Math.round(26 + rand() * 84);
    const fill = [c1, c2, c3, c4, "#ffffff"][Math.floor(rand() * 5)];
    const op = (0.2 + rand() * 0.42).toFixed(2);
    orbs.push(`<circle cx="${cx}" cy="${cy}" r="${r}" fill="${fill}" opacity="${op}"/>`);
  }
  const rings: string[] = [];
  const ringCount = 2 + Math.floor(rand() * 2);
  for (let i = 0; i < ringCount; i += 1) {
    const cx = Math.round(40 + rand() * 176);
    const cy = Math.round(40 + rand() * 176);
    const r = Math.round(34 + rand() * 72);
    const stroke = i % 2 === 0 ? "#ffffff" : c3;
    rings.push(`<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${stroke}" stroke-opacity="${(0.18 + rand() * 0.28).toFixed(2)}" stroke-width="${(1.2 + rand() * 2.2).toFixed(1)}"/>`);
  }
  const dots: string[] = [];
  for (let i = 0; i < 16; i += 1) {
    dots.push(`<circle cx="${Math.round(rand() * 256)}" cy="${Math.round(rand() * 256)}" r="${(0.8 + rand() * 2.1).toFixed(1)}" fill="#ffffff" opacity="${(0.25 + rand() * 0.5).toFixed(2)}"/>`);
  }
  const waveY = Math.round(110 + rand() * 60);
  const waveY2 = Math.round(40 + rand() * 90);
  const initials = name ? initialsFor(name) : "";
  const fontSize = initials.length > 1 ? 70 : 86;
  const monogram = initials
    ? `<text x="128" y="150" text-anchor="middle" font-family="Inter, Segoe UI, Arial, sans-serif" font-size="${fontSize}" font-weight="800" letter-spacing="-3" fill="#ffffff" fill-opacity="0.9" style="paint-order:stroke" stroke="rgba(8,15,35,.22)" stroke-width="2">${initials.replace(/[<>&]/g, "")}</text>`
    : "";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="256" height="256">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="256" y2="256" gradientTransform="rotate(${angle} 128 128)" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="${c0}"/>
      <stop offset="48%" stop-color="${c1}"/>
      <stop offset="100%" stop-color="${c2}"/>
    </linearGradient>
    <radialGradient id="glow" cx="30%" cy="20%" r="85%">
      <stop offset="0%" stop-color="${c4}" stop-opacity="0.55"/>
      <stop offset="55%" stop-color="${c3}" stop-opacity="0.14"/>
      <stop offset="100%" stop-color="#000000" stop-opacity="0.25"/>
    </radialGradient>
    <filter id="soft"><feGaussianBlur stdDeviation="7"/></filter>
    <clipPath id="clip"><rect width="256" height="256" rx="128"/></clipPath>
  </defs>
  <g clip-path="url(#clip)">
    <rect width="256" height="256" fill="url(#bg)"/>
    <g filter="url(#soft)">${orbs.join("")}</g>
    <rect width="256" height="256" fill="url(#glow)"/>
    <path d="M-10 ${waveY} C 46 ${waveY - 42}, 94 ${waveY + 42}, 144 ${waveY - 8} S 224 ${waveY + 34}, 270 ${waveY - 18}" fill="none" stroke="#ffffff" stroke-opacity="0.28" stroke-width="2"/>
    <path d="M-10 ${waveY2} C 54 ${waveY2 + 36}, 114 ${waveY2 - 36}, 174 ${waveY2 + 10} S 238 ${waveY2 - 28}, 270 ${waveY2 + 12}" fill="none" stroke="${c4}" stroke-opacity="0.34" stroke-width="1.6"/>
    ${rings.join("")}
    ${dots.join("")}
    <rect x="0" y="0" width="256" height="256" fill="none" stroke="rgba(255,255,255,.34)" stroke-width="2"/>
    ${monogram}
    <text x="128" y="240" text-anchor="middle" font-family="Inter, Segoe UI, Arial, sans-serif" font-size="7.5" font-weight="700" letter-spacing="1.6" fill="#ffffff" fill-opacity="0.52">IONITY · AETHER</text>
  </g>
</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function avatarStorageKey(name: string): string {
  return `${AVATAR_PREFIX}${name.trim().toLowerCase()}`;
}

export function readProfileAvatarValue(name: string): string {
  const clean = (name || "Guest").trim() || "Guest";
  try {
    const saved = localStorage.getItem(avatarStorageKey(clean));
    if (saved && (saved.startsWith("aether:") || isCustomAvatar(saved))) return saved;
  } catch { /* storage unavailable */ }
  return defaultAetherValue(clean);
}

export function saveProfileAvatarValue(name: string, value: string): void {
  const clean = (name || "Guest").trim() || "Guest";
  try {
    localStorage.setItem(avatarStorageKey(clean), value);
  } catch { /* storage unavailable */ }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("fusion:avatar-changed", { detail: { name: clean, value } }));
  }
}

export function ensureProfileAvatar(name: string): string {
  const clean = (name || "Guest").trim() || "Guest";
  try {
    const saved = localStorage.getItem(avatarStorageKey(clean));
    if (saved) return saved;
  } catch { /* ignore */ }
  const value = defaultAetherValue(clean);
  try { localStorage.setItem(avatarStorageKey(clean), value); } catch { /* ignore */ }
  return value;
}

export function avatarSrcForValue(value: string, name?: string): string {
  if (isCustomAvatar(value)) return value;
  const seed = value.startsWith(AETHER_PREFIX) ? value.slice(AETHER_PREFIX.length) : value || defaultAetherSeed(name || "Guest");
  return aetherAvatarDataUrl(seed, name);
}

export function profileAvatarSrc(name: string): string {
  return avatarSrcForValue(readProfileAvatarValue(name), name);
}

/** Convert a selected local image file into a 256px square JPEG data URL stored on this PC only. */
export function fileToAvatarDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!file || !file.type.startsWith("image/")) {
      reject(new Error("Choose an image file (PNG, JPG, WEBP or GIF)."));
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      reject(new Error("That image is larger than 20 MB. Pick a smaller photo."));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read that image."));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("That image could not be opened."));
      img.onload = () => {
        try {
          const size = 256;
          const canvas = document.createElement("canvas");
          canvas.width = size;
          canvas.height = size;
          const ctx = canvas.getContext("2d");
          if (!ctx) { reject(new Error("Canvas is not available.")); return; }
          ctx.fillStyle = "#0b1b33";
          ctx.fillRect(0, 0, size, size);
          const scale = Math.max(size / img.width, size / img.height);
          const w = img.width * scale;
          const h = img.height * scale;
          ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
          resolve(canvas.toDataURL("image/jpeg", 0.86));
        } catch (err) {
          reject(err instanceof Error ? err : new Error(String(err)));
        }
      };
      img.src = String(reader.result || "");
    };
    reader.readAsDataURL(file);
  });
}
