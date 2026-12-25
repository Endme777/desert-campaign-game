/**
 * Map views: what each colour layer over the map shows, worked out from the
 * player's own view of the state (viewFor), so nothing hidden can slip in.
 * Pure data; MapView draws it.
 */
import type { GameContent, GameState, HexId, MoveClass, Side, Unit } from "@desert/engine";
import { reportOf,
  aircraft,
  airDistance,
  ammoFor,
  availableAt,
  convoyCpa,
  drawArea,
  enemyCombatHexes,
  forbiddenFor,
  friendlyCombatHexes,
  freeWater,
  fuelCapacity,
  fuelPerBlock,
  fuelRate,
  isCombatUnit,
  isMapHex,
  mapIndex,
  moveClass,
  operating,
  otherSide,
  search,
  supplyCpa,
  supplyInRange,
  bracketUse,
  unitStrength,
  vehiclesCanDrink,
  weatherAt,
  wellAt,
  zocMap,
} from "@desert/engine";

export type MapViewId = "none" | "supply" | "zoc" | "fuelWater" | "air" | "strength";

export const MAP_VIEWS: readonly { readonly id: MapViewId; readonly label: string }[] = [
  { id: "none", label: "Normal" },
  { id: "supply", label: "Supply" },
  { id: "zoc", label: "Zones of control" },
  { id: "fuelWater", label: "Fuel and water" },
  { id: "air", label: "Air range" },
  { id: "strength", label: "Strength" },
];

export const TONES = {
  good: 0x3f8f4f,
  goodFar: 0x9cc26a,
  low: 0xe0a020,
  bad: 0xc8321e,
  own: 0x2f6db5,
  enemy: 0xc8321e,
  water: 0x2f86b8,
  bomber: 0x8a4fb0,
} as const;
export type Tone = keyof typeof TONES;

export interface Layer {
  readonly tone: Tone;
  readonly hexes: ReadonlySet<HexId>;
  /** Draw a line round the area as well. */
  readonly edge: boolean;
}

export interface Mark {
  readonly hex: HexId;
  readonly tone: Tone;
  readonly shape: "ring" | "drop" | "dropCrossed" | "text" | "base";
  readonly text?: string;
}

export interface ViewData {
  readonly layers: readonly Layer[];
  readonly marks: readonly Mark[];
  readonly legend: readonly { readonly tone: Tone; readonly text: string }[];
  readonly note?: string;
}

export type Shortage = "ammo" | "fuel" | "water" | "stores";

const shortageCache = new WeakMap<GameState, Map<string, readonly Shortage[]>>();

/** What one of the player's own units is short of now. */
export function shortages(content: GameContent, state: GameState, u: Unit): readonly Shortage[] {
  let byUnit = shortageCache.get(state);
  if (!byUnit) shortageCache.set(state, (byUnit = new Map()));
  let out = byUnit.get(u.id);
  if (!out) byUnit.set(u.id, (out = findShortages(content, state, u)));
  return out;
}

function findShortages(content: GameContent, state: GameState, u: Unit): Shortage[] {
  const out: Shortage[] = [];
  if (!isCombatUnit(content, u) || u.raider) return out;
  if (u.log) {
    const here = (kind: "ammo" | "fuel") => availableAt(content, state, u.side, u.hex, kind);
    if (u.log.ammo + here("ammo") < ammoFor(content, u, "assault")) out.push("ammo");
    // Not enough for even the first 5 CP.
    if (!u.garrison && fuelRate(content, u) > u.log.fuel + here("fuel")) out.push("fuel");
    if (u.log.dryStages > 0 || !vehiclesCanDrink(content, state, u)) out.push("water");
    if (u.log.hungryTurns > 0 || u.log.halfRations) out.push("stores");
    return out;
  }
  const sources = supplyInRange(content, state, u);
  if (!sources.some((s) => s.ammo > 0)) out.push("ammo");
  const block = fuelPerBlock(content, u);
  if (!u.garrison && block > 0 && u.fuelPaidTo <= u.cpSpent && sources.reduce((n, s) => n + s.fuel, 0) < block) out.push("fuel");
  return out;
}

