"use client";

import { create } from "zustand";
import type { Guest, GuestAction, Overview, Profile, Status } from "@/lib/types";
import { api, errHint, errText } from "./api";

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
  error: { message: string; hint?: string } | null;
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

  setStatus: (status) => set({ status }),

  async refresh() {
    try {
      const ov = await api<Overview>("/api/overview");
      const online = ov.nodes.filter((n) => n.online);
      const cores = online.reduce((s, n) => s + n.cores, 0) || 1;
      const cpu = online.reduce((s, n) => s + n.cpu * n.cores, 0) / cores;
      const netIn = online.reduce((s, n) => s + n.netIn, 0);
      const netOut = online.reduce((s, n) => s + n.netOut, 0);
      const pend = get().profilePending;
      set((s) => ({
        overview: ov,
        error: null,
        failures: 0,
        cpuHist: push(s.cpuHist, cpu),
        netInHist: push(s.netInHist, netIn),
        netOutHist: push(s.netOutHist, netOut),
        profilePending: pend && pend === ov.profile ? null : pend,
      }));
    } catch (e) {
      set((s) => ({ error: { message: errText(e), hint: errHint(e) }, failures: s.failures + 1 }));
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
