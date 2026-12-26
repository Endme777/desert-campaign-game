/**
 * Movement: CP cost is a query, not a table. stepCost() combines terrain,
 * major cities, roads and tracks and hexside features; reach() runs
 * pathfinding over it with zones of control and the unit's budget. The same
 * queries answer supply range, which is also measured in CP.
 */
import { waitingShip } from "./commandos.js";
import type { HexId } from "./hex.js";
import { edgeKey, hexDistance, neighbourIds, parseHexId } from "./hex.js";
import type { GameContent, Mover, Side } from "./content.js";
import { otherSide } from "./content.js";
import { mapIndex } from "./map-index.js";
import { linkAt } from "./works.js";
import type { GameState, Ground, Unit } from "./state.js";
import { bombed, bracketUse, combatToe, defendsItself, fuelPerBlock, isCombatUnit, moveClass, moverOf, noTroops, sizeOf, stackedPoints, stackPoints, tankSquad, unitCpa, unitStrength, unitsAt, unitsByHex } from "./units.js";
import { fuelAvailable } from "./supply.js";
import { availableAt, fuelLimitedBudget, heldToCpa, keepsOutOfZoc, outOfAmmo, vehiclesCanDrink, wellCp } from "./logistics.js";
import { weatherAt } from "./weather.js";
import { minefieldCost } from "./construction.js";
import { raiderReach } from "./raiders.js";
import { asUnit, pointHexes } from "./recruits.js";
import { isRommel } from "./rommel.js";

/** CP to step from `from` into the adjacent `to`, or null if not allowed; `offRoad`: without the use of a road or track. */
export function stepCost(content: GameContent, cls: Mover, from: HexId, to: HexId, ground?: Ground, offRoad = false): number | null {
  const weather = ground?.weather;
  const cost = fairWeatherCost(content, cls, from, to, ground, offRoad);
  if (cost === null) return null;
  // Sandstorms double every movement cost in the hexes they cover (29.44).
  if (weatherAt(content, weather, to) === "sandstorm") return cost * (content.rules.weather?.sandstormCostFactor ?? 1);
  return cost;
}

function fairWeatherCost(content: GameContent, mover: Mover, from: HexId, to: HexId, ground: Ground | undefined, offRoad: boolean): number | null {
  const cls = typeof mover === "string" ? mover : mover.cls;
  const special = typeof mover === "string" ? undefined : mover;
  const weather = ground?.weather;
  const idx = mapIndex(content);
  const dest = idx.hexes.get(to);
  const src = idx.hexes.get(from);
  if (!dest || !src) return null;
  const key = edgeKey(from, to);
  const link = offRoad ? undefined : linkAt(content, ground?.works, from, to);
  const { rules } = content;
  const rain = weatherAt(content, weather, to) === "rainstorm" || weatherAt(content, weather, from) === "rainstorm";
  // In a rainstorm the delta is closed to vehicles except along a road or railroad (29.58).
  if (rain && cls === "vehicle" && (dest.terrain.delta || src.terrain.delta) && !link?.road && !link?.rail) return null;
  const side = idx.sides.get(key);
  const sideType = side ? content.hexsideTypes[side.type]! : undefined;
  if (rain && sideType?.wadi && !link?.road) return null; // 29.55
  if (rain && sideType?.river && !link?.road && !link?.rail) return null; // 29.57
  // Roads in a rainstorm move like tracks (29.56).
  const road = link?.road === true && !rain;
  if (special?.light && dest.terrain.noLightVehicles) return null;
  if (road) return rules.roadCost[cls];
  if (dest.terrain.water) return null;
  const onTrack = link?.track === true || link?.road === true;
  if (cls === "vehicle" && !special?.marsh && !onTrack && (dest.terrain.vehiclesOnlyOnTrack || src.terrain.vehiclesOnlyOnTrack)) return null;
  let base: number | null;
  if (onTrack) base = rules.trackCost[cls];
  else if (dest.place?.majorCity) base = rules.cityCost[cls];
  else base = dest.terrain.cost[cls];
  if (base === null) return null;
  if (!side || !sideType) return base;
  // A flooded wadi crossed by road costs a fixed extra.
  if (rain && sideType.wadi) return base + (rules.weather?.floodedWadiRoadCost ?? 0);
  const crossing = side.low === undefined || side.low === from ? sideType.up : sideType.down;
  let extra = crossing.cost[cls];
  if (extra === null) return null;
  if (crossing.vehiclesOnlyOnTrack && cls === "vehicle") {
    if (!onTrack) return null;
    return base + extra;
  }
  if (onTrack) extra = extra / 2;
  return base + extra;
}

