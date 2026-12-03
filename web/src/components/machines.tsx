"use client";

import { ExternalLink, Plus, Power, RotateCw, Search } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { GuestGlyph } from "@/client/icons";
import { guestKind, useLive } from "@/client/store";
import { bytes, duration, pct, plural } from "@/lib/format";
import type { Guest } from "@/lib/types";
import { STATUS_TEXT } from "./guest";
import { Removed } from "./removed";
import { Meter, Seg } from "./ui";

type Filter = "all" | "running" | "stopped" | "qemu" | "lxc";

function Row({ g }: { g: Guest }) {
  const busy = useLive((s) => !!s.busy[g.id]);
  const act = useLive((s) => s.guestAction);
  const open = () => useLive.getState().openGuest(g.id);
  const risky = useLive((s) => !!s.overview?.atRisk?.includes(g.id));
  const run = g.status === "running";
  return (
    <div
      className="tr rowbtn"
      role="button"
      tabIndex={0}
      aria-label={`${g.name}, ${STATUS_TEXT[g.status]}${risky ? ", uses a failing disk" : ""}`}
      onClick={open}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          open();
        }
      }}
    >
      <div className="who">
        <GuestGlyph g={g} />
        <div>
          <b>{g.name}</b>
          <small style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <i className={`sd ${g.status}`} />
            {STATUS_TEXT[g.status]}
            {g.status === "installing" && g.progress !== undefined ? `, ${pct(g.progress)}` : ""}
            {risky && ","}
            {risky && <span className="alert-ink">uses a failing disk</span>}
          </small>
        </div>
      </div>
      <div className="cell c-type">
        {guestKind(g)} {g.vmid}
        <small>{g.node}</small>
      </div>
      <div className="cell c-cpu">
        {run ? pct(g.cpu) : "–"}
        <small>{plural(g.cores, "core")}</small>
        <Meter value={run ? g.cpu : 0} />
      </div>
      <div className="cell c-mem">
        {run ? bytes(g.mem) : "–"}
        <small>of {bytes(g.maxmem)}</small>
        <Meter value={run && g.maxmem ? g.mem / g.maxmem : 0} tone={run && g.maxmem && g.mem / g.maxmem > 0.92 ? "bad" : undefined} />
      </div>
      <div className="cell c-disk">
        {g.maxdisk ? bytes(g.maxdisk) : "–"}
        <small>{g.disk ? `${bytes(g.disk)} used` : ""}</small>
      </div>
      <div className="cell c-up">
        <span className="ip">{g.ip ?? (run ? "No address yet" : "–")}</span>
        <small>{run ? `up ${duration(g.uptime)}` : ""}</small>
      </div>
      <div className="end" onClick={(e) => e.stopPropagation()}>
        {g.app?.url && run && (
          <a className="iconbtn sm" href={g.app.url} target="_blank" rel="noreferrer" aria-label={`Open ${g.name}`} title="Open">
            <ExternalLink size={14} />
          </a>
        )}
        {g.status === "stopped" && (
          <button className="iconbtn sm" type="button" disabled={busy} aria-label={`Start ${g.name}`} title="Start" onClick={() => act(g, "start")}>
            <Power size={14} />
          </button>
        )}
        {run && (
          <button className="iconbtn sm" type="button" disabled={busy} aria-label={`Restart ${g.name}`} title="Restart" onClick={() => act(g, "reboot")}>
            <RotateCw size={14} />
          </button>
        )}
      </div>
    </div>
  );
}

export function Machines() {
  const ov = useLive((s) => s.overview);
  const [f, setF] = useState<Filter>("all");
  const [q, setQ] = useState("");
  const [node, setNode] = useState("all");
  const all = (ov?.guests ?? []).filter((g) => !g.template);
  const list = all.filter(
    (g) =>
      (f === "all" || (f === "running" && g.status === "running") || (f === "stopped" && g.status !== "running") || g.type === f) &&
      (node === "all" || g.node === node) &&
      (!q || `${g.name} ${g.vmid} ${g.ip ?? ""} ${g.tags.join(" ")}`.toLowerCase().includes(q.toLowerCase())),
  );
  const vms = all.filter((g) => g.type === "qemu").length;
  return (
    <div className="view-in">
      <div className="page-head">
        <div>
          <p className="lbl">
            {vms} virtual machines and {all.length - vms} containers
          </p>
          <h1>Machines</h1>
        </div>
        <div className="acts">
          <Link className="btn pri sm" href="/apps">
            <Plus size={14} />
            Install app
          </Link>
        </div>
      </div>
      <div className="filters">
        <Seg
          label="Show"
          value={f}
          onChange={setF}
          options={[
            { value: "all", label: "All" },
            { value: "running", label: "Running" },
            { value: "stopped", label: "Stopped" },
            { value: "qemu", label: "VMs" },
            { value: "lxc", label: "Containers" },
          ]}
        />
        {ov && ov.nodes.length > 1 && (
          <Seg label="Node" value={node} onChange={setNode} options={[{ value: "all", label: "Every node" }, ...ov.nodes.map((n) => ({ value: n.name, label: n.name }))]} />
        )}
        <label className="search" style={{ marginLeft: "auto" }}>
          <Search size={15} />
          <span className="vh">Filter machines</span>
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, ID or address" />
        </label>
      </div>
      <div className="table" role="table" aria-label="Machines">
        <div className="tr th" role="row">
          <span>Name</span>
          <span className="c-type">Type</span>
          <span className="c-cpu">CPU</span>
          <span className="c-mem">Memory</span>
          <span className="c-disk">Disk</span>
          <span className="c-up">Address</span>
          <span />
        </div>
        {!ov && <p className="empty" style={{ padding: 18 }}>Loading machines…</p>}
        {ov && list.map((g) => <Row key={g.id} g={g} />)}
        {ov && !list.length && <p className="empty" style={{ padding: 18 }}>{all.length ? "No machine matches these filters." : "No VMs or containers yet. Install an app to create the first one."}</p>}
      </div>
      <Removed />
    </div>
  );
}
