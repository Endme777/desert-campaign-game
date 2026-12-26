/**
 * The Logistics Game (48-57), played instead of abstract supply units when
 * the game is started with it.
 *
 * Supplies are counted in points of ammunition, fuel, stores and water.
 * They sit in supply dumps, on a unit's own first-line trucks, and on
 * convoys of second- and third-line trucks. A unit uses only what is in its
 * own hex:
 * - fuel: its vehicles and trucks burn their rate for each 5 CP moved, or
 *   part of it (49.13), from the hex it starts the move in and then
 *   from its own tanks (49.16);
 * - ammunition: each TOE point carries enough to fire once; after that it
 *   needs ammunition in the hex (50.0);
 * - water: each Operations Stage for its infantry, and for its vehicles and
 *   trucks once they move (52.4); wells in towns, oases and major cities
 *   give water (52.1);
 * - stores: each Game-Turn (51.1).
 * Fuel and water in dumps and on trucks evaporate each Game-Turn and in hot
 * weather (49.3, 29.34).
 *
 * Choices a player would make that the computer makes here:
 * - in the Supply Distribution Segment every unit refills its tanks, its own
 *   ammunition and its first-line trucks from dumps in its hex;
 * - units short of stores go on half rations when that is enough (51.23);
 * - units short of water draw it from a well in their hex.
 */
import { carriesItsOwn } from "./commandos.js";
import type { GameContent, HoldReadiness, LogisticsRules, Side, Supplies, SupplyKind, Trucks, TruckType } from "./content.js";
import { SIDES } from "./content.js";
import type { Draft, Mut } from "./draft.js";
import type { DiceThrow } from "./dice.js";
import { one } from "./dice.js";
import { die } from "./draft.js";
import type { HexId } from "./hex.js";
import { hexDistance, neighbourIds } from "./hex.js";
import { mapIndex } from "./map-index.js";
import { railWater } from "./works.js";
import type { Dump, GameState, LogisticsState, Unit, UnitLogistics } from "./state.js";
import { rememberLost } from "./rebuild.js";
import { reduceToHeadquarters, strikeLostBattalions } from "./headquarters.js";
import { awaitsVehicles, bareHeadquarters, elementType, footToe, isCombatUnit, isFootElement, isMotorized, unitCpa } from "./units.js";

export const KINDS: readonly SupplyKind[] = ["ammo", "fuel", "stores", "water"];
export const TRUCK_TYPES: readonly TruckType[] = ["light", "medium", "heavy"];
export const NO_SUPPLIES: Supplies = { ammo: 0, fuel: 0, stores: 0, water: 0 };

type MUnit = Mut<Unit>;

/** Kept to hundredths, so fractions of fuel do not pile up rounding noise. */
function r2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function inLogistics(state: Pick<GameState, "logistics">): boolean {
  return state.logistics !== undefined;
}

function rulesOf(content: GameContent): LogisticsRules {
  const r = content.rules.logistics;
  if (!r) throw new Error("This content has no Logistics Game rules");
  return r;
}

export function totalTrucks(t: Trucks): number {
  return t.light + t.medium + t.heavy;
}

// ------------------------------------------------------------ vehicles and trucks

const VEHICLE_KINDS = new Set(["tank", "gun", "antitank", "antiaircraft", "recce"]);

/** TOE points that are vehicles: they burn fuel and need water when they move. */
export function vehicleToe(content: GameContent, unit: Unit): number {
  let n = 0;
  for (const e of unit.elements) if (e.toe > 0 && VEHICLE_KINDS.has(elementType(content, e).kind)) n += e.toe;
  return n;
}

/** Fuel a TOE point of this type burns for each 5 CP (49.13). */
export function fuelRateOf(content: GameContent, type: string): number {
  const t = content.elementTypes[type]!;
  if (t.fuelRate !== undefined) return t.fuelRate;
  // Headquarters and every vehicle burn fuel (49.12); the charts give no rate for some, so 1.
  return VEHICLE_KINDS.has(t.kind) || t.kind === "hq" ? 1 : 0;
}

/** Fuel the unit burns for each 5 CP it moves: its vehicles, and every truck it has with it. */
export function fuelRate(content: GameContent, unit: Unit): number {
  if (unit.dismounted) return 0;
  const r = rulesOf(content);
  let rate = 0;
  for (const e of unit.elements) if (e.toe > 0) rate += e.toe * fuelRateOf(content, e.type);
  for (const t of TRUCK_TYPES) rate += unit.trucks[t] * r.trucks[t].fuelFactor;
  return r2(rate);
}

/** Fuel for moving from `fromCp` to `toCp` CP this Stage: the rate for each 5 CP or fraction of 5 (49.13). */
export function fuelFor(content: GameContent, rate: number, fromCp: number, toCp: number): number {
  const block = rulesOf(content).fuelBlockCp;
  const burnt = (cp: number) => (cp <= 0 ? 0 : rate * Math.ceil(cp / block - 1e-9));
  return r2(burnt(toCp) - burnt(fromCp));
}

/** Vehicles that stay behind keep their share of the unit's fuel in their tanks (49.17); taken from the unit. */
export function fuelLeftIn(content: GameContent, unit: Mut<Unit>, type: string, toe: number): number {
  const log = unit.log;
  if (!log || log.fuel <= 0) return 0;
  const full = fuelCapacity(content, unit as Unit);
  if (full <= 0) return 0;
  const truck = TRUCK_TYPES.find((t) => type === `truck.${t}`);
  const share = truck ? rulesOf(content).trucks[truck].fuelCapacity : (fuelRateOf(content, type) * (content.elementTypes[type]?.cpa ?? 0)) / rulesOf(content).fuelBlockCp;
  const n = r2(Math.min(log.fuel, (log.fuel * share * toe) / full));
  log.fuel = r2(log.fuel - n);
  return n;
}

/** What the unit's tanks hold when full: enough to spend its whole CPA moving (49.14). */
export function fuelCapacity(content: GameContent, unit: Unit): number {
  const r = rulesOf(content);
  const block = r.fuelBlockCp;
  let cap = 0;
  for (const e of unit.elements) {
    if (e.toe <= 0) continue;
    const t = elementType(content, e);
    cap += (e.toe * fuelRateOf(content, e.type) * t.cpa) / block;
  }
  for (const t of TRUCK_TYPES) cap += unit.trucks[t] * r.trucks[t].fuelCapacity;
  return r2(cap);
}

/** Trucks left after lifting the unit's infantry: these carry its supplies. */
export function cargoTrucks(content: GameContent, unit: Unit): Trucks {
  const r = rulesOf(content);
  let need = isMotorized(content, unit) && !unit.dismounted ? footToe(content, unit) : 0;
  const t = { ...unit.trucks };
  for (const type of ["medium", "heavy", "light"] as const) {
    const per = r.trucks[type].infantry;
    if (per <= 0 || need <= 0) continue;
    const use = Math.min(t[type], Math.ceil(need / per));
    t[type] -= use;
    need = Math.max(0, need - use * per);
  }
  return t;
}

/**
 * Room left on these trucks for more of `kind`. A Truck Point may carry part
 * loads of several kinds, so the trucks' load is the sum of each kind's share
 * of what they could carry of it.
 */
export function room(content: GameContent, trucks: Trucks, cargo: Supplies, kind: SupplyKind): number {
  const used = loadFraction(content, trucks, cargo);
  // Also when all the trucks are needed for the troops and there is still something aboard: the load is then beyond measure.
  if (used >= 1) return 0;
  return Math.max(0, Math.floor((1 - used) * truckCapacity(content, trucks, kind) * 100 + 1e-6) / 100);
}

