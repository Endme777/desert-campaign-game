/**
 * Wrecks, towing and repair (14.5, 21.4-21.6, 22), with the replacement
 * points that repaired vehicles become (20.4, 22.5).
 *
 * Wrecks are broken-down vehicles and tanks destroyed by anti-armor fire.
 * - Capture: an enemy combat unit of battalion size or more that moves next
 *   to a broken-down vehicle, or into the hex of a destroyed tank, takes it
 *   unless the owner guards it; the captor drags it up to three hexes at once.
 * - Repair Phase of the phasing side: wrecks that cannot be repaired where
 *   they are are towed 10 CP towards the nearest usable repair facility; then
 *   broken-down vehicles with a friendly unit are repaired in the field, and
 *   wrecks that began the phase in a facility are repaired there.
 * - A tank delivery or repair squadron in the hex helps with field repairs,
 *   or tows farther (squads.ts).
 * - Repaired points travel to the unit they came from and rejoin it in the
 *   next Organization Phase.
 *
 * Which wrecks are worked on, towed or left, and where they are towed to, is
 * the owner's choice; by itself every possible attempt is made. Under abstract logistics repairs cost no supplies (32.11); in the
 * Logistics Game each point takes stores and fuel from the hex before the
 * roll, and points there are no supplies for wait (22.26, 22.35, 22.42).
 */
import type { HexId } from "./hex.js";
import { hexDistance, neighbourIds } from "./hex.js";
import type { GameContent, Nation, RepairFacility, RepairPercent, Side, Trucks, TruckType } from "./content.js";
import { otherSide } from "./content.js";
import type { Draft, Mut } from "./draft.js";
import type { DiceThrow, ThrowMod } from "./dice.js";
import { one, tens } from "./dice.js";
import { die, twoDice } from "./draft.js";
import { breakdownColumnOf, breakdownGroups, breakdownLoss, pathBreakdown, sandstormCost } from "./breakdown.js";
import { mapIndex } from "./map-index.js";
import { truckMineCost, trucksInMines } from "./construction.js";
import { enemyCombatHexes, friendlyCombatHexes, lineMaps, pathTo, search, sharingMoveMaps, stepCost, zocMap } from "./movement.js";
import type { BrokenDown, Element, GameState, Question, ReplacementPoints, Unit } from "./state.js";
import { combatToe, elementType, isFootElement, SIZE_ORDER, unitCpa } from "./units.js";
import { sandstormShift, weatherAt } from "./weather.js";
import { absorbUpgrades, plainType } from "./upgrades.js";
import { facilityClosed, facilityLevel, repairFacilities } from "./sites.js";
import { inHomePort } from "./commandos.js";
import { takeWeapons, absorbCaptured, isCaptured, isForeign, otherModelRoom, reopenCaptured } from "./captured.js";
import { ask } from "./questions.js";
import { pointHexes } from "./recruits.js";
import { drive, rideError } from "./ride.js";
import { inReserve, repairSquadAt, squadServes } from "./squads.js";
import { availableAt, fuelFor, fuelRateOf, NO_SUPPLIES, takeAt } from "./logistics.js";

type Wreck = Mut<BrokenDown>;

/** Broken-down convoy Truck Points are kept as wrecks of this pseudo-type (21.4). */
export function truckWreckType(t: TruckType): string {
  return `truck.${t}`;
}

/** The kind of truck a wreck holds, if it holds trucks. */
export function truckOfWreck(type: string): TruckType | null {
  const m = /^truck\.(light|medium|heavy)$/.exec(type);
  return m ? (m[1] as TruckType) : null;
}

/** A mended Truck Point goes back to the unit it broke down in, if that is in the hex; else it joins the trucks there. */
function trucksBack(d: Draft, side: Side, hex: HexId, t: TruckType, n: number, unitId: string) {
  const home = d.s.units[unitId];
  if (n > 0 && home && home.side === side && home.hex === hex) home.trucks[t] += n;
  else returnTrucks(d, side, hex, t, n);
}

/** Repaired Truck Points join a convoy of the side in the hex, or form a new empty one. */
export function returnTrucks(d: Draft, side: Side, hex: HexId, t: TruckType, n: number) {
  const logi = d.s.logistics;
  if (!logi || n <= 0) return;
  // Only a convoy that has not moved this Stage: slower trucks would put a moved one past its CPA.
  const c = logi.convoys.find((x) => x.side === side && x.hex === hex && x.cpSpent === 0);
  if (c) c.trucks[t] += n;
  else logi.convoys.push({ id: `cv${d.s.nextId++}`, side, hex, trucks: { light: 0, medium: 0, heavy: 0, [t]: n }, cargo: { ...NO_SUPPLIES }, cpSpent: 0 });
}

/** Add wrecked TOE to the marker for the same unit, type and hex, or start a new one. */
export function addWreck(d: Draft, w: Omit<BrokenDown, "id" | "towed">) {
  const same = d.s.brokenDown.find(
    (b) => b.unitId === w.unitId && b.hex === w.hex && b.type === w.type && b.destroyed === w.destroyed && b.side === w.side && b.origin === w.origin && b.abandoned === w.abandoned,
  );
  if (same) {
    same.toe += w.toe;
    if (w.fuel) same.fuel = (same.fuel ?? 0) + w.fuel;
  } else d.s.brokenDown.push({ ...w, id: `bd${d.s.nextId++}`, towed: false });
}

// ------------------------------------------------------------------ facilities

/** Facilities the side can use right now: in its hands, and (for temporary ones) not in an enemy zone of control unless in a major city. */
function usableFacilities(content: GameContent, state: GameState, side: Side): RepairFacility[] {
  const { enemies, zoc } = lineMaps(content, state, side);
  const idx = mapIndex(content);
  return repairFacilities(content, state).filter((f) => {
    if (facilityClosed(state, f)) return false;
    if (state.control[f.hex] !== side || enemies.has(f.hex)) return false;
    if (f.kind === "temporary" && zoc.has(f.hex) && !idx.hexes.get(f.hex)?.place?.majorCity) return false;
    return true;
  });
}