/** Can enemy zones of control reach across this hexside? */
function zocCrosses(content: GameContent, from: HexId, to: HexId): boolean {
  const idx = mapIndex(content);
  const dest = idx.hexes.get(to);
  if (!dest || dest.terrain.water) return false;
  const side = idx.sides.get(edgeKey(from, to));
  return !(side && content.hexsideTypes[side.type]!.blocksZoc);
}

/**
 * Hexes whose occupants project a zone of control, for one side, each with the hexes it reaches: only those its
 * units could enter from where they stand (10.21), if the ones that could are strong enough for it.
 */
export function zocReach(content: GameContent, state: GameState, side: Side): Map<HexId, readonly HexId[]> {
  // In a side's view the enemy's zones of control are given as seen on the map, not worked out from estimated strengths.
  const seen = state.zocSeen?.[side];
  if (seen) return new Map(Object.entries(seen));
  const out = new Map<HexId, readonly HexId[]>();
  const { minStackPoints, minDefenseRaw } = content.rules.zoc;
  const held = new Map<HexId, readonly Unit[]>(unitsByHex(state, side));
  // Replacement points count like any other troops (20.42).
  for (const r of state.replacements) if (r.side === side && r.toe > 0) held.set(r.hex, [...(held.get(r.hex) ?? []), asUnit(content, state, r)]);
  for (const [hex, units] of held) {
    const sums = new Map<string, { mover: Mover; stack: number; def: number }>();
    const use = bracketUse(content, units);
    for (const u of units) {
      // Neither do units without ammunition or beyond disorganized (10.14, 16.14).
      if (!isCombatUnit(content, u) || u.cohesion <= content.rules.cohesion.cannotAct || outOfAmmo(content, state, u)) continue;
      if (noTroops(content, u)) continue;
      const mover = moverOf(content, u);
      const key = typeof mover === "string" ? mover : `${mover.light} ${mover.marsh}`;
      const s = sums.get(key) ?? { mover, stack: 0, def: 0 };
      sums.set(key, s);
      s.stack += content.rules.stackPoints[sizeOf(u)];
      s.def += unitStrength(content, u, use).assaultDefense;
    }
    const enough = (...of: { stack: number; def: number }[]) => of.reduce((n, s) => n + s.stack, 0) > minStackPoints && of.reduce((n, s) => n + s.def, 0) >= minDefenseRaw;
    if (!enough(...sums.values())) continue;
    const into = neighbourIds(hex).filter((n) => {
      if (!zocCrosses(content, hex, n)) return false;
      return enough(...[...sums.values()].filter((s) => stepCost(content, s.mover, hex, n, state) !== null));
    });
    out.set(hex, into);
  }
  return out;
}

/** Hexes whose occupants project a zone of control, for one side. */
export function zocSources(content: GameContent, state: GameState, side: Side): Set<HexId> {
  return new Set(zocReach(content, state, side).keys());
}

/** Hexes in the zone of control of `side`'s units, with the hexes exerting it. */
export function zocMap(content: GameContent, state: GameState, side: Side): Map<HexId, HexId[]> {
  const out = new Map<HexId, HexId[]>();
  for (const [src, into] of zocReach(content, state, side)) {
    for (const n of into) {
      const list = out.get(n);
      if (list) list.push(src);
      else out.set(n, [src]);
    }
  }
  return out;
}

export interface Reach {
  /** Cheapest CP cost to each reachable hex (the start hex costs 0). */
  readonly cost: ReadonlyMap<HexId, number>;
  readonly prev: ReadonlyMap<HexId, HexId>;
}

/** Operations Stages counted through the whole game. */
export function stageIndex(state: Pick<GameState, "clock">): number {
  return state.clock.turn * 3 + state.clock.stage;
}

