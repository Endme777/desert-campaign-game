/**
 * Abstract supply, run by the computer.
 *
 * Supply units carry ammunition and fuel. A unit draws from supply units it
 * can reach within half its CPA, never through an enemy zone of control
 * unless a friendly unit holds the hex. Fuel is paid when a unit starts to
 * move and again each time it passes another CPA's worth of CP; ammunition
 * is paid in each combat. New supply arrives each Game-Turn, the
 * Commonwealth railway carries it forward, and supply units move towards the
 * units that need them in the truck convoy step.
 */
import type { HexId } from "./hex.js";
import { hexDistance } from "./hex.js";
import type { GameContent, Side } from "./content.js";
import { otherSide } from "./content.js";
import { mapIndex, edgeKey } from "./map-index.js";
import { baseSupplies, simpleAir } from "./airsupply.js";
import { freePoints, pool, setPool, startEngines, truckCost } from "./depots.js";
import type { Draft, Mut } from "./draft.js";
import type { Reach } from "./movement.js";
import { trucksInMines, truckMineCost } from "./construction.js";
import { enemyCombatHexes, friendlyCombatHexes, lineMaps, pathTo, search, searchBack, sharingMoveMaps, zocMap } from "./movement.js";
import { railheadOf, railNetwork } from "./works.js";
import type { GameState, SupplyUnit, Unit } from "./state.js";
import { isCombatUnit, moveClass, unitCpa } from "./units.js";

/** CPA used for supply range: an immobile unit draws as if it could walk. */
export function supplyCpa(content: GameContent, unit: Unit): number {
  const cpa = unitCpa(content, unit);
  return cpa > 0 ? cpa : content.rules.motorized.infantryCpa / 2;
}

/** Hexes a side can trace supply through, from `start`, within `budget` CP. */
export function traceArea(content: GameContent, state: GameState, side: Side, start: HexId, budget: number, cls: "foot" | "vehicle", extraCost?: (h: HexId) => number) {
  const { enemies, friends, zoc } = lineMaps(content, state, side);
  return search(content, start, {
    cls,
    budget,
    blocked: (h) => enemies.has(h) || (zoc.has(h) && !friends.has(h)),
    stopsIn: () => false,
    ground: state,
    ...(extraCost ? { extraCost } : {}),
  });
}

/** Where a supply unit's trucks can drive in a Stage, with the CP it takes. */
export function driveArea(content: GameContent, state: GameState, side: Side, from: HexId): Reach {
  const cpa = content.rules.supply.convoyCpa;
  return traceArea(content, state, side, from, cpa, "vehicle", (h) => truckMineCost(content, state, side, h, cpa));
}

/** Mines on the way take a motorization point (26.25). */
function supplyInMines(d: Draft, side: Side, ways: Reach, to: HexId) {
  trucksInMines(d, side, pathTo(ways, to) ?? [], "supply trucks", () => setPool(d, side, Math.max(0, pool(d.content, d.s as GameState, side) - 1)));
}

const RANK = { first: 0, last: 2 } as const;
export const rank = (s: SupplyUnit) => (s.use ? RANK[s.use] : 1);

/** Neither a dummy nor a depot, which only the air force may use (47.14). */
export const isRegular = (s: { readonly dummy: boolean; readonly depot?: boolean }): boolean => !s.dummy && !s.depot;

/** Points were taken: a depot with little fuel left is a supply unit like any other (47.14); an empty one is gone. */
export function afterUse(d: Draft, m: Mut<SupplyUnit>) {
  if (m.depot && m.fuel <= d.content.rules.supply.airGame!.depot.regularAt) delete m.depot;
  if (m.ammo > 0 || m.fuel > 0) return;
  d.events.push({ type: "SupplyExhausted", supplyId: m.id, side: m.side, hex: m.hex });
  delete d.s.supply[m.id];
}

