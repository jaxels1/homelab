"use client";

import { Check, LayoutDashboard, Package, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { api, errText } from "@/client/api";
import { useLive } from "@/client/store";
import type { UpdateItem, UpdatesView } from "@/lib/types";
import { Sheet, Spinner } from "./ui";

/** After the dashboard updates itself it restarts. Wait for it to go away and come back, then reload the page. */
function reloadWhenBack() {
  let wentDown = false;
  const started = Date.now();
  const tick = async () => {
    if (Date.now() - started > 5 * 60 * 1000) return;
    try {
      const r = await fetch("/api/status", { cache: "no-store" });
      if (r.ok && wentDown) return window.location.reload();
      if (!r.ok) wentDown = true;
    } catch {
      wentDown = true;
    }
    setTimeout(tick, 3000);
  };
  setTimeout(tick, 5000);
}

export function ago(ms?: number) {
  if (!ms) return "not yet";
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return `${h} ${h === 1 ? "hour" : "hours"} ago`;
}

/** The notes of a new dashboard release, as plain lines. */
function WhatsNew({ item }: { item?: UpdateItem }) {
  if (!item?.notes) return null;
  const lines = item.notes
    .split("\n")
    .map((l) => l.replace(/^\s*[-*]\s+/, "").trim())
    .filter(Boolean);
  return (
    <div className="whatsnew">
      <b>New in the dashboard</b>
      <ul>
        {lines.slice(0, 12).map((l, i) => (
          <li key={i}>{l}</li>
        ))}
      </ul>
      {item.url && (
        <a href={item.url} target="_blank" rel="noreferrer" className="linkbtn">
          Full release notes
        </a>
      )}
    </div>
  );
}

export function UpdatesSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useLive((s) => s.toast);
  const [view, setView] = useState<UpdatesView | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<"check" | "apply" | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const take = (v: UpdatesView) => {
    setView(v);
    setPicked(new Set(v.items.map((i) => i.id)));
  };

  useEffect(() => {
    if (!open) return;
    api<UpdatesView>("/api/updates").then(
      (v) => {
        setErr(null);
        take(v);
      },
      (e) => setErr(errText(e)),
    );
  }, [open]);

  const toggle = (id: string) =>
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const checkNow = async () => {
    setBusy("check");
    setErr(null);
    try {
      take(await api<UpdatesView>("/api/updates", { body: { check: true } }));
      useLive.getState().refresh();
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(null);
    }
  };

  const apply = async () => {
    const ids = [...picked];
    if (!ids.length) return;
    setBusy("apply");
    setErr(null);
    try {
      const r = await api<{ task: string }>("/api/updates", { body: { ids } });
      const self = ids.includes("dashboard");
      toast({ text: self ? "Updating. The page reloads when the dashboard is back." : `Updating ${ids.length === 1 ? "1 item" : `${ids.length} items`}`, action: { label: "Show log", run: () => useLive.getState().openActivity(r.task) } });
      if (self) reloadWhenBack();
      useLive.getState().openActivity(r.task);
      onClose();
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(null);
    }
  };

  const items = view?.items ?? [];
  return (
    <Sheet open={open} onClose={onClose} label="Updates" title="Updates" sub={view ? `${view.current && view.current !== "dev" ? `On ${view.current}. ` : ""}Last checked ${ago(view.checkedAt)}` : undefined} icon={<RefreshCw size={20} className="glyph lg" />}>
      {!view && !err && (
        <p className="muted" style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <Spinner /> Loading
        </p>
      )}
      {view?.unavailable && <p className="sub">{view.unavailable}</p>}
      {view && !view.unavailable && (
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          {items.length === 0 ? (
            <p className="sub">Everything is up to date.</p>
          ) : (
            <>
              <p className="sub">Pick what to update. Apps keep their data and settings, and the dashboard goes last because it restarts.</p>
              <div className="choice" style={{ gridTemplateColumns: "minmax(0, 1fr)" }} role="group" aria-label="Updates to install">
                {items.map((i) => (
                  <button key={i.id} type="button" className="opt" role="checkbox" aria-checked={picked.has(i.id)} onClick={() => toggle(i.id)}>
                    <span className="oi">{i.kind === "dashboard" ? <LayoutDashboard size={20} strokeWidth={1.75} /> : <Package size={20} strokeWidth={1.75} />}</span>
                    <span className="ot">
                      <b>{i.name}</b>
                      <small>{i.detail}</small>
                    </span>
                    <span className="tick">
                      <Check size={16} />
                    </span>
                  </button>
                ))}
              </div>
              <WhatsNew item={items.find((i) => i.kind === "dashboard")} />
            </>
          )}
          <div className="acts-row">
            {items.length > 0 && (
              <button className="btn pri" type="button" disabled={!picked.size || !!busy} onClick={apply}>
                {busy === "apply" && <Spinner size={14} />}
                {picked.size === items.length ? "Update all" : `Update ${picked.size} selected`}
              </button>
            )}
            <button className="btn ghost" type="button" disabled={!!busy || view.checking} onClick={checkNow}>
              {(busy === "check" || view.checking) && <Spinner size={14} />}
              Check now
            </button>
          </div>
          {busy === "check" && <p className="sub">Checking downloads any new app versions, so it can take a minute.</p>}
        </div>
      )}
      {err && <p className="err">{err}</p>}
    </Sheet>
  );
}
