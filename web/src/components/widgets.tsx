"use client";

import {
  ArrowUpRight,
  Cable,
  Check,
  Cpu,
  Database,
  Download,
  ExternalLink,
  Gauge,
  HardDrive,
  History,
  LayoutGrid,
  Lightbulb,
  ListChecks,
  MemoryStick,
  MoreHorizontal,
  Network,
  Plus,
  Power,
  RotateCw,
  ScrollText,
  Server,
  Thermometer,
  TriangleAlert,
  Activity as ActivityIcon,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api } from "@/client/api";
import { GuestGlyph } from "@/client/icons";
import { insights } from "@/client/insights";
import { guestKind, isApp, useLive } from "@/client/store";
import { ago, bytes, clock, diskSize, duration, pct, plural, took, rate, rateText } from "@/lib/format";
import type { Capabilities, Guest, RrdPoint, WidgetSize } from "@/lib/types";
import { STATUS_TEXT } from "./guest";
import { Menu, Meter, useMenu } from "./ui";

export interface WidgetDef {
  name: string;
  icon: LucideIcon;
  sizes: WidgetSize[];
  size: WidgetSize;
  desc: string;
  metal?: boolean;
  bare?: boolean;
  needs?: keyof Capabilities;
  Body: (p: { size: WidgetSize }) => ReactNode;
}

/* ---------- small pieces ---------- */

/** Samples a wide sparkline shows. */
const KEEP_W = 60;

function sparkPath(arr: number[], max: number, w: number, h: number) {
  if (arr.length < 2) return "";
  return arr.map((v, i) => `${i ? "L" : "M"}${((i / (arr.length - 1)) * w).toFixed(1)} ${(h - 2 - (Math.min(v, max) / (max || 1)) * (h - 4)).toFixed(1)}`).join(" ");
}