/** Own supply units within a unit's draw range: those the owner wants used first, then the nearest. */
export function supplyInRange(content: GameContent, state: GameState, unit: Unit): SupplyUnit[] {
  const own = Object.values(state.supply).filter((s) => s.side === unit.side && isRegular(s));
  if (own.length === 0) return [];
  const budget = supplyCpa(content, unit) * content.rules.supply.drawRangeShare;
  const near = own.filter((s) => hexDistance(s.hex, unit.hex) <= budget);
  if (near.length === 0) return [];
  const area = traceArea(content, state, unit.side, unit.hex, budget, moveClass(content, unit));
  return near
    .filter((s) => area.cost.has(s.hex))
    .sort((a, b) => rank(a) - rank(b) || area.cost.get(a.hex)! - area.cost.get(b.hex)! || a.id.localeCompare(b.id));
}

/** Hexes where a unit of this class and CPA could draw from one of `sources`: supplyInRange for every hex of the map at once. */
export function drawArea(content: GameContent, state: GameState, side: Side, cls: "foot" | "vehicle", cpa: number, sources: readonly HexId[]): Map<HexId, number> {
  const enemies = enemyCombatHexes(content, state, side);
  const friends = friendlyCombatHexes(content, state, side);
  const zoc = zocMap(content, state, otherSide(side));
  return searchBack(content, sources, {
    cls,
    budget: cpa * content.rules.supply.drawRangeShare,
    blocked: (h) => enemies.has(h) || (zoc.has(h) && !friends.has(h)),
    ground: state,
  });
}

export function fuelAvailable(content: GameContent, state: GameState, unit: Unit): number {
  let n = unit.kit?.fuel ?? 0;
  for (const s of supplyInRange(content, state, unit)) n += s.fuel;
  return n;
}

export function ammoAvailable(content: GameContent, state: GameState, unit: Unit): number {
  let n = unit.kit?.ammo ?? 0;
  for (const s of supplyInRange(content, state, unit)) n += s.ammo;
  return n;
}

/** Take `amount` of a commodity for a unit; returns false (taking nothing) if there is not enough. */
export function draw(d: Draft, unit: Unit, kind: "ammo" | "fuel", amount: number): boolean {
  if (amount <= 0) return true;
  const sources = supplyInRange(d.content, d.s as GameState, unit);
  // What its own trucks have carried since the start goes first (59.66).
  const kit = d.s.units[unit.id]?.kit;
  let have = kit?.[kind] ?? 0;
  for (const s of sources) have += s[kind];
  if (have < amount) return false;
  let left = amount;
  if (kit) {
    const own = Math.min(kit[kind], left);
    kit[kind] -= own;
    left -= own;
    if (kit.ammo <= 0 && kit.fuel <= 0) delete d.s.units[unit.id]!.kit;
  }
  for (const s of sources) {
    if (left <= 0) break;
    const m = d.s.supply[s.id]!;
    const take = Math.min(m[kind], left);
    m[kind] -= take;
    left -= take;
    afterUse(d, m);
  }
  return true;
}

/** Enemy supply units in a hex entered by a combat unit change hands. */
export function captureSupplyAt(d: Draft, hex: HexId, by: Side) {
  for (const s of Object.values(d.s.supply)) {
    if (s.hex !== hex || s.side === by) continue;
    if (s.dummy) {
      delete d.s.supply[s.id];
      continue;
    }
    // Trucks that carry it change hands too (32.56).
    if (s.moved) {
      const n = Math.min(truckCost(d.content, s), pool(d.content, d.s as GameState, s.side));
      setPool(d, s.side, pool(d.content, d.s as GameState, s.side) - n);
      setPool(d, by, pool(d.content, d.s as GameState, by) + n);
    }
    for (const k of ["order", "use", "moved", "cpSpent", "tried", "parked"] as const) delete s[k];
    s.side = by;
    d.events.push({ type: "SupplyCaptured", supplyId: s.id, by, hex });
  }
}

