"use client";

import { CircleAlert, FolderPlus, HardDrive, Link2, Plus } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api, errHint, errText } from "@/client/api";
import { NO_GUESTS, useLive } from "@/client/store";
import { andList, bytes, diskSize, pct } from "@/lib/format";
import type { Disk, Share, StorageView } from "@/lib/types";
import { Metal } from "./chrome";
import { CopyBox, Meter, Modal, Spinner } from "./ui";

function CreateShare({ open, onClose, view, onDone }: { open: boolean; onClose: () => void; view: StorageView; onDone: (s: Share) => void }) {
  // Only storage that holds files can hold a folder: ZFS, plain directories and btrfs. LVM is block storage.
  const pools = view.pools.filter((p) => p.active && !p.shared && ["zfspool", "dir", "btrfs"].includes(p.type));
  const [name, setName] = useState("");
  const [pool, setPool] = useState(() => {
    const ok = pools.filter((p) => !p.atRisk).sort((a, b) => b.total - b.used - (a.total - a.used));
    return ok[0]?.id ?? pools[0]?.id ?? "";
  });
  const [err, setErr] = useState<{ m: string; h?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const p = pools.find((x) => x.id === pool);
  const submit = async () => {
    if (!p) return;
    setBusy(true);
    setErr(null);
    try {
      const s = await api<Share>("/api/shares", { body: { name: name.trim(), pool: p.name, node: p.node } });
      onDone(s);
      setName("");
    } catch (e) {
      setErr({ m: errText(e), h: errHint(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="New shared folder"
      sub="A folder on your server that several apps can read and write."
      footer={
        <>
          <p className="err">{err?.m}</p>
          <button className="btn ghost sm" type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="btn pri sm" type="submit" form="share-form" disabled={busy || !name.trim()}>
            {busy && <Spinner size={13} />}Create folder
          </button>
        </>
      }
    >
      <form
        id="share-form"
        style={{ display: "grid", gap: 14 }}
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <label className="fld">
          <span>Name</span>
          <input className="mono" value={name} onChange={(e) => setName(e.target.value.toLowerCase())} placeholder="media" spellCheck={false} autoFocus maxLength={32} />
          <small>Lowercase letters, numbers and dashes. It becomes the folder name.</small>
        </label>
        <label className="fld">
          <span>On</span>
          <select value={pool} onChange={(e) => setPool(e.target.value)}>
            {pools.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name} on {x.node}, {bytes(x.total - x.used)} free{x.atRisk ? " (disk failing)" : ""}
              </option>
            ))}
          </select>
        </label>
        {!pools.length && <p className="sub">None of this server&apos;s storage can hold folders. Shared folders need a ZFS pool or a directory storage, which you can add in Proxmox under Datacenter, then Storage.</p>}
        {err?.h && <p className="sub">{err.h}</p>}
      </form>
    </Modal>
  );
}

function AttachShare({ share, onClose, onDone }: { share: Share | null; onClose: () => void; onDone: () => void }) {
  const guests = useLive((s) => s.overview?.guests) ?? NO_GUESTS;
  const toast = useLive((s) => s.toast);
  const cands = guests.filter((g) => g.type === "lxc" && !g.template && g.node === share?.node && !share?.mounts.some((m) => m.guest === g.id));
  const [id, setId] = useState("");
  const [path, setPath] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState(share);
  if (share !== last) {
    setLast(share);
    setId(cands[0]?.id ?? "");
    setPath(share ? `/mnt/${share.name}` : "");
    setErr(null);
  }
  const submit = async () => {
    if (!share) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ needsRestart: boolean }>("/api/shares/attach", { body: { share: share.id, id, path } });
      const g = guests.find((x) => x.id === id);
      toast({ text: `${share.name} is now at ${path} in ${g?.name ?? "the app"}`, sub: r.needsRestart ? "Restart the app to see it." : undefined });
      onDone();
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open={!!share}
      onClose={onClose}
      title={`Give an app access to ${share?.name ?? ""}`}
      sub="The app sees it as one of its own folders. Apps on the same server only; full computers (VMs) need a network share instead."
      footer={
        <>
          <p className="err">{err}</p>
          <button className="btn ghost sm" type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="btn pri sm" type="submit" form="attach-form" disabled={busy || !id || !path.startsWith("/")}>
            {busy && <Spinner size={13} />}Give access
          </button>
        </>
      }
    >
      <form
        id="attach-form"
        style={{ display: "grid", gap: 14 }}
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        {cands.length ? (
          <label className="fld">
            <span>App</span>
            <select value={id} onChange={(e) => setId(e.target.value)}>
              {cands.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name} ({g.vmid})
                </option>
              ))}
            </select>
          </label>
        ) : (
          <p className="empty">No other apps on {share?.node} can use shared folders.</p>
        )}
        <label className="fld">
          <span>Folder inside the app</span>
          <input className="mono" value={path} onChange={(e) => setPath(e.target.value)} spellCheck={false} />
        </label>
      </form>
    </Modal>
  );
}

