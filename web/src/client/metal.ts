"use client";

import { isLight, liveAccent } from "@/lib/theme";

/**
 * Metallic flake paint for hero cards: per-pixel grain plus flakes that brighten when they face a soft light.
 * One light follows the pointer with a damped spring and every registered canvas repaints while it moves.
 */

interface MetalBuf {
  D: number;
  W: number;
  H: number;
  CW: number;
  CH: number;
  ctx: CanvasRenderingContext2D;
  im: ImageData;
  th: Float32Array;
  F: Float32Array;
  B: Float32Array;
  G: Float32Array;
  ex: Float32Array;
  ey: Float32Array;
}

const bufs = new WeakMap<HTMLCanvasElement, MetalBuf>();
const canvases = new Set<HTMLCanvasElement>();
const LT = { x: 0, y: 0, vx: 0, vy: 0, tx: 0, ty: 0 };
const MT = { warm: 0, warmT: 0, live: false };
let started = false;
let RM = false;
let ro: ResizeObserver | null = null;
/** Accent color normalized to its brightest channel. */
let TINT: [number, number, number] = [1, 0.575, 0.183];

let LIGHT = false;

function readTint() {
  LIGHT = isLight();
  const a = liveAccent();
  const m = Math.max(1, ...a);
  TINT = [a[0] / m, a[1] / m, a[2] / m];
}

const lightHome = () => ({ x: innerWidth * 0.9, y: -80 });

function prep(cv: HTMLCanvasElement): MetalBuf | null {
  const r = cv.getBoundingClientRect();
  const D = Math.min(window.devicePixelRatio || 1, 2);
  const W = Math.max(1, Math.round(r.width * D));
  const H = Math.max(1, Math.round(r.height * D));
  const old = bufs.get(cv);
  if (old && old.W === W && old.H === H) return old;
  const ctx = cv.getContext("2d");
  if (!ctx) return null;
  cv.width = W;
  cv.height = H;
  const CW = Math.ceil(W / 2);
  const CH = Math.ceil(H / 2);
  const nc = CW * CH;
  const th = new Float32Array(nc);
  for (let i = 0; i < nc; i++) th[i] = Math.random() * 6.2832;
  const B = new Float32Array(W * H);
  const G = new Float32Array(W * H);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const j = y * W + x;
      B[j] = 1 - ((x / W) * 0.4 + (y / H) * 0.6);
      G[j] = Math.random() - 0.5;
    }
  const m: MetalBuf = { D, W, H, CW, CH, ctx, im: ctx.createImageData(W, H), th, F: new Float32Array(nc), B, G, ex: new Float32Array(W), ey: new Float32Array(H) };
  bufs.set(cv, m);
  return m;
}

function draw(cv: HTMLCanvasElement) {
  const r = cv.getBoundingClientRect();
  if (!r.width || r.bottom < -40 || r.top > innerHeight + 40) return;
  const m = prep(cv);
  if (!m) return;
  const { D, W, H, CW, CH, th, F, B, G, ex, ey } = m;
  const d = m.im.data;
  const lx = LT.x - r.left;
  const ly = LT.y - r.top;
  const s2 = 2 * 300 * 300;
  const warm = MT.warm;
  for (let cy = 0; cy < CH; cy++) {
    const py = (cy * 2 + 1) / D;
    for (let cx = 0; cx < CW; cx++) {
      const c = cy * CW + cx;
      const px = (cx * 2 + 1) / D;
      const f = 0.5 + 0.5 * Math.cos(th[c] - Math.atan2(ly - py, lx - px));
      F[c] = f * f * f;
    }
  }
  for (let x = 0; x < W; x++) {
    const q = x / D - lx;
    ex[x] = Math.exp((-q * q) / s2);
  }
  for (let y = 0; y < H; y++) {
    const q = y / D - ly;
    ey[y] = Math.exp((-q * q) / s2);
  }
  // Warm toward the accent: each channel scales by the accent's share of its brightest channel.
  const tr = 1 + warm * (TINT[0] * 1.4 - 1);
  const tg = 1 + warm * (TINT[1] * 1.4 - 1);
  const tb = 1.04 + warm * (TINT[2] * 1.4 - 1.04);
  // Graphite in dark mode, brushed aluminium in light: only the base tone and its falloff change.
  const b0 = LIGHT ? 0.83 : 0.07;
  const b1 = LIGHT ? 0.09 : 0.1;
  for (let y = 0; y < H; y++) {
    const eyy = ey[y];
    const crow = (y >> 1) * CW;
    for (let x = 0; x < W; x++) {
      const sh = ex[x] * eyy;
      const j = y * W + x;
      const base = b0 + b1 * B[j] + G[j] * (0.016 + 0.032 * sh);
      const sp = sh * (0.05 + 0.17 * F[crow + (x >> 1)]);
      const i = j * 4;
      d[i] = (base + sp * tr) * 255;
      d[i + 1] = (base + sp * tg) * 255;
      d[i + 2] = (base * 1.04 + sp * tb) * 255;
      d[i + 3] = 255;
    }
  }
  m.ctx.putImageData(m.im, 0, 0);
}

