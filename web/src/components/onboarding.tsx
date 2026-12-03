"use client";

import { ArrowLeft, Cable, Check, ChevronRight, FlaskConical, Info, Lock, RefreshCw, Server, Wifi } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { api, errHint, errText } from "@/client/api";
import { BRAND } from "@/lib/brand";
import { bytes, duration } from "@/lib/format";
import type { NetworkView, Overview, Status, WifiNetwork } from "@/lib/types";
import { Backdrop, Logo, Metal } from "./chrome";
import { ConnectionForm } from "./connection";
import { Spinner } from "./ui";
import { PRESETS, WIDGETS } from "./widgets";

type Step = "welcome" | "connect" | "machine" | "home";
const LABEL: Record<Step, string> = { welcome: "Welcome", connect: "Connect your host", machine: "Your machine and network", home: "Home screen" };

function Bars({ dbm }: { dbm: number }) {
  const n = dbm > -55 ? 4 : dbm > -65 ? 3 : dbm > -75 ? 2 : 1;
  return (
    <span className="bars" aria-label={`Signal ${n} of 4`}>
      {[0, 1, 2, 3].map((i) => (
        <i key={i} className={i < n ? "on" : undefined} />
      ))}
    </span>
  );
}

function WifiPane({ node }: { node: string }) {
  const [nets, setNets] = useState<WifiNetwork[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [joined, setJoined] = useState<{ ssid: string; address: string } | null>(null);
  const fetchNets = useCallback(
    () =>
      api<WifiNetwork[]>(`/api/network/wifi?node=${encodeURIComponent(node)}`)
        .then(setNets)
        .catch((e) => setErr(errText(e))),
    [node],
  );
  const scan = () => {
    setNets(null);
    fetchNets();
  };
  useEffect(() => {
    fetchNets();
  }, [fetchNets]);
  const join = async (ssid: string) => {
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ address: string }>("/api/network/wifi", { body: { node, ssid, password: pw } });
      setJoined({ ssid, address: r.address });
      setOpen(null);
      setPw("");
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div className="wifi-head">
        <b>Networks near {node}</b>
        <button className="btn ghost sm" type="button" onClick={scan}>
          <RefreshCw size={13} />
          Scan again
        </button>
      </div>
      <div className="wifi-list" aria-live="polite">
        {!nets && (
          <p className="muted" style={{ display: "flex", gap: 10, padding: 16 }}>
            <Spinner /> Looking for networks
          </p>
        )}
        {nets?.map((n) => {
          const conn = joined ? joined.ssid === n.ssid : n.connected;
          return (
            <div key={n.ssid} className={`net${conn ? " conn" : ""}`}>
              <button type="button" className="net-row" aria-expanded={open === n.ssid} onClick={() => setOpen(open === n.ssid ? null : n.ssid)}>
                <Bars dbm={n.signal} />
                <span className="ssid">{n.ssid}</span>
                <small>{conn ? `Connected${joined?.ssid === n.ssid ? `, ${joined.address}` : ""}` : n.band}</small>
                {n.secure && <Lock size={13} />}
              </button>
              {open === n.ssid && !conn && (
                <form
                  className="net-join"
                  onSubmit={(e) => {
                    e.preventDefault();
                    join(n.ssid);
                  }}
                >
                  {n.secure && (
                    <label className="fld">
                      <span>Password for {n.ssid}</span>
                      <input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoFocus autoComplete="off" />
                    </label>
                  )}
                  <button className="btn pri sm" type="submit" disabled={busy} style={{ height: 40 }}>
                    {busy && <Spinner size={13} />}
                    {busy ? "Connecting" : "Join"}
                  </button>
                  {err && <p className="err" style={{ width: "100%", fontSize: 12.5 }}>{err}</p>}
                </form>
              )}
            </div>
          );
        })}
      </div>
      <p className="note">
        <Info size={15} />
        <span>On Wi-Fi, apps share this machine&apos;s address. Plug in a cable later and each app gets its own address on your network.</span>
      </p>
    </div>
  );
}

