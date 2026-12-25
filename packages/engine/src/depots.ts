/**
 * The Land Game's supply units in their owner's hands (32), and how new
 * ones reach Africa.
 *
 * - Supply is planned ahead (32.43): the Axis rolls for its units two
 *   Game-Turns before they arrive, the Commonwealth four.
 * - Axis supply units, motorization points and replacement points sail in
 *   convoys (32.6): the Axis spreads them over the open lanes a Game-Turn
 *   ahead, at most three supply units, and twenty points of trucks,
 *   to a lane, and what the bombing chart allows is thrown at each lane.
 *   What lands beyond the edge of the map drives to its edge.
 * - The owner may order a supply unit to a hex or to stay, let it drive
 *   along with a combat unit (32.33), shift points between supply units in
 *   a hex (32.15), name the ones to draw on first or last, and try to
 *   destroy what he cannot save (32.17). Without orders the computer moves it.
 */
import type { GameContent, LaneSetup, Side } from "./content.js";
import type { Draft, Mut } from "./draft.js";
import { die } from "./draft.js";
import { one } from "./dice.js";
import type { HexId } from "./hex.js";
import { hexDistance } from "./hex.js";
import { mapIndex } from "./map-index.js";
import { enemyCombatHexes, stepCost } from "./movement.js";
import { ask } from "./questions.js";
import type { GameState, SupplyUnit, Unit } from "./state.js";
import { bombLane, openLanes } from "./shipping.js";
import { simpleAir } from "./airsupply.js";
import { afterUse, ammoAvailable, driveArea, fuelAvailable, isRegular, newSupply, supplyRoom } from "./supply.js";
import { elementType, footToe, fuelPerBlock, isCombatUnit, isImmobile, stackPoints, unitCpa } from "./units.js";

/** Classes of replacement points, as reported of a convoy (47.63). */
export type ReplacementClass = "tanks" | "infantry" | "guns" | "cars";

/** What reconnaissance finds aboard a convoy (47.63). */
export interface ConvoyMakeUp {
  readonly units: number;
  readonly depots: number;
  readonly points: number;
  readonly people: Partial<Readonly<Record<ReplacementClass, number>>>;
}

type SupplyLeg = NonNullable<GameState["supplyDue"]>[number];

/** Game-Turns each side plans its supply ahead (32.43). */
const AHEAD: Readonly<Record<Side, number>> = { axis: 2, commonwealth: 4 };

const landing = (content: GameContent) => content.rules.supply;

// ---------------------------------------------------------------- motorization points

/** Motorization points of the side that belong to no unit. */
export const pool = (content: GameContent, state: GameState, side: Side): number => state.motorization?.[side] ?? content.scenario.convoyTrucks[side];

export function setPool(d: Draft, side: Side, n: number) {
  d.s.motorization = { ...(d.s.motorization ?? d.content.scenario.convoyTrucks), [side]: n };
}

export const truckCost = (content: GameContent, s: { readonly dummy: boolean; readonly depot?: boolean }): number =>
  s.dummy ? content.rules.supply.dummyTruckCost : s.depot ? content.rules.supply.airGame!.depot.truckCost : content.rules.supply.truckCost;

/** Motorization points not yet used this Stage: a supply unit that has moved keeps its own (32.33). */
export function freePoints(content: GameContent, state: GameState, side: Side): number {
  let n = pool(content, state, side);
  for (const s of Object.values(state.supply)) if (s.side === side && s.moved) n -= truckCost(content, s);
  return Math.max(0, n);
}

/** Points of a unit that need motorization points to ride (32.53, 32.54), its trucks, and how many more it can use. */
export function rideNeed(content: GameContent, u: Unit): number {
  if (isImmobile(content, u)) return 0;
  return footToe(content, u);
}

function organizing(state: GameState, side: Side): string | null {
  const p = state.pending;
  if (state.logistics) return "Only in the Land Game";
  if (p.kind !== "movement" || p.side !== side) return "Only in your own movement";
  if (state.clock.segment > 1 || Object.values(state.units).some((u) => u.side === side && u.movedThisSegment)) return "Only before any of your units has moved this phase";
  return null;
}

