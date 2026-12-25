/** The player's order of battle: every unit with its state, grouped by formation. Own units only, so nothing hidden can slip in. */
import type { GameContent, GameState, HexId, Side, Unit, UnitSize } from "@desert/engine";
import { bareHeadquarters, combatToe, isCombatUnit, isMapHex, mainKind, unitCpa, unitCpRemaining } from "@desert/engine";
import { hexName } from "./describe";
import type { Shortage } from "./map/views";
import { shortages } from "./map/views";

export interface ForceRow {
  readonly id: string;
  readonly name: string;
  readonly size: UnitSize;
  readonly hex: HexId;
  readonly where: string;
  readonly onMap: boolean;
  /** Fighting strength now and at full strength. */
  readonly toe: number;
  readonly full: number;
  readonly cohesion: number;
  readonly cpLeft: number;
  readonly cpa: number;
  readonly short: readonly Shortage[];
  /** Reserve, held, pinned and the like. */
  readonly status: readonly string[];
  readonly canMove: boolean;
  /** Battalions and companies carried in the counter. */
  readonly members: readonly string[];
  /** How far below the head of its group it stands: 0 for the formation itself. */
  readonly depth: number;
  /** All it can be found by, in lower case. */
  readonly text: string;
}

export interface ForceGroup {
  readonly id: string;
  readonly name: string;
  readonly rows: readonly ForceRow[];
}

export const FORCE_FILTERS = [
  { id: "all", label: "All" },
  { id: "move", label: "Can still move" },
  { id: "short", label: "Short of supplies" },
  { id: "worn", label: "Worn out" },
  { id: "weak", label: "Below strength" },
  { id: "waiting", label: "Reserve or held" },
] as const;
export type ForceFilter = (typeof FORCE_FILTERS)[number]["id"];

/** Cohesion from which a unit counts as worn out, as on the counters and in "What needs me". */
export const WORN_OUT = -10;

export function statusOf(content: GameContent, u: Unit): string[] {
  return [
    bareHeadquarters(content, u) && u.cadre && "headquarters only",
    u.held && "held",
    u.reserve === 1 && "Reserve I",
    u.reserve === 2 && "Reserve II",
    u.pinned && "pinned",
    u.engaged && "engaged",
    u.frozen && "frozen",
    u.dismounted && "on foot",
    u.outOfAmmo && "out of ammo",
    u.garrison && "garrison",
  ].filter((s): s is string => !!s);
}

function fullToe(content: GameContent, u: Unit): number {
  return u.elements.reduce((n, e) => n + (content.elementTypes[e.type]?.kind === "hq" ? 0 : e.max), 0);
}

function rowOf(content: GameContent, state: GameState, u: Unit, depth: number, movable: ReadonlySet<string>): ForceRow {
  const onMap = isMapHex(u.hex);
  const where = hexName(content, u.hex);
  const status = statusOf(content, u);
  const members = u.members.map((m) => m.name);
  return {
    id: u.id,
    name: u.name,
    size: u.size,
    hex: u.hex,
    where,
    onMap,
    toe: combatToe(content, u),
    full: fullToe(content, u),
    cohesion: u.cohesion,
    cpLeft: onMap ? unitCpRemaining(content, state, u.id) : 0,
    cpa: unitCpa(content, u),
    short: onMap && isCombatUnit(content, u) ? shortages(content, state, u) : [],
    status,
    canMove: movable.has(u.id),
    members,
    depth,
    text: [u.name, u.short, u.size, mainKind(content, u), where, ...status, ...members].join(" ").toLowerCase(),
  };
}

const LOOSE = [
  { id: "divisions", name: "Divisions", has: (u: Unit) => u.size === "division" },
  { id: "brigades", name: "Brigades, groups and headquarters", has: (u: Unit) => u.size === "brigade" || u.size === "superBrigade" || u.size === "hq" },
  { id: "battalions", name: "Independent battalions and companies", has: () => true },
];

/** `state` must be the player's own view. */
export function forcesOf(content: GameContent, state: GameState, human: Side): ForceGroup[] {
  const mine = Object.values(state.units).filter((u) => u.side === human);
  const movable = new Set(state.pending.kind === "movement" && state.pending.side === human ? state.pending.movableUnits : []);
  const counterOf = new Map<string, string>();
  for (const u of mine) {
    counterOf.set(u.id, u.id);
    for (const m of u.members) counterOf.set(m.id, u.id);
  }
  // A formation carried inside another counter is found where that counter is.
  const parentOf = (u: Unit) => {
    const p = u.assignedTo ? counterOf.get(u.assignedTo) : undefined;
    return p === u.id ? undefined : p;
  };
  const below = new Map<string, Unit[]>();
  for (const u of mine) {
    const p = parentOf(u);
    if (p) below.set(p, [...(below.get(p) ?? []), u]);
  }
  const byName = (a: Unit, b: Unit) => a.name.localeCompare(b.name, undefined, { numeric: true });
  const placed = new Set<string>();
  const tree = (u: Unit, depth: number): ForceRow[] => {
    if (placed.has(u.id)) return [];
    placed.add(u.id);
    return [rowOf(content, state, u, depth, movable), ...(below.get(u.id) ?? []).sort(byName).flatMap((x) => tree(x, depth + 1))];
  };
  const groups: ForceGroup[] = [];
  const heads = mine.filter((u) => !parentOf(u)).sort(byName);
  for (const u of heads) if (below.has(u.id)) groups.push({ id: u.id, name: u.name, rows: tree(u, 0) });
  const loose = heads.filter((u) => !below.has(u.id));
  const take = (id: string, name: string, has: (u: Unit) => boolean) => {
    const rows = loose.filter((u) => !placed.has(u.id) && has(u)).flatMap((u) => tree(u, 0));
    if (rows.length > 0) groups.push({ id, name, rows });
  };
  const garrisons: ForceGroup[] = [];
  take("raiders", "Desert raiders", (u) => u.raider);
  for (const u of loose) if (u.garrison && !placed.has(u.id)) garrisons.push({ id: u.id, name: "", rows: tree(u, 0) });
  for (const g of LOOSE) take(g.id, g.name, g.has);
  if (garrisons.length > 0) groups.push({ id: "garrisons", name: "Garrisons", rows: garrisons.flatMap((g) => g.rows) });
  // Whatever a loop of assignments might have left out.
  const rest = mine.filter((u) => !placed.has(u.id)).flatMap((u) => tree(u, 0));
  if (rest.length > 0) groups.push({ id: "rest", name: "Others", rows: rest });
  return groups;
}

const PASSES: Record<ForceFilter, (r: ForceRow) => boolean> = {
  all: () => true,
  move: (r) => r.canMove,
  short: (r) => r.short.length > 0,
  worn: (r) => r.cohesion <= WORN_OUT,
  weak: (r) => r.toe < r.full,
  waiting: (r) => r.status.some((s) => s.startsWith("Reserve") || s === "held"),
};

/** The rows that pass the filter and hold every word of the search; a formation whose name matches keeps all its units. */
export function filterForces(groups: readonly ForceGroup[], filter: ForceFilter, search: string): ForceGroup[] {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  return groups
    .map((g) => {
      const whole = words.length > 0 && g.rows.length > 1 && words.every((w) => g.name.toLowerCase().includes(w));
      return { ...g, rows: g.rows.filter((r) => PASSES[filter](r) && (whole || words.every((w) => r.text.includes(w)))) };
    })
    .filter((g) => g.rows.length > 0);
}