const own = (state: GameState, side: Side) => Object.values(state.units).filter((u) => u.side === side);

/**
 * Where supply reaches. Without the Logistics Game: hexes from which a unit
 * can draw (the slowest on foot, and the slowest on wheels, so it holds for
 * every unit of that kind), or for the selected unit alone. With it: hexes a
 * truck convoy can reach from a dump in one Stage.
 */
export function supplyLayers(content: GameContent, state: GameState, side: Side, selected: Unit | null): Layer[] {
  const enemies = enemyCombatHexes(content, state, side);
  const land = (hexes: Iterable<HexId>) => new Set([...hexes].filter((h) => !enemies.has(h)));
  if (state.logistics) {
    const dumps = state.logistics.dumps.filter((x) => x.side === side && !x.dummy && x.ammo + x.fuel + x.stores + x.water > 0).map((x) => x.hex);
    const cpas = state.logistics.convoys.filter((c) => c.side === side).map((c) => convoyCpa(content, c)).filter((n) => n > 0);
    if (dumps.length === 0 || cpas.length === 0) return [];
    const friends = friendlyCombatHexes(content, state, side);
    const zoc = zocMap(content, state, otherSide(side));
    const forbidden = forbiddenFor(content, side);
    const area = search(content, dumps, {
      cls: "vehicle",
      budget: Math.min(...cpas),
      blocked: (h) => enemies.has(h) || forbidden(h) || (zoc.has(h) && !friends.has(h)),
      stopsIn: () => false,
      ground: state,
    });
    return [{ tone: "good", hexes: land(area.cost.keys()), edge: true }];
  }
  const sources = [...new Set(Object.values(state.supply).filter((s) => s.side === side && !s.dummy && s.ammo + s.fuel > 0).map((s) => s.hex))];
  if (sources.length === 0) return [];
  const area = (cls: MoveClass, cpa: number) => land(drawArea(content, state, side, cls, cpa, sources).keys());
  if (selected && selected.side === side) return [{ tone: "good", hexes: area(moveClass(content, selected), supplyCpa(content, selected)), edge: true }];
  const units = own(state, side).filter((u) => isCombatUnit(content, u) && !u.garrison && !u.raider);
  const slowest = (cls: MoveClass) => Math.min(...units.filter((u) => moveClass(content, u) === cls).map((u) => supplyCpa(content, u)));
  const foot = slowest("foot");
  const wheels = slowest("vehicle");
  const out: Layer[] = [];
  if (Number.isFinite(wheels)) out.push({ tone: "goodFar", hexes: area("vehicle", wheels), edge: !Number.isFinite(foot) });
  if (Number.isFinite(foot)) out.push({ tone: "good", hexes: area("foot", foot), edge: true });
  return out;
}

function supplyView(content: GameContent, state: GameState, side: Side, selected: Unit | null): ViewData {
  const layers = supplyLayers(content, state, side, selected);
  const dry = new Set(own(state, side).filter((u) => shortages(content, state, u).length > 0).map((u) => u.hex));
  const legend: { tone: Tone; text: string }[] = state.logistics
    ? [{ tone: "good", text: "Truck convoys can get here from a dump in one Stage" }]
    : selected && selected.side === side
      ? [{ tone: "good", text: `${selected.short} can draw supply here` }]
      : [
          { tone: "good", text: "Every unit on foot can draw supply here" },
          { tone: "goodFar", text: "Every motorized unit can draw supply here" },
        ];
  return {
    layers,
    marks: [...dry].map((hex) => ({ hex, tone: "bad", shape: "ring" })),
    legend: [...legend, { tone: "bad", text: "A unit here is short of supply" }],
    ...(layers.length === 0 ? { note: "None of your supply is in reach of anything." } : {}),
  };
}