/** Give a unit motorization points, or take them from it (negative) (32.32, 32.54). */
export function motorizeError(content: GameContent, state: GameState, side: Side, unitId: string, points: number): string | null {
  const late = organizing(state, side);
  if (late) return late;
  const u = state.units[unitId];
  if (!u || u.side !== side) return "No such unit of yours";
  if (!Number.isInteger(points) || points === 0) return "How many points?";
  // Trucks still loaded with the supplies they started with carry nobody (59.66).
  const has = Math.min(u.trucks.medium, u.trucks.medium + u.trucks.heavy - loadedTrucks(u));
  if (points < 0) return -points > has ? `${u.name} has ${has} motorization points` : null;
  const free = freePoints(content, state, side);
  if (points > free) return `There are ${free} motorization points free`;
  const need = rideNeed(content, u);
  if (u.trucks.medium + u.trucks.heavy + points > need) return need > 0 ? `${u.name} needs no more than ${need}` : `${u.name} has nobody to carry`;
  // Units that rode in history come first (32.54).
  const historic = (x: Unit) => x.elements.some((e) => e.toe > 0 && elementType(content, e).historicallyMotorized === true);
  if (!historic(u)) {
    const waiting = Object.values(state.units).find((x) => x.side === side && historic(x) && rideNeed(content, x) > x.trucks.medium + x.trucks.heavy);
    if (waiting) return `${waiting.name} has to be motorized first (32.54)`;
  }
  return null;
}

/** Motorization points of a unit still holding the supplies it began the scenario with: an Ammo Point or three Fuel Points each (59.66). */
export const loadedTrucks = (u: Unit): number => (u.kit ? Math.ceil(u.kit.ammo) + Math.ceil(u.kit.fuel / 3) : 0);

/** What a unit's spare trucks carry at the start (59.66): ammunition above all, and some fuel for units that burn it. */
export function startKit(content: GameContent, u: Unit): Unit["kit"] {
  const points = u.trucks.medium + u.trucks.heavy;
  const foot = footToe(content, u);
  // Trucks enough for all its men carry them; too few to motorize it are free for supplies.
  const spare = foot > 0 && points >= foot ? points - foot : points;
  if (spare <= 0) return undefined;
  const burns = u.elements.some((e) => e.toe > 0 && !["infantry", "machinegun", "engineer", "hq"].includes(elementType(content, e).kind));
  const fuel = burns ? Math.floor(spare / 3) : 0;
  return { ammo: spare - fuel, fuel: fuel * 3 };
}

/**
 * Load the spare trucks of the set-up (59.66). The scenarios give trucks to
 * a hex; units there that got none and have no ammunition in reach share the
 * loaded ones of their neighbors, truck and load together.
 */
export function loadTrucks(content: GameContent, state: GameState, units: Record<string, Unit>) {
  if (state.logistics || !content.rules.supply.startLoaded) return;
  const stacks = new Map<HexId, Unit[]>();
  for (const u of Object.values(units)) {
    const kit = startKit(content, u);
    if (kit) units[u.id] = { ...u, kit };
    if (isCombatUnit(content, u)) stacks.set(u.hex, [...(stacks.get(u.hex) ?? []), units[u.id]!]);
  }
  for (const stack of stacks.values()) {
    const poor = stack.filter((u) => !u.kit && ammoAvailable(content, state, u) <= 0);
    const rich = stack.filter((u) => (u.kit?.ammo ?? 0) > 1);
    if (poor.length === 0 || rich.length === 0) continue;
    const share = Math.max(1, Math.floor(rich.reduce((n, u) => n + u.kit!.ammo, 0) / (rich.length + poor.length)));
    for (const p of poor) {
      for (let k = 0; k < share; k++) {
        const r = rich.map((x) => units[x.id]!).sort((a, b) => b.kit!.ammo - a.kit!.ammo)[0]!;
        if (r.kit!.ammo <= 1) break;
        const t = r.trucks.medium > 0 ? "medium" : "heavy";
        units[r.id] = { ...r, trucks: { ...r.trucks, [t]: r.trucks[t] - 1 }, kit: { ...r.kit!, ammo: r.kit!.ammo - 1 } };
        const now = units[p.id]!;
        units[p.id] = { ...now, trucks: { ...now.trucks, [t]: now.trucks[t] + 1 }, kit: { ammo: (now.kit?.ammo ?? 0) + 1, fuel: 0 } };
      }
    }
  }
}

export function motorize(d: Draft, side: Side, unitId: string, points: number) {
  const u = d.s.units[unitId]!;
  u.trucks.medium += points;
  setPool(d, side, pool(d.content, d.s as GameState, side) - points);
}

// ---------------------------------------------------------------- orders

const own = (state: GameState, side: Side, id: string): SupplyUnit | null => {
  const s = state.supply[id];
  return s && s.side === side ? s : null;
};

export type SupplyOrder = { readonly to: HexId | null } | { readonly with: string };