/** Is the hex in an enemy zone of control with no friendly unit to cancel it? */
function enemyControlled(state: GameState, zoc: Map<HexId, HexId[]>, side: Side, hex: HexId): boolean {
  return zoc.has(hex) && !Object.values(state.units).some((u) => u.side === side && u.hex === hex);
}

// --------------------------------------------------------------------- capture

/** Wrecks taken by an enemy combat unit moving along `path`. */
export function captureWrecks(d: Draft, mover: Unit, path: readonly HexId[]) {
  const { content } = d;
  if (SIZE_ORDER.indexOf(mover.size) < SIZE_ORDER.indexOf("battalion") || combatToe(content, mover) <= 0) return;
  const state = d.s as GameState;
  for (const w of [...d.s.brokenDown]) {
    if (w.side === mover.side) continue;
    // Guarded by the owner: stacked with any of its units, or inside its zone of control.
    const guards = Object.values(state.units).some((u) => u.side === w.side && u.hex === w.hex);
    if (w.destroyed) {
      // A destroyed tank is taken by entering its hex with no enemy combat unit there (14.52).
      if (!path.slice(1).includes(w.hex)) continue;
      if (Object.values(state.units).some((u) => u.side === w.side && u.hex === w.hex && combatToe(content, u) > 0)) continue;
    } else {
      // A broken-down vehicle is taken by coming next to it across passable ground (21.52-21.54).
      if (guards || zocMap(content, state, w.side).has(w.hex)) continue;
      const reached = path.slice(1).some((h) => h === w.hex || (hexDistance(h, w.hex) === 1 && stepCost(content, "vehicle", h, w.hex, state) !== null));
      if (!reached) continue;
    }
    if (w.abandoned) {
      // It stays in the marsh until engineers get it out (53.32).
      w.side = mover.side;
      d.events.push({ type: "WreckCaptured", wreckId: w.id, by: mover.side, from: w.hex, to: w.hex, toe: w.toe, destroyed: false });
      continue;
    }
    const from = w.hex;
    w.side = mover.side;
    w.towed = false;
    const { best, options } = dragAfterCapture(d, w, mover.side);
    const to = ask(d, mover.side, { ask: "place", what: "wreck", from, points: w.toe, type: w.type, options, suggested: { ask: "place", to: best } }).to;
    if (to === null) {
      d.events.push({ type: "WreckDestroyed", by: mover.side, hex: from, elementType: w.type, toe: w.toe });
      d.s.brokenDown = d.s.brokenDown.filter((x) => x.id !== w.id);
      continue;
    }
    w.hex = to;
    d.events.push({ type: "WreckCaptured", wreckId: w.id, by: mover.side, from, to: w.hex, toe: w.toe, destroyed: w.destroyed });
  }
}

/** The hexes up to three away that captured wrecks can be dragged to, and the best: towards the captor's nearest facility, avoiding enemy units and zones of control (21.55, 14.53). */
function dragAfterCapture(d: Draft, w: Wreck, side: Side): { best: HexId; options: HexId[] } {
  const { content } = d;
  const state = d.s as GameState;
  const rules = content.rules.repair;
  if (!rules) return { best: w.hex, options: [w.hex] };
  const goal = facilityDistances(content, state, side);
  const enemies = new Set(Object.values(state.units).filter((u) => u.side !== side).map((u) => u.hex));
  const zoc = zocMap(content, state, otherSide(side));
  let frontier = [w.hex];
  const seen = new Set(frontier);
  let best = w.hex;
  for (let step = 0; step < rules.captureTowHexes; step++) {
    const next: HexId[] = [];
    for (const h of frontier) {
      for (const n of neighbourIds(h)) {
        if (seen.has(n) || enemies.has(n) || zoc.has(n)) continue;
        if (stepCost(content, "vehicle", h, n, state) === null) continue;
        seen.add(n);
        next.push(n);
        if ((goal.get(n) ?? Infinity) < (goal.get(best) ?? Infinity)) best = n;
      }
    }
    frontier = next;
  }
  return { best, options: [...seen] };
}

/**
 * Whole-map searches out of a facility, kept while nothing they depend on changes: the facility's hex, the enemy
 * combat units in the way, the weather and the works. Each captured wreck and each Repair Phase needs them, and
 * the computer tries many moves that capture wrecks.
 */
const facilitySearches = new WeakMap<GameContent, Map<string, ReadonlyMap<HexId, number>>>();
const MAX_FACILITY_SEARCHES = 64;

/** CP from every hex to the nearest usable facility of the side, moving as a medium truck; `fresh` skips the kept searches. */
export function facilityDistances(content: GameContent, state: GameState, side: Side, fresh = false): Map<HexId, number> {
  const out = new Map<HexId, number>();
  const enemies = enemyCombatHexes(content, state, side);
  let kept = facilitySearches.get(content);
  if (!kept) facilitySearches.set(content, (kept = new Map()));
  const around = `${[...enemies].sort().join(",")}|${JSON.stringify(state.weather ?? null)}|${JSON.stringify(state.works ?? null)}`;
  for (const f of usableFacilities(content, state, side)) {
    const key = `${f.hex}|${around}`;
    let cost = fresh ? undefined : kept.get(key);
    if (!cost) {
      cost = search(content, f.hex, { cls: "vehicle", budget: 1e9, blocked: (h) => enemies.has(h), stopsIn: () => false, ground: state }).cost;
      if (kept.size >= MAX_FACILITY_SEARCHES) kept.clear();
      kept.set(key, cost);
    }
    for (const [h, c] of cost) if (c < (out.get(h) ?? Infinity)) out.set(h, c);
  }
  return out;
}

// --------------------------------------------------------------- repair phase

/** The phasing side's Repair Phase: towing, then maintenance. */
export function repairPhase(d: Draft, side: Side) {
  const rules = d.content.rules.repair;
  if (!rules) return;
  towing(d, side);
  maintenance(d, side);
}

function facilityAt(content: GameContent, state: GameState, side: Side, hex: HexId): RepairFacility | undefined {
  return usableFacilities(content, state, side).find((f) => f.hex === hex);
}

