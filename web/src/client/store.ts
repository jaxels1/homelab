"use client";

import { create } from "zustand";
import type { Guest, GuestAction, Overview, Profile, RrdPoint, Status } from "@/lib/types";
import { ApiError, api, errHint, errText } from "./api";
import { explainFailure } from "@/lib/tasks";

/** Power actions still running, so a failure that comes later still gets said out loud. */
const watched = new Map<string, { guest: string; name: string; what: string; at: number }>();

export interface Toast {
  id: number;
  text: string;
  sub?: string;
  bad?: boolean;
  action?: { label: string; run: () => void };
}

const KEEP = 60;
const push = (arr: number[], v: number) => {
  const next = arr.length >= KEEP ? arr.slice(1) : arr.slice();
  next.push(v);
  return next;
};

interface LiveState {
  status: Status | null;
  overview: Overview | null;
  error: { message: string; hint?: string; status?: number } | null;
  failures: number;
  /** Rolling samples taken from each poll, oldest first. */
  cpuHist: number[];
  netInHist: number[];
  netOutHist: number[];
  profilePending: Profile | null;
  toasts: Toast[];
  paletteOpen: boolean;
  activity: { open: boolean; task: string | null };
  guestOpen: string | null;
  busy: Record<string, boolean>;

  setStatus(s: Status): void;
  refresh(): Promise<void>;
  toast(t: Omit<Toast, "id">): void;
  dismiss(id: number): void;
  setPalette(open: boolean): void;
  openActivity(task?: string | null): void;
  closeActivity(): void;
  openGuest(id: string | null): void;
  guestAction(g: Guest, action: GuestAction): Promise<void>;
  setProfile(p: Profile): Promise<void>;
}

let toastId = 0;
let seeding = false;

/** Fill the sparklines from the last minutes of node history, so they aren't empty on first load. */
async function seedHistory(nodes: { name: string; cores: number }[]) {
  if (!nodes.length) return;
  seeding = true;
  try {
    const runs = await Promise.all(nodes.map((n) => api<RrdPoint[]>(`/api/history?node=${encodeURIComponent(n.name)}&tf=hour`).then((p) => p.filter((x) => Number.isFinite(x.cpu)).slice(-24))));
    const len = Math.min(...runs.map((r) => r.length));
    if (len < 2) return;
    const cores = nodes.reduce((s, n) => s + n.cores, 0) || 1;
    const cpu: number[] = [];
    const inH: number[] = [];
    const outH: number[] = [];
    for (let i = 0; i < len; i++) {
      const at = runs.map((r) => r[r.length - len + i]);
      cpu.push(at.reduce((s, p, k) => s + p.cpu * nodes[k].cores, 0) / cores);
      inH.push(at.reduce((s, p) => s + (p.netIn || 0), 0));
      outH.push(at.reduce((s, p) => s + (p.netOut || 0), 0));
    }
    useLive.setState((s) => ({ cpuHist: [...cpu, ...s.cpuHist].slice(-KEEP), netInHist: [...inH, ...s.netInHist].slice(-KEEP), netOutHist: [...outH, ...s.netOutHist].slice(-KEEP) }));
  } catch {
    /* the sparklines fill from live polls instead */
  } finally {
    seeding = false;
  }
}

