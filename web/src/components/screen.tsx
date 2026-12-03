"use client";

import { ArrowLeft, Expand, Keyboard, RotateCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, errHint, errText } from "@/client/api";
import { useLive } from "@/client/store";
import type { ConsoleTicket } from "@/lib/types";
import { Spinner } from "./ui";

type Rfb = EventTarget & {
  scaleViewport: boolean;
  focusOnClick: boolean;
  sendCtrlAltDel(): void;
  disconnect(): void;
  focus(): void;
};

type State = { s: "opening" } | { s: "live" } | { s: "demo" } | { s: "closed"; text: string; hint?: string };

/**
 * A machine's screen, inside the dashboard. The browser talks to the dashboard's front door, which joins it to
 * Proxmox with the dashboard's own token, so nobody has to sign in to Proxmox separately.
 */
export function Screen({ id }: { id: string }) {
  const g = useLive((s) => s.overview?.guests.find((x) => x.id === id));
  const router = useRouter();
  // A container has no screen of its own: Proxmox shows its command line, signed in as root.
  const shell = id.includes("/lxc/");
  const what = shell ? "command line" : "screen";
  const stage = useRef<HTMLDivElement>(null);
  const rfb = useRef<Rfb | null>(null);
  const [state, setState] = useState<State>({ s: "opening" });
  const [attempt, setAttempt] = useState(0);

  const open = useCallback(async (signal: AbortSignal) => {
    let t: ConsoleTicket;
    try {
      t = await api<ConsoleTicket>("/api/guests/console", { body: { id }, signal });
    } catch (e) {
      if ((e as Error).name !== "AbortError") setState({ s: "closed", text: errText(e), hint: errHint(e) });
      return;
    }
    if (signal.aborted) return;
    if (t.demo) return setState({ s: "demo" });
    const { default: RFB } = (await import("@novnc/novnc")) as { default: new (el: HTMLElement, url: string, o: object) => Rfb };
    if (signal.aborted || !stage.current) return;
    const url = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}${t.wsPath}`;
    // Proxmox only accepts screen connections that ask for the "binary" protocol, like its own viewer does.
    const r = new RFB(stage.current, url, { credentials: { password: t.password }, wsProtocols: ["binary"] });
    r.scaleViewport = true;
    r.focusOnClick = true;
    let gaveUp = false;
    const timer = setTimeout(() => {
      gaveUp = true;
      setState({ s: "closed", text: `The machine's ${what} didn't answer.`, hint: "Check that the machine is on, then try again." });
      r.disconnect();
    }, 20_000);
    signal.addEventListener("abort", () => clearTimeout(timer));
    r.addEventListener("connect", () => {
      clearTimeout(timer);
      setState({ s: "live" });
      r.focus();
    });
    r.addEventListener("disconnect", (e) => {
      clearTimeout(timer);
      rfb.current = null;
      if (gaveUp || signal.aborted) return;
      const clean = (e as CustomEvent<{ clean: boolean }>).detail?.clean;
      setState({
        s: "closed",
        text: clean ? `The ${what} closed.` : `Couldn't reach the machine's ${what}.`,
        hint: clean ? "The machine may have restarted or turned off." : "Check that the machine is on, then try again.",
      });
    });
    r.addEventListener("securityfailure", () => setState({ s: "closed", text: "The machine refused the connection.", hint: "Try again. Each try gets a new pass." }));
    rfb.current = r;
  }, [id, what]);

  useEffect(() => {
    const ac = new AbortController();
    // Waiting a tick keeps React's development double-run from opening two connections.
    const t = setTimeout(() => void open(ac.signal), 0);
    return () => {
      clearTimeout(t);
      ac.abort();
      rfb.current?.disconnect();
      rfb.current = null;
    };
  }, [open, attempt]);

  const retry = () => {
    setState({ s: "opening" });
    setAttempt((n) => n + 1);
  };
  const full = () => void stage.current?.parentElement?.requestFullscreen?.().catch(() => {});
  const name = g?.name ?? "Machine";
  const live = state.s === "live" || state.s === "demo";

  return (
    <div className="screenpage">
      <div className="screenbar">
        <button type="button" className="btn ghost sm" onClick={() => (history.length > 1 ? router.back() : router.push("/machines"))}>
          <ArrowLeft size={14} />
          Back
        </button>
        <div className="screenname">
          <b>{name}</b>
          <span>
            {state.s === "opening"
              ? "Connecting…"
              : !live
                ? "Not connected"
                : shell
                  ? "Command line, for advanced fixes. What you type here changes the app directly."
                  : "Click the screen to type into it"}
          </span>
        </div>
        <div className="acts">
          {!shell && (
            <button type="button" className="btn ghost sm" disabled={state.s !== "live"} onClick={() => rfb.current?.sendCtrlAltDel()} title="Some installers and Windows ask for this key combination">
              <Keyboard size={14} />
              Send Ctrl+Alt+Del
            </button>
          )}
          <button type="button" className="btn ghost sm" disabled={!live} onClick={full}>
            <Expand size={14} />
            Full screen
          </button>
        </div>
      </div>
      <div className="screenframe">
        <div ref={stage} className="screenstage" />
        {state.s === "opening" && (
          <div className="screenmsg">
            <Spinner size={18} />
            <p>
              Opening the {what} of {name}…
            </p>
          </div>
        )}
        {state.s === "demo" && (
          <div className="screenmsg demo">
            <p className="mono">{shell ? `root@${name.toLowerCase()}:~#` : `${name} installer`}</p>
            <p>This is a demo. On your server, the {shell ? "app's command line" : "machine's real screen"} shows here and you can type in it.</p>
          </div>
        )}
        {state.s === "closed" && (
          <div className="screenmsg">
            <b>{state.text}</b>
            {state.hint && <p>{state.hint}</p>}
            <button type="button" className="btn pri sm" onClick={retry}>
              <RotateCw size={14} />
              Try again
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
