"use client";

import { ArrowLeft, Check, CircleAlert, ExternalLink, ListChecks, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, errText } from "@/client/api";
import { useLive } from "@/client/store";
import { ago, clock, duration } from "@/lib/format";
import { explainFailure } from "@/lib/tasks";
import type { LogLine, Task, TaskDetail } from "@/lib/types";
import { CopyBox, Sheet, Spinner } from "./ui";

/** Follow one task: status, progress and its log as it streams in. */
interface Followed {
  id: string | null;
  detail: TaskDetail | null;
  lines: LogLine[];
  error: string | null;
  fresh: number;
}

export function useTask(id: string | null) {
  const [st, setSt] = useState<Followed>({ id: null, detail: null, lines: [], error: null, fresh: 0 });

  useEffect(() => {
    if (!id) return;
    let next = 0;
    let stop = false;
    let timer = 0;
    const tick = async () => {
      try {
        const d = await api<TaskDetail>(`/api/tasks?id=${encodeURIComponent(id)}&since=${next}`);
        if (stop) return;
        const from = next;
        next = d.next;
        setSt((s) => {
          const base = s.id === id ? s : { id, detail: null, lines: [], error: null, fresh: 0 };
          return { id, detail: d, error: null, lines: d.lines.length ? [...base.lines, ...d.lines].slice(-2000) : base.lines, fresh: d.lines.length ? from : base.fresh };
        });
        if (d.status === "running") timer = window.setTimeout(tick, 900);
        else useLive.getState().refresh();
      } catch (e) {
        if (stop) return;
        setSt((s) => ({ ...(s.id === id ? s : { id, detail: null, lines: [], fresh: 0 }), error: errText(e) }));
        timer = window.setTimeout(tick, 3000);
      }
    };
    tick();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [id]);

  const cur = st.id === id ? st : null;
  return { detail: cur?.detail ?? null, lines: cur?.lines ?? [], error: cur?.error ?? null, fresh: cur?.fresh ?? 0 };
}

export function LogView({ lines, fresh, tall, empty = "Waiting for the first lines…" }: { lines: LogLine[]; fresh?: number; tall?: boolean; empty?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  useEffect(() => {
    const el = ref.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [lines]);
  return (
    <div
      ref={ref}
      className={`log${tall ? " tall" : ""}`}
      role="log"
      aria-live="polite"
      tabIndex={0}
      onScroll={(e) => {
        const el = e.currentTarget;
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
      }}
    >
      {lines.length === 0 ? (
        <span className="ln">{empty}</span>
      ) : (
        lines.map((l) => (
          <span key={l.n} className={`ln${/TASK OK|^Done|ready/i.test(l.t) ? " ok" : ""}${/error|fail|TASK ERROR/i.test(l.t) ? " bad" : ""}${fresh !== undefined && l.n > fresh ? " new" : ""}`}>
            {l.t}
          </span>
        ))
      )}
    </div>
  );
}

export function TaskStatusLine({ t }: { t: Task }) {
  if (t.status === "running") return <>Running, started {ago(t.start)}</>;
  const secs = t.end ? t.end - t.start : 0;
  const took = !t.end ? "" : secs < 2 ? "a second" : secs < 60 ? `${Math.round(secs)} seconds` : duration(secs);
  // Callers add ", node" or ". Started…" after this, so drop the reason's own full stop.
  if (t.status === "error") return <>Failed {ago(t.end ?? t.start)}{t.exit ? `: ${(explainFailure(t.exit) ?? t.exit).replace(/\.\s*$/, "")}` : ""}</>;
  return <>Done {ago(t.end ?? t.start)}{took ? `, took ${took}` : ""}</>;
}

function TaskIcon({ t }: { t: Task }) {
  if (t.status === "running")
    return (
      <span className="ic acc">
        <Spinner size={14} />
      </span>
    );
  if (t.status === "error")
    return (
      <span className="ic bad">
        <TriangleAlert size={14} />
      </span>
    );
  return (
    <span className="ic">
      <Check size={14} />
    </span>
  );
}

export function TaskRow({ t, onOpen }: { t: Task; onOpen: () => void }) {
  return (
    <button type="button" className="taskrow" onClick={onOpen}>
      <TaskIcon t={t} />
      <span className="tx">
        <span>{t.title}</span>
        <small>
          <TaskStatusLine t={t} />, {t.node}
        </small>
        {t.status === "running" && t.progress !== undefined && (
          <div className="progress">
            <i style={{ width: `${t.progress * 100}%` }} />
          </div>
        )}
      </span>
    </button>
  );
}

function TaskDetailView({ id, back }: { id: string; back: () => void }) {
  const { detail, lines, error, fresh } = useTask(id);
  const g = useLive((s) => (detail?.result?.guest ? s.overview?.guests.find((x) => x.id === detail.result?.guest) : undefined));
  return (
    <>
      <button type="button" className="advtoggle" onClick={back}>
        <ArrowLeft size={15} /> All activity
      </button>
      {!detail && !error && (
        <p className="muted" style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <Spinner /> Loading the log
        </p>
      )}
      {error && <p className="err">{error}</p>}
      {detail && (
        <>
          <div>
            <h3>{detail.title}</h3>
            <p className="sub">
              <TaskStatusLine t={detail} />. Started {clock(detail.start)} on {detail.node} by {detail.user}.
            </p>
          </div>
          {(detail.status === "running" || detail.progress !== undefined) && (
            <div className={`progress${detail.status === "ok" ? " done" : detail.status === "error" ? " bad" : ""}`}>
              <i style={{ width: `${(detail.status === "ok" ? 1 : (detail.progress ?? 0.05)) * 100}%` }} />
            </div>
          )}
          {detail.status === "error" && (
            <p className="note warn">
              <CircleAlert size={15} />
              <span>
                <b>This task failed.</b> {explainFailure(detail.exit) ?? "The last lines of the log usually say why."}
                {detail.exit && explainFailure(detail.exit) && <small style={{ display: "block", marginTop: 4, opacity: 0.75 }}>Proxmox said: {detail.exit}</small>}
              </span>
            </p>
          )}
          <LogView lines={lines} fresh={fresh} tall />
          {detail.result?.finishCommand && detail.status === "ok" && (
            <div className="blk">
              <h3>One more step on the host</h3>
              <p className="sub" style={{ marginBottom: 8 }}>
                Run this once in the Proxmox shell (Datacenter, then the node, then Shell) to finish setting up the app.
              </p>
              <CopyBox text={detail.result.finishCommand} />
            </div>
          )}
          {detail.result?.url && detail.status === "ok" && (
            <a className="btn pri" href={detail.result.url} target="_blank" rel="noreferrer" style={{ alignSelf: "flex-start" }}>
              Open {g?.name ?? "app"} <ExternalLink size={14} />
            </a>
          )}
        </>
      )}
    </>
  );
}

/** Everything the lab has been doing, and the log of any one task. */
export function ActivitySheet() {
  const { open, task } = useLive((s) => s.activity);
  const tasks = useLive((s) => s.overview?.tasks);
  const close = useLive((s) => s.closeActivity);
  const [sel, setSel] = useState<string | null>(task);
  const [prevTask, setPrevTask] = useState(task);
  if (task !== prevTask) {
    setPrevTask(task);
    setSel(task);
  }
  const running = (tasks ?? []).filter((t) => t.status === "running");
  const recent = (tasks ?? []).filter((t) => t.status !== "running").slice(0, 40);
  return (
    <Sheet
      open={open}
      onClose={close}
      wide={!!sel}
      title="Activity"
      sub={running.length ? `${running.length} running now` : "Nothing running right now"}
      icon={
        <span className="glyph lg">
          <ListChecks size={20} strokeWidth={1.75} />
        </span>
      }
    >
      {sel ? (
        <TaskDetailView id={sel} back={() => setSel(null)} />
      ) : (
        <>
          {running.length > 0 && (
            <div className="blk">
              <h3>Running</h3>
              <div className="tasklist">
                {running.map((t) => (
                  <TaskRow key={t.id} t={t} onOpen={() => setSel(t.id)} />
                ))}
              </div>
            </div>
          )}
          <div className="blk">
            <h3>Recent</h3>
            {recent.length ? (
              <div className="tasklist">
                {recent.map((t) => (
                  <TaskRow key={t.id} t={t} onOpen={() => setSel(t.id)} />
                ))}
              </div>
            ) : (
              <p className="empty">No tasks yet. Starting a machine or installing an app shows up here.</p>
            )}
          </div>
        </>
      )}
    </Sheet>
  );
}
