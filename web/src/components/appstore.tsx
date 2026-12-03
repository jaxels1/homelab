"use client";

import { ChevronRight, CircleAlert, ExternalLink, Info, Monitor, Search } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { api, errHint, errText } from "@/client/api";
import { Glyph } from "@/client/icons";
import { NO_GUESTS, useLive } from "@/client/store";
import { CATALOG, CATALOG_BY_ID, CATEGORIES, signInFor, type CatalogApp, type Category, type Tier } from "@/lib/catalog";
import { companions } from "@/lib/companions";
import { bytes, gb } from "@/lib/format";
import type { InstallOptions, InstallRequest } from "@/lib/types";
import { Metal } from "./chrome";
import { LogView, useTask } from "./tasks";
import { CopyBox, Sheet, Spinner, Switch } from "./ui";

const KIND: Record<CatalogApp["kind"], string> = { oci: "Container", compose: "Container", "vm-iso": "Virtual machine" };
/** The installer choice meaning "download the newest version for me". */
const LATEST = "__latest";
const TIER: Record<Tier, string> = { light: "Light", standard: "Standard", heavy: "Heavy" };

/** The app's picture: a built-in icon, or the store app's own logo. */
function AppIcon({ a, size, className }: { a: CatalogApp; size: number; className: string }) {
  if (!a.iconUrl) return <Glyph name={a.icon} size={size} className={className} />;
  return (
    <span className={`${className} pic`} aria-hidden="true">
      {/* eslint-disable-next-line @next/next/no-img-element -- a logo from the CasaOS store, not a page image */}
      <img src={a.iconUrl} alt="" loading="lazy" referrerPolicy="no-referrer" />
    </span>
  );
}

const STORE_CREDIT = "From the CasaOS app store (Apache 2.0). This dashboard is independent of CasaOS and IceWhale. The app itself downloads from its publisher when you install it.";

function AppCard({ a, installed, onOpen }: { a: CatalogApp; installed: number; onOpen: () => void }) {
  return (
    <button type="button" className="appcard" onClick={onOpen}>
      <div className="top">
        <AppIcon a={a} size={20} className="glyph lg" />
        <div>
          <b>{a.name}</b>
          <small>{CATEGORIES.find((c) => c.id === a.category)?.name}</small>
        </div>
      </div>
      <p>{a.tagline}</p>
      <div className="bot">
        <span className="pill line">{a.source === "casaos" ? "CasaOS store" : KIND[a.kind]}</span>
        <span className="sp" />
        {installed > 0 ? <span className="pill acc">Installed{installed > 1 ? ` ×${installed}` : ""}</span> : <span className="pill">{gb(a.resources.standard.memoryMB)} memory</span>}
      </div>
    </button>
  );
}

/** Where the app is and how to get in: the name to type, and the password chosen during install, shown once. */
function SignInCard({ app, url, chosen }: { app: CatalogApp; url?: string; chosen: Chosen }) {
  const [show, setShow] = useState(false);
  const login = signInFor(app, !!app.password && !chosen.password);
  const toast = useLive((s) => s.toast);
  const copy = (text: string, what: string) =>
    navigator.clipboard?.writeText(text).then(
      () => toast({ text: `${what} copied` }),
      () => toast({ text: `Couldn't copy the ${what.toLowerCase()}`, bad: true }),
    );
  return (
    <div className="logincard">
      <b>How to sign in</b>
      <dl>
        {url && (
          <>
            <dt>Address</dt>
            <dd>
              <a href={url} target="_blank" rel="noreferrer" className="mono">
                {url}
              </a>
            </dd>
          </>
        )}
        {login.user && (
          <>
            <dt>User name</dt>
            <dd>
              <span className="mono">{login.user}</span>
              <button type="button" className="linkbtn" onClick={() => copy(login.user!, "User name")}>
                Copy
              </button>
            </dd>
          </>
        )}
        {chosen.password && (
          <>
            <dt>Password</dt>
            <dd>
              <span className="mono">{show ? chosen.password : "•".repeat(Math.min(chosen.password.length, 16))}</span>
              <button type="button" className="linkbtn" onClick={() => setShow((v) => !v)}>
                {show ? "Hide" : "Show"}
              </button>
              <button type="button" className="linkbtn" onClick={() => copy(chosen.password!, "Password")}>
                Copy
              </button>
            </dd>
          </>
        )}
      </dl>
      <p>{login.how}</p>
      {chosen.password && <p className="muted">The dashboard doesn&apos;t keep this password. Save it in your password manager before you close this.</p>}
    </div>
  );
}

