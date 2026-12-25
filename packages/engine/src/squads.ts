/**
 * The Desert Tank Delivery Squadrons and the German Mobile Tank Repair Squad
 * (22.6, 22.7).
 *
 * Small units without any combat rating that follow the tanks. In their hex
 * - broken-down tanks of their own nation are repaired in the field with one
 *   off the die, and destroyed ones may be tried there too: they come back on
 *   a 1 and are never junked;
 * - up to three points of tanks can wait as a reserve, which moves along with
 *   the squadron and can be handed to any unit later.
 * Instead of repairing, a squadron can tow three points of wrecked tanks
 * twice as far as they are towed otherwise. It never spends more than its
 * CPA of its own accord and keeps out of enemy zones of control; caught in one
 * alone it is lost, and comes back eight Game-Turns later.
 */
import type { GameContent, Side } from "./content.js";
import type { Draft, Mut } from "./draft.js";
import type { HexId } from "./hex.js";
import type { BrokenDown, GameState, ReplacementPoints, Unit } from "./state.js";
import { tankSquad, unitCpa } from "./units.js";
import { canFill } from "./repair.js";

/** May this squadron work on these tanks? Its own nation's only, never captured ones (22.62, 22.7). */
export function squadServes(content: GameContent, squad: Unit, w: Pick<BrokenDown, "type" | "origin">): boolean {
  const own = tankSquad(content, squad);
  const t = content.elementTypes[w.type];
  if (!own || t?.kind !== "tank" || w.origin !== squad.side) return false;
  return squad.side === "commonwealth" || t.nation === own;
}

/** Is a squadron in the hex that can repair these tanks in this Repair Phase? One that tows does not (22.65), nor one that went past its CPA the Stage before (22.66). */
export function repairSquadAt(content: GameContent, state: GameState, side: Side, hex: HexId, w: Pick<BrokenDown, "type" | "origin">): boolean {
  return Object.values(state.units).some((u) => u.side === side && u.hex === hex && !u.towing && !u.overworked && squadServes(content, u, w));
}

/** Start of an Operations Stage, before the CP are wiped: who went past its CPA. */
export function noteOverwork(content: GameContent, u: Mut<Unit>) {
  if (!tankSquad(content, u as Unit)) return;
  if (u.cpSpent > unitCpa(content, u as Unit)) u.overworked = true;
  else delete u.overworked;
}

// ------------------------------------------------------------------ towing

export function squadTowingError(content: GameContent, state: GameState, side: Side, unitId: string): string | null {
  const u = state.units[unitId];
  if (!u || u.side !== side) return `No unit ${unitId} of yours`;
  if (!tankSquad(content, u) || !content.rules.repair?.squads) return "Only tank delivery and repair squadrons tow like this (22.65)";
  if (state.pending.kind !== "movement" || state.pending.side !== side) return "Decide this in your own movement";
  return null;
}

// ----------------------------------------------------------------- reserves

/** Room for tank points in the squadron's reserve (22.64). */
export function reserveRoom(content: GameContent, state: Pick<GameState, "replacements">, squad: Unit): number {
  const most = tankSquad(content, squad) ? (content.rules.repair?.squads?.reserveToe ?? 0) : 0;
  return most - state.replacements.filter((r) => r.unitId === squad.id).reduce((n, r) => n + r.toe, 0);
}

/** Are these points in a squadron's reserve, or on their way to it? */
export function inReserve(content: GameContent, state: Pick<GameState, "units">, r: ReplacementPoints): boolean {
  const u = r.unitId ? state.units[r.unitId] : undefined;
  return !!u && !!tankSquad(content, u);
}

/** Why these tank points may not go to this unit, or how many can: into a squadron's reserve, or from one to a unit that lacks tanks. */
export function reserveError(content: GameContent, state: GameState, side: Side, replacementsId: string, unitId: string): { error: string } | { room: number } {
  const r = state.replacements.find((x) => x.id === replacementsId);
  if (!r || r.side !== side) return { error: "No such replacement points of yours" };
  if (content.elementTypes[r.type]?.kind !== "tank") return { error: "Only tanks are kept in a squadron's reserve (22.64)" };
  if (r.upgrade || r.addOn) return { error: "These points are already on their way to a unit" };
  const u = state.units[unitId];
  if (!u || u.side !== side) return { error: `No unit ${unitId} of yours` };
  if (r.unitId === unitId) return { error: `They already go to ${u.name}` };
  if (tankSquad(content, u)) {
    const room = reserveRoom(content, state, u);
    return room > 0 ? { room } : { error: `${u.name} holds all the tanks it can` };
  }
  if (!inReserve(content, state, r)) return { error: "These points are not in a squadron's reserve" };
  const room = u.elements.reduce((n, e) => n + (!e.addOn && canFill(r, e.type) ? Math.max(0, e.max - e.toe) : 0), 0);
  return room > 0 ? { room } : { error: `${u.name} has no room for these tanks` };
}

export function sendReserve(d: Draft, side: Side, replacementsId: string, unitId: string): string | null {
  const check = reserveError(d.content, d.s as GameState, side, replacementsId, unitId);
  if ("error" in check) return check.error;
  const r = d.s.replacements.find((x) => x.id === replacementsId)!;
  if (r.toe > check.room) {
    const { repaired: _r, ...rest } = r;
    d.s.replacements.push({ ...rest, id: `rp${d.s.nextId++}`, toe: r.toe - check.room });
    r.toe = check.room;
  }
  r.unitId = unitId;
  delete r.repaired;
  d.events.push({ type: "ReserveSent", side, unitId, elementType: r.type, toe: r.toe });
  return null;
}

/** The reserve goes where the squadron goes. */
export function carryReserve(d: Draft, squad: Unit, from: HexId, to: HexId) {
  if (!tankSquad(d.content, squad)) return;
  for (const r of d.s.replacements) if (r.unitId === squad.id && r.hex === from && r.trainingLeft <= 0) r.hex = to;
}

// ---------------------------------------------------------------- losses

/** A lost squadron comes back some Game-Turns later (22.63); its reserve is lost with it. */
export function squadLost(d: Draft, u: Unit): boolean {
  // Road and railroad construction units come back by themselves (20.3).
  const back = d.content.rules.training?.returns;
  if (back && u.elements.length > 0 && u.elements.every((e) => back.types.includes(e.type))) {
    const stages = d.content.rules.stagesPerTurn;
    const at = d.s.clock.turn * stages + (d.s.clock.stage - 1) + back.stages;
    d.s.squadsLost = [...(d.s.squadsLost ?? []).filter((x) => x.id !== u.id), { id: u.id, side: u.side, turn: Math.floor(at / stages), stage: (at % stages) + 1 }];
    return true;
  }
  if (!tankSquad(d.content, u)) return false;
  const { turn, stage } = d.s.clock;
  d.s.squadsLost = [...(d.s.squadsLost ?? []).filter((x) => x.id !== u.id), { id: u.id, side: u.side, turn: turn + (d.content.rules.repair?.squads?.returnTurns ?? 0), stage }];
  for (const r of d.s.replacements) {
    if (r.unitId !== u.id || r.hex !== u.hex) continue;
    d.events.push({ type: "ReplacementsLost", id: r.id, side: r.side, hex: r.hex, toe: r.toe });
    r.toe = 0;
  }
  d.s.replacements = d.s.replacements.filter((r) => r.toe > 0);
  return true;
}