/** Tanks, and guns on tracks: they share the first column of the field repairs (22.8). */
function onTracks(content: GameContent, type: string): boolean {
  const t = content.elementTypes[type];
  return t?.kind === "tank" || ((t?.kind === "gun" || t?.kind === "antitank") && t.breakdownShift !== undefined);
}

/** Can this wreck be repaired in the field where it is: broken down, with a friendly unit, field-repairable type. */
function fieldRepairable(content: GameContent, state: GameState, w: BrokenDown): boolean {
  if (w.destroyed) return false;
  const kind = content.elementTypes[w.type]?.kind;
  if (!onTracks(content, w.type) && kind !== "recce" && !truckOfWreck(w.type)) return false;
  return Object.values(state.units).some((u) => u.side === w.side && u.hex === w.hex);
}

/** Can this wreck be worked on where it is now (22.13, 22.22, 22.32, 22.37, 22.41, 22.62)? */
function workable(content: GameContent, state: GameState, zoc: Map<HexId, HexId[]>, w: BrokenDown): boolean {
  const facility = facilityAt(content, state, w.side, w.hex);
  if (facility?.kind === "major") return true;
  const weather = weatherAt(content, state.weather, w.hex);
  // Friendly troops in the hex do not help (22.13a); a temporary facility in a zone of control is usable only in a major city (22.37).
  if (weather === "sandstorm" || weather === "rainstorm" || (!facility && zoc.has(w.hex))) return false;
  if (facility) return true;
  return w.destroyed ? !!content.rules.repair!.squads && repairSquadAt(content, state, w.side, w.hex, w) : fieldRepairable(content, state, w);
}

/** The owner's orders for the Repair Phase, and the towing (21.6). */
function towing(d: Draft, side: Side) {
  const { content } = d;
  const rules = content.rules.repair!;
  const state = d.s as GameState;
  const dist = facilityDistances(content, state, side);
  const zoc = zocMap(content, state, otherSide(side));
  const enemies = enemyCombatHexes(content, state, side);
  const bySquads = pickForSquads(d, side);
  type Row = Extract<Question, { ask: "repair" }>["rows"][number];
  const rows: Row[] = [];
  const orders: { repair: number; tow: number; to?: HexId }[] = [];
  const wrecks: Wreck[] = [];
  // Nothing changes while the wrecks are looked over, so the maps behind the facilities are worked out once.
  sharingMoveMaps(() => {
    for (const w of d.s.brokenDown) {
      if (w.side !== side || w.abandoned) continue;
      const squad = bySquads.has(w.id);
      const repair = !squad && !w.towed && workable(content, state, zoc, w);
      const options: HexId[] = [];
      // Never out of a hex the enemy controls (21.64), always towards the nearest facility (21.67).
      if (dist.size > 0 && !facilityAt(content, state, side, w.hex) && !enemyControlled(state, zoc, side, w.hex)) {
        const reach = search(content, w.hex, {
          cls: "vehicle",
          budget: squad ? rules.squads!.towCp : rules.towCp,
          blocked: (h) => enemies.has(h) || enemyControlled(state, zoc, side, h),
          stopsIn: () => false,
          ground: state,
        });
        const far = (h: HexId) => dist.get(h) ?? Infinity;
        const here = far(w.hex);
        options.push(...[...reach.cost.keys()].filter((h) => far(h) < here).sort((a, b) => far(a) - far(b)));
      }
      if (!repair && options.length === 0) continue;
      // By itself: repaired where it stands if that is ever possible, else towed as far as it goes.
      const stays = !squad && (fieldRepairable(content, state, w) || (w.destroyed && repairSquadAt(content, state, side, w.hex, w)));
      const best = stays ? undefined : options[0];
      rows.push({ id: w.id, hex: w.hex, type: w.type, toe: w.toe, destroyed: w.destroyed, repair, options });
      orders.push(best ? { repair: 0, tow: w.toe, to: best } : { repair: repair ? w.toe : 0, tow: 0 });
      wrecks.push(w);
    }
  });
  const suggested = { ask: "repair" as const, orders };
  // Free repairs with nothing to tow leave nothing to choose.
  const given = rows.some((x) => x.options.length > 0 || (x.repair && d.s.logistics)) ? ask(d, side, { ask: "repair", rows, suggested }) : suggested;
  const split = (w: Wreck, toe: number): Wreck => {
    if (toe >= w.toe) return w;
    const part = { ...w, id: `bd${d.s.nextId++}`, toe };
    w.toe -= toe;
    d.s.brokenDown.push(part);
    return part;
  };
  for (const [i, w] of wrecks.entries()) {
    const o = given.orders[i]!;
    const idle = w.toe - o.repair - o.tow;
    if (idle > 0) {
      const part = split(w, idle);
      part.idle = true;
      if (part === w) continue;
    }
    if (o.tow <= 0 || !o.to) continue;
    const part = split(w, o.tow);
    d.events.push({ type: "WreckTowed", wreckId: part.id, side, from: part.hex, to: o.to, toe: part.toe });
    part.hex = o.to;
    part.towed = true;
  }
  mergeWrecks(d);
}

/** The wrecks that squadrons told to tow take along, up to three points each, destroyed tanks first (22.65). */
function pickForSquads(d: Draft, side: Side): Set<string> {
  const { content } = d;
  const out = new Set<string>();
  const most = content.rules.repair?.squads?.towToe ?? 0;
  for (const u of Object.values(d.s.units)) {
    if (u.side !== side || !u.towing) continue;
    let left = most;
    const here = d.s.brokenDown.filter((w) => w.side === side && w.hex === u.hex && !w.abandoned && !out.has(w.id) && squadServes(content, u as Unit, w)).sort((a, b) => Number(b.destroyed) - Number(a.destroyed));
    for (const w of here) {
      if (left <= 0) break;
      if (w.toe > left) {
        d.s.brokenDown.push({ ...w, id: `bd${d.s.nextId++}`, toe: w.toe - left });
        w.toe = left;
        delete w.fuel;
      }
      left -= w.toe;
      out.add(w.id);
    }
  }
  return out;
}