function MachineStep({ ov, status }: { ov: Overview | null; status: Status }) {
  const node = ov?.nodes[0];
  const [net, setNet] = useState<NetworkView | null>(null);
  const [link, setLink] = useState<"cable" | "wifi">("cable");
  useEffect(() => {
    if (!node) return;
    api<NetworkView>(`/api/network?node=${encodeURIComponent(node.name)}`)
      .then(setNet)
      .catch(() => setNet({ node: node.name, interfaces: [], wifi: false }));
  }, [node]);
  if (!ov || !node)
    return (
      <p className="muted" style={{ display: "flex", gap: 8 }}>
        <Spinner /> Reading the host
      </p>
    );
  const disks = ov.disks.filter((d) => d.node === node.name);
  const eth = net?.interfaces.find((i) => i.kind === "bridge" && i.address) ?? net?.interfaces.find((i) => i.address);
  return (
    <>
      <h2>This is {node.name}</h2>
      <p className="lead">
        {ov.nodes.length > 1 ? `It's one of ${ov.nodes.length} servers in ${ov.cluster}. ` : ""}Check it looks right{status.mode === "demo" ? "" : ". Nothing here changes the host"}.
      </p>
      <div className="hw">
        <Metal />
        <div className="hw-in">
          {node.model && (
            <div>
              <span>Model</span>
              <b>{node.model}</b>
            </div>
          )}
          <div>
            <span>Processor</span>
            <b>
              {node.cpuModel}, {node.cores} cores
            </b>
          </div>
          <div>
            <span>Memory</span>
            <b>{bytes(node.memTotal)}</b>
          </div>
          {disks.length > 0 && (
            <div>
              <span>Disks</span>
              <b>{disks.map((d) => `${bytes(d.size, 0)} ${d.kind.toUpperCase()}`).join(", ")}</b>
            </div>
          )}
          <div>
            <span>Proxmox VE</span>
            <b>
              {node.pveVersion}, up {duration(node.uptime)}
            </b>
          </div>
        </div>
      </div>
      {net?.wifi ? (
        <>
          <div className="choice" role="radiogroup" aria-label="Connection type">
            <button className="opt" type="button" role="radio" aria-checked={link === "cable"} onClick={() => setLink("cable")}>
              <span className="oi">
                <Cable size={20} strokeWidth={1.75} />
              </span>
              <span className="ot">
                <b>Cable</b>
                <small>{eth?.address ? `Plugged in, address ${eth.address.split("/")[0]}` : "Plugged in"}</small>
              </span>
              <span className="tick">
                <Check size={16} />
              </span>
            </button>
            <button className="opt" type="button" role="radio" aria-checked={link === "wifi"} onClick={() => setLink("wifi")}>
              <span className="oi">
                <Wifi size={20} strokeWidth={1.75} />
              </span>
              <span className="ot">
                <b>Wi-Fi</b>
                <small>{net.interfaces.find((i) => i.kind === "wireless")?.ssid ? `On ${net.interfaces.find((i) => i.kind === "wireless")!.ssid}` : "Not joined yet. Pick a network"}</small>
              </span>
              <span className="tick">
                <Check size={16} />
              </span>
            </button>
          </div>
          {link === "wifi" && <WifiPane node={node.name} />}
        </>
      ) : (
        <div className="ifaces">
          {(net?.interfaces ?? []).filter((i) => i.kind !== "other").slice(0, 5).map((i) => (
            <div className="iface" key={i.name}>
              <span className="glyph">{i.kind === "wireless" ? <Wifi size={15} /> : <Cable size={15} />}</span>
              <div className="dt">
                <b>{i.name}</b>
                <small>
                  {i.kind === "bridge" ? "Bridge" : i.kind === "bond" ? "Bond" : i.kind === "vlan" ? "VLAN" : "Ethernet"}
                  {i.address ? `, ${i.address.split("/")[0]}` : ""}
                  {i.ports ? `, through ${i.ports}` : ""}
                </small>
              </div>
              <span className={`pill${i.active ? "" : " line"}`}>{i.active ? "Connected" : "Unplugged"}</span>
            </div>
          ))}
          {net && net.interfaces.length === 0 && <p className="sub">No network details were returned for this node.</p>}
          {status.mode === "proxmox" && <p className="sub">Network settings stay in the Proxmox web interface. This dashboard only reads them.</p>}
        </div>
      )}
    </>
  );
}