export function newSupply(d: Draft, side: Side, hex: HexId, ammo: number, fuel: number, dummy = false, depot = false): SupplyUnit {
  const id = `sup-${side === "axis" ? "ax" : "cw"}-${d.s.nextId++}`;
  const s = { id, side, hex, ammo, fuel, dummy, ...(depot ? { depot } : {}) };
  d.s.supply[id] = s;
  return s;
}

/** Room for one more supply unit of `side` in `hex`? One depot stacks beyond the limit (47.82). */
export function supplyRoom(content: GameContent, state: GameState, side: Side, hex: HexId, depot = false): boolean {
  const city = mapIndex(content).hexes.get(hex)?.place?.majorCity === true;
  const limit = city ? content.rules.supply.cityStackLimit : content.rules.supply.stackLimit;
  let n = 0;
  let depots = depot ? 1 : 0;
  for (const s of Object.values(state.supply)) {
    if (s.side !== side || s.hex !== hex) continue;
    n++;
    if (s.depot) depots++;
  }
  return n < limit + (depots > 0 ? 1 : 0);
}

/** How many supply units this one counts for on a train (47.33). */
export const railLoad = (content: GameContent, s: SupplyUnit): number => (s.depot ? content.rules.supply.airGame!.depot.railUnits : 1);

/** Commonwealth railway: carry supply from the rear sources to the railhead. */
export function railMove(d: Draft, side: Side) {
  const { content } = d;
  const state = d.s as GameState;
  const enemies = enemyCombatHexes(content, state, side);
  const friends = friendlyCombatHexes(content, state, side);
  const zoc = zocMap(content, state, otherSide(side));
  const open = (h: HexId) => !enemies.has(h) && (!zoc.has(h) || friends.has(h));
  const railhead = railheadOf(content, state, side, open);
  if (!railhead || !open(railhead)) return;
  // Hexes joined to the railhead by open railroad.
  const onLine = railNetwork(content, state.works, railhead, open);
  const sources = new Set(content.scenario.supplySources[side]);
  const movable = Object.values(d.s.supply)
    .filter((s) => s.side === side && !s.dummy && !s.order && sources.has(s.hex) && s.hex !== railhead && onLine.has(s.hex))
    .sort((a, b) => a.id.localeCompare(b.id))
    // Each source keeps one supply unit for its own defenders.
    .filter((s, _, all) => all.filter((o) => o.hex === s.hex).indexOf(s) < all.filter((o) => o.hex === s.hex).length - 1);
  // A depot fills the place of two (47.33).
  let room = content.rules.railCapacity;
  for (const s of movable) {
    if (room <= 0) break;
    const load = railLoad(content, s);
    if (load > room || !supplyRoom(content, d.s as GameState, side, railhead, s.depot)) continue;
    room -= load;
    d.events.push({ type: "SupplyMoved", supplyId: s.id, side, from: s.hex, to: railhead, byRail: true });
    s.hex = railhead;
  }
}

/**
 * Has this unit ammunition to draw from? Fuel alone does not hold a line: units without ammunition surrender (15.88).
 * `areas` keeps where each unit can draw from, for as long as no combat unit moves.
 */
function supplied(content: GameContent, state: GameState, unit: Unit, areas: Map<string, Reach>): boolean {
  if ((unit.kit?.ammo ?? 0) > 0) return true;
  const budget = supplyCpa(content, unit) * content.rules.supply.drawRangeShare;
  const near = Object.values(state.supply).filter((s) => s.side === unit.side && isRegular(s) && s.ammo > 0 && hexDistance(s.hex, unit.hex) <= budget);
  if (near.length === 0) return false;
  const area = areas.get(unit.id) ?? traceArea(content, state, unit.side, unit.hex, budget, moveClass(content, unit));
  areas.set(unit.id, area);
  return near.some((s) => area.cost.has(s.hex));
}

