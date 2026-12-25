(function () {
  "use strict";
  const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const fine = window.matchMedia && window.matchMedia("(pointer: fine)").matches;

  /* ---------- 1. Magnetic headline: letters follow the mouse ---------- */
  const title = document.getElementById("heroTitle");
  const claim = document.getElementById("heroClaim");
  const hero = document.getElementById("hero");
  const pointer = { x: -9999, y: -9999, active: false, seenAt: 0 };
  let chars = [];
  let heroVisible = true;
  let titleRaf = null;

  if (title) {
    const raw = title.getAttribute("aria-label") || title.textContent || "Agentic Coding & Development";
    title.textContent = "";
    const inner = document.createElement("span");
    inner.className = "mag-inner";
    inner.setAttribute("aria-hidden", "true");
    raw.split(/(\s+)/).forEach((part) => {
      if (!part) return;
      if (/^\s+$/.test(part)) { inner.appendChild(document.createTextNode(" ")); return; }
      const word = document.createElement("span");
      word.className = "mword";
      [...part].forEach((ch) => {
        const span = document.createElement("span");
        span.className = "mchar";
        span.textContent = ch;
        word.appendChild(span);
      });
      inner.appendChild(word);
    });
    title.appendChild(inner);
    chars = Array.from(inner.querySelectorAll(".mchar")).map((el) => ({
      el, cx: 0, cy: 0, curX: 0, curY: 0, curR: 0, curS: 1, curGlow: 0,
    }));
  }

  const measureChars = () => {
    if (!title || !chars.length) return;
    const inner = title.querySelector(".mag-inner");
    if (inner) inner.style.transform = "none";
    chars.forEach((c) => {
      c.el.style.transform = "none";
      c.el.style.color = "";
      c.el.style.textShadow = "";
    });
    const rects = chars.map((c) => c.el.getBoundingClientRect());
    chars.forEach((c, i) => {
      c.cx = rects[i].left + rects[i].width / 2;
      c.cy = rects[i].top + rects[i].height / 2;
    });
  };

  const mixColor = (t) => {
    // navy (11,27,51) -> blue (21,101,192) -> cyan (0,168,232)
    let r, g, b;
    if (t < 0.5) {
      const k = t / 0.5;
      r = 11 + (21 - 11) * k; g = 27 + (101 - 27) * k; b = 51 + (192 - 51) * k;
    } else {
      const k = (t - 0.5) / 0.5;
      r = 21 + (0 - 21) * k; g = 101 + (168 - 101) * k; b = 192 + (232 - 192) * k;
    }
    return `rgb(${Math.round(r)},${Math.round(g)},${Math.round(b)})`;
  };

  const updateTitle = () => {
    titleRaf = null;
    if (!title || !chars.length || !heroVisible || document.hidden) return;
    const inner = title.querySelector(".mag-inner");
    const speed = 0.16;
    let moving = false;
    const radius = Math.max(130, Math.min(220, window.innerWidth * 0.14));

    chars.forEach((c) => {
      let tx = 0, ty = 0, tS = 1, tR = 0, tGlow = 0;
      if (pointer.active && !reduce) {
        const dx = pointer.x - c.cx;
        const dy = pointer.y - c.cy;
        const dist = Math.hypot(dx, dy);
        if (dist < radius) {
          const f = Math.pow(1 - dist / radius, 1.6);
          // magnetic pull toward the cursor (letters lean toward it)
          tx = dx * 0.24 * f;
          ty = dy * 0.30 * f;
          tS = 1 + 0.14 * f;
          tR = (dx / radius) * 9 * f;
          tGlow = Math.min(1, f * 1.25);
        }
      }
      if (reduce) { tx = 0; ty = 0; tS = 1; tR = 0; tGlow = 0; }
      c.curX += (tx - c.curX) * speed;
      c.curY += (ty - c.curY) * speed;
      c.curR += (tR - c.curR) * speed;
      c.curS += (tS - c.curS) * speed;
      c.curGlow += (tGlow - c.curGlow) * speed;
      if (Math.abs(tx - c.curX) > 0.02 || Math.abs(ty - c.curY) > 0.02 || Math.abs(tS - c.curS) > 0.002) moving = true;
      const lift = -c.curGlow * 2.2;
      c.el.style.transform = `translate3d(${c.curX.toFixed(2)}px, ${(c.curY + lift).toFixed(2)}px, 0) rotate(${c.curR.toFixed(2)}deg) scale(${c.curS.toFixed(3)})`;
      if (c.curGlow > 0.02) {
        c.el.style.color = mixColor(c.curGlow);
        c.el.style.textShadow = `0 0 ${(18 * c.curGlow).toFixed(1)}px rgba(0,168,232,${(0.42 * c.curGlow).toFixed(2)}), 0 6px 18px rgba(21,101,192,${(0.25 * c.curGlow).toFixed(2)})`;
      } else {
        c.el.style.color = "";
        c.el.style.textShadow = "";
      }
    });

    // Whole heading + claim subtle 3D follow/tilt
    if (inner) {
      let tiltX = 0, tiltY = 0;
      if (pointer.active && !reduce && title) {
        const r = title.getBoundingClientRect();
        const nx = Math.max(-1, Math.min(1, ((pointer.x - (r.left + r.width / 2)) / (r.width / 2 + 140))));
        const ny = Math.max(-1, Math.min(1, ((pointer.y - (r.top + r.height / 2)) / (r.height / 2 + 140))));
        tiltY = nx * 5.5;
        tiltX = -ny * 4.5;
      }
      inner.style.transform = `rotateX(${tiltX.toFixed(2)}deg) rotateY(${tiltY.toFixed(2)}deg) translateZ(0)`;
    }
    if (claim && !reduce) {
      const r = claim.getBoundingClientRect();
      const nx = pointer.active ? Math.max(-1, Math.min(1, (pointer.x - (r.left + r.width / 2)) / 420)) : 0;
      claim.style.transform = `translate3d(${(nx * -7).toFixed(2)}px, 0, 0) rotate(${(nx * -0.6).toFixed(2)}deg)`;
    }

    if (moving || pointer.active) {
      titleRaf = requestAnimationFrame(updateTitle);
    } else {
      titleRaf = null;
    }
  };

  const startTitleLoop = () => {
    if (!titleRaf) titleRaf = requestAnimationFrame(updateTitle);
  };

  if (title && !reduce) {
    window.requestAnimationFrame(() => {
      measureChars();
      startTitleLoop();
    });
    window.addEventListener("resize", () => { measureChars(); startTitleLoop(); }, { passive: true });
    if ("IntersectionObserver" in window) {
      new IntersectionObserver((entries) => {
        heroVisible = entries[0] ? entries[0].isIntersecting : true;
        if (heroVisible) { measureChars(); startTitleLoop(); }
      }, { threshold: 0.02 }).observe(title);
    }
  }

  /* ---------- 2. Pointer tracking: glow, particles, 3D tilt ---------- */
  const tiltEls = Array.from(document.querySelectorAll(".feature, .dl-tile, #heroMock"));
  const onMove = (e) => {
    pointer.x = e.clientX; pointer.y = e.clientY; pointer.active = true; pointer.seenAt = performance.now();
    if (hero) {
      const hr = hero.getBoundingClientRect();
      const px = Math.max(0, Math.min(1, (e.clientX - hr.left) / Math.max(1, hr.width)));
      const py = Math.max(0, Math.min(1, (e.clientY - hr.top) / Math.max(1, hr.height)));
      hero.style.setProperty("--px", (px * 100).toFixed(1) + "%");
      hero.style.setProperty("--py", (py * 100).toFixed(1) + "%");
    }
    if (!reduce && fine) {
      tiltEls.forEach((el) => {
        const r = el.getBoundingClientRect();
        if (e.clientX < r.left - 80 || e.clientX > r.right + 80 || e.clientY < r.top - 80 || e.clientY > r.bottom + 80) return;
        const px = (e.clientX - r.left) / Math.max(1, r.width);
        const py = (e.clientY - r.top) / Math.max(1, r.height);
        el.style.setProperty("--gx", (px * 100).toFixed(1) + "%");
        el.style.setProperty("--gy", (py * 100).toFixed(1) + "%");
        el.style.setProperty("--rx", ((0.5 - py) * 4.5).toFixed(2) + "deg");
        el.style.setProperty("--ry", ((px - 0.5) * 5.5).toFixed(2) + "deg");
      });
    }
    if (title && !reduce) startTitleLoop();
  };
  const onLeave = () => {
    pointer.active = false;
    if (hero) { hero.style.setProperty("--px", "50%"); hero.style.setProperty("--py", "35%"); }
    tiltEls.forEach((el) => {
      el.style.setProperty("--rx", "0deg"); el.style.setProperty("--ry", "0deg");
      el.style.setProperty("--gx", "50%"); el.style.setProperty("--gy", "0%");
    });
    if (title && !reduce) startTitleLoop();
  };
  window.addEventListener("pointermove", onMove, { passive: true });
  document.addEventListener("pointerleave", onLeave, { passive: true });
  window.addEventListener("scroll", () => {
    if (pointer.active && performance.now() - pointer.seenAt > 900) {
      const ev = { clientX: pointer.x, clientY: pointer.y };
      // keep remembered position but refresh rects when the page scrolls
      if (title && !reduce) { measureChars(); startTitleLoop(); }
      void ev;
    }
  }, { passive: true });

  /* ---------- 3. Aether Matrix v3 — WHITE / light mode WebGL chromatic halftone backdrop ---------- */
  const fxCv = document.getElementById("heroFx");
  if (fxCv && !reduce) {
    const gl = fxCv.getContext("webgl", { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: "high-performance" });
    if (gl) {
      const vertSrc = `
        attribute vec2 aPos;
        void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
      `;
      const fragSrc = `
        precision highp float;
        uniform vec2  uRes;
        uniform float uTime;
        uniform vec2  uMouse;
        uniform float uMouseActive;
        uniform int   uMode;
        uniform vec4  uRipples[4];

        float hash(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }
        float noise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          float a = hash(i);
          float b = hash(i + vec2(1.0, 0.0));
          float c = hash(i + vec2(0.0, 1.0));
          float d = hash(i + vec2(1.0, 1.0));
          return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
        }
        float fbm(vec2 p) {
          float v = 0.0;
          float amp = 0.5;
          mat2 m = mat2(0.80, -0.60, 0.60, 0.80);
          for (int i = 0; i < 4; i++) {
            v += amp * noise(p);
            p = m * p * 2.02 + vec2(13.1, 7.7);
            amp *= 0.5;
          }
          return v;
        }

        /* Fluid luminous wave field — 5 selectable styles (same engine as aether-matrix-v3) */
        float waveField(vec2 p, float t) {
          vec2 q = vec2(
            fbm(p * 1.35 + vec2(t * 0.16, -t * 0.12)),
            fbm(p * 1.35 + vec2(-t * 0.11 + 4.2, t * 0.15 + 1.8))
          );
          float val = 0.0;
          if (uMode == 0) {
            // Mode 1: Iridescent Sweep
            vec2 wp = p + (q - 0.5) * 0.62;
            float diag = dot(wp, normalize(vec2(0.76, 0.65)));
            float sweep1 = sin(diag * 3.1 - t * 0.95 + q.x * 2.4);
            float sweep2 = sin(dot(wp, normalize(vec2(-0.55, 0.83))) * 2.4 + t * 0.62 + q.y * 2.0);
            float ribbon = smoothstep(-0.15, 0.92, sweep1 * 0.72 + sweep2 * 0.34);
            float fold = exp(-abs(sin(diag * 1.8 - t * 0.55 + q.y * 1.9)) * 3.2);
            val = clamp(ribbon * 0.88 + fold * 0.36, 0.0, 1.25);
          } else if (uMode == 1) {
            // Mode 2: Free-Floating Liquid Orbs
            float field = 0.0;
            for (int i = 0; i < 4; i++) {
              float fi = float(i);
              vec2 center = vec2(
                0.55 * sin(t * (0.28 + fi * 0.07) + fi * 1.7) + 0.22 * cos(t * 0.19 - fi),
                0.42 * cos(t * (0.23 + fi * 0.06) + fi * 2.3) + 0.18 * sin(t * 0.17 + fi * 1.1)
              );
              vec2 d = (p + (q - 0.5) * 0.32) - center;
              float r = 0.34 + 0.08 * sin(t * 0.7 + fi * 2.0);
              field += exp(-dot(d, d) / (r * r));
            }
            val = smoothstep(0.32, 1.45, field);
          } else if (uMode == 2) {
            // Mode 3: Aurora Interference
            vec2 wp = p + (q - 0.5) * 0.48;
            float w1 = sin(wp.x * 4.2 + wp.y * 2.6 - t * 1.05);
            float w2 = cos(wp.x * 2.8 - wp.y * 4.4 + t * 0.82);
            float w3 = sin(length(wp) * 5.2 - t * 1.25);
            val = smoothstep(-0.25, 0.95, (w1 * 0.45 + w2 * 0.35 + w3 * 0.35));
          } else if (uMode == 3) {
            // Mode 4: Deep Plasma Caustics
            vec2 r = vec2(
              fbm(p * 1.7 + q * 1.4 + vec2(t * 0.20, 0.0)),
              fbm(p * 1.7 + q * 1.4 + vec2(0.0, -t * 0.18))
            );
            float f = fbm(p * 1.6 + r * 1.35);
            val = smoothstep(0.32, 0.82, f) * 1.15;
          } else {
            // Mode 5: Minimal Pearl Glass Sweep
            vec2 wp = p + (q - 0.5) * 0.35;
            float d = dot(wp, normalize(vec2(0.82, 0.57)));
            float band = exp(-pow(sin(d * 1.9 - t * 0.65), 2.0) * 5.5);
            val = band * 1.08;
          }
          if (uMouseActive > 0.01) {
            float md = length(p - uMouse);
            val += exp(-md * md * 7.5) * 0.65 * uMouseActive;
          }
          for (int i = 0; i < 4; i++) {
            vec4 rp = uRipples[i];
            if (rp.w > 0.5) {
              float dist = length(p - rp.xy);
              float radius = rp.z * 0.95;
              float ring = exp(-pow((dist - radius) * 11.0, 2.0));
              float fade = max(0.0, 1.0 - rp.z * 0.65);
              val += ring * fade * 0.85;
            }
          }
          return clamp(val, 0.0, 1.35);
        }

        void main() {
          vec2 uv = gl_FragCoord.xy / uRes;
          float minDim = min(uRes.x, uRes.y);
          vec2 p = (gl_FragCoord.xy - 0.5 * uRes) / minDim;

          // Subtle optical lens curvature
          float r2 = dot(p, p);
          vec2 lp = p * (1.0 + 0.06 * r2);

          // Rotated high-density diagonal micro-dot matrix
          float gridAngle = 0.68;
          float ca = cos(gridAngle), sa = sin(gridAngle);
          mat2 rot = mat2(ca, -sa, sa, ca);
          mat2 invRot = mat2(ca, sa, -sa, ca);
          float density = clamp(minDim * 0.135, 78.0, 142.0);
          vec2 gUV = rot * lp * density;
          vec2 cell = floor(gUV);
          vec2 local = fract(gUV) - 0.5;
          vec2 cellP = invRot * ((cell + 0.5) / density);

          // Chromatic dispersion
          vec2 radialDir = normalize(cellP + vec2(0.0001));
          vec2 sweepDir = normalize(vec2(0.76, 0.65));
          float dispStrength = (uMode == 4) ? 0.013 : 0.030 + 0.026 * r2;
          vec2 disp = mix(sweepDir, radialDir, 0.45) * dispStrength;

          float wR = waveField(cellP + disp, uTime);
          float wG = waveField(cellP, uTime);
          float wB = waveField(cellP - disp, uTime);

          // Subpixel shift for authentic halftone sheen
          float subShift = 0.06;
          float dR = length(local - vec2(subShift, 0.0));
          float dG = length(local);
          float dB = length(local + vec2(subShift, 0.0));

          // Brightness-reactive halftone dot radius (white-paper print look)
          float radR = mix(0.075, 0.355, clamp(wR, 0.0, 1.0));
          float radG = mix(0.075, 0.355, clamp(wG, 0.0, 1.0));
          float radB = mix(0.075, 0.355, clamp(wB, 0.0, 1.0));
          float aa = max(0.05, 1.1 / (minDim / density));
          float dotR = 1.0 - smoothstep(radR - aa, radR + aa, dR);
          float dotG = 1.0 - smoothstep(radG - aa, radG + aa, dG);
          float dotB = 1.0 - smoothstep(radB - aa, radB + aa, dB);

          float cR = clamp(wR, 0.0, 1.25);
          float cG = clamp(wG, 0.0, 1.25);
          float cB = clamp(wB, 0.0, 1.25);

          // WHITE-MODE PALETTE: saturated azure / cyan / violet ink on clean paper
          vec3 paper = vec3(0.992, 0.996, 1.0);
          float hue1 = 0.5 + 0.5 * sin(uTime * 0.28 + cellP.x * 2.8 + cellP.y * 1.9);
          float hue2 = 0.5 + 0.5 * cos(uTime * 0.22 - cellP.x * 1.7 + cellP.y * 2.6);
          vec3 azure = vec3(0.055, 0.365, 0.80);
          vec3 cyan = vec3(0.0, 0.585, 0.87);
          vec3 violet = vec3(0.33, 0.27, 0.85);
          vec3 ink = mix(azure, cyan, hue1);
          ink = mix(ink, violet, 0.34 * hue2);
          if (uMode == 3) ink = mix(vec3(0.12, 0.45, 0.86), vec3(0.48, 0.22, 0.80), hue1);
          if (uMode == 4) ink = mix(vec3(0.16, 0.42, 0.78), vec3(0.0, 0.62, 0.86), hue1);

          float maskAvg = clamp((dotR * cR + dotG * cG + dotB * cB) / 1.28, 0.0, 1.0);
          float wash = clamp((cR + cG + cB) / 3.0, 0.0, 1.0);
          vec3 washTint = mix(vec3(0.85, 0.93, 1.0), vec3(0.91, 0.94, 1.0), hue2);
          vec3 col = mix(paper, washTint, wash * 0.48);

          // Ink dots multiply onto paper
          col = mix(col, ink, maskAvg * 0.86);
          // Prismatic edge shimmer where RGB channels diverge
          float edge = abs(cR - cB);
          col = mix(col, vec3(0.0, 0.60, 0.90), maskAvg * edge * 0.42);
          // Soft inner illumination from cursor / ripples on white
          float glow = clamp((cR + cG + cB) / 3.0, 0.0, 1.0) * maskAvg;
          col = mix(col, vec3(0.0, 0.68, 0.95), glow * 0.10);

          // Micro-dither grain
          col += (hash(gl_FragCoord.xy + fract(uTime) * 100.0) - 0.5) * 0.010;

          // Soft white vignette so the matrix melts into the page
          float vig = smoothstep(1.28, 0.34, length(p * vec2(0.86, 1.0)));
          col = mix(paper, col, mix(0.36, 1.0, vig));

          gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
        }
      `;

      function compile(type, src) {
        const sh = gl.createShader(type);
        gl.shaderSource(sh, src);
        gl.compileShader(sh);
        if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
          console.warn("Aether white shader error:", gl.getShaderInfoLog(sh));
          gl.deleteShader(sh);
          return null;
        }
        return sh;
      }
      const vs = compile(gl.VERTEX_SHADER, vertSrc);
      const fs = compile(gl.FRAGMENT_SHADER, fragSrc);
      if (vs && fs) {
        const prog = gl.createProgram();
        gl.attachShader(prog, vs); gl.attachShader(prog, fs);
        gl.linkProgram(prog);
        gl.useProgram(prog);
        const buf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 1,-1, -1,1, -1,1, 1,-1, 1,1]), gl.STATIC_DRAW);
        const aPos = gl.getAttribLocation(prog, "aPos");
        gl.enableVertexAttribArray(aPos);
        gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

        const uRes = gl.getUniformLocation(prog, "uRes");
        const uTime = gl.getUniformLocation(prog, "uTime");
        const uMouse = gl.getUniformLocation(prog, "uMouse");
        const uMouseActive = gl.getUniformLocation(prog, "uMouseActive");
        const uMode = gl.getUniformLocation(prog, "uMode");
        const uRipples = gl.getUniformLocation(prog, "uRipples");

        const st = {
          w: 1, h: 1, dpr: 1, time: 0, mode: 0,
          mx: 0, my: 0, tmx: 0, tmy: 0, ma: 0, tma: 0,
          ripples: [0,1,2,3].map(() => ({ x: 0, y: 0, age: 0, active: 0 })),
          next: 0, raf: null, visible: true, last: performance.now(),
          nextAuto: performance.now() + 16000, autoModes: [0, 4, 2], autoIdx: 0,
        };
        const rippleData = new Float32Array(16);

        const spawnRipple = (clientX, clientY) => {
          const w = Math.max(1, window.innerWidth), h = Math.max(1, window.innerHeight);
          const minDim = Math.min(w, h);
          const rip = st.ripples[st.next];
          rip.x = (clientX - w * 0.5) / minDim;
          rip.y = ((h - clientY) - h * 0.5) / minDim;
          rip.age = 0; rip.active = 1;
          st.next = (st.next + 1) % 4;
        };

        const resize = () => {
          st.w = Math.max(320, window.innerWidth); st.h = Math.max(360, window.innerHeight);
          st.dpr = Math.min(fine ? 1.75 : 1.3, window.devicePixelRatio || 1);
          fxCv.width = Math.round(st.w * st.dpr);
          fxCv.height = Math.round(st.h * st.dpr);
          gl.viewport(0, 0, fxCv.width, fxCv.height);
          gl.uniform2f(uRes, fxCv.width, fxCv.height);
        };

        const render = (now) => {
          st.raf = null;
          if (!st.visible || document.hidden) return;
          const dt = Math.min((now - st.last) / 1000, 0.05);
          st.last = now;
          st.time += dt;

          // auto-cycle clean modes on the white backdrop unless user just cycled
          if (now > st.nextAuto) {
            st.mode = st.autoModes[st.autoIdx % st.autoModes.length];
            st.autoIdx += 1;
            st.nextAuto = now + 18000;
          }

          const ease = 1 - Math.exp(-7 * dt);
          st.mx += (st.tmx - st.mx) * ease;
          st.my += (st.tmy - st.my) * ease;
          st.ma += (st.tma - st.ma) * (1 - Math.exp(-4 * dt));

          for (let i = 0; i < 4; i++) {
            const rp = st.ripples[i];
            if (rp.active) { rp.age += dt; if (rp.age > 2.2) rp.active = 0; }
            rippleData[i * 4 + 0] = rp.x;
            rippleData[i * 4 + 1] = rp.y;
            rippleData[i * 4 + 2] = rp.age;
            rippleData[i * 4 + 3] = rp.active;
          }
          gl.uniform1f(uTime, st.time);
          gl.uniform2f(uMouse, st.mx, st.my);
          gl.uniform1f(uMouseActive, st.ma);
          gl.uniform1i(uMode, st.mode);
          gl.uniform4fv(uRipples, rippleData);
          gl.drawArrays(gl.TRIANGLES, 0, 6);
          st.raf = requestAnimationFrame(render);
        };
        const start = () => { if (!st.raf) { st.last = performance.now(); st.raf = requestAnimationFrame(render); } };

        window.addEventListener("pointermove", (e) => {
          const w = Math.max(1, window.innerWidth), h = Math.max(1, window.innerHeight);
          const minDim = Math.min(w, h);
          st.tmx = (e.clientX - w * 0.5) / minDim;
          st.tmy = ((h - e.clientY) - h * 0.5) / minDim;
          st.tma = 1;
        }, { passive: true });
        document.addEventListener("pointerleave", () => { st.tma = 0; }, { passive: true });
        window.addEventListener("click", (e) => {
          if (e.target && e.target.closest && e.target.closest("a, button, input, textarea, select, label")) return;
          spawnRipple(e.clientX, e.clientY);
        });
        window.addEventListener("dblclick", (e) => {
          if (e.target && e.target.closest && e.target.closest("a, button, input, textarea, select, label")) return;
          st.mode = (st.mode + 1) % 5;
          st.nextAuto = performance.now() + 20000;
          spawnRipple(e.clientX, e.clientY);
        });
        document.addEventListener("visibilitychange", () => { if (!document.hidden) start(); });
        window.addEventListener("resize", () => { resize(); }, { passive: true });
        resize();
        start();
      }
    }
  }

  /* ---------- 4. Scroll reveal ---------- */
  const reveals = Array.from(document.querySelectorAll(".reveal"));
  if (reduce || !("IntersectionObserver" in window)) {
    reveals.forEach((el) => el.classList.add("in"));
  } else {
    const io = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) { entry.target.classList.add("in"); io.unobserve(entry.target); }
      });
    }, { threshold: 0.1, rootMargin: "0px 0px -30px 0px" });
    reveals.forEach((el) => io.observe(el));
  }

  /* ---------- 4a. Top segment: Get Fusion audience dropdown ---------- */
  const getFusionBtn = document.getElementById("getFusionBtn");
  const getFusionMenu = document.getElementById("getFusionMenu");
  if (getFusionBtn && getFusionMenu) {
    const closeSegMenu = () => {
      getFusionMenu.classList.remove("open");
      getFusionBtn.setAttribute("aria-expanded", "false");
    };
    getFusionBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const open = getFusionMenu.classList.toggle("open");
      getFusionBtn.setAttribute("aria-expanded", open ? "true" : "false");
    });
    getFusionMenu.querySelectorAll("a[data-segment]").forEach((a) => {
      a.addEventListener("click", () => {
        const seg = a.getAttribute("data-segment") || "";
        try { localStorage.setItem("fusion.segment", seg); } catch (err) { /* ignore */ }
        const kicker = document.querySelector("#downloads .kicker");
        if (kicker && seg) kicker.textContent = "Download · " + seg;
        closeSegMenu();
      });
    });
    document.addEventListener("click", (e) => {
      if (!getFusionMenu.contains(e.target) && e.target !== getFusionBtn) closeSegMenu();
    });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeSegMenu(); });
  }

  /* ---------- 4b. Mobile navigation ---------- */
  const navBurger = document.getElementById("navBurger");
  const navMobile = document.getElementById("navMobile");
  if (navBurger && navMobile) {
    navBurger.addEventListener("click", () => {
      const open = navMobile.classList.toggle("open");
      navBurger.setAttribute("aria-expanded", open ? "true" : "false");
      navBurger.setAttribute("aria-label", open ? "Close menu" : "Open menu");
    });
    navMobile.querySelectorAll("a").forEach((a) => a.addEventListener("click", () => {
      navMobile.classList.remove("open");
      navBurger.setAttribute("aria-expanded", "false");
      navBurger.setAttribute("aria-label", "Open menu");
    }));
  }

  /* ---------- 4c. Header brand follows the mouse in 3D ---------- */
  const siteHeader = document.querySelector("header.site");
  const brandEl = siteHeader ? siteHeader.querySelector(".brand") : null;
  if (siteHeader && brandEl && !reduce) {
    siteHeader.addEventListener("pointermove", (e) => {
      const r = siteHeader.getBoundingClientRect();
      const nx = Math.max(-1, Math.min(1, ((e.clientX - r.left) / Math.max(1, r.width) - 0.5) * 2));
      const ny = Math.max(-1, Math.min(1, ((e.clientY - r.top) / Math.max(1, r.height) - 0.5) * 2));
      brandEl.style.setProperty("--hny", (nx * 12).toFixed(2) + "deg");
      brandEl.style.setProperty("--hnx", (-ny * 9).toFixed(2) + "deg");
    }, { passive: true });
    siteHeader.addEventListener("pointerleave", () => {
      brandEl.style.setProperty("--hny", "0deg");
      brandEl.style.setProperty("--hnx", "0deg");
    }, { passive: true });
  }

  /* ---------- 4d. Section headlines follow the mouse in 3D with moving glare ---------- */
  const secHeads = Array.from(document.querySelectorAll(".sec-head h2")).map((el) => ({ el, near: false }));
  if (secHeads.length && fine && !reduce) {
    window.addEventListener("pointermove", (e) => {
      secHeads.forEach((item) => {
        const el = item.el;
        const r = el.getBoundingClientRect();
        const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
        const dx = e.clientX - cx, dy = e.clientY - cy;
        const dist = Math.hypot(dx, dy);
        const reach = Math.max(240, r.width * 0.45);
        if (dist < reach) {
          const f = Math.pow(1 - dist / reach, 1.35);
          const ry = Math.max(-7, Math.min(7, (dx / (r.width / 2 + 140)) * 6.5 * (0.5 + f)));
          const rx = Math.max(-5, Math.min(5, -(dy / (r.height / 2 + 140)) * 5.2 * (0.5 + f)));
          const tx = Math.max(-8, Math.min(8, dx * 0.045 * f));
          const ty = Math.max(-5, Math.min(5, dy * 0.055 * f));
          el.style.transform = `perspective(760px) rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg) translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0)`;
          const hx = Math.max(0, Math.min(100, 50 + (dx / Math.max(1, r.width * 0.5)) * 48));
          el.style.setProperty("--hx", hx.toFixed(1) + "%");
          el.classList.add("near");
          item.near = true;
        } else if (item.near) {
          el.style.transform = "";
          el.classList.remove("near");
          item.near = false;
        }
      });
    }, { passive: true });
    document.addEventListener("pointerleave", () => {
      secHeads.forEach(({ el, near }) => {
        if (near) { el.style.transform = ""; el.classList.remove("near"); }
      });
      secHeads.forEach((item) => { item.near = false; });
    }, { passive: true });
    window.addEventListener("scroll", () => {
      secHeads.forEach((item) => {
        if (item.near) {
          item.el.style.transform = "";
          item.el.classList.remove("near");
          item.near = false;
        }
      });
    }, { passive: true });
  }

  /* ---------- 4e. Nav links: subtle magnetic 3D follow (fine pointers only) ---------- */
  const navTabs = Array.from(document.querySelectorAll(".nav-links a:not(.btn)"));
  if (navTabs.length && fine && !reduce) {
    window.addEventListener("pointermove", (e) => {
      navTabs.forEach((a) => {
        const r = a.getBoundingClientRect();
        const dx = e.clientX - (r.left + r.width / 2);
        const dy = e.clientY - (r.top + r.height / 2);
        const dist = Math.hypot(dx, dy);
        const reach = 120;
        if (dist < reach) {
          const f = 1 - dist / reach;
          a.style.transform = `perspective(420px) translate3d(${(dx * 0.10 * f).toFixed(2)}px, ${(dy * 0.14 * f).toFixed(2)}px, 0) rotateX(${(-dy * 0.10 * f).toFixed(2)}deg) rotateY(${(dx * 0.12 * f).toFixed(2)}deg)`;
        } else {
          a.style.transform = "";
        }
      });
    }, { passive: true });
    document.addEventListener("pointerleave", () => navTabs.forEach((a) => { a.style.transform = ""; }), { passive: true });
  }

  /* ---------- 4f. Mobile dock: active section indicator ---------- */
  const dockLinks = Array.from(document.querySelectorAll(".mobile-dock a[data-dock]"));
  if (dockLinks.length) {
    const setDock = (id) => {
      dockLinks.forEach((a) => {
        const on = a.dataset.dock === id;
        a.classList.toggle("active", on);
        if (on) a.setAttribute("aria-current", "location"); else a.removeAttribute("aria-current");
      });
    };
    setDock("interface");
    const dockSections = dockLinks.map((a) => document.getElementById(a.dataset.dock)).filter(Boolean);
    if ("IntersectionObserver" in window) {
      const dockIO = new IntersectionObserver((entries) => {
        entries.forEach((entry) => { if (entry.isIntersecting) setDock(entry.target.id); });
      }, { rootMargin: "-42% 0px -50% 0px", threshold: 0 });
      dockSections.forEach((sec) => dockIO.observe(sec));
    }
    window.addEventListener("scroll", () => {
      const doc = document.documentElement;
      if (window.innerHeight + window.scrollY >= doc.scrollHeight - 6) setDock("downloads");
    }, { passive: true });
  }

  /* ---------- 5. Install app: real prompt (Android/Chromium) or iOS Add to Home Screen sheet ---------- */
  const installBtns = Array.from(document.querySelectorAll(".js-install"));
  const installSheet = document.getElementById("installSheet");
  const installSheetClose = document.getElementById("installSheetClose");
  const standalone = (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) || window.navigator.standalone === true;
  const ua = navigator.userAgent || "";
  const isIos = /iphone|ipad|ipod/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const isIosSafari = isIos && /safari/i.test(ua) && !/crios|fxios|edgios|opios/i.test(ua);
  let deferredPrompt = null;
  const setInstallVisible = (on) => installBtns.forEach((b) => b.classList.toggle("show", Boolean(on) && !standalone));
  const refreshInstall = () => setInstallVisible(Boolean(deferredPrompt) || isIosSafari);
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredPrompt = e;
    refreshInstall();
  });
  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    setInstallVisible(false);
    if (installSheet) installSheet.classList.remove("open");
  });
  if (isIosSafari && !standalone) refreshInstall();
  const closeNav = () => {
    if (navMobile) navMobile.classList.remove("open");
    if (navBurger) { navBurger.setAttribute("aria-expanded", "false"); navBurger.setAttribute("aria-label", "Open menu"); }
  };
  const closeSheet = () => { if (installSheet) installSheet.classList.remove("open"); };
  if (installSheetClose) installSheetClose.addEventListener("click", closeSheet);
  if (installSheet) installSheet.addEventListener("click", (e) => { if (e.target === installSheet) closeSheet(); });
  installBtns.forEach((btn) => btn.addEventListener("click", async () => {
    if (deferredPrompt) {
      const ev = deferredPrompt;
      deferredPrompt = null;
      try { ev.prompt(); await ev.userChoice; } catch (_) { /* prompt already used */ }
      setInstallVisible(false);
      closeNav();
      return;
    }
    if (isIosSafari && installSheet) {
      installSheet.classList.add("open");
      closeNav();
    }
  }));
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { closeNav(); closeSheet(); }
  });

  /* ---------- 6. PWA service worker (offline shell, https + localhost) ---------- */
  const swAllowed = "serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1");
  if (swAllowed) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("sw.js").catch(() => {});
    });
  }

})();