export function orderSupply(d: Draft, side: Side, id: string, order: SupplyOrder | undefined, use: "first" | "last" | null | undefined): string | null {
  const state = d.s as GameState;
  const p = state.pending;
  if (state.logistics) return "Only in the Land Game";
  if (p.kind !== "movement" || p.side !== side) return "Only in your own movement";
  const s = own(state, side, id);
  if (!s) return "No such supply unit of yours";
  const m = d.s.supply[id]!;
  if (use !== undefined) {
    if (use === null) delete m.use;
    else m.use = use;
    return null;
  }
  if (!order) {
    delete m.order;
    return null;
  }
  if ("with" in order) {
    if (s.depot) return "A depot moves only with the truck convoys (47.32)";
    const u = state.units[order.with];
    if (!u || u.side !== side || u.hex !== s.hex || !isCombatUnit(d.content, u)) return "It drives with a combat unit in its hex";
    if (s.moved || s.flown) return "It has moved this Stage";
    m.order = { with: order.with };
    return null;
  }
  if (order.to !== null && !mapIndex(d.content).hexes.has(order.to)) return `${order.to} is not on the map`;
  m.order = { to: order.to };
  return null;
}

/** Shift points between two supply units in one hex (32.15). */
export function shiftSupply(d: Draft, side: Side, fromId: string, toId: string, ammo: number, fuel: number): string | null {
  const state = d.s as GameState;
  const late = organizing(state, side);
  if (late) return late;
  const a = own(state, side, fromId);
  const b = own(state, side, toId);
  if (!a || !b || a === b || a.hex !== b.hex) return "Points are shifted between two supply units of yours in one hex";
  if (a.dummy || b.dummy) return "A dummy holds nothing";
  if (a.depot || b.depot) return "Only the air force may draw on a depot, and nothing is added to it (47.14)";
  if (!(ammo >= 0) || !(fuel >= 0) || ammo + fuel <= 0) return "How much?";
  if (ammo > a.ammo || fuel > a.fuel) return "There is not that much";
  const r = d.content.rules.supply;
  if (b.ammo + ammo > r.maxAmmo || b.fuel + fuel > r.maxFuel) return `A supply unit holds ${r.maxAmmo} ammunition and ${r.maxFuel} fuel at most`;
  const from = d.s.supply[fromId]!;
  const to = d.s.supply[toId]!;
  from.ammo -= ammo;
  from.fuel -= fuel;
  to.ammo += ammo;
  to.fuel += fuel;
  if (from.ammo <= 0 && from.fuel <= 0) {
    d.events.push({ type: "SupplyExhausted", supplyId: from.id, side, hex: from.hex });
    delete d.s.supply[from.id];
  }
  return null;
}

/** Supply units in a hex the side may try to destroy now, or why not (32.17). */
export function destroySupplyError(content: GameContent, state: GameState, side: Side, hex: HexId): string | null {
  const p = state.pending;
  if (state.logistics) return "Only in the Land Game";
  // Before units fall back from an assault as well (13.25, 32.17).
  const back = p.kind === "retreatBeforeAssault" && p.side === side;
  if (!back && (p.kind !== "movement" || p.side !== side)) return "Only in your own movement";
  if (!back && Object.values(state.units).some((u) => u.side === side && u.movedThisSegment)) return "Only before any of your units has moved in this segment";
  const here = Object.values(state.supply).filter((s) => s.side === side && s.hex === hex);
  if (here.length === 0) return "No supply units of yours there";
  const seg = segmentKey(state);
  if (here.every((s) => s.tried === seg)) return "It has been tried in this segment";
  const units = Object.values(state.units).filter((u) => u.side === side && u.hex === hex && isCombatUnit(content, u));
  if (units.length === 0) return "Units have to be with them";
  return null;
}

const segmentKey = (state: GameState) => `${state.clock.turn}.${state.clock.stage}.${state.clock.activeSide}.${state.clock.segment}${state.pending.kind === "retreatBeforeAssault" ? ".back" : ""}`;

/** Try to destroy the supply units in a hex: half their CPA for all units there, a die for each (32.17). */
export function destroySupply(d: Draft, side: Side, hex: HexId): string | null {
  const { content } = d;
  const state = d.s as GameState;
  const err = destroySupplyError(content, state, side, hex);
  if (err) return err;
  const units = Object.values(d.s.units).filter((u) => u.side === side && u.hex === hex);
  for (const u of units) {
    const cpa = unitCpa(content, u as Unit);
    const over = Math.max(0, u.cpSpent - cpa);
    u.cpSpent += Math.ceil(cpa / 2);
    u.cohesion -= Math.max(0, u.cpSpent - cpa) - over;
  }
  burnSupply(d, side, hex, units as Unit[], segmentKey(state));
  return null;
}

