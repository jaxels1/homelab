"use client";

import { CircleAlert, CircleCheck, ChevronRight, KeyRound, LogIn, Radar, Server } from "lucide-react";
import { useEffect, useState } from "react";
import { api, errHint, errText } from "@/client/api";
import { DASHBOARD_USER, TOKEN_STEPS, type FoundHost } from "@/lib/access";
import type { Status, TestResult } from "@/lib/types";
import { CopyBox, Spinner, Switch } from "./ui";

export function TokenHowTo({ open: initial = false }: { open?: boolean }) {
  const [open, setOpen] = useState(initial);
  return (
    <div className="howto">
      <button type="button" className="advtoggle" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <ChevronRight size={15} />
        How to make an API token
      </button>
      {open && (
        <>
          <ol>
            <li>
              In the Proxmox web interface, open <b>Datacenter</b>, then your node, then <b>Shell</b>.
            </li>
            <li>Paste these four lines. They make a user that can run and create machines but can&apos;t change users or the host&apos;s own settings.</li>
          </ol>
          <CopyBox text={TOKEN_STEPS} />
          <ol start={3}>
            <li>
              The last line prints a table. The <b>full-tokenid</b> is the token ID (<span className="mono">{DASHBOARD_USER}!web</span>) and <b>value</b> is the secret. Proxmox only shows the secret once.
            </li>
          </ol>
        </>
      )}
    </div>
  );
}

export function TestBox({ r }: { r: TestResult }) {
  return r.ok ? (
    <div className="testres ok" role="status">
      <CircleCheck size={16} />
      <div>
        Connected to Proxmox VE {r.version}
        <small>
          {r.nodes?.length === 1 ? `Node ${r.nodes[0]}` : `Nodes ${r.nodes?.join(", ")}`}
          {". "}The token can read machines and storage.
        </small>
      </div>
    </div>
  ) : (
    <div className="testres bad" role="alert">
      <CircleAlert size={16} />
      <div>
        {r.error}
        {r.hint && <small>{r.hint}</small>}
      </div>
    </div>
  );
}

function ErrBox({ err }: { err: { m: string; h?: string } }) {
  return (
    <div className="testres bad" role="alert">
      <CircleAlert size={16} />
      <div>
        {err.m}
        {err.h && <small>{err.h}</small>}
      </div>
    </div>
  );
}

