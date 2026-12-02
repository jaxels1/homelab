import { BEAMS, MODES, isHex, normalizeAppearance, type Appearance } from "@/lib/theme";
import type { WidgetItem } from "@/lib/types";
import { loadConfig, saveConfig } from "@/server/config";
import { badRequest } from "@/server/errors";
import { readJson, route } from "@/server/http";

export const dynamic = "force-dynamic";

export const GET = route(async () => {
  const cfg = await loadConfig();
  return { ...cfg.prefs, onboarded: cfg.onboarded };
});

const SIZES = new Set(["s", "m", "l"]);

/** Save the home screen layout, the starting preset, or mark setup as finished. */
export const PUT = route(async (req) => {
  const b = await readJson<{ layout?: WidgetItem[] | null; preset?: string; onboarded?: boolean; appearance?: Partial<Appearance> }>(req);
  if (b.appearance !== undefined) {
    if (b.appearance.accent !== undefined && !isHex(b.appearance.accent)) throw badRequest("Pick a color as #rrggbb.");
    if (b.appearance.beam !== undefined && !BEAMS.some((x) => x.id === b.appearance?.beam)) throw badRequest("Unknown background light.");
    if (b.appearance.mode !== undefined && !MODES.some((x) => x.id === b.appearance?.mode)) throw badRequest("Unknown theme.");
  }
  if (b.layout) {
    if (!Array.isArray(b.layout) || b.layout.length > 60) throw badRequest("That layout has too many widgets.");
    for (const w of b.layout) {
      if (typeof w?.id !== "string" || typeof w?.type !== "string" || !SIZES.has(w.size) || w.id.length > 40 || w.type.length > 40)
        throw badRequest("That layout has a widget the server doesn't understand.");
    }
  }
  if (b.preset !== undefined && !/^[a-z-]{1,30}$/.test(b.preset)) throw badRequest("Unknown preset.");
  const cfg = await saveConfig((c) => {
    if (b.layout !== undefined) c.prefs.layout = b.layout ? b.layout.map(({ id, type, size }) => ({ id, type, size })) : null;
    if (b.preset !== undefined) c.prefs.preset = b.preset;
    if (b.onboarded !== undefined) c.onboarded = !!b.onboarded;
    if (b.appearance !== undefined) c.prefs.appearance = normalizeAppearance({ ...c.prefs.appearance, ...b.appearance });
  });
  return { ...cfg.prefs, onboarded: cfg.onboarded };
});
