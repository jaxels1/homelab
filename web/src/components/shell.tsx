"use client";

import { Database, House, LayoutGrid, ListChecks, RefreshCw, Search, Server, Settings, WifiOff, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { setWarm } from "@/client/metal";
import { useLive } from "@/client/store";
import { BRAND } from "@/lib/brand";
import type { Profile, Status } from "@/lib/types";
import { Backdrop, Logo } from "./chrome";
import { GuestSheet } from "./guest";
import { Palette } from "./palette";
import { ActivitySheet } from "./tasks";
import { UpdatesSheet } from "./updates";

const NAV = [
  { href: "/", label: "Home", icon: House },
  { href: "/apps", label: "App store", short: "Apps", icon: LayoutGrid },
  { href: "/machines", label: "Machines", icon: Server },
  { href: "/storage", label: "Storage", icon: Database },
  { href: "/settings", label: "Settings", icon: Settings },
];

const isCurrent = (path: string, href: string) => (href === "/" ? path === "/" : path.startsWith(href));

function Rail({ path }: { path: string }) {
  const diskBad = useLive((s) => !!s.overview?.disks.some((d) => d.health === "warning" || d.health === "failed"));
  return (
    <nav className="rail" aria-label="Sections">
      <Logo />
      {NAV.slice(0, 4).map((n) => (
        <Link key={n.href} className="ri" href={n.href} aria-current={isCurrent(path, n.href) ? "page" : undefined} aria-label={n.label}>
          <n.icon size={18} strokeWidth={1.75} />
          {n.href === "/storage" && diskBad && <i className="badge bad" aria-label="A disk needs attention" />}
          <span className="tip">{n.label}</span>
        </Link>
      ))}
      <span className="gap" />
      <Link className="ri" href="/settings" aria-current={isCurrent(path, "/settings") ? "page" : undefined} aria-label="Settings">
        <Settings size={18} strokeWidth={1.75} />
        <span className="tip">Settings</span>
      </Link>
    </nav>
  );
}

function TabBar({ path }: { path: string }) {
  return (
    <nav className="tabbar" aria-label="Sections">
      {NAV.map((n) => (
        <Link key={n.href} href={n.href} aria-current={isCurrent(path, n.href) ? "page" : undefined}>
          <n.icon size={19} strokeWidth={1.75} />
          {n.short ?? n.label}
        </Link>
      ))}
    </nav>
  );
}

/** Quiet / Performance. The knob outlines while the host is switching and fills once it reports back. */
function PowerSwitch() {
  const profile = useLive((s) => s.overview?.profile ?? "quiet");
  const pending = useLive((s) => s.profilePending);
  const set = useLive((s) => s.setProfile);
  const shown: Profile = pending ?? profile;
  const wrap = useRef<HTMLDivElement>(null);
  const knob = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const b = wrap.current?.querySelector<HTMLButtonElement>(`[data-p="${shown}"]`);
    if (b && knob.current) {
      knob.current.style.width = `${b.offsetWidth}px`;
      knob.current.style.transform = `translateX(${b.offsetLeft}px)`;
    }
  }, [shown]);
  return (
    <div ref={wrap} className={`psw${shown === "performance" ? " wp" : ""}${pending ? " pend" : ""}`} role="radiogroup" aria-label="Power profile">
      <i className="knob" ref={knob} />
      {(["quiet", "performance"] as const).map((p) => (
        <button key={p} type="button" data-p={p} role="radio" aria-checked={shown === p} onClick={() => p !== shown && set(p)} title={p === "quiet" ? "Lower clocks, less power and noise" : "Full clocks for heavy work"}>
          {p === "quiet" ? "Quiet" : "Performance"}
        </button>
      ))}
    </div>
  );
}

const TITLES: Record<string, string> = { "/": "Home", "/apps": "App store", "/machines": "Machines", "/storage": "Storage", "/settings": "Settings" };

function Header({ path }: { path: string }) {
  const cluster = useLive((s) => s.overview?.nodes[0]?.name ?? s.overview?.cluster);
  const running = useLive((s) => s.overview?.tasks.filter((t) => t.status === "running").length ?? 0);
  const powerProfile = useLive((s) => !!s.overview?.capabilities.powerProfile);
  const pendingUpdates = useLive((s) => s.overview?.pendingUpdates ?? 0);
  const [updatesOpen, setUpdatesOpen] = useState(false);
  const title = TITLES[Object.keys(TITLES).find((k) => isCurrent(path, k) && k !== "/") ?? "/"] ?? "Home";
  return (
    <header className="hd">
      <span className="crumb">
        <span className="host">{cluster ?? BRAND.name}</span> / <b>{title}</b>
      </span>
      <button type="button" className="srch" onClick={() => useLive.getState().setPalette(true)} aria-label="Search (Ctrl K)">
        <Search size={14} />
        Search apps, machines or settings
        <span className="kbd">Ctrl K</span>
      </button>
      {pendingUpdates > 0 && (
        <button type="button" className="btn pri sm updbtn" onClick={() => setUpdatesOpen(true)} aria-label={`Updates, ${pendingUpdates} available`}>
          <RefreshCw size={14} />
          Update
          <span className="count">{pendingUpdates}</span>
        </button>
      )}
      <UpdatesSheet open={updatesOpen} onClose={() => setUpdatesOpen(false)} />
      <button type="button" className="iconbtn actbtn" onClick={() => useLive.getState().openActivity()} aria-label={running ? `Activity, ${running} running` : "Activity"} title="Activity">
        <ListChecks size={18} strokeWidth={1.75} />
        {running > 0 && <span className="count">{running}</span>}
      </button>
      {powerProfile && <PowerSwitch />}
    </header>
  );
}