/** Bases on the map whose squadrons have no fuel in reach. */
function dryBases(content: GameContent, state: GameState, side: Side): { readonly hex: HexId; readonly id: string }[] {
  const bases = [...new Set(state.air!.squadrons.filter((q) => q.side === side).map((q) => q.hex))];
  return bases.flatMap((hex) => {
    const from = baseSupplies(content, state, side, hex);
    return from === "unlimited" || from.some((s) => s.fuel > 0) ? [] : [{ hex, id: hex }];
  });
}

/**
 * Truck convoys: supply units ride on the side's pool of motorization
 * points, so only a few can move each phase. Each one backs away from
 * nearby enemies, or moves towards the nearest unit that has no supply in
 * reach. Dummies shadow real supply so the enemy cannot tell them apart.
 */
const SAFE = 4;

export function truckConvoys(d: Draft, side: Side) {
  const { content } = d;
  const state = () => d.s as GameState;
  const enemyHexes = () => Object.values(state().units).filter((u) => u.side !== side).map((u) => u.hex);
  const enemyDist = (h: HexId, enemies: HexId[]) => {
    let best = Infinity;
    for (const e of enemies) best = Math.min(best, hexDistance(h, e));
    return best;
  };
  // Supply alone in a hex can be taken by any enemy unit that drives in, so it counts as
  // threatened within reach of a fast enemy, not only next to one.
  const raiders = () =>
    Object.values(state().units)
      .filter((u) => u.side !== side && isCombatUnit(content, u))
      .map((u) => ({ hex: u.hex, reach: Math.max(SAFE, Math.floor(unitCpa(content, u) / 2)) }));
  const guarded = (h: HexId) => Object.values(state().units).some((u) => u.side === side && u.hex === h && isCombatUnit(content, u));
  const exposed = (h: HexId, rs: { hex: HexId; reach: number }[]) => !guarded(h) && rs.some((r) => hexDistance(h, r.hex) <= r.reach);
  const foes = enemyCombatHexes(content, state(), side);
  const railhead = railheadOf(content, state(), side, (h) => !foes.has(h));
  let dry: ReturnType<typeof dryBases> | undefined;
  // Only supply moves here, so what each unit can reach stays the same throughout.
  const areas = new Map<string, Reach>();
  // Threatened supply first, then the rest, nearest the front first.
  const order = Object.values(d.s.supply)
    .filter((s) => s.side === side)
    .map((s) => ({ s, e: enemyDist(s.hex, enemyHexes()) }))
    .sort((a, b) => a.e - b.e || a.s.id.localeCompare(b.s.id));
  // Orders come first.
  for (const { s } of order) {
    const cur = d.s.supply[s.id];
    if (!cur?.order || !("to" in cur.order) || cur.order.to === null || cur.flown || cur.moved) continue;
    const goal = cur.order.to;
    if (goal === cur.hex) {
      cur.order = { to: null };
      continue;
    }
    const ways = driveArea(content, state(), side, cur.hex);
    const area = ways.cost;
    let best = cur.hex;
    for (const h of area.keys()) if (supplyRoom(content, state(), side, h, cur.depot) && (hexDistance(h, goal) < hexDistance(best, goal) || (hexDistance(h, goal) === hexDistance(best, goal) && best !== cur.hex && area.get(h)! < area.get(best)!))) best = h;
    if (best === cur.hex || !startEngines(d, cur)) continue;
    d.events.push({ type: "SupplyMoved", supplyId: cur.id, side, from: cur.hex, to: best, byRail: false });
    cur.hex = best;
    supplyInMines(d, side, ways, best);
    if (best === goal) cur.order = { to: null };
  }
  for (const { s } of order) {
    const cur = d.s.supply[s.id];
    if (!cur || cur.side !== side || cur.flown || cur.moved || cur.order) continue;
    if (freePoints(content, state(), side) < truckCost(content, cur)) continue;
    const enemies = enemyHexes();
    const area = driveArea(content, state(), side, cur.hex);
    const rs = raiders();
    const here = exposed(cur.hex, rs) ? 0 : enemyDist(cur.hex, enemies);
    const fits = (h: HexId) => h === cur.hex || supplyRoom(content, state(), side, h, cur.depot);
    let dest: HexId | null = null;
    // Supply in a major city with friendly troops stays to feed the defence.
    const cityDefence =
      mapIndex(content).places.get(cur.hex)?.majorCity === true &&
      Object.values(state().units).some((u) => u.side === side && u.hex === cur.hex && isCombatUnit(content, u));
    if (here < SAFE && cityDefence) continue;
    if (here < SAFE) {
      let best = here;
      for (const h of area.cost.keys()) {
        const e = exposed(h, rs) ? 0 : enemyDist(h, enemies) + (guarded(h) ? 100 : 0);
        if (e > best && fits(h)) {
          best = e;
          dest = h;
        }
      }
    } else if (!cur.dummy) {
      // Keep the railhead stocked: leave the last two there.
      // Never empty a supply source.
      if (content.scenario.supplySources[side].includes(cur.hex) && !cur.depot && Object.values(d.s.supply).filter((o) => o.side === side && isRegular(o) && o.hex === cur.hex).length <= 1) continue;
      if (railhead && cur.hex === railhead && !cur.depot && Object.values(d.s.supply).filter((o) => o.side === side && isRegular(o) && o.hex === railhead).length <= 2) continue;
      // Never strip the last supply from a hex whose troops are ordered to stay put.
      const stayers = Object.values(state().units).some((u) => u.side === side && u.hex === cur.hex && (u.garrison || u.holdUntilAssaulted));
      if (stayers && !cur.depot && Object.values(d.s.supply).filter((o) => o.side === side && isRegular(o) && o.hex === cur.hex && o.ammo > 0).length <= 1) continue;
      if (cur.ammo <= 0) continue; // an empty supply unit brings nothing a cut-off unit needs
      const targets: { readonly hex: HexId; readonly id: string }[] = cur.depot
        ? []
        : sharingMoveMaps(() => Object.values(state().units).filter((u) => u.side === side && isCombatUnit(content, u) && !u.garrison && !supplied(content, state(), u, areas)));
      // Then the squadrons with nothing to draw on (47.13); depots serve only them.
      if (targets.length === 0 && simpleAir(state())) targets.push(...(dry ??= dryBases(content, state(), side)));
      if (targets.length === 0) continue;
      targets.sort((a, b) => hexDistance(a.hex, cur.hex) - hexDistance(b.hex, cur.hex) || a.id.localeCompare(b.id));
      const goal = targets[0]!.hex;
      let best = hexDistance(cur.hex, goal);
      for (const h of area.cost.keys()) {
        if (enemyDist(h, enemies) < SAFE || exposed(h, rs) || !fits(h)) continue;
        const dist = hexDistance(h, goal);
        if (dist < best) {
          best = dist;
          dest = h;
        }
      }
    } else {
      const reals = Object.values(d.s.supply).filter((o) => o.side === side && !o.dummy);
      reals.sort((a, b) => hexDistance(a.hex, cur.hex) - hexDistance(b.hex, cur.hex));
      const goal = reals[0]?.hex;
      if (goal && hexDistance(goal, cur.hex) > 1) {
        let best = hexDistance(cur.hex, goal);
        for (const h of area.cost.keys()) {
          if (enemyDist(h, enemies) < SAFE || h === goal || !fits(h)) continue;
          const dist = hexDistance(h, goal);
          if (dist < best) {
            best = dist;
            dest = h;
          }
        }
      }
    }
    if (dest && dest !== cur.hex && startEngines(d, cur)) {
      d.events.push({ type: "SupplyMoved", supplyId: cur.id, side, from: cur.hex, to: dest, byRail: false });
      cur.hex = dest;
      supplyInMines(d, side, area, dest);
    }
  }
}

