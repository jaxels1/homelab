"use client";

import { CircleAlert, CircleCheck, ChevronRight } from "lucide-react";
import { useState } from "react";
import { api, errHint, errText } from "@/client/api";
import type { Status, TestResult } from "@/lib/types";
import { CopyBox, Spinner, Switch } from "./ui";

export const TOKEN_STEPS = `pveum user add dashboard@pve --comment "Home dashboard"
pveum role add Dashboard --privs "Sys.Audit,Sys.Modify,VM.Audit,VM.PowerMgmt,VM.Allocate,VM.Config.CPU,VM.Config.Memory,VM.Config.Disk,VM.Config.Network,VM.Config.Options,VM.Config.CDROM,VM.Config.HWType,VM.GuestAgent.Audit,Datastore.Audit,Datastore.AllocateSpace,Datastore.AllocateTemplate,SDN.Use"
pveum acl modify / --users dashboard@pve --roles Dashboard
pveum user token add dashboard@pve web --privsep 0`;

export function TokenHowTo() {
  const [open, setOpen] = useState(false);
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
              The last line prints a table. The <b>full-tokenid</b> is the token ID (<span className="mono">dashboard@pve!web</span>) and <b>value</b> is the secret. Proxmox only shows the secret once.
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

/** Host, token and the self-signed toggle. Testing never saves; saving always tests first. */
export function ConnectionForm({ status, onSaved, saveLabel = "Save and connect" }: { status: Status | null; onSaved: (s: Status) => void; saveLabel?: string }) {
  const [host, setHost] = useState(status?.host?.replace(/^https:\/\//, "").replace(/:8006$/, "") ?? "");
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

  const body = () => ({ host: host.trim(), tokenId: tokenId.trim(), secret: secret.trim() || undefined, insecureTLS: insecure });
  const missing = !host.trim() ? "Enter the host's address." : !/^[^@!\s]+@[^@!\s]+![^@!\s]+$/.test(tokenId.trim()) ? "The token ID looks like user@realm!name." : !secret.trim() && !hasSecret ? "Paste the token secret." : null;

  const runTest = async () => {
    setErr(null);
    if (missing) return setErr({ m: missing });
    setBusy("test");
    setTest(null);
    try {
      setTest(await api<TestResult>("/api/connection/test", { body: body() }));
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
      const r = await api<{ status: Status; test?: TestResult }>("/api/connection", { method: "PUT", body: { mode: "proxmox", ...body() } });
      if (r.test) setTest(r.test);
      setSecret("");
      onSaved(r.status);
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
      <div className="form2">
        <label className="fld wide">
          <span>Host address</span>
          <input className="mono" value={host} onChange={(e) => setHost(e.target.value)} placeholder="192.168.1.10 or pve.home.lan" spellCheck={false} autoComplete="off" />
          <small>Port 8006 and https are added for you.</small>
        </label>
        <label className="fld">
          <span>Token ID</span>
          <input className="mono" value={tokenId} onChange={(e) => setTokenId(e.target.value)} placeholder="dashboard@pve!web" spellCheck={false} autoComplete="off" />
        </label>
        <label className="fld">
          <span>Token secret</span>
          <input className="mono" type="password" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder={hasSecret ? "Saved. Leave empty to keep it" : "xxxxxxxx-xxxx-xxxx-…"} spellCheck={false} autoComplete="off" />
        </label>
      </div>
      <div className="trow2">
        <div className="tt2">
          <b>Accept the host&apos;s own certificate</b>
          <small>Proxmox makes a self-signed certificate on install. Turn this off once you&apos;ve given it a real one.</small>
        </div>
        <Switch on={insecure} onChange={setInsecure} label="Accept a self-signed certificate" />
      </div>
      <TokenHowTo />
      {test && <TestBox r={test} />}
      {err && (
        <div className="testres bad" role="alert">
          <CircleAlert size={16} />
          <div>
            {err.m}
            {err.h && <small>{err.h}</small>}
          </div>
        </div>
      )}
      <div className="acts-row">
        <button className="btn ghost" type="button" onClick={runTest} disabled={!!busy}>
          {busy === "test" && <Spinner size={14} />}
          Test connection
        </button>
        <button className="btn pri" type="submit" disabled={!!busy}>
          {busy === "save" && <Spinner size={14} />}
          {saveLabel}
        </button>
      </div>
      <p className="sub">The secret stays on the server running this dashboard. Your browser never sees it again after you save.</p>
    </form>
  );
}
