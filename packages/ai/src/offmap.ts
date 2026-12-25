/**
 * The boxes west of the map (8.8): the boxes are full of supplies, so an Axis
 * unit at the map's edge that has run dry, with the enemy far away, marches to
 * the nearest box and comes back with full tanks and its ammunition.
 */
import type { Command, GameContent, GameState, Side } from "@desert/engine";
import { ammoCapacity, combatToe, fuelRate, hexDistance, MAP_EDGE, offMapMarchError, offMapStages } from "@desert/engine";

/** The enemy must be at least this far from the edge before a unit leaves the front to refill. */
const SAFE_FROM_EDGE = 12;

export function planOffMap(content: GameContent, state: GameState, side: Side): Command | null {
  const off = content.scenario.offMap;
  if (!off || off.side !== side || state.pending.kind !== "movement" || !state.logistics) return null;
  // Back from a box as soon as it is there.
  for (const o of state.offMap ?? []) {
    if (o.unit.side !== side || o.to !== undefined) continue;
    if (offMapMarchError(content, state, side, o.unit.id, MAP_EDGE) === null) return { type: "MarchOffMap", side, unitId: o.unit.id, to: MAP_EDGE };
  }
  if (Object.values(state.units).some((u) => u.side !== side && combatToe(content, u) > 0 && hexDistance(u.hex, off.edge) < SAFE_FROM_EDGE)) return null;
  for (const u of Object.values(state.units).sort((a, b) => a.id.localeCompare(b.id))) {
    if (u.side !== side || u.hex !== off.edge || !u.log || combatToe(content, u) <= 0) continue;
    // Some units burn no fuel: their empty tanks say nothing, and the boxes could not fill them either.
    const dry = u.log.hungryTurns > 0 || u.log.dryStages > 0 || (u.log.fuel <= 0 && fuelRate(content, u) > 0) || (u.log.ammo <= 0 && ammoCapacity(content, u) > 0);
    if (!dry) continue;
    const near = off.boxes.map((b) => b.id).sort((a, b) => (offMapStages(content, u, MAP_EDGE, a) ?? 99) - (offMapStages(content, u, MAP_EDGE, b) ?? 99));
    const box = near.find((b) => offMapMarchError(content, state, side, u.id, b) === null);
    if (box) return { type: "MarchOffMap", side, unitId: u.id, to: box };
  }
  return null;
}
