"use client";

import { Command } from "cmdk";
import { Database, ExternalLink, Gauge, House, LayoutGrid, ListChecks, Palette as PaletteIcon, Pencil, RefreshCw, Search, Server, Settings, Wind } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Glyph, GuestGlyph } from "@/client/icons";
import { NO_GUESTS, guestKind, useLive } from "@/client/store";
import { api } from "@/client/api";
import { CATALOG, type CatalogApp } from "@/lib/catalog";
import { matchWords } from "@/lib/search";

const PAGES = [
  { href: "/", label: "Home", icon: House },
  { href: "/apps", label: "App store", icon: LayoutGrid },
  { href: "/machines", label: "Machines", icon: Server },
  { href: "/storage", label: "Storage", icon: Database },
  { href: "/settings", label: "Settings", icon: Settings },
];

/** Ctrl/Cmd+K: jump anywhere, open any machine, install any app. */
export function Palette() {
  const open = useLive((s) => s.paletteOpen);
  const setOpen = useLive((s) => s.setPalette);
  const guests = useLive((s) => s.overview?.guests) ?? NO_GUESTS;
  const caps = useLive((s) => s.overview?.capabilities);
  const profile = useLive((s) => s.overview?.profile);
  const router = useRouter();
  const ref = useRef<HTMLDialogElement>(null);
  const [q, setQ] = useState("");
  // CasaOS store apps, fetched the first time the palette opens; shown once a search is typed.
  const [store, setStore] = useState<CatalogApp[] | null>(null);
  useEffect(() => {
    if (!open || store) return;
    const plain = (n: string) => n.toLowerCase().replace(/[^a-z0-9]/g, "");
    const builtIn = new Set(CATALOG.map((a) => plain(a.name)));
    api<{ apps: CatalogApp[] }>("/api/store")
      .then((r) => setStore(r.apps.filter((a) => !builtIn.has(plain(a.name)))))
      .catch(() => setStore([]));
  }, [open, store]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen(!useLive.getState().paletteOpen);
      }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [setOpen]);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      setQ("");
      d.showModal();
    }
    if (!open && d.open) d.close();
  }, [open]);

  const run = (fn: () => void) => {
    setOpen(false);
    fn();
  };

  return (
    <dialog
      ref={ref}
      className="palette"
      aria-label="Search"
      onCancel={(e) => {
        e.preventDefault();
        setOpen(false);
      }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
    >
      {open && (
        <Command label="Search apps, machines and settings" loop filter={matchWords}>
          <div className="pin">
            <Search size={16} />
            <Command.Input value={q} onValueChange={setQ} placeholder="Search apps, machines or settings" autoFocus />
          </div>
          <Command.List>
            <Command.Empty>Nothing matches “{q}”. Try an app name or a machine ID.</Command.Empty>
            <Command.Group heading="Go to">
              {PAGES.map((p) => (
                <Command.Item key={p.href} value={`go ${p.label}`} onSelect={() => run(() => router.push(p.href))}>
                  <span className="glyph">
                    <p.icon size={15} strokeWidth={1.75} />
                  </span>
                  {p.label}
                </Command.Item>
              ))}
              <Command.Item value="activity tasks log" onSelect={() => run(() => useLive.getState().openActivity())}>
                <span className="glyph">
                  <ListChecks size={15} strokeWidth={1.75} />
                </span>
                Activity
              </Command.Item>
            </Command.Group>
            {guests.length > 0 && (
              <Command.Group heading="Machines">
                {guests
                  .filter((g) => !g.template)
                  .map((g) => (
                    <Command.Item key={g.id} value={`machine ${g.name} ${g.vmid} ${g.node} ${g.ip ?? ""}`} onSelect={() => run(() => useLive.getState().openGuest(g.id))}>
                      <GuestGlyph g={g} size={14} />
                      {g.name}
                      <small>
                        {guestKind(g)} {g.vmid}
                      </small>
                    </Command.Item>
                  ))}
                {guests
                  .filter((g) => g.app?.url && g.status === "running")
                  .map((g) => (
                    <Command.Item key={`o:${g.id}`} value={`open ${g.name} launch`} onSelect={() => run(() => window.open(g.app!.url, "_blank", "noopener"))}>
                      <span className="glyph">
                        <ExternalLink size={14} strokeWidth={1.75} />
                      </span>
                      Open {g.name}
                      <small>New tab</small>
                    </Command.Item>
                  ))}
              </Command.Group>
            )}
            <Command.Group heading="Install">
              {CATALOG.map((a) => (
                <Command.Item key={a.id} value={`install ${a.name} ${a.tagline}`} onSelect={() => run(() => router.push(`/apps?app=${a.id}`))}>
                  <Glyph name={a.icon} size={14} />
                  Install {a.name}
                  <small>{a.kind === "vm-iso" ? "Virtual machine" : "Container"}</small>
                </Command.Item>
              ))}
              {q.trim().length >= 2 &&
                store?.map((a) => (
                  <Command.Item key={a.id} value={`install ${a.name} ${a.tagline}`} onSelect={() => run(() => router.push(`/apps?app=${a.id}`))}>
                    <span className="glyph pic" aria-hidden="true">
                      {/* eslint-disable-next-line @next/next/no-img-element -- a logo from the CasaOS store */}
                      {a.iconUrl ? <img src={a.iconUrl} alt="" loading="lazy" referrerPolicy="no-referrer" /> : null}
                    </span>
                    Install {a.name}
                    <small>CasaOS store</small>
                  </Command.Item>
                ))}
            </Command.Group>
            <Command.Group heading="Actions">
              <Command.Item value="customize home edit widgets layout" onSelect={() => run(() => router.push("/?edit=1"))}>
                <span className="glyph">
                  <Pencil size={14} strokeWidth={1.75} />
                </span>
                Customize the home screen
              </Command.Item>
              {caps?.powerProfile && (
                <Command.Item value="power profile performance quiet" onSelect={() => run(() => useLive.getState().setProfile(profile === "performance" ? "quiet" : "performance"))}>
                  <span className="glyph">{profile === "performance" ? <Wind size={14} strokeWidth={1.75} /> : <Gauge size={14} strokeWidth={1.75} />}</span>
                  Switch to {profile === "performance" ? "Quiet" : "Performance"}
                </Command.Item>
              )}
              <Command.Item value="connection proxmox host demo lab token" onSelect={() => run(() => router.push("/settings#connection"))}>
                <span className="glyph">
                  <Settings size={14} strokeWidth={1.75} />
                </span>
                Change connection
              </Command.Item>
              <Command.Item value="colors theme dark light mode accent appearance look" onSelect={() => run(() => router.push("/?edit=look"))}>
                <span className="glyph">
                  <PaletteIcon size={14} strokeWidth={1.75} />
                </span>
                Change colors and theme
              </Command.Item>
              <Command.Item value="updates check for updates version upgrade" onSelect={() => run(() => router.push("/settings#updates"))}>
                <span className="glyph">
                  <RefreshCw size={14} strokeWidth={1.75} />
                </span>
                Check for updates
              </Command.Item>
            </Command.Group>
          </Command.List>
          <div className="pfoot">
            <span>
              <span className="kbd">↑↓</span> to move
            </span>
            <span>
              <span className="kbd">Enter</span> to open
            </span>
            <span>
              <span className="kbd">Esc</span> to close
            </span>
          </div>
        </Command>
      )}
    </dialog>
  );
}
