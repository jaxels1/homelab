"use client";

import { ArchiveRestore } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, errHint, errText } from "@/client/api";
import { useLive } from "@/client/store";
import { ago, bytes, plural } from "@/lib/format";
import { explainFailure } from "@/lib/tasks";
import type { RemovedMachine } from "@/lib/types";
import { useTask } from "./tasks";
import { Spinner } from "./ui";

/** "1 min ago" and "yesterday, 11:00 AM" read on their own; a plain date needs "on" before it. */
const at = (t: number) => {
  const s = ago(t);
  return /^[A-Z]/.test(s) ? `on ${s}` : s;
};

/** Apps and machines that were removed but whose backups are still kept, each with a way to bring it back. */
export function Removed() {
  const toast = useLive((s) => s.toast);
  const [list, setList] = useState<RemovedMachine[] | null>(null);
  const [asking, setAsking] = useState<number | null>(null);
  const [pick, setPick] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [run, setRun] = useState<{ task: string; guest: string; name: string } | null>(null);
  const followed = useTask(run?.task ?? null);
  // Read the list again when a machine comes or goes (an uninstall elsewhere on the page, say).
  const count = useLive((s) => s.overview?.guests.length ?? 0);
  const load = useCallback(() => {
    // Reading every backup store can fail without the right permission; then this section just stays hidden.
    api<RemovedMachine[]>("/api/guests/removed")
      .then(setList)
      .catch(() => setList([]));
  }, []);
  useEffect(load, [load, count]);

  const done = followed.detail?.status;
  const finished = !!run && !!done && done !== "running";
  const failed = finished && done !== "ok";
  const handled = useRef<string | null>(null);
  useEffect(() => {
    if (!finished || !run || handled.current === run.task) return;
    handled.current = run.task;
    if (done === "ok") toast({ text: `${run.name} is back`, action: { label: "Open", run: () => useLive.getState().openGuest(run.guest) } });
    useLive.getState().refresh();
    load();
  }, [finished, done, run, toast, load]);

  const bring = async (m: RemovedMachine) => {
    setErr(null);
    const volid = pick || m.backups[0].volid;
    try {
      const r = await api<{ task: string; guest: string }>("/api/guests/removed", { body: { volid } });
      setAsking(null);
      setRun({ ...r, name: m.name });
      toast({ text: `Bringing back ${m.name}`, sub: "It shows up in the list above once it's running.", action: { label: "Show log", run: () => useLive.getState().openActivity(r.task) } });
    } catch (e) {
      setErr([errText(e), errHint(e)].filter(Boolean).join(" "));
    }
  };

  if (!list?.length && !run) return null;
  const busy = !!run && !finished;
  return (
    <section className="section" aria-labelledby="removed-h">
      <header>
        <h2 id="removed-h">Removed, with backups</h2>
        <p>These are gone, but their backups are still kept. Bring one back as it was.</p>
      </header>
      <div className="table">
        {(list ?? []).map((m) => {
          const open = asking === m.vmid;
          const mine = busy && run?.guest.endsWith(`/${m.vmid}`);
          const chosen = m.backups.find((b) => b.volid === pick) ?? m.backups[0];
          return (
            <div key={m.vmid} className="rmrow">
              <div className="sharerow">
                <span className="glyph lg">
                  <ArchiveRestore size={18} strokeWidth={1.75} />
                </span>
                <div style={{ minWidth: 0 }}>
                  <b>{m.name}</b>
                  <small>
                    {m.type === "qemu" ? "VM" : "Container"} {m.vmid} on {m.node}. Newest backup {ago(m.backups[0].time)}, {plural(m.backups.length, "copy", "copies")}, {bytes(m.backups[0].size)}.
                  </small>
                  {mine && (
                    <small style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 6 }}>
                      <Spinner size={13} /> Coming back. It shows up in the list above once it&apos;s running.
                    </small>
                  )}
                </div>
                <button
                  className="btn ghost sm"
                  type="button"
                  disabled={busy}
                  aria-expanded={open}
                  onClick={() => {
                    setPick("");
                    setErr(null);
                    setAsking(open ? null : m.vmid);
                  }}
                >
                  <ArchiveRestore size={14} />
                  Bring back
                </button>
              </div>
              {open && (
                <div className="trow2 ask" style={{ margin: "0 14px 14px" }}>
                  <div className="tt2">
                    <b>
                      Bring back {m.name} as it was {at(chosen.time)}?
                    </b>
                    <small>
                      It comes back as {m.type === "qemu" ? "VM" : "container"} {m.vmid} with its old settings, and starts. Anything it saved after that copy is not in it.
                    </small>
                    {m.backups.length > 1 && (
                      <label className="sub" style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 8 }}>
                        From the copy of
                        <select className="minisel" value={chosen.volid} onChange={(e) => setPick(e.target.value)}>
                          {m.backups.map((b) => (
                            <option key={b.volid} value={b.volid}>
                              {ago(b.time)}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                  </div>
                  <div className="acts-row" style={{ margin: 0 }}>
                    <button className="btn ghost sm" type="button" onClick={() => setAsking(null)}>
                      Not now
                    </button>
                    <button className="btn pri sm" type="button" onClick={() => bring(m)}>
                      <ArchiveRestore size={14} />
                      Bring back {m.name}
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
      {err && <p className="err">{err}</p>}
      {failed && !err && <p className="err">It didn&apos;t come back. {explainFailure(followed.detail?.exit) ?? followed.detail?.exit ?? "Its log in Activity says why."}</p>}
    </section>
  );
}
