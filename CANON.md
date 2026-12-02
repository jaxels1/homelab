# Proxmox Steroids: Brand & Art Canon

Living art bible. Read before any visual, UI, or copy change. Update the Change Log when the user intentionally evolves the brand.

## Direction
Modern minimalist consumer OS for homelabbers. Calm neutral chrome, one accent, and quiet nods to the hardware people actually run: TinyMiniMicro mini PCs (HP ProDesk/EliteDesk, Lenovo ThinkCentre Tiny, Dell OptiPlex Micro) and 10-inch mini racks.

References and what is borrowed:
- **UniFi OS:** restraint, and the lesson from its critiques that the home screen should lead to actions, not just statistics.
- **Mini PC chassis:** graphite and aluminium finishes, perforated vent grids, a single small power LED.
- **Teenage Engineering:** the chrome stays colorless; color lives only in the thing being shown.

## Palette: 70 / 20 / 10
Count by screen area. Status is carried by shape first (filled dot = running, ring = stopped, half = starting), so color is never the only signal.

### 70%: Base neutrals (grounds, surfaces, lines)
| Token | Light ("Aluminium") | Dark ("Graphite") | Use |
|---|---|---|---|
| `ground` | `#ECEDEE` | `#18191B` | Page |
| `surface` | `#F7F7F8` | `#222326` | Cards, panels, rows |
| `line` | `#DCDDDF` | `#303236` | Hairlines, dividers (decorative only) |

### 20%: Secondary neutrals (text, icons, chassis fills, data)
| Token | Light | Dark | Use |
|---|---|---|---|
| `ink` | `#1D1E20` | `#EDEEEF` | Primary text, icons, filled status dots, data bars |
| `steel` | `#64676C` | `#9A9DA2` | Secondary text, unused data, vent perforation |

### 10%: Accent and alert
| Token | Light | Dark | Use |
|---|---|---|---|
| `accent` | `#D46600` | `#F08A2C` | Proxmox-orange family. Primary action fill, selection, focus ring, the host power LED. One primary action per view. |
| `accent-text` | `#A35000` | `#F08A2C` | Orange as small text (links, inline emphasis), rarely |
| `alert` | `#C8372D` | `#EC6157` | Failures only (SMART errors, degraded pool, failed task). Must stay under ~1% of the screen. |

Why orange: it's the one color homelabbers already tie to their hypervisor, so the single accent reads as "Proxmox" without a logo.

### Contrast (WCAG, checked 2026-12-01)
- `ink` on `surface`: 15.6 (light), 13.5 (dark). `steel` on `surface`: 5.3 / 5.8.
- On an `accent` fill, text is `ink` (light, 4.5:1) or `ground` (dark, 7.0:1). Never white text on orange (3.2:1).
- `accent` as a UI fill vs `surface`: 3.4 (light), 6.3 (dark). `accent-text` on `surface`: 5.3 (light).
- `alert` on `surface`: 4.9 (light), 4.8 (dark).
- `line` is decorative (1.2-1.3:1). Controls must not rely on it as their only boundary.

## Typography
- Display and UI: **IBM Plex Sans** (a nod to ThinkCentre's IBM lineage). Light 300 for the greeting, 400 and 500 for UI. Two weights per view at most.
- Mono: **IBM Plex Mono**, only for real machine strings (addresses, VMIDs, paths). Never for decorative labels.
- Sentence case everywhere. No all-caps labels. Numbers use `tabular-nums`.

## Surfaces, Shapes & Motion
- Rhythm: vertical spacing snaps to 44 px, one rack unit (1U = 44.45 mm). Half-unit 22 px for tight spacing.
- Radius: 6 px controls, 12 px rows and cards, 20 px for the host panel. Nothing fully round except status dots.
- Depth: flat surfaces separated by tone, not shadows. A perforated vent pattern (`steel` dots on `surface`) may appear on hardware-like panels, at low contrast and never behind text.
- Motion: utilitarian surfaces use instant or ≤120 ms opacity/transform. Springs only for drawers and sheets (stiffness 380–450, damping 30–34). Respect reduced motion.

## Voice & Copy
- Plain, warm, short. Random greeting on the home screen ("Rise and shine", "Welcome back"), but every status line states a fact.
- Name things by what users do: "Open", "Stop", "Snapshot", "Install app".
- Banned: "seamless", "unlock", "supercharge", "successfully", exclamation marks in system copy.

## Explicit Never-Do
- No colors outside `canon.json` (`allowed_colors`) without adding them on purpose and logging it here.
- No green/yellow/blue status colors. Status is shape plus `ink`/`steel`, with `alert` only for failures.
- No gradients, glows, neon, or decorative blobs.
- No identical stat-card bento grids with sparklines as the home screen.
- No white text on orange.

## Change Log
- 2026-12-01: Initialized `CANON.md` and `canon.json`.
- 2026-12-01: Set minimalist palette (70/20/10) with a Proxmox-orange accent, after the user rejected the warm gouache palette as too colorful. Replaces the earlier warm-stone tokens.
