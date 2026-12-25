/**
 * Rommel (31). The Axis commander is a fast vehicle counter with no combat
 * strength. Units he starts an Operations Stage with, and stays with all
 * Stage, gain CPA; units fighting in his hex gain morale. He slips away when
 * enemy troops reach him, through zones of control if need be. At the start
 * of each Game-Turn he may be called to Germany, and while he is away the
 * Axis initiative falls.
 */
import type { HexId } from "./hex.js";
import type { GameContent, Side } from "./content.js";
import type { Draft, Mut } from "./draft.js";
import { added } from "./dice.js";
import { keepRolls, twoDice } from "./draft.js";
import { search } from "./movement.js";
import type { GameState, Unit } from "./state.js";
import { combatToe, unitCpa } from "./units.js";

type MUnit = Mut<Unit>;

export function isRommel(content: GameContent, u: Unit): boolean {
  const type = content.rules.rommel?.type;
  return !!type && u.elements.some((e) => e.type === type && e.toe > 0);
}

export function rommelUnit(content: GameContent, state: GameState): Unit | undefined {
  if (!content.rules.rommel) return undefined;
  return Object.values(state.units).find((u) => isRommel(content, u));
}

/** Start of a Game-Turn: is Rommel called to Germany? */
export function rommelGermanyCheck(d: Draft) {
  const rules = d.content.rules.rommel;
  if (!rules || !rommelUnit(d.content, d.s as GameState)) {
    d.s.rommelAway = false;
    if (d.s.rolls) delete d.s.rolls.germany;
    return;
  }
  const thrown = twoDice(d);
  const roll = thrown.sum;
  d.s.rommelAway = roll >= rules.germanyRoll;
  const dice = [added("germany", thrown, { side: "axis", atLeast: rules.germanyRoll, got: d.s.rommelAway })];
  keepRolls(d, { germany: dice });
  d.events.push({ type: "RommelAway", roll, away: d.s.rommelAway, dice });
}

/** The Axis initiative rating this Game-Turn, and the Commonwealth's (7.2). */
export function initiativeRating(content: GameContent, state: GameState, side: Side): number {
  const chart = content.rules.initiative;
  if (!chart) return content.rules.initiativeRatings[side];
  const turn = state.clock.turn;
  if (side === "commonwealth") return chart.commonwealth.find((r) => turn >= r.fromTurn && turn <= r.toTurn)?.rating ?? content.rules.initiativeRatings.commonwealth;
  // A Raid on Rommel that hit fixes the Axis rating for a while, or for good (27.54).
  const forced = state.rommelRaid?.axisRating;
  if (forced && (forced.untilTurn === null || turn <= forced.untilTurn)) return forced.rating;
  const rommel = rommelUnit(content, state);
  if (rommel && !state.rommelAway) return chart.axis.rommel;
  const germans = Object.values(state.units).some((u) => u.side === "axis" && u.nation === "german" && combatToe(content, u) > 0);
  return germans ? chart.axis.germans : chart.axis.none;
}

/** Start of an Operations Stage: units with Rommel get his CPA bonus. */
export function rommelStageStart(d: Draft) {
  const rules = d.content.rules.rommel;
  for (const u of Object.values(d.s.units)) u.cpaBonus = 0;
  const r = rommelUnit(d.content, d.s as GameState);
  if (!rules || !r || d.s.rommelAway) return;
  for (const u of Object.values(d.s.units)) if (u.side === "axis" && u.hex === r.hex && u.id !== r.id && combatToe(d.content, u as Unit) > 0) u.cpaBonus = rules.cpaBonus;
}

/** After a move: a unit and Rommel that part company lose the bonus. */
export function rommelAfterMove(d: Draft) {
  const r = rommelUnit(d.content, d.s as GameState);
  for (const u of Object.values(d.s.units)) if (u.cpaBonus > 0 && (!r || u.hex !== r.hex)) u.cpaBonus = 0;
}

