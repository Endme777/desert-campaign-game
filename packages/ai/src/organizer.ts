/**
 * The computer's organization decisions: taking units into its formations (19.2, 19.4), historical changes of
 * assignment (19.24), and anti-tank guns for its HQs and battalions (19.8, 19.9).
 */
import type { Command, GameContent, GameState, HexId, Side, Unit } from "@desert/engine";
import { antiTankTargets, battleGroupError, combatToe, inPlay, apply, comingWithdrawals, upgradeTargets, assignError, bareHeadquarters, chartPeriod, hasPlaceFor, hexDistance, historicalShift, historicalShiftError, isCombatUnit, rebuildTargets } from "@desert/engine";

/**
 * Anti-tank replacement points no unit has room for become guns of an HQ or battalion, the nearest first. Points that
 * some anti-tank unit still needs are left to it.
 */
export function planAntiTankAddOn(content: GameContent, state: GameState, side: Side): Command | null {
  if (!content.rules.organization?.antiTank) return null;
  for (const r of state.replacements) {
    if (r.side !== side || r.addOn || r.unitId !== null || content.elementTypes[r.type]?.kind !== "antitank") continue;
    const t = antiTankTargets(content, state, side, r.id).sort(
      (a, b) => hexDistance(state.units[a.unitId]!.hex, r.hex) - hexDistance(state.units[b.unitId]!.hex, r.hex) || a.unitId.localeCompare(b.unitId),
    )[0];
    if (t) return { type: "AddAntiTank", side, replacementsId: r.id, unitId: t.unitId, ...(t.memberId ? { memberId: t.memberId } : {}) };
  }
  return null;
}

/**
 * Replacement points no unit has room for go to upgrade a unit that may take them (20.5), the nearest first: they
 * would otherwise wait unused.
 */
export function planUpgrade(content: GameContent, state: GameState, side: Side): Command | null {
  for (const r of state.replacements) {
    if (r.side !== side || r.addOn || r.upgrade || r.unitId !== null) continue;
    const t = upgradeTargets(content, state, side, r.id).sort(
      (a, b) => hexDistance(state.units[a.unitId]!.hex, r.hex) - hexDistance(state.units[b.unitId]!.hex, r.hex) || a.unitId.localeCompare(b.unitId),
    )[0];
    if (t) return { type: "SendUpgrade", side, replacementsId: r.id, unitId: t.unitId, ...(t.memberId ? { memberId: t.memberId } : {}) };
  }
  return null;
}

/** Lost units the rules let come back are rebuilt as soon as trained points stand well away from the enemy (19.62, 19.63). */
export function planRebuild(content: GameContent, state: GameState, side: Side): Command | null {
  if (!state.lost?.length) return null;
  const foes = [...new Set(Object.values(state.units).filter((u) => u.side !== side && isCombatUnit(content, u)).map((u) => u.hex))];
  for (const r of state.replacements) {
    if (r.side !== side || r.trainingLeft > 0 || foes.some((f) => hexDistance(f, r.hex) < SAFE_DISTANCE)) continue;
    // A headquarters first: it gives several units their formation back.
    const t = [...rebuildTargets(content, state, side, r.id)].sort((a, b) => b.of - a.of || a.unit.id.localeCompare(b.unit.id))[0];
    if (t) return { type: "RebuildUnit", side, unitId: t.unit.id, replacementsId: r.id };
  }
  return null;
}

/** With the optional rule, the computer makes the historical changes of assignment as soon as the formation has room (19.24). */
export function planHistoricalShift(content: GameContent, state: GameState, side: Side): Command | null {
  if (!state.optional?.historicalShifts) return null;
  for (const u of Object.values(state.units)) {
    if (u.side !== side || !historicalShift(content, state, u.id)) continue;
    if (historicalShiftError(content, state, side, u.id) === null) return { type: "HistoricalShift", side, unitId: u.id };
  }
  return null;
}

/**
 * Units due a historical change of assignment (19.24) that do not yet stand with their new formation make for its
 * hex, so that the change can be made (and the unit attached) in a coming Reorganization Segment.
 */
