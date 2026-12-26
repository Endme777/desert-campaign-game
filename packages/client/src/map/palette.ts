import type { Side } from "@desert/engine";

/** Terrain fills by terrain id. Ids not listed get a neutral sand. */
export const TERRAIN_COLOURS: Record<string, number> = {
  sea: 0x3d6d8f,
  clear: 0xeedcae,
  desert: 0xe6d3a3,
  gravel: 0xd8c49a,
  saltmarsh: 0xbfc8b0,
  heavyVegetation: 0x9fb37a,
  delta: 0xb9c98b,
  rough: 0xc9ae7a,
  mountain: 0xa88a62,
  escarpment: 0x9c7a4e,
  town: 0xd9c08e,
  city: 0xcdb284,
};
export const DEFAULT_TERRAIN = 0xe2d0a2;

/** Hexside features by type id, drawn along the shared edge. */
export const HEXSIDE_STYLE: Record<string, { color: number; width: number }> = {
  ridge: { color: 0x7a5a32, width: 2 },
  slope: { color: 0x8c6a3e, width: 2 },
  escarpment: { color: 0x5a3c1c, width: 3.5 },
  wadi: { color: 0x6f8a5a, width: 2 },
  minorRiver: { color: 0x3d6d8f, width: 2.5 },
  majorRiver: { color: 0x2b5677, width: 4 },
};
export const DEFAULT_HEXSIDE = { color: 0x5a3c1c, width: 2.5 };

interface Signals {
  readonly sides: Readonly<Record<Side, { readonly fill: number; readonly ink: number }>>;
  /** The same sides in the diary's small map and in the battle played out, as CSS colours. */
  readonly print: Readonly<Record<Side, string>>;
  readonly table: Readonly<Record<Side, readonly [fill: string, ink: string]>>;
  /** Tones of the map views. */
  readonly tones: Readonly<Record<Tone, number>>;
  readonly supplyEdge: number;
  readonly front: number;
  /** A strength bar that is full, worn and nearly empty. */
  readonly bar: readonly [number, number, number];
  /** What a text calls them. */
  readonly words: { readonly axis: string; readonly commonwealth: string; readonly front: string; readonly supply: string };
}
export type Tone = "good" | "goodFar" | "low" | "bad" | "own" | "enemy" | "water" | "bomber";

const USUAL: Signals = {
  sides: { axis: { fill: 0x7d8b4a, ink: 0x1d2410 }, commonwealth: { fill: 0xc98a4b, ink: 0x2b1708 } },
  print: { axis: "#4f6b2f", commonwealth: "#b4552d" },
  table: { axis: ["#6f8250", "#1f2814"], commonwealth: ["#c9824f", "#3b1d0c"] },
  tones: { good: 0x3f8f4f, goodFar: 0x9cc26a, low: 0xe0a020, bad: 0xc8321e, own: 0x2f6db5, enemy: 0xc8321e, water: 0x2f86b8, bomber: 0x8a4fb0 },
  supplyEdge: 0x1f7a35,
  front: 0xb3261e,
  bar: [0x4caf50, 0xf0b429, 0xd8402a],
  words: { axis: "green", commonwealth: "orange", front: "red", supply: "green" },
};

/** Told apart with any colour vision: blue against orange instead of green against red (after Okabe and Ito). */
const SAFE: Signals = {
  sides: { axis: { fill: 0x5b9bd0, ink: 0x0b2238 }, commonwealth: { fill: 0xe69f00, ink: 0x2e1c00 } },
  print: { axis: "#0072b2", commonwealth: "#d55e00" },
  table: { axis: ["#4a8fc7", "#0b2238"], commonwealth: ["#e69f00", "#2e1c00"] },
  tones: { good: 0x0072b2, goodFar: 0x56b4e9, low: 0xf0e442, bad: 0xd55e00, own: 0x0072b2, enemy: 0xd55e00, water: 0x56b4e9, bomber: 0xcc79a7 },
  supplyEdge: 0x0072b2,
  front: 0xc04a00,
  bar: [0x2b8fd6, 0xf0e442, 0xd55e00],
  words: { axis: "blue", commonwealth: "orange", front: "dark orange", supply: "blue" },
};

let signals = USUAL;
export function setSafeColours(on: boolean) {
  signals = on ? SAFE : USUAL;
}

/** The colours that carry a meaning, as chosen in the options: ask each time something is drawn. */
export const colours = (): Signals => signals;
export const sideColours = (side: Side) => signals.sides[side];
export const barColour = (share: number) => signals.bar[share >= 0.66 ? 0 : share >= 0.33 ? 1 : 2];
export const cssColour = (n: number) => `#${n.toString(16).padStart(6, "0")}`;

export const LINK_COLOURS = { road: 0x5b3a1e, track: 0x8a6a45, rail: 0x2b2b2b } as const;