/** What these trucks can carry of one kind, loaded with nothing else. */
export function truckCapacity(content: GameContent, trucks: Trucks, kind: SupplyKind): number {
  const r = rulesOf(content);
  return TRUCK_TYPES.reduce((n, t) => n + trucks[t] * r.trucks[t].capacity[kind], 0);
}

/** How full the trucks are: 1 when fully loaded. */
export function loadFraction(content: GameContent, trucks: Trucks, cargo: Supplies): number {
  let used = 0;
  for (const k of KINDS) {
    if (cargo[k] <= 0) continue;
    const c = truckCapacity(content, trucks, k);
    used += c > 0 ? cargo[k] / c : Infinity;
  }
  return used;
}

// ------------------------------------------------------------ dumps and sources

/** Hexes where a side has any amount of every supply (57). */
function unlimitedAt(content: GameContent, side: Side, hex: HexId): boolean {
  return content.scenario.logistics?.unlimited?.[side]?.includes(hex) ?? false;
}

/** Water without limit: wells in major cities and oases (52.13, 54.12), and for the Commonwealth any railroad hex (52.22, 52.23). */
export function freeWater(content: GameContent, side: Side, hex: HexId, state?: GameState): boolean {
  if (wellAt(content, hex) === "unlimited") return true;
  if (side === "commonwealth" && railWater(content, state?.works).has(hex)) return true;
  return state !== undefined && pipedHexes(content, state, side).has(hex);
}

/**
 * Hexes a side's water pipelines bring water to (52.2): pipelines joined,
 * hex by hex, to a well in a major city the side holds or, for the
 * Commonwealth, to a railroad hex.
 */
export function pipedHexes(content: GameContent, state: GameState, side: Side): Set<HexId> {
  const own = new Set((state.logistics?.pipelines ?? []).filter((x) => x.side === side).map((x) => x.hex));
  const out = new Set<HexId>();
  if (own.size === 0) return out;
  const enemyIn = new Set(Object.values(state.units).filter((u) => u.side !== side).map((u) => u.hex));
  const source = (h: HexId) => (mapIndex(content).places.get(h)?.majorCity === true || (side === "commonwealth" && railWater(content, state.works).has(h))) && !enemyIn.has(h);
  const queue = [...own].filter((h) => neighbourIds(h).some(source) || source(h));
  for (const h of queue) out.add(h);
  while (queue.length > 0) {
    const h = queue.pop()!;
    for (const n of neighbourIds(h)) {
      if (!own.has(n) || out.has(n)) continue;
      out.add(n);
      queue.push(n);
    }
  }
  return out;
}

/** Can a pipeline be laid here: next to a source of water or a pipeline that carries it (52.21, 52.22)? */
export function pipelineCanReach(content: GameContent, state: GameState, side: Side, hex: HexId): boolean {
  const piped = pipedHexes(content, state, side);
  const source = (h: HexId) => mapIndex(content).places.get(h)?.majorCity === true || (side === "commonwealth" && railWater(content, state.works).has(h));
  if (piped.has(hex) || source(hex)) return false;
  return neighbourIds(hex).some((n) => piped.has(n) || source(n));
}

/** Most of each kind a dump here may hold; null in a major city (54.12). */
export function dumpLimit(content: GameContent, hex: HexId): Supplies | null {
  const place = mapIndex(content).places.get(hex);
  if (place?.majorCity) return null;
  const r = rulesOf(content);
  const well = wellAt(content, hex);
  return well === "unlimited" || well === "town" ? r.dumpCapacity.village : r.dumpCapacity.other;
}

function friendlyDumps(state: GameState, side: Side, hex: HexId): Dump[] {
  return (state.logistics?.dumps ?? []).filter((x) => x.hex === hex && x.side === side && !x.dummy);
}

/** Supplies a side can use in a hex, the unit's own first: dumps and first-line trucks (not convoys, 49.16, 50.15). */
export function availableAt(content: GameContent, state: GameState, side: Side, hex: HexId, kind: SupplyKind): number {
  if (unlimitedAt(content, side, hex) || (kind === "water" && freeWater(content, side, hex, state))) return Infinity;
  let n = 0;
  for (const x of friendlyDumps(state, side, hex)) n += x[kind];
  for (const u of Object.values(state.units)) if (u.side === side && u.hex === hex && u.log) n += u.log.cargo[kind];
  return r2(n);
}

/** Take up to `amount` from the hex, dumps first, then the unit's own trucks, then other units'. Returns what was taken. */
export function takeAt(d: Draft, side: Side, hex: HexId, kind: SupplyKind, amount: number, unitId?: string): number {
  if (amount <= 0) return 0;
  if (unlimitedAt(d.content, side, hex) || (kind === "water" && freeWater(d.content, side, hex, d.s as GameState))) return amount;
  let left = amount;
  for (const x of d.s.logistics?.dumps ?? []) {
    if (left <= 0) break;
    if (x.hex !== hex || x.side !== side || x.dummy) continue;
    const t = Math.min(x[kind], left);
    x[kind] = r2(x[kind] - t);
    left = r2(left - t);
  }
  const units = Object.values(d.s.units).filter((u) => u.side === side && u.hex === hex && u.log);
  units.sort((a, b) => (a.id === unitId ? -1 : b.id === unitId ? 1 : a.id.localeCompare(b.id)));
  for (const u of units) {
    if (left <= 0) break;
    const t = Math.min(u.log!.cargo[kind], left);
    u.log!.cargo[kind] = r2(u.log!.cargo[kind] - t);
    left = r2(left - t);
  }
  return r2(amount - left);
}

/** Is the hex a dump by itself, without anybody building one: a major city (54.11) or an air facility (36.17, 59.52)? */
function builtInDump(content: GameContent, state: GameState, hex: HexId): boolean {
  return mapIndex(content).places.get(hex)?.majorCity === true || (state.air?.facilities ?? []).some((f) => f.hex === hex);
}

/**
 * Put supplies into the dump in the hex; what does not fit is returned. Without a dump, trucks can leave only a little
 * lying about (24.9, 54.13); ships, trains and planes, and engineers clearing up, make a dump of what they bring.
 */
export function putInDump(d: Draft, side: Side, hex: HexId, supplies: Supplies, byTruck = false): Supplies {
  const logi = d.s.logistics!;
  let dump = logi.dumps.find((x) => x.hex === hex && x.side === side && !x.dummy);
  if (!dump) {
    dump = { id: `dp${d.s.nextId++}`, side, hex, ammo: 0, fuel: 0, stores: 0, water: 0, dummy: false };
    if (byTruck && rulesOf(d.content).dumpCapacity.none && !builtInDump(d.content, d.s as GameState, hex)) dump.loose = true;
    logi.dumps.push(dump);
  } else if (!byTruck || builtInDump(d.content, d.s as GameState, hex)) delete dump.loose;
  const limit = dump.loose ? rulesOf(d.content).dumpCapacity.none! : dumpLimit(d.content, hex);
  const over = { ...NO_SUPPLIES } as Mut<Supplies>;
  for (const k of KINDS) {
    const fits = limit ? Math.max(0, Math.min(supplies[k], limit[k] - dump[k])) : supplies[k];
    dump[k] = r2(dump[k] + fits);
    over[k] = r2(supplies[k] - fits);
  }
  return over;
}

