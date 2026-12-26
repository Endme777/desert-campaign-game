/**
 * Land units in the boxes west of the map (8.8): Tripolitania, Tripoli, Gabes
 * and Tunis. Only their owner's side may go there. The way is counted in
 * Operations Stages of a full CPA's march each, by how fast the unit is
 * (8.89); a unit between two boxes may halt or turn back.
 *
 * A unit off the map is out of the reach of everything on it: it is kept
 * apart from the units on the map until it comes back along the coast road.
 */
import type { GameContent, Side } from "./content.js";
import type { Draft, Mut } from "./draft.js";
import type { HexId } from "./hex.js";
import { fuelFor, fuelRate, newUnitLogistics, payMoveFuel, waterVehicles } from "./logistics.js";
import { fitsStack } from "./movement.js";
import type { GameState, OffMapUnit, Unit } from "./state.js";
import { draw, fuelAvailable } from "./supply.js";
import { fuelPerBlock, unitCpa } from "./units.js";

/** The end of the boxes' road that is the map's edge. */
export const MAP_EDGE = "map";

/** Stages of marching between two boxes, or a box and the map (8.89): for a CPA of 25 or more, 15 or more, or less. */
export function offMapStages(content: GameContent, unit: Unit, from: string, to: string): number | null {
  const off = content.scenario.offMap;
  const row = off?.stages.find((r) => (r.between[0] === from && r.between[1] === to) || (r.between[0] === to && r.between[1] === from));
  if (!row) return null;
  const cpa = unitCpa(content, unit);
  return row.stages[cpa >= 25 ? 0 : cpa >= 15 ? 1 : 2];
}

/** Fuel the whole march takes: each Stage a full CPA. */
function marchFuel(content: GameContent, state: GameState, unit: Unit, stages: number): number {
  const cpa = unitCpa(content, unit);
  if (state.logistics) return fuelFor(content, fuelRate(content, unit), 0, cpa) * stages;
  return fuelPerBlock(content, unit) * stages;
}

const inMovement = (state: GameState, side: Side) => state.pending.kind === "movement" && state.pending.side === side;

/** Why the unit cannot march there now, or null. `to` null: halt where it is, between two boxes. */
export function offMapMarchError(content: GameContent, state: GameState, side: Side, unitId: string, to: string | null): string | null {
  const off = content.scenario.offMap;
  if (!off || off.side !== side) return "Only the Axis may use the boxes west of the map (8.82)";
  if (!inMovement(state, side)) return "Only in your own movement";
  const away = state.offMap?.find((o) => o.unit.id === unitId && o.unit.side === side);
  if (away) {
    if (to === null) return away.to === undefined ? "It is not on the march" : null;
    if (away.to !== undefined) return to === away.at || to === away.to ? null : "On the way it can only go on or turn back (8.84)";
    if (to === away.at) return "It is there already";
    return offMapStages(content, away.unit, away.at, to) === null ? "No way goes there" : null;
  }
  const u = state.units[unitId];
  if (!u || u.side !== side || to === null || to === MAP_EDGE) return "No such unit";
  if (u.garrison || u.raider || unitCpa(content, u) <= 0) return `${u.name} cannot leave its place`;
  if (u.hex !== off.edge || u.cpSpent > 0 || u.movedThisSegment) return `A unit leaves the map from ${off.edge}, where it has to start the Stage (8.85)`;
  if (u.frozen || u.pinnedThisStage || u.engaged) return `${u.name} is held where it is`;
  const stages = offMapStages(content, u, MAP_EDGE, to);
  if (stages === null) return "No way goes there";
  return null;
}