/** Morale bonus for units fighting from or in this hex. */
export function rommelMorale(content: GameContent, state: GameState, side: Side, hexes: readonly HexId[]): number {
  const rules = content.rules.rommel;
  if (!rules || side !== "axis" || state.rommelAway) return 0;
  const r = rommelUnit(content, state);
  return r && hexes.includes(r.hex) ? rules.moraleBonus : 0;
}

/** Enemy troops have entered Rommel's hex: he drives off to the nearest friendly combat unit, or is taken. */
export function rommelEscapes(d: Draft, r: MUnit): boolean {
  const { content } = d;
  const state = d.s as GameState;
  const enemies = new Set(Object.values(state.units).filter((u) => u.side !== r.side).map((u) => u.hex));
  const friends = new Set(Object.values(state.units).filter((u) => u.side === r.side && u.id !== r.id && combatToe(content, u) > 0).map((u) => u.hex));
  const reach = search(content, r.hex, { cls: "vehicle", budget: unitCpa(content, r as Unit), blocked: (h) => enemies.has(h) && h !== r.hex, stopsIn: () => false, ground: state });
  let best: HexId | null = null;
  let cost = Infinity;
  for (const [h, c] of reach.cost) if (friends.has(h) && c < cost) [best, cost] = [h, c];
  d.events.push({ type: "RommelEscaped", from: r.hex, to: best });
  if (!best) return false;
  r.hex = best;
  return true;
}

/** Why this desert raider cannot raid Rommel now, or null (27.6). */
export function rommelRaidError(content: GameContent, state: GameState, side: Side, unitId: string): string | null {
  const raid = content.rules.rommel?.raid;
  const u = state.units[unitId];
  if (!raid) return "There is no Raid on Rommel in this game";
  if (side !== "commonwealth") return "Only the Commonwealth raids Rommel (27.61)";
  if (!u || u.side !== side || !u.raider) return "Only a desert raider can raid Rommel";
  if (state.pending.kind !== "movement" || state.pending.side !== side) return "Raids are made in your own movement";
  const r = rommelUnit(content, state);
  if (!r || r.hex !== u.hex) return "The raider must be in Rommel's hex (27.62)";
  if ((state.rommelRaid?.made ?? 0) >= raid.maxPerScenario) return "No more Raids on Rommel in this game (27.64)";
  if (u.cpSpent + raid.cp > unitCpa(content, u)) return `The raid costs ${raid.cp} CP`;
  return null;
}

export function raidRommel(d: Draft, unitId: string) {
  const raid = d.content.rules.rommel!.raid!;
  const u = d.s.units[unitId]!;
  u.cpSpent += raid.cp;
  u.revealed = true;
  const thrown = twoDice(d);
  const roll = thrown.sum;
  const result = raid.results[roll - 2] ?? "none";
  const made = (d.s.rommelRaid?.made ?? 0) + 1;
  d.s.rommelRaid = { ...(d.s.rommelRaid ?? {}), made };
  const rommel = rommelUnit(d.content, d.s as GameState);
  if (result === "tempRating") d.s.rommelRaid.axisRating = { rating: raid.rating, untilTurn: d.s.clock.turn + raid.tempTurns };
  if (result === "permRating" && rommel) {
    d.s.rommelRaid.axisRating = { rating: raid.rating, untilTurn: null };
    delete d.s.units[rommel.id];
  }
  // The raider is lost if the hex holds combat units or headquarters besides Rommel, and when it has no CP left (27.54, 27.63).
  const guarded = Object.values(d.s.units).some((o) => o.side === "axis" && o.hex === u.hex && o.id !== rommel?.id);
  const lost = (result === "raiderLost" && guarded) || u.cpSpent >= unitCpa(d.content, u as Unit);
  d.events.push({ type: "RommelRaid", roll, result, raiderLost: lost, dice: [added("rommelRaid", thrown, { side: "commonwealth", got: result })] });
  if (lost) {
    d.s.totals.commonwealth.unitsLost += 1;
    d.events.push({ type: "UnitEliminated", unitId: u.id, name: u.name, side: u.side, reason: "lost raiding Rommel" });
    delete d.s.units[u.id];
  }
}