export const useLive = create<LiveState>((set, get) => ({
  status: null,
  overview: null,
  error: null,
  failures: 0,
  cpuHist: [],
  netInHist: [],
  netOutHist: [],
  profilePending: null,
  toasts: [],
  paletteOpen: false,
  activity: { open: false, task: null },
  guestOpen: null,
  busy: {},

  setStatus: (status) => set({ status: browserHost(status) }),

  async refresh() {
    try {
      const ov = await api<Overview>("/api/overview");
      const online = ov.nodes.filter((n) => n.online);
      const cores = online.reduce((s, n) => s + n.cores, 0) || 1;
      const cpu = online.reduce((s, n) => s + n.cpu * n.cores, 0) / cores;
      const netIn = online.reduce((s, n) => s + n.netIn, 0);
      const netOut = online.reduce((s, n) => s + n.netOut, 0);
      const pend = get().profilePending;
      if (!get().cpuHist.length && !seeding) void seedHistory(online.map((n) => ({ name: n.name, cores: n.cores })));
      set((s) => ({
        overview: ov,
        error: null,
        failures: 0,
        cpuHist: push(s.cpuHist, cpu),
        netInHist: push(s.netInHist, netIn),
        netOutHist: push(s.netOutHist, netOut),
        profilePending: pend && pend === ov.profile ? null : pend,
      }));
      for (const [id, w] of watched) {
        const t = ov.tasks.find((x) => x.id === id);
        if (t?.status === "error") {
          const why = explainFailure(t.exit) ?? (t.exit ? `Proxmox said: ${t.exit}` : undefined);
          get().toast({ text: `Couldn't ${w.what} ${w.name}`, sub: why, bad: true, action: { label: "Show log", run: () => get().openActivity(id) } });
        }
        if ((t && t.status !== "running") || Date.now() - w.at > 15 * 60_000) watched.delete(id);
      }
    } catch (e) {
      set((s) => ({ error: { message: errText(e), hint: errHint(e), status: e instanceof ApiError ? e.status : undefined }, failures: s.failures + 1 }));
    }
  },

  toast(t) {
    const id = ++toastId;
    set((s) => ({ toasts: [...s.toasts.slice(-2), { ...t, id }] }));
    setTimeout(() => get().dismiss(id), t.action ? 7000 : t.bad ? 6500 : 3800);
  },
  dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((x) => x.id !== id) })),
  setPalette: (paletteOpen) => set({ paletteOpen }),
  openActivity: (task = null) => set({ activity: { open: true, task } }),
  closeActivity: () => set((s) => ({ activity: { ...s.activity, open: false } })),
  openGuest: (guestOpen) => set({ guestOpen }),

  async guestAction(g, action) {
    const verb = { start: "Starting", shutdown: "Shutting down", stop: "Stopping", reboot: "Restarting" }[action];
    set((s) => ({ busy: { ...s.busy, [g.id]: true } }));
    try {
      const r = await api<{ task: string }>("/api/guests/action", { body: { id: g.id, action } });
      get().toast({ text: `${verb} ${g.name}`, action: { label: "Show log", run: () => get().openActivity(r.task) } });
      // A force stop calls off a shutdown on purpose: no failure toast for that shutdown.
      if (action === "stop") for (const [k, w] of watched) if (w.guest === g.id && w.what === "shut down") watched.delete(k);
      watched.set(r.task, { guest: g.id, name: g.name, what: { start: "start", shutdown: "shut down", stop: "stop", reboot: "restart" }[action], at: Date.now() });
      await get().refresh();
    } catch (e) {
      get().toast({ text: errText(e), sub: errHint(e), bad: true });
    } finally {
      set((s) => {
        const busy = { ...s.busy };
        delete busy[g.id];
        return { busy };
      });
    }
  },

  async setProfile(p) {
    set({ profilePending: p });
    try {
      await api("/api/profile", { body: { profile: p } });
      await get().refresh();
    } catch (e) {
      set({ profilePending: null });
      get().toast({ text: errText(e), sub: errHint(e), bad: true });
    }
  },
}));

/** Stable empty list so selectors don't hand React a new array every render. */
export const NO_GUESTS: Guest[] = [];

/** Guests that look like apps people open: installed from the store, recognised, or given a link. */
export const isApp = (g: Guest) => !g.template && (!!g.app?.id || !!g.app?.url);

export const guestKind = (g: Guest) => (g.type === "qemu" ? "VM" : "Container");

/**
 * When the dashboard runs on the node itself it reaches Proxmox at 127.0.0.1, which means nothing to the browser.
 * Point links at the same machine the browser used to open this page instead.
 */
function browserHost(s: Status): Status {
  if (!s.host || typeof window === "undefined") return s;
  try {
    const u = new URL(s.host);
    if (!/^(127\.|localhost$|\[::1\]$)/.test(u.hostname)) return s;
    u.hostname = window.location.hostname;
    return { ...s, host: `${u.protocol}//${u.host}` };
  } catch {
    return s;
  }
}