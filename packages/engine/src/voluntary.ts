/**
 * Voluntary withdrawals (64.75): the Commonwealth may take a battalion out of
 * the campaign from Cairo or Alexandria and score for each Game-Turn it is
 * gone, up to a limit a unit; bringing it back costs points and locks it in
 * the game for a while.
 */
import type { HexId } from "./hex.js";
import { canonicalHexId } from "./hex.js";
import type { GameContent, Side } from "./content.js";
import type { Draft, Mut } from "./draft.js";
import type { GameState, Unit, VoluntaryState } from "./state.js";
import { elementType, isCombatUnit, totalToe } from "./units.js";

/** Element kinds that count: infantry, armour, artillery and anti-tank guns, not AA. */
const COUNTED = new Set(["infantry", "machinegun", "tank", "recce", "gun", "antitank"]);

function rules(content: GameContent) {
  return content.scenario.victoryPoints?.voluntaryWithdrawal;
}

function empty(): VoluntaryState {
  return { out: {}, earned: {}, penalties: 0, lockedUntil: {} };
}

/** The decision window: the side's first movement segment, before any of its units has moved. */
function inWindow(state: GameState, side: Side): boolean {
  return (
    state.pending.kind === "movement" &&
    state.pending.side === side &&
    state.clock.segment === 1 &&
    !Object.values(state.units).some((u) => u.side === side && u.movedThisSegment)
  );
}

/** Why the unit cannot be withdrawn now, or null. */
export function voluntaryWithdrawError(content: GameContent, state: GameState, side: Side, unitId: string): string | null {
  const r = rules(content);
  if (!r || r.side !== side) return "This scenario gives no points for voluntary withdrawals";
  if (!inWindow(state, side)) return "Units are withdrawn before any of your units has moved this phase";
  const u = state.units[unitId];
  if (!u || u.side !== side) return "No such unit";
  if (u.size !== "battalion" || u.garrison || u.raider || !isCombatUnit(content, u)) return "Only combat battalions can be withdrawn (64.75)";
  if (u.elements.some((e) => e.toe > 0 && !COUNTED.has(elementType(content, e).kind))) return "Only infantry, armour, artillery and anti-tank battalions count (64.75)";
  if (u.cpSpent > 0 || !r.hexes.map(canonicalHexId).includes(u.hex)) return "The unit must start the Stage in Cairo or Alexandria (64.75)";
  const full = u.elements.reduce((n, e) => n + e.max, 0);
  if (totalToe(u) < full * r.minShare) return `The unit needs at least ${Math.round(r.minShare * 100)}% of its full TOE (64.75)`;
  const lock = state.voluntary?.lockedUntil[unitId];
  if (lock !== undefined && state.clock.turn < lock) return `Brought back recently: it may leave again from Game-Turn ${lock} (64.75)`;
  return null;
}

export function withdrawVoluntarily(d: Draft, side: Side, unitId: string) {
  const u = d.s.units[unitId]!;
  const v = (d.s.voluntary ??= empty() as Mut<VoluntaryState>);
  v.out[unitId] = { unit: JSON.parse(JSON.stringify(u)) as Mut<Unit>, turn: d.s.clock.turn };
  delete d.s.units[unitId];
  d.events.push({ type: "VoluntarilyWithdrawn", unitId, name: u.name, side });
}

/** Why the withdrawn unit cannot come back to that hex now, or null. */
export function returnWithdrawnError(content: GameContent, state: GameState, side: Side, unitId: string, hex: HexId): string | null {
  const r = rules(content);
  if (!r || r.side !== side) return "This scenario has no voluntary withdrawals";
  if (!inWindow(state, side)) return "Units come back before any of your units has moved this phase";
  if (!state.voluntary?.out[unitId]) return "That unit is not withdrawn";
  if (!r.hexes.map(canonicalHexId).includes(canonicalHexId(hex))) return "Withdrawn units come back in Cairo or Alexandria";
  return null;
}

/** Points the unit has earned while out so far, within its limit. */
function accrued(content: GameContent, state: GameState, unitId: string): number {
  const r = rules(content)!;
  const v = state.voluntary!;
  const o = v.out[unitId];
  const banked = v.earned[unitId] ?? 0;
  const now = o ? (state.clock.turn - o.turn) * r.perTurn : 0;
  return Math.min(r.maxPerUnit, banked + now);
}

export function returnWithdrawn(d: Draft, side: Side, unitId: string, hex: HexId) {
  const r = rules(d.content)!;
  const v = d.s.voluntary!;
  const st = d.s as GameState;
  v.earned[unitId] = accrued(d.content, st, unitId);
  const o = v.out[unitId]!;
  delete v.out[unitId];
  v.penalties += r.returnPenalty;
  v.lockedUntil[unitId] = d.s.clock.turn + r.lockTurns;
  const at = canonicalHexId(hex);
  d.s.units[unitId] = { ...o.unit, hex: at, cpSpent: 0, fuelPaidTo: 0, movedThisSegment: false, breakdownPoints: 0, breakdownColumn: -1, sandstormCp: 0 };
  delete d.s.units[unitId]!.onRoad;
  d.events.push({ type: "WithdrawnReturned", unitId, name: o.unit.name, side, hex: at });
}

/** The side's points from voluntary withdrawals (64.75). */
export function voluntaryPoints(content: GameContent, state: GameState, side: Side): number {
  const r = rules(content);
  const v = state.voluntary;
  if (!r || r.side !== side || !v) return 0;
  const ids = new Set([...Object.keys(v.out), ...Object.keys(v.earned)]);
  let n = 0;
  for (const id of ids) n += accrued(content, state, id);
  return n - v.penalties;
}

/** Withdrawn units of the side, for the interface. */
export function withdrawnUnits(state: GameState, side: Side): { unit: Unit; turn: number }[] {
  return Object.values(state.voluntary?.out ?? {}).filter((o) => o.unit.side === side);
}
