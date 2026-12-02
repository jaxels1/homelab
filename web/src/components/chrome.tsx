"use client";

import { useEffect, useRef } from "react";
import { registerMetal } from "@/client/metal";
import { isLight, liveAccent, watchSystemMode } from "@/lib/theme";

/** Placeholder mark until the name is settled: a window of four panes with one lit. */
export function Logo({ size = 34 }: { size?: number }) {
  return (
    <svg className="logo" width={size} height={size} viewBox="0 0 34 34" aria-hidden="true">
      <defs>
        <linearGradient id="lg-frame" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#2a2a2e" />
          <stop offset="1" stopColor="#141416" />
        </linearGradient>
        <radialGradient id="lg-lit" cx="0.3" cy="0.25" r="0.9">
          <stop offset="0" style={{ stopColor: "var(--accent-hi)" }} />
          <stop offset="1" style={{ stopColor: "var(--ember)" }} />
        </radialGradient>
      </defs>
      <rect x="0.5" y="0.5" width="33" height="33" rx="10" fill="url(#lg-frame)" stroke="rgba(255,255,255,.14)" />
      <rect x="8" y="8" width="8.2" height="8.2" rx="2" fill="rgba(255,255,255,.2)" />
      <rect x="17.8" y="8" width="8.2" height="8.2" rx="2" fill="url(#lg-lit)" />
      <rect x="8" y="17.8" width="8.2" height="8.2" rx="2" fill="rgba(255,255,255,.2)" />
      <rect x="17.8" y="17.8" width="8.2" height="8.2" rx="2" fill="rgba(255,255,255,.2)" />
    </svg>
  );
}

/** A canvas painted as brushed flake metal that catches the pointer light. */
export function Metal() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => (ref.current ? registerMetal(ref.current) : undefined), []);
  return <canvas ref={ref} aria-hidden="true" />;
}

/**
 * Beam ground and tint. Dark: light added to near-black. Light: a pale ground with a white sheen,
 * or pulled toward the accent (softer for the everyday light, stronger for Performance).
 */
function beamTone(warm: boolean): { base: [number, number, number]; T: [number, number, number] } {
  const tinted = document.documentElement.dataset.beam === "accent";
  const [r, g, b] = liveAccent();
  if (isLight()) {
    const base: [number, number, number] = [226, 227, 230];
    if (!warm && !tinted) return { base, T: [26, 26, 24] };
    const k = warm ? 0.42 : 0.22;
    return { base, T: [(r - 226) * k + 12, (g - 227) * k + 12, (b - 230) * k + 12] };
  }
  const base: [number, number, number] = [11, 11, 12];
  if (!warm && !tinted) return { base, T: [80, 80, 85] };
  const k = warm ? 0.62 : 0.4;
  return { base, T: [r * k, g * k, b * k] };
}

function paintBeam(cv: HTMLCanvasElement, warm: boolean) {
  const w = Math.max(1, Math.ceil(innerWidth / 4));
  const h = Math.max(1, Math.ceil(innerHeight / 4));
  cv.width = w;
  cv.height = h;
  const c = cv.getContext("2d");
  if (!c) return;
  const im = c.createImageData(w, h);
  const d = im.data;
  const ox = w * 1.02;
  const oy = -h * 0.04;
  let dx = -0.78;
  let dy = 0.63;
  const dl = Math.hypot(dx, dy);
  dx /= dl;
  dy /= dl;
  const hs2 = 2 * Math.pow(w * 0.24, 2);
  const { base, T } = beamTone(warm);
  for (let y = 0; y < h; y++) {
    const py = y - oy;
    for (let x = 0; x < w; x++) {
      const px = x - ox;
      const u = Math.max(0, px * dx + py * dy);
      const v = px * dy - py * dx;
      const sv = 18 + 0.42 * u;
      let I = Math.exp(-(v * v) / (2 * sv * sv)) * Math.exp(-u / (w * 0.9)) * 0.72 + Math.exp(-(px * px + py * py) / hs2) * 0.55;
      if (I > 1) I = 1;
      const i = (y * w + x) * 4;
      d[i] = base[0] + I * T[0];
      d[i + 1] = base[1] + I * T[1];
      d[i + 2] = base[2] + I * T[2];
      d[i + 3] = 255;
    }
  }
  c.putImageData(im, 0, 0);
}

/** The fixed diagonal light beam with film grain. The warm copy fades in for Performance. */
export function Backdrop() {
  const cool = useRef<HTMLCanvasElement>(null);
  const warm = useRef<HTMLCanvasElement>(null);
  const grain = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const paint = () => {
      if (cool.current) paintBeam(cool.current, false);
      if (warm.current) paintBeam(warm.current, true);
    };
    paint();
    const n = 180;
    const g = document.createElement("canvas");
    g.width = g.height = n;
    const x = g.getContext("2d");
    if (x && grain.current) {
      const im = x.createImageData(n, n);
      for (let i = 0; i < n * n; i++) {
        const v = Math.random() * 255;
        im.data[i * 4] = im.data[i * 4 + 1] = im.data[i * 4 + 2] = v;
        im.data[i * 4 + 3] = 13;
      }
      x.putImageData(im, 0, 0);
      grain.current.style.backgroundImage = `url(${g.toDataURL()})`;
    }
    let t = 0;
    const onResize = () => {
      clearTimeout(t);
      t = window.setTimeout(paint, 150);
    };
    addEventListener("resize", onResize);
    addEventListener("themechange", paint);
    const unwatch = watchSystemMode();
    return () => {
      unwatch();
      removeEventListener("resize", onResize);
      removeEventListener("themechange", paint);
    };
  }, []);
  return (
    <div className="backdrop" aria-hidden="true">
      <canvas ref={cool} />
      <canvas ref={warm} className="warm" />
      <div ref={grain} className="grain" />
    </div>
  );
}