/** Give the order; the first Stage's march is done with the others' at the end of the movement. An error leaves all as it was. */
export function marchOffMap(d: Draft, side: Side, unitId: string, to: string | null): string | null {
  const err = offMapMarchError(d.content, d.s as GameState, side, unitId, to);
  if (err) return err;
  const list = (d.s.offMap ??= []) as Mut<OffMapUnit>[];
  const away = list.find((o) => o.unit.id === unitId);
  if (away) {
    if (to === null) away.halted = true;
    else {
      delete away.halted;
      if (away.to === undefined) {
        away.to = to;
        away.gone = 0;
        away.stages = offMapStages(d.content, away.unit as Unit, away.at, to)!;
      } else if (to === away.at) {
        // Back again: what it has gone is what it has to go.
        away.at = away.to;
        away.to = to;
        away.gone = away.stages! - away.gone!;
      }
    }
    return null;
  }
  const u = d.s.units[unitId]!;
  const stages = offMapStages(d.content, u as Unit, MAP_EDGE, to!)!;
  // The fuel for all of the way comes along: there is none to be had between the boxes.
  const need = marchFuel(d.content, d.s as GameState, u as Unit, stages);
  if (d.s.logistics) {
    const spent = u.cpSpent;
    // Finding the well useless costs the CP, so that order counts (52.14, 52.16).
    if (!waterVehicles(d, u)) return u.cpSpent > spent ? null : `${u.name} has no water for its vehicles`;
    if (!payMoveFuel(d, u, unitCpa(d.content, u as Unit) * stages)) return `${u.name} has no fuel for that march (${need} points)`;
  } else if (need > 0 && (fuelAvailable(d.content, d.s as GameState, u as Unit) < need || !draw(d, u as Unit, "fuel", need))) return `${u.name} has no fuel for that march (${need} points)`;
  delete d.s.units[unitId];
  list.push({ unit: u, at: MAP_EDGE, to: to!, gone: 0, stages });
  d.events.push({ type: "LeftMap", unitId, name: u.name, side, to: nameOf(d.content, to!) });
  return null;
}

export function nameOf(content: GameContent, box: string): string {
  return content.scenario.offMap?.boxes.find((b) => b.id === box)?.name ?? "the map";
}

/** The Stage's march of everyone who is under way, at the end of the side's movement. */
export function offMapMarches(d: Draft, side: Side) {
  const off = d.content.scenario.offMap;
  if (!off || off.side !== side || !d.s.offMap) return;
  for (const o of [...d.s.offMap]) {
    if (o.unit.side !== side || o.to === undefined || o.halted) continue;
    o.gone = Math.min(o.stages!, o.gone! + 1);
    if (o.gone < o.stages!) continue;
    if (o.to !== MAP_EDGE) {
      o.at = o.to;
      delete o.to;
      delete o.gone;
      delete o.stages;
      d.events.push({ type: "ReachedBox", unitId: o.unit.id, name: o.unit.name, side, at: nameOf(d.content, o.at) });
      continue;
    }
    // Onto the coast road, the first hex with room (8.85); with the enemy on all of it they wait.
    const state = d.s as GameState;
    const free = (h: HexId) => !Object.values(state.units).some((x) => x.hex === h && x.side !== side);
    const hex = off.road.find((h) => free(h) && fitsStack(d.content, state, { ...(o.unit as Unit), hex: h }, h)) ?? off.road.find(free);
    if (!hex) continue;
    const back = { ...o.unit, hex, cpSpent: unitCpa(d.content, o.unit as Unit), fuelPaidTo: 0, movedThisSegment: true, breakdownPoints: 0, breakdownColumn: -1, sandstormCp: 0 } as Mut<Unit>;
    // The boxes are full of supplies (8.88): it comes with full tanks and its ammunition.
    if (d.s.logistics) back.log = newUnitLogistics(d.content, back as Unit, false) as Mut<NonNullable<Unit["log"]>>;
    d.s.units[back.id] = back;
    d.s.offMap = d.s.offMap.filter((x) => x.unit.id !== back.id);
    d.events.push({ type: "UnitArrived", unitId: back.id, name: back.name, side, hex });
  }
}