export function Onboarding({ status: initial }: { status: Status }) {
  const router = useRouter();
  const [status, setStatus] = useState(initial);
  const [mode, setMode] = useState<"demo" | "proxmox">(initial.mode === "proxmox" ? "proxmox" : "demo");
  const [step, setStep] = useState<Step>("welcome");
  const [ov, setOv] = useState<Overview | null>(null);
  const [preset, setPreset] = useState("overview");
  const [err, setErr] = useState<{ m: string; h?: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const steps: Step[] = mode === "proxmox" && !status.locked ? ["welcome", "connect", "machine", "home"] : ["welcome", "machine", "home"];
  const idx = steps.indexOf(step);

  useEffect(() => {
    if (step !== "machine") return;
    api<Overview>("/api/overview")
      .then(setOv)
      .catch((e) => setErr({ m: errText(e), h: errHint(e) }));
  }, [step, status]);

  const next = async () => {
    setErr(null);
    if (step === "welcome") {
      if (mode === "demo" && status.mode !== "demo") {
        setBusy(true);
        try {
          const r = await api<{ status: Status }>("/api/connection", { method: "PUT", body: { mode: "demo" } });
          setStatus(r.status);
        } catch (e) {
          setBusy(false);
          return setErr({ m: errText(e), h: errHint(e) });
        }
        setBusy(false);
      }
      if (mode === "proxmox" && status.locked && status.mode !== "proxmox") return setErr({ m: "The server is set to demo mode with STEROIDS_MODE." });
      setStep(steps[1]);
      return;
    }
    if (step === "connect") {
      if (status.mode !== "proxmox") return setErr({ m: "Test and save the connection first." });
      setStep("machine");
      return;
    }
    if (step === "machine") return setStep("home");
    setBusy(true);
    try {
      await api("/api/prefs", { method: "PUT", body: { preset, layout: null, onboarded: true } });
      router.replace("/");
      router.refresh();
    } catch (e) {
      setErr({ m: errText(e), h: errHint(e) });
      setBusy(false);
    }
  };

  return (
    <>
      <Backdrop />
      <div className="app">
        <section className="setup" aria-label="First-time setup">
          <aside className="s-side">
            <div className="brand">
              <Logo />
              <span>
                <b>{BRAND.name}</b>
                <small>First-time setup</small>
              </span>
            </div>
            <ol className="steps">
              {steps.map((s, i) => (
                <li key={s}>
                  <button className={`stp${i < idx ? " done" : ""}`} type="button" aria-current={s === step ? "step" : undefined} disabled={i >= idx} onClick={() => i < idx && setStep(s)}>
                    <span className="n">{i < idx ? <Check size={13} /> : i + 1}</span>
                    <span className="lab">{LABEL[s]}</span>
                  </button>
                </li>
              ))}
            </ol>
          </aside>
          <div className="s-panel card">
            <div className="step" key={step}>
              {step === "welcome" && (
                <>
                  <p className="greet">{BRAND.tagline}</p>
                  <h1>Let&apos;s set up your lab</h1>
                  <p className="lead">See every machine and app on your Proxmox host in one calm place, start and stop them, and install new ones in a couple of clicks. Pick what to show first. You can switch any time in Settings.</p>
                  <div className="choice" role="radiogroup" aria-label="What to show">
                    <button className="opt" type="button" role="radio" aria-checked={mode === "demo"} onClick={() => setMode("demo")} disabled={status.locked && status.mode === "proxmox"}>
                      <span className="oi">
                        <FlaskConical size={20} strokeWidth={1.75} />
                      </span>
                      <span className="ot">
                        <b>Try the demo lab</b>
                        <small>Two simulated servers with apps, a failing disk and backups. Nothing real is touched.</small>
                      </span>
                      <span className="tick">
                        <Check size={16} />
                      </span>
                    </button>
                    <button className="opt" type="button" role="radio" aria-checked={mode === "proxmox"} onClick={() => setMode("proxmox")} disabled={status.locked && status.mode === "demo"}>
                      <span className="oi">
                        <Server size={20} strokeWidth={1.75} />
                      </span>
                      <span className="ot">
                        <b>Connect my Proxmox host</b>
                        <small>
                          {status.locked && status.host ? `Already set to ${status.host} by the server.` : status.locked ? "This server is pinned to the demo lab." : "You'll need its address and your Proxmox sign-in."}
                        </small>
                      </span>
                      <span className="tick">
                        <Check size={16} />
                      </span>
                    </button>
                  </div>
                </>
              )}
              {step === "connect" && (
                <>
                  <h2>Connect your Proxmox host</h2>
                  <p className="lead">Sign in once with the account you use for the Proxmox page. The dashboard makes its own limited account from it and doesn&apos;t keep your password.</p>
                  <ConnectionForm
                    status={status}
                    saveLabel="Connect"
                    onSaved={(s) => {
                      setStatus(s);
                      setStep("machine");
                    }}
                  />
                </>
              )}
              {step === "machine" && <MachineStep ov={ov} status={status} />}
              {step === "home" && (
                <>
                  <h2>Choose a starting home screen</h2>
                  <p className="lead">Every widget can be moved, resized or removed later with Customize on the home screen.</p>
                  <div className="presets" role="radiogroup" aria-label="Starting layout">
                    {Object.entries(PRESETS).map(([id, p]) => (
                      <button key={id} type="button" className="pre" role="radio" aria-checked={preset === id} onClick={() => setPreset(id)}>
                        <span className="mini" aria-hidden="true">
                          {p.widgets.map((w, i) => (
                            <i key={i} className={`${WIDGETS[w].size === "s" ? "" : WIDGETS[w].size}${WIDGETS[w].metal ? " mm" : w === "insight" ? " mi" : ""}`} />
                          ))}
                        </span>
                        <b>
                          {p.name}
                          {preset === id && <Check size={14} style={{ color: "var(--accent)" }} />}
                        </b>
                        <small>{p.desc}</small>
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
            {step !== "connect" && (
              <div className="s-foot">
                {idx > 0 && (
                  <button className="btn ghost" type="button" onClick={() => setStep(steps[idx - 1])}>
                    <ArrowLeft size={15} />
                    Back
                  </button>
                )}
                <p className="err" role="alert">
                  {err?.m} {err?.h && <span className="muted">{err.h}</span>}
                </p>
                <button className="btn pri" type="button" onClick={next} disabled={busy || (step === "machine" && !ov)}>
                  {busy && <Spinner size={14} />}
                  {step === "home" ? "Open my home screen" : "Continue"}
                  {step !== "home" && <ChevronRight size={15} />}
                </button>
              </div>
            )}
            {step === "connect" && (
              <div className="s-foot">
                <button className="btn ghost" type="button" onClick={() => setStep("welcome")}>
                  <ArrowLeft size={15} />
                  Back
                </button>
              </div>
            )}
          </div>
        </section>
      </div>
    </>
  );
}
