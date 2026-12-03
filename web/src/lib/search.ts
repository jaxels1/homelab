/**
 * Search match: every typed word must start a word in the item, so "adminer" finds Adminer and not every name
 * that happens to contain those letters in order. Earlier words in the name rank higher.
 */
export function matchWords(value: string, search: string): number {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9.]+/g, " ");
  const words = norm(search).split(" ").filter(Boolean);
  if (!words.length) return 1;
  const hay = ` ${norm(value)}`;
  let score = 1;
  const squeezed = hay.replace(/ /g, "");
  for (const w of words) {
    const at = hay.indexOf(` ${w}`);
    if (at >= 0) score -= at / 2000;
    // "pihole" for Pi-hole, "homeassistant" for Home Assistant: a run of letters with the spaces taken out.
    else if (w.length >= 4 && squeezed.includes(w)) score -= 0.5;
    else return 0;
  }
  return Math.max(0.01, score);
}