/** What planes brought goes into the dumps and can be used from now on (42.35). */
export function storeLanded(d: Draft, which: (x: { readonly side: Side; readonly hex: HexId }) => boolean = () => true) {
  const logi = d.s.logistics!;
  if (!logi.landed) return;
  for (const { side, hex, ...supplies } of logi.landed.filter(which)) putInDump(d, side, hex, supplies);
  logi.landed = logi.landed.filter((x) => !which(x));
  if (logi.landed.length === 0) delete logi.landed;
}

/** Dumps entered by an enemy combat unit change hands; dummies vanish (54.12, 50.16, 51.16). */
export function captureDumpsAt(d: Draft, hex: HexId, by: Side) {
  const logi = d.s.logistics;
  if (!logi) return;
  storeLanded(d, (x) => x.hex === hex && x.side !== by);
  const share = rulesOf(d.content).captureShare;
  logi.dumps = logi.dumps.filter((x) => !(x.hex === hex && x.side !== by && x.dummy));
  for (const x of logi.dumps) {
    if (x.hex !== hex || x.side === by) continue;
    x.side = by;
    x.captured = d.s.clock.turn * 10 + d.s.clock.stage;
    x.ammo = Math.min(x.ammo, Math.ceil(x.ammo * share.ammo - 1e-9));
    x.stores = Math.floor(x.stores * share.stores + 1e-9);
    d.events.push({ type: "DumpCaptured", dumpId: x.id, by, hex });
  }
}

/** Remove dumps that hold nothing. */
function sweepDumps(d: Draft) {
  const logi = d.s.logistics;
  // A dump that was built stays when it is empty; where none need building, only stocks count.
  if (!logi || rulesOf(d.content).dumpCapacity.none) return;
  logi.dumps = logi.dumps.filter((x) => x.dummy || KINDS.some((k) => x[k] > 0) || mapIndex(d.content).places.get(x.hex)?.majorCity);
}

// ------------------------------------------------------------ fuel

/** CP of movement the unit can still pay for: fuel in its start hex (before it moves this segment) and in its tanks. */
export function fuelLimitedBudget(content: GameContent, state: GameState, unit: Unit, budget: number): number {
  const rate = fuelRate(content, unit);
  if (rate <= 0 || budget <= 0) return budget;
  const tank = unit.log?.fuel ?? 0;
  const here = unit.movedThisSegment ? 0 : availableAt(content, state, unit.side, unit.hex, "fuel");
  const have = tank + here;
  if (have === Infinity) return budget;
  let x = budget;
  while (x > 0 && fuelFor(content, rate, unit.fuelPaidTo, unit.fuelPaidTo + x) > have + 1e-9) x -= 0.5;
  return Math.max(0, x);
}

/** Pay the fuel for `cost` CP of movement; false (paying nothing) when there is not enough. Fuel for `ahead` more CP goes into the tanks. */
export function payMoveFuel(d: Draft, unit: MUnit, cost: number, ahead = 0): boolean {
  const rate = fuelRate(d.content, unit as Unit);
  const need = fuelFor(d.content, rate, unit.fuelPaidTo, unit.fuelPaidTo + cost);
  if (need > 0) {
    const log = unit.log!;
    const here = unit.movedThisSegment ? 0 : availableAt(d.content, d.s as GameState, unit.side, unit.hex, "fuel");
    if (Math.min(here, need) + log.fuel < need - 1e-9) return false;
    const got = unit.movedThisSegment ? 0 : takeAt(d, unit.side, unit.hex, "fuel", need, unit.id);
    log.fuel = r2(log.fuel - (need - got));
    d.events.push({ type: "FuelDrawn", unitId: unit.id, fuel: need });
  }
  if (ahead > 0 && unit.log && !unit.movedThisSegment) {
    const more = fuelFor(d.content, rate, unit.fuelPaidTo + cost, unit.fuelPaidTo + cost + ahead) - unit.log.fuel;
    const fill = Math.min(more, fuelCapacity(d.content, unit as Unit) - unit.log.fuel);
    if (fill > 0) unit.log.fuel = r2(unit.log.fuel + takeAt(d, unit.side, unit.hex, "fuel", fill, unit.id));
  }
  unit.fuelPaidTo += cost;
  return true;
}

/** Water the unit's vehicles and trucks still need this Stage (52.42). */
function vehicleWaterNeed(content: GameContent, state: GameState, unit: Unit): number {
  if (!unit.log || unit.log.vehiclesWatered) return 0;
  const r = rulesOf(content);
  return (vehicleToe(content, unit) + totalTrucks(unit.trucks)) * r.water.vehicleToe * hotFactor(state, r);
}

/**
 * Water for vehicles and trucks the first time they move in a Stage; without it they may not move (52.42, 52.51).
 * Short of water they draw on the well in the hex, 1 CP a draw, until they have enough or the well gives no more
 * (52.13). A well the enemy secretly made useless is found out this way, and the CP is gone (52.14, 52.16).
 */
export function waterVehicles(d: Draft, unit: MUnit): boolean {
  const log = unit.log!;
  if (log.vehiclesWatered) return true;
  const state = d.s as GameState;
  const need = vehicleWaterNeed(d.content, state, unit as Unit);
  if (need > 0) {
    const here = availableAt(d.content, state, unit.side, unit.hex, "water");
    let drawn = 0;
    const cpa = unitCpa(d.content, unit as Unit);
    const over = Math.max(0, unit.cpSpent - cpa);
    while (here + drawn < need && wellHopeful(d.content, state, unit.side, unit.hex)) drawn += drawWell(d, unit);
    // A draw beyond the CPA costs cohesion like any other CP (6.21).
    unit.cohesion -= Math.max(0, unit.cpSpent - cpa) - over;
    const enough = here + drawn >= need;
    const used = enough ? Math.max(0, need - here) : 0;
    if (enough) takeAt(d, unit.side, unit.hex, "water", need, unit.id);
    // What the well gave beyond that goes onto the unit's trucks (52.45).
    const rest = drawn - used;
    if (rest > 0) log.cargo.water = r2(log.cargo.water + Math.min(rest, room(d.content, cargoTrucks(d.content, unit as Unit), log.cargo, "water")));
    if (!enough) return false;
  }
  log.vehiclesWatered = true;
  return true;
}

/**
 * Can the unit's vehicles have their water for this Stage, if they have not had it yet, as far as their side knows? A
 * well the enemy secretly drew dry or poisoned counts until somebody tries it (52.14, 52.16).
 */
export function vehiclesCanDrink(content: GameContent, state: GameState, unit: Unit): boolean {
  const need = vehicleWaterNeed(content, state, unit);
  return need <= 0 || wellHopeful(content, state, unit.side, unit.hex) || availableAt(content, state, unit.side, unit.hex, "water") >= need;
}

/** CP the unit pays at the well in its hex before its vehicles can move: one draw, if there is not water enough at hand (52.13). */
export function wellCp(content: GameContent, state: GameState, unit: Unit): number {
  const need = vehicleWaterNeed(content, state, unit);
  return need > 0 && availableAt(content, state, unit.side, unit.hex, "water") < need && wellHopeful(content, state, unit.side, unit.hex) ? rulesOf(content).water.drawCp : 0;
}

/** Is the unit held to its CPA for lack of water, food or pasta (51.23, 52.52, 52.6)? */
export function heldToCpa(unit: Unit): boolean {
  const log = unit.log;
  return !!log && (log.dryStages > 0 || log.noPasta !== undefined || log.halfRations === true);
}

