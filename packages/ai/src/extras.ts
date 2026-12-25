/**
 * Smaller decisions of the computer's movement: the tank squadrons' reserve and towing (22.64, 22.65), enemy repair
 * facilities destroyed where it stands on them (24.81), withdrawn battalions called back when the enemy nears Egypt's
 * cities (64.75), planes moved into squadrons that are short of them (35.22) and units held in reserve when it defends
 * (18), and untrained units sent to train well behind the front (17.3).
 */
import type { Command, GameContent, GameState, HexId, Side, Unit } from "@desert/engine";
import {
  airDistance,
  aircraft,
  canonicalHexId,
  destroyFacilityError,
  hexDistance,
  inReserve,
  isCombatUnit,
  mainKind,
  combatToe,
  totalToe,
  readyCapacity,
  reserveError,
  returnWithdrawnError,
  squadServes,
  tankSquad,
  loadError,
  transferError,
  withdrawnUnits,
} from "@desert/engine";

/** Wrecks this close to the enemy are towed away rather than repaired where they stand. */
const TOW_THREAT = 3;
/** Withdrawn units come back when an enemy combat unit is this close to the hexes they return to. */
const RETURN_THREAT = 12;
/** Reserves are kept this far from the enemy: near enough to come in, out of reach of his assaults. */
const RESERVE_NEAR = 3;
const RESERVE_FAR = 6;
/** At most this share of the side's combat units waits in reserve. */
const RESERVE_SHARE = 0.2;

function enemyCombatHexes(content: GameContent, state: GameState, side: Side): HexId[] {
  return [...new Set(Object.values(state.units).filter((u) => u.side !== side && !u.raider && isCombatUnit(content, u)).map((u) => u.hex))];
}

function nearest(hex: HexId, hexes: readonly HexId[]): number {
  let n = Infinity;
  for (const h of hexes) n = Math.min(n, hexDistance(hex, h));
  return n;
}

/**
 * Tank points: those in a squadron's reserve go to a unit in its hex that lacks tanks; tank points no unit has room
 * for wait in the nearest squadron's reserve. A squadron tows its wrecks away when the enemy is close, and repairs them
 * otherwise.
 */
export function planSquadOrders(content: GameContent, state: GameState, side: Side): Command | null {
  if (!content.rules.repair?.squads) return null;
  const squads = Object.values(state.units)
    .filter((u) => u.side === side && tankSquad(content, u))
    .sort((a, b) => a.id.localeCompare(b.id));
  if (!squads.length) return null;
  for (const r of state.replacements) {
    if (r.side !== side || r.trainingLeft > 0 || content.elementTypes[r.type]?.kind !== "tank") continue;
    if (inReserve(content, state, r)) {
      const squad = state.units[r.unitId!]!;
      const to = Object.values(state.units)
        .filter((u) => u.side === side && u.hex === squad.hex && !tankSquad(content, u) && "room" in reserveError(content, state, side, r.id, u.id))
        .sort((a, b) => a.id.localeCompare(b.id))[0];
      if (to) return { type: "SendReserve", side, replacementsId: r.id, unitId: to.id };
    } else if (r.unitId === null && !r.upgrade && !r.addOn) {
      const to = squads.filter((s) => "room" in reserveError(content, state, side, r.id, s.id)).sort((a, b) => hexDistance(a.hex, r.hex) - hexDistance(b.hex, r.hex) || a.id.localeCompare(b.id))[0];
      if (to) return { type: "SendReserve", side, replacementsId: r.id, unitId: to.id };
    }
  }
  const foes = enemyCombatHexes(content, state, side);
  for (const s of squads) {
    const wrecks = state.brokenDown.some((w) => w.side === side && w.hex === s.hex && squadServes(content, s, w));
    const tow = wrecks && nearest(s.hex, foes) <= TOW_THREAT;
    if (tow !== !!s.towing) return { type: "SetSquadTowing", side, unitId: s.id, tow };
  }
  return null;
}

/** A combat unit standing on a temporary repair facility of the enemy's destroys it (24.81). */
export function planDestroyFacility(content: GameContent, state: GameState, side: Side): Command | null {
  for (const u of Object.values(state.units).sort((a, b) => a.id.localeCompare(b.id))) {
    if (u.side === side && destroyFacilityError(content, state, side, u.id) === null) return { type: "DestroyFacility", side, unitId: u.id };
  }
  return null;
}