function burnSupply(d: Draft, side: Side, hex: HexId, units: readonly Unit[], key: string) {
  const few = units.reduce((n, u) => n + stackPoints(d.content, u), 0) <= 1;
  for (const s of Object.values(d.s.supply)) {
    if (s.side !== side || s.hex !== hex || s.tried === key) continue;
    if (s.dummy) {
      delete d.s.supply[s.id];
      continue;
    }
    s.tried = key;
    const roll = die(d);
    const gone = roll + (few ? 1 : 0) <= 3;
    d.events.push({ type: "SupplyBlown", side, hex, destroyed: gone, dice: [one("blowSupply", roll, { side, ...(few ? { mods: [{ why: "fewHands", by: 1 }] } : {}), got: gone ? 1 : 0 })] });
    if (gone) delete d.s.supply[s.id];
  }
}

/** Supply units ordered to drive with a unit follow it, as far as their own CPA goes (32.33, 32.58). */
export function carrySupply(d: Draft, u: Unit, path: readonly HexId[]) {
  const { content } = d;
  for (const s of Object.values(d.s.supply)) {
    if (!s.order || !("with" in s.order) || s.order.with !== u.id || s.hex !== path[0] || s.side !== u.side) continue;
    const state = d.s as GameState;
    let cost = 0;
    for (let i = 1; i < path.length; i++) cost += stepCost(content, "vehicle", path[i - 1]!, path[i]!, state) ?? Infinity;
    const to = path[path.length - 1]!;
    if ((s.cpSpent ?? 0) + cost > content.rules.supply.convoyCpa || s.flown || !supplyRoom(content, state, s.side, to) || !startEngines(d, s)) {
      delete s.order;
      continue;
    }
    d.events.push({ type: "SupplyMoved", supplyId: s.id, side: s.side, from: s.hex, to, byRail: false });
    s.hex = to;
    s.cpSpent = (s.cpSpent ?? 0) + cost;
  }
}

/** The first move of the Stage takes motorization points, and a real supply unit a Fuel Point of its own (32.24, 32.32). */
export function startEngines(d: Draft, s: Mut<SupplyUnit>): boolean {
  if (s.moved) return true;
  if (freePoints(d.content, d.s as GameState, s.side) < truckCost(d.content, s)) return false;
  if (!s.dummy) {
    const from = [s, ...Object.values(d.s.supply).filter((x) => x.side === s.side && x.hex === s.hex && x !== s && isRegular(x))].find((x) => x.fuel >= 1);
    if (!from) return false;
    from.fuel -= 1;
    if (from.depot) afterUse(d, from);
  }
  s.moved = true;
  return true;
}

/** An enemy combat unit has come up to supply units alone in their hex: with free trucks they may drive off, unless he is too fast (32.58). */
export function supplyFlees(d: Draft, mover: Unit) {
  if (d.s.logistics || !isCombatUnit(d.content, mover) || unitCpa(d.content, mover) >= 35) return;
  const { content } = d;
  for (const s of Object.values(d.s.supply)) {
    const state = d.s as GameState;
    if (s.side === mover.side || s.moved || s.flown || s.depot || hexDistance(s.hex, mover.hex) !== 1) continue;
    if (freePoints(content, state, s.side) < truckCost(content, s)) continue;
    const ways = driveArea(content, state, s.side, s.hex).cost;
    const options = [...ways.keys()].filter((h) => h === s.hex || (supplyRoom(content, state, s.side, h) && hexDistance(h, mover.hex) > 1));
    if (options.length < 2) continue;
    const guarded = Object.values(state.units).some((u) => u.side === s.side && u.hex === s.hex && isCombatUnit(content, u));
    const foes = enemyCombatHexes(content, state, s.side);
    const near = (h: HexId) => Math.min(...[...foes].map((f) => hexDistance(f, h)));
    options.sort((a, b) => Number(b === s.hex) - Number(a === s.hex) || near(b) - near(a) || ways.get(a)! - ways.get(b)! || a.localeCompare(b));
    const list = options.slice(0, 40).map((hex) => ({ hex }));
    const { pick } = ask(d, s.side, { ask: "pick", about: "supplyFlees", hex: s.hex, options: list, suggested: { ask: "pick", pick: guarded ? 0 : 1 } });
    const to = list[pick]!.hex;
    if (to === s.hex || !startEngines(d, s)) continue;
    d.events.push({ type: "SupplyMoved", supplyId: s.id, side: s.side, from: s.hex, to, byRail: false });
    s.hex = to;
  }
}

// ---------------------------------------------------------------- new supply

/** The die column for supply arriving in `arrive` and planned in `now` (32.44, 32.45). */
function supplyColumn(content: GameContent, side: Side, now: number, arrive: number): readonly number[] {
  const t = landing(content).availability;
  if (!t) return content.rules.supplyArrivals[side];
  if (side === "axis") return t.axis[content.rules.logistics?.naval?.levelByTurn[now] ?? ""] ?? content.rules.supplyArrivals.axis;
  return [...t.commonwealth].reverse().find((c) => c.from <= arrive)?.results ?? content.rules.supplyArrivals.commonwealth;
}

