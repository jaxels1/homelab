"use client";

import { CircleAlert } from "lucide-react";
import { useState } from "react";
import { api, errHint, errText } from "@/client/api";
import { BRAND } from "@/lib/brand";
import { Backdrop, Logo } from "./chrome";
import { Spinner } from "./ui";

/** Sign-in for a dashboard installed on the node. Uses the same accounts as the Proxmox web interface. */
export function SignIn({ node, next }: { node?: string; next: string }) {
  const [user, setUser] = useState("root@pam");
  const [password, setPassword] = useState("");
  const [otp, setOtp] = useState("");
  const [needOtp, setNeedOtp] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<{ m: string; h?: string } | null>(null);

  const submit = async () => {
    setErr(null);
    if (!password) return setErr({ m: "Enter your password." });
    setBusy(true);
    try {
      const r = await api<{ needOtp?: boolean }>("/api/session", { body: { username: user.trim(), password, otp: needOtp ? otp : undefined } });
      if (r.needOtp) {
        setNeedOtp(true);
        setErr({ m: "This account uses two-factor sign-in.", h: "Enter the current code from your authenticator app." });
        setBusy(false);
        return;
      }
      // A full load, so the shell picks up the new cookie everywhere.
      window.location.replace(next);
    } catch (e) {
      setErr({ m: errText(e), h: errHint(e) });
      setBusy(false);
    }
  };

  return (
    <>
      <Backdrop />
      <main className="signin">
        <form
          className="card signin-card"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <div className="brand">
            <Logo />
            <span>
              <b>{BRAND.name}</b>
              <small>{node ? `On ${node}` : "On your Proxmox host"}</small>
            </span>
          </div>
          <h1>Sign in</h1>
          <p className="lead">Use the same user and password as the Proxmox web page. Leave the user empty to sign in as root.</p>
          <label className="fld">
            <span>User</span>
            <input className="mono" value={user} onChange={(e) => setUser(e.target.value)} placeholder="root" spellCheck={false} autoComplete="username" />
          </label>
          <label className="fld">
            <span>Password</span>
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" autoFocus />
          </label>
          {needOtp && (
            <label className="fld">
              <span>Code from your authenticator app</span>
              <input className="mono" inputMode="numeric" value={otp} onChange={(e) => setOtp(e.target.value)} placeholder="123456" autoComplete="one-time-code" maxLength={7} autoFocus />
            </label>
          )}
          {err && (
            <div className="testres bad" role="alert">
              <CircleAlert size={16} />
              <div>
                {err.m}
                {err.h && <small>{err.h}</small>}
              </div>
            </div>
          )}
          <button className="btn pri" type="submit" disabled={busy}>
            {busy && <Spinner size={14} />}
            {busy ? "Signing in…" : "Sign in"}
          </button>
        </form>
      </main>
    </>
  );
}