const shortHost = (h: string) => h.replace(/^https:\/\//, "").replace(/:8006$/, "");
const shortPrint = (f: string) => f.split(":").slice(0, 4).join(":");

/** Scan the network for Proxmox and let the person pick one. Runs once on its own when nothing is filled in yet. */
function FindHosts({ auto, picked, onPick }: { auto: boolean; picked: string; onPick: (f: FoundHost) => void }) {
  const [state, setState] = useState<{ busy: boolean; found: FoundHost[] | null; err: { m: string; h?: string } | null }>({ busy: false, found: null, err: null });
  const scan = async () => {
    setState({ busy: true, found: null, err: null });
    try {
      const r = await api<{ found: FoundHost[] }>("/api/discover");
      setState({ busy: false, found: r.found, err: null });
      if (r.found.length === 1 && !picked) onPick(r.found[0]);
    } catch (e) {
      setState({ busy: false, found: null, err: { m: errText(e), h: errHint(e) } });
    }
  };
  useEffect(() => {
    if (!auto) return;
    const t = setTimeout(scan, 0);
    return () => clearTimeout(t);
    // Only on first show.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="finder">
      <div className="finder-head">
        <span>
          {state.busy
            ? "Looking for Proxmox on your network…"
            : state.found === null
              ? "Not sure of the address? This dashboard can look for it."
              : state.found.length === 0
                ? "No Proxmox host answered on port 8006."
                : `Found ${state.found.length === 1 ? "one host" : `${state.found.length} hosts`}.`}
        </span>
        <button className="btn ghost sm" type="button" onClick={scan} disabled={state.busy}>
          {state.busy ? <Spinner size={13} /> : <Radar size={14} />}
          {state.found === null && !state.busy ? "Find it for me" : "Scan again"}
        </button>
      </div>
      {state.found && state.found.length === 0 && (
        <p className="sub">Check that the host is on and that this computer is on the same network (same Wi-Fi or router). You can still type the address below.</p>
      )}
      {state.found && state.found.length > 0 && (
        <div className="found" role="radiogroup" aria-label="Proxmox hosts found">
          {state.found.map((f) => (
            <button key={f.fingerprint + f.host} type="button" role="radio" aria-checked={shortHost(picked) === shortHost(f.host)} className="opt" onClick={() => onPick(f)}>
              <span className="oi">
                <Server size={18} strokeWidth={1.75} />
              </span>
              <span className="ot">
                <b>{f.name ?? "Proxmox VE"}</b>
                <small className="mono">{shortHost(f.host)}</small>
              </span>
            </button>
          ))}
        </div>
      )}
      {state.err && <ErrBox err={state.err} />}
    </div>
  );
}

/**
 * Connect a Proxmox host. Two ways in: sign in once with an admin account and let the dashboard make its own
 * limited token, or paste a token made by hand. Testing never saves; saving always tests first.
 */
export function ConnectionForm({ status, onSaved, saveLabel = "Save and connect" }: { status: Status | null; onSaved: (s: Status) => void; saveLabel?: string }) {
  const [host, setHost] = useState(status?.host ? shortHost(status.host) : "");
  const [fingerprint, setFingerprint] = useState<string | undefined>();
  const [how, setHow] = useState<"login" | "token">(status?.hasSecret ? "token" : "login");
  const [user, setUser] = useState("root@pam");
  const [password, setPassword] = useState("");
  const [otp, setOtp] = useState("");
  const [needOtp, setNeedOtp] = useState(false);
  const [tokenId, setTokenId] = useState(status?.tokenId ?? "");
  const [secret, setSecret] = useState("");
  const [insecure, setInsecure] = useState(status?.insecureTLS ?? true);
  const [test, setTest] = useState<TestResult | null>(null);
  const [busy, setBusy] = useState<"test" | "save" | null>(null);
  const [err, setErr] = useState<{ m: string; h?: string } | null>(null);
  const hasSecret = !!status?.hasSecret;

  if (status?.locked && !status.host)
    return (
      <div className="testres">
        <CircleAlert size={16} />
        <div>
          This server is pinned to the demo lab
          <small>It was started with STEROIDS_MODE=demo. Remove that variable and restart to connect a Proxmox host.</small>
        </div>
      </div>
    );
  if (status?.locked)
    return (
      <div className="testres ok">
        <CircleCheck size={16} />
        <div>
          Connected to {status.host} as {status.tokenId}
          <small>Set by environment variables on the server (PVE_HOST, PVE_TOKEN_ID, PVE_TOKEN_SECRET). Change them there and restart.</small>
        </div>
      </div>
    );

  const pick = (f: FoundHost) => {
    setHost(shortHost(f.host));
    setFingerprint(f.fingerprint);
    setInsecure(f.selfSigned ? true : insecure);
    setErr(null);
    setTest(null);
  };

  const tokenBody = () => ({ host: host.trim(), tokenId: tokenId.trim(), secret: secret.trim() || undefined, insecureTLS: insecure });
  const missing = !host.trim()
    ? "Enter the host's address, or let the dashboard find it."
    : how === "login"
      ? !password
        ? "Enter the password for that account."
        : needOtp && !/^\d{6}$/.test(otp.replace(/\s+/g, ""))
          ? "Enter the six-digit code from your authenticator app."
          : null
      : !/^[^@!\s]+@[^@!\s]+![^@!\s]+$/.test(tokenId.trim())
        ? "The token ID looks like user@realm!name."
        : !secret.trim() && !hasSecret
          ? "Paste the token secret."
          : null;

  const runTest = async () => {
    setErr(null);
    if (missing) return setErr({ m: missing });
    setBusy("test");
    setTest(null);
    try {
      setTest(await api<TestResult>("/api/connection/test", { body: tokenBody() }));
    } catch (e) {
      setErr({ m: errText(e), h: errHint(e) });
    } finally {
      setBusy(null);
    }
  };

  const save = async () => {
    setErr(null);
    if (missing) return setErr({ m: missing });
    setBusy("save");
    try {
      if (how === "login") {
        const r = await api<{ needOtp?: boolean; status: Status; test?: TestResult }>("/api/connection/auto", {
          body: { host: host.trim(), username: user.trim(), password, otp: needOtp ? otp : undefined, fingerprint, insecureTLS: insecure },
        });
        if (r.needOtp) {
          setNeedOtp(true);
          setErr({ m: "This account uses two-factor sign-in.", h: "Enter the current code from your authenticator app, then press the button again." });
          return;
        }
        setPassword("");
        setOtp("");
        if (r.test) setTest(r.test);
        onSaved(r.status);
      } else {
        const r = await api<{ status: Status; test?: TestResult }>("/api/connection", { method: "PUT", body: { mode: "proxmox", ...tokenBody() } });
        if (r.test) setTest(r.test);
        setSecret("");
        onSaved(r.status);
      }
    } catch (e) {
      setErr({ m: errText(e), h: errHint(e) });
    } finally {
      setBusy(null);
    }
  };

  return (
    <form
      style={{ display: "flex", flexDirection: "column", gap: 14 }}
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <FindHosts auto={!host} picked={host} onPick={pick} />
      <label className="fld">
        <span>Host address</span>
        <input
          className="mono"
          value={host}
          onChange={(e) => {
            setHost(e.target.value);
            setFingerprint(undefined);
          }}
          placeholder="192.168.1.10 or pve.home.lan"
          spellCheck={false}
          autoComplete="off"
        />
        <small>
          Port 8006 and https are added for you.
          {fingerprint && ` Certificate ${shortPrint(fingerprint)}…, as shown in Proxmox under your node, System, Certificates.`}
        </small>
      </label>

      <div className="choice" role="radiogroup" aria-label="How to connect">
        <button type="button" className="opt" role="radio" aria-checked={how === "login"} onClick={() => setHow("login")}>
          <span className="oi">
            <LogIn size={18} strokeWidth={1.75} />
          </span>
          <span className="ot">
            <b>Sign in once</b>
            <small>Use your Proxmox login. The dashboard makes its own limited token and forgets the password.</small>
          </span>
        </button>
        <button type="button" className="opt" role="radio" aria-checked={how === "token"} onClick={() => setHow("token")}>
          <span className="oi">
            <KeyRound size={18} strokeWidth={1.75} />
          </span>
          <span className="ot">
            <b>I have a token</b>
            <small>Paste a token ID and secret you made yourself.</small>
          </span>
        </button>
      </div>

      {how === "login" ? (
        <div className="form2">
          <label className="fld">
            <span>User</span>
            <input className="mono" value={user} onChange={(e) => setUser(e.target.value)} placeholder="root@pam" spellCheck={false} autoComplete="username" />
          </label>
          <label className="fld">
            <span>Password</span>
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
          </label>
          {needOtp && (
            <label className="fld">
              <span>Code from your authenticator app</span>
              <input className="mono" inputMode="numeric" value={otp} onChange={(e) => setOtp(e.target.value)} placeholder="123456" autoComplete="one-time-code" maxLength={7} />
            </label>
          )}
        </div>
      ) : (
        <div className="form2">
          <label className="fld">
            <span>Token ID</span>
            <input className="mono" value={tokenId} onChange={(e) => setTokenId(e.target.value)} placeholder={`${DASHBOARD_USER}!web`} spellCheck={false} autoComplete="off" />
          </label>
          <label className="fld">
            <span>Token secret</span>
            <input className="mono" type="password" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder={hasSecret ? "Saved. Leave empty to keep it" : "xxxxxxxx-xxxx-xxxx-…"} spellCheck={false} autoComplete="off" />
          </label>
        </div>
      )}

      <div className="trow2">
        <div className="tt2">
          <b>Accept the host&apos;s own certificate</b>
          <small>Proxmox makes a self-signed certificate on install. Turn this off once you&apos;ve given it a real one.</small>
        </div>
        <Switch on={insecure} onChange={setInsecure} label="Accept a self-signed certificate" />
      </div>
      {how === "token" && <TokenHowTo />}
      {test && <TestBox r={test} />}
      {err && <ErrBox err={err} />}
      <div className="acts-row">
        {how === "token" && (
          <button className="btn ghost" type="button" onClick={runTest} disabled={!!busy}>
            {busy === "test" && <Spinner size={14} />}
            Test connection
          </button>
        )}
        <button className="btn pri" type="submit" disabled={!!busy}>
          {busy === "save" && <Spinner size={14} />}
          {how === "login" ? (busy === "save" ? "Setting up…" : "Set up and connect") : saveLabel}
        </button>
      </div>
      <p className="sub">
        {how === "login"
          ? `Your password is sent to your Proxmox host once, to create the user ${DASHBOARD_USER} with limited rights and a token for it. It isn't saved anywhere. The token stays on the server running this dashboard.`
          : "The secret stays on the server running this dashboard. Your browser never sees it again after you save."}
      </p>
    </form>
  );
}