export function shiftGoals(content: GameContent, state: GameState, side: Side): Map<string, HexId> {
  const goals = new Map<string, HexId>();
  if (!state.optional?.historicalShifts) return goals;
  for (const u of Object.values(state.units)) {
    if (u.side !== side || u.frozen) continue;
    const shift = historicalShift(content, state, u.id);
    const to = shift ? state.units[shift.to] : undefined;
    if (!to || to.side !== side || u.assignedTo === to.id || to.hex === u.hex) continue;
    goals.set(u.id, to.hex);
  }
  return goals;
}

/** Hexes a withdrawing unit can be counted on to cover in an Operations Stage on the way out. */
const WITHDRAW_PACE = 3;
/** Stages before a withdrawal when every unit due sets out, wherever it stands: a goal that came and went with the
 * distance left would have it turn back halfway. */
const WITHDRAW_LEAVE = 12;
/** Stages ahead the computer looks for withdrawals coming due. */
const WITHDRAW_LOOKAHEAD = 30;

/**
 * Units the schedule sends home (20.8) must stand in a withdrawal hex when their Stage comes, or they are eliminated.
 * Each named unit in a counter of its own sets out four Game-Turns ahead, or sooner when the way to the nearest
 * withdrawal hex, at a modest pace, needs all the Stages left, and stays there once it arrives. The value is the hex to make
 * for, or null for a unit already in place. Battalions inside a larger counter are left to their formation.
 */
export function withdrawalGoals(content: GameContent, state: GameState, side: Side): Map<string, HexId | null> {
  const goals = new Map<string, HexId | null>();
  const exits = content.scenario.withdrawalHexes?.[side] ?? [];
  if (exits.length === 0) return goals;
  const now = state.clock.turn * 3 + state.clock.stage;
  for (const w of comingWithdrawals(content, state, side, WITHDRAW_LOOKAHEAD)) {
    const left = w.turn * 3 + w.stage - now;
    for (const x of w.units) {
      if (x.inId !== x.id || goals.has(x.id)) continue;
      const u = state.units[x.id];
      if (!u || u.frozen) continue;
      if (x.there) {
        goals.set(x.id, null);
        continue;
      }
      const exit = [...exits].sort((a, b) => hexDistance(u.hex, a) - hexDistance(u.hex, b) || a.localeCompare(b))[0]!;
      if (left <= WITHDRAW_LEAVE || hexDistance(u.hex, exit) >= (left - 1) * WITHDRAW_PACE) goals.set(x.id, exit);
    }
  }
  return goals;
}

/** How far from the enemy a headquarters keeps when it goes to meet new units. */
const SAFE_DISTANCE = 6;

/**
 * Headquarters that lost all their troops (19.62) make for the nearest independent unit they have a place for, so
 * that it can be taken in at the start of a coming phase. They stay away from units close to the enemy.
 */
export function cadreGoals(content: GameContent, state: GameState, side: Side): Map<string, HexId> {
  const goals = new Map<string, HexId>();
  if (!content.rules.organization?.chart) return goals;
  const mine = Object.values(state.units).filter((u) => u.side === side);
  const foes = [...new Set(Object.values(state.units).filter((u) => u.side !== side && isCombatUnit(content, u)).map((u) => u.hex))];
  for (const hq of mine) {
    if (!hq.cadre || hq.frozen || !bareHeadquarters(content, hq) || chartPeriod(content, hq.orgType, state.clock.turn) === null) continue;
    const free = mine
      .filter((u) => u.members.length === 0 && !u.garrison && !u.abroad && (u.size === "battalion" || u.size === "company") && isCombatUnit(content, u))
      .filter((u) => (u.assignedTo === null || !state.units[u.assignedTo]) && !foes.some((f) => hexDistance(f, u.hex) < SAFE_DISTANCE))
      .sort((a, b) => hexDistance(a.hex, hq.hex) - hexDistance(b.hex, hq.hex) || a.id.localeCompare(b.id));
    const to = free.find((u) => hasPlaceFor(content, state, hq, u));
    if (to && to.hex !== hq.hex) goals.set(hq.id, to.hex);
  }
  return goals;
}