function drawAll() {
  canvases.forEach((cv) => {
    if (!cv.isConnected) {
      canvases.delete(cv);
      return;
    }
    draw(cv);
  });
}

function loop() {
  let act = false;
  const dx = LT.tx - LT.x;
  const dy = LT.ty - LT.y;
  if (Math.abs(dx) + Math.abs(dy) + Math.abs(LT.vx) + Math.abs(LT.vy) > 0.25) {
    LT.vx = (LT.vx + dx * 0.06) * 0.8;
    LT.vy = (LT.vy + dy * 0.06) * 0.8;
    LT.x += LT.vx;
    LT.y += LT.vy;
    act = true;
  }
  if (MT.warm !== MT.warmT) {
    MT.warm += (MT.warmT - MT.warm) * 0.07;
    if (Math.abs(MT.warmT - MT.warm) < 0.01) MT.warm = MT.warmT;
    act = true;
  }
  drawAll();
  if (act) requestAnimationFrame(loop);
  else MT.live = false;
}

function wake() {
  if (RM) {
    LT.x = LT.tx;
    LT.y = LT.ty;
    MT.warm = MT.warmT;
    drawAll();
    return;
  }
  if (!MT.live) {
    MT.live = true;
    requestAnimationFrame(loop);
  }
}

function start() {
  if (started) return;
  started = true;
  RM = matchMedia("(prefers-reduced-motion: reduce)").matches;
  readTint();
  addEventListener("themechange", () => {
    readTint();
    if (!MT.live) drawAll();
  });
  const o = lightHome();
  LT.x = LT.tx = o.x;
  LT.y = LT.ty = o.y;
  addEventListener(
    "pointermove",
    (e) => {
      if (RM || e.pointerType === "touch") return;
      const h = lightHome();
      LT.tx = h.x + (e.clientX - h.x) * 0.3;
      LT.ty = h.y + (e.clientY - h.y) * 0.3;
      wake();
    },
    { passive: true },
  );
  document.documentElement.addEventListener("pointerleave", () => {
    const h = lightHome();
    LT.tx = h.x;
    LT.ty = h.y;
    wake();
  });
  let raf = 0;
  addEventListener(
    "scroll",
    () => {
      if (!raf)
        raf = requestAnimationFrame(() => {
          raf = 0;
          if (!MT.live) drawAll();
        });
    },
    { passive: true },
  );
  ro = new ResizeObserver(() => {
    if (!MT.live) drawAll();
  });
}

export function registerMetal(cv: HTMLCanvasElement) {
  start();
  canvases.add(cv);
  ro?.observe(cv);
  requestAnimationFrame(() => draw(cv));
  return () => {
    canvases.delete(cv);
    ro?.unobserve(cv);
  };
}

/** Warm the paint toward orange (Performance) or back to steel. */
export function setWarm(on: boolean) {
  MT.warmT = on ? 1 : 0;
  if (started) wake();
  else MT.warm = MT.warmT;
}