/** May not enter an enemy zone of control: on half rations (51.23). */
export function keepsOutOfZoc(unit: Unit): boolean {
  return unit.log?.halfRations === true;
}

/** May not make offensive close assaults: infantry without water (52.52). */
export function cannotAssault(unit: Unit): boolean {
  return (unit.log?.dryStages ?? 0) > 0;
}

/**
 * Share of its close assault strength a unit has with troops, or vehicles and guns, that are without water: half when
 * it defends, and vehicles nothing when it attacks (52.51, 52.52).
 */
export function waterFactor(content: GameContent, state: GameState, unit: Unit, type: string, attacking: boolean): number {
  if (!unit.log) return 1;
  if (!VEHICLE_KINDS.has(content.elementTypes[type]?.kind ?? "")) return attacking || unit.log.dryStages === 0 ? 1 : 0.5;
  return vehiclesCanDrink(content, state, unit) ? 1 : attacking ? 0 : 0.5;
}

/** Has the unit nothing to assault with but vehicles and guns that are without water (52.51)? */
export function vehiclesTooDry(content: GameContent, state: GameState, unit: Unit): boolean {
  if (!unit.log || vehiclesCanDrink(content, state, unit)) return false;
  return !unit.elements.some((e) => e.toe > 0 && elementType(content, e).assaultOffense > 0 && !VEHICLE_KINDS.has(elementType(content, e).kind));
}

// ------------------------------------------------------------ ammunition

/** Ammunition the unit uses for one barrage, or one close assault (50.2). */
export function ammoFor(content: GameContent, unit: Unit, use: "barrage" | "assault", enemyArmor = true): number {
  const a = rulesOf(content).ammo;
  let n = 0;
  for (const e of unit.elements) {
    if (e.toe <= 0) continue;
    const t = elementType(content, e);
    if (t.kind === "hq") continue;
    if (use === "barrage") {
      if (t.barrage > 0 || t.seaBarrage) n += e.toe * a.barrage;
      continue;
    }
    if ((t.kind === "tank" || t.kind === "antitank") && t.antiArmor > 0 && enemyArmor) n += e.toe * a.antiArmor;
    else if (isFootElement(content, e) && t.kind === "infantry" && t.barrage <= 0 && t.antiArmor <= 0) n += e.toe * a.infantryAssault;
    else n += e.toe * a.heavyAssault;
  }
  return n;
}

/** Has the unit no ammunition at all, on it or in its hex? It then has no zone of control (50.12). */
export function outOfAmmo(content: GameContent, state: GameState, unit: Unit): boolean {
  return !!unit.log && !carriesItsOwn(content, state, unit) && unit.log.ammo <= 0 && isCombatUnit(content, unit) && availableAt(content, state, unit.side, unit.hex, "ammo") <= 0;
}

/** Ammunition the TOE points carry themselves: one firing's worth (50.0). */
export function ammoCapacity(content: GameContent, unit: Unit): number {
  return Math.max(ammoFor(content, unit, "barrage"), ammoFor(content, unit, "assault"));
}

/** Spend up to `amount` ammunition: first what the TOE points carry, then at most `fromHex` of what is in the hex. Says how much it was. */
export function spendAmmo(d: Draft, unit: MUnit, amount: number, fromHex = Infinity): number {
  if (amount <= 0) return 0;
  const log = unit.log!;
  const onboard = Math.min(log.ammo, amount);
  const here = Math.min(amount - onboard, fromHex, availableAt(d.content, d.s as GameState, unit.side, unit.hex, "ammo"));
  log.ammo = r2(log.ammo - onboard);
  if (here > 0) takeAt(d, unit.side, unit.hex, "ammo", here, unit.id);
  return onboard + Math.max(0, here);
}

/**
 * How much each unit may take from the ammunition in its hex when all want `needs`: with too little for everybody, each
 * the same part of what it lacks. `keep` points stay in every hex.
 */
export function shareAmmo(content: GameContent, state: GameState, needs: ReadonlyMap<string, number>, keep: (hex: HexId) => number = () => 0): Map<string, number> {
  const lack = (id: string) => Math.max(0, needs.get(id)! - (state.units[id]!.log?.ammo ?? 0));
  const wanted = new Map<HexId, number>();
  for (const id of needs.keys()) wanted.set(state.units[id]!.hex, (wanted.get(state.units[id]!.hex) ?? 0) + lack(id));
  const out = new Map<string, number>();
  for (const id of needs.keys()) {
    const u = state.units[id]!;
    const pool = Math.max(0, availableAt(content, state, u.side, u.hex, "ammo") - keep(u.hex));
    const all = wanted.get(u.hex)!;
    out.set(id, all > pool ? (lack(id) * pool) / all : lack(id));
  }
  return out;
}

// ------------------------------------------------------------ water and wells

function hotFactor(state: GameState, r: LogisticsRules): number {
  return state.weather?.kind === "hot" ? r.water.hotFactor : 1;
}

/** Kind of well in a hex (52.11): any amount in a major city or oasis, a die roll in a town or village, a poorer one at a bir. */
export function wellAt(content: GameContent, hex: HexId): "unlimited" | "town" | "bir" | null {
  const place = mapIndex(content).places.get(hex);
  const well = mapIndex(content).wells.get(hex);
  if (place?.majorCity || place?.kind === "oasis" || well === "oasis") return "unlimited";
  if (place?.kind === "town" || place?.kind === "village" || well === "village") return "town";
  return well === "bir" ? "bir" : null;
}

/** A well that is drawn on by die roll, and so can run dry or be poisoned (52.13, 52.14, 52.16). */
export function limitedWell(content: GameContent, hex: HexId): boolean {
  const well = wellAt(content, hex);
  return well !== null && well !== "unlimited";
}

/** Is the hex an oasis, which feeds and waters whoever sits in it (52.3)? */
function isOasis(content: GameContent, hex: HexId): boolean {
  return mapIndex(content).places.get(hex)?.kind === "oasis" || mapIndex(content).wells.get(hex) === "oasis";
}

/** The fewest points one draw on the well in a hex can give; 0 without a well that is drawn on by die roll. */
export function leastWellDraw(content: GameContent, hex: HexId): number {
  const well = wellAt(content, hex);
  return well === "town" || well === "bir" ? Math.min(...rulesOf(content).water[well]) : 0;
}

/** Infantry battalions and companies in the counter (52.41). */
function infantryUnits(content: GameContent, unit: Unit): number {
  let n = 0;
  for (const e of unit.elements) if (e.toe > 0 && isFootElement(content, e)) n++;
  return n;
}

/** Does this side know the well in the hex is dry: it drew it dry, or found out by trying it (52.14)? */
export function knownDry(state: GameState, side: Side, hex: HexId): boolean {
  if (!state.logistics?.depleted.includes(hex)) return false;
  const note = state.logistics.depletedBy?.find((x) => x.hex === hex);
  return !note || note.side === side || note.revealed;
}

/** Does this side know the well in the hex is poisoned: it did so itself, or found out by trying it (52.16)? */
function knownPoisoned(state: GameState, side: Side, hex: HexId): boolean {
  return (state.logistics?.poisoned ?? []).some((x) => x.hex === hex && (x.side === side || x.revealed));
}

/** Is there a well in the hex that is drawn on by die roll and is good, as far as this side knows? */
export function wellHopeful(content: GameContent, state: GameState, side: Side, hex: HexId): boolean {
  return limitedWell(content, hex) && !knownDry(state, side, hex) && !knownPoisoned(state, side, hex);
}

