/**
 * What makes the game easier to see and to handle: text size, less motion,
 * colours that stay apart with any colour vision, and a second click before
 * a unit moves. Kept in the browser like the other options. None of it
 * changes a rule or tells the player more.
 */
import { useSyncExternalStore } from "react";
import { setSafeColours } from "./map/palette";

export const TEXT_SIZES = [
  { value: 1, label: "Normal" },
  { value: 1.15, label: "Large" },
  { value: 1.3, label: "Larger" },
  { value: 1.5, label: "Largest" },
] as const;

export interface Comfort {
  /** Of the panels and windows; the map is zoomed instead. */
  readonly textSize: number;
  /** Units jump, dice lie still, and no flashes or drifting storms. */
  readonly lessMotion: boolean;
  readonly safeColours: boolean;
  /** With the mouse too, a move takes a second click; on a touch screen it always does. */
  readonly confirmMoves: boolean;
}

const KEY = "desert.comfort.v1";

/** The stored choice, field by field, so that a damaged or older one does no harm. */
export function readComfort(raw: string | null, systemLessMotion: boolean): Comfort {
  let saved: Partial<Comfort> = {};
  try {
    const data: unknown = raw ? JSON.parse(raw) : null;
    if (data && typeof data === "object") saved = data;
  } catch {
    // Damaged: start from the defaults.
  }
  const flag = (x: unknown, otherwise: boolean) => (typeof x === "boolean" ? x : otherwise);
  return {
    textSize: TEXT_SIZES.find((t) => t.value === saved.textSize)?.value ?? 1,
    // Until the player chooses here, the setting of the system counts.
    lessMotion: flag(saved.lessMotion, systemLessMotion),
    safeColours: flag(saved.safeColours, false),
    confirmMoves: flag(saved.confirmMoves, false),
  };
}

function load(): Comfort {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(KEY);
  } catch {
    // A browser that keeps nothing for this page.
  }
  return readComfort(raw, typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches);
}

let now = load();
const listeners = new Set<() => void>();

function show(c: Comfort) {
  setSafeColours(c.safeColours);
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.style.fontSize = c.textSize === 1 ? "" : `${c.textSize * 100}%`;
  root.toggleAttribute("data-large-text", c.textSize > 1);
  root.toggleAttribute("data-still", c.lessMotion);
  root.toggleAttribute("data-safe-colours", c.safeColours);
}
show(now);

export function setComfort(change: Partial<Comfort>) {
  now = { ...now, ...change };
  show(now);
  try {
    localStorage.setItem(KEY, JSON.stringify(now));
  } catch {
    // Only means the choice is not remembered.
  }
  for (const l of listeners) l();
}

export function useComfort(): Comfort {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => now,
    () => now,
  );
}
