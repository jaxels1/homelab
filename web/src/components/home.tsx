"use client";

import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent, type DragStartEvent } from "@dnd-kit/core";
import { SortableContext, arrayMove, rectSortingStrategy, sortableKeyboardCoordinates, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ChevronLeft, ChevronRight, GripVertical, Pencil, Plus, RotateCcw, X } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { api, errText } from "@/client/api";
import { useLive } from "@/client/store";
import { duration, greeting } from "@/lib/format";
import type { Prefs, WidgetItem, WidgetSize } from "@/lib/types";
import { Metal } from "./chrome";
import { Sheet } from "./ui";
import { PRESETS, WIDGETS } from "./widgets";

const SIZE_NAME: Record<WidgetSize, string> = { s: "Small", m: "Medium", l: "Large" };
const uid = () => "w" + Math.random().toString(36).slice(2, 9);

export function presetLayout(p: string): WidgetItem[] {
  return (PRESETS[p] ?? PRESETS.overview).widgets.map((type) => ({ id: uid(), type, size: WIDGETS[type].size }));
}

function Hero({ onCustomize, editing }: { onCustomize: () => void; editing: boolean }) {
  const ov = useLive((s) => s.overview);
  const mode = useLive((s) => s.status?.mode);
  const guests = ov?.guests.filter((g) => !g.template) ?? [];
  const run = guests.filter((g) => g.status === "running").length;
  const installing = guests.filter((g) => g.status === "installing").length;
  const bad = ov?.disks.filter((d) => d.health === "warning" || d.health === "failed") ?? [];
  const offline = ov?.nodes.filter((n) => !n.online) ?? [];
  const n0 = ov?.nodes[0];
  return (
    <div className="page-head">
      <div>
        <p className="lbl">
          <span suppressHydrationWarning>{greeting()}</span>
          {ov?.capabilities.powerProfile && <span className="mode-tag">{ov.profile === "performance" ? "Performance" : "Quiet"}</span>}
          {mode === "demo" && <span className="mode-tag">Demo lab</span>}
        </p>
        <h1>{ov ? `${run} of ${guests.length} running` : "Loading your lab"}</h1>
        <p className="hsub">
          {offline.length > 0 && <span className="alert-ink">{offline.map((n) => n.name).join(", ")} is offline. </span>}
          {bad.length > 0 && (
            <span className="alert-ink">
              {bad.map((d) => d.dev.replace("/dev/", "")).join(", ")} {bad.length === 1 ? "is" : "are"} reporting SMART errors.{" "}
            </span>
          )}
          {installing > 0 && <span>{installing} installing. </span>}
          {n0 && (
            <span>
              {ov.nodes.length > 1 ? `${ov.nodes.length} nodes, ` : ""}
              {n0.model ?? n0.name}, up {duration(n0.uptime)}
            </span>
          )}
        </p>
      </div>
      <div className="acts">
        <Link className="btn pri sm" href="/apps">
          <Plus size={14} />
          Install app
        </Link>
        {!editing && (
          <button className="btn ghost sm" type="button" onClick={onCustomize}>
            <Pencil size={13} />
            Customize
          </button>
        )}
      </div>
    </div>
  );
}

function Widget({ it, editing, index, count, onSize, onMove, onRemove }: { it: WidgetItem; editing: boolean; index: number; count: number; onSize: (s: WidgetSize) => void; onMove: (d: -1 | 1) => void; onRemove: () => void }) {
  const def = WIDGETS[it.type];
  const caps = useLive((s) => s.overview?.capabilities);
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: it.id, disabled: !editing });
  const unsupported = !!def.needs && caps && !caps[def.needs];
  const style = { transform: CSS.Translate.toString(transform), transition, "--i": index } as CSSProperties;
  const Body = def.Body;
  const cls = `w ${it.size}${def.metal && !unsupported ? " metal" : ""}${def.bare && !unsupported ? " bare" : ""}${isDragging ? " lift" : ""}${unsupported ? " unsupported" : ""}`;
  if (unsupported && !editing) return null;
  return (
    <article ref={setNodeRef} style={style} className={cls} aria-label={def.name}>
      {unsupported ? (
        <>
          <b style={{ color: "var(--ink)", fontWeight: 500 }}>{def.name}</b>
          <span>This host doesn&apos;t report sensor data, so the widget stays hidden outside edit mode.</span>
        </>
      ) : def.metal ? (
        <>
          <Metal />
          <div className="in">
            <Body size={it.size} />
          </div>
        </>
      ) : (
        <Body size={it.size} />
      )}
      {editing && (
        <div className="tools" role="toolbar" aria-label={`${def.name} widget`}>
          <button className="tbtn grip" type="button" ref={setActivatorNodeRef} {...listeners} {...attributes} aria-label={`Drag to move ${def.name}. Space to pick up, arrows to move.`}>
            <GripVertical size={14} />
          </button>
          {def.sizes.length > 1 && (
            <span className="szs">
              {def.sizes.map((s) => (
                <button key={s} className="tbtn" type="button" aria-pressed={s === it.size} aria-label={SIZE_NAME[s]} onClick={() => onSize(s)}>
                  {s.toUpperCase()}
                </button>
              ))}
            </span>
          )}
          <button className="tbtn" type="button" disabled={index === 0} aria-label={`Move ${def.name} earlier`} onClick={() => onMove(-1)}>
            <ChevronLeft size={14} />
          </button>
          <button className="tbtn" type="button" disabled={index === count - 1} aria-label={`Move ${def.name} later`} onClick={() => onMove(1)}>
            <ChevronRight size={14} />
          </button>
          <button className="tbtn" type="button" aria-label={`Remove ${def.name}`} onClick={onRemove}>
            <X size={14} />
          </button>
        </div>
      )}
    </article>
  );
}

