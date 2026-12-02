/** Appearance: one accent color drives every warm surface (buttons, focus, charts, the insight card, Performance glow). */

export type Beam = "neutral" | "accent" | "off";
export type ThemeMode = "dark" | "light" | "system";

export interface Appearance {
  /** `#rrggbb` */
  accent: string;
  /** The diagonal light behind the page: plain steel, tinted with the accent, or none. */
  beam: Beam;
  mode: ThemeMode;
}

export interface AccentPreset {
  id: string;
  name: string;
  hex: string;
  /** Hand-tuned highlight and deep shades. Without them they're worked out from the hex. */
  hi?: string;
  ember?: string;
  /** Darker version for light mode. */
  light?: string;
}

export const ACCENTS: AccentPreset[] = [
  { id: "ember", name: "Ember", hex: "#f08a2c", hi: "#f59a45", ember: "#e2551b", light: "#d46600" },
  { id: "amber", name: "Amber", hex: "#e8b13c" },
  { id: "lime", name: "Lime", hex: "#a5cf4c" },
  { id: "teal", name: "Teal", hex: "#38c2ae" },
  { id: "sky", name: "Sky", hex: "#52a8f4" },
  { id: "violet", name: "Violet", hex: "#a487f4" },
  { id: "steel", name: "Steel", hex: "#c9ced6" },
];

export const BEAMS: { id: Beam; name: string; desc: string }[] = [
  { id: "neutral", name: "Steel", desc: "A cool grey light, the accent stays on controls." },
  { id: "accent", name: "Tinted", desc: "The light behind the page takes on the accent." },
  { id: "off", name: "Off", desc: "Plain dark ground, no light or grain." },
];

export const MODES: { id: ThemeMode; name: string; desc: string }[] = [
  { id: "dark", name: "Dark", desc: "Graphite and flake metal." },
  { id: "light", name: "Light", desc: "Brushed aluminium on a pale ground." },
  { id: "system", name: "Match this device", desc: "Follows the light or dark setting of each screen it's opened on." },
];

export const DEFAULT_APPEARANCE: Appearance = { accent: ACCENTS[0].hex, beam: "neutral", mode: "dark" };

const HEX = /^#[0-9a-f]{6}$/i;
export const isHex = (s: unknown): s is string => typeof s === "string" && HEX.test(s);

export function normalizeAppearance(a: Partial<Appearance> | undefined | null): Appearance {
  return {
    accent: isHex(a?.accent) ? a.accent.toLowerCase() : DEFAULT_APPEARANCE.accent,
    beam: a?.beam === "accent" || a?.beam === "off" ? a.beam : "neutral",
    mode: a?.mode === "light" || a?.mode === "system" ? a.mode : "dark",
  };
}

type RGB = [number, number, number];

export function hexToRgb(h: string): RGB {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const toHex = ([r, g, b]: RGB) => "#" + [r, g, b].map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("");

function rgbToHsl([r, g, b]: RGB): RGB {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}

function hslToRgb([h, s, l]: RGB): RGB {
  h = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
}

function luminance([r, g, b]: RGB) {
  const f = (v: number) => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

export const contrast = (a: string, b: string) => {
  const x = luminance(hexToRgb(a));
  const y = luminance(hexToRgb(b));
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

const DARK_TEXT = "#18191b";
const GROUND = "#0b0b0c";
const LIGHT_CARD = "#f4f4f6";

/** True when an accent would be hard to see on the dark ground (below 3:1, the bar for UI parts). */
export const tooDark = (hex: string) => contrast(hex, GROUND) < 3;

const textOn = (hex: string) => (contrast(hex, DARK_TEXT) >= contrast(hex, "#ffffff") ? DARK_TEXT : "#ffffff");

/** The accent for light mode: the same hue, darkened until it reads on a pale card (3:1 or better). */
export function lightAccent(hex: string): string {
  const preset = ACCENTS.find((p) => p.hex === hex);
  if (preset?.light) return preset.light;
  const [h, s, l0] = rgbToHsl(hexToRgb(hex));
  let l = l0;
  let out = hex;
  while (contrast(out, LIGHT_CARD) < 3.2 && l > 0.05) {
    l -= 0.02;
    out = toHex(hslToRgb([h, Math.min(1, s * 1.05), l]));
  }
  return out;
}

/** Every CSS variable that depends on the accent, for both modes. Set on <html>; the stylesheet picks the set for the mode. */
export function themeVars(a: Appearance): Record<string, string> {
  const preset = ACCENTS.find((p) => p.hex === a.accent);
  const [h, s, l] = rgbToHsl(hexToRgb(a.accent));
  const hi = preset?.hi ?? toHex(hslToRgb([h + 4, s, Math.min(0.9, l + 0.07)]));
  const ember = preset?.ember ?? toHex(hslToRgb([h - 14, Math.min(1, s + 0.08), l * 0.8]));
  const la = lightAccent(a.accent);
  const [lh, ls, ll] = rgbToHsl(hexToRgb(la));
  return {
    "--a": a.accent,
    "--a-rgb": hexToRgb(a.accent).join(", "),
    "--a-hi": hi,
    "--a-ember": ember,
    "--a-ember-rgb": hexToRgb(ember).join(", "),
    "--a-on": textOn(a.accent),
    "--al": la,
    "--al-rgb": hexToRgb(la).join(", "),
    "--al-hi": toHex(hslToRgb([lh + 4, ls, Math.min(0.9, ll + 0.06)])),
    "--al-on": textOn(la),
  };
}

/** Script for <head>: settles "match this device" before the first paint. */
export const MODE_SCRIPT = `(function(){var d=document.documentElement;if(d.dataset.theme==="system"){d.dataset.mode=matchMedia("(prefers-color-scheme: light)").matches?"light":"dark"}})()`;

export function resolveMode(mode: ThemeMode): "dark" | "light" {
  if (mode !== "system") return mode;
  return typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

/** Apply in the browser at once, and tell the canvases (beam, metal) to repaint. */
export function applyAppearance(a: Appearance) {
  const root = document.documentElement;
  for (const [k, v] of Object.entries(themeVars(a))) root.style.setProperty(k, v);
  root.dataset.beam = a.beam;
  root.dataset.theme = a.mode;
  root.dataset.mode = resolveMode(a.mode);
  dispatchEvent(new Event("themechange"));
}

/** Keep "match this device" in step when the OS switches between light and dark. Returns a cleanup. */
export function watchSystemMode(): () => void {
  const mq = matchMedia("(prefers-color-scheme: light)");
  const on = () => {
    const root = document.documentElement;
    if (root.dataset.theme !== "system") return;
    root.dataset.mode = mq.matches ? "light" : "dark";
    dispatchEvent(new Event("themechange"));
  };
  mq.addEventListener("change", on);
  return () => mq.removeEventListener("change", on);
}

export const isLight = () => document.documentElement.dataset.mode === "light";

/** Read the live accent back from CSS, for canvas code. */
export function liveAccent(): RGB {
  const v = getComputedStyle(document.documentElement).getPropertyValue("--accent-rgb");
  const p = v.split(",").map((x) => Number(x.trim()));
  return p.length === 3 && p.every(Number.isFinite) ? (p as RGB) : [240, 138, 44];
}