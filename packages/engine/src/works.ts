/**
 * Roads and railroad as they are now: what the map shows, the unfinished
 * stretches that have been built since (24.5, 24.6), and railroad hexes that
 * were destroyed (24.66).
 *
 * Players build hexes. A stretch between two hexes is there once both of its
 * ends are, either from the start or by construction. An unfinished road
 * counts as a track until then (24.52); an unbuilt railroad does not exist
 * (24.67).
 */
import type { GameContent, Side } from "./content.js";
import type { HexId } from "./hex.js";
import { edgeKey, hexDistance } from "./hex.js";
import type { EdgeLinks } from "./map-index.js";
import { mapIndex } from "./map-index.js";
import type { GameState, Works } from "./state.js";
import { isCombatUnit } from "./units.js";

const NOTHING: EdgeLinks = { road: false, track: false, rail: false };

const sets = new WeakMap<readonly HexId[], ReadonlySet<HexId>>();
/** The hexes as a set; every change makes a new list, so a list is only ever read once. */
function setOf(list: readonly HexId[] | undefined): ReadonlySet<HexId> | undefined {
  if (!list || list.length === 0) return undefined;
  let s = sets.get(list);
  if (!s) sets.set(list, (s = new Set(list)));
  return s;
}

/** The links between two neighbouring hexes now, or undefined if there are none. */
export function linkAt(content: GameContent, works: Works | undefined, a: HexId, b: HexId): EdgeLinks | undefined {
  const idx = mapIndex(content);
  const key = edgeKey(a, b);
  const link = idx.links.get(key);
  if (!works) return link;
  let out = link;
  const roads = setOf(works.roads);
  if (roads && !link?.road && idx.unfinished.roads.has(key) && [a, b].every((h) => roads.has(h) || idx.roadHexes.has(h))) out = { ...(out ?? NOTHING), road: true };
  const rails = setOf(works.rails);
  if (rails && !link?.rail && idx.unfinished.rails.has(key) && [a, b].every((h) => rails.has(h) || idx.railHexes.has(h))) out = { ...(out ?? NOTHING), rail: true };
  const cut = setOf(works.railsCut);
  if (cut && out?.rail && (cut.has(a) || cut.has(b))) out = { ...out, rail: false };
  const broken = setOf(works.roadsCut);
  // A destroyed road is a track (24.52).
  if (broken && out?.road && (broken.has(a) || broken.has(b))) out = { ...out, road: false, track: true };
  return out;
}

/** Road in the hex, whole or destroyed. */
export function roadLaid(content: GameContent, works: Works | undefined, hex: HexId): boolean {
  return mapIndex(content).roadHexes.has(hex) || setOf(works?.roads)?.has(hex) === true;
}

/** Road in the hex that can still be destroyed. */
export function roadWhole(content: GameContent, works: Works | undefined, hex: HexId): boolean {
  return !setOf(works?.roadsCut)?.has(hex) && roadLaid(content, works, hex);
}

/** Hexes of road still to be built, or to be rebuilt after bombs or shells (24.51). */
export function roadToBuild(content: GameContent, works: Works | undefined, hex: HexId): boolean {
  const idx = mapIndex(content);
  if (setOf(works?.roadsCut)?.has(hex)) return true;
  return idx.unfinished.roadHexes.has(hex) && !idx.roadHexes.has(hex) && !setOf(works?.roads)?.has(hex);
}

/** The one railroad hex that can be built next: the first unbuilt one after the last completed (24.67). */
export function nextRailHex(content: GameContent, works: Works | undefined): HexId | null {
  const idx = mapIndex(content);
  const built = setOf(works?.rails);
  const done = (h: HexId) => idx.railHexes.has(h) || built?.has(h) === true;
  for (const [a, b] of content.map.unfinishedRailroads ?? []) {
    if (done(a) && !done(b)) return b;
    if (done(b) && !done(a)) return a;
  }
  return null;
}

/** Is there working railroad in the hex: built and not destroyed? The old line at Benghazi never runs (24.6). */
export function railAt(content: GameContent, works: Works | undefined, hex: HexId): boolean {
  if (setOf(works?.railsCut)?.has(hex)) return false;
  return railLaid(content, works, hex);
}

/** Railroad in the hex, whole or destroyed. */
export function railLaid(content: GameContent, works: Works | undefined, hex: HexId): boolean {
  return operating(content).has(hex) || setOf(works?.rails)?.has(hex) === true;
}