/** Withdrawn battalions come back when the enemy closes on the cities they return to (64.75). */
export function planReturnWithdrawn(content: GameContent, state: GameState, side: Side): Command | null {
  const r = content.scenario.victoryPoints?.voluntaryWithdrawal;
  if (!r || r.side !== side) return null;
  const foes = enemyCombatHexes(content, state, side);
  const hexes = r.hexes.map(canonicalHexId).sort((a, b) => nearest(a, foes) - nearest(b, foes) || a.localeCompare(b));
  const hex = hexes[0];
  if (!hex || nearest(hex, foes) > RETURN_THREAT) return null;
  for (const { unit } of withdrawnUnits(state, side).sort((a, b) => a.unit.id.localeCompare(b.unit.id))) {
    if (returnWithdrawnError(content, state, side, unit.id, hex) === null) return { type: "ReturnWithdrawn", side, unitId: unit.id, hex };
  }
  return null;
}

/**
 * Planes from a squadron with more than its ready capacity go to one of the same nation and class that is below half
 * of it (35.22): the strong squadron's spare planes would otherwise wait unready.
 */
export function planTransferPlanes(content: GameContent, state: GameState, side: Side): Command | null {
  const sqs = (state.air?.squadrons ?? []).filter((s) => s.side === side).sort((a, b) => a.id.localeCompare(b.id));
  const ready = (s: (typeof sqs)[number]) => s.planes.reduce((n, p) => n + p.ready, 0);
  const all = (s: (typeof sqs)[number]) => s.planes.reduce((n, p) => n + p.ready + p.unready, 0);
  for (const to of sqs) {
    const cap = readyCapacity(content, to.nation, state.clock.turn);
    // Planes arrive unready, so the taker is counted with its unready planes too, or it would never fill.
    if (ready(to) * 2 >= cap || all(to) * 2 >= cap) continue;
    for (const from of sqs) {
      if (from.id === to.id) continue;
      // The giver keeps half its capacity ready and the taker fills only to half its own, so no plane is sent back again.
      const fromCap = readyCapacity(content, from.nation, state.clock.turn);
      const spare = ready(from) - Math.ceil(fromCap / 2);
      if (spare <= 0) continue;
      for (const p of from.planes) {
        const readyOnes = Math.min(spare, p.ready, Math.ceil(cap / 2) - all(to));
        if (readyOnes <= 0) continue;
        // A transfer sends the unready planes of that type first, so send them along with the ready ones wanted.
        const n = p.unready + readyOnes;
        const range = aircraft(content, p.type).range;
        const d = from.hex === to.hex ? 0 : airDistance(content, from.hex, to.hex);
        if (d === null || d > range * 2) continue;
        if (transferError(content, state, side, from.id, to.id, p.type, n) === null) return { type: "TransferPlanes", side, from: from.id, to: to.id, planeType: p.type, planes: n };
      }
    }
  }
  return null;
}

/** Every other squadron of fighters that can carry bombs is readied with them (4.44), for attacks on the troops at the front. */
export function planLoads(content: GameContent, state: GameState, side: Side): Command | null {
  const sqs = (state.air?.squadrons ?? []).filter((s) => s.side === side).sort((a, b) => a.id.localeCompare(b.id));
  for (const [i, sq] of sqs.entries()) {
    for (const p of sq.planes) {
      const t = aircraft(content, p.type);
      const bombs = t.fighter && !t.base ? t.loads?.find((l) => aircraft(content, l).dual) : undefined;
      if (i % 2 === 1 && bombs && !sq.loads?.[p.type] && loadError(content, state, side, sq.id, p.type, bombs) === null) return { type: "SetLoad", side, squadronId: sq.id, planeType: p.type, as: bombs };
    }
  }
  return null;
}

/**
 * Reserve Designation (18.12): a side that is holding keeps its fastest tank units a little way back in reserve, to
 * come in once the enemy has shown where he attacks. Only units that would not be needed in the line: well clear of
 * the enemy, and not alone in their hex.
 */