function Banner() {
  const error = useLive((s) => s.error);
  const failures = useLive((s) => s.failures);
  const host = useLive((s) => s.status?.host);
  const mode = useLive((s) => s.status?.mode);
  if (!error || failures < 2) return null;
  // Signed out (the session ran out or the server restarted with new keys): the fix is to sign in again.
  if (error.status === 401)
    return (
      <div className="banner" role="alert">
        <WifiOff size={16} />
        <p>
          You&apos;ve been signed out.
          <small>Sign in again to keep going. Nothing you were running has stopped.</small>
        </p>
        <a className="btn ghost sm" href={`/login?next=${encodeURIComponent(typeof location === "undefined" ? "/" : location.pathname)}`}>
          Sign in
        </a>
      </div>
    );
  // The dashboard itself isn't answering: usually it's restarting after an update.
  // (Status 0 is no answer at all; a bare 502/503 without our own message is the front door with no app behind it.
  // Proxmox being unreachable also comes back as 502, but with a sentence from the dashboard that names the host.)
  if (error.status === 0 || /^Request failed \(50[23]\)/.test(error.message))
    return (
      <div className="banner" role="alert">
        <WifiOff size={16} />
        <p>
          The dashboard isn&apos;t answering right now. Showing the last known state.
          <small>It restarts for about a minute after an update. It reconnects by itself; your apps keep running meanwhile.</small>
        </p>
      </div>
    );
  return (
    <div className="banner" role="alert">
      <WifiOff size={16} />
      <p>
        {mode === "proxmox" ? `Can't reach ${host ?? "the Proxmox host"}. Showing the last known state.` : error.message}
        <small>{error.hint ?? "Retrying every few seconds."}</small>
      </p>
      <Link className="btn ghost sm" href="/settings#connection">
        Check connection
      </Link>
    </div>
  );
}

function Toasts() {
  const toasts = useLive((s) => s.toasts);
  const dismiss = useLive((s) => s.dismiss);
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast${t.bad ? " bad" : ""}`}>
          <span>
            {t.text}
            {t.sub && <small>{t.sub}</small>}
          </span>
          {t.action && (
            <button
              className="btn ghost sm"
              type="button"
              onClick={() => {
                dismiss(t.id);
                t.action!.run();
              }}
            >
              {t.action.label}
            </button>
          )}
          <button className="iconbtn sm" type="button" aria-label="Dismiss" onClick={() => dismiss(t.id)}>
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}

/** Keeps the overview fresh: every 2 s, every 1 s in Performance, paused while the tab is hidden. */
function usePolling() {
  const refresh = useLive((s) => s.refresh);
  const perf = useLive((s) => s.overview?.profile === "performance");
  useEffect(() => {
    let t = 0;
    const loop = async () => {
      if (document.visibilityState === "visible") await refresh();
      t = window.setTimeout(loop, perf ? 1000 : 2000);
    };
    loop();
    const onVis = () => {
      if (document.visibilityState === "visible") refresh();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearTimeout(t);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [refresh, perf]);
  useEffect(() => {
    document.documentElement.classList.toggle("perf", perf);
    setWarm(perf);
  }, [perf]);
}

export function Shell({ status, children }: { status: Status; children: ReactNode }) {
  const path = usePathname();
  const setStatus = useLive((s) => s.setStatus);
  useEffect(() => setStatus(status), [status, setStatus]);
  usePolling();
  return (
    <>
      <Backdrop />
      <div className="app">
        <div className="shell">
          <Rail path={path} />
          <main className="main" id="main">
            <Header path={path} />
            <Banner />
            {children}
          </main>
        </div>
        <p className="foot">
          {BRAND.name} is an independent dashboard for Proxmox VE and is not affiliated with Proxmox Server Solutions GmbH.
          {status.mode === "demo" ? " You're looking at the demo lab: every figure is simulated." : ""}
        </p>
      </div>
      <TabBar path={path} />
      <Toasts />
      <ActivitySheet />
      <GuestSheet />
      <Palette />
    </>
  );
}