/** CP the unit may still spend in its own phase, with the cohesion it would cost. */
export function cpBudget(content: GameContent, state: GameState, unit: Unit): number {
  const cpa = unitCpa(content, unit);
  if (cpa <= 0) return 0;
  const { rules } = content;
  const overspend = Math.max(0, unit.cohesion - rules.cohesion.limitForOverspend);
  let budget = Math.max(0, cpa - unit.cpSpent) + overspend;
  if (moveClass(content, unit) === "foot") budget = Math.min(budget, cpa * rules.footOverspend - unit.cpSpent);
  // Out of Reserve I a unit may not exceed its CPA this Stage; out of Reserve II, half of it (18.23, 18.24).
  if (unit.releasedFrom === 1) budget = Math.min(budget, cpa - unit.cpSpent);
  if (unit.releasedFrom === 2) budget = Math.min(budget, Math.floor(cpa / 2) - unit.cpSpent);
  // Pinned by bombing: half the CPA (41.91).
  if (bombed(unit)) budget = Math.min(budget, Math.floor(cpa / 2) - unit.cpSpent);
  // Troops that jumped this Stage do not go past their CPA of their own accord (42.47).
  if (unit.jumped === stageIndex(state)) budget = Math.min(budget, Math.max(0, cpa - unit.cpSpent));
  // Tank delivery and repair squadrons never go past their CPA of their own accord (22.63).
  if (tankSquad(content, unit)) budget = Math.min(budget, Math.max(0, cpa - unit.cpSpent));
  if (state.logistics) {
    // Vehicles without water may not move (52.51).
    if (!vehiclesCanDrink(content, state, unit)) return 0;
    // A draw on the well comes first (52.13).
    budget -= wellCp(content, state, unit);
    // Without water, food or pasta a unit may not exceed its CPA (51.23, 52.52, 52.6); fuel comes from its hex and its tanks (49.16).
    if (heldToCpa(unit)) budget = Math.min(budget, cpa - unit.cpSpent);
    return Math.max(0, fuelLimitedBudget(content, state, unit, Math.max(0, budget)));
  }
  // Fuel is paid per CPA's worth of movement; without more fuel the unit stops at the paid limit.
  const perBlock = fuelPerBlock(content, unit);
  if (perBlock > 0) {
    let paidTo = unit.fuelPaidTo;
    let available = fuelAvailable(content, state, unit);
    while (paidTo < unit.cpSpent + budget && available >= perBlock) {
      paidTo += cpa;
      available -= perBlock;
    }
    budget = Math.min(budget, paidTo - unit.cpSpent);
  }
  return Math.max(0, budget);
}

interface HeapItem {
  readonly hex: HexId;
  readonly cost: number;
}

/** A small binary heap: maps hold a few thousand hexes. */
class Heap {
  private items: HeapItem[] = [];
  get size(): number {
    return this.items.length;
  }
  push(item: HeapItem) {
    const a = this.items;
    a.push(item);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p]!.cost <= a[i]!.cost) break;
      [a[p], a[i]] = [a[i]!, a[p]!];
      i = p;
    }
  }
  pop(): HeapItem {
    const a = this.items;
    const top = a[0]!;
    const last = a.pop()!;
    if (a.length > 0) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && a[l]!.cost < a[m]!.cost) m = l;
        if (r < a.length && a[r]!.cost < a[m]!.cost) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i]!, a[m]!];
        i = m;
      }
    }
    return top;
  }
}

export interface ReachOptions {
  readonly cls: Mover;
  readonly budget: number;
  /** Hexes that may not be entered at all. */
  readonly blocked: (hex: HexId) => boolean;
  /** Entering this hex ends the move. */
  readonly stopsIn: (hex: HexId) => boolean;
  /** Extra cost for the first step out of the start hex. */
  readonly leaveCost?: number;
  /** A step from one of these hexes straight into another is not allowed. */
  readonly noZocToZoc?: (hex: HexId) => boolean;
  /** Except from the start hex into one the enemy has just left (10.24). */
  readonly advance?: ReadonlySet<HexId>;
  /** Hexes so full of friends that the roads and tracks into them cannot be used (9.33). */
  readonly crowded?: (hex: HexId) => boolean;
  /** Storms and built roads: the game's state. */
  readonly ground?: Ground;
  /** Extra CP to enter a hex, such as a minefield. */
  readonly extraCost?: (hex: HexId) => number;
  /** Stop as soon as a hex other than the start that passes this test is reached: for "can it go anywhere?". */
  readonly enough?: (hex: HexId) => boolean;
}