/** Wrecks of the same kind that end up together are rolled for together. */
function mergeWrecks(d: Draft) {
  const out: Wreck[] = [];
  for (const w of d.s.brokenDown) {
    const same = out.find((o) => o.hex === w.hex && o.type === w.type && o.side === w.side && o.origin === w.origin && o.destroyed === w.destroyed && o.towed === w.towed && o.idle === w.idle && o.abandoned === w.abandoned && o.unitId === w.unitId);
    if (same) {
      same.toe += w.toe;
      if (w.fuel) same.fuel = (same.fuel ?? 0) + w.fuel;
    } else out.push(w);
  }
  d.s.brokenDown = out;
}

function percentOf(p: RepairPercent | null, toe: number): number {
  if (p === null) return 0;
  if (typeof p === "number") return p;
  return toe === 1 ? 0 : p.percent;
}

function nationOf(content: GameContent, w: BrokenDown): Nation {
  return content.elementTypes[w.type]?.nation ?? (w.origin === "commonwealth" ? "commonwealth" : "italian");
}

/** Pay for as many of `toe` points as the hex has supplies for; how many may be tried. */
function payForRepairs(d: Draft, side: Side, hex: HexId, what: "fieldTank" | "facility" | "destroyed" | null, toe: number): number {
  const cost = what && d.s.logistics ? d.content.rules.repair!.supplies?.[what] : undefined;
  if (!cost) return toe;
  const state = d.s as GameState;
  let n = toe;
  for (const k of ["stores", "fuel"] as const) if (cost[k] > 0) n = Math.min(n, Math.floor(availableAt(d.content, state, side, hex, k) / cost[k] + 1e-9));
  for (const k of ["stores", "fuel"] as const) takeAt(d, side, hex, k, cost[k] * n);
  return n;
}

/** The level a major city's fortification counts from in the repair table (22.8). */
const FULL_CITY = 3;

/** Vehicles broken down when the scenario began carry this in front of their number. */
export const START_WRECK = "bd-start-";

export function maintenance(d: Draft, side: Side) {
  const { content } = d;
  const rules = content.rules.repair!;
  const state = d.s as GameState;
  const zoc = zocMap(content, state, otherSide(side));
  const idx = mapIndex(content);
  const opens = content.scenario.startRepairs;
  const early = !!opens && (state.clock.turn < opens.turn || (state.clock.turn === opens.turn && state.clock.stage < opens.stage));
  // Roll once per type in each hex (22.33); destroyed tanks once per point (22.43).
  const groups = new Map<string, Wreck[]>();
  for (const w of d.s.brokenDown) {
    if (w.side !== side || w.towed || w.idle || w.abandoned || w.toe <= 0) continue;
    if (w.id.startsWith(START_WRECK) && early) continue;
    // All broken-down trucks in a hex share one field-repair roll (22.23).
    const key = `${w.hex}|${truckOfWreck(w.type) ? "truck" : w.type}|${w.origin}|${w.destroyed}`;
    groups.set(key, [...(groups.get(key) ?? []), w]);
  }
  for (const list of groups.values()) {
    const w0 = list[0]!;
    const hex = w0.hex;
    const facility = facilityAt(content, state, side, hex);
    if (!workable(content, state, zoc, w0)) continue;
    let toe = list.reduce((n, w) => n + w.toe, 0);
    const kind = content.elementTypes[w0.type]?.kind;
    const squad = !facility && !!rules.squads && repairSquadAt(content, state, side, hex, w0);
    toe = payForRepairs(d, side, hex, w0.destroyed ? "destroyed" : facility ? "facility" : onTracks(content, w0.type) ? "fieldTank" : null, toe);
    if (toe <= 0) continue;
    let repaired = 0;
    let junked = 0;
    let roll = 0;
    const mods: ThrowMod[] = [];
    const dice: DiceThrow[] = [];
    let where: "field" | "temporary" | "major";
    if (w0.destroyed && !facility) {
      where = "field";
      const wins = rules.squads!.destroyedRolls;
      for (let i = 0; i < toe; i++) {
        roll = die(d);
        const ok = wins.includes(roll);
        dice.push(one("repairDestroyed", roll, { side, wins, got: ok ? "R" : "none" }));
        if (ok) repaired++;
      }
    } else if (w0.destroyed) {
      where = facility!.kind;
      const column = side === "commonwealth" ? "commonwealth" : (`axis.${nationOf(content, w0)}` as const);
      const results = rules.destroyed[column];
      for (let i = 0; i < toe; i++) {
        const thrown = die(d);
        const by = facility!.kind === "temporary" ? rules.temporaryDestroyedModifier : 0;
        roll = thrown + by;
        const r = results[Math.min(results.length, roll) - 1] ?? null;
        dice.push(one("repairDestroyed", thrown, { side, mods: [{ why: "temporary", by }], got: r ?? "none" }));
        if (r === "R") repaired++;
        else if (r === "J") junked++;
      }
    } else {
      // A facility suffers from the damage to its city (22.8); a squadron helps in the field (22.62).
      const below = Math.max(0, FULL_CITY - facilityLevel(content, state, hex));
      const city = facility && idx.hexes.get(hex)?.place?.majorCity ? (rules.fortLostModifiers[Math.min(below, rules.fortLostModifiers.length - 1)] ?? 0) : 0;
      if (city !== 0) mods.push({ why: "city", by: city });
      if (squad) mods.push({ why: "squad", by: rules.squads!.fieldModifier });
      roll = mods.reduce((n, m) => n + m.by, die(d));
      const row = rules.brokenDown.find((r) => roll <= r.upTo) ?? rules.brokenDown[rules.brokenDown.length - 1]!;
      if (facility) {
        where = facility.kind;
        repaired = Math.ceil((toe * percentOf(facility.kind === "major" ? row.major : row.temporary, toe)) / 100 - 1e-9);
      } else {
        where = "field";
        if (truckOfWreck(w0.type)) {
          fieldTrucks(d, side, hex, list, die(d));
          continue;
        }
        if (kind === "recce") repaired = row.fieldRecce ?? 0;
        else repaired = Math.ceil((toe * percentOf(row.fieldTank, toe)) / 100 - 1e-9);
      }
    }
    repaired = Math.min(repaired, toe);
    if (!w0.destroyed) dice.push(one("repair", mods.reduce((n, m) => n - m.by, roll), { side, mods, got: repaired }));
    junked = Math.min(junked, toe - repaired);
    d.events.push({ type: "RepairAttempt", side, hex, elementType: w0.type, where, destroyed: w0.destroyed, roll, attempted: toe, repaired, junked, dice });
    if (repaired + junked === 0) continue;
    // Take the repaired points, then the junked ones, out of the wrecks, and send the repaired ones off.
    let fix = repaired;
    let junk = junked;
    for (const w of list) {
      const n = Math.min(w.toe, fix);
      w.toe -= n;
      fix -= n;
      // Repaired trucks are back on the road at once; other points rejoin their unit later.
      const truck = truckOfWreck(w.type);
      if (truck) trucksBack(d, side, hex, truck, n, w.unitId);
      const j = Math.min(w.toe, junk);
      w.toe -= j;
      junk -= j;
    }
    if (repaired > 0 && !truckOfWreck(w0.type)) newReplacements(d, side, hex, w0.type, repaired, w0.unitId, !w0.destroyed);
  }
  d.s.brokenDown = d.s.brokenDown.filter((w) => w.toe > 0);
  for (const w of d.s.brokenDown) delete w.idle;
  mergeWrecks(d);
}

