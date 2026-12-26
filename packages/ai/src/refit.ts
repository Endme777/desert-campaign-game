/**
 * First line trucks lost to breakdowns are made good from a convoy in the hex
 * (8.97, 53.11): in the Reorganization Segment a unit that has fallen short of
 * riding takes medium and heavy Truck Points from a convoy standing with it.
 * Only units that were nearly or fully motorized are refitted, so the supply
 * fleet is not spent on infantry meant to walk. Replacement points far from
 * their unit ride in an empty convoy (20.44).
 */
import type { Command, GameContent, GameState, Side, Trucks } from "@desert/engine";
import { footToe, hexDistance, inReorganization, mayRide, motorizationPoints, rideError, shiftTrucksError, totalTrucks } from "@desert/engine";
import { reserve } from "./quartermaster.js";

/** A unit is refitted when it still has this share of the trucks it needs to ride. */
const NEARLY_MOTORIZED = 0.75;

export function planRefitTrucks(content: GameContent, state: GameState, side: Side): Command | null {
  const logi = state.logistics;
  if (!logi || !inReorganization(state, side)) return null;
  const convoys = logi.convoys.filter((c) => c.side === side && c.cpSpent === 0 && c.trucks.medium + c.trucks.heavy > 0);
  if (convoys.length === 0) return null;
  for (const u of Object.values(state.units).sort((a, b) => a.id.localeCompare(b.id))) {
    if (u.side !== side || u.raider || !u.hex) continue;
    const foot = footToe(content, u);
    const have = motorizationPoints(u);
    if (foot <= 0 || have >= foot || have < foot * NEARLY_MOTORIZED) continue;
    for (const c of convoys.filter((x) => x.hex === u.hex).sort((a, b) => a.id.localeCompare(b.id))) {
      const need = foot - have;
      const medium = Math.min(need, c.trucks.medium);
      const heavy = Math.min(need - medium, c.trucks.heavy);
      const trucks: Trucks = { light: 0, medium, heavy };
      if (medium + heavy > 0 && shiftTrucksError(content, state, side, c.id, u.id, trucks) === null) return { type: "ShiftTrucks", side, from: c.id, to: u.id, trucks };
    }
  }
  return null;
}

/** Replacement points this far from their unit ride in an idle convoy rather than walk (20.44). */
const RIDE_FROM = 8;

/**
 * Trained men on foot far from their unit get a lift in a convoy standing with them that carries nothing but at least
 * half its own fuel and water: men are not taken out in trucks that would stop at the first hex without fuel. The
 * fewest trucks that seat them go.
 */
export function planRides(content: GameContent, state: GameState, side: Side): Command | null {
  const logi = state.logistics;
  if (!logi || state.pending.kind !== "movement") return null;
  const idle = logi.convoys.filter((c) => {
    if (c.side !== side || c.cpSpent !== 0 || c.cargo.ammo + c.cargo.stores > 0) return false;
    const keep = reserve(content, c);
    return c.cargo.fuel >= keep.fuel / 2 && c.cargo.water >= keep.water / 2 && c.cargo.fuel <= keep.fuel + 1e-6 && c.cargo.water <= keep.water + 1e-6;
  });
  if (idle.length === 0) return null;
  for (const r of [...state.replacements].sort((a, b) => a.id.localeCompare(b.id))) {
    if (r.side !== side || r.ride || r.order !== undefined || !r.unitId || !mayRide(content, r)) continue;
    // Not out to raiders behind the enemy's lines, where the trucks would take them into his hands.
    const unit = state.units[r.unitId];
    const goal = unit?.hex;
    if (!goal || unit.raider || hexDistance(r.hex, goal) < RIDE_FROM) continue;
    for (const c of idle.filter((x) => x.hex === r.hex).sort((a, b) => totalTrucks(a.trucks) - totalTrucks(b.trucks) || a.id.localeCompare(b.id))) {
      if (rideError(content, state, r, c.id, undefined) === null) return { type: "OrderReplacements", side, replacementsId: r.id, convoyId: c.id };
    }
  }
  return null;
}
