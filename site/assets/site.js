// Ionity Fusion site interactions: pointer-reactive backdrop + magnetic headings.
// Lightweight, no dependencies, respects prefers-reduced-motion.
(() => {
  const root = document.documentElement;
  const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const finePointer = window.matchMedia && window.matchMedia("(pointer: fine)").matches;
  const hero = document.querySelector(".hero");
  const headings = () => document.querySelectorAll("h1, h2");

  // Split heading text into letter spans once so letters can move subtly with the pointer.
  const splitHeading = (el) => {
    if (el.dataset.split === "1") return;
    const text = el.textContent || "";
    el.textContent = "";
    const words = text.split(/\s+/).filter(Boolean);
    const total = Math.max(1, text.replace(/\s+/g, "").length);
    let index = 0;
    words.forEach((word, wIdx) => {
      const wordEl = document.createElement("span");
      wordEl.className = "mag-word";
      [...word].forEach((ch) => {
        const span = document.createElement("span");
        span.className = "mag-char";
        span.textContent = ch;
        const center = (total - 1) / 2;
        span.style.setProperty("--d", ((index - center) / Math.max(1, center)).toFixed(3));
        index += 1;
        wordEl.appendChild(span);
      });
      el.appendChild(wordEl);
      if (wIdx < words.length - 1) el.appendChild(document.createTextNode(" "));
    });
    el.dataset.split = "1";
  };

  if (!reduce) headings().forEach(splitHeading);

  let targetX = 0, targetY = 0, curX = 0, curY = 0, raf = null, needsSplit = false;
  const tick = () => {
    curX += (targetX - curX) * 0.09;
    curY += (targetY - curY) * 0.09;
    root.style.setProperty("--mx", curX.toFixed(4));
    root.style.setProperty("--my", curY.toFixed(4));
    if (Math.abs(targetX - curX) > 0.0008 || Math.abs(targetY - curY) > 0.0008) {
      raf = requestAnimationFrame(tick);
    } else {
      raf = null;
    }
  };
  const kick = () => { if (!raf && !reduce) raf = requestAnimationFrame(tick); };

  if (!reduce) {
    window.addEventListener("pointermove", (e) => {
      const w = window.innerWidth || 1;
      const h = window.innerHeight || 1;
      targetX = (e.clientX / w - 0.5) * 2;
      targetY = (e.clientY / h - 0.5) * 2;
      root.style.setProperty("--px", e.clientX.toFixed(1) + "px");
      root.style.setProperty("--py", e.clientY.toFixed(1) + "px");
      if (hero) {
        const rect = hero.getBoundingClientRect();
        const localX = ((e.clientX - rect.left) / Math.max(1, rect.width) - 0.5) * 2;
        const localY = ((e.clientY - rect.top) / Math.max(1, rect.height) - 0.5) * 2;
        hero.style.setProperty("--hx", Math.max(-1, Math.min(1, localX)).toFixed(3));
        hero.style.setProperty("--hy", Math.max(-1, Math.min(1, localY)).toFixed(3));
      }
      kick();
    }, { passive: true });

    window.addEventListener("pointerdown", (e) => {
      const dot = document.createElement("span");
      dot.className = "cursor-ripple";
      dot.style.left = e.clientX + "px";
      dot.style.top = e.clientY + "px";
      document.body.appendChild(dot);
      setTimeout(() => dot.remove(), 650);
    }, { passive: true });
  }

  // Reveal sections/cards as they scroll into view.
  if ("IntersectionObserver" in window && !reduce) {
    const io = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add("revealed");
          io.unobserve(entry.target);
        }
      });
    }, { threshold: 0.12, rootMargin: "0px 0px -40px 0px" });
    document.querySelectorAll(".feature, .sec-card, .dl-card, .qa-feature, .persona, .agent-card").forEach((el) => {
      el.classList.add("reveal");
      io.observe(el);
    });
  }

  // Glare tracking + gentle 3D tilt on cards (mirrors the ionity.co.za gloss blocks).
  if (!reduce) {
    const tiltCards = document.querySelectorAll(".feature, .agent-card, .sec-card, .dl-card, .qa-feature, .ref-band, .stat");
    const glareOnly = document.querySelectorAll(".mock, .hero-lockup");
    tiltCards.forEach((el, i) => {
      el.style.setProperty("--sheen-delay", `${((i % 7) * 0.85).toFixed(2)}s`);
      if (finePointer) {
        el.addEventListener("pointermove", (e) => {
          const r = el.getBoundingClientRect();
          const px = (e.clientX - r.left) / Math.max(1, r.width);
          const py = (e.clientY - r.top) / Math.max(1, r.height);
          el.style.setProperty("--gx", `${(px * 100).toFixed(1)}%`);
          el.style.setProperty("--gy", `${(py * 100).toFixed(1)}%`);
          el.style.setProperty("--rx", `${((0.5 - py) * 3.4).toFixed(2)}deg`);
          el.style.setProperty("--ry", `${((px - 0.5) * 3.4).toFixed(2)}deg`);
        }, { passive: true });
        el.addEventListener("pointerleave", () => {
          el.style.setProperty("--rx", "0deg");
          el.style.setProperty("--ry", "0deg");
          el.style.setProperty("--gx", "50%");
          el.style.setProperty("--gy", "12%");
        });
      }
    });
    glareOnly.forEach((el, i) => {
      el.style.setProperty("--sheen-delay", `${((i + 2) * 1.1).toFixed(2)}s`);
      if (finePointer) {
        el.addEventListener("pointermove", (e) => {
          const r = el.getBoundingClientRect();
          const px = (e.clientX - r.left) / Math.max(1, r.width);
          const py = (e.clientY - r.top) / Math.max(1, r.height);
          el.style.setProperty("--gx", `${(px * 100).toFixed(1)}%`);
          el.style.setProperty("--gy", `${(py * 100).toFixed(1)}%`);
        }, { passive: true });
      }
    });
  }

  // Hero particle constellation (lightweight canvas, no dependencies).
  const fxCanvas = document.getElementById("fxCanvas");
  if (fxCanvas && !reduce) {
    const ctx = fxCanvas.getContext("2d");
    let cw = 0, ch = 0, dpr = 1, particles = [], raf = null, visible = true;
    const pointer = { x: -9999, y: -9999 };
    const palette = ["25,166,238", "21,101,192", "99,102,241", "0,190,220"];
    const initParticles = () => {
      const count = Math.max(30, Math.min(68, Math.round((cw * ch) / 18000)));
      particles = Array.from({ length: count }, (_, i) => ({
        x: Math.random() * cw, y: Math.random() * ch,
        vx: (Math.random() - 0.5) * 0.28, vy: (Math.random() - 0.5) * 0.28,
        r: 1 + Math.random() * 1.8, a: 0.18 + Math.random() * 0.38,
        c: palette[i % palette.length],
      }));
    };
    const resizeFx = () => {
      const parent = fxCanvas.parentElement;
      const rect = parent ? parent.getBoundingClientRect() : { width: window.innerWidth, height: 640 };
      cw = Math.max(320, rect.width); ch = Math.max(300, rect.height);
      dpr = Math.min(2, window.devicePixelRatio || 1);
      fxCanvas.width = Math.floor(cw * dpr); fxCanvas.height = Math.floor(ch * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      initParticles();
    };
    const drawFx = () => {
      raf = null;
      if (!visible || document.hidden) return;
      ctx.clearRect(0, 0, cw, ch);
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        p.x += p.vx; p.y += p.vy;
        if (p.x < -10) p.x = cw + 10; if (p.x > cw + 10) p.x = -10;
        if (p.y < -10) p.y = ch + 10; if (p.y > ch + 10) p.y = -10;
        const dxm = p.x - pointer.x, dym = p.y - pointer.y;
        const dm = Math.hypot(dxm, dym);
        if (dm < 150 && dm > 0.5) { p.x += (dxm / dm) * 0.22; p.y += (dym / dm) * 0.22; }
        for (let j = i + 1; j < particles.length; j++) {
          const q = particles[j];
          const dx = p.x - q.x, dy = p.y - q.y;
          const d2 = dx * dx + dy * dy;
          if (d2 < 12500) {
            const alpha = (1 - d2 / 12500) * 0.16;
            ctx.strokeStyle = `rgba(21,101,192,${alpha.toFixed(3)})`;
            ctx.lineWidth = 1;
            ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke();
          }
        }
        ctx.beginPath();
        ctx.fillStyle = `rgba(${p.c},${p.a})`;
        ctx.shadowColor = `rgba(${p.c},.55)`;
        ctx.shadowBlur = 8;
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
        const dmp = Math.hypot(p.x - pointer.x, p.y - pointer.y);
        if (dmp < 170) {
          ctx.strokeStyle = `rgba(0,180,255,${((1 - dmp / 170) * 0.25).toFixed(3)})`;
          ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(pointer.x, pointer.y); ctx.stroke();
        }
      }
      raf = requestAnimationFrame(drawFx);
    };
    const heroEl = document.querySelector(".hero");
    if (heroEl) {
      heroEl.addEventListener("pointermove", (e) => {
        const r = fxCanvas.getBoundingClientRect();
        pointer.x = e.clientX - r.left; pointer.y = e.clientY - r.top;
      }, { passive: true });
      heroEl.addEventListener("pointerleave", () => { pointer.x = -9999; pointer.y = -9999; });
    }
    if ("IntersectionObserver" in window) {
      new IntersectionObserver((entries) => {
        visible = entries[0]?.isIntersecting ?? true;
        if (visible && !raf) drawFx();
      }, { threshold: 0.02 }).observe(fxCanvas);
    }
    window.addEventListener("resize", () => { resizeFx(); if (!raf) drawFx(); }, { passive: true });
    document.addEventListener("visibilitychange", () => { if (!document.hidden && !raf) drawFx(); });
    resizeFx();
    drawFx();
  }

  // If new headings are inserted (rare), keep them split too.
  if (!reduce && !finePointer) needsSplit = true;
  void needsSplit;
})();