type Chosen = { password?: string };

function Installing({ task, app, chosen, onDone }: { task: string; app: CatalogApp; chosen: Chosen; onDone: () => void }) {
  const { detail, lines, fresh, error } = useTask(task);
  const embedded = useLive((s) => !!s.overview?.capabilities.embeddedConsole);
  const status = detail?.status ?? "running";
  // Installer-based apps (TrueNAS, OpenMediaVault) still need their setup finished on the machine's screen.
  const screen = app.kind === "vm-iso" && embedded ? detail?.result?.guest : undefined;
  return (
    <>
      <div>
        <h3>{status === "ok" ? (screen ? `${app.name} is ready to set up` : `${app.name} is installed`) : status === "error" ? "The install stopped" : `Installing ${app.name}`}</h3>
        <p className="sub">{status === "running" ? "You can close this. The install keeps going and shows up under Activity." : detail?.title}</p>
      </div>
      <div className={`progress${status === "ok" ? " done" : status === "error" ? " bad" : ""}`}>
        <i style={{ width: `${(status === "ok" ? 1 : (detail?.progress ?? 0.04)) * 100}%` }} />
      </div>
      {error && <p className="err">{error}</p>}
      <LogView lines={lines} fresh={fresh} tall />
      {status === "ok" && (
        <div className="donebox">
          {screen ? (
            <>
              <b>One more step: finish its installer.</b>
              <span className="sub" style={{ margin: 0 }}>
                {app.name} is waiting on its own screen.{" "}
                {app.vm
                  ? "Open it right away: Windows asks you to press any key to start its installer. If you miss it, click Send Ctrl+Alt+Del and press a key when asked."
                  : "Open it and follow the steps there."}{" "}
                When the installer is done, sign in like this:
              </span>
              <Link className="btn pri sm" href={`/screen?id=${encodeURIComponent(screen)}`} onClick={onDone} style={{ alignSelf: "flex-start" }}>
                <Monitor size={14} />
                Open its screen
              </Link>
            </>
          ) : (
            <b>Ready.</b>
          )}
          {!detail?.result?.finishCommand && <SignInCard app={app} url={detail?.result?.url} chosen={chosen} />}
          {detail?.result?.finishCommand && (
            <>
              <span className="sub" style={{ margin: 0 }}>
                Run this once in the Proxmox shell to finish. Proxmox only lets root do this part:
              </span>
              <CopyBox text={detail.result.finishCommand} />
            </>
          )}
          {!screen && detail?.result?.consoleUrl && (
            <a className="btn ghost sm" href={detail.result.consoleUrl} target="_blank" rel="noreferrer" style={{ alignSelf: "flex-start" }}>
              Open the installer console <ExternalLink size={13} />
            </a>
          )}
          <div className="acts-row">
            {detail?.result?.url && (
              <a className={`btn ${screen ? "ghost" : "pri"} sm`} href={detail.result.url} target="_blank" rel="noreferrer">
                Open {app.name} <ExternalLink size={13} />
              </a>
            )}
            <button className="btn ghost sm" type="button" onClick={onDone}>
              Done
            </button>
          </div>
        </div>
      )}
      {status === "error" && (
        <p className="note warn">
          <CircleAlert size={15} />
          <span>
            <b>Nothing else was changed.</b> Fix what the log mentions and try again. A half-made container may need removing in Proxmox.
          </span>
        </p>
      )}
    </>
  );
}

