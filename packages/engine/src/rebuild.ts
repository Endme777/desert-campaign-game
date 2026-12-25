/**
 * Units that may come back after they were lost.
 *
 * A battalion that is wiped out is gone for good (19.62). The exceptions:
 * units that never had more than one or two points (addition to 19.62) and
 * engineers (23.12) can be rebuilt with replacement points, and a lost
 * headquarters can be revived with two infantry points while at least half
 * of the units assigned to it still stand on their own (19.63). Such losses
 * are kept in `state.lost`.
 */
import type { GameContent, Side } from "./content.js";
import type { Draft, Mut } from "./draft.js";
import { newUnitLogistics } from "./logistics.js";
import { fitsStack } from "./movement.js";
import { assignedUnits, hasPlaceFor, inReorganization, memberUnit } from "./organization.js";
import { canFill, gunPointsFor, refillCost, useGuns } from "./repair.js";
import { isRommel } from "./rommel.js";
import { squadLost } from "./squads.js";
import type { GameState, LostUnit, ReplacementPoints, Unit } from "./state.js";
import { elementType, FORMATION_HQ } from "./units.js";

/** Units with no more than this at full strength may be recreated when they are lost (addition to 19.62). */
const SMALL = 2;
/** Infantry points that revive a headquarters (19.63). */
export const HQ_POINTS = 2;

const isHq = (content: GameContent, u: Unit) => u.size !== "battalion" && u.size !== "company" && u.elements.some((e) => elementType(content, e).kind === "hq");

function rebuildable(content: GameContent, u: Unit): boolean {
  const own = u.elements.filter((e) => !e.addOn && e.max > 0);
  if (own.length === 0 || own.some((e) => elementType(content, e).kind === "hq")) return false;
  return own.reduce((n, e) => n + e.max, 0) <= SMALL || own.every((e) => elementType(content, e).kind === "engineer");
}

/** A lost unit as it will come back: nothing in it, rested, and independent of what the old one was doing. */
function blank(u: Unit): Unit {
  const { log: _log, held: _held, cadre: _cadre, ...rest } = JSON.parse(JSON.stringify(u)) as Mut<Unit>;
  return {
    ...(rest as Unit),
    elements: u.elements.filter((e) => !e.addOn && e.max > 0).map((e) => ({ ...e, toe: 0 })),
    trucks: { light: 0, medium: 0, heavy: 0 },
    garrison: false,
    holdUntilAssaulted: false,
    cohesion: 0,
    cpSpent: 0,
    fuelPaidTo: 0,
    dismounted: false,
    movedThisSegment: false,
    frozen: false,
    pinned: false,
    engaged: false,
    outOfAmmo: false,
    breakdownPoints: 0,
    breakdownColumn: -1,
    sandstormCp: 0,
    reserve: 0,
    releasedFrom: 0,
    stageAssaults: 0,
    reserveDisorganized: false,
  };
}

function keep(d: Draft, lost: LostUnit) {
  d.s.lost = [...(d.s.lost ?? []).filter((x) => x.unit.id !== lost.unit.id), lost as Mut<LostUnit>];
}

/** Battalions of a formation that are gone: remember those that may be rebuilt. */
export function rememberMembers(d: Draft, u: Unit, memberIds: ReadonlySet<string>) {
  for (const m of u.members) {
    if (!memberIds.has(m.id) || m.category === FORMATION_HQ) continue;
    const own = memberUnit(u, m);
    if (m.formation) {
      rememberLost(d, own as Unit);
      continue;
    }
    if (rebuildable(d.content, own)) keep(d, { unit: blank(own), assigned: [], of: 0 });
  }
}

