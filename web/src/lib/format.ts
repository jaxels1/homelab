/** Formatting for people: binary sizes, bit rates, durations and relative times. */

const UNITS = ["B", "KB", "MB", "GB", "TB", "PB"];

export function bytes(n: number, digits?: number): string {
  if (!Number.isFinite(n) || n <= 0) return "0 B";
  const i = Math.min(UNITS.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  const v = n / 1024 ** i;
  const d = digits ?? (v >= 100 || i === 0 ? 0 : v >= 10 ? 1 : 1);
  return `${v.toFixed(d).replace(/\.0$/, "")} ${UNITS[i]}`;
}

/** Disk capacity the way it's printed on the label: decimal units, so a 500 GB disk reads 500 GB. */
export function diskSize(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "0 B";
  const i = Math.min(UNITS.length - 1, Math.floor(Math.log10(n) / 3));
  const v = n / 1000 ** i;
  return `${v >= 100 ? Math.round(v) : v.toFixed(1).replace(/\.0$/, "")} ${UNITS[i]}`;
}

/** Bytes/s to a bit rate. */
export function rate(bps: number): { value: string; unit: string } {
  const bits = Math.max(0, bps) * 8;
  if (bits >= 1e9) return { value: (bits / 1e9).toFixed(2), unit: "Gbit/s" };
  if (bits >= 1e6) return { value: (bits / 1e6).toFixed(bits >= 1e8 ? 0 : 1), unit: "Mbit/s" };
  if (bits >= 1e3) return { value: (bits / 1e3).toFixed(0), unit: "kbit/s" };
  return { value: bits.toFixed(0), unit: "bit/s" };
}
export const rateText = (bps: number) => {
  const r = rate(bps);
  return `${r.value} ${r.unit}`;
};

export const pct = (v: number, digits = 0) => `${(Math.max(0, v) * 100).toFixed(digits)}%`;

export function duration(sec: number): string {
  if (!sec || sec < 0) return "0 min";
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d > 0) return h ? `${d} day${d === 1 ? "" : "s"}, ${h} h` : `${d} day${d === 1 ? "" : "s"}`;
  if (h > 0) return m ? `${h} h ${m} min` : `${h} h`;
  return `${Math.max(1, m)} min`;
}

export function ago(ts: number, now = Date.now() / 1000): string {
  const s = Math.max(0, now - ts);
  if (s < 45) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  const d = new Date(ts * 1000);
  const today = new Date(now * 1000);
  const hm = d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  if (d.toDateString() === today.toDateString()) return `today, ${hm}`;
  const y = new Date(today);
  y.setDate(today.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return `yesterday, ${hm}`;
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short" }) + `, ${hm}`;
}

export const clock = (ts: number) => new Date(ts * 1000).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });

export const gb = (mb: number) => (mb >= 1024 ? `${(mb / 1024).toFixed(mb % 1024 ? 1 : 0)} GB` : `${mb} MB`);

export function greeting(d = new Date()): string {
  const h = d.getHours();
  if (h < 5) return "Up late";
  if (h < 12) return "Good morning";
  if (h < 18) return "Good afternoon";
  return "Good evening";
}

export const plural = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;

/** "a", "a and b", "a, b and c" */
export const andList = (items: string[]) => (items.length < 2 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);

/** How long a job ran, in words: seconds for short jobs, minutes and hours after that. */
export function took(sec: number): string {
  if (sec < 2) return "a second";
  if (sec < 60) return `${Math.round(sec)} seconds`;
  return duration(sec);
}