/** Start of a Game-Turn: dice for the supply units of Game-Turns to come (32.43). */
export function planSupply(d: Draft) {
  const { content } = d;
  const now = d.s.clock.turn;
  for (const side of ["axis", "commonwealth"] as const) {
    if (content.rules.supplyArrivals[side].length === 0 || content.scenario.supplySources[side].length === 0) continue;
    // Nothing is planned for the Game-Turn a scenario begins with.
    for (let t = Math.max(content.scenario.firstTurn, d.s.supplyPlanned?.[side] ?? 0) + 1; t <= Math.min(now + AHEAD[side], d.s.lastTurn); t++) {
      const col = supplyColumn(content, side, now, t);
      const roll = die(d);
      const units = col[Math.min(col.length, roll) - 1] ?? 0;
      const dice = [one("supplyArrivals", roll, { side, got: units })];
      const depots = depotsDue(d, side, t, units);
      d.events.push({ type: "SupplyPlanned", side, turn: t, count: units, ...(depots > 0 ? { depots } : {}), dice });
      (d.s.supplyDue ??= []).push({ side, turn: t, units, points: 0, ...(depots > 0 ? { depots } : {}) });
      d.s.supplyPlanned = { ...d.s.supplyPlanned, [side]: t };
    }
  }
}

/** With the Air Game the Axis has a depot for each supply unit, the Commonwealth so many a Game-Turn by period (47.41, 47.42). */
function depotsDue(d: Draft, side: Side, turn: number, units: number): number {
  const r = d.content.rules.supply.airGame;
  if (!r || !simpleAir(d.s)) return 0;
  if (side === "axis") return units;
  const periods = (landing(d.content).availability?.commonwealth ?? []).filter((c) => c.from <= turn).length;
  return r.commonwealthDepots[Math.min(r.commonwealthDepots.length, Math.max(1, periods)) - 1] ?? 0;
}

/** Motorization points from the replacement charts for a coming Game-Turn (32.52). */
export function addPoints(d: Draft, side: Side, turn: number, points: number) {
  const due = (d.s.supplyDue ??= []);
  const x = due.find((y) => y.side === side && y.turn === turn && !y.lanes);
  if (x) x.points += points;
  else due.push({ side, turn, units: 0, points });
}

const portOnMap = (content: GameContent, lane: LaneSetup): boolean => mapIndex(content).hexes.has(lane.port);
const stationOf = (content: GameContent, lane: LaneSetup) => content.scenario.logistics?.rear?.stations.find((s) => s.id === lane.port);
const lanesFor = (d: Draft, turn: number): LaneSetup[] =>
  openLanes(d.content, turn, d.s as GameState).filter((l) => (portOnMap(d.content, l) ? !enemyCombatHexes(d.content, d.s as GameState, "axis").has(l.port) : !!stationOf(d.content, l)));

/** Do vehicles of the Axis stand where the road from the rear enters the map, with no fuel in reach? */
function strandedAtRear(d: Draft): boolean {
  const { content } = d;
  const state = d.s as GameState;
  const edge = content.scenario.logistics?.rear?.hex;
  return Object.values(state.units).some((u) => u.side === "axis" && u.hex === edge && isCombatUnit(content, u) && fuelPerBlock(content, u) > 0 && fuelAvailable(content, state, u) < fuelPerBlock(content, u));
}