function zocView(content: GameContent, state: GameState, side: Side): ViewData {
  return {
    layers: [
      { tone: "own", hexes: new Set(zocMap(content, state, side).keys()), edge: false },
      { tone: "enemy", hexes: new Set(zocMap(content, state, otherSide(side)).keys()), edge: true },
    ],
    marks: [],
    legend: [
      { tone: "enemy", text: "Enemy zone of control: units stop here" },
      { tone: "own", text: "Your zone of control" },
    ],
  };
}

const short = (n: number) => (n === Infinity ? "\u221e" : n >= 10000 ? `${Math.round(n / 1000)}k` : `${Math.round(n)}`);

function fuelWaterView(content: GameContent, state: GameState, side: Side): ViewData {
  const good = new Set<HexId>();
  const low = new Set<HexId>();
  const bad = new Set<HexId>();
  for (const u of own(state, side)) {
    if (!isCombatUnit(content, u) || u.garrison) continue;
    let share: number;
    if (u.log) {
      const cap = fuelCapacity(content, u);
      if (cap <= 0) continue;
      share = (u.log.fuel + availableAt(content, state, side, u.hex, "fuel")) / cap;
      if (!vehiclesCanDrink(content, state, u)) share = 0;
    } else {
      const block = fuelPerBlock(content, u);
      if (block <= 0) continue;
      share = supplyInRange(content, state, u).reduce((n, s) => n + s.fuel, 0) / (2 * block);
    }
    (share >= 1 ? good : share >= 0.5 ? low : bad).add(u.hex);
  }
  // The worst unit speaks for the hex.
  for (const h of bad) low.delete(h);
  for (const h of [...bad, ...low]) good.delete(h);
  const marks: Mark[] = [];
  if (state.logistics) {
    const closed = new Set([...state.logistics.depleted, ...(state.logistics.poisoned ?? []).map((x) => x.hex)]);
    for (const hex of new Set([...mapIndex(content).places.keys(), ...mapIndex(content).wells.keys()])) {
      const well = wellAt(content, hex);
      if (well) marks.push({ hex, tone: "water", shape: closed.has(hex) ? "dropCrossed" : "drop", ...(well === "unlimited" ? { text: "\u221e" } : {}) });
    }
    const dumps = new Map<HexId, { fuel: number; water: number }>();
    for (const x of state.logistics.dumps) {
      if (x.side !== side || x.dummy) continue;
      const d = dumps.get(x.hex) ?? { fuel: 0, water: 0 };
      dumps.set(x.hex, { fuel: d.fuel + x.fuel, water: d.water + x.water });
    }
    for (const [hex, d] of dumps) marks.push({ hex, tone: d.fuel > 0 ? "good" : "low", shape: "text", text: `F${short(d.fuel)} W${freeWater(content, side, hex, state) ? "\u221e" : short(d.water)}` });
  } else {
    const fuel = new Map<HexId, number>();
    for (const s of Object.values(state.supply)) if (s.side === side && !s.dummy) fuel.set(s.hex, (fuel.get(s.hex) ?? 0) + s.fuel);
    for (const [hex, n] of fuel) marks.push({ hex, tone: n > 0 ? "good" : "low", shape: "text", text: `F${short(n)}` });
  }
  return {
    layers: [
      { tone: "good", hexes: good, edge: false },
      { tone: "low", hexes: low, edge: false },
      { tone: "bad", hexes: bad, edge: false },
    ],
    marks,
    legend: state.logistics
      ? [
          { tone: "good", text: "Fuel for its whole CPA. On a dump: F fuel, W water" },
          { tone: "low", text: "Fuel for at least half its CPA" },
          { tone: "bad", text: "Less than half, or no water for the vehicles" },
          { tone: "water", text: "Well: \u221e never runs dry, crossed out: dry or poisoned" },
        ]
      : [
          { tone: "good", text: "Fuel in reach for two moves or more. F: fuel in supply units" },
          { tone: "low", text: "Fuel in reach for one move" },
          { tone: "bad", text: "No fuel in reach" },
        ],
    ...(state.logistics ? {} : { note: "Water is only counted in the Logistics Game." }),
  };
}

