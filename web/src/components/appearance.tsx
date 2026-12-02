"use client";

import { Check } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, errText } from "@/client/api";
import { useLive } from "@/client/store";
import { ACCENTS, BEAMS, MODES, applyAppearance, isHex, normalizeAppearance, tooDark, type Appearance } from "@/lib/theme";

/** Accent color and background light. Changes show at once and save a moment later. */
export function AppearanceCard({ initial }: { initial?: Appearance }) {
  const toast = useLive((s) => s.toast);
  const [look, setLook] = useState(() => normalizeAppearance(initial));
  const [hex, setHex] = useState(look.accent);
  const picker = useRef<HTMLInputElement>(null);
  const saveT = useRef(0);
  const pending = useRef<Partial<Appearance> | null>(null);

  const flush = useCallback(
    (keepalive = false) => {
      clearTimeout(saveT.current);
      const body = pending.current;
      if (!body) return;
      pending.current = null;
      api("/api/prefs", { method: "PUT", body: { appearance: body }, keepalive }).catch((e) => toast({ text: `Couldn't save the look. ${errText(e)}`, bad: true }));
    },
    [toast],
  );
  useEffect(() => {
    const onHide = () => flush(true);
    addEventListener("pagehide", onHide);
    return () => {
      removeEventListener("pagehide", onHide);
      flush(true);
    };
  }, [flush]);

  const change = (patch: Partial<Appearance>) => {
    const next = { ...look, ...patch };
    setLook(next);
    if (patch.accent) setHex(patch.accent);
    applyAppearance(next);
    pending.current = { ...pending.current, ...patch };
    clearTimeout(saveT.current);
    saveT.current = window.setTimeout(() => flush(), 350);
  };

  const preset = ACCENTS.find((p) => p.hex === look.accent);
  const custom = !preset;

  return (
    <section className="setcard card" id="appearance" aria-labelledby="look-h">
      <header>
        <h2 id="look-h">Appearance</h2>
        <p>Light or dark, and the color for buttons, selection, charts and the insight card. The whole dashboard follows as you choose.</p>
      </header>

      <div className="fld">
        <span>Theme</span>
        <div className="presets" role="radiogroup" aria-label="Theme">
          {MODES.map((m) => (
            <button key={m.id} type="button" className="pre" role="radio" aria-checked={look.mode === m.id} onClick={() => change({ mode: m.id })}>
              <b>{m.name}</b>
              <small>{m.desc}</small>
            </button>
          ))}
        </div>
      </div>

      <span className="fldlab">Accent color</span>
      <div className="swatches" role="radiogroup" aria-label="Accent color">
        {ACCENTS.map((p) => (
          <button key={p.id} type="button" role="radio" aria-checked={look.accent === p.hex} className="sw" onClick={() => change({ accent: p.hex })}>
            <i style={{ background: p.hex }}>{look.accent === p.hex && <Check size={14} strokeWidth={2.5} color={tooDark(p.hex) ? "#fff" : "#18191b"} />}</i>
            <small>{p.name}</small>
          </button>
        ))}
        <button type="button" role="radio" aria-checked={custom} className="sw" onClick={() => picker.current?.click()}>
          <i className="custom" style={custom ? { background: look.accent } : undefined}>
            {custom && <Check size={14} strokeWidth={2.5} color={tooDark(look.accent) ? "#fff" : "#18191b"} />}
          </i>
          <small>Custom</small>
        </button>
        <input ref={picker} type="color" className="vh" tabIndex={-1} aria-hidden="true" value={look.accent} onChange={(e) => change({ accent: e.target.value.toLowerCase() })} />
      </div>

      <div className="hexrow">
        <label className="fld">
          <span>Color code</span>
          <input
            value={hex}
            spellCheck={false}
            maxLength={7}
            onChange={(e) => {
              const v = e.target.value.trim();
              const h = v.startsWith("#") ? v : `#${v}`;
              setHex(h);
              if (isHex(h)) change({ accent: h.toLowerCase() });
            }}
            aria-invalid={!isHex(hex)}
          />
        </label>
        <div className="sample" aria-hidden="true">
          <span className="btn pri sm">Install app</span>
          <span className="switch" aria-checked="true">
            <i />
          </span>
          <span className="meter acc">
            <i style={{ width: "62%" }} />
          </span>
        </div>
      </div>
      {!isHex(hex) && <p className="sub">Use six hex digits, like #f08a2c.</p>}
      {isHex(hex) && tooDark(look.accent) && <p className="sub alert-ink">This color is hard to see on the dark background. Buttons and focus rings may get lost.</p>}

      <div className="fld" style={{ marginTop: 6 }}>
        <span>Background light</span>
        <div className="presets" role="radiogroup" aria-label="Background light">
          {BEAMS.map((b) => (
            <button key={b.id} type="button" className="pre" role="radio" aria-checked={look.beam === b.id} onClick={() => change({ beam: b.id })}>
              <b>{b.name}</b>
              <small>{b.desc}</small>
            </button>
          ))}
        </div>
      </div>

      {(look.accent !== ACCENTS[0].hex || look.beam !== "neutral") && (
        <div className="acts-row">
          <button className="btn ghost" type="button" onClick={() => change({ accent: ACCENTS[0].hex, beam: "neutral" })}>
            Back to the original color and light
          </button>
        </div>
      )}
    </section>
  );
}
