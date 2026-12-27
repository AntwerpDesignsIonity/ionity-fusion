import type { PointerEvent as ReactPointerEvent } from "react";

/** Mouse-follow glare + subtle 3D tilt for tabs/cards. Sets CSS vars on the element. */
export function trackPointerGlare(event: ReactPointerEvent<HTMLElement>) {
  if (event.pointerType === "touch") return;
  if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const el = event.currentTarget;
  const r = el.getBoundingClientRect();
  if (!r.width || !r.height) return;
  const px = Math.min(1, Math.max(0, (event.clientX - r.left) / r.width));
  const py = Math.min(1, Math.max(0, (event.clientY - r.top) / r.height));
  el.style.setProperty("--mx", `${(px * 100).toFixed(1)}%`);
  el.style.setProperty("--my", `${(py * 100).toFixed(1)}%`);
  el.style.setProperty("--ry", `${((px - 0.5) * 8).toFixed(2)}deg`);
  el.style.setProperty("--rx", `${((0.5 - py) * 5).toFixed(2)}deg`);
  el.style.setProperty("--glare", "1");
}

export function clearPointerGlare(event: ReactPointerEvent<HTMLElement>) {
  const el = event.currentTarget;
  el.style.removeProperty("--mx");
  el.style.removeProperty("--my");
  el.style.removeProperty("--ry");
  el.style.removeProperty("--rx");
  el.style.removeProperty("--glare");
}