function airView(content: GameContent, state: GameState, side: Side): ViewData {
  if (!state.air) return { layers: [], marks: [], legend: [], note: "This game is played without the Air Game." };
  const stormy = (h: HexId) => ["sandstorm", "rainstorm"].includes(weatherAt(content, state.weather, h));
  const reach = { fighter: new Map<HexId, number>(), bomber: new Map<HexId, number>() };
  const marks = new Map<HexId, Mark>();
  for (const sq of state.air.squadrons) {
    if (isMapHex(sq.hex)) marks.set(sq.hex, { hex: sq.hex, tone: sq.side === side ? "own" : "enemy", shape: "base" });
    if (sq.side !== side || !operating(content, state, sq) || stormy(sq.hex)) continue;
    for (const p of sq.planes) {
      if (p.ready <= 0) continue;
      const t = aircraft(content, p.type);
      const map = t.fighter ? reach.fighter : t.bomb > 0 && (t.bombing || t.dual) ? reach.bomber : null;
      if (map) map.set(sq.hex, Math.max(map.get(sq.hex) ?? 0, t.range));
    }
  }
  const within = (bases: ReadonlyMap<HexId, number>) => {
    const out = new Set<HexId>();
    for (const h of mapIndex(content).hexes.keys()) {
      if (stormy(h)) continue;
      for (const [base, range] of bases) {
        const d = airDistance(content, base, h);
        if (d !== null && d <= range) {
          out.add(h);
          break;
        }
      }
    }
    return out;
  };
  return {
    layers: [
      { tone: "bomber", hexes: within(reach.bomber), edge: true },
      { tone: "own", hexes: within(reach.fighter), edge: true },
    ],
    marks: [...marks.values()],
    legend: [
      { tone: "own", text: "Your ready fighters reach this far" },
      { tone: "bomber", text: "Your ready bombers reach this far" },
      { tone: "enemy", text: "Enemy air base (its planes and their range are not known)" },
    ],
  };
}

function strengthView(content: GameContent, state: GameState, side: Side): ViewData {
  const hexes = new Map<HexId, Unit[]>();
  for (const u of Object.values(state.units)) if (isCombatUnit(content, u)) hexes.set(u.hex, [...(hexes.get(u.hex) ?? []), u]);
  const marks: Mark[] = [];
  for (const [hex, units] of hexes) {
    const mine = units[0]!.side === side;
    // The enemy's strength is only as good as the reports: one unit nobody has scouted and the sum is unknown.
    const known = mine || units.every((u) => { const r = reportOf(state, side, u); return !!r && !r.partial; });
    const sum = (k: "assaultOffense" | "assaultDefense") => units.reduce((n, u) => n + unitStrength(content, u, bracketUse(content, units))[k], 0);
    marks.push({ hex, tone: mine ? "own" : "enemy", shape: "text", text: known ? `${mine ? "" : "~"}${sum("assaultOffense")}/${sum("assaultDefense")}` : "?" });
  }
  return {
    layers: [],
    marks,
    legend: [
      { tone: "own", text: "Your close assault points in the hex: attack/defence" },
      { tone: "enemy", text: "Enemy, from your patrol reports; ? where not every unit has been scouted" },
    ],
  };
}

/** `state` must be the player's own view (viewFor). */
export function mapView(content: GameContent, state: GameState, side: Side, id: MapViewId, selected: Unit | null): ViewData | null {
  switch (id) {
    case "none":
      return null;
    case "supply":
      return supplyView(content, state, side, selected);
    case "zoc":
      return zocView(content, state, side);
    case "fuelWater":
      return fuelWaterView(content, state, side);
    case "air":
      return airView(content, state, side);
    case "strength":
      return strengthView(content, state, side);
  }
}