/** The Axis assigns what sails in a coming Game-Turn to its lanes (32.61, 32.62, 56.15). */
function assignLanes(d: Draft, turn: number) {
  const { content } = d;
  const due = (d.s.supplyDue ?? []).filter((x) => x.side === "axis" && x.turn === turn && !x.lanes);
  const aboard = (d.s.supplyDue ?? []).some((x) => x.side === "axis" && x.turn === turn && x.people !== undefined);
  const people = aboard ? 0 : (d.s.production?.due ?? []).filter((x) => x.side === "axis" && x.turn === turn).reduce((n, x) => n + x.points, 0);
  const units = due.reduce((n, x) => n + x.units, 0);
  const points = due.reduce((n, x) => n + x.points, 0);
  const depots = due.reduce((n, x) => n + (x.depots ?? 0), 0);
  const open = lanesFor(d, turn);
  if (open.length === 0 || units + points + depots + people === 0) return;
  const { perLane } = landing(content);
  const air = simpleAir(d.s) ? landing(content).airGame : undefined;
  const max = air?.perLane ?? perLane ?? { units: 3, points: 20 };
  const mostDepots = air?.perLane.depots ?? 0;
  // By itself: the shortest way to the front first, and three units to a lane.
  const delay = (l: LaneSetup) => stationOf(content, l)?.truckStages ?? 0;
  const order = [...open].sort((a, b) => delay(a) - delay(b) || a.id - b.id);
  let u = units;
  let p = points;
  let k = depots;
  const load = new Map<number, { lane: number; units: number; points: number; depots?: number }>();
  // Troops who came in by road and stand at the edge without fuel would wait there for ever while the ports nearer the front take everything.
  const byRoad = order.find((l) => !portOnMap(content, l));
  const kept = byRoad && strandedAtRear(d) ? Math.min(units, max.units, Math.max(1, Math.floor(units / 3))) : 0;
  u -= kept;
  for (const l of order) {
    if (l === byRoad) u += kept;
    const x = { lane: l.id, units: Math.min(u, max.units), points: Math.min(p, max.points), ...(depots > 0 ? { depots: Math.min(k, mostDepots) } : {}) };
    k -= x.depots ?? 0;
    u -= x.units;
    p -= x.points;
    load.set(l.id, x);
  }
  const suggested = { ask: "lanes" as const, load: open.map((l) => load.get(l.id)!), people: order[0]!.id };
  const plan = ask(d, "axis", { ask: "lanes", turn, units, points, ...(depots > 0 ? { depots } : {}), people, lanes: open.map((l) => l.id), max, suggested });
  // What finds no room sails with the next Game-Turn's ships.
  const left = { units: units - plan.load.reduce((n, x) => n + x.units, 0), points: points - plan.load.reduce((n, x) => n + x.points, 0), depots: depots - plan.load.reduce((n, x) => n + (x.depots ?? 0), 0) };
  d.s.supplyDue = d.s.supplyDue?.filter((x) => !due.includes(x)) ?? [];
  d.s.supplyDue.push({ side: "axis", turn, units: units - left.units, points: points - left.points, ...(depots > 0 ? { depots: depots - left.depots } : {}), lanes: plan.load.filter((x) => x.units + x.points + (x.depots ?? 0) > 0).map((x) => ({ ...x })), ...(people > 0 ? { people: plan.people } : {}) });
  if (left.units + left.points + left.depots > 0 && turn < d.s.lastTurn) {
    const next = d.s.supplyDue.find((x) => x.side === "axis" && x.turn === turn + 1 && !x.lanes);
    if (next) {
      next.units += left.units;
      next.points += left.points;
      if (left.depots > 0) next.depots = (next.depots ?? 0) + left.depots;
    } else d.s.supplyDue.push({ side: "axis", turn: turn + 1, units: left.units, points: left.points, ...(left.depots > 0 ? { depots: left.depots } : {}) });
  }
}

/** What a lane loses of its load: up to a tenth hits only trucks and replacements, more hits everything, and at least one of each (32.65). */
export function laneLoss(n: number, percent: number, what: "units" | "points" | "people"): number {
  if (n <= 0 || percent <= 0) return 0;
  const share = (n * percent) / 100;
  if (percent <= 10) return what === "units" ? 0 : what === "points" ? Math.floor(share + 1e-9) : Math.min(n, Math.ceil(share - 1e-9));
  return Math.min(n, Math.max(1, Math.floor(share + 1e-9)));
}

/**
 * With the Air Game (47.65): a tenth hits only trucks and replacements; more hits supply units too, at least one, but
 * depots only from three tenths on, when units and depots are counted together, and then after the other units.
 */
export function convoyLoss(load: { readonly units: number; readonly points: number; readonly depots: number }, percent: number): { units: number; points: number; depots: number } {
  const share = (n: number) => Math.floor((n * percent) / 100 + 1e-9);
  const points = Math.min(load.points, share(load.points));
  if (percent < 20) return { units: 0, points, depots: 0 };
  const all = load.units + load.depots;
  const lost = percent < 30 ? Math.min(load.units, Math.max(1, share(load.units))) : Math.min(all, Math.max(1, share(all)));
  const units = Math.min(load.units, lost);
  return { units, points, depots: lost - units };
}

/** Replacement points in a bombed convoy: the share is lost of each nation's tanks, guns and men, the cheapest first (32.65). */
export function sinkPeople(d: Draft, turn: number, lane: LaneSetup, percent: number) {
  const prod = d.s.production;
  if (!prod) return;
  const aboard = prod.due.filter((x) => x.side === "axis" && x.turn === turn && !x.truck);
  const groups = new Map<string, typeof aboard>();
  for (const x of aboard) {
    const t = d.content.elementTypes[x.type ?? ""];
    const key = `${t?.nation ?? ""}|${t?.kind ?? ""}`;
    groups.set(key, [...(groups.get(key) ?? []), x]);
  }
  for (const list of groups.values()) {
    let lose = laneLoss(list.reduce((n, x) => n + x.points, 0), percent, "people");
    for (const x of list.sort((a, b) => a.tons / a.points - b.tons / b.points)) {
      const n = Math.min(lose, x.points);
      if (n <= 0) break;
      x.points -= n;
      lose -= n;
      d.events.push({ type: "ReplacementsSunk", side: "axis", lane: lane.id, label: x.label, points: n });
    }
  }
  prod.due = prod.due.filter((x) => x.points > 0);
  if (portOnMap(d.content, lane)) for (const x of prod.due) if (x.side === "axis" && x.turn === turn) x.hex = lane.port;
}