// ---------------------------------------------------------------- replacements

/** Can replacement points of this type (and the others they fit, 20.67) fill an element of type `t`? */
export function canFill(r: { readonly type: string; readonly fits?: readonly string[] }, t: string): boolean {
  // An upgraded infantry unit is made good with the same points as before (20.77).
  const plain = plainType(t);
  return plainType(r.type) === plain || (r.fits?.includes(plain) ?? false);
}

type Points = Pick<ReplacementPoints, "type"> & Partial<Pick<ReplacementPoints, "fits" | "mended" | "repaired">>;

/** Can guns of this type stand in a heavy weapons unit together with infantry (20.3)? */
const isGun = (content: GameContent, type: string) => ["gun", "antitank", "antiaircraft"].includes(content.elementTypes[type]?.kind ?? "");

/** What one strength point of type `t` in the unit costs in these replacement points (20.3), or null if they cannot make one. */
export function refillCost(content: GameContent, u: Pick<Unit, "id" | "nation" | "size">, r: Points, t: string): { readonly points: number; readonly gun?: boolean; readonly drill?: number } | null {
  const same = canFill(r, t);
  const row = content.rules.training?.costs?.[plainType(t)];
  if (!row) return same ? { points: 1 } : null;
  if ((r.mended || r.repaired) && plainType(r.type) === plainType(t)) return { points: 1 };
  const p = content.elementTypes[r.type];
  const own = p?.kind === row.by && (row.by === "recce" ? same : !p.nation || p.nation === u.nation);
  if (!own) return null;
  const points = row.except?.[u.id] ?? (u.size === "company" ? row.company : undefined) ?? row.points;
  return { points, ...(row.gun ? { gun: true } : {}), ...(row.drill ? { drill: row.drill } : {}) };
}

/** Gun points in the hex that can go into a heavy weapons unit with infantry: those meant for it first, then those meant for nobody. */
function gunsFor(content: GameContent, state: GameState, u: Unit, hex: HexId): ReplacementPoints[] {
  return state.replacements
    .filter((x) => x.side === u.side && x.hex === hex && x.toe > 0 && x.trainingLeft <= 0 && !x.addOn && !x.upgrade && isGun(content, x.type) && (x.unitId === u.id || x.unitId === null))
    .sort((a, b) => Number(a.unitId === null) - Number(b.unitId === null) || a.id.localeCompare(b.id));
}
export function gunPointsFor(content: GameContent, state: GameState, u: Unit, hex: HexId): number {
  return gunsFor(content, state, u, hex).reduce((n, x) => n + x.toe, 0);
}
export function useGuns(d: Draft, u: Unit, hex: HexId, n: number) {
  for (const x of gunsFor(d.content, d.s as GameState, u, hex) as Mut<ReplacementPoints>[]) {
    const take = Math.min(n, x.toe);
    x.toe -= take;
    n -= take;
  }
}

/** Do guns meant for this unit wait there for infantry to man them (20.3)? */
function waitsForCrew(content: GameContent, u: Unit, r: ReplacementPoints): boolean {
  return isGun(content, r.type) && u.elements.some((e) => !e.addOn && e.toe < e.max && content.rules.training?.costs?.[plainType(e.type)]?.gun);
}

/** Points go to commandos of themselves only while these are in the home port to train them (27.76). */
const comesBy = (content: GameContent, u: Unit, c: { readonly drill?: number } | null) => !!c && (!c.drill || inHomePort(content, u.hex));

/** Room in the unit for points like these. */
function room(content: GameContent, u: Unit, pts: Points): number {
  let n = 0;
  // Added guns take only points sent to them (19.83).
  for (const e of u.elements) if (comesBy(content, u, refillCost(content, u, pts, e.type)) && !e.addOn) n += Math.max(0, e.max - e.toe);
  return n;
}

export function newReplacements(d: Draft, side: Side, hex: HexId, type: string, toe: number, fromUnit: string, brokeDown: boolean) {
  const state = d.s as GameState;
  const own = state.units[fromUnit];
  // Repaired points need no training (22.5).
  const mended = d.content.elementTypes[type]?.kind === "recce" ? { mended: true as const } : {};
  for (const x of shareOut(d, side, hex, { type, ...mended }, toe, own ? fromUnit : null))
    d.s.replacements.push({ id: `rp${d.s.nextId++}`, side, hex, type, toe: x.toe, unitId: x.unitId, trainingLeft: 0, ...mended, ...(brokeDown && x.unitId === fromUnit ? { repaired: true as const } : {}) });
}