/** Dijkstra over stepCost with the given limits. */
export function search(content: GameContent, start: HexId | readonly HexId[], opt: ReachOptions): Reach {
  const starts = new Set<HexId>(typeof start === "string" ? [start] : start);
  const cost = new Map<HexId, number>();
  const prev = new Map<HexId, HexId>();
  const heap = new Heap();
  for (const s of starts) {
    cost.set(s, 0);
    heap.push({ hex: s, cost: 0 });
  }
  const done = new Set<HexId>();
  while (heap.size > 0) {
    const { hex: cur, cost: base } = heap.pop();
    if (done.has(cur)) continue;
    done.add(cur);
    if (!starts.has(cur) && opt.enough?.(cur)) break;
    if (!starts.has(cur) && opt.stopsIn(cur)) continue;
    const startStep = starts.has(cur) ? (opt.leaveCost ?? 0) : 0;
    const fromZoc = opt.noZocToZoc?.(cur) ?? false;
    for (const next of neighbourIds(cur)) {
      if (done.has(next) || opt.blocked(next)) continue;
      if (fromZoc && opt.noZocToZoc!(next) && !(starts.has(cur) && opt.advance?.has(next))) continue;
      const step = stepCost(content, opt.cls, cur, next, opt.ground, opt.crowded?.(next));
      if (step === null) continue;
      const total = base + step + startStep + (opt.extraCost?.(next) ?? 0);
      if (total > opt.budget + 1e-9) continue;
      const known = cost.get(next);
      if (known === undefined || total < known) {
        cost.set(next, total);
        prev.set(next, cur);
        heap.push({ hex: next, cost: total });
      }
    }
  }
  return { cost, prev };
}

/**
 * Every hex from which one of `goals` can be reached within `budget`, with
 * the cheapest cost: search() run backwards, so uphill and downhill keep
 * their own costs. A blocked hex can be a start, but not lie on the way.
 */
export function searchBack(content: GameContent, goals: readonly HexId[], opt: Pick<ReachOptions, "cls" | "budget" | "blocked" | "ground">): Map<HexId, number> {
  const cost = new Map<HexId, number>();
  const heap = new Heap();
  for (const g of goals) {
    cost.set(g, 0);
    heap.push({ hex: g, cost: 0 });
  }
  const done = new Set<HexId>();
  while (heap.size > 0) {
    const { hex: cur, cost: base } = heap.pop();
    if (done.has(cur)) continue;
    done.add(cur);
    if (opt.blocked(cur)) continue;
    for (const from of neighbourIds(cur)) {
      if (done.has(from)) continue;
      const step = stepCost(content, opt.cls, from, cur, opt.ground);
      if (step === null) continue;
      const total = base + step;
      if (total > opt.budget + 1e-9) continue;
      const known = cost.get(from);
      if (known === undefined || total < known) {
        cost.set(from, total);
        heap.push({ hex: from, cost: total });
      }
    }
  }
  return cost;
}

/** Stacking Points on a road or track in a hex, beyond which no motorized unit can use it to pass (9.33). */
const ROAD_LIMIT = 5;

/** Hexes where the friends standing on the road keep this unit off it (9.33). Units on foot march around them. */
export function crowdedRoads(content: GameContent, state: GameState, unit: Unit): (hex: HexId) => boolean {
  // With the simple supply rules the roads have no limit, with or without the Air Game (32.9, 47.81).
  if (!state.logistics || moveClass(content, unit) !== "vehicle") return () => false;
  const own = stackPoints(content, unit, null);
  if (own <= 0) return () => false;
  const on = new Map<HexId, number>();
  for (const u of Object.values(state.units)) if (u.side === unit.side && u.id !== unit.id && u.onRoad) on.set(u.hex, (on.get(u.hex) ?? 0) + stackPoints(content, u, u.hex));
  return (h) => (on.get(h) ?? 0) > 0 && on.get(h)! + own > ROAD_LIMIT;
}

/** Whether the unit, coming from `from`, would stand on the road or track in `to` (9.33). */
export function endsOnRoad(content: GameContent, state: GameState, unit: Unit, from: HexId, to: HexId): boolean {
  const link = linkAt(content, state.works, from, to);
  return !!link && (link.road || link.track) && !crowdedRoads(content, state, unit)(to);
}