/** Somebody tries a well the enemy secretly drew dry or poisoned: now both sides know (52.14, 52.16). False if there was no such secret. */
export function wellFoundOut(d: Draft, side: Side, hex: HexId): boolean {
  const logi = d.s.logistics;
  const dry = logi?.depleted.includes(hex) ? logi.depletedBy?.find((x) => x.hex === hex) : undefined;
  if (dry && dry.side !== side && !dry.revealed) {
    dry.revealed = true;
    d.events.push({ type: "WellDepleted", hex, side, found: true });
    return true;
  }
  const poison = logi?.poisoned?.find((x) => x.hex === hex);
  if (poison && poison.side !== side && !poison.revealed) {
    poison.revealed = true;
    d.events.push({ type: "WellPoisoned", hex, side: poison.side, success: true });
    return true;
  }
  return false;
}

/** Something that may draw from a well: a unit, or a truck convoy (52.13, 52.45). */
interface Drawer {
  readonly id: string;
  readonly side: Side;
  readonly hex: HexId;
  cpSpent: number;
}

/** Draw water from the well in the unit's hex: 1 CP and a roll in a town, village or bir (52.13). Returns the points drawn. */
function drawWell(d: Draft, unit: Drawer): number {
  const state = d.s as GameState;
  const kind = wellAt(d.content, unit.hex);
  if (!kind) return 0;
  if (state.logistics!.depleted.includes(unit.hex) || state.logistics!.poisoned?.some((x) => x.hex === unit.hex)) {
    // Only the side that did it knows; the enemy finds out by trying the well, after paying the CP (52.14, 52.16).
    if (wellFoundOut(d, unit.side, unit.hex)) unit.cpSpent += rulesOf(d.content).water.drawCp;
    return 0;
  }
  if (kind === "unlimited") return Infinity;
  const w = rulesOf(d.content).water;
  unit.cpSpent += w.drawCp;
  const roll = die(d);
  const got = w[kind][roll - 1] ?? 0;
  d.events.push({ type: "WellDrawn", unitId: unit.id, side: unit.side, hex: unit.hex, water: got, dice: [one("wellDraw", roll, { side: unit.side, got })] });
  if ((kind === "bir" ? w.birDepleteRolls : w.townDepleteRolls).includes(roll)) {
    const second = die(d);
    const dry = second === w.depleteRoll;
    const dice: DiceThrow[] = [one("wellDry", second, { side: unit.side, wins: [w.depleteRoll], got: dry })];
    if (dry) {
      d.s.logistics!.depleted.push(unit.hex);
      d.s.logistics!.depletedBy = [...(d.s.logistics!.depletedBy ?? []).filter((x) => x.hex !== unit.hex), { hex: unit.hex, side: unit.side, revealed: false }];
      d.events.push({ type: "WellDepleted", hex: unit.hex, side: unit.side, dice });
    } else {
      const drawn = d.events[d.events.length - 1]!;
      d.events[d.events.length - 1] = { ...drawn, dice: [...drawn.dice!, ...dice] };
    }
  }
  return got;
}

/**
 * A truck convoy fills up at the town well or bir in its hex: 1 CP and a roll,
 * as for a unit (52.13), keeping what its trucks can carry (52.45). A reading:
 * the rules do not say outright that a convoy may draw. Returns the points kept.
 */
export function convoyDrawWell(d: Draft, c: Drawer & { readonly trucks: Trucks; cargo: Mut<Supplies> }): number {
  if (!limitedWell(d.content, c.hex)) return 0;
  const space = room(d.content, c.trucks, c.cargo, "water");
  if (space <= 0) return 0;
  const kept = Math.min(drawWell(d, c), space);
  c.cargo.water = r2(c.cargo.water + kept);
  return kept;
}

/** Water Distribution Segment: infantry drink; those without water suffer (52.41, 52.5). */
export function distributeWater(d: Draft) {
  const r = rulesOf(d.content);
  const factor = hotFactor(d.s as GameState, r);
  for (const u of Object.values(d.s.units)) {
    const log = u.log;
    if (!log) continue;
    log.vehiclesWatered = false;
    const need = infantryUnits(d.content, u as Unit) * r.water.infantryUnit * factor;
    if (need <= 0 || carriesItsOwn(d.content, d.s as GameState, u as Unit)) {
      log.dryStages = 0;
      continue;
    }
    let got = takeAt(d, u.side, u.hex, "water", need, u.id);
    if (got < need) got = r2(got + takeOffTrucks(d, u.side, u.hex, "water", need - got));
    if (got < need) {
      const well = drawWell(d, u);
      const used = Math.min(well, need - got);
      got += used;
      // What the well gave beyond today's needs goes onto the unit's trucks.
      if (Number.isFinite(well) && well > used) log.cargo.water = r2(log.cargo.water + Math.min(well - used, room(d.content, cargoTrucks(d.content, u as Unit), log.cargo, "water")));
    }
    if (got >= need - 1e-9) {
      log.dryStages = 0;
      continue;
    }
    log.dryStages += 1;
    d.events.push({ type: "NoWater", unitId: u.id, stages: log.dryStages });
    // Each Stage after the first without water costs every infantry unit a TOE point (52.53).
    if (log.dryStages >= 2) {
      let lost = 0;
      for (const e of u.elements) {
        if (e.toe > 0 && isFootElement(d.content, e)) {
          e.toe -= 1;
          lost++;
        }
      }
      if (lost > 0) {
        d.s.totals[u.side].toeLost += lost;
        d.events.push({ type: "SupplyAttrition", unitId: u.id, toe: lost, cause: "water" });
      }
    }
  }
}

/** Units that thirst or hunger have worn down to nothing are gone. */
export function removeStarved(d: Draft) {
  for (const u of Object.values(d.s.units)) {
    if (!u.log) continue;
    if (bareHeadquarters(d.content, u as Unit)) {
      reduceToHeadquarters(d, u, "its troops were lost for lack of supplies");
      continue;
    }
    if (u.elements.some((e) => e.toe > 0)) {
      strikeLostBattalions(d, u, "lost for lack of supplies");
      continue;
    }
    // Vehicles in the workshops come back: the unit waits for them (19.62, 61.38).
    if (u.held || awaitsVehicles(d.s as GameState, u as Unit)) continue;
    d.s.totals[u.side].unitsLost += 1;
    d.events.push({ type: "UnitEliminated", unitId: u.id, name: u.name, side: u.side, reason: "lost for lack of supplies" });
    rememberLost(d, u as Unit);
    delete d.s.units[u.id];
  }
}

/** A rainstorm refills the dry wells on its map sections (52.15). */
export function rainRefillsWells(d: Draft, sections: readonly string[]) {
  const logi = d.s.logistics;
  if (!logi) return;
  logi.depleted = logi.depleted.filter((h) => !sections.includes(h.charAt(0)));
  if (logi.depletedBy) logi.depletedBy = logi.depletedBy.filter((x) => logi.depleted.includes(x.hex));
}

// ------------------------------------------------------------ stores

const LIGHT_EATERS = new Set(["hq", "engineer"]);