/** Naval Convoy Stage: this Game-Turn's supply comes in, and dice are thrown for those to come. */
export function supplyArrivals(d: Draft) {
  const { content } = d;
  const now = d.s.clock.turn;
  const lanes = (content.scenario.logistics?.lanes?.length ?? 0) > 0;
  if (now > content.scenario.firstTurn) {
    if (lanes) {
      assignLanes(d, now);
      sailLanes(d, now);
    }
    for (const x of (d.s.supplyDue ?? []).filter((y) => y.turn === now && !y.lanes)) if (x.side === "commonwealth" || !lanes) unload(d, x);
    d.s.supplyDue = (d.s.supplyDue ?? []).filter((x) => x.turn > now);
  }
  planSupply(d);
}

/** With the first order of a Game-Turn, once its replacements are planned: what sails in the next one gets its lanes. */
export function assignNext(d: Draft) {
  if (d.s.logistics || d.s.clock.turn >= d.s.lastTurn || !d.content.scenario.logistics?.lanes?.length) return;
  assignLanes(d, d.s.clock.turn + 1);
}

function sailLanes(d: Draft, turn: number) {
  const { content } = d;
  const plans = (d.s.supplyDue ?? []).filter((x) => x.side === "axis" && x.turn === turn && x.lanes);
  for (const plan of plans) {
    const ids = [...new Set([...plan.lanes!.map((l) => l.lane), ...(plan.people !== undefined ? [plan.people] : [])])];
    for (const id of ids) {
      const lane = content.scenario.logistics!.lanes!.find((l) => l.id === id)!;
      const load = plan.lanes!.find((l) => l.lane === id) ?? { lane: id, units: 0, points: 0 };
      const depotsAboard = load.depots ?? 0;
      const mine = plan.people === id;
      if (portOnMap(content, lane) && d.s.control[lane.port] !== "axis" && !content.scenario.supplySources.axis.includes(lane.port) || enemyCombatHexes(content, d.s as GameState, "axis").has(lane.port)) {
        // The port has fallen: the convoy never sails (56.15).
        d.events.push({ type: "NavalConvoyCancelled", side: "axis", lane: id });
        continue;
      }
      const air = simpleAir(d.s) ? landing(content).airGame : undefined;
      const hit = bombLane(d, lane, load.units * 2000 + load.points * 80 + depotsAboard * (air?.depot.coasterTons ?? 0), air ? { units: load.units, depots: depotsAboard, points: load.points, people: mine ? classesAboard(d, turn) : {} } : undefined);
      const gone = air ? convoyLoss({ units: load.units, points: load.points, depots: depotsAboard }, hit.lost) : { units: laneLoss(load.units, hit.lost, "units"), points: laneLoss(load.points, hit.lost, "points"), depots: 0 };
      const units = load.units - gone.units;
      const points = load.points - gone.points;
      const depots = depotsAboard - gone.depots;
      d.events.push({ type: "SupplyConvoySailed", side: "axis", lane: id, units: load.units, points: load.points, unitsLost: load.units - units, pointsLost: load.points - points, ...(depotsAboard > 0 ? { depots: depotsAboard, depotsLost: gone.depots } : {}), lostPercent: hit.lost, bombPoints: hit.bombs, ...(hit.dice ? { dice: hit.dice } : {}) });
      if (mine) sinkPeople(d, turn, lane, hit.lost);
      if (points > 0) setPool(d, "axis", pool(content, d.s as GameState, "axis") + points);
      if (units + depots <= 0) continue;
      const station = portOnMap(content, lane) ? undefined : stationOf(content, lane);
      if (station) (d.s.supplyRoad ??= []).push({ side: "axis", hex: content.scenario.logistics!.rear!.hex, units, ...(depots > 0 ? { depots } : {}), stages: station.supplyStages ?? station.truckStages });
      else land(d, "axis", [lane.port], units, depots);
    }
  }
}

/** Replacement points sailing in a Game-Turn, by class, as reconnaissance reports them (47.63). */
function classesAboard(d: Draft, turn: number): Partial<Record<ReplacementClass, number>> {
  const out: Partial<Record<ReplacementClass, number>> = {};
  for (const x of d.s.production?.due ?? []) {
    if (x.side !== "axis" || x.turn !== turn || x.truck) continue;
    const kind = d.content.elementTypes[x.type ?? ""]?.kind;
    const c: ReplacementClass = kind === "tank" ? "tanks" : kind === "recce" ? "cars" : kind === "gun" || kind === "antitank" || kind === "antiaircraft" ? "guns" : "infantry";
    out[c] = (out[c] ?? 0) + x.points;
  }
  return out;
}