/** Notes whether a unit that has gone from `from` to `to` stands on the road or track there now (9.33). */
export function noteRoad(content: GameContent, state: GameState, u: { onRoad?: boolean }, unit: Unit, from: HexId, to: HexId) {
  if (endsOnRoad(content, state, unit, from, to)) u.onRoad = true;
  else delete u.onRoad;
}

/** Hexes the enemy left through combat, reaction or falling back before an assault in the last round, which `side` may step into from one zone of control to the next (10.24). */
function vacatedHexes(state: GameState): ReadonlySet<HexId> {
  return new Set((state.vacated ?? []).filter((v) => v.segment === state.clock.segment - 1).map((v) => v.hex));
}

/** Hexes holding enemy combat units (supply units do not block). */
export function enemyCombatHexes(content: GameContent, state: GameState, side: Side): Set<HexId> {
  const out = new Set<HexId>();
  for (const u of Object.values(state.units)) if (u.side !== side && isCombatUnit(content, u)) out.add(u.hex);
  return out;
}

/** Hexes a unit may not enter without an assault: those of enemy troops, and of headquarters that defend themselves (3.33). */
export function heldHexes(content: GameContent, state: GameState, side: Side): Set<HexId> {
  const out = enemyCombatHexes(content, state, side);
  for (const u of Object.values(state.units)) if (u.side !== side && defendsItself(content, u)) out.add(u.hex);
  // Replacement points hold their hex as well (20.42).
  for (const h of pointHexes(content, state, otherSide(side))) out.add(h);
  return out;
}

/** Hexes with any enemy unit: one with no fighting strength of its own cannot overrun even a headquarters there. */
function metHexes(state: GameState, side: Side): Set<HexId> {
  return new Set(Object.values(state.units).filter((u) => u.side !== side && !u.raider).map((u) => u.hex));
}

export function friendlyCombatHexes(content: GameContent, state: GameState, side: Side): Set<HexId> {
  const out = new Set<HexId>();
  for (const u of Object.values(state.units)) if (u.side === side && isCombatUnit(content, u)) out.add(u.hex);
  return out;
}

export function forbiddenFor(content: GameContent, side: Side): (hex: HexId) => boolean {
  const list = new Set(content.scenario.forbidden?.[side] ?? []);
  const west = content.scenario.westLimit?.[side];
  return (hex) => list.has(hex) || (west !== undefined && parseHexId(hex).col < west);
}

let sharedMaps: Map<string, unknown> | null = null;
function shared<T>(key: string, make: () => T): T {
  if (!sharedMaps) return make();
  if (!sharedMaps.has(key)) sharedMaps.set(key, make());
  return sharedMaps.get(key) as T;
}
/** What keeps trucks and supply lines of a side out of a hex: enemy combat units and their zones of control, unless friends hold the hex. */
export function lineMaps(content: GameContent, state: GameState, side: Side) {
  const enemy = otherSide(side);
  return {
    enemies: shared(`foes:${side}`, () => enemyCombatHexes(content, state, side)),
    friends: shared(`friends:${side}`, () => friendlyCombatHexes(content, state, side)),
    zoc: shared(`zoc:${enemy}`, () => zocMap(content, state, enemy)),
  };
}

/**
 * Run `f` with the maps every unit's movement search needs (enemy hexes, friends, zones of control) worked out once
 * instead of once per unit. Only for code that does not change the state while it runs.
 */
export function sharingMoveMaps<T>(f: () => T): T {
  const before = sharedMaps;
  sharedMaps = new Map();
  try {
    return f();
  } finally {
    sharedMaps = before;
  }
}