/**
 * Can a supply line be traced from `hex` to one of the side's bases? With
 * `reach`, a dump, supply unit or major city of the side that is itself in
 * supply must stand within that many CP by truck.
 */
export function tracesToBase(content: GameContent, state: GameState, side: Side, hex: HexId, reach?: number): boolean {
  const bases = content.scenario.supplyBases[side];
  if (bases.includes(hex)) return true;
  if (reach !== undefined) {
    const near = traceArea(content, state, side, hex, reach, "vehicle").cost;
    const stocks = new Set<HexId>([
      ...bases,
      ...Object.values(state.supply).filter((s) => s.side === side && !s.dummy && s.ammo + s.fuel > 0).map((s) => s.hex),
      ...(state.logistics?.dumps ?? []).filter((x) => x.side === side && !x.dummy && x.ammo + x.fuel + x.stores + x.water > 0).map((x) => x.hex),
      ...content.map.places.filter((p) => p.majorCity && state.control[p.hex] === side).map((p) => p.hex),
    ]);
    return [...stocks].some((h) => near.has(h) && tracesToBase(content, state, side, h));
  }
  const area = traceArea(content, state, side, hex, 100_000, "foot");
  return bases.some((b) => area.cost.has(b));
}

/** Whether a supply unit of the set-up belongs to the game played: some come only with the Air Game (60.93, 61.73). */
export const supplySets = (content: GameContent, air: boolean) => content.scenario.supply.filter((s) => air || !s.air);

