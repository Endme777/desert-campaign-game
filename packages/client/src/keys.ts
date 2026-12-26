/** The keyboard on the map: which key does what, and the list of them that the player can open. */
import type { MapViewId } from "./map/views";
import { MAP_VIEWS } from "./map/views";

export type KeyAction =
  | { readonly do: "drive"; readonly x: number; readonly y: number }
  | { readonly do: "zoom"; readonly by: number }
  | { readonly do: "view"; readonly view: MapViewId }
  | { readonly do: "next"; readonly step: 1 | -1 }
  | { readonly do: "front" | "find" | "forces" | "guide" | "keys" };

export interface KeyPress {
  readonly key: string;
  readonly shiftKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
}

const DRIVE: Readonly<Record<string, readonly [number, number]>> = {
  arrowleft: [-1, 0],
  arrowright: [1, 0],
  arrowup: [0, -1],
  arrowdown: [0, 1],
  a: [-1, 0],
  d: [1, 0],
  w: [0, -1],
  s: [0, 1],
};

/** The direction a key moves the map in, also asked when it is let go. */
export const driveOf = (key: string) => DRIVE[key.toLowerCase()];

export function keyAction(e: KeyPress): KeyAction | null {
  // Those belong to the browser: Ctrl+F, Ctrl+plus and the like.
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  const key = e.key.toLowerCase();
  const drive = DRIVE[key];
  if (drive) return { do: "drive", x: drive[0], y: drive[1] };
  const view = /^[1-9]$/.test(key) ? MAP_VIEWS[Number(key) - 1] : undefined;
  if (view) return { do: "view", view: view.id };
  switch (key) {
    case "+":
    case "=":
      return { do: "zoom", by: 1.25 };
    case "-":
    case "_":
      return { do: "zoom", by: 0.8 };
    case "n":
      return { do: "next", step: e.shiftKey ? -1 : 1 };
    case "h":
      return { do: "front" };
    case "l":
    case "/":
      return { do: "find" };
    case "f":
      return { do: "forces" };
    case "g":
      return { do: "guide" };
    case "?":
      return { do: "keys" };
    default:
      return null;
  }
}

/** In a field the keys write, and on a slider the arrows slide. */
export function isTyping(target: EventTarget | null): boolean {
  const t = target as { tagName?: string; type?: string; isContentEditable?: boolean } | null;
  if (!t?.tagName) return false;
  if (t.isContentEditable || t.tagName === "TEXTAREA" || t.tagName === "SELECT") return true;
  return t.tagName === "INPUT" && t.type !== "checkbox" && t.type !== "button";
}

export const KEY_LIST: readonly { readonly keys: readonly string[]; readonly what: string }[] = [
  { keys: ["Arrows", "W A S D"], what: "Move the map" },
  { keys: ["+", "\u2212"], what: "Zoom in and out" },
  { keys: ["H"], what: "Back to the front" },
  { keys: ["N", "Shift N"], what: "Next or previous unit that can still move" },
  { keys: ["L", "/"], what: "Find a place or one of your units" },
  { keys: [`1 to ${MAP_VIEWS.length}`], what: `Map views: ${MAP_VIEWS.map((v) => v.label).join(", ")}` },
  { keys: ["F"], what: "Your forces" },
  { keys: ["G"], what: "Rules guide" },
  { keys: ["Esc"], what: "Close the window on top, or let go of the unit" },
  { keys: ["?"], what: "This list" },
];

/** The next in the list after `now`, round and round; the first when `now` is not in it. */
export function cycle(ids: readonly string[], now: string | null, step: 1 | -1): string | null {
  if (ids.length === 0) return null;
  const i = now === null ? -1 : ids.indexOf(now);
  if (i < 0) return step === 1 ? ids[0]! : ids[ids.length - 1]!;
  return ids[(i + step + ids.length) % ids.length]!;
}