/** Every hex the unit can reach with the CP it may still spend this phase. */
export function reachableHexes(content: GameContent, state: GameState, unitId: string, enough?: (hex: HexId) => boolean): Reach {
  const unit = state.units[unitId];
  if (unit?.raider) return raiderReach(content, state, unit);
  // Rommel in Germany does not move (31).
  if (unit && state.rommelAway && isRommel(content, unit)) return { cost: new Map([[unit.hex, 0]]), prev: new Map() };
  if (!unit || unit.frozen || unit.pinned || unit.cohesion <= content.rules.cohesion.cannotAct) return { cost: new Map(), prev: new Map() };
  if (unit.holdUntilAssaulted || unit.held || unit.reserve === 2) return { cost: new Map([[unit.hex, 0]]), prev: new Map() };
  const budget = cpBudget(content, state, unit);
  const enemy = otherSide(unit.side);
  const enemies = isCombatUnit(content, unit)
    ? shared(`held:${unit.side}`, () => heldHexes(content, state, unit.side))
    : shared(`met:${unit.side}`, () => new Set([...heldHexes(content, state, unit.side), ...metHexes(state, unit.side)]));
  const friends = shared(`friends:${unit.side}`, () => friendlyCombatHexes(content, state, unit.side));
  const zoc = shared(`zoc:${enemy}`, () => zocMap(content, state, enemy));
  const inZoc = (h: HexId) => zoc.has(h) && !friends.has(h);
  if (unit.reserve === 1) {
    // Reserve I: one hex whatever it costs, never into an enemy-controlled hex (18.22).
    const cost = new Map<HexId, number>([[unit.hex, 0]]);
    const prev = new Map<HexId, HexId>();
    const forbidden = forbiddenFor(content, unit.side);
    for (const n of neighbourIds(unit.hex)) {
      if (enemies.has(n) || inZoc(n) || forbidden(n)) continue;
      if (stepCost(content, moverOf(content, unit), unit.hex, n, state) === null) continue;
      cost.set(n, 0);
      prev.set(n, unit.hex);
    }
    return { cost, prev };
  }
  // The unit's own hex counts as friendly; its zone is negated only by other units.
  const startInZoc = zoc.has(unit.hex) && !Object.values(state.units).some((u) => u.id !== unit.id && u.side === unit.side && u.hex === unit.hex && isCombatUnit(content, u));
  // An engaged unit pays for leaving wherever the enemy went (8.63, 8.67).
  const leaveCost = unit.engaged ? content.rules.zoc.leaveEngagedCp : startInZoc ? content.rules.zoc.leaveContactCp : 0;
  // Having moved into an enemy zone of control it stays there for the rest of the segment (8.14).
  if (unit.movedThisSegment && startInZoc) return { cost: new Map([[unit.hex, 0]]), prev: new Map() };
  const forbidden = forbiddenFor(content, unit.side);
  // On half rations, pinned by bombing, or a tank squadron (22.63), a unit keeps out of enemy zones of control (51.23, 41.91); pinned in one, it stays.
  const hungry = keepsOutOfZoc(unit) || bombed(unit) || tankSquad(content, unit) !== null;
  // A headquarters without troops enters one only where friendly troops stand (10.29).
  // Engineers on their own likewise (23.11).
  const bare = !isCombatUnit(content, unit) && !isRommel(content, unit);
  // Without ammunition it enters one only where friends or a dump have some (50.12).
  const empty = outOfAmmo(content, state, unit);
  if (bombed(unit) && startInZoc) return { cost: new Map([[unit.hex, 0]]), prev: new Map() };
  const ammoIn = (h: HexId) => availableAt(content, state, unit.side, h, "ammo") > 0 || Object.values(state.units).some((o) => o.side === unit.side && o.hex === h && (o.log?.ammo ?? 0) > 0);
  return search(content, unit.hex, {
    cls: moverOf(content, unit),
    budget,
    blocked: (h) => enemies.has(h) || forbidden(h) || (hungry && zoc.has(h)) || (bare && inZoc(h)) || (empty && zoc.has(h) && !ammoIn(h)),
    stopsIn: inZoc,
    leaveCost,
    noZocToZoc: (h) => h === unit.hex ? startInZoc : inZoc(h),
    advance: vacatedHexes(state),
    crowded: crowdedRoads(content, state, unit),
    ground: state,
    extraCost: (h) => minefieldCost(content, state, unit, h),
    enough,
  });
}

/**
 * Where a unit can react to (8.55): normal movement, but never into an
 * enemy zone of control and with no cost to break contact.
 */