/** Under a failing disk: the apps and shared folders that would go with it, each a link. */
function AtRisk({ disk, view }: { disk: Disk; view: StorageView }) {
  const guests = useLive((s) => s.overview?.guests ?? NO_GUESTS);
  const pools = view.pools.filter((p) => p.node === disk.node && (disk.pools?.length ? disk.pools.includes(p.name) : p.atRisk));
  const names = new Set(pools.map((p) => p.name));
  const shares = view.shares.filter((s) => s.node === disk.node && ((s.pool && names.has(s.pool)) || pools.some((p) => s.hostPath.startsWith(`/${p.name}/`))));
  const own = new Set(pools.flatMap((p) => p.guests ?? []));
  const users = new Set(shares.flatMap((s) => s.mounts.map((m) => m.guest)));
  const runHere = guests.filter((g) => own.has(g.id));
  const useHere = guests.filter((g) => users.has(g.id) && !own.has(g.id));
  if (!runHere.length && !shares.length) return null;
  return (
    <p className="atrisk">
      {runHere.length > 0 && (
        <>
          <Names list={runHere} /> {runHere.length === 1 ? "runs" : "run"} from this disk. Back {runHere.length === 1 ? "it" : "them"} up to another disk from {runHere.length === 1 ? "its" : "their"} details.{" "}
        </>
      )}
      {shares.length > 0 && (
        <>
          It holds the shared {shares.length === 1 ? "folder" : "folders"} {andList(shares.map((s) => s.name))}
          {useHere.length > 0 && (
            <>
              , used by <Names list={useHere} />
            </>
          )}
          . App backups leave shared folders out, so copy {shares.length === 1 ? "it" : "them"} to another disk.
        </>
      )}
    </p>
  );
}

/** Machine names as links that open each one. */
function Names({ list }: { list: { id: string; name: string }[] }) {
  return list.map((g, i) => (
    <span key={g.id}>
      {i > 0 ? (i === list.length - 1 ? " and " : ", ") : ""}
      <a href={`/machines?machine=${encodeURIComponent(g.id)}`}>{g.name}</a>
    </span>
  ));
}

