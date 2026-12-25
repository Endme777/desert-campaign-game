/**
 * Replacement points on foot riding to the front in the trucks of a convoy (20.44, 53.12). They get on and off each
 * Stage; between two Stages they stay with the trucks that carry them. Raiders do not like to meet them (27.58).
 */
import type { Draft, Mut } from "./draft.js";
import type { GameContent } from "./content.js";
import { convoyReach, driveConvoy } from "./convoys.js";
import type { HexId } from "./hex.js";
import { hexDistance } from "./hex.js";
import { KINDS, loadFraction, totalTrucks, TRUCK_TYPES } from "./logistics.js";
import { seats } from "./prisoners.js";
import type { Convoy, GameState, ReplacementPoints } from "./state.js";
import { isFootElement } from "./units.js";

/** The replacement points that ride in a convoy. */
export function riders(state: Pick<GameState, "replacements">, c: Pick<Convoy, "id" | "side">): readonly ReplacementPoints[] {
  return state.replacements.filter((r) => r.ride === c.id && r.side === c.side && r.toe > 0);
}

const menOf = (list: readonly Pick<ReplacementPoints, "toe">[]) => list.reduce((n, r) => n + r.toe, 0);

const goalOf = (state: Pick<GameState, "units">, r: ReplacementPoints): HexId | null | undefined => (r.order !== undefined ? r.order : r.unitId ? state.units[r.unitId]?.hex : undefined);

/** Points that walk, trained, and may therefore be given a lift. */
export function mayRide(content: GameContent, r: ReplacementPoints): boolean {
  return r.trainingLeft === 0 && isFootElement(content, { type: r.type, toe: r.toe, max: r.toe });
}

/** Seats a convoy has left for these points. */
export function seatsFor(content: GameContent, state: GameState, c: Convoy, r: ReplacementPoints): number {
  return seats(content, c) - menOf(riders(state, c).filter((x) => x.id !== r.id));
}

export function rideError(content: GameContent, state: GameState, r: ReplacementPoints, convoyId: string, to: HexId | null | undefined): string | null {
  const c = state.logistics?.convoys.find((x) => x.id === convoyId && x.side === r.side && x.hex === r.hex);
  if (!c) return "The trucks have to be in the hex";
  if (!mayRide(content, r)) return "Only trained men on foot ride in the trucks of a convoy";
  const goal = goalOf(state, { ...r, order: to });
  if (!goal) return "They need a unit or a hex to ride to";
  if (seatsFor(content, state, c, r) < r.toe) return `The trucks have room for ${Math.max(0, seatsFor(content, state, c, r))} points, and ${r.toe} have to ride`;
  if (riders(state, c).some((x) => x.id !== r.id && goalOf(state, x) !== goal)) return "The trucks already take others somewhere else";
  return null;
}

/** The convoy was given other work: whoever rode in it gets off. */
export function getOff(d: Draft, c: Pick<Convoy, "id">) {
  for (const r of d.s.replacements) if (r.ride === c.id) delete r.ride;
}

/**
 * The trucks drive on with everyone aboard who has the same goal. Returns false if these points have to walk after all:
 * the trucks are gone or too few.
 */
export function drive(d: Draft, r: Mut<ReplacementPoints>, goal: HexId, safe: (h: HexId) => boolean): boolean {
  const { content } = d;
  const state = d.s as GameState;
  const c = d.s.logistics?.convoys.find((x) => x.id === r.ride && x.side === r.side && x.hex === r.hex);
  const aboard = c ? d.s.replacements.filter((x) => x.ride === c.id && x.side === c.side && x.hex === c.hex && x.trainingLeft === 0 && goalOf(state, x as ReplacementPoints) === goal) : [];
  if (!c || !aboard.includes(r) || menOf(aboard) > seats(content, c as Convoy)) {
    delete r.ride;
    return false;
  }
  const rules = content.rules.logistics!;
  // With men aboard trucks have the CPA of troop carriers, and getting on and off takes time (6.3).
  const cpa = Math.min(...TRUCK_TYPES.filter((t) => c.trucks[t] > 0).map((t) => rules.trucks[t].cpa.infantry));
  const reach = convoyReach(content, state, c as Convoy, Math.max(0, cpa - c.cpSpent - 2 * rules.loadCp));
  let best = r.hex;
  for (const h of reach.cost.keys()) if (safe(h) && hexDistance(h, goal) < hexDistance(best, goal)) best = h;
  if (best === r.hex) return true;
  c.cpSpent += rules.loadCp;
  driveConvoy(d, c, best, false);
  c.cpSpent += rules.loadCp;
  for (const x of aboard) {
    if (x.toe <= 0 || x.hex === c.hex) continue;
    d.events.push({ type: "ReplacementsMoved", id: x.id, side: x.side, from: x.hex, to: c.hex });
    x.hex = c.hex;
    if (c.hex === goal) delete x.ride;
  }
  return true;
}

/** Whether men sit in the trucks of a convoy, and whether every truck is needed for them (27.58). */
export function menAboard(content: GameContent, state: GameState, c: Convoy): { readonly men: number; readonly full: boolean } {
  const men = menOf(riders(state, c));
  const per = TRUCK_TYPES.filter((t) => c.trucks[t] > 0).map((t) => content.rules.logistics!.trucks[t].infantry);
  const room = TRUCK_TYPES.reduce((n, t) => n + c.trucks[t] * content.rules.logistics!.trucks[t].infantry, 0);
  const empty = KINDS.every((k) => c.cargo[k] <= 0) || loadFraction(content, c.trucks, c.cargo) <= 0;
  return { men, full: men > 0 && empty && (men > room - Math.min(...per) + 1e-9 || men >= Math.floor(room + 1e-9)) };
}

/** So many of the men in a convoy are lost with their trucks. Batches with nobody left go when the caller tidies up. */
export function loseRiders(d: Draft, c: Pick<Convoy, "id" | "side">, points: number) {
  let left = points;
  for (const r of d.s.replacements) {
    if (r.ride !== c.id || r.side !== c.side || left <= 0) continue;
    const n = Math.min(left, r.toe);
    r.toe -= n;
    left -= n;
  }
}

/** Trucks of a convoy were shot up: the men in them are lost in the same share (40.62). */
export function shareRiders(d: Draft, c: Convoy, before: number) {
  const men = menOf(riders(d.s as GameState, c));
  if (men > 0 && before > 0) loseRiders(d, c, Math.round((men * (before - totalTrucks(c.trucks))) / before));
}