export function reactionHexes(content: GameContent, state: GameState, unitId: string, leaveCost = 0, retreating = false): Reach {
  const unit = state.units[unitId];
  if (!unit || unit.pinned || unit.cohesion <= content.rules.cohesion.cannotAct) return { cost: new Map(), prev: new Map() };
  const enemies = heldHexes(content, state, unit.side);
  if (!isCombatUnit(content, unit)) for (const h of metHexes(state, unit.side)) enemies.add(h);
  const zoc = zocMap(content, state, otherSide(unit.side));
  const forbidden = forbiddenFor(content, unit.side);
  // Rommel slips through the enemy's zones of control when he retreats (31.0).
  const slips = retreating && isRommel(content, unit);
  const reach = search(content, unit.hex, {
    cls: moverOf(content, unit),
    budget: cpBudget(content, state, unit),
    blocked: (h) => enemies.has(h) || forbidden(h) || (!slips && zoc.has(h)),
    stopsIn: () => false,
    leaveCost,
    crowded: crowdedRoads(content, state, unit),
    ground: state,
    extraCost: (h) => minefieldCost(content, state, unit, h),
  });
  const cost = new Map<HexId, number>();
  const by = unitsByHex(state, unit.side);
  for (const [h, c] of reach.cost) if (h === unit.hex || fitsStack(content, state, unit, h, by)) cost.set(h, c);
  return { cost, prev: reach.prev };
}

/**
 * Where a unit can fall back to before an assault (13.2): ordinary movement out of the enemy's zones of control, for
 * which it first pays to break off.
 */
export function retreatHexes(content: GameContent, state: GameState, unitId: string): Reach {
  const unit = state.units[unitId];
  const held = !!unit && zocMap(content, state, otherSide(unit.side)).has(unit.hex);
  const { leaveContactCp, leaveEngagedCp } = content.rules.zoc;
  const ship = waitingShip(content, state, unit);
  const land = reactionHexes(content, state, unitId, unit?.engaged ? leaveEngagedCp : held && !isRommel(content, unit!) ? leaveContactCp : 0, true);
  // Commandos may go back to their ship, for nothing (27.77).
  const reach = ship ? { cost: new Map([...land.cost, [content.scenario.fleetPort!, 0]]), prev: land.prev } : land;
  // A unit with no enemy troops next to it goes one hex, or as far as a few CP take it (13.24).
  if (!unit) return reach;
  const enemies = enemyCombatHexes(content, state, unit.side);
  if (neighbourIds(unit.hex).some((h) => enemies.has(h))) return reach;
  return { cost: new Map([...reach.cost].filter(([h, c]) => c <= RETREAT_FROM_BEHIND_CP || reach.prev.get(h) === unit.hex)), prev: reach.prev };
}

/** What a unit behind the front may spend on falling back before an assault, if one hex does not cost more (13.24). */
const RETREAT_FROM_BEHIND_CP = 4;

/** What an enemy unit's arrival next to them means for the units there. */
export interface Reactions {
  /** Those that may react. */
  readonly units: string[];
  /** Those so slow beside the mover that they may not if it announces a close assault against them (8.53b). */
  readonly slow: string[];
}

/**
 * Units of the non-phasing side that may react to `mover` arriving next to
 * them, in `at` (8.53, 8.54): motorized combat units, and Rommel, not already
 * in an enemy zone of control before the move and not engaged. A much faster
 * mover big enough to pin them can keep them by announcing an assault.
 * `also`: battalions asked about that could leave their formation to react (8.56).
 */
