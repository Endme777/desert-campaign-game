/**
 * How the game looks and sounds: every idea has its own switch, so each can
 * be tried by itself. None of them changes a rule or shows more than the
 * player's side may know. Switched off, the map looks as it did before.
 */
export interface Visuals {
  /** The desert drawn with relief, coast, dunes and winding roads instead of flat hexes. */
  readonly desertMap: boolean;
  /** The real lands and seas around the hex map; no part of the game. */
  readonly geography: boolean;
  /** Counters with a strength bar and status marks, merged into one marker per stack when zoomed out. */
  readonly counters: boolean;
  /** Enemy counters fade as the patrol report on them gets old. */
  readonly reportAge: boolean;
  /** A thin line at the edge of supply on the normal map. */
  readonly supplyEdge: boolean;
  readonly frontLine: boolean;
  readonly movePreview: boolean;
  readonly attackPreview: boolean;
  /** Units, trucks and planes travel instead of jumping. */
  readonly motion: boolean;
  /** Flashes and smoke where guns fire and bombs fall. */
  readonly fire: boolean;
  readonly weather: boolean;
  /** Battles played out step by step with dice, before the after-combat report. */
  readonly battleStage: boolean;
  /** The list of what needs attention, beside the map. */
  readonly needs: boolean;
  /** A newspaper page when a Game-Turn has ended. */
  readonly diary: boolean;
  readonly sound: boolean;
  readonly music: boolean;
  /** 0 to 1. */
  readonly soundVolume: number;
  readonly musicVolume: number;
}

/** The settings that are switches. */
export type Switch = Exclude<keyof Visuals, "soundVolume" | "musicVolume">;
export type Volume = "soundVolume" | "musicVolume";

export const DEFAULT_VISUALS: Visuals = {
  desertMap: true,
  geography: true,
  counters: true,
  reportAge: true,
  supplyEdge: true,
  frontLine: true,
  movePreview: true,
  attackPreview: true,
  motion: true,
  fire: true,
  weather: true,
  battleStage: true,
  needs: true,
  diary: true,
  // On, but quiet: nothing plays loudly on the first start.
  sound: true,
  music: true,
  soundVolume: 0.35,
  musicVolume: 0.25,
};

export const VISUAL_GROUPS: readonly { readonly name: string; readonly items: readonly { readonly id: Switch; readonly label: string; readonly hint: string; readonly volume?: Volume }[] }[] = [
  {
    name: "Map",
    items: [
      { id: "desertMap", label: "Drawn desert map", hint: "Relief, coast, dunes and winding roads instead of flat coloured hexes." },
      { id: "geography", label: "Lands around the map", hint: "The real Mediterranean of 1940 beyond the hexes. Only to look at: zoom all the way out to see it whole." },
      { id: "supplyEdge", label: "Supply edge", hint: "A thin green line where supply ends. With a unit selected, for that unit." },
      { id: "frontLine", label: "Front line", hint: "Drawn midway between the armies; the dashed line is where it ran when the Game-Turn began." },
      { id: "weather", label: "Weather on the map", hint: "Sandstorms, rain and heat over the map sections they cover." },
    ],
  },
  {
    name: "Counters",
    items: [
      { id: "counters", label: "Clear counters", hint: "Strength bar and status marks; stacks merge into one marker when you zoom out." },
      { id: "reportAge", label: "Fading patrol reports", hint: "The symbol on an enemy counter turns grey as your last report on it gets old, with its age in Game-Turns." },
    ],
  },
  {
    name: "Previews",
    items: [
      { id: "movePreview", label: "Move preview", hint: "Point at a hex: CP cost, cohesion lost and breakdown risk." },
      { id: "attackPreview", label: "Attack preview", hint: "Point at an enemy hex: odds and likely losses, as far as patrols have reported." },
    ],
  },
  {
    name: "Movement",
    items: [
      { id: "motion", label: "Moving units, trucks and planes", hint: "They travel along their route instead of jumping." },
      { id: "fire", label: "Gun flashes and smoke", hint: "Where barrages, assaults and bombs fall." },
    ],
  },
  {
    name: "Reports",
    items: [
      { id: "needs", label: "What needs me", hint: "A list of urgent problems beside the map; click a name to jump there." },
      { id: "battleStage", label: "Battles played out", hint: "Both sides lined up, dice and losses step by step, before the after-combat report. Off: the report comes at once." },
      { id: "diary", label: "Weekly newspaper", hint: "Opens when a Game-Turn has ended. The war diary keeps every page either way." },
    ],
  },
  {
    name: "Sound",
    items: [
      { id: "sound", label: "Sound effects", hint: "Wind, rain, engines and distant guns.", volume: "soundVolume" },
      { id: "music", label: "Music", hint: "Quiet pieces with pauses between them.", volume: "musicVolume" },
    ],
  },
];

const KEY = "desert.visuals.v1";

export function loadVisuals(): Visuals {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? { ...DEFAULT_VISUALS, ...(JSON.parse(raw) as Partial<Visuals>) } : DEFAULT_VISUALS;
  } catch {
    return DEFAULT_VISUALS;
  }
}

export function storeVisuals(v: Visuals) {
  try {
    localStorage.setItem(KEY, JSON.stringify(v));
  } catch {
    // A full or blocked store only means the choice is not remembered.
  }
}
