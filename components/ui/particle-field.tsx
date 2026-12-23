"use client";

/**
 * App UI (brief 23 Dec 2026): the Summary backdrop. Aurora blobs and a faint grid, then a particle field (indigo to
 * aqua, three depth layers, a vortex around the cursor, sweeps in from the left, disperses and fades on scroll).
 * Ported from the artifact "FlowStack app (dev)". Draws nothing under prefers-reduced-motion beyond a still frame.
 */
import { useEffect, useRef } from "react";

// indigo -> Xero blue -> sky -> aqua, across the screen (RGB triplets for canvas fills)
const PAL = ["44,52,230", "38,92,255", "0,120,200", "19,160,234", "19,190,234", "24,206,206"];

export function ParticleField() {
  const flow = useRef<HTMLCanvasElement>(null);
  const glow = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const cv = flow.current!;
    const shell = cv.closest(".ui");
    shell?.classList.add("sum");
    const gl = glow.current!;
    const cx = cv.getContext("2d")!;
    const gx = gl.getContext("2d")!;
    const RM = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const perm = new Uint8Array(512);
    {
      const q = [...Array(256).keys()];
      for (let i = 255; i > 0; i--) {
        const j = (Math.random() * (i + 1)) | 0;
        [q[i], q[j]] = [q[j]!, q[i]!];
      }
      for (let i = 0; i < 512; i++) perm[i] = q[i & 255]!;
    }
    const G = [[1, 1], [-1, 1], [1, -1], [-1, -1], [1, 0], [-1, 0], [0, 1], [0, -1]];
    const fd = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
    const gd = (h: number, x: number, y: number) => {
      const g = G[h & 7]!;
      return g[0]! * x + g[1]! * y;
    };
    const noise = (x: number, y: number) => {
      const X = Math.floor(x), Y = Math.floor(y), xf = x - X, yf = y - Y, xi = X & 255, yi = Y & 255, u = fd(xf), v = fd(yf);
      const a = perm[perm[xi]! + yi]!, b = perm[perm[xi + 1]! + yi]!, c = perm[perm[xi]! + yi + 1]!, d = perm[perm[xi + 1]! + yi + 1]!;
      const x1 = gd(a, xf, yf) + u * (gd(b, xf - 1, yf) - gd(a, xf, yf));
      const x2 = gd(c, xf, yf - 1) + u * (gd(d, xf - 1, yf - 1) - gd(c, xf, yf - 1));
      return x1 + v * (x2 - x1);
    };
    type P = { x: number; y: number; d: number };
    let SPREAD = 0, W = 0, H = 0, raf = 0, t = Math.random() * 50, mx = -1e4, my = -1e4, born = 0, fr = 0;
    let parts: P[] = [];
    let seeds: { y: number; f: number; ph: number; a: number }[] = [];
    const seed = (p: P, intro: boolean) => {
      const k = seeds[(Math.random() * seeds.length) | 0]!;
      let x = SPREAD > 0.25 ? (Math.random() < 0.5 ? W * 0.16 * Math.random() : W * (1 - 0.16 * Math.random())) : W * Math.random();
      if (intro) x = -Math.random() * W * 0.55;
      p.x = x;
      p.y = k.y + Math.sin(x * k.f + k.ph) * k.a + (Math.random() - 0.5) * 10;
      p.d = Math.random() < 0.18 ? 2 : Math.random() < 0.5 ? 1 : 0;
      return p;
    };
    const size = () => {
      const dpr = Math.min(1.5, devicePixelRatio || 1);
      W = innerWidth;
      H = innerHeight;
      cv.width = W * dpr;
      cv.height = H * dpr;
      cx.setTransform(dpr, 0, 0, dpr, 0, 0);
      cx.clearRect(0, 0, W, H);
      gl.width = Math.ceil(W / 4);
      gl.height = Math.ceil(H / 4);
      seeds = Array.from({ length: 7 }, (_, i) => ({ y: H * (0.05 + (0.9 * i) / 6), f: 0.002 + Math.random() * 0.004, ph: Math.random() * 6.3, a: H * (0.05 + Math.random() * 0.13) }));
      const n = Math.min(5200, Math.round((W * H) / 240));
      parts = [];
      for (let i = 0; i < n; i++) parts.push(seed({ x: 0, y: 0, d: 0 }, true));
      born = performance.now();
    };
    const sc = 0.0015, e = 0.01;
    const adv = () => {
      const age = (performance.now() - born) / 2600, intro = Math.max(0, 1 - age), R2 = 26000;
      for (const p of parts) {
        const u = p.x * sc + t * 0.35, v = p.y * sc - t * 0.22;
        const dx = (noise(u + e, v) - noise(u - e, v)) / (2 * e), dy = (noise(u, v + e) - noise(u, v - e)) / (2 * e), k = 1.25 + 0.55 * p.d;
        let vx = dy * k, vy = -dx * k;
        if (intro > 0) vx += intro * intro * 7 * (1 + p.d * 0.4);
        const ox = p.x - mx, oy = p.y - my, r2 = ox * ox + oy * oy;
        if (r2 < R2) {
          const r = Math.sqrt(r2) + 1, f = 1 - r2 / R2;
          vx += (-oy / r) * f * 4.2 + (ox / r) * f * 0.9;
          vy += (ox / r) * f * 4.2 + (oy / r) * f * 0.9;
        }
        if (SPREAD > 0) {
          const side = p.x < W / 2 ? -1 : 1, cen = 1 - Math.min(1, Math.abs(p.x - W / 2) / (W / 2));
          vx += side * SPREAD * (1.2 + 2.6 * cen);
        }
        p.x += vx;
        p.y += vy;
        if ((p.x > W + 20 && intro <= 0) || p.x > W * 1.6 || p.y < -20 || p.y > H + 20 || (p.x < -20 && intro <= 0) || Math.random() < 0.0008) seed(p, false);
      }
    };
    const step = () => {
      t += 0.0016;
      adv();
      cx.globalCompositeOperation = "destination-out";
      cx.fillStyle = `rgba(${"0,0,0"},0.13)`; // fade trails (any opaque colour works with destination-out)
      cx.fillRect(0, 0, W, H);
      cx.globalCompositeOperation = "source-over";
      const B = Array.from({ length: 18 }, () => new Path2D());
      for (const p of parts) {
        if (p.x < -2) continue;
        const ci = Math.max(0, Math.min(5, ((p.x / W) * 5.6 + noise(p.y * 0.004, t) * 1.2) | 0)), z = p.d === 2 ? 2.1 : p.d === 1 ? 1.5 : 1.1;
        B[ci * 3 + p.d]!.rect(p.x, p.y, z, z);
      }
      for (let i = 0; i < 18; i++) {
        const d = i % 3;
        cx.fillStyle = `rgba(${PAL[(i / 3) | 0]},${d === 2 ? 0.85 : d === 1 ? 0.6 : 0.38})`;
        cx.fill(B[i]!);
      }
      if ((fr = (fr + 1) % 2) === 0) {
        gx.globalCompositeOperation = "copy";
        gx.filter = "blur(3px) saturate(170%)";
        gx.drawImage(cv, 0, 0, gl.width, gl.height);
      }
    };
    const loop = () => {
      if (SPREAD < 1.15) step();
      raf = requestAnimationFrame(loop);
    };
    const run = () => {
      cancelAnimationFrame(raf);
      if (document.hidden) return;
      if (RM) {
        for (let i = 0; i < 220; i++) step();
        return;
      }
      loop();
    };
    const fade = () => {
      SPREAD = Math.min(1.2, scrollY / (innerHeight * 0.8));
      const o = Math.max(0, 1 - SPREAD * 0.95);
      document.documentElement.style.setProperty("--fxo", o.toFixed(3));
      const m = SPREAD < 0.03 ? "none" : `radial-gradient(ellipse 70% 80% at 50% 45%,transparent ${Math.round(SPREAD * 48)}%,black ${Math.round(SPREAD * 48 + 34)}%)`;
      for (const c of [cv, gl]) {
        c.style.webkitMaskImage = m;
        c.style.maskImage = m;
      }
    };
    let sy = scrollY;
    const onScroll = () => {
      const d = scrollY - sy;
      sy = scrollY;
      for (const p of parts) p.y -= d * 0.15;
      fade();
    };
    const onMove = (ev: PointerEvent) => {
      mx = ev.clientX;
      my = ev.clientY;
    };
    const onLeave = () => {
      mx = my = -1e4;
    };
    let rz: ReturnType<typeof setTimeout>;
    const onResize = () => {
      clearTimeout(rz);
      rz = setTimeout(() => {
        size();
        run();
      }, 150);
    };
    size();
    run();
    fade();
    addEventListener("scroll", onScroll, { passive: true });
    addEventListener("pointermove", onMove);
    document.addEventListener("pointerleave", onLeave);
    document.addEventListener("visibilitychange", run);
    addEventListener("resize", onResize);
    return () => {
      shell?.classList.remove("sum");
      cancelAnimationFrame(raf);
      removeEventListener("scroll", onScroll);
      removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerleave", onLeave);
      document.removeEventListener("visibilitychange", run);
      removeEventListener("resize", onResize);
      document.documentElement.style.removeProperty("--fxo");
    };
  }, []);

  return (
    <>
      <div className="aur" aria-hidden="true">
        <i />
        <i />
        <i />
        <i />
        <i />
      </div>
      <canvas ref={flow} className="bgfx" aria-hidden="true" />
      <canvas ref={glow} className="bgglow" aria-hidden="true" />
    </>
  );
}