export function Storage() {
  const [view, setView] = useState<StorageView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [attach, setAttach] = useState<Share | null>(null);
  const [fresh, setFresh] = useState<Share | null>(null);
  const multi = useLive((s) => (s.overview?.nodes.length ?? 1) > 1);
  const load = useCallback(async () => {
    try {
      setView(await api<StorageView>("/api/storage"));
      setErr(null);
    } catch (e) {
      setErr(errText(e));
    }
  }, []);
  useEffect(() => {
    const t0 = setTimeout(load, 0);
    const t = setInterval(load, 10000);
    return () => {
      clearTimeout(t0);
      clearInterval(t);
    };
  }, [load]);

  const total = view?.pools.reduce((s, p) => s + p.total, 0) ?? 0;
  const used = view?.pools.reduce((s, p) => s + p.used, 0) ?? 0;
  const bad = view?.disks.filter((d) => d.health === "warning" || d.health === "failed") ?? [];

  return (
    <div className="view-in">
      <div className="page-head">
        <div>
          <p className="lbl">{view ? `${bytes(used)} used of ${bytes(total)}` : "Reading pools and disks"}</p>
          <h1>Storage</h1>
          {bad.length > 0 && <p className="hsub alert-ink">{bad.length === 1 ? `Disk ${bad[0].dev.replace("/dev/", "")} needs attention. Details below.` : `${bad.length} disks need attention. Details below.`}</p>}
        </div>
        <div className="acts">
          <button className="btn pri sm" type="button" onClick={() => setCreating(true)} disabled={!view}>
            <FolderPlus size={14} />
            New shared folder
          </button>
        </div>
      </div>
      {err && (
        <p className="note warn" style={{ marginTop: 16 }}>
          <CircleAlert size={15} />
          <span>{err}</span>
        </p>
      )}
      {!view && !err && (
        <p className="muted" style={{ marginTop: 24, display: "flex", gap: 8, alignItems: "center" }}>
          <Spinner /> Loading
        </p>
      )}
      {view && (
        <>
          <section className="section" aria-labelledby="pools-h">
            <header>
              <h2 id="pools-h">Storage pools</h2>
              <p>Space your apps and machines use for their files, backups and installers.</p>
            </header>
            <div className="poolgrid">
              {view.pools.map((p) => {
                const u = p.total ? p.used / p.total : 0;
                return (
                  <article key={p.id} className="pool card">
                    <Metal />
                    <div className="wh">
                      <HardDrive size={15} strokeWidth={1.75} />
                      <span>
                        {p.name}
                        {multi ? ` on ${p.node}` : ""}
                      </span>
                      {p.atRisk && <span className="pill bad" style={{ marginLeft: "auto" }}>Disk failing</span>}
                    </div>
                    <div className="big">
                      {pct(u)} <small>full</small>
                    </div>
                    <div className="sub">
                      {bytes(p.used)} of {bytes(p.total)}, {bytes(p.total - p.used)} free
                    </div>
                    <Meter value={u} thick tone={p.atRisk || u > 0.9 ? "bad" : undefined} />
                    <div className="tagrow">
                      {p.content.slice(0, 4).map((c) => (
                        <span key={c} className="pill line">
                          {({ images: "VM disks", rootdir: "App disks", backup: "Backups", iso: "Installers", vztmpl: "App templates", snippets: "Scripts", import: "Imports" } as Record<string, string>)[c] ?? c}
                        </span>
                      ))}
                      {p.shared && <span className="pill line">Shared</span>}
                    </div>
                  </article>
                );
              })}
            </div>
          </section>

          <section className="section" aria-labelledby="disks-h">
            <header>
              <h2 id="disks-h">Disks</h2>
              <p>Each disk checks its own health. Replace one before it fails.</p>
            </header>
            <div className="table">
              {view.disks.map((d) => (
                <div key={`${d.node}${d.dev}`} className={`diskrow${d.health === "warning" || d.health === "failed" ? " warn" : ""}`}>
                  <span className="glyph lg">
                    <HardDrive size={18} strokeWidth={1.75} />
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <b>
                      {d.dev.replace("/dev/", "")}, {d.model}
                    </b>
                    <small>
                      {d.kind.toUpperCase()}, {diskSize(d.size)}
                      {multi ? ` on ${d.node}` : ""}
                      {d.usedBy ? `, holds ${d.usedBy}` : ""}
                      {d.note ? `. ${d.note}` : ""}
                    </small>
                    {(d.health === "warning" || d.health === "failed") && <AtRisk disk={d} view={view} />}
                  </div>
                  <div className="hide-s" style={{ textAlign: "right", fontSize: 12.5 }}>
                    {d.wearout !== undefined && <div>{100 - d.wearout}% worn</div>}
                    {d.tempC !== undefined && <div className="muted">{Math.round(d.tempC)} °C</div>}
                  </div>
                  <span className={`pill${d.health === "ok" ? "" : d.health === "unknown" ? " line" : " bad"}`}>
                    {d.health === "ok" ? "Healthy" : d.health === "unknown" ? "No data" : d.health === "failed" ? "Failed" : "Replace soon"}
                  </span>
                </div>
              ))}
              {!view.disks.length && <p className="empty" style={{ padding: 18 }}>No disks reported. The dashboard may not have permission to read disk health.</p>}
            </div>
          </section>

          <section className="section" aria-labelledby="shares-h">
            <header>
              <h2 id="shares-h">Shared folders</h2>
              <p>One folder that several apps can use. Good for movies, music and photos.</p>
            </header>
            {fresh?.setup && (
              <div className="note" style={{ flexDirection: "column", marginBottom: 12 }}>
                <span>
                  <b>One step left for {fresh.name}.</b> Run this once in the Proxmox shell to create the folder on the host:
                </span>
                <CopyBox text={fresh.setup} />
                <button className="btn ghost sm" type="button" style={{ alignSelf: "flex-start" }} onClick={() => setFresh(null)}>
                  Done
                </button>
              </div>
            )}
            <div className="table">
              {view.shares.map((s) => (
                <div key={s.id} className="sharerow">
                  <span className="glyph lg">
                    <Link2 size={18} strokeWidth={1.75} />
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <b>{s.name}</b>
                    <small className="mono">
                      {s.hostPath}
                      {multi ? ` on ${s.node}` : ""}
                      {s.used ? `, ${bytes(s.used)}` : ""}
                    </small>
                    <div className="mounts">
                      {s.mounts.length ? (
                        s.mounts.map((m) => (
                          <span key={m.guest} className="pill line" title={m.path}>
                            {m.guestName} at {m.path}
                          </span>
                        ))
                      ) : (
                        <span className="sub" style={{ margin: 0 }}>
                          No app uses it yet
                        </span>
                      )}
                    </div>
                  </div>
                  <button className="btn ghost sm" type="button" onClick={() => setAttach(s)}>
                    <Plus size={14} />
                    Give an app access
                  </button>
                </div>
              ))}
              {!view.shares.length && (
                <div className="empty-card" style={{ border: 0 }}>
                  <b>No shared folders yet</b>
                  <span>Make one for your media or photos, then add it to the apps that need it.</span>
                </div>
              )}
            </div>
          </section>
          <CreateShare
            open={creating}
            onClose={() => setCreating(false)}
            view={view}
            onDone={(s) => {
              setCreating(false);
              setFresh(s.setup ? s : null);
              useLive.getState().toast({ text: `Shared folder ${s.name} created` });
              load();
            }}
          />
          <AttachShare
            share={attach}
            onClose={() => setAttach(null)}
            onDone={() => {
              setAttach(null);
              load();
            }}
          />
        </>
      )}
    </div>
  );
}