function unload(d: Draft, x: Mut<SupplyLeg>) {
  const { content } = d;
  const { side } = x;
  if (x.points > 0) setPool(d, side, pool(content, d.s as GameState, side) + x.points);
  const enemies = enemyCombatHexes(content, d.s as GameState, side);
  const usable = content.scenario.supplySources[side].filter((h) => !enemies.has(h));
  if (usable.length === 0 || x.units + (x.depots ?? 0) <= 0) {
    d.events.push({ type: "NoSupplyArrived", side, count: x.units });
    return;
  }
  // Past the limit one unit in every few may go to the second source (32.42).
  const spill = content.rules.supply.arrivalsBeforeSpill;
  const most = usable.length > 1 && x.units > spill ? Math.floor(x.units / spill) : 0;
  const options = Array.from({ length: most + 1 }, (_, n) => ({ n }));
  const second = most > 0 ? options[ask(d, side, { ask: "pick", about: "secondPort", hex: usable[1]!, options, suggested: { ask: "pick", pick: most } }).pick]!.n : 0;
  land(d, side, [usable[0]!, ...usable.slice(1)], x.units - second, x.depots ?? 0);
  if (second > 0) land(d, side, [usable[1]!, usable[0]!], second);
}

/** The hexes of the city a hex belongs to, that one first. */
function cityHexes(content: GameContent, hex: HexId): HexId[] {
  const name = mapIndex(content).places.get(hex)?.name;
  return [hex, ...(name ? content.map.places.filter((p) => p.name === name && p.majorCity && p.hex !== hex).map((p) => p.hex) : [])];
}

/** Supply units come ashore where there is room (32.14); for every three a dummy may be made up (32.18). */
function land(d: Draft, side: Side, at: readonly HexId[], units: number, depots = 0) {
  const { content } = d;
  const enemies = enemyCombatHexes(content, d.s as GameState, side);
  const hexes = at.flatMap((h) => cityHexes(content, h)).filter((h) => !enemies.has(h));
  const placed = new Map<HexId, number>();
  let left = units;
  for (; left > 0; left--) {
    const hex = hexes.find((h) => supplyRoom(content, d.s as GameState, side, h));
    if (!hex) break;
    newSupply(d, side, hex, content.rules.supply.maxAmmo, content.rules.supply.maxFuel);
    placed.set(hex, (placed.get(hex) ?? 0) + 1);
  }
  let waiting = depots;
  for (; waiting > 0; waiting--) {
    const hex = hexes.find((h) => supplyRoom(content, d.s as GameState, side, h, true));
    if (!hex) break;
    const r = content.rules.supply.airGame!.depot;
    newSupply(d, side, hex, r.ammo, r.fuel, false, true);
    d.events.push({ type: "SupplyArrived", side, hex, count: 1, depot: true });
  }
  for (const [hex, n] of placed) d.events.push({ type: "SupplyArrived", side, hex, count: n });
  // No room: they wait on the quays.
  if (left + waiting > 0) (d.s.supplyRoad ??= []).push({ side, hex: at[0]!, units: left, ...(waiting > 0 ? { depots: waiting } : {}), stages: 1 });
  const had = d.s.supplyLanded?.[side] ?? 0;
  const now = had + units - left;
  d.s.supplyLanded = { ...(d.s.supplyLanded ?? { axis: 0, commonwealth: 0 }), [side]: now };
  for (let i = Math.floor(had / 3); i < Math.floor(now / 3); i++) {
    const hex = hexes.find((h) => supplyRoom(content, d.s as GameState, side, h));
    if (hex) newSupply(d, side, hex, 0, 0, true);
  }
}

/** Start of a Stage: supply on its way from beyond the map comes nearer; trucks and tries are fresh. */
export function supplyStage(d: Draft) {
  for (const s of Object.values(d.s.supply)) {
    delete s.moved;
    delete s.cpSpent;
    delete s.tried;
    if (s.order && "with" in s.order && !d.s.units[s.order.with]) delete s.order;
  }
  const road = d.s.supplyRoad;
  if (!road || road.length === 0) return;
  d.s.supplyRoad = [];
  for (const r of road) {
    if (r.stages > 1) d.s.supplyRoad.push({ ...r, stages: r.stages - 1 });
    else if (enemyCombatHexes(d.content, d.s as GameState, r.side).has(r.hex)) d.s.supplyRoad.push({ ...r });
    else land(d, r.side, [r.hex], r.units, r.depots);
  }
}
