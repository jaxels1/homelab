# Homelab (working name): Brand & Art Canon

Living art bible. Read it before any visual, UI or copy change. When the user deliberately changes the brand, log it in the Change Log. The product name is still a placeholder: use `BRAND` from `web/src/lib/brand.ts` and never hard-code it.

## Direction
A dark, calm home screen for the machine under the desk. The cards are cut from brushed metal with a flake finish that catches a light following the pointer. One grained diagonal beam lights the page from behind. Chrome stays colorless. Orange appears only where something wants your attention or your click.

References and what each one gives:
- **Mini PC chassis** (HP ProDesk, ThinkCentre Tiny): the graphite and anodised finish, and a single small power LED (the orange pane in the logo).
- **UniFi OS:** restraint, and a home screen that leads to actions rather than piling up statistics.
- **Teenage Engineering:** the chrome stays neutral and color lives in the thing being shown.

The approved reference is `design/prototype.html`.

## Accent is the user's choice
Settings, then Appearance, lets people pick the accent from presets (Ember, the default, plus Amber, Lime, Teal, Sky, Violet and Steel) or any custom color. `web/src/lib/theme.ts` derives every warm variable from that one color: `--accent-rgb`, `--accent-hi`, `--ember`, `--on-accent`, and the soft, mid and edge tints. So CSS and canvases must use those variables and never a literal orange. Alert red is fixed and never follows the accent. The background light can be Steel, Tinted (follows the accent) or Off.

## Palette (dark, shipping)
| Token | Value | Use |
|---|---|---|
| `--bg` | `#0B0B0C` | Page ground under the beam and grain |
| `--ink` | `#EDEEEF` | Primary text, icons, running status dots, data lines |
| `--mute` | `#8B8E94` | Secondary text, unused data |
| `--line` / `--line-2` | white at 7.5% / 12% | Hairlines and card edges (decorative only) |
| card gradient | `rgba(30,30,33,.82)` to `rgba(15,15,17,.88)` | Card surface |
| `--accent` | `#F08A2C` | One primary action per view, selection, focus ring, Performance mode |
| `--accent-hi` | `#F59A45` | Accent highlight inside the beam and the insight card |
| `--ember` | `#E2551B` | Deep end of the warm beam and the insight card glow |
| `--on-accent` | `#18191B` | Text on an orange fill. Never white on orange. |
| `--alert` | `#EC6157` | Failures only: SMART errors, failed tasks, full pools |

Ratio by screen area: about 85% ground and card neutrals, 12% ink and mute text, and at most 3% orange. Alert red stays under about 1% and appears only when something is actually wrong.

Status is carried by shape first: a filled dot means running, a ring means stopped, and a half dot means starting. Color is never the only signal.

### Light theme (built, Settings > Appearance)
`ground #ECEDEE`, `surface #F7F7F8`, `line #DCDDDF`, `ink #1D1E20`, `steel #64676C`, `accent #D46600`, `accent-text #A35000`, `alert #C8372D`. Use brushed aluminium in place of graphite flake.

## Typography
- **IBM Plex Sans** for display and UI, at weights 400 and 500, with 300 for the greeting. Use two weights per view at most.
- **IBM Plex Mono** only for real machine strings: addresses, VMIDs and paths.
- Sentence case everywhere and no all-caps labels. Numbers use `tabular-nums`.

## Surfaces
- **Cards:** radius 18 px. Rows and controls: 12 px. Pills and chips are fully rounded.
- **Metal cards** (`.w.metal`, the store feature, pools, hardware) use the shared flake canvas engine in `web/src/client/metal.ts`. Use them sparingly, at most three or four per screen.
- **Insight card:** an orange micro-grid with an ember glow. It is the only warm surface on the home screen.
- **Depth:** separation comes from tone and one inset highlight line, not drop shadows.

## Motion
- Utilitarian surfaces (tables, settings, the palette) are instant or take at most 120 ms, using opacity and transform only.
- Sheets slide in on `--spring`. The Quiet/Performance knob and switches use the same spring.
- When the home grid first paints, widgets enter once with a 28 ms stagger. There is no other ambient motion apart from the pointer-led metal light.
- Pressing tappable cards scales them to 0.985 for 80 ms.
- `prefers-reduced-motion` turns all of this off.

## Voice & Copy
- Plain, warm and short. The greeting changes with the hour ("Up late", "Good morning"), but every status line states a fact.
- Name things by what people do: "Open", "Shut down", "Install app", "Add to container".
- Errors say what happened and how to fix it. They never apologise and never say "something went wrong".
- Banned: "seamless", "unlock", "supercharge", "successfully", and exclamation marks in system copy.

## Never do
- Add colors outside `canon.json` without logging them here.
- Use green, yellow or blue status colors.
- Use white text on orange.
- Use neon glows, purple-blue gradients or decorative blobs. The beam and the insight glow are the only light effects.
- Use brand logos of third-party apps. App icons are Lucide glyphs on a shared tile.

## Change Log
- 2026-12-01: Initialized `CANON.md` and `canon.json`.
- 2026-12-01: Set a minimalist 70/20/10 palette with a Proxmox-orange accent, after the warm gouache palette was rejected as too colorful.
- 2026-12-02: Switched to the approved dark metal direction from the prototype: flake metal cards, grained beam, orange micro-grid insight card and the Quiet/Performance switch. Added `#0B0B0C`, `#8B8E94`, `#F59A45` and `#E2551B`. Light theme kept as a planned palette. The product name is now a placeholder ("Homelab").
- 2026-12-02: The user asked for themes. The accent is now user-selectable, with seven presets and a custom color, and the background light can be Steel, Tinted or Off. Ember orange stays the default.
- 2026-12-02: Light mode built (and Match this device). It uses aluminium metal and a pale beam. The insight card, code and logs stay dark. The accent is darkened per color for 3:1 on light cards.