/** A counter is about to leave the map for good: remember it, or what was in it, if the rules let it come back. */
export function rememberLost(d: Draft, u: Unit) {
  const { content } = d;
  if (u.points || squadLost(d, u)) return;
  // Prisoner guards, raiders and battle groups were only ever drawn from other units.
  if (u.raider || isRommel(content, u) || u.formation === "battleGroup" || d.s.prisoners.some((p) => p.guardId === u.id)) return;
  rememberMembers(d, u, new Set(u.members.map((m) => m.id)));
  if (!isHq(content, u)) {
    if (u.members.length === 0 && rebuildable(content, u)) keep(d, { unit: blank(u), assigned: [], of: 0 });
    return;
  }
  const state = d.s as GameState;
  const now = assignedUnits(content, state, u);
  const turn = state.clock.turn;
  const setups = [...content.scenario.units, ...(content.scenario.reinforcements ?? []).filter((r) => r.turn <= turn).map((r) => r.unit)];
  // Half of all it had, not of what was left when it fell: units lost before count against it.
  const of = Math.max(now.length, setups.filter((x) => x.assignedTo === u.id).length, (u.assignSlots ?? 0) - u.members.filter((m) => m.category === FORMATION_HQ).length);
  const b = blank(u);
  const weapons = b.members.filter((m) => m.category === FORMATION_HQ);
  const elements = b.elements.filter((e) => (e.group ? weapons.some((m) => m.id === e.group) : elementType(content, e).kind === "hq"));
  const left = elements.reduce((n, e) => n + e.max, 0);
  const lostToe = Math.max(0, u.startToe - left);
  keep(d, { unit: { ...b, elements, members: weapons, lostToe }, assigned: now.filter((x) => !x.inside).map((x) => x.id), of });
}

/** Units assigned to the lost headquarters that still exist on their own, neither attached nor assigned elsewhere. */
export function survivors(state: GameState, lost: LostUnit): readonly Unit[] {
  return lost.assigned.flatMap((id) => {
    const u = state.units[id];
    return u && (u.assignedTo === null || u.assignedTo === lost.unit.id || !state.units[u.assignedTo]) ? [u] : [];
  });
}

/** Why too few of its units are left to revive this headquarters, or null (19.63). */
export function reviveError(state: GameState, lost: LostUnit): string | null {
  const left = survivors(state, lost).length;
  return lost.of > 0 && left * 2 >= lost.of ? null : `Only ${left} of the ${lost.of} units of ${lost.unit.name} are left on their own; half are needed`;
}

/** Points of the batch one strength point of the lost unit costs, or null (20.3; without the chart infantry makes engineers one for one, 19.64a). */
function costOf(content: GameContent, lost: LostUnit, r: ReplacementPoints, type: string): { readonly points: number; readonly gun?: boolean } | null {
  const c = refillCost(content, lost.unit, r, type);
  if (c || content.rules.training?.costs) return c;
  const t = content.elementTypes[r.type];
  const infantry = t?.kind === "infantry" && (t.nation === undefined || t.nation === lost.unit.nation);
  return infantry && content.elementTypes[type]?.kind === "engineer" ? { points: 1 } : null;
}

/** Can these points go into this lost unit (19.64a: infantry also rebuilds headquarters and engineers)? */
function fits(content: GameContent, lost: LostUnit, r: ReplacementPoints): boolean {
  const t = content.elementTypes[r.type];
  if (!t) return false;
  const infantry = t.kind === "infantry" && (t.nation === undefined || t.nation === lost.unit.nation);
  if (isHq(content, lost.unit)) return infantry;
  return lost.unit.elements.some((e) => costOf(content, lost, r, e.type) !== null);
}