function smooth(P: [number, number][]) {
  if (!P.length) return "";
  let d = `M${P[0][0].toFixed(1)} ${P[0][1].toFixed(1)}`;
  for (let i = 0; i < P.length - 1; i++) {
    const p0 = P[i - 1] || P[i];
    const p1 = P[i];
    const p2 = P[i + 1];
    const p3 = P[i + 2] || p2;
    d += ` C${(p1[0] + (p2[0] - p0[0]) / 6).toFixed(1)} ${(p1[1] + (p2[1] - p0[1]) / 6).toFixed(1)} ${(p2[0] - (p3[0] - p1[0]) / 6).toFixed(1)} ${(p2[1] - (p3[1] - p1[1]) / 6).toFixed(1)} ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
  }
  return d;
}

function Head({ icon: I, children, link }: { icon: LucideIcon; children: ReactNode; link?: { href: string; label: string } }) {
  return (
    <div className="wh">
      <I size={15} strokeWidth={1.75} />
      <span>{children}</span>
      {link && (
        <Link href={link.href}>
          {link.label}
          <ArrowUpRight size={13} />
        </Link>
      )}
    </div>
  );
}

function Skeleton() {
  return <div className="big muted">–</div>;
}

const useOv = () => useLive((s) => s.overview);

/* ---------- host gauges ---------- */

function CpuW({ size }: { size: WidgetSize }) {
  const ov = useOv();
  const hist = useLive((s) => s.cpuHist);
  if (!ov) return <Skeleton />;
  const nodes = ov.nodes.filter((n) => n.online);
  const cores = nodes.reduce((s, n) => s + n.cores, 0);
  const load = cores ? nodes.reduce((s, n) => s + n.cpu * n.cores, 0) / cores : 0;
  const clocks = nodes.flatMap((n) => n.coreClocks ?? []);
  const ghz = clocks.length ? clocks.reduce((a, b) => a + b, 0) / clocks.length : undefined;
  return (
    <>
      <Head icon={Cpu}>CPU</Head>
      <div className="big">{ghz !== undefined ? `${ghz.toFixed(1)} GHz` : pct(load)}</div>
      <div className="sub">
        {ghz !== undefined ? `${pct(load)} load across ${cores} cores` : `load across ${cores} cores on ${nodes.length === 1 ? nodes[0].name : `${nodes.length} nodes`}`}
      </div>
      {size === "s" ? (
        <svg className="spark" viewBox="0 0 80 24" preserveAspectRatio="none" aria-hidden="true">
          <path d={sparkPath(hist.slice(-30), Math.max(0.3, ...hist.slice(-30)), 80, 24)} />
        </svg>
      ) : (
        <svg className="spark2 cpu" viewBox="0 0 120 36" preserveAspectRatio="none" aria-hidden="true">
          <path className="s-ink" d={sparkPath(hist.slice(-KEEP_W), Math.max(0.3, ...hist.slice(-KEEP_W)), 120, 36)} />
        </svg>
      )}
    </>
  );
}

function MemoryW() {
  const ov = useOv();
  if (!ov) return <Skeleton />;
  const nodes = ov.nodes.filter((n) => n.online);
  const used = nodes.reduce((s, n) => s + n.memUsed, 0);
  const total = nodes.reduce((s, n) => s + n.memTotal, 0);
  const top = ov.guests.filter((g) => g.status === "running").sort((a, b) => b.mem - a.mem).slice(0, 4);
  return (
    <>
      <Head icon={MemoryStick}>Memory</Head>
      <div className="big">
        {bytes(used)} <small>in use</small>
      </div>
      <div className="sub">
        of {bytes(total)}, {bytes(total - used)} free
      </div>
      <Meter value={total ? used / total : 0} tone={total && used / total > 0.9 ? "bad" : undefined} />
      <div className="only-m mrows">
        {top.map((g) => (
          <span key={g.id}>
            {g.name} {bytes(g.mem)}
          </span>
        ))}
      </div>
    </>
  );
}

function StorageW({ size }: { size: WidgetSize }) {
  const ov = useOv();
  if (!ov) return <Skeleton />;
  const seen = new Set<string>();
  const pools = ov.pools.filter((p) => {
    const k = p.shared ? p.name : p.id;
    if (seen.has(k) || !p.active || !p.total) return false;
    seen.add(k);
    return true;
  });
  const used = pools.reduce((s, p) => s + p.used, 0);
  const total = pools.reduce((s, p) => s + p.total, 0);
  const shown = size === "s" ? [...pools].sort((a, b) => Number(!!b.atRisk) - Number(!!a.atRisk) || b.used / b.total - a.used / a.total).slice(0, 2) : pools.slice(0, 5);
  return (
    <>
      <Head icon={Database}>Storage</Head>
      <div className="big">{bytes(used)}</div>
      <div className="sub">
        used of {bytes(total)} in {pools.length} pools
      </div>
      <div className="pools">
        {shown.map((p) => (
          <div key={p.id}>
            {p.name}
            {ov.nodes.length > 1 ? ` on ${p.node}` : ""}, {pct(p.used / p.total)}
            {p.atRisk ? ", disk failing" : ""}
            <Meter value={p.used / p.total} tone={p.atRisk || p.used / p.total > 0.9 ? "bad" : undefined} />
          </div>
        ))}
      </div>
    </>
  );
}

function NetworkW() {
  const ov = useOv();
  const inH = useLive((s) => s.netInHist);
  const outH = useLive((s) => s.netOutHist);
  if (!ov) return <Skeleton />;
  const nodes = ov.nodes.filter((n) => n.online);
  const down = rate(nodes.reduce((s, n) => s + n.netIn, 0));
  const up = nodes.reduce((s, n) => s + n.netOut, 0);
  const max = Math.max(1, ...inH.slice(-30), ...outH.slice(-30));
  return (
    <>
      <Head icon={Network}>Network</Head>
      <div className="big">
        {down.value} <small>{down.unit} in</small>
      </div>
      <div className="sub">{rateText(up)} out, all nodes</div>
      <svg className="spark2" viewBox="0 0 120 36" preserveAspectRatio="none" aria-hidden="true">
        <path className="s-ink" d={sparkPath(inH.slice(-30), max, 120, 36)} />
        <path className="s-acc" d={sparkPath(outH.slice(-30), max, 120, 36)} />
      </svg>
    </>
  );
}

/** CPU load over the last hour, with power at the wall when the host reports it. Hover reads any minute. */
function LoadW() {
  const ov = useOv();
  const node = ov?.nodes.find((n) => n.online)?.name;
  const [pts, setPts] = useState<RrdPoint[]>([]);
  const [hov, setHov] = useState<number | null>(null);
  const plot = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!node) return;
    let live = true;
    const load = () =>
      api<RrdPoint[]>(`/api/history?node=${encodeURIComponent(node)}&tf=hour`)
        .then((p) => live && setPts(p.filter((x) => Number.isFinite(x.cpu))))
        .catch(() => {});
    load();
    const t = setInterval(load, 30000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [node]);
  const hasPower = pts.some((p) => p.powerW !== undefined);
  const maxP = Math.max(20, ...pts.map((p) => p.powerW ?? 0)) * 1.15;
  const yl = (v: number) => 112 - Math.min(1, v) * 96;
  const yp = (v: number) => 112 - (v / maxP) * 96;
  const N = pts.length;
  const l1 = N > 1 ? smooth(pts.map((p, i) => [(i / (N - 1)) * 360, yl(p.cpu)])) : "";
  const l2 = N > 1 && hasPower ? smooth(pts.map((p, i) => [(i / (N - 1)) * 360, yp(p.powerW ?? 0)])) : "";
  const cur = ov?.nodes.find((n) => n.name === node);
  const h = hov !== null ? pts[hov] : undefined;
  const x = hov !== null && N > 1 ? (hov / (N - 1)) * 100 : 0;
  const move = (clientX: number) => {
    const r = plot.current?.getBoundingClientRect();
    if (!r || N < 2) return;
    setHov(Math.max(0, Math.min(N - 1, Math.round(((clientX - r.left) / r.width) * (N - 1)))));
  };
  return (
    <>
      <div className="chd">
        <div>
          <Head icon={hasPower ? ActivityIcon : Gauge}>{hasPower ? "Power at the wall" : `CPU load on ${node ?? "the host"}`}</Head>
          <div className="big">{hasPower ? `${Math.round(cur?.powerW ?? 0)} W` : pct(cur?.cpu ?? 0)}</div>
        </div>
        <div className="leg">
          <span>
            <i className="k1" />
            CPU load
          </span>
          {hasPower && (
            <span>
              <i className="k2" />
              Power
            </span>
          )}
          <span className="pill">Last hour</span>
        </div>
      </div>
      <div
        className="plot"
        ref={plot}
        onPointerMove={(e) => move(e.clientX)}
        onPointerDown={(e) => move(e.clientX)}
        onPointerLeave={() => setHov(null)}
        role="img"
        aria-label={`CPU load over the last hour${hasPower ? " and power draw" : ""}`}
      >
        <svg viewBox="0 0 360 120" preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient id="gL" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" style={{ stopColor: "var(--ink)" }} stopOpacity=".16" />
              <stop offset="1" style={{ stopColor: "var(--ink)" }} stopOpacity="0" />
            </linearGradient>
            <linearGradient id="gP" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" style={{ stopColor: "var(--accent)" }} stopOpacity=".16" />
              <stop offset="1" style={{ stopColor: "var(--accent)" }} stopOpacity="0" />
            </linearGradient>
          </defs>
          <g className="gl">
            {[20, 50, 80, 110].map((y) => (
              <line key={y} x1="0" y1={y} x2="360" y2={y} />
            ))}
          </g>
          {l1 && <path d={`${l1} L360 120 L0 120 Z`} fill="url(#gL)" />}
          {l2 && <path d={`${l2} L360 120 L0 120 Z`} fill="url(#gP)" />}
          {l1 && <path className="l1" d={l1} />}
          {l2 && <path className="l2" d={l2} />}
        </svg>
        {h && (
          <>
            <i className="gd" style={{ left: `${x}%` }} />
            <i className="mk" style={{ left: `${x}%`, top: `${((hasPower ? yp(h.powerW ?? 0) : yl(h.cpu)) / 120) * 100}%` }} />
            <div className="tt" style={{ left: `${Math.max(12, Math.min(88, x))}%` }}>
              <b>{hasPower ? `${(h.powerW ?? 0).toFixed(1)} W` : pct(h.cpu)}</b>
              {hasPower ? `${pct(h.cpu)} load, ` : ""}
              {clock(h.t)}
            </div>
          </>
        )}
      </div>
    </>
  );
}

function CoresW() {
  const ov = useOv();
  const n = ov?.nodes.find((x) => x.coreClocks?.length);
  if (!n?.coreClocks) return <Skeleton />;
  const perf = ov?.profile === "performance";
  const c = n.coreClocks;
  const avg = c.reduce((a, b) => a + b, 0) / c.length;
  const hi = c.indexOf(Math.max(...c));
  return (
    <>
      <Head icon={Gauge}>Cores on {n.name}</Head>
      <div className="big" style={{ marginTop: 0, paddingTop: 6 }}>
        {avg.toFixed(1)} GHz
      </div>
      <div className="trks">
        {c.map((v, i) => (
          <div key={i} className="trk" title={`Core ${i}, ${v.toFixed(1)} GHz`}>
            <i className={`fl${!perf && i === hi ? " hot" : ""}`} style={{ transform: `scaleY(${Math.max(0.06, (v - 0.6) / 3.6)})` }} />
          </div>
        ))}
      </div>
      <div className="tl">
        {c.map((_, i) => (
          <span key={i}>{i}</span>
        ))}
      </div>
    </>
  );
}

function TempsW() {
  const ov = useOv();
  if (!ov) return <Skeleton />;
  const n = ov.nodes.find((x) => x.tempC !== undefined);
  const disks = ov.disks.filter((d) => d.tempC !== undefined && (!n || d.node === n.name)).slice(0, 3);
  return (
    <>
      <Head icon={Thermometer}>Temperatures</Head>
      <div className="trows">
        {n?.tempC !== undefined && (
          <div className="trow">
            <span>CPU package</span>
            <Meter value={n.tempC / 95} tone={n.tempC > 80 ? "bad" : undefined} />
            <b>{Math.round(n.tempC)} °C</b>
          </div>
        )}
        {disks.map((d) => (
          <div className="trow" key={d.dev}>
            <span>
              {d.kind.toUpperCase()}, {d.dev.replace("/dev/", "")}
            </span>
            <Meter value={(d.tempC ?? 0) / 70} tone={(d.tempC ?? 0) > 55 ? "bad" : undefined} />
            <b>{Math.round(d.tempC ?? 0)} °C</b>
          </div>
        ))}
      </div>
      {n?.fanRpm !== undefined && <div className="sub" style={{ marginTop: 12 }}>Fan at {Math.round(n.fanRpm).toLocaleString()} rpm</div>}
    </>
  );
}

function NodesW() {
  const ov = useOv();
  if (!ov) return <Skeleton />;
  return (
    <>
      <Head icon={Server}>Nodes</Head>
      <div className="nodes">
        {ov.nodes.map((n) => (
          <div className="noderow" key={n.name}>
            <div>
              <b style={{ display: "flex", alignItems: "center", gap: 7 }}>
                <i className={`sd ${n.online ? "running" : "bad"}`} />
                {n.name}
              </b>
              {n.online ? `Up ${duration(n.uptime)}` : "Offline"}
            </div>
            <div>
              CPU {pct(n.cpu)}
              <Meter value={n.cpu} />
            </div>
            <div>
              Memory {pct(n.memTotal ? n.memUsed / n.memTotal : 0)}
              <Meter value={n.memTotal ? n.memUsed / n.memTotal : 0} tone={n.memTotal && n.memUsed / n.memTotal > 0.9 ? "bad" : undefined} />
            </div>
            <div className="hide-m">
              Root disk {pct(n.rootTotal ? n.rootUsed / n.rootTotal : 0)}
              <Meter value={n.rootTotal ? n.rootUsed / n.rootTotal : 0} />
            </div>
            <div className="hide-m" style={{ textAlign: "right", whiteSpace: "nowrap" }}>
              {rateText(n.netIn)} in
              <br />
              {rateText(n.netOut)} out
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

/* ---------- lab state ---------- */

function InsightW() {
  const ov = useOv();
  const router = useRouter();
  const [i, setI] = useState(0);
  const list = useMemo(() => (ov ? insights(ov) : []), [ov]);
  if (!list.length) return null;
  const cur = list[i % list.length];
  const a = cur.action;
  const go = () => {
    if (!a) return;
    if (a.href) router.push(a.href);
    if (a.task) useLive.getState().openActivity(a.task);
    if (a.guest) openGuestAt(a.guest, a.focus);
  };
  return (
    <>
      <div className="ins">
        <span className="chip">Lab insight</span>
        <div className="pg" aria-hidden="true">
          {list.slice(0, 6).map((x, j) => (
            <i key={x.id} className={j === i % list.length ? "on" : undefined} />
          ))}
        </div>
        <p className="it fade" key={cur.id} aria-live="polite">
          {cur.text}
        </p>
        {a && (
          <button type="button" className="ins-act" onClick={go}>
            {a.label}
          </button>
        )}
      </div>
      {list.length > 1 && (
        <button className="nb" type="button" onClick={() => setI((x) => (x + 1) % list.length)} aria-label={`Next insight, ${(i % list.length) + 2 > list.length ? 1 : (i % list.length) + 2} of ${list.length}`}>
          <ArrowUpRight size={17} />
        </button>
      )}
    </>
  );
}

function TasksW({ size }: { size: WidgetSize }) {
  const tasks = useLive((s) => s.overview?.tasks);
  if (!tasks) return <Skeleton />;
  const list = tasks.slice(0, size === "l" ? 8 : 4);
  return (
    <>
      <Head icon={ListChecks}>Recent tasks</Head>
      <div className="rows">
        {list.map((t) => (
          <button className="row" type="button" key={t.id} onClick={() => useLive.getState().openActivity(t.id)}>
            <span className={`ic${t.status === "error" ? " bad" : t.status === "running" ? " acc" : ""}`}>
              {t.status === "error" ? <TriangleAlert size={14} /> : t.status === "running" ? <RotateCw size={14} className="spin" /> : <Check size={14} />}
            </span>
            <span className="tx">
              <span>{t.title}</span>
              <small>
                {t.status === "running" ? "Running now" : t.status === "error" ? `Failed ${ago(t.end ?? t.start)}` : `Done ${ago(t.end ?? t.start)}`}, {t.node}
              </small>
            </span>
            <span className={`v${t.status === "error" ? " bad" : ""}`}>{t.status === "error" ? "Failed" : t.status === "running" ? (t.progress !== undefined ? pct(t.progress) : "") : t.end ? took(t.end - t.start) : ""}</span>
          </button>
        ))}
        {!list.length && <p className="empty">Nothing has run yet.</p>}
      </div>
    </>
  );
}

/** Open a machine's details and, once its sections have loaded, scroll to one of them. */
function openGuestAt(guest: string, focus?: string) {
  useLive.getState().openGuest(guest);
  if (!focus) return;
  let tries = 0;
  const look = () => {
    const el = document.getElementById(focus);
    if (el) el.scrollIntoView({ block: "start", behavior: "smooth" });
    else if (tries++ < 20) setTimeout(look, 100);
  };
  setTimeout(look, 150);
}

function BackupsW() {
  const tasks = useLive((s) => s.overview?.tasks);
  // Where "switch on nightly backups" leads: an app with none first, else the first app, else any machine.
  const target = useLive((s) => {
    const ov = s.overview;
    const real = ov?.guests.filter((g) => !g.template) ?? [];
    return ov?.unprotected?.[0] ?? real.find((g) => g.app)?.id ?? real[0]?.id;
  });
  const now = useLive((s) => s.overview?.ts ?? 0);
  if (!tasks) return <Skeleton />;
  const vz = tasks.filter((t) => t.type === "vzdump");
  const day = (ts: number) => Math.floor((now - ts) / 86400);
  const cells = Array.from({ length: 35 }, (_, k) => {
    const d = 34 - k;
    const ts = vz.filter((t) => day(t.start) === d);
    const st = ts.some((t) => t.status === "error") ? "bad" : ts.some((t) => t.status === "running") ? "run" : ts.length ? "ok" : "";
    return { d, st, t: ts[0] };
  });
  const ok = cells.filter((c) => c.st === "ok").length;
  const bad = cells.filter((c) => c.st === "bad").length;
  const none = cells.filter((c) => !c.st).length;
  return (
    <>
      <Head icon={History}>Backups, 35 nights</Head>
      <div className="bgrid" role="img" aria-label={`${plural(ok, "night")} backed up, ${bad} failed, ${none} with no backup`}>
        {cells.map((c) => (
          <i key={c.d} className={c.st || undefined} title={`${c.d === 0 ? "Today" : c.d === 1 ? "Yesterday" : `${c.d} days ago`}: ${c.st === "ok" ? "backed up" : c.st === "bad" ? "failed" : c.st === "run" ? "running" : "no backup"}`} />
        ))}
      </div>
      {vz.length ? (
        <div className="sub" style={{ marginTop: 12 }}>
          {ok} {ok === 1 ? "night" : "nights"} backed up, {bad} failed{none ? `, ${none} with none` : ""}
        </div>
      ) : (
        <div className="sub" style={{ marginTop: 12 }}>
          Nothing has been backed up yet.{" "}
          {target && (
            <button type="button" className="linkbtn" onClick={() => openGuestAt(target, "guest-backups")}>
              Switch on nightly backups
            </button>
          )}
        </div>
      )}
    </>
  );
}

function DisksW({ size }: { size: WidgetSize }) {
  const disks = useLive((s) => s.overview?.disks);
  if (!disks) return <Skeleton />;
  const list = [...disks].sort((a, b) => Number(b.health !== "ok") - Number(a.health !== "ok")).slice(0, size === "s" ? 2 : 4);
  return (
    <>
      <Head icon={HardDrive} link={{ href: "/storage", label: "All disks" }}>
        Disk health
      </Head>
      <div className="rows">
        {list.map((d) => (
          <div className="drow" key={`${d.node}${d.dev}`}>
            <i className={`sd ${d.health === "ok" ? "running" : d.health === "unknown" ? "stopped" : "bad"}`} />
            <div className="dt">
              <b>
                {d.dev.replace("/dev/", "")}, {d.model}
              </b>
              <small>
                {d.kind.toUpperCase()}, {diskSize(d.size)}
                {d.wearout !== undefined ? `, ${100 - d.wearout}% worn` : ""}
                {d.note && d.health !== "ok" ? `. ${d.note}` : ""}
              </small>
            </div>
            <span className={`pill${d.health === "ok" ? "" : " bad"}`}>{d.health === "ok" ? "Healthy" : d.health === "unknown" ? "Unknown" : d.health === "failed" ? "Failed" : "Replace soon"}</span>
          </div>
        ))}
      </div>
    </>
  );
}

function UpdatesW() {
  const ov = useOv();
  const host = useLive((s) => s.status?.host);
  if (!ov) return <Skeleton />;
  const n = ov.updates.reduce((s, u) => s + u.count, 0);
  const pve = ov.updates.find((u) => u.pve)?.pve;
  return (
    <>
      <Head icon={Download}>Updates</Head>
      <div className="big">{n}</div>
      <div className="sub">{n ? `${pve ? `Proxmox VE ${pve} and ` : ""}package updates across ${ov.updates.filter((u) => u.count).length} node(s).` : "Everything is up to date."}</div>
      {n > 0 && host && (
        <a className="btn ghost sm" href={host} target="_blank" rel="noreferrer" style={{ marginTop: 12, alignSelf: "flex-start" }}>
          Install in Proxmox <ExternalLink size={13} />
        </a>
      )}
    </>
  );
}

/* ---------- apps and machines ---------- */

function AppTile({ g }: { g: Guest }) {
  const menu = useMenu();
  const busy = useLive((s) => !!s.busy[g.id]);
  const act = useLive((s) => s.guestAction);
  const open = useLive((s) => s.openGuest);
  const running = g.status === "running";
  const url = running ? g.app?.url : undefined;
  const sub = g.status === "installing" ? `Installing${g.progress !== undefined ? `, ${pct(g.progress)}` : ""}` : running ? (g.ip ?? `${guestKind(g)} ${g.vmid}`) : STATUS_TEXT[g.status];
  const inner = (
    <>
      <GuestGlyph g={g} />
      <span className="nm">
        {g.name}
        <small>{sub}</small>
      </span>
    </>
  );
  return (
    <div className={`t${running ? "" : " dim"}`}>
      {url ? (
        <a className="open" href={url} target="_blank" rel="noreferrer" title={`Open ${g.name}`}>
          {inner}
        </a>
      ) : (
        <button className="open" type="button" onClick={() => open(g.id)} title={`${g.name} details`}>
          {inner}
        </button>
      )}
      <i className={`sd ${g.status}`} title={STATUS_TEXT[g.status]} />
      <button className="iconbtn sm more" type="button" aria-label={`${g.name} actions`} aria-haspopup="menu" aria-expanded={!!menu.anchor} onClick={(e) => menu.open(e.currentTarget)}>
        <MoreHorizontal size={15} />
      </button>
      {g.status === "installing" && (
        <span className="prog">
          <i style={{ width: `${(g.progress ?? 0.05) * 100}%` }} />
        </span>
      )}
      {menu.anchor && (
        <Menu
          anchor={menu.anchor}
          onClose={menu.close}
          items={[
            ...(url ? [{ label: "Open", icon: <ExternalLink size={14} />, href: url }] : []),
            running
              ? { label: "Restart", icon: <RotateCw size={14} />, onSelect: () => act(g, "reboot"), disabled: busy }
              : { label: "Start", icon: <Power size={14} />, onSelect: () => act(g, "start"), disabled: busy || g.status !== "stopped" },
            ...(running ? [{ label: "Shut down", icon: <Power size={14} />, onSelect: () => act(g, "shutdown"), disabled: busy }] : []),
            { label: "", sep: true },
            { label: "Logs and details", icon: <ScrollText size={14} />, onSelect: () => open(g.id) },
          ]}
        />
      )}
    </div>
  );
}

function AppsW() {
  const guests = useLive((s) => s.overview?.guests);
  if (!guests) return <Skeleton />;
  const apps = guests.filter(isApp);
  return (
    <>
      <div className="ah">
        <Head icon={LayoutGrid}>Apps</Head>
        <Link className="btn ghost sm" href="/apps">
          <Plus size={14} />
          App store
        </Link>
      </div>
      {apps.length ? (
        <div className="tiles">
          {apps.map((g) => (
            <AppTile key={g.id} g={g} />
          ))}
        </div>
      ) : (
        <p className="empty">No apps yet. Install one from the app store, or give any machine an Open link from its details.</p>
      )}
    </>
  );
}

function MachinesW({ size }: { size: WidgetSize }) {
  const guests = useLive((s) => s.overview?.guests);
  const act = useLive((s) => s.guestAction);
  const busy = useLive((s) => s.busy);
  if (!guests) return <Skeleton />;
  const list = guests.filter((g) => !g.template).slice(0, size === "l" ? 12 : 6);
  const run = guests.filter((g) => g.status === "running").length;
  return (
    <>
      <Head icon={Server} link={{ href: "/machines", label: "Manage" }}>
        Machines, {run} of {guests.filter((g) => !g.template).length} running
      </Head>
      <div className="rows" style={{ display: size === "l" ? "grid" : "flex", gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))", columnGap: 24 }}>
        {list.map((g) => (
          <div className="row" key={g.id}>
            <i className={`sd ${g.status}`} title={STATUS_TEXT[g.status]} />
            <button type="button" className="tx" style={{ textAlign: "left" }} onClick={() => useLive.getState().openGuest(g.id)}>
              <span>{g.name}</span>
              <small>
                {guestKind(g)} {g.vmid}, {g.status === "running" ? `${pct(g.cpu)} CPU, ${bytes(g.mem)}` : STATUS_TEXT[g.status].toLowerCase()}
              </small>
            </button>
            {g.status === "stopped" ? (
              <button className="iconbtn sm" type="button" aria-label={`Start ${g.name}`} title="Start" disabled={!!busy[g.id]} onClick={() => act(g, "start")}>
                <Power size={14} />
              </button>
            ) : g.status === "running" ? (
              <button className="iconbtn sm" type="button" aria-label={`Restart ${g.name}`} title="Restart" disabled={!!busy[g.id]} onClick={() => act(g, "reboot")}>
                <RotateCw size={14} />
              </button>
            ) : null}
          </div>
        ))}
      </div>
    </>
  );
}

/* ---------- registry ---------- */

export const WIDGETS: Record<string, WidgetDef> = {
  cpu: { name: "CPU", icon: Cpu, sizes: ["s", "m"], size: "s", desc: "Load across every core, and clock speed when the host reports it.", metal: true, Body: CpuW },
  memory: { name: "Memory", icon: MemoryStick, sizes: ["s", "m"], size: "s", desc: "How much memory is in use, and by which machines.", metal: true, Body: MemoryW },
  storage: { name: "Storage", icon: Database, sizes: ["s", "m"], size: "s", desc: "Space used in each pool.", metal: true, Body: StorageW },
  network: { name: "Network", icon: Cable, sizes: ["s", "m"], size: "s", desc: "Live traffic in and out of the nodes.", Body: NetworkW },
  load: { name: "Load and power", icon: ActivityIcon, sizes: ["m", "l"], size: "m", desc: "CPU load over the last hour, plus watts at the wall when available.", Body: LoadW },
  cores: { name: "Cores", icon: Gauge, sizes: ["s"], size: "s", desc: "Clock speed of each CPU core.", needs: "sensors", Body: CoresW },
  insight: { name: "Lab insight", icon: Lightbulb, sizes: ["s", "m"], size: "s", desc: "One suggestion at a time, based on what the lab is doing.", bare: true, Body: InsightW },
  apps: { name: "Apps", icon: LayoutGrid, sizes: ["m", "l"], size: "l", desc: "Your apps with their status. Click to open, or use the menu to start and stop.", Body: AppsW },
  machines: { name: "Machines", icon: Server, sizes: ["m", "l"], size: "m", desc: "Every VM and container with quick power controls.", Body: MachinesW },
  nodes: { name: "Nodes", icon: Server, sizes: ["m", "l"], size: "l", desc: "Each host's CPU, memory, disk, traffic and uptime.", Body: NodesW },
  tasks: { name: "Recent tasks", icon: ListChecks, sizes: ["m", "l"], size: "m", desc: "Backups, starts and installs as they finish.", Body: TasksW },
  backups: { name: "Backups", icon: History, sizes: ["s"], size: "s", desc: "The last 35 nights of backup results.", Body: BackupsW },
  temps: { name: "Temperatures", icon: Thermometer, sizes: ["s"], size: "s", desc: "CPU and disk temperatures and fan speed.", needs: "sensors", Body: TempsW },
  disks: { name: "Disk health", icon: HardDrive, sizes: ["s", "m"], size: "m", desc: "Whether each disk is healthy or wearing out.", Body: DisksW },
  updates: { name: "Updates", icon: Download, sizes: ["s"], size: "s", desc: "Package and Proxmox updates waiting to be installed.", Body: UpdatesW },
};

export const PRESETS: Record<string, { name: string; desc: string; widgets: string[] }> = {
  overview: { name: "Overview", desc: "A bit of everything. Good for most labs.", widgets: ["cpu", "memory", "storage", "network", "load", "insight", "backups", "apps", "nodes", "tasks", "disks"] },
  media: { name: "Media server", desc: "Disks, traffic and your streaming apps up front.", widgets: ["storage", "network", "cpu", "temps", "apps", "disks", "insight", "updates", "load"] },
  minimal: { name: "Minimal", desc: "The essentials and your apps, nothing else.", widgets: ["cpu", "memory", "storage", "insight", "apps"] },
};