/** Points go first where they fit one for one, then where they cost more, then where a gun is needed too, last into units with another model of the weapon (19.64). */
function fitOrder(content: GameContent, u: Unit, pts: Points): number {
  let best = 3;
  for (const e of u.elements) {
    if (e.addOn || e.toe >= e.max) continue;
    const c = refillCost(content, u, pts, e.type);
    if (c) best = Math.min(best, c.gun ? 2 : c.points > 1 ? 1 : 0);
  }
  return best;
}

/** The units that replacement points in a hex are meant for: the owner's choice among those with room, by itself the nearest, or the one they came from (20.41). */
export function shareOut(d: Draft, side: Side, hex: HexId, pts: Points, toe: number, from: string | null = null): { unitId: string | null; toe: number }[] {
  const own = !isForeign(d.content, side, pts.type);
  const options = Object.values((d.s as GameState).units)
    .filter((u) => u.side === side && (room(d.content, u, pts) > 0 || (own && otherModelRoom(d.content, u, pts.type) > 0)))
    .sort((a, b) => Number(b.id === from) - Number(a.id === from) || fitOrder(d.content, a, pts) - fitOrder(d.content, b, pts) || hexDistance(a.hex, hex) - hexDistance(b.hex, hex) || a.id.localeCompare(b.id))
    .map((u) => u.id);
  if (options.length === 0) return [{ unitId: null, toe }];
  const suggested = { ask: "assign" as const, shares: options.map((_, i) => (i === 0 ? toe : 0)) };
  const { shares } = options.length > 1 ? ask(d, side, { ask: "assign", hex, type: pts.type, toe, options, suggested }) : suggested;
  return options.map((unitId, i) => ({ unitId, toe: shares[i]! })).filter((x) => x.toe > 0);
}

/** Replacement points stop alone only this far from any enemy combat unit. */
const LONE_POINTS_DISTANCE = 6;

interface PointsFuel {
  /** Fuel for each 5 CP; 0 on foot and in the Land Game. */
  readonly rate: number;
  readonly full: number;
  /** In the tanks and in the hex. */
  readonly have: number;
  /** CP that takes them. */
  readonly budget: number;
}

/** Fuel at hand for vehicles on their way to a unit (20.45); their tanks hold enough for one CPA (49.14). */
function pointsFuel(content: GameContent, state: GameState, r: ReplacementPoints): PointsFuel {
  const rate = state.logistics && content.rules.logistics && !isFootElement(content, r as unknown as Element) ? r.toe * fuelRateOf(content, r.type) : 0;
  if (rate <= 0) return { rate: 0, full: 0, have: 0, budget: Infinity };
  const block = content.rules.logistics!.fuelBlockCp;
  const full = (rate * (content.elementTypes[r.type]?.cpa ?? 0)) / block;
  const have = Math.min(full, r.tank ?? full) + availableAt(content, state, r.side, r.hex, "fuel");
  return { rate, full, have, budget: Math.floor(have / rate + 1e-9) * block };
}

/** The hex gives what it can, for the way and to fill up; the tanks the rest. */
function payPointsFuel(d: Draft, r: Mut<ReplacementPoints>, fuel: PointsFuel, cost: number) {
  if (fuel.rate <= 0) return;
  const tank = Math.min(fuel.full, r.tank ?? fuel.full);
  const need = fuelFor(d.content, fuel.rate, 0, cost);
  const got = takeAt(d, r.side, r.hex, "fuel", need + fuel.full - tank);
  r.tank = Math.max(0, Math.round((tank + got - need) * 100) / 100);
}

/** Vehicles on their way to a unit break down like any others (21.11). */
function pointsBreakDown(d: Draft, r: Mut<ReplacementPoints>, path: readonly HexId[]) {
  const { content } = d;
  const state = d.s as GameState;
  const table = content.rules.breakdown;
  const own = [...breakdownGroups(content, [{ type: r.type, toe: r.toe, max: r.toe }], state.clock.turn).keys()][0];
  if (!table || own === undefined || path.length < 2) return;
  const points = Math.round(pathBreakdown(content, table, path, state));
  if (points <= table.checkAbove) return;
  const sand = sandstormCost(content, state, "vehicle", path);
  const shift = own + (state.weather?.kind === "hot" ? 1 : 0) + sandstormShift(state, { groundCp: sand.all, sandstormCp: sand.storm });
  const thrown = twoDice(d);
  const { percent, lost } = breakdownLoss(table, Math.min(breakdownColumnOf(table, points) + shift, table.columns.length - 1), thrown.twoDigit, r.toe);
  d.events.push({ type: "ReplacementsBrokeDown", id: r.id, side: r.side, hex: r.hex, elementType: r.type, toe: lost, dice: [tens("breakdown", thrown, { side: r.side, got: percent })] });
  if (lost <= 0) return;
  if (r.tank !== undefined) r.tank = Math.round(((r.tank * (r.toe - lost)) / r.toe) * 100) / 100;
  r.toe -= lost;
  addWreck(d, { side: r.side, origin: r.side, hex: r.hex, unitId: r.unitId ?? "", type: r.type, toe: lost, destroyed: false });
}