export function planReserves(content: GameContent, state: GameState, side: Side, holding: boolean): Command | null {
  if (!holding || state.clock.segment > 1) return null;
  const mine = Object.values(state.units).filter((u) => u.side === side && !u.raider && isCombatUnit(content, u));
  if (mine.some((u) => u.movedThisSegment)) return null;
  const already = mine.filter((u) => u.reserve > 0).length;
  if (already >= Math.floor(mine.length * RESERVE_SHARE)) return null;
  const foes = enemyCombatHexes(content, state, side);
  const tanks = (u: Unit) => u.elements.reduce((n, e) => n + (content.elementTypes[e.type]?.kind === "tank" ? e.toe : 0), 0);
  const pick = mine
    .filter((u) => u.reserve === 0 && !u.garrison && !u.holdUntilAssaulted && tanks(u) > 0)
    .filter((u) => {
      const d = nearest(u.hex, foes);
      return d >= RESERVE_NEAR && d <= RESERVE_FAR && mine.some((o) => o.id !== u.id && o.hex === u.hex && o.reserve === 0);
    })
    .sort((a, b) => tanks(b) - tanks(a) || a.id.localeCompare(b.id))[0];
  return pick ? { type: "SetReserve", side, unitId: pick.id, reserve: true } : null;
}

/** Reserve Release (18.2): reserves come in where an enemy unit has come within reach; the rest wait. */
export function releaseReserves(content: GameContent, state: GameState, side: Side, units: readonly string[], first: boolean): string[] {
  if (!first) return [...units];
  const foes = enemyCombatHexes(content, state, side);
  return units.filter((id) => {
    const u = state.units[id];
    return !!u && nearest(u.hex, foes) <= RESERVE_NEAR;
  });
}

/** Units train only this far from the enemy. */
const TRAIN_SAFE = 10;
const INFANTRY_KINDS = new Set(["infantry", "machinegun", "engineer"]);

/**
 * Training (17.3): an untrained unit well behind the front makes for the nearest hex of its side's training area and
 * waits there without spending CP while a trained battalion of its kind stands with it; if none does, the nearest such
 * battalion that is also far from the enemy comes to it.
 */
export function trainingPlan(content: GameContent, state: GameState, side: Side): { stay: Set<string>; goals: Map<string, HexId> } {
  const stay = new Set<string>();
  const goals = new Map<string, HexId>();
  const rules = content.rules.training;
  const area = content.scenario.trainingHexes?.[side] ?? [];
  if (!rules || !area.length) return { stay, goals };
  const foes = enemyCombatHexes(content, state, side);
  const mine = Object.values(state.units)
    .filter((u) => u.side === side && !u.raider && isCombatUnit(content, u))
    .sort((a, b) => a.id.localeCompare(b.id));
  const tanky = (u: Unit) => u.elements.some((e) => e.toe > 0 && content.elementTypes[e.type]?.kind === "tank");
  const teaches = (o: Unit, u: Unit) =>
    o.id !== u.id &&
    o.morale >= o.trainedMorale &&
    combatToe(content, o) > 0 &&
    totalToe(o) >= o.startToe * rules.instructorMinShare &&
    (tanky(u) ? mainKind(content, o) === "tank" : INFANTRY_KINDS.has(mainKind(content, o)));
  const taken = new Set<string>();
  for (const u of mine) {
    if (u.morale >= u.trainedMorale || u.garrison || u.holdUntilAssaulted || nearest(u.hex, foes) <= TRAIN_SAFE) continue;
    if (!area.includes(u.hex)) {
      const to = [...area].filter((h) => nearest(h, foes) > TRAIN_SAFE).sort((a, b) => hexDistance(u.hex, a) - hexDistance(u.hex, b) || a.localeCompare(b))[0];
      if (to) goals.set(u.id, to);
      continue;
    }
    stay.add(u.id);
    const here = mine.find((o) => o.hex === u.hex && !taken.has(o.id) && teaches(o, u));
    if (here) {
      stay.add(here.id);
      taken.add(here.id);
      continue;
    }
    const come = mine
      .filter((o) => !taken.has(o.id) && !stay.has(o.id) && !goals.has(o.id) && !area.includes(o.hex) && nearest(o.hex, foes) > TRAIN_SAFE && teaches(o, u))
      .sort((a, b) => hexDistance(a.hex, u.hex) - hexDistance(b.hex, u.hex) || a.id.localeCompare(b.id))[0];
    if (come) {
      goals.set(come.id, u.hex);
      taken.add(come.id);
    }
  }
  return { stay, goals };
}