function InstallForm({ app, onStarted }: { app: CatalogApp; onStarted: (task: string, chosen: Chosen) => void }) {
  const guests = useLive((s) => s.overview?.guests) ?? NO_GUESTS;
  const mode = useLive((s) => s.status?.mode);
  const toast = useLive((s) => s.toast);
  const [opts, setOpts] = useState<InstallOptions | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [tier, setTier] = useState<Tier>("standard");
  // Until someone types a name, suggest a free one from the current machine list. The list may arrive after the form
  // opens (a link straight to an app), so this is worked out on every render rather than once.
  const [typed, setName] = useState<string | null>(null);
  const suggested = (() => {
    const taken = new Set(guests.map((g) => g.name.toLowerCase()));
    if (!taken.has(app.name.toLowerCase())) return app.name;
    let i = 2;
    while (taken.has(`${app.name} ${i}`.toLowerCase())) i++;
    return `${app.name} ${i}`;
  })();
  const name = typed ?? suggested;
  const already = guests.filter((g) => g.app?.id === app.id && !g.template);
  const [node, setNode] = useState("");
  const [storage, setStorage] = useState("");
  const [adv, setAdv] = useState(false);
  const [cores, setCores] = useState(app.resources.standard.cores);
  const [mem, setMem] = useState(app.resources.standard.memoryMB);
  const [disk, setDisk] = useState(app.resources.standard.diskGB);
  const [vmid, setVmid] = useState("");
  const [bridge, setBridge] = useState("");
  const [ip, setIp] = useState("");
  const [gw, setGw] = useState("");
  const [onboot, setOnboot] = useState(true);
  const [share, setShare] = useState("");
  const [sharePath, setSharePath] = useState(app.dataPath ?? "/data");
  const [iso, setIso] = useState("");
  const [isoUrl, setIsoUrl] = useState("");
  const [dataDisk, setDataDisk] = useState(app.dataDiskGB ?? 0);
  const [err, setErr] = useState<{ m: string; h?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const oneClick = useLive((s) => !!s.overview?.capabilities.oneClick);
  const pw = oneClick ? app.password : undefined;
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [password2, setPassword2] = useState("");
  // Only judge the second box once it's as long as the first, so it doesn't flash red while typing.
  const pwMismatch = password2.length > 0 && password2.length >= password.length && password2 !== password;
  const pwMatch = password.length > 0 && password2 === password;
  // A password is required unless the person skips it and confirms the warning.
  const [pwSkip, setPwSkip] = useState<"no" | "asking" | "yes">("no");

  useEffect(() => {
    let live = true;
    api<InstallOptions>(`/api/install?app=${app.id}`)
      .then((o) => {
        if (!live) return;
        setOpts(o);
        const n = [...o.nodes].sort((a, b) => b.memFree - a.memFree)[0];
        if (n) setNode(n.name);
        const st = o.storages.filter((s) => s.node === n?.name && !s.atRisk).sort((a, b) => b.free - a.free)[0] ?? o.storages.find((s) => s.node === n?.name);
        if (st) setStorage(st.id);
        setBridge(o.bridges[0] ?? "");
        // Download the newest installer by default; fall back to one already on the host, then to a pasted link.
        const haveNewest = o.latestIso && o.isos.find((i) => i.name === o.latestIso!.name);
        setIso(haveNewest ? haveNewest.volid : o.latestIso ? LATEST : (o.isos.find((i) => app.isoFile && i.name.includes(app.isoFile.split(/[-_.]/)[0]))?.volid ?? ""));
        // Start with a size that fits the machine's free memory.
        if (n && app.resources.standard.memoryMB * 1024 ** 2 > n.memFree) {
          setTier("light");
          setCores(app.resources.light.cores);
          setMem(app.resources.light.memoryMB);
          setDisk(app.resources.light.diskGB);
        }
      })
      .catch((e) => live && setLoadErr(errText(e)));
    return () => {
      live = false;
    };
  }, [app]);

  const pick = (t: Tier) => {
    setTier(t);
    setCores(app.resources[t].cores);
    setMem(app.resources[t].memoryMB);
    setDisk(app.resources[t].diskGB);
  };

  const nodeInfo = opts?.nodes.find((n) => n.name === node);
  const stores = opts?.storages.filter((s) => s.node === node) ?? [];
  const st = stores.find((s) => s.id === storage);
  const memTight = nodeInfo && mem * 1024 ** 2 > nodeInfo.memFree;
  const diskTight = st && disk * 1024 ** 3 > st.free;
  const isVm = app.kind === "vm-iso";

  const submit = async () => {
    setErr(null);
    if (!name.trim()) return setErr({ m: "Give the app a name." });
    if (!node || !storage) return setErr({ m: "Pick a machine and where to keep its data." });
    if (isVm && !iso && !isoUrl.trim() && mode === "proxmox") return setErr({ m: "Pick an installer image, or paste a download link for one.", h: app.isoPage ? `Get it from ${app.isoPage}` : undefined });
    const usePw = pw && pwSkip !== "yes";
    if (usePw && !password) return setErr({ m: `Set a password for ${app.name}, or skip it.` });
    if (usePw && password.length < pw.min) return setErr({ m: `The password needs at least ${pw.min} characters.` });
    if (usePw && !/^[\x20-\x7e]+$/.test(password)) return setErr({ m: "Use only letters, numbers, spaces and keyboard symbols in the password." });
    if (usePw && password2 !== password) return setErr({ m: "The two passwords don't match. Type the same one in both boxes." });
    const req: InstallRequest = {
      app: app.id,
      name: name.trim(),
      node,
      storage: st?.name ?? storage,
      cores,
      memoryMB: mem,
      diskGB: disk,
      onboot,
      vmid: vmid ? Number(vmid) : undefined,
      bridge: bridge || undefined,
      ip: ip.trim() || undefined,
      gateway: gw.trim() || undefined,
      share: share && !isVm ? { id: share, path: sharePath } : undefined,
      password: usePw ? password : undefined,
      iso: isVm && iso !== LATEST ? iso || undefined : undefined,
      isoUrl: isVm ? (iso === LATEST ? opts?.latestIso?.url : !iso ? isoUrl.trim() || undefined : undefined) : undefined,
      dataDiskGB: isVm && app.dataDiskGB ? dataDisk : undefined,
    };
    setBusy(true);
    try {
      const r = await api<{ task: string; guest: string }>("/api/install", { body: req });
      toast({ text: `Installing ${req.name}`, action: { label: "Show log", run: () => useLive.getState().openActivity(r.task) } });
      useLive.getState().refresh();
      onStarted(r.task, { password: req.password });
    } catch (e) {
      setErr({ m: errText(e), h: errHint(e) });
    } finally {
      setBusy(false);
    }
  };

  if (loadErr)
    return (
      <p className="note warn">
        <CircleAlert size={15} />
        <span>{loadErr}</span>
      </p>
    );
  if (!opts)
    return (
      <p className="muted" style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <Spinner /> Checking what fits
      </p>
    );

  return (
    <form
      id="install-form"
      style={{ display: "flex", flexDirection: "column", gap: 16 }}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      {already.length > 0 && (
        <p className="note">
          <span>
            You already have {already.length === 1 ? app.name : `${already.length} of ${app.name}`}.{" "}
            <a className="linkbtn" href={`/machines?machine=${encodeURIComponent(already[0].id)}`}>
              Open {already[0].name}
            </a>
            . Installing again makes a second, separate copy.
          </span>
        </p>
      )}
      <div className="form2">
        <label className="fld wide">
          <span>Name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} required />
        </label>
        <label className="fld">
          <span>Runs on</span>
          <select
            value={node}
            onChange={(e) => {
              setNode(e.target.value);
              const s = opts.storages.filter((x) => x.node === e.target.value && !x.atRisk).sort((a, b) => b.free - a.free)[0];
              setStorage(s?.id ?? "");
            }}
          >
            {opts.nodes.map((n) => (
              <option key={n.name} value={n.name}>
                {n.name}, {bytes(n.memFree)} memory free
              </option>
            ))}
          </select>
        </label>
        <label className="fld">
          <span>Keep its data on</span>
          <select value={storage} onChange={(e) => setStorage(e.target.value)}>
            {stores.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}, {bytes(s.free)} free{s.atRisk ? " (disk failing)" : ""}
              </option>
            ))}
          </select>
        </label>
      </div>
      {st?.atRisk && (
        <p className="note warn">
          <CircleAlert size={15} />
          <span>The disk behind {st.name} is reporting errors. Anything stored there could be lost.</span>
        </p>
      )}
      <div className="fld">
        <span>Size</span>
        <div className="tiers" role="radiogroup" aria-label="Size">
          {(Object.keys(TIER) as Tier[]).map((t) => (
            <button key={t} type="button" className="tier" role="radio" aria-checked={tier === t} onClick={() => pick(t)}>
              <b>{TIER[t]}</b>
              <small>
                {app.resources[t].cores} {app.resources[t].cores === 1 ? "core" : "cores"}, {gb(app.resources[t].memoryMB)}, {app.resources[t].diskGB} GB disk
              </small>
            </button>
          ))}
        </div>
      </div>
      {(memTight || diskTight) && (
        <p className="note warn">
          <CircleAlert size={15} />
          <span>
            {memTight ? `${node} has ${bytes(nodeInfo!.memFree)} of memory free, less than this size needs. ` : ""}
            {diskTight ? `${st!.name} has ${bytes(st!.free)} free, less than the ${disk} GB disk.` : ""}
          </span>
        </p>
      )}
      {pw && pwSkip === "yes" && (
        <p className="note warn">
          <CircleAlert size={15} />
          <span>
            No password. {app.name} will start with its default sign-in until you change it inside the app.{" "}
            <button type="button" className="linkbtn" onClick={() => setPwSkip("no")}>
              Set a password
            </button>
          </span>
        </p>
      )}
      {pw && pwSkip !== "yes" && (
        <div className="form2">
          <label className="fld">
            <span>{pw.label}</span>
            <input
              type={showPw ? "text" : "password"}
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                if (pwSkip === "asking") setPwSkip("no");
              }}
              autoComplete="new-password"
              maxLength={128}
              placeholder={`At least ${pw.min} characters`}
              spellCheck={false}
              required
              minLength={pw.min}
              aria-describedby="pw-help"
            />
          </label>
          <label className="fld">
            <span>Confirm password</span>
            <input
              type={showPw ? "text" : "password"}
              value={password2}
              onChange={(e) => setPassword2(e.target.value)}
              autoComplete="new-password"
              maxLength={128}
              placeholder="Type it again"
              spellCheck={false}
              required
              aria-invalid={pwMismatch || undefined}
              aria-describedby="pw2-help"
            />
            {pwMismatch && (
              <small id="pw2-help" className="bad">
                Doesn&apos;t match yet.
              </small>
            )}
            {pwMatch && (
              <small id="pw2-help" className="good">
                Matches.
              </small>
            )}
          </label>
          <div className="fld wide">
            <small id="pw-help">
              Set for you during install and never saved by the dashboard.{" "}
              <button type="button" className="linkbtn" onClick={() => setShowPw((v) => !v)}>
                {showPw ? "Hide" : "Show"} password
              </button>
              {pwSkip === "no" && (
                <>
                  {" or "}
                  <button type="button" className="linkbtn" onClick={() => setPwSkip("asking")}>
                    skip
                  </button>
                </>
              )}
            </small>
          </div>
          {pwSkip === "asking" && (
            <div className="note warn wide skipwarn" role="alertdialog" aria-labelledby="skip-h" aria-describedby="skip-d">
              <CircleAlert size={15} />
              <div>
                <b id="skip-h">Skip the password? Not recommended.</b>
                <p id="skip-d">
                  {app.name} would start with its factory sign-in, and for many apps that&apos;s a default anyone can look up online. Anything on your network, a guest&apos;s phone or a hacked smart plug
                  included, could get in, change its settings or see what it keeps. You&apos;d have to set a password inside {app.name} yourself, and soon.
                </p>
                <div className="acts-row">
                  <button type="button" className="btn pri sm" onClick={() => setPwSkip("no")} autoFocus>
                    Set a password
                  </button>
                  <button
                    type="button"
                    className="btn ghost sm"
                    onClick={() => {
                      setPwSkip("yes");
                      setPassword("");
                      setPassword2("");
                      setErr(null);
                    }}
                  >
                    Skip anyway
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
      {isVm && (
        <div className="form2">
          <label className="fld wide">
            <span>Installer</span>
            <select value={iso} onChange={(e) => setIso(e.target.value)} aria-describedby="iso-help">
              {opts.latestIso && <option value={LATEST}>Download the newest version for me ({opts.latestIso.version})</option>}
              <option value="">Paste a download link myself</option>
              {opts.isos.map((i) => (
                <option key={i.volid} value={i.volid}>
                  {i.name} on {i.node}
                </option>
              ))}
            </select>
            {iso === LATEST && opts.latestIso && (
              <small id="iso-help">
                {opts.latestIso.name}, straight from {new URL(opts.latestIso.url).host}. It downloads to your server once; that can take a few minutes.
              </small>
            )}
          </label>
          {app.dataDiskGB && (
            <label className="fld">
              <span>Disk for your files, GB</span>
              <input type="number" min={8} max={65536} value={dataDisk} onChange={(e) => setDataDisk(Math.max(1, Number(e.target.value) || 1))} aria-describedby="data-help" />
              <small id="data-help">
                {app.name} installs onto its own small disk and keeps your files on this one. Make it as big as the files you plan to store; {st ? `${st.name} has ${bytes(st.free)} free` : "you can add more later"}.
              </small>
            </label>
          )}
          {!iso && (
            <label className="fld wide">
              <span>Link to the installer</span>
              <input className="mono" value={isoUrl} onChange={(e) => setIsoUrl(e.target.value)} placeholder="https://…/installer.iso" inputMode="url" spellCheck={false} />
              {app.isoPage && (
                <small>
                  {app.isoHelp ? "Get it from " : "Copy the download link from "}
                  <a href={app.isoPage} target="_blank" rel="noreferrer">
                    {new URL(app.isoPage).host}
                  </a>
                  . {app.isoHelp}
                </small>
              )}
            </label>
          )}
        </div>
      )}
      <button type="button" className="advtoggle" aria-expanded={adv} aria-controls="adv" onClick={() => setAdv((v) => !v)}>
        <ChevronRight size={15} />
        Advanced options
      </button>
      {adv && (
        <div className="adv" id="adv">
          <div className="form3">
            <label className="fld">
              <span>Cores</span>
              <input type="number" min={1} max={nodeInfo?.cores ?? 64} value={cores} onChange={(e) => setCores(Math.max(1, Number(e.target.value) || 1))} />
            </label>
            <label className="fld">
              <span>Memory, GB</span>
              <input type="number" min={0.25} step={0.25} value={+(mem / 1024).toFixed(2)} onChange={(e) => setMem(Math.max(256, Math.round((Number(e.target.value) || 0.25) * 4) * 256))} />
            </label>
            <label className="fld">
              <span>Disk, GB</span>
              <input type="number" min={1} value={disk} onChange={(e) => setDisk(Math.max(1, Number(e.target.value) || 1))} />
            </label>
          </div>
          <div className="form2">
            <label className="fld">
              <span>Machine number</span>
              <input className="mono" inputMode="numeric" value={vmid} onChange={(e) => setVmid(e.target.value.replace(/\D/g, ""))} placeholder={`${opts.nextId}, the next free one`} />
            </label>
            <label className="fld">
              <span>Network</span>
              <select value={bridge} onChange={(e) => setBridge(e.target.value)}>
                {opts.bridges.map((b) => (
                  <option key={b}>{b}</option>
                ))}
              </select>
            </label>
            {!isVm && (
              <>
                <label className="fld">
                  <span>Fixed address</span>
                  <input className="mono" value={ip} onChange={(e) => setIp(e.target.value)} placeholder="Automatic (DHCP)" spellCheck={false} />
                  <small>Like 192.168.1.50/24. Leave empty to let your router pick.</small>
                </label>
                <label className="fld">
                  <span>Gateway</span>
                  <input className="mono" value={gw} onChange={(e) => setGw(e.target.value)} placeholder="Your router, if the address is fixed" spellCheck={false} disabled={!ip.trim()} />
                </label>
              </>
            )}
          </div>
          {!isVm && (
            <div className="form2">
              <label className="fld">
                <span>Shared folder</span>
                <select value={share} onChange={(e) => setShare(e.target.value)}>
                  <option value="">None</option>
                  {opts.shares
                    .filter((s) => s.node === node)
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.hostPath})
                      </option>
                    ))}
                </select>
              </label>
              <label className="fld">
                <span>Folder inside the app</span>
                <input className="mono" value={sharePath} onChange={(e) => setSharePath(e.target.value)} disabled={!share} spellCheck={false} />
              </label>
            </div>
          )}
          {app.ports.length > 0 && (
            <div className="fld">
              <span>Network ports</span>
              <div className="ports">
                {app.ports.map((p) => (
                  <span key={`${p.port}${p.protocol}`} className="pill line">
                    {p.port}
                    {p.protocol === "udp" ? " (UDP)" : ""}, {p.label}
                  </span>
                ))}
              </div>
              <small>Each app gets its own address on your network, so these never clash with other apps.</small>
            </div>
          )}
          <div className="trow2">
            <div className="tt2">
              <b>Start with the host</b>
              <small>Comes back by itself after a reboot or power cut.</small>
            </div>
            <Switch on={onboot} onChange={setOnboot} label="Start with the host" />
          </div>
        </div>
      )}
      {err && (
        <p className="note warn" role="alert">
          <CircleAlert size={15} />
          <span>
            <b>{err.m}</b> {err.h}
          </span>
        </p>
      )}
      <button className="btn pri" type="submit" disabled={busy} style={{ alignSelf: "flex-start" }}>
        {busy && <Spinner size={14} />}
        Install {app.name}
      </button>
    </form>
  );
}