/** Truck Convoy Movement Phase: replacement points travel towards their unit (20.46). */
export function moveReplacements(d: Draft, side: Side) {
  const { content } = d;
  const state = d.s as GameState;
  const enemies = enemyCombatHexes(content, state, side);
  const friends = friendlyCombatHexes(content, state, side);
  const zoc = zocMap(content, state, otherSide(side));
  const enemyWithin = (h: HexId, n: number) => [...enemies].some((e) => hexDistance(e, h) <= n);
  // Guards and headquarters of the enemy bar the way too, and so do its replacements that can fight (20.42).
  const taken = new Set([...Object.values(state.units).filter((u) => u.side !== side && !u.raider).map((u) => u.hex), ...pointHexes(content, state, otherSide(side))]);
  for (const r of d.s.replacements) {
    if (r.side !== side || r.trainingLeft > 0 || r.order === null || r.toe <= 0) continue;
    const unit = r.unitId ? state.units[r.unitId] : undefined;
    const goal = r.order ?? unit?.hex;
    if (!goal || goal === r.hex) {
      delete r.ride;
      continue;
    }
    // They end their move with friendly troops, or well away from the enemy: alone near the front they would only be
    // taken (20.42b), and no player would leave them there.
    const safe = (h: HexId) => !!r.order || h === goal || friends.has(h) || !enemyWithin(h, LONE_POINTS_DISTANCE);
    if (r.ride && drive(d, r, goal, safe)) continue;
    const cpa = ((unit && unitCpa(content, unit)) || (content.elementTypes[r.type]?.cpa ?? 0)) - (r.cpSpent ?? 0);
    if (cpa <= 0) continue;
    // Men on foot walk (8.17); vehicles burn fuel, from the hex or from their tanks (20.45).
    const type = content.elementTypes[r.type];
    const cls = type && isFootElement(content, r as unknown as Element) && cpa + (r.cpSpent ?? 0) <= content.rules.motorized.infantryCpa / 2 ? "foot" : "vehicle";
    const fuel = pointsFuel(content, state, r as ReplacementPoints);
    // Never into an enemy zone of control unless a friendly unit holds the hex (20.42a).
    const reach = search(content, r.hex, {
      cls,
      budget: Math.min(cpa, fuel.budget),
      blocked: (h) => taken.has(h) || (zoc.has(h) && !friends.has(h)),
      stopsIn: () => false,
      ground: state,
      extraCost: (h) => truckMineCost(content, state, side, h, cpa),
    });
    let best = r.hex;
    for (const h of reach.cost.keys()) if (safe(h) && hexDistance(h, goal) < hexDistance(best, goal)) best = h;
    // Vehicles that would end their move with tanks too empty for another Stage stop where there is fuel, if that is on the way.
    if (fuel.rate > 0 && best !== r.hex && best !== goal) {
      const wet = (h: HexId) => h !== r.hex && safe(h) && hexDistance(h, goal) < hexDistance(r.hex, goal) && availableAt(content, state, side, h, "fuel") >= fuel.rate;
      const left = fuel.have - fuelFor(content, fuel.rate, 0, reach.cost.get(best)!);
      if (left < fuel.full && !wet(best)) {
        const stop = [...reach.cost.keys()].filter(wet).sort((a, b) => hexDistance(a, goal) - hexDistance(b, goal))[0];
        if (stop) best = stop;
      }
    }
    // Caught out where they stand: fall back to the nearest safe hex to their unit, even if farther from it.
    if (best === r.hex && !safe(r.hex)) {
      let bd = Infinity;
      for (const h of reach.cost.keys()) if (safe(h) && hexDistance(h, goal) < bd) [best, bd] = [h, hexDistance(h, goal)];
    }
    if (best === r.hex) continue;
    const path = pathTo(reach, best) ?? [];
    payPointsFuel(d, r, fuel, reach.cost.get(best)!);
    d.events.push({ type: "ReplacementsMoved", id: r.id, side, from: r.hex, to: best });
    r.hex = best;
    pointsBreakDown(d, r, path);
    trucksInMines(d, side, path, "replacements", () => {
      r.toe -= 1;
    });
  }
  d.s.replacements = d.s.replacements.filter((r) => r.toe > 0);
}

/** The owner says where replacement points go instead of straight to their unit: a hex, or nowhere (null). */
export function orderReplacements(d: Draft, side: Side, id: string, to: HexId | null | undefined, convoyId?: string): string | null {
  const p = d.s.pending;
  const r = d.s.replacements.find((x) => x.id === id && x.side === side);
  if ((p.kind !== "movement" && p.kind !== "convoys") || p.side !== side) return "Orders for replacements are given in your own movement";
  if (!r) return "No such replacement points of yours";
  if (to && !mapIndex(d.content).hexes.has(to)) return `${to} is not on the map`;
  const seat = convoyId ? rideError(d.content, d.s as GameState, r as ReplacementPoints, convoyId, to) : null;
  if (seat) return seat;
  if (to === undefined) delete r.order;
  else r.order = to;
  if (convoyId) r.ride = convoyId;
  else delete r.ride;
  return null;
}

/** Taking in replacements costs the unit time: a CP for every couple of points (19.68). */
function spendTime(d: Draft, unit: Mut<Unit>, n: number) {
  const perCp = d.content.rules.training?.absorbPerCp;
  if (!perCp) return;
  const over = () => Math.max(0, unit.cpSpent - unitCpa(d.content, unit as Unit));
  const before = over();
  unit.cpSpent += Math.ceil(n / perCp);
  unit.cohesion -= over() - before;
}

/** Points of the same kind on their way to the same unit are one batch: two may be needed for one strength point (20.3). */
function joinPoints(d: Draft) {
  const seen = new Map<string, Mut<ReplacementPoints>>();
  for (const r of d.s.replacements) {
    if (!r.unitId || r.trainingLeft > 0 || r.repaired || r.addOn || r.upgrade || r.spent) continue;
    const key = [r.side, r.hex, r.type, r.unitId, r.group ?? "", r.mended ?? "", r.drill ?? "", r.order ?? "", r.ride ?? ""].join("|");
    const first = seen.get(key);
    if (!first) seen.set(key, r);
    else {
      if (first.tank !== undefined && r.tank !== undefined) first.tank += r.tank;
      else delete first.tank;
      first.toe += r.toe;
      r.toe = 0;
    }
  }
  d.s.replacements = d.s.replacements.filter((r) => r.toe > 0);
}