/** Why the lost unit cannot be rebuilt with these points now, or null. */
export function rebuildError(content: GameContent, state: GameState, side: Side, unitId: string, replacementsId: string): string | null {
  const lost = state.lost?.find((x) => x.unit.id === unitId && x.unit.side === side);
  if (!lost || state.units[unitId]) return "That unit cannot be rebuilt";
  const r = state.replacements.find((x) => x.id === replacementsId && x.side === side);
  if (!r) return "Those replacement points are not yours";
  if (!inReorganization(state, side)) return "Units are rebuilt in your Reorganization Segment, before any unit moves";
  if (r.trainingLeft > 0) return "The replacement points are still in training";
  if (!fits(content, lost, r)) return `${lost.unit.name} cannot be rebuilt with these points`;
  if (isHq(content, lost.unit)) {
    if (r.toe < HQ_POINTS) return `Reviving a headquarters takes ${HQ_POINTS} infantry points in one place`;
    const err = reviveError(state, lost);
    if (err) return err;
  } else if (rebuilt(content, state, lost, r).used === 0) {
    const c = lost.unit.elements.map((e) => costOf(content, lost, r, e.type)).find((x) => x)!;
    return `${lost.unit.name} takes at least ${c.points} of these points${c.gun ? " and a gun point in the same place" : ""} (20.3)`;
  }
  if (!fitsStack(content, state, { ...rebuilt(content, state, lost, r).unit, hex: "" }, r.hex)) return "There is no room for it in that hex";
  return null;
}

function rebuilt(content: GameContent, state: GameState, lost: LostUnit, r: ReplacementPoints): { unit: Unit; used: number; guns: number } {
  const hq = isHq(content, lost.unit);
  let left = r.toe;
  let guns = 0;
  const elements = lost.unit.elements.map((e) => {
    const kind = elementType(content, e).kind;
    // Two infantry points for each strength point of a headquarters (19.63, 20.3).
    const cost = hq ? (kind === "hq" ? { points: HQ_POINTS } : null) : costOf(content, lost, r, e.type);
    if (!cost) return e;
    let toe = Math.min(e.max, Math.floor(left / cost.points));
    if ("gun" in cost && cost.gun) {
      toe = Math.min(toe, gunPointsFor(content, state, lost.unit, r.hex) - guns);
      guns += toe;
    }
    left -= toe * cost.points;
    return { ...e, toe };
  });
  const unit: Unit = { ...lost.unit, hex: r.hex, homeHex: r.hex, elements, ...(hq ? { cadre: true } : {}) };
  // Its old place may be taken by now: then it is independent (addition to 19.62).
  const parent = unit.assignedTo ? state.units[unit.assignedTo] : undefined;
  const assignedTo = parent && hasPlaceFor(content, state, parent, { ...unit, assignedTo: null }) ? parent.id : null;
  const used = r.toe - left;
  const perCp = content.rules.training?.absorbPerCp;
  return { unit: { ...unit, assignedTo, cpSpent: perCp ? Math.ceil((used + guns) / perCp) : 0 }, used, guns };
}

/** Lost units these points could rebuild now. */
export function rebuildTargets(content: GameContent, state: GameState, side: Side, replacementsId: string): readonly LostUnit[] {
  return (state.lost ?? []).filter((x) => rebuildError(content, state, side, x.unit.id, replacementsId) === null);
}

/** The points become the lost unit again, where they stand. */
export function rebuild(d: Draft, side: Side, unitId: string, replacementsId: string): string | null {
  const { content } = d;
  const state = d.s as GameState;
  const err = rebuildError(content, state, side, unitId, replacementsId);
  if (err) return err;
  const lost = state.lost!.find((x) => x.unit.id === unitId)!;
  const r = d.s.replacements.find((x) => x.id === replacementsId)!;
  const { unit, used, guns } = rebuilt(content, state, lost, r as ReplacementPoints);
  if (guns > 0) useGuns(d, lost.unit, r.hex, guns);
  // It has no supplies until some reach it.
  const log = d.s.logistics ? { ...newUnitLogistics(content, unit, false), fuel: 0, ammo: 0 } : undefined;
  for (const x of survivors(state, lost)) d.s.units[x.id]!.assignedTo = unitId;
  d.s.units[unitId] = { ...unit, ...(log ? { log } : {}) } as Mut<Unit>;
  r.toe -= used;
  d.s.replacements = d.s.replacements.filter((x) => x.toe > 0);
  d.s.lost = d.s.lost!.filter((x) => x.unit.id !== unitId);
  d.events.push({ type: "UnitRebuilt", unitId, name: unit.name, side, hex: r.hex, toe: used });
  return null;
}