/** "Works with Sonarr and Radarr": the other apps this one names, each opening its own page. */
function WorksWith({ app, all, counts, onPick }: { app: CatalogApp; all: CatalogApp[]; counts: Record<string, number>; onPick: (id: string) => void }) {
  const list = companions(app, all);
  if (!list.length) return null;
  return (
    <p className="sub workswith">
      Works with{" "}
      {list.map((a, i) => (
        <span key={a.id}>
          {i > 0 ? (i === list.length - 1 ? " and " : ", ") : ""}
          <button type="button" className="linkbtn" onClick={() => onPick(a.id)}>
            {a.name}
          </button>
          {counts[a.id] ? " (installed)" : ""}
        </span>
      ))}
      .
    </p>
  );
}

function AppSheet({ app, onClose, all, counts, onPick }: { app: CatalogApp | null; onClose: () => void; all: CatalogApp[]; counts: Record<string, number>; onPick: (id: string) => void }) {
  const [task, setTask] = useState<string | null>(null);
  // The chosen password lives only here, in this open sheet, so the finished install can show it once.
  const [chosen, setChosen] = useState<Chosen>({});
  const oneClick = useLive((s) => !!s.overview?.capabilities.oneClick);
  const [last, setLast] = useState(app);
  if (app && app !== last) {
    setLast(app);
    setTask(null);
    setChosen({});
  }
  if (!app && chosen.password) setChosen({});
  const a = app ?? last;
  return (
    <Sheet open={!!app} onClose={onClose} wide title={a?.name ?? ""} sub={a?.tagline} icon={a && <AppIcon a={a} size={24} className="glyph xl" />}>
      {a &&
        (task ? (
          <Installing task={task} app={a} chosen={chosen} onDone={onClose} />
        ) : (
          <>
            <p className="lead" style={{ color: "var(--ink)" }}>
              {a.description}
            </p>
            <div className="acts-row">
              <span className="pill line">{KIND[a.kind]}</span>
              <span className="pill line">{CATEGORIES.find((c) => c.id === a.category)?.name}</span>
              <a className="pill line" href={a.website} target="_blank" rel="noreferrer" style={{ textDecoration: "none" }}>
                Website <ExternalLink size={11} />
              </a>
            </div>
            <WorksWith app={a} all={all} counts={counts} onPick={onPick} />
            {a.source === "casaos" && (
              <p className="note">
                <Info size={15} />
                <span>{STORE_CREDIT}</span>
              </p>
            )}
            {a.note && (
              <p className="note">
                <Info size={15} />
                <span>{a.note}</span>
              </p>
            )}
            {a.kind !== "vm-iso" && (
              <p className="note">
                <Info size={15} />
                <span>Runs in its own small container, kept apart from your other apps. {oneClick ? "Most of the wait is downloading the app." : "The first start takes a few extra minutes while its tools install."}</span>
              </p>
            )}
            <InstallForm
              key={a.id}
              app={a}
              onStarted={(t, c) => {
                setChosen(c);
                setTask(t);
              }}
            />
          </>
        ))}
    </Sheet>
  );
}

