/**
 * Vehicles left behind in a salt marsh (8.44, 53.3).
 *
 * - Most vehicles go into a salt marsh along roads and tracks only. Troops
 *   that have to fall back may cross one all the same: their tanks, guns and
 *   trucks stay where they went in, the infantry goes on, on foot.
 * - At the end of the phase the infantry gives up and what was left behind
 *   is the enemy's, if he has combat units within three hexes of the marsh
 *   and the owner has none (53.31).
 * - A unit with engineers next to it, not in a marsh itself, gets one kind of
 *   vehicle or gun out for 10 CP, with no enemy combat unit next to either
 *   (53.32).
 */
import type { GameContent, Side } from "./content.js";
import { otherSide } from "./content.js";
import { hasEngineers } from "./construction.js";
import type { Draft, Mut } from "./draft.js";
import type { HexId } from "./hex.js";
import { neighbourIds } from "./hex.js";
import { pool, setPool } from "./depots.js";
import { fuelLeftIn, TRUCK_TYPES } from "./logistics.js";
import { mapIndex } from "./map-index.js";
import { stepCost } from "./movement.js";
import { addWreck, newReplacements, returnTrucks, truckOfWreck, truckWreckType } from "./repair.js";
import type { BrokenDown, GameState, Unit } from "./state.js";
import { combatToe, elementType, isCombatUnit, moverOf, unitCpa } from "./units.js";
import { linkAt } from "./works.js";

type MUnit = Mut<Unit>;

/** CP to get something out, and how far off the enemy may be to take it (53.31, 53.32). */
const RECOVER_CP = 10;
const TAKEN_WITHIN = 3;

export function isMarsh(content: GameContent, hex: HexId): boolean {
  return mapIndex(content).hexes.get(hex)?.terrain.vehiclesOnlyOnTrack === true;
}

/** The first hex of the way that these vehicles cannot drive into, being a marsh without a track from the hex before. */
export function strandedAt(content: GameContent, state: GameState, unit: Unit, path: readonly HexId[]): HexId | null {
  const mover = moverOf(content, unit);
  if (mover === "foot" || (typeof mover !== "string" && mover.marsh)) return null;
  for (let i = 1; i < path.length; i++) {
    const link = linkAt(content, state.works, path[i - 1]!, path[i]!);
    if (isMarsh(content, path[i]!) && !link?.road && !link?.track) return path[i]!;
  }
  return null;
}

/** The unit has crossed a marsh: everything on wheels stays in `hex`. */
export function abandonVehicles(d: Draft, u: MUnit, hex: HexId) {
  const { content } = d;
  const left = { side: u.side, origin: u.side, hex, unitId: u.id, destroyed: false, abandoned: "fresh" as const };
  let points = 0;
  for (const e of u.elements) {
    const t = elementType(content, e);
    if (e.toe <= 0 || !["tank", "gun", "antitank", "antiaircraft"].includes(t.kind)) continue;
    addWreck(d, { ...left, type: e.type, toe: e.toe, fuel: fuelLeftIn(content, u, e.type, e.toe) });
    points += e.toe;
    e.toe = 0;
  }
  let trucks = 0;
  for (const t of TRUCK_TYPES) {
    if (u.trucks[t] <= 0) continue;
    addWreck(d, { ...left, type: truckWreckType(t), toe: u.trucks[t], fuel: fuelLeftIn(content, u, truckWreckType(t), u.trucks[t]) });
    trucks += u.trucks[t];
    u.trucks[t] = 0;
  }
  u.stranded = true;
  d.events.push({ type: "VehiclesAbandoned", side: u.side, unitId: u.id, hex, toe: points, trucks });
}

/** Has the side combat units within three hexes a man could walk? The one nearest to the marsh. */
function near(d: Draft, side: Side, hex: HexId, but?: string): Unit | null {
  const state = d.s as GameState;
  let ring = [hex];
  const seen = new Set(ring);
  for (let i = 0; i <= TAKEN_WITHIN; i++) {
    const here = Object.values(state.units).find((u) => u.side === side && u.id !== but && ring.includes(u.hex) && isCombatUnit(d.content, u) && combatToe(d.content, u) > 0 && !u.stranded);
    if (here) return here;
    ring = [...new Set(ring.flatMap((h) => neighbourIds(h).filter((n) => !seen.has(n) && stepCost(d.content, "foot", n, h, state) !== null)))];
    for (const h of ring) seen.add(h);
  }
  return null;
}

/** End of the phase: who and what stays in the enemy's hands (53.31). `take` makes units prisoners. */
export function marshFate(d: Draft, take: (units: MUnit[], to: Side, captorHex: HexId) => void) {
  for (const u of Object.values(d.s.units)) {
    if (!u.stranded) continue;
    const captor = near(d, otherSide(u.side), u.hex);
    if (captor && !near(d, u.side, u.hex, u.id)) take([u], captor.side, captor.hex);
    else delete u.stranded;
  }
  for (const w of d.s.brokenDown) {
    if (w.abandoned !== "fresh") continue;
    w.abandoned = "left";
    if (!near(d, otherSide(w.side), w.hex) || near(d, w.side, w.hex)) continue;
    w.side = otherSide(w.side);
    d.events.push({ type: "WreckCaptured", wreckId: w.id, by: w.side, from: w.hex, to: w.hex, toe: w.toe, destroyed: false });
  }
}

/** What the unit could get out of a marsh next to it. */
export function recoverable(state: GameState, unit: Unit): BrokenDown[] {
  const near = new Set(neighbourIds(unit.hex));
  return state.brokenDown.filter((w) => w.abandoned && w.side === unit.side && w.toe > 0 && near.has(w.hex));
}

export function recoverError(content: GameContent, state: GameState, side: Side, unitId: string, wreckId: string): string | null {
  const u = state.units[unitId];
  const p = state.pending;
  if (p.kind !== "movement" || p.side !== side) return "Only in your own movement";
  if (!u || u.side !== side) return `No unit ${unitId} of yours`;
  if (!recoverable(state, u).some((w) => w.id === wreckId)) return "Nothing of the kind next to it";
  if (!hasEngineers(content, u)) return "It takes engineers (53.32)";
  if (isMarsh(content, u.hex)) return "Not from inside a salt marsh (53.32)";
  if (u.cpSpent + RECOVER_CP > unitCpa(content, u)) return `It takes ${RECOVER_CP} CP`;
  const marsh = state.brokenDown.find((w) => w.id === wreckId)!.hex;
  const close = new Set([...neighbourIds(u.hex), ...neighbourIds(marsh)]);
  if (Object.values(state.units).some((x) => x.side !== side && close.has(x.hex) && isCombatUnit(content, x))) return "The enemy is too near (53.32)";
  return null;
}

export function recover(d: Draft, unitId: string, wreckId: string) {
  const u = d.s.units[unitId]!;
  const w = d.s.brokenDown.find((x) => x.id === wreckId)!;
  u.cpSpent += RECOVER_CP;
  d.s.brokenDown = d.s.brokenDown.filter((x) => x.id !== wreckId);
  const t = truckOfWreck(w.type);
  if (!t) newReplacements(d, u.side, u.hex, w.type, w.toe, w.unitId, false);
  else if (d.s.logistics) returnTrucks(d, u.side, u.hex, t, w.toe);
  else if (t !== "light") setPool(d, u.side, pool(d.content, d.s as GameState, u.side) + w.toe);
  d.events.push({ type: "VehiclesRecovered", side: u.side, unitId, hex: w.hex, toe: w.toe, elementType: w.type });
}
