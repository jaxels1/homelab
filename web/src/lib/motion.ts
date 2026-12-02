import type { Transition } from "motion/react";

/** Spring presets from the spec: stiffness 380-450, damping 28-34. */
export const spring = {
  /** Drawers, modals, slide-overs. */
  panel: { type: "spring", stiffness: 380, damping: 32 } satisfies Transition,
  /** Segmented switch (Quiet / Performance). */
  switch: { type: "spring", stiffness: 450, damping: 30 } satisfies Transition,
  /** Card reordering. */
  reorder: { type: "spring", stiffness: 420, damping: 34 } satisfies Transition,
} as const;

/** Used when `prefers-reduced-motion` is set: no spring, just a short fade. */
export const reduced: Transition = { duration: 0.12, ease: "linear" };

/** Pick the right transition. Pass `useReducedMotion()` from motion/react. */
export function pick(t: Transition, reduce: boolean | null): Transition {
  return reduce ? reduced : t;
}
