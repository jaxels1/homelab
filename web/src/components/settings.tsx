"use client";

import { FlaskConical, Server, Wand } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api, errText } from "@/client/api";
import { useLive } from "@/client/store";
import { BRAND } from "@/lib/brand";
import type { Prefs, Status, UpdatesView } from "@/lib/types";
import { AppearanceCard } from "./appearance";
import { ConnectionForm } from "./connection";
import { Spinner } from "./ui";
import { ago, UpdatesSheet } from "./updates";
import { PRESETS } from "./widgets";

/** Who's signed in, when the dashboard runs on the node behind a sign-in. Shows nothing elsewhere. */
function SignedIn() {
  const router = useRouter();
  const [user, setUser] = useState<string | null>(null);
  useEffect(() => {
    api<{ auth: boolean; user?: string }>("/api/session")
      .then((r) => setUser(r.auth ? (r.user ?? null) : null))
      .catch(() => {});
  }, []);
  if (!user) return null;
  return (
    <div className="trow2">
      <div className="tt2">
        <b>Signed in as {user}</b>
        <small>Sign-ins last a week on this browser.</small>
      </div>
      <button
        className="btn ghost sm"
        type="button"
        onClick={async () => {
          await api("/api/session", { method: "DELETE" }).catch(() => {});
          router.replace("/login");
        }}
      >
        Sign out
      </button>
    </div>
  );
}

/** The running version and a way to look for updates that is always there, even when nothing is new. */
function UpdatesCard() {
  const [view, setView] = useState<UpdatesView | null>(null);
  const [checking, setChecking] = useState(false);
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const load = () =>
    api<UpdatesView>("/api/updates").then(
      (v) => setView(v),
      () => {},
    );
  useEffect(() => {
    load();
  }, []);

  const checkNow = async () => {
    setChecking(true);
    setErr(null);
    try {
      const v = await api<UpdatesView>("/api/updates", { body: { check: true } });
      setView(v);
      useLive.getState().refresh();
      if (v.items.length) setOpen(true);
    } catch (e) {
      setErr(errText(e));
    } finally {
      setChecking(false);
    }
  };

  const n = view?.items.length ?? 0;
  const version = view?.current && view.current !== "dev" ? view.current : "a development build";
  return (
    <section className="setcard card" id="updates" aria-labelledby="upd-h">
      <header>
        <h2 id="upd-h">Updates</h2>
        <p>The dashboard looks for a new version of itself every 15 minutes and for new versions of your apps every six hours. Nothing updates until you choose it.</p>
      </header>
      {view?.unavailable ? (
        <p className="sub">{view.unavailable}</p>
      ) : (
        <div className="trow2">
          <div className="tt2">
            <b>Running {version}</b>
            <small>
              {!view ? "Loading" : n ? `${n === 1 ? "1 update" : `${n} updates`} ready. ` : "Everything is up to date. "}
              {view && `Last checked ${ago(view.checkedAt)}.`}
            </small>
          </div>
          {n > 0 && (
            <button className="btn pri sm" type="button" onClick={() => setOpen(true)}>
              See updates
            </button>
          )}
          <button className="btn ghost sm" type="button" onClick={checkNow} disabled={checking || !view || view.checking}>
            {(checking || view?.checking) && <Spinner size={14} />}
            Check for updates
          </button>
        </div>
      )}
      {checking && <p className="sub">Checking your apps pulls their newest images, so this can take a minute.</p>}
      {err && <p className="err">{err}</p>}
      <UpdatesSheet
        open={open}
        onClose={() => {
          setOpen(false);
          load();
        }}
      />
    </section>
  );
}

