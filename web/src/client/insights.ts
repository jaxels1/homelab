import type { Overview } from "@/lib/types";
import { bytes, pct, plural } from "@/lib/format";

export interface Insight {
  id: string;
  text: string;
  /** `focus` scrolls to an element with that id once the machine's details are open. */
  action?: { label: string; href?: string; task?: string; guest?: string; focus?: string };
}

/** One suggestion at a time, worked out from what the lab is doing right now. Most urgent first. */
export function insights(ov: Overview): Insight[] {
  const out: Insight[] = [];
  for (const d of ov.disks) {
    if (d.health === "warning" || d.health === "failed") {
      const pool = ov.pools.find((p) => p.atRisk && p.node === d.node);
      out.push({
        id: `disk:${d.dev}`,
        text: `${d.dev.replace("/dev/", "")} on ${d.node} ${d.health === "failed" ? "has failed" : "may fail soon"}. ${pool ? `Move what's on ${pool.name} to another pool, then replace the disk.` : "Replace it before it takes data with it."}`,
        action: { label: "See disk health", href: "/storage" },
      });
    }
  }
  const backups = ov.tasks.filter((t) => t.type === "vzdump" && t.status !== "running").sort((a, b) => b.start - a.start);
  let failed = 0;
  for (const t of backups) {
    if (t.status === "error") failed++;
    else break;
  }
  if (failed > 0)
    out.push({
      id: "backups",
      text: failed === 1 ? "Last night's backup failed. The log says which machine and why." : `Backups have failed ${failed} nights running. Nothing new has been saved since the last good one.`,
      action: { label: "Open the log", task: backups[0].id },
    });
  for (const p of ov.pools) {
    const u = p.total ? p.used / p.total : 0;
    if (u > 0.85) out.push({ id: `pool:${p.id}`, text: `${p.name} on ${p.node} is ${pct(u)} full, ${bytes(p.total - p.used)} left. Snapshots and backups stop when it fills.`, action: { label: "Open storage", href: "/storage" } });
  }
  for (const n of ov.nodes) {
    if (!n.online) out.push({ id: `node:${n.name}`, text: `${n.name} isn't answering. Its machines are unreachable until it's back.` });
    else if (n.memTotal && n.memUsed / n.memTotal > 0.9) out.push({ id: `mem:${n.name}`, text: `${n.name} is using ${pct(n.memUsed / n.memTotal)} of its memory. Starting another machine may fail.`, action: { label: "See machines", href: "/machines" } });
  }
  const bare = (ov.unprotected ?? []).map((id) => ov.guests.find((g) => g.id === id)).filter((g) => !!g);
  if (bare.length)
    out.push({
      id: "nobackup",
      text:
        bare.length === 1
          ? `${bare[0].name} isn't in any nightly backup. If its disk fails, what's inside is gone.`
          : `${bare[0].name} and ${plural(bare.length - 1, "other app")} aren't in any nightly backup. Switch it on in each app's details.`,
      action: { label: `Back up ${bare[0].name} nightly`, guest: bare[0].id, focus: "guest-backups" },
    });
  const stuck = ov.guests.filter((g) => g.onboot && g.status === "stopped" && !g.template);
  if (stuck.length)
    out.push({
      id: "onboot",
      text: `${stuck.map((g) => g.name).join(", ")} ${stuck.length === 1 ? "is" : "are"} set to start with the host but ${stuck.length === 1 ? "is" : "are"} stopped right now.`,
      action: { label: `Open ${stuck[0].name}`, guest: stuck[0].id },
    });
  const idle = ov.guests.filter((g) => g.status === "running" && g.cores >= 4 && g.cpu < 0.05);
  if (idle[0]) out.push({ id: `idle:${idle[0].id}`, text: `${idle[0].name} holds ${idle[0].cores} cores but is using ${pct(idle[0].cpu)} of them. Two would be plenty and leave room for others.`, action: { label: `Adjust ${idle[0].name}`, guest: idle[0].id } });
  const upd = ov.updates.reduce((s, u) => s + u.count, 0);
  if (upd > 0) {
    const pve = ov.updates.find((u) => u.pve)?.pve;
    out.push({ id: "updates", text: `${plural(upd, "update")} ready${pve ? `, including Proxmox VE ${pve}` : ""}. Install them from the Proxmox web interface when nothing important is running.` });
  }
  if (ov.profile === "performance") {
    const cpu = ov.nodes[0]?.cpu ?? 0;
    out.push({ id: "perf", text: `Performance is on and the CPU is at ${pct(cpu)}. Quiet handles anything under about 40% and saves power around the clock.` });
  }
  if (!out.length) {
    const run = ov.guests.filter((g) => g.status === "running").length;
    // Only mention backups when there's one to speak of: a node that never backed up shouldn't hear it "went through".
    const last = backups[0]?.status === "ok";
    out.push({ id: "calm", text: last ? `All quiet. ${plural(run, "machine")} running, every disk healthy and the last backup went through.` : `All quiet. ${plural(run, "machine")} running and every disk healthy.` });
  }
  return out;
}