/** Organization Phase: replacement points in their unit's hex join it (20.49). Units lost meanwhile hand them on. */
export function absorbReplacements(d: Draft) {
  const { content } = d;
  const state = d.s as GameState;
  absorbUpgrades(d);
  reopenCaptured(d);
  const more: Mut<ReplacementPoints>[] = [];
  joinPoints(d);
  for (const r of d.s.replacements) {
    const trained = (c: { readonly drill?: number } | null) => !!c && (r.drill ?? 0) >= (c.drill ?? 0);
    if (r.toe <= 0) continue; // guns that went to a heavy weapons unit with infantry
    if (r.upgrade || inReserve(content, state, r)) continue;
    const unit = r.unitId ? d.s.units[r.unitId] : undefined;
    // Points sent to added guns: only there, while the unit (and its battalion) is still about.
    const slot = (e: { readonly type: string; readonly addOn?: boolean; readonly group?: string }) =>
      r.addOn ? !!e.addOn && e.type === r.type && (e.group ?? undefined) === (r.group ?? undefined) : !e.addOn && !!unit && trained(refillCost(content, unit as Unit, r, e.type));
    const open = unit ? unit.elements.some((e) => slot(e) && e.toe < e.max) : false;
    if (r.addOn && !open) {
      delete r.addOn;
      delete r.group;
    }
    if (unit && !open && waitsForCrew(content, unit as Unit, r)) continue;
    if (unit && !open && (isCaptured(content, r) || otherModelRoom(content, unit as Unit, r.type, r.group) > 0)) {
      if (unit.hex !== r.hex || r.trainingLeft > 0) continue;
      const n = absorbCaptured(content, unit, r);
      if (n > 0) {
        spendTime(d, unit, n);
        d.events.push({ type: "ReplacementsAbsorbed", id: r.id, unitId: unit.id, elementType: r.type, toe: n });
      }
      // The rest wait for new orders.
      r.unitId = null;
      delete r.group;
      continue;
    }
    if (!unit || !open) {
      // Their unit is gone or full: they are assigned anew at once (20.41).
      const [first, ...others] = shareOut(d, r.side, r.hex, r, r.toe);
      r.unitId = first!.unitId;
      r.toe = first!.toe;
      delete r.repaired;
      for (const x of others) more.push({ ...r, id: `rp${d.s.nextId++}`, unitId: x.unitId, toe: x.toe });
      continue;
    }
    if (unit.hex !== r.hex || r.trainingLeft > 0) continue;
    let n = 0;
    let used = 0;
    for (const e of unit.elements) {
      if (!slot(e) || r.toe <= 0) continue;
      const cost = r.addOn ? { points: 1, gun: false } : refillCost(content, unit as Unit, r, e.type)!;
      // An over-strength unit (O@n) absorbs nothing until it is below its maximum.
      let add = Math.max(0, Math.min(Math.floor(r.toe / cost.points), e.max - e.toe));
      if (cost.gun) {
        add = Math.min(add, gunPointsFor(content, state, unit as Unit, r.hex));
        useGuns(d, unit as Unit, r.hex, add);
      }
      e.toe += add;
      r.toe -= add * cost.points;
      n += add;
      used += add * (cost.points + (cost.gun ? 1 : 0));
    }
    if (n <= 0) continue;
    spendTime(d, unit, used);
    d.events.push({ type: "ReplacementsAbsorbed", id: r.id, unitId: unit.id, elementType: r.type, toe: n });
  }
  d.s.replacements = [...d.s.replacements, ...more].filter((r) => r.toe > 0);
}

/** Replacement points caught alone by an enemy combat unit are lost. */
export function overrunReplacements(d: Draft, hex: HexId, by: Side) {
  const state = d.s as GameState;
  if (Object.values(state.units).some((u) => u.side !== by && u.hex === hex && combatToe(d.content, u) > 0)) return;
  const taken: { type: string; toe: number }[] = [];
  for (const r of d.s.replacements) {
    if (r.hex !== hex || r.side === by) continue;
    d.events.push({ type: "ReplacementsLost", id: r.id, side: r.side, hex, toe: r.toe });
    taken.push({ type: r.type, toe: r.toe });
    r.toe = 0;
  }
  // Tanks and guns among them change hands (28.3).
  takeWeapons(d, by, hex, taken);
  d.s.replacements = d.s.replacements.filter((r) => r.toe > 0);
}

/** Start of each Operations Stage: wrecks may be towed again. */
export function resetTowing(d: Draft) {
  for (const w of d.s.brokenDown) w.towed = false;
  for (const r of d.s.replacements) delete r.cpSpent;
}

export type { ReplacementPoints };

/** Field repair of broken-down trucks in a hex (22.23): a 2 mends one light or medium point; a 1 two of them, or one heavy. */
function fieldTrucks(d: Draft, side: Side, hex: HexId, list: Wreck[], roll: number) {
  const have = (k: TruckType) => list.filter((w) => truckOfWreck(w.type) === k).reduce((n, w) => n + w.toe, 0);
  // A 2 mends a light or medium point; a 1 two of them, or a heavy one. The owner's pick, the first by itself.
  const choices: Trucks[] = [];
  const most = Math.min(roll === 1 ? 2 : roll === 2 ? 1 : 0, have("light") + have("medium"));
  if (most > 0) for (let m = Math.min(most, have("medium")); m >= 0 && most - m <= have("light"); m--) choices.push({ light: most - m, medium: m, heavy: 0 });
  if (roll === 1 && have("heavy") > 0) choices.splice(most >= 2 ? choices.length : 0, 0, { light: 0, medium: 0, heavy: 1 });
  const plan: Trucks = choices.length > 1 ? choices[ask(d, side, { ask: "mend", hex, options: choices, suggested: { ask: "mend", pick: 0 } }).pick]! : (choices[0] ?? { light: 0, medium: 0, heavy: 0 });
  let repaired = 0;
  for (const k of ["heavy", "medium", "light"] as const) {
    let n = plan[k];
    for (const w of list) {
      if (n <= 0) break;
      if (truckOfWreck(w.type) !== k) continue;
      const m = Math.min(n, w.toe);
      w.toe -= m;
      n -= m;
      repaired += m;
      trucksBack(d, side, hex, k, m, w.unitId);
    }
  }
  const attempted = list.reduce((n, w) => n + w.toe, 0) + repaired;
  d.events.push({ type: "RepairAttempt", side, hex, elementType: "truck", where: "field", destroyed: false, roll, attempted, repaired, junked: 0, dice: [one("repairTrucks", roll, { side, got: repaired })] });
}