export function Settings({ prefs }: { prefs: Prefs }) {
  const router = useRouter();
  const status = useLive((s) => s.status);
  const toast = useLive((s) => s.toast);
  const [pick, setPick] = useState<"demo" | "proxmox">(status?.mode ?? "demo");
  const [switching, setSwitching] = useState(false);
  const [preset, setPreset] = useState(prefs.preset);

  const applied = (s: Status, msg: string) => {
    useLive.setState({ status: s, overview: null, cpuHist: [], netInHist: [], netOutHist: [], error: null, failures: 0 });
    useLive.getState().refresh();
    router.refresh();
    toast({ text: msg });
  };

  const useDemo = async () => {
    setSwitching(true);
    try {
      const r = await api<{ status: Status }>("/api/connection", { method: "PUT", body: { mode: "demo" } });
      applied(r.status, "Switched to the demo lab");
    } catch (e) {
      toast({ text: errText(e), bad: true });
    } finally {
      setSwitching(false);
    }
  };

  const resetHome = async () => {
    try {
      await api("/api/prefs", { method: "PUT", body: { preset, layout: null } });
      toast({ text: `Home screen reset to ${PRESETS[preset].name}` });
      router.refresh();
    } catch (e) {
      toast({ text: errText(e), bad: true });
    }
  };

  const rerun = async () => {
    await api("/api/prefs", { method: "PUT", body: { onboarded: false } }).catch(() => {});
    router.push("/onboarding");
  };

  return (
    <div className="view-in">
      <div className="page-head">
        <div>
          <p className="lbl">{status?.mode === "proxmox" ? `Connected to ${status.host}` : "Using the demo lab"}</p>
          <h1>Settings</h1>
        </div>
      </div>
      <div className="setgrid">
        <nav className="setnav" aria-label="Settings sections">
          <a href="#connection">Connection</a>
          <a href="#home">Home screen</a>
          <a href="#appearance">Appearance</a>
          <a href="#updates">Updates</a>
          <a href="#about">About</a>
        </nav>
        <div className="setcol">
          <section className="setcard card" id="connection" aria-labelledby="conn-h">
            <header>
              <h2 id="conn-h">Connection</h2>
              <p>Use the built-in demo lab to look around, or connect a real Proxmox VE host with an API token.</p>
            </header>
            <div className="choice" role="radiogroup" aria-label="What to show">
              <button type="button" className="opt" role="radio" aria-checked={pick === "demo"} onClick={() => setPick("demo")} disabled={status?.locked}>
                <span className="oi">
                  <FlaskConical size={20} strokeWidth={1.75} />
                </span>
                <span className="ot">
                  <b>Demo lab</b>
                  <small>Two simulated nodes and ten machines. Nothing real is touched.</small>
                </span>
              </button>
              <button type="button" className="opt" role="radio" aria-checked={pick === "proxmox"} onClick={() => setPick("proxmox")}>
                <span className="oi">
                  <Server size={20} strokeWidth={1.75} />
                </span>
                <span className="ot">
                  <b>Proxmox host</b>
                  <small>{status?.host ? status.host : "Your own server, through its API."}</small>
                </span>
              </button>
            </div>
            {pick === "demo" ? (
              status?.mode === "demo" ? (
                <p className="sub">The demo lab is on. Its numbers move on their own, and installs finish in about twenty seconds.</p>
              ) : (
                <div>
                  <button className="btn pri" type="button" onClick={useDemo} disabled={switching}>
                    {switching && <Spinner size={14} />}Switch to the demo lab
                  </button>
                  <p className="sub" style={{ marginTop: 8 }}>
                    Your saved host stays saved, so switching back takes one click.
                  </p>
                </div>
              )
            ) : (
              <ConnectionForm status={status} onSaved={(s) => applied(s, `Connected to ${s.host}`)} saveLabel={status?.mode === "proxmox" ? "Save changes" : "Save and connect"} />
            )}
            <SignedIn />
          </section>

          <section className="setcard card" id="home" aria-labelledby="home-h">
            <header>
              <h2 id="home-h">Home screen</h2>
              <p>Rearrange widgets with Customize on the home screen. Resetting replaces your layout with a starting one.</p>
            </header>
            <div className="presets" role="radiogroup" aria-label="Starting layout">
              {Object.entries(PRESETS).map(([id, p]) => (
                <button key={id} type="button" className="pre" role="radio" aria-checked={preset === id} onClick={() => setPreset(id)}>
                  <b>{p.name}</b>
                  <small>{p.desc}</small>
                </button>
              ))}
            </div>
            <div className="acts-row">
              <button className="btn ghost" type="button" onClick={resetHome}>
                Reset home screen to {PRESETS[preset].name}
              </button>
              <button className="btn ghost" type="button" onClick={rerun}>
                <Wand size={14} />
                Run setup again
              </button>
            </div>
          </section>

          <AppearanceCard initial={prefs.appearance} />

          <UpdatesCard />

          <section className="setcard card" id="about" aria-labelledby="about-h">
            <header>
              <h2 id="about-h">About</h2>
              <p>
                {BRAND.name} is an independent dashboard {BRAND.descriptor}. It talks to the Proxmox API from its own server, so your token never reaches the browser. Proxmox is a registered trademark of Proxmox Server Solutions GmbH; this project
                isn&apos;t affiliated with it.
              </p>
            </header>
          </section>
        </div>
      </div>
    </div>
  );
}