/** Stores the unit eats in a Game-Turn (51.11, 51.13, 51.17). */
export function storesNeed(content: GameContent, unit: Unit): number {
  const s = rulesOf(content).stores;
  const guard = content.rules.pows?.guardType;
  let n = 0;
  for (const e of unit.elements) {
    if (e.toe <= 0) continue;
    const t = elementType(content, e);
    // A headquarters or an engineer unit takes its one point as a whole (51.13).
    n += LIGHT_EATERS.has(t.kind) ? s.hqOrEngineer : e.toe * (e.type === guard ? s.guard : s.perToe);
  }
  return n;
}

/** Italian battalions in the counter: each needs its pasta water with its stores (52.6). */
function italianBattalions(content: GameContent, unit: Unit): number {
  if (unit.nation !== "italian") return 0;
  let n = 0;
  for (const e of unit.elements) if (e.toe > 0 && elementType(content, e).kind !== "hq" && (elementType(content, e).size ?? "battalion") === "battalion") n++;
  return n;
}

/** Stores Expenditure Stage: prisoners first, then every unit; those without stores weaken (51). */
export function distributeStores(d: Draft) {
  const { content } = d;
  const r = rulesOf(content);
  // Prisoners eat first, from their hex or the captor's nearest dump (51.12); there is no penalty for going without.
  for (const p of d.s.prisoners) {
    if (!p.captor) continue;
    const need = Math.ceil(p.points / r.stores.prisonerPoints) * content.rules.stagesPerTurn;
    let got = takeAt(d, p.captor, p.hex, "stores", need);
    if (got < need) {
      const dumps = (d.s.logistics?.dumps ?? []).filter((x) => x.side === p.captor && !x.dummy && x.stores > 0);
      dumps.sort((a, b) => hexDistance(a.hex, p.hex) - hexDistance(b.hex, p.hex) || a.id.localeCompare(b.id));
      for (const x of dumps) {
        if (got >= need) break;
        const t = Math.min(x.stores, need - got);
        x.stores -= t;
        got += t;
      }
    }
  }
  // Replacement points on their way eat like the units they are for (20.45), as far as there is anything.
  const meals = d.s.replacements.filter((p) => p.trainingLeft === 0 && p.order !== null && !isOasis(content, p.hex));
  for (const p of meals) takeAt(d, p.side, p.hex, "stores", LIGHT_EATERS.has(content.elementTypes[p.type]?.kind ?? "") ? r.stores.hqOrEngineer : p.toe * r.stores.perToe);
  for (const u of Object.values(d.s.units)) {
    const log = u.log;
    if (!log) continue;
    log.halfRations = false;
    // Commandos just landed have brought theirs (27.74, 27.84).
    if (carriesItsOwn(content, d.s as GameState, u as Unit)) {
      log.hungryTurns = 0;
      continue;
    }
    const full = storesNeed(content, u as Unit);
    // Oases feed whoever sits in them (52.3).
    const oasis = isOasis(content, u.hex);
    if (full > 0 && !oasis) {
      const have = availableAt(content, d.s as GameState, u.side, u.hex, "stores");
      if (have >= full) {
        takeAt(d, u.side, u.hex, "stores", full, u.id);
        log.hungryTurns = 0;
      } else if (have >= full / 2) {
        // Half rations when there is not enough to go round: held to the CPA, kept out of enemy zones of control (51.23).
        takeAt(d, u.side, u.hex, "stores", Math.ceil(full / 2), u.id);
        log.hungryTurns = 0;
        log.halfRations = true;
        d.events.push({ type: "HalfRations", unitId: u.id });
      } else {
        takeAt(d, u.side, u.hex, "stores", have, u.id);
        hungry(d, u);
      }
    } else {
      log.hungryTurns = 0;
    }
    pasta(d, u);
  }
  starve(d);
}

/** A unit that went without stores takes a Disorganization Point (51.21); its infantry's losses come in `starve`. */
function hungry(d: Draft, u: MUnit) {
  const log = u.log!;
  log.hungryTurns += 1;
  u.cohesion -= 1;
  d.events.push({ type: "NoStores", unitId: u.id, turns: log.hungryTurns });
}

/** Every second Game-Turn in a row without stores costs the infantry a share of its points, counted over all the units in a hex (51.22). */
function starve(d: Draft) {
  const r = rulesOf(d.content);
  const hexes = new Map<string, MUnit[]>();
  for (const u of Object.values(d.s.units)) {
    const turns = u.log?.hungryTurns ?? 0;
    if (turns > 0 && turns % 2 === 0) hexes.set(`${u.side}|${u.hex}`, [...(hexes.get(`${u.side}|${u.hex}`) ?? []), u]);
  }
  for (const units of hexes.values()) {
    const share = (u: MUnit) => ((u.log!.hungryTurns / 2) * r.stores.lossPercentPerTwoTurns) / 100;
    const men = units.flatMap((u) => u.elements.filter((e) => e.toe > 0 && isFootElement(d.content, e)).map((e) => ({ u, e, due: e.toe * share(u), lost: 0 })));
    let left = Math.round(men.reduce((n, m) => n + m.due, 0) + 1e-9);
    // Each loses its part; what is left over goes by the biggest remainder.
    while (left > 0) {
      const next = men.filter((m) => m.e.toe > 0).sort((a, b) => b.due - b.lost - (a.due - a.lost) || a.u.id.localeCompare(b.u.id))[0];
      if (!next) break;
      next.e.toe -= 1;
      next.lost += 1;
      left--;
    }
    for (const u of units) {
      const lost = men.reduce((n, m) => n + (m.u === u ? m.lost : 0), 0);
      if (lost === 0) continue;
      d.s.totals[u.side].toeLost += lost;
      d.events.push({ type: "SupplyAttrition", unitId: u.id, toe: lost, cause: "stores" });
    }
  }
}

/** The pasta point (52.6): Italian battalions need water with their stores, or they are slowed and may fall apart. */
function pasta(d: Draft, u: MUnit) {
  const log = u.log!;
  const r = rulesOf(d.content);
  const need = italianBattalions(d.content, u as Unit) * r.water.pasta;
  if (need <= 0) return;
  const state = d.s as GameState;
  const have = availableAt(d.content, state, u.side, u.hex, "water");
  if (have >= need) {
    takeAt(d, u.side, u.hex, "water", need, u.id);
    if (log.noPasta?.cohesion !== undefined) u.cohesion = log.noPasta.cohesion;
    delete log.noPasta;
    return;
  }
  const first = !log.noPasta;
  log.noPasta ??= {};
  // One that falls apart for it gets back the cohesion it had once it is fed; the others keep what they have.
  const collapsed = d.content.rules.cohesion.cannotAct - 1;
  if (log.noPasta.cohesion === undefined && u.cohesion <= r.water.pastaCohesion && u.cohesion > collapsed) {
    log.noPasta = { cohesion: u.cohesion };
    u.cohesion = collapsed;
  }
  if (first) d.events.push({ type: "NoPasta", unitId: u.id });
}

// ------------------------------------------------------------ evaporation