export function Home({ prefs }: { prefs: Prefs }) {
  const router = useRouter();
  const params = useSearchParams();
  const toast = useLive((s) => s.toast);
  const caps = useLive((s) => s.overview?.capabilities);
  const [layout, setLayout] = useState<WidgetItem[]>(() => (prefs.layout ?? presetLayout(prefs.preset)).filter((w) => WIDGETS[w.type]));
  const editParam = params.get("edit") === "1";
  const [editing, setEditing] = useState(editParam);
  const [seenParam, setSeenParam] = useState(editParam);
  if (editParam !== seenParam) {
    setSeenParam(editParam);
    if (editParam) setEditing(true);
  }
  const [adding, setAdding] = useState(false);
  const [, setActive] = useState<string | null>(null);
  const saveT = useRef(0);

  useEffect(() => {
    if (editParam) router.replace("/", { scroll: false });
  }, [editParam, router]);

  const pending = useRef<WidgetItem[] | null | undefined>(undefined);
  const flush = useCallback(
    (keepalive = false) => {
      clearTimeout(saveT.current);
      if (pending.current === undefined) return;
      const layout = pending.current;
      pending.current = undefined;
      api("/api/prefs", { method: "PUT", body: { layout }, keepalive }).catch((e) => toast({ text: `Couldn't save the layout. ${errText(e)}`, bad: true }));
    },
    [toast],
  );
  const commit = useCallback(
    (next: WidgetItem[] | null) => {
      if (next) setLayout(next);
      pending.current = next;
      clearTimeout(saveT.current);
      saveT.current = window.setTimeout(() => flush(), 400);
    },
    [flush],
  );
  useEffect(() => {
    const onHide = () => flush(true);
    addEventListener("pagehide", onHide);
    return () => {
      removeEventListener("pagehide", onHide);
      flush(true);
    };
  }, [flush]);

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const onStart = (e: DragStartEvent) => setActive(String(e.active.id));
  const onEnd = (e: DragEndEvent) => {
    setActive(null);
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    const from = layout.findIndex((w) => w.id === active.id);
    const to = layout.findIndex((w) => w.id === over.id);
    commit(arrayMove(layout, from, to));
  };

  const have = useMemo(() => new Set(layout.map((w) => w.type)), [layout]);
  const avail = Object.entries(WIDGETS).filter(([t, d]) => !have.has(t) && (!d.needs || !caps || caps[d.needs]));

  const remove = (id: string) => {
    const prev = layout;
    const it = layout.find((w) => w.id === id);
    commit(layout.filter((w) => w.id !== id));
    toast({ text: `${it ? WIDGETS[it.type].name : "Widget"} removed`, action: { label: "Undo", run: () => commit(prev) } });
  };
  const reset = () => {
    const prev = layout;
    commit(presetLayout(prefs.preset));
    toast({ text: `Back to the ${PRESETS[prefs.preset]?.name ?? "Overview"} layout`, action: { label: "Undo", run: () => commit(prev) } });
  };

  return (
    <div className="view-in">
      <Hero editing={editing} onCustomize={() => setEditing(true)} />
      {editing && (
        <div className="editbar">
          <p>
            <b>Editing your home screen</b>Drag a widget by its handle, or use the arrows. Changes save as you go.
          </p>
          <button className="btn pri sm" type="button" onClick={() => setAdding(true)}>
            <Plus size={14} />
            Add widget
          </button>
          <button className="btn ghost sm" type="button" onClick={reset}>
            <RotateCcw size={13} />
            Reset to default
          </button>
          <button className="btn light sm" type="button" onClick={() => setEditing(false)}>
            Done
          </button>
        </div>
      )}
      <DndContext id="home-grid" sensors={sensors} collisionDetection={closestCenter} onDragStart={onStart} onDragEnd={onEnd} onDragCancel={() => setActive(null)}>
        <SortableContext items={layout.map((w) => w.id)} strategy={rectSortingStrategy}>
          <div className={`wgrid${editing ? " editing" : ""}`}>
            {layout.map((it, i) => (
              <Widget
                key={it.id}
                it={it}
                index={i}
                count={layout.length}
                editing={editing}
                onSize={(s) => commit(layout.map((w) => (w.id === it.id ? { ...w, size: s } : w)))}
                onMove={(d) => commit(arrayMove(layout, i, i + d))}
                onRemove={() => remove(it.id)}
              />
            ))}
            {layout.length === 0 && (
              <div className="empty-card w l">
                <b>Your home screen is empty</b>
                <span>Add widgets one by one, or reset to the starting layout.</span>
                <button className="btn ghost sm" type="button" onClick={() => setAdding(true)}>
                  <Plus size={14} />
                  Add widget
                </button>
              </div>
            )}
          </div>
        </SortableContext>
      </DndContext>
      <Sheet open={adding} onClose={() => setAdding(false)} title="Add a widget" sub="Widgets join the end of your home screen. Drag them where you want.">
        <div className="wlist" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {avail.length === 0 && <p className="empty">Every widget is already on your home screen.</p>}
          {avail.map(([t, d]) => (
            <div key={t} className="trow2">
              <span className="glyph lg">
                <d.icon size={18} strokeWidth={1.75} />
              </span>
              <div className="tt2">
                <b>{d.name}</b>
                <small>{d.desc}</small>
              </div>
              <button
                className="btn ghost sm"
                type="button"
                onClick={() => {
                  commit([...layout, { id: uid(), type: t, size: d.size }]);
                  toast({ text: `${d.name} added to the end` });
                }}
              >
                Add
              </button>
            </div>
          ))}
        </div>
      </Sheet>
    </div>
  );
}