export function createSupplyUnits(content: GameContent, air = false): Record<string, SupplyUnit> {
  const out: Record<string, SupplyUnit> = {};
  let n = 1;
  for (const s of supplySets(content, air)) {
    for (let i = 0; i < (s.count ?? 1); i++) {
      const id = `sup-${s.side === "axis" ? "ax" : "cw"}-${n++}`;
      out[id] = { id, side: s.side, hex: s.hex, ammo: s.ammo, fuel: s.fuel, dummy: s.dummy ?? false, ...(s.depot ? { depot: true } : {}) };
    }
  }
  return out;
}

export { edgeKey };

/**
 * Abstract motorization losses (32.57): at the first Game-Turn of each month
 * each side loses the chart's percentage of its motorization points, taken
 * first from the pool that carries supply units, then from the trucks of
 * units on its home map section (E for the Commonwealth, A for the Axis).
 */
export function motorizationLosses(d: Draft) {
  const row = d.content.rules.logistics?.abstractAir?.truckLosses.find((x) => x.turn === d.s.clock.turn);
  if (!row) return;
  const pool = { ...(d.s.motorization ?? d.content.scenario.convoyTrucks) };
  for (const side of ["axis", "commonwealth"] as const) {
    const percent = row[side];
    if (percent <= 0) continue;
    const units = Object.values(d.s.units).filter((u) => u.side === side);
    const total = pool[side] + units.reduce((n, u) => n + u.trucks.light + u.trucks.medium + u.trucks.heavy, 0);
    const lose = Math.round((total * percent) / 100);
    if (lose <= 0) continue;
    let left = lose;
    const fromPool = Math.min(left, pool[side]);
    pool[side] -= fromPool;
    left -= fromPool;
    const home = side === "commonwealth" ? "E" : "A";
    for (const u of units.filter((x) => x.hex.startsWith(home)).sort((a, b) => a.id.localeCompare(b.id))) {
      for (const t of ["medium", "heavy", "light"] as const) {
        const n = Math.min(left, u.trucks[t]);
        if (n > 0) {
          u.trucks = { ...u.trucks, [t]: u.trucks[t] - n };
          left -= n;
        }
      }
      if (left <= 0) break;
    }
    d.events.push({ type: "TrucksLost", side, trucks: lose - left, percent });
  }
  d.s.motorization = pool;
}