/** Fuel and water in dumps and on trucks evaporate: each Game-Turn, and again in hot weather (49.3, 29.34). */
export function evaporate(d: Draft, hot: boolean) {
  const r = rulesOf(d.content);
  const turn = d.s.clock.turn;
  const rate = (side: Side) => {
    if (hot) return r.evaporation.hotPercent;
    const special = r.evaporation.special?.find((s) => s.side === side && s.fromTurn <= turn && turn <= s.toTurn);
    return special?.percent ?? r.evaporation.percent;
  };
  const lost: Record<Side, number> = { axis: 0, commonwealth: 0 };
  const shrink = (side: Side, s: Mut<Supplies>) => {
    const p = rate(side);
    for (const k of ["fuel", "water"] as const) {
      const loss = Math.floor((s[k] * p) / 100);
      s[k] = r2(s[k] - loss);
      if (k === "fuel") lost[side] += loss;
    }
  };
  for (const x of d.s.logistics?.dumps ?? []) if (!unlimitedAt(d.content, x.side, x.hex)) shrink(x.side, x);
  for (const c of d.s.logistics?.convoys ?? []) shrink(c.side, c.cargo);
  for (const u of Object.values(d.s.units)) if (u.log) shrink(u.side, u.log.cargo);
  for (const side of SIDES) if (lost[side] > 0) d.events.push({ type: "FuelEvaporated", side, fuel: lost[side] });
}

// ------------------------------------------------------------ abstract air (58)

/**
 * Trucks lost to enemy aircraft under abstract air rules (58.42): a share of
 * all the side's trucks, taken in proportion by kind and between convoys and
 * units. What the lost trucks carried is left in a dump where they stood.
 */
export function abstractTruckLosses(d: Draft) {
  const air = d.content.rules.logistics?.abstractAir;
  const row = air?.truckLosses.find((x) => x.turn === d.s.clock.turn);
  if (!row || !d.s.logistics) return;
  for (const side of SIDES) {
    const percent = row[side];
    if (percent <= 0) continue;
    const holders: { trucks: Mut<Trucks>; hex: HexId; cargo: Mut<Supplies> }[] = [
      ...d.s.logistics.convoys.filter((c) => c.side === side).map((c) => ({ trucks: c.trucks, hex: c.hex, cargo: c.cargo })),
      ...Object.values(d.s.units)
        .filter((u) => u.side === side && u.log)
        .map((u) => ({ trucks: u.trucks, hex: u.hex, cargo: u.log!.cargo })),
    ];
    const entries = holders.flatMap((h) => TRUCK_TYPES.map((t) => ({ h, t, n: h.trucks[t] }))).filter((x) => x.n > 0);
    const total = entries.reduce((n, x) => n + x.n, 0);
    const lose = Math.round((total * percent) / 100);
    if (lose <= 0) continue;
    // Largest remainders, so the shares add up to the loss.
    const quota = entries.map((x) => ({ ...x, q: Math.floor((x.n * lose) / total), f: ((x.n * lose) / total) % 1 }));
    let left = lose - quota.reduce((n, x) => n + x.q, 0);
    for (const x of [...quota].sort((a, b) => b.f - a.f)) {
      if (left <= 0) break;
      x.q += 1;
      left--;
    }
    for (const x of quota) x.h.trucks[x.t] -= Math.min(x.q, x.h.trucks[x.t]);
    for (const h of holders) {
      const used = loadFraction(d.content, h.trucks, h.cargo);
      if (used <= 1) continue;
      const spill = { ...NO_SUPPLIES } as Mut<Supplies>;
      for (const k of KINDS) {
        spill[k] = totalTrucks(h.trucks) === 0 ? h.cargo[k] : r2(h.cargo[k] - Math.floor((h.cargo[k] / used) * 100) / 100);
        h.cargo[k] = r2(h.cargo[k] - spill[k]);
      }
      putInDump(d, side, h.hex, spill, true);
    }
    d.s.logistics.convoys = d.s.logistics.convoys.filter((c) => totalTrucks(c.trucks) > 0);
    d.events.push({ type: "TrucksLost", side, trucks: lose, percent });
  }
}

// ------------------------------------------------------------ distribution

/** What a unit would like on its first-line trucks: three Stages of water, a Game-Turn of stores, two firings, a tank refill. */
function wanted(content: GameContent, unit: Unit): Supplies {
  const r = rulesOf(content);
  return {
    ammo: ammoCapacity(content, unit) * 2,
    fuel: fuelCapacity(content, unit),
    stores: storesNeed(content, unit),
    water: (infantryUnits(content, unit) * r.water.infantryUnit + (vehicleToe(content, unit) + totalTrucks(unit.trucks)) * r.water.vehicleToe) * 3,
  };
}

/** First-line trucks fill up with what keeps the unit alive first: water, then stores, then ammunition, then fuel. */
const LOAD_ORDER: readonly SupplyKind[] = ["water", "stores", "ammo", "fuel"];

/** Supply Distribution Segment: every unit refills tanks, its own ammunition and its trucks from what is in its hex. */
export function distributeSupplies(d: Draft) {
  const { content } = d;
  for (const u of Object.values(d.s.units)) {
    const log = u.log;
    if (!log) continue;
    const state = d.s as GameState;
    const tankRoom = r2(fuelCapacity(content, u as Unit) - log.fuel);
    if (tankRoom > 0) log.fuel = r2(log.fuel + handedOut(d, u.side, u.hex, "fuel", tankRoom));
    if (log.fuel < fuelCapacity(content, u as Unit)) {
      const fromCargo = Math.min(log.cargo.fuel, r2(fuelCapacity(content, u as Unit) - log.fuel));
      log.cargo.fuel = r2(log.cargo.fuel - fromCargo);
      log.fuel = r2(log.fuel + fromCargo);
    }
    const ammoRoom = r2(ammoCapacity(content, u as Unit) - log.ammo);
    if (ammoRoom > 0) {
      let got = handedOut(d, u.side, u.hex, "ammo", ammoRoom);
      const fromCargo = Math.min(log.cargo.ammo, ammoRoom - got);
      log.cargo.ammo = r2(log.cargo.ammo - fromCargo);
      got += fromCargo;
      log.ammo = r2(log.ammo + got);
    }
    // Load the unit's own trucks from dumps in the hex.
    if (friendlyDumps(state, u.side, u.hex).length === 0 && !unlimitedAt(content, u.side, u.hex) && !state.logistics!.convoys.some((c) => c.forTroops && c.side === u.side && c.hex === u.hex)) continue;
    const trucks = cargoTrucks(content, u as Unit);
    const want = wanted(content, u as Unit);
    for (const k of LOAD_ORDER) {
      const short = r2(want[k] - log.cargo[k]);
      if (short <= 0) continue;
      const fits = Math.min(short, room(content, trucks, log.cargo, k));
      log.cargo[k] = r2(log.cargo[k] + handedOut(d, u.side, u.hex, k, fits));
    }
  }
  sweepDumps(d);
}

/** Take what convoys in the hex have kept for its troops. */
function takeOffTrucks(d: Draft, side: Side, hex: HexId, kind: SupplyKind, amount: number): number {
  let left = amount;
  for (const c of d.s.logistics?.convoys ?? []) {
    if (left <= 0) break;
    if (c.side !== side || c.hex !== hex || !c.forTroops) continue;
    const t = Math.min(c.forTroops[kind], c.cargo[kind], left);
    c.forTroops[kind] = r2(c.forTroops[kind] - t);
    c.cargo[kind] = r2(c.cargo[kind] - t);
    left = r2(left - t);
  }
  return r2(amount - left);
}

/** At a distribution: from the dumps in the hex, then from convoys that stand by for its troops. */
function handedOut(d: Draft, side: Side, hex: HexId, kind: SupplyKind, amount: number): number {
  const got = takeAtDumps(d, side, hex, kind, amount);
  return r2(got + takeOffTrucks(d, side, hex, kind, r2(amount - got)));
}