const lines = new WeakMap<GameContent, ReadonlySet<HexId>>();
/** Hexes of the railroads in use: those joined to a side's railhead, or all of them when the scenario names none. */
function operating(content: GameContent): ReadonlySet<HexId> {
  let out = lines.get(content);
  if (out) return out;
  const heads = Object.values(content.scenario.railhead ?? {}) as HexId[];
  const idx = mapIndex(content);
  if (heads.length === 0) out = idx.railHexes;
  else {
    const next = new Map<HexId, HexId[]>();
    for (const [a, b] of content.map.railroads) {
      next.set(a, [...(next.get(a) ?? []), b]);
      next.set(b, [...(next.get(b) ?? []), a]);
    }
    const seen = new Set<HexId>(heads);
    const queue = [...heads];
    while (queue.length > 0) for (const n of next.get(queue.pop()!) ?? []) if (!seen.has(n)) (seen.add(n), queue.push(n));
    out = seen;
  }
  lines.set(content, out);
  return out;
}

/** Hexes joined to `from` by working railroad whose every hex is `open`. */
export function railNetwork(content: GameContent, works: Works | undefined, from: HexId, open: (h: HexId) => boolean): Set<HexId> {
  const idx = mapIndex(content);
  const out = new Set<HexId>();
  if (!open(from)) return out;
  out.add(from);
  const edges = [...content.map.railroads, ...(works?.rails?.length ? (content.map.unfinishedRailroads ?? []) : [])];
  const next = new Map<HexId, HexId[]>();
  for (const [a, b] of edges) {
    if (!linkAt(content, works, a, b)?.rail) continue;
    next.set(a, [...(next.get(a) ?? []), b]);
    next.set(b, [...(next.get(b) ?? []), a]);
  }
  const queue = [from];
  while (queue.length > 0) {
    for (const n of next.get(queue.pop()!) ?? []) {
      if (out.has(n) || !idx.hexes.has(n) || !open(n)) continue;
      out.add(n);
      queue.push(n);
    }
  }
  return out;
}

const piped = new WeakMap<GameContent, { works: Works | undefined; hexes: ReadonlySet<HexId> }>();
/** Railroad hexes that water comes to: joined to a major city by whole railroad, whoever stands on it (52.22, 52.25). A city off the map's lines leaves all of them wet. */
export function railWater(content: GameContent, works: Works | undefined): ReadonlySet<HexId> {
  const known = piped.get(content);
  if (known && known.works === works) return known.hexes;
  const hexes = new Set<HexId>();
  const rails = new Set([...content.map.railroads.flat(), ...(works?.rails ?? [])]);
  const cities = [...rails].filter((h) => mapIndex(content).places.get(h)?.majorCity && railLaid(content, works, h));
  for (const city of cities) if (!hexes.has(city)) for (const h of railNetwork(content, works, city, () => true)) if (railAt(content, works, h)) hexes.add(h);
  if (cities.length === 0) for (const h of rails) if (railAt(content, works, h)) hexes.add(h);
  piped.set(content, { works, hexes });
  return hexes;
}

/** No train unloads this close to enemy troops, unless there are some of its own. */
const TRAIN_KEEPS_OFF = 2;

/**
 * Where the side's trains go: the scenario's railhead, or the farthest hex built beyond it that they can reach and
 * where the load would not lie unguarded in front of the enemy.
 */
export function railheadOf(content: GameContent, state: Pick<GameState, "works" | "units">, side: Side, open: (h: HexId) => boolean): HexId | undefined {
  const start = content.scenario.railhead?.[side];
  const built = state.works?.rails ?? [];
  if (!start || built.length === 0) return start;
  const line = railNetwork(content, state.works, start, open);
  // They were built in order, so the last one the line reaches is the farthest.
  const troops = Object.values(state.units).filter((u) => !u.raider && isCombatUnit(content, u));
  const guarded = new Set(troops.filter((u) => u.side === side).map((u) => u.hex));
  const enemies = [...new Set(troops.filter((u) => u.side !== side).map((u) => u.hex))];
  return [...built].reverse().find((h) => line.has(h) && (guarded.has(h) || enemies.every((e) => hexDistance(e, h) > TRAIN_KEEPS_OFF))) ?? start;
}