export function AppStore() {
  const router = useRouter();
  const params = useSearchParams();
  const guests = useLive((s) => s.overview?.guests) ?? NO_GUESTS;
  const [q, setQ] = useState("");
  const [cat, setCat] = useState<Category | "all">("all");
  const [store, setStore] = useState<{ apps: CatalogApp[]; error?: string; loading: boolean }>({ apps: [], loading: true });
  useEffect(() => {
    const ac = new AbortController();
    api<{ apps: CatalogApp[]; error?: string }>("/api/store", { signal: ac.signal })
      .then((r) => setStore({ ...r, loading: false }))
      .catch((e) => {
        if ((e as Error).name !== "AbortError") setStore({ apps: [], error: errText(e), loading: false });
      });
    return () => ac.abort();
  }, []);
  // Store apps that are also built in are left out: the built-in ones are set up for this dashboard.
  const extra = useMemo(() => {
    const plain = (n: string) => n.toLowerCase().replace(/[^a-z0-9]/g, "");
    const builtIn = new Set(CATALOG.map((a) => plain(a.name)));
    return store.apps.filter((a) => !builtIn.has(plain(a.name)));
  }, [store.apps]);
  const all = useMemo(() => [...CATALOG, ...extra], [extra]);
  const openId = params.get("app");
  const open = openId ? (CATALOG_BY_ID[openId] ?? extra.find((a) => a.id === openId) ?? null) : null;
  const counts = useMemo(() => {
    const m: Record<string, number> = {};
    for (const g of guests) if (g.app?.id) m[g.app.id] = (m[g.app.id] ?? 0) + 1;
    return m;
  }, [guests]);
  const match = (a: CatalogApp) => (cat === "all" || a.category === cat) && (!q || `${a.name} ${a.tagline} ${a.description}`.toLowerCase().includes(q.toLowerCase()));
  const list = CATALOG.filter(match);
  const more = extra.filter(match);
  const fresh = Object.keys(counts).length === 0;
  const feat = CATALOG.find((a) => a.featured && !counts[a.id]) ?? CATALOG.find((a) => !counts[a.id]);
  const setOpen = (id: string | null) => router.replace(id ? `/apps?app=${id}` : "/apps", { scroll: false });

  return (
    <div className="view-in">
      <div className="page-head">
        <div>
          <p className="lbl">{all.length} apps, each in its own container or VM</p>
          <h1>App store</h1>
        </div>
      </div>
      {!q && cat === "all" && feat && (
        <div className="feature card">
          <Metal />
          <div>
            <div className="fl1">
              <Glyph name={feat.icon} size={26} className="glyph xl acc" />
              <div>
                <span className="muted" style={{ fontSize: 12.5 }}>
                  {fresh ? "Worth starting with" : "Not in your lab yet"}
                </span>
                <h2>{feat.name}</h2>
              </div>
            </div>
            <p>{feat.description}</p>
          </div>
          <div className="feat-side">
            <dl>
              <div>
                <dt>Runs as</dt>
                <dd>{KIND[feat.kind]}</dd>
              </div>
              <div>
                <dt>Memory</dt>
                <dd>{gb(feat.resources.standard.memoryMB)}</dd>
              </div>
              <div>
                <dt>Disk</dt>
                <dd>{feat.resources.standard.diskGB} GB</dd>
              </div>
            </dl>
            <button className="btn pri" type="button" onClick={() => setOpen(feat.id)}>
              Install {feat.name}
            </button>
          </div>
        </div>
      )}
      <div className="storehead">
        <label className="search">
          <Search size={15} />
          <span className="vh">Search apps</span>
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search apps" />
        </label>
      </div>
      <div className="cats" role="group" aria-label="Categories">
        <button type="button" className="cat" aria-pressed={cat === "all"} onClick={() => setCat("all")}>
          All <span className="n">{all.length}</span>
        </button>
        {CATEGORIES.map((c) => {
          const n = all.filter((a) => a.category === c.id).length;
          return n ? (
            <button key={c.id} type="button" className="cat" aria-pressed={cat === c.id} onClick={() => setCat(c.id)}>
              {c.name} <span className="n">{n}</span>
            </button>
          ) : null;
        })}
      </div>
      <div className="section">
        {list.length > 0 && (
          <div className="storegrid">
            {list.map((a) => (
              <AppCard key={a.id} a={a} installed={counts[a.id] ?? 0} onOpen={() => setOpen(a.id)} />
            ))}
          </div>
        )}
        {more.length > 0 && (
          <>
            <div className="storemore">
              <h2>More from the CasaOS app store</h2>
              <p>{STORE_CREDIT}</p>
            </div>
            <div className="storegrid">
              {more.map((a) => (
                <AppCard key={a.id} a={a} installed={counts[a.id] ?? 0} onOpen={() => setOpen(a.id)} />
              ))}
            </div>
          </>
        )}
        {store.loading && !q && <p className="empty">Loading more apps from the CasaOS app store…</p>}
        {store.error && !store.apps.length && <p className="empty">{store.error} The built-in apps above still work.</p>}
        {!list.length && !more.length && !store.loading && (
          <div className="empty-card">
            <b>No app matches “{q}”</b>
            <span>Any Proxmox VM or container can still get an Open link from its details on the Machines page.</span>
          </div>
        )}
      </div>
      <AppSheet app={open} onClose={() => setOpen(null)} all={all} counts={counts} onPick={setOpen} />
      {/* A link to a store app can arrive before the store list does: say so instead of showing nothing. */}
      <Sheet open={!open && !!openId?.startsWith("casaos-") && (store.loading || !!store.error)} onClose={() => setOpen(null)} wide title="CasaOS app store" sub="Getting this app's details">
        {store.error ? (
          <p className="note warn">
            <CircleAlert size={15} />
            <span>Couldn&apos;t load the CasaOS app store: {store.error}</span>
          </p>
        ) : (
          <p className="muted" style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <Spinner /> Loading the app store
          </p>
        )}
      </Sheet>
    </div>
  );
}