/** Take from dumps only (and unlimited hexes). */
export function takeAtDumps(d: Draft, side: Side, hex: HexId, kind: SupplyKind, amount: number): number {
  if (amount <= 0) return 0;
  if (unlimitedAt(d.content, side, hex) || (kind === "water" && freeWater(d.content, side, hex, d.s as GameState))) return amount;
  let left = amount;
  for (const x of d.s.logistics?.dumps ?? []) {
    if (left <= 0) break;
    if (x.hex !== hex || x.side !== side || x.dummy) continue;
    const t = Math.min(x[kind], left);
    x[kind] = r2(x[kind] - t);
    left = r2(left - t);
  }
  return r2(amount - left);
}

// ------------------------------------------------------------ set-up

/** A unit's supplies when it comes into play: full tanks and ammunition; trucks loaded at the start (59.45). */
export function newUnitLogistics(content: GameContent, unit: Unit, loadTrucks: boolean): UnitLogistics {
  const cargo = { ...NO_SUPPLIES } as Mut<Supplies>;
  if (loadTrucks) {
    const trucks = cargoTrucks(content, unit);
    const want = wanted(content, unit);
    for (const k of LOAD_ORDER) cargo[k] = Math.min(want[k], room(content, trucks, cargo, k));
  }
  return { fuel: fuelCapacity(content, unit), ammo: ammoCapacity(content, unit), cargo, vehiclesWatered: false, dryStages: 0, hungryTurns: 0 };
}

/** What trucks carry at the start unless their owner decides (59.45). */
function startLoad(content: GameContent, trucks: Trucks): Supplies {
  const load = rulesOf(content).startLoad;
  const out = { ...NO_SUPPLIES };
  if (load) for (const k of KINDS) out[k] = Math.floor((load[k] ?? 0) * truckCapacity(content, trucks, k));
  return out;
}

export function createLogistics(content: GameContent, air = false): LogisticsState {
  const setup = content.scenario.logistics;
  if (!setup || !content.rules.logistics) throw new Error("This scenario cannot be played with the Logistics Game");
  let n = 1;
  const fits = (x: { readonly air?: boolean }) => x.air === undefined || x.air === air;
  const dumps: Dump[] = setup.dumps.filter(fits).map((x) => ({
    id: `dp${n++}`,
    side: x.side,
    hex: x.hex,
    ammo: x.ammo ?? 0,
    fuel: x.fuel ?? 0,
    stores: x.stores ?? 0,
    water: x.water ?? 0,
    dummy: x.dummy ?? false,
  }));
  const convoys = setup.convoys.filter(fits).map((c) => ({ id: `cv${n++}`, side: c.side, hex: c.hex, trucks: { ...c.trucks }, cargo: startLoad(content, c.trucks), cpSpent: 0 }));
  return { dumps, convoys, depleted: [] };
}

/** Is there a dump the side's convoys can use in the hex, or a city, base or air facility that is one by itself (54.11, 36.17)? */
export function realDumpAt(content: GameContent, state: GameState, side: Side, hex: HexId): boolean {
  return !rulesOf(content).dumpCapacity.none || builtInDump(content, state, hex) || unlimitedAt(content, side, hex) || (state.logistics?.dumps ?? []).some((x) => x.hex === hex && x.side === side && !x.dummy && !x.loose);
}

/** Loose supplies that have been used up leave nothing behind. */
export function sweepLoose(d: Draft) {
  const logi = d.s.logistics;
  if (logi?.dumps.some((x) => x.loose && KINDS.every((k) => x[k] <= 0))) logi.dumps = logi.dumps.filter((x) => !(x.loose && KINDS.every((k) => x[k] <= 0)));
}

/** Vehicles that are lost take their fuel and ammunition with them: keep what units carry within what they have left. */
export function clampCarried(d: Draft) {
  for (const u of Object.values(d.s.units)) {
    const log = u.log;
    if (!log) continue;
    log.fuel = Math.min(log.fuel, fuelCapacity(d.content, u as Unit));
    log.ammo = Math.min(log.ammo, ammoCapacity(d.content, u as Unit));
    const used = loadFraction(d.content, cargoTrucks(d.content, u as Unit), log.cargo);
    if (used > 1) for (const k of KINDS) log.cargo[k] = Math.floor((log.cargo[k] / used) * 100) / 100;
  }
}

/** Split a unit's supplies when part of it leaves: by TOE, with trucks' loads by trucks (19). */
export function splitLogistics(content: GameContent, parent: MUnit, part: MUnit) {
  if (!parent.log) return;
  const share = (a: number, b: number) => (a + b > 0 ? b / (a + b) : 0);
  const toe = (u: MUnit) => u.elements.reduce((n, e) => n + e.toe, 0);
  const f = share(toe(parent), toe(part));
  const t = share(totalTrucks(parent.trucks), totalTrucks(part.trucks));
  const log = parent.log;
  const cargo = { ...NO_SUPPLIES } as Mut<Supplies>;
  for (const k of KINDS) {
    cargo[k] = r2(log.cargo[k] * t);
    log.cargo[k] = r2(log.cargo[k] - cargo[k]);
  }
  const fuel = Math.min(r2(log.fuel * f), fuelCapacity(content, part as Unit));
  const ammo = Math.min(r2(log.ammo * f), ammoCapacity(content, part as Unit));
  log.fuel = r2(log.fuel - fuel);
  log.ammo = r2(log.ammo - ammo);
  part.log = { ...log, cargo, fuel, ammo };
}

/** Pool a unit's supplies into the formation it joins. */
export function mergeLogistics(parent: MUnit, part: Unit) {
  if (!parent.log || !part.log) return;
  for (const k of KINDS) parent.log.cargo[k] = r2(parent.log.cargo[k] + part.log.cargo[k]);
  parent.log.fuel = r2(parent.log.fuel + part.log.fuel);
  parent.log.ammo = r2(parent.log.ammo + part.log.ammo);
  parent.log.dryStages = Math.max(parent.log.dryStages, part.log.dryStages);
  parent.log.hungryTurns = Math.max(parent.log.hungryTurns, part.log.hungryTurns);
}

// ------------------------------------------------------------ campaign readiness

/** What a unit must still have to hold a place at the end of the campaign (64.73). */
const CAMPAIGN_READY: HoldReadiness = { storesTurns: 1, waterTurns: 1, firings: 3, fuelCp: 20 };

/**
 * Whether the unit could hold its place at the end: stores and water,
 * ammunition and fuel from what it carries and what its side has in the hex.
 * Always true when the Logistics Game is not played.
 */
export function readyToHold(content: GameContent, state: GameState, unit: Unit, need: HoldReadiness = CAMPAIGN_READY): boolean {
  if (!state.logistics || !content.rules.logistics || !unit.log) return true;
  const r = rulesOf(content);
  const have = (kind: SupplyKind) => availableAt(content, state, unit.side, unit.hex, kind);
  const waterPerStage = infantryUnits(content, unit) * r.water.infantryUnit + (vehicleToe(content, unit) + totalTrucks(unit.trucks)) * r.water.vehicleToe;
  const stagesPerTurn = content.rules.stagesPerTurn;
  if (have("stores") < storesNeed(content, unit) * need.storesTurns) return false;
  if (have("water") < waterPerStage * stagesPerTurn * need.waterTurns) return false;
  if (unit.log.ammo + have("ammo") < ammoCapacity(content, unit) * need.firings) return false;
  if (unit.log.fuel + have("fuel") < fuelFor(content, fuelRate(content, unit), 0, need.fuelCp)) return false;
  return true;
}
