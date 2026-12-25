/**
 * Axis reinforcements that land at Benghazi instead of Tripoli (20.15).
 *
 * - Only while no Commonwealth land combat unit stands at or west of the
 *   line the scenario names, Benghazi is held and its port at the level
 *   asked for.
 * - One battalion or two companies a Stage, each with up to ten of the truck
 *   points that come with it; further trucks take the usual way.
 * - The troops cost the port a quarter of its tons for the Stage (30.57).
 *
 * The player names the units beforehand; what cannot land there when the day
 * comes goes to Tripoli as planned.
 */
import type { GameContent, Reinforcement, Side } from "./content.js";
import type { Draft } from "./draft.js";
import { parseHexId } from "./hex.js";
import { fitsStack } from "./movement.js";
import { portCapacity, troopTons, usePort } from "./shipping.js";
import type { GameState, Unit } from "./state.js";
import { heldBy } from "./travel.js";
import { combatToe, isCombatUnit } from "./units.js";

const at = (t: { readonly turn: number; readonly stage: number }, stages: number) => t.turn * stages + t.stage;

/** Units that can still be told to land there: small ones on their way to Tripoli, soonest first. */
export function divertible(content: GameContent, state: GameState, side: Side): Reinforcement[] {
  const rule = content.scenario.diversion;
  if (!rule || rule.side !== side) return [];
  const stages = content.rules.stagesPerTurn;
  const now = at(state.clock, stages);
  return (content.scenario.reinforcements ?? [])
    .filter((r) => r.lands && r.unit.side === side && (r.unit.size === "battalion" || r.unit.size === "company") && at(r.lands, stages) > now)
    .sort((a, b) => at(a.lands!, stages) - at(b.lands!, stages));
}

/** Why nothing can land there now, or null. */
export function diversionClosed(content: GameContent, state: GameState): string | null {
  const rule = content.scenario.diversion;
  if (!rule) return "There is no other port";
  if (!heldBy(content, state, rule.side, rule.hex)) return "You do not hold the port";
  const west = parseHexId(rule.eastOf).col;
  if (Object.values(state.units).some((u) => u.side !== rule.side && !u.raider && isCombatUnit(content, u) && combatToe(content, u) > 0 && parseHexId(u.hex).col <= west)) return "Enemy combat units stand too far west (20.15)";
  const port = content.scenario.logistics?.ports?.find((p) => p.hex === rule.hex);
  if (state.logistics && port && portCapacity(content, state, rule.hex) * port.efficiency < port.tons * rule.level) return "The port works below the level it takes (20.15)";
  return null;
}

/** Do these fit into one Stage's landing: a battalion, or two companies? */
function within(list: readonly Reinforcement[]): boolean {
  return list.reduce((n, r) => n + (r.unit.size === "company" ? 1 : 2), 0) <= 2;
}

export function divertError(content: GameContent, state: GameState, side: Side, unitId: string, on: boolean): string | null {
  const p = state.pending;
  if (p.kind !== "movement" || p.side !== side) return "Only in your own movement";
  const all = divertible(content, state, side);
  const r = all.find((x) => x.unit.id === unitId);
  if (!r) return "Not a battalion or company on its way to Tripoli";
  if (!on) return null;
  if (state.divert?.includes(unitId)) return "It is to land there already";
  const same = all.filter((x) => state.divert?.includes(x.unit.id) && x.lands!.turn === r.lands!.turn && x.lands!.stage === r.lands!.stage);
  return within([...same, r]) ? null : "One battalion or two companies a Stage (20.15)";
}

export function divert(d: Draft, unitId: string, on: boolean) {
  const rest = (d.s.divert ?? []).filter((id) => id !== unitId);
  d.s.divert = on ? [...rest, unitId] : rest;
  if (d.s.divert.length === 0) delete d.s.divert;
}

/** Naval Convoy Arrival Phase: who lands at the other port now. The troops take their share of it before the convoys unload. */
export function landsElsewhere(d: Draft, newUnit: (r: Reinforcement) => Unit): Reinforcement[] {
  const { content } = d;
  const state = d.s as GameState;
  const { turn, stage } = d.s.clock;
  const rule = content.scenario.diversion;
  if (!rule || !d.s.divert) return [];
  const due = (content.scenario.reinforcements ?? []).filter((r) => d.s.divert!.includes(r.unit.id) && r.lands?.turn === turn && r.lands.stage === stage);
  if (due.length === 0) return [];
  for (const r of due) divert(d, r.unit.id, false);
  if (diversionClosed(content, state)) return [];
  const out = due.filter((r) => fitsStack(content, state, { ...newUnit(r), hex: rule.hex }, rule.hex));
  if (out.length === 0 || !within(out)) return [];
  if (d.s.logistics) usePort(d, rule.hex, troopTons(content, state, rule.hex));
  d.s.diverted = [...(d.s.diverted ?? []), ...out.map((r) => r.unit.id)];
  return out;
}