/**
 * Reorganization (19.2, 19.4): in the Reorganization Segment, an independent battalion or company standing with one of
 * the side's formations that has a free place of its kind is attached and made part of it, and units already attached
 * to a formation are made part of it where they fit. Units left without a formation (19.22, 19.25) find a new one so.
 */
export function planReorganize(content: GameContent, state: GameState, side: Side): Command | null {
  if (!content.rules.organization?.chart) return null;
  if (state.pending.kind !== "movement" || state.pending.side !== side || state.clock.segment > 1) return null;
  if (Object.values(state.units).some((u) => u.side === side && u.movedThisSegment)) return null;
  return reorganizeOrder(content, state, side);
}

function reorganizeOrder(content: GameContent, state: GameState, side: Side): Command | null {
  const formations = Object.values(state.units)
    .filter((u) => u.side === side && chartPeriod(content, u.orgType, state.clock.turn) !== null)
    .sort((a, b) => a.id.localeCompare(b.id));
  // Attached units that fit a free place are made part of the formation.
  for (const f of formations) {
    for (const m of f.members) {
      if (m.assignedTo !== null && (state.units[m.assignedTo] || f.members.some((x) => x.id === m.assignedTo))) continue;
      if (assignError(content, state, side, f.id, m.id) === null) return { type: "Assign", side, parentId: f.id, memberId: m.id };
    }
  }
  // Independent units standing with a formation that has room for them are taken in.
  for (const f of formations) {
    const here = Object.values(state.units)
      .filter((u) => u.side === side && u.hex === f.hex && u.id !== f.id && u.members.length === 0 && (u.size === "battalion" || u.size === "company"))
      .filter((u) => u.assignedTo === null || !state.units[u.assignedTo])
      .sort((a, b) => a.id.localeCompare(b.id));
    for (const u of here) {
      // Only units it has a place for are worth attaching (trying the attachment itself is costly).
      // Commandos, the SAS and desert raiders work on their own (27.7, 27.8).
      if (u.abroad || u.raider || content.rules.commandos?.units[u.id] || !hasPlaceFor(content, state, f, u)) continue;
      const attach: Command = { type: "Attach", side, unitId: u.id, parentId: f.id };
      const r = apply(content, state, attach);
      if (!r.ok) continue;
      if (assignError(content, r.state, side, f.id, u.id) === null) return attach;
    }
  }
  return null;
}

/**
 * Battle groups (19.7): battalions and companies that stand together with no formation of theirs at hand become
 * one counter, so that they move, fight and are supplied together.
 */
export function planBattleGroups(content: GameContent, state: GameState, side: Side): Command | null {
  if (state.pending.kind !== "movement" || state.pending.side !== side || state.clock.segment > 1) return null;
  if (Object.values(state.units).some((u) => u.side === side && u.movedThisSegment)) return null;
  const loose = Object.values(state.units)
    .filter((u) => u.side === side && (u.size === "battalion" || u.size === "company") && u.members.length === 0 && !u.garrison && !u.abroad && !u.raider && !content.rules.commandos?.units[u.id])
    .filter((u) => u.assignedTo === null || !inPlay(state, u.assignedTo))
    .filter((u) => combatToe(content, u) > 0)
    .sort((a, b) => a.id.localeCompare(b.id));
  const byHex = new Map<string, Unit[]>();
  for (const u of loose) byHex.set(`${u.hex}|${u.nation}`, [...(byHex.get(`${u.hex}|${u.nation}`) ?? []), u]);
  for (const units of byHex.values()) {
    if (units.length < 2) continue;
    // A formation of the side in the hex takes them in instead.
    if (Object.values(state.units).some((f) => f.side === side && f.hex === units[0]!.hex && f.members.length > 0)) continue;
    // As many as the group may take, the strongest first.
    const pick = [...units].sort((a, b) => combatToe(content, b) - combatToe(content, a));
    for (let n = pick.length; n >= 2; n--) {
      const ids = pick.slice(0, n).map((u) => u.id);
      if (battleGroupError(content, state, side, ids) === null) return { type: "FormBattleGroup", side, unitIds: ids };
    }
  }
  return null;
}