export function reactionCandidates(content: GameContent, before: GameState, after: GameState, moverId: string, at?: HexId, also: readonly Unit[] = []): Reactions {
  const units: string[] = [];
  const slow: string[] = [];
  const mover = after.units[moverId];
  if (!mover || mover.raider || !isCombatUnit(content, mover)) return { units, slow };
  const where = at ?? mover.hex;
  const side = otherSide(mover.side);
  const zocBefore = zocMap(content, before, mover.side);
  // Troops beside it in its hex, not the unit itself, free it from the enemy's zone of control (8.53c, 10.26).
  const others = Object.values(before.units).filter((x) => x.side === side && isCombatUnit(content, x));
  const moverCpa = unitCpa(content, mover);
  const SIZES = ["hq", "company", "battalion", "brigade", "superBrigade", "division"];
  const parts = new Set(also.map((u) => u.id));
  for (const u of [...Object.values(after.units), ...also]) {
    const rommel = isRommel(content, u) && !after.rommelAway;
    if (u.side !== side || (!isCombatUnit(content, u) && !rommel) || u.engaged || u.raider || u.garrison || u.holdUntilAssaulted || bombed(u)) continue;
    if (hexDistance(u.hex, where) !== 1) continue;
    if (moveClass(content, u) !== "vehicle") continue; // 8.53a
    if (zocBefore.has(u.hex) && (before.units[u.id] || parts.has(u.id)) && !rommel && !others.some((x) => x.hex === u.hex && x.id !== u.id)) continue; // 8.53c
    const cpa = unitCpa(content, u);
    if (cpa <= 0) continue;
    // 8.53b with 8.54: a much faster mover pins it, unless too small to pin it.
    const tooSmall =
      (SIZES.indexOf(sizeOf(mover)) <= SIZES.indexOf("battalion") && u.size === "division") ||
      (SIZES.indexOf(sizeOf(mover)) <= SIZES.indexOf("company") && SIZES.indexOf(sizeOf(u)) >= SIZES.indexOf("brigade"));
    const there = after.units[u.id] ? after : { ...after, units: { ...after.units, [u.id]: u } };
    if (reactionHexes(content, there, u.id).cost.size <= 1) continue;
    (moverCpa >= cpa + 6 && !tooSmall && !rommel ? slow : units).push(u.id);
  }
  return { units: units.sort(), slow: slow.sort() };
}

export function pathTo(reach: Reach, to: HexId): HexId[] | null {
  if (!reach.cost.has(to)) return null;
  const path: HexId[] = [to];
  let cur = to;
  while (reach.prev.has(cur)) {
    cur = reach.prev.get(cur)!;
    path.unshift(cur);
  }
  return path;
}

/** Would the unit fit in `hex` under the stacking limit? `by`: its side's units by hex, when many hexes are asked about. */
export function fitsStack(content: GameContent, state: GameState, unit: Unit, hex: HexId, by?: ReadonlyMap<HexId, readonly Unit[]>): boolean {
  const idx = mapIndex(content);
  const info = idx.hexes.get(hex);
  if (!info) return false;
  const limit = info.place?.majorCity ? content.rules.cityStackLimit : info.terrain.stackLimit;
  if (unit.hex === hex) return true;
  const there = by ? (by.get(hex) ?? []) : unitsAt(state, hex, unit.side);
  // Small units without stacking points go anywhere, but only a few to a hex outside the major cities (9.25).
  if (small(content, unit)) return info.place?.majorCity === true || there.filter((u) => small(content, u)).length < SMALL_UNITS;
  // As it will count once there: a headquarters without troops stacks free, and a shell for half (9.12, 9.26).
  if (stackPoints(content, unit, hex) === 0) return true;
  const then = stackedPoints(content, state, hex, [...there, unit]);
  return then <= limit || then <= stackedPoints(content, state, hex, there);
}

/** The most independent companies and batteries without stacking points in a hex (9.25). */
const SMALL_UNITS = 5;

function small(content: GameContent, u: Unit): boolean {
  return u.size === "company" && !u.raider && u.elements.some((e) => e.toe > 0) && content.rules.stackPoints.company === 0 && !u.id.startsWith("guard-");
}

/** Legal destinations: reachable and within stacking. */
export function legalDestinations(content: GameContent, state: GameState, unitId: string): Reach {
  const unit = state.units[unitId];
  const reach = reachableHexes(content, state, unitId);
  if (!unit) return reach;
  const cost = new Map<HexId, number>();
  const by = unitsByHex(state, unit.side);
  for (const [h, c] of reach.cost) if (h === unit.hex || fitsStack(content, state, unit, h, by)) cost.set(h, c);
  return { cost, prev: reach.prev };
}

export function canMove(content: GameContent, state: GameState, unitId: string): boolean {
  const u = state.units[unitId];
  if (!u) return false;
  // Only whether there is one place to go: the search stops at the first hex the unit may end in.
  const by = unitsByHex(state, u.side);
  const reach = reachableHexes(content, state, unitId, (h) => fitsStack(content, state, u, h, by));
  for (const h of reach.cost.keys()) if (h !== u.hex && fitsStack(content, state, u, h, by)) return true;
  return false;
}
