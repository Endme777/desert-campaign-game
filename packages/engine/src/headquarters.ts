/**
 * Headquarters that have lost their troops (3.33-3.36, 10.29, 19.62).
 *
 * When every battalion of a division or brigade is gone, its headquarters
 * stays on the map as a cadre: no stacking points, no zone of control, no
 * fight in it. New battalions can be attached and assigned to it, but the
 * lost ones do not come back. Alone in an enemy zone of control it is
 * captured at once.
 */
import type { GameContent, Side } from "./content.js";
import { otherSide } from "./content.js";
import type { Draft, Mut } from "./draft.js";
import { zocMap } from "./movement.js";
import { takePrisoners } from "./prisoners.js";
import { rememberLost, rememberMembers } from "./rebuild.js";
import { isRommel } from "./rommel.js";
import type { Element, GameState, Unit } from "./state.js";
import { bareHeadquarters, combatToe, elementType, isCombatUnit, ownWeapons, tankSquad, waitingVehicleTypes } from "./units.js";

/**
 * Battalions of a formation with nothing left are gone (19.62), except the headquarters' own weapons and
 * units whose vehicles are under repair. Their places in the formation are free for others (19.23, 19.66). Returns
 * how many entries went, and the names of the battalions.
 */
function strikeLost(d: Draft, u: Mut<Unit>): { count: number; names: string[] } {
  const { content } = d;
  const unit = u as Unit;
  const waiting = waitingVehicleTypes(d.s as GameState, unit);
  const spent = (e: Element) => e.toe <= 0 && !ownWeapons(content, unit, e) && !waiting.has(e.type);
  // A battalion that mixes weapons is lost only when all of them are. One that never had any strength here, such as
  // flak set aside for a game without the air rules, has not been lost; it only goes when nothing else is left.
  const bare = bareHeadquarters(content, unit);
  const gone = new Set(
    unit.members
      .filter((m) => {
        const own = unit.elements.filter((e) => e.group === m.id);
        return own.every(spent) && (bare || own.some((e) => e.max > 0));
      })
      .map((m) => m.id),
  );
  const lost = unit.elements.filter((e) => (e.group ? gone.has(e.group) : bare && spent(e)));
  if (lost.length === 0) return { count: 0, names: [] };
  // Small units and engineers may be rebuilt (addition to 19.62, 23.12).
  rememberMembers(d, unit, gone);
  const names = unit.members.filter((m) => gone.has(m.id)).map((m) => m.name);
  u.elements = u.elements.filter((e) => !lost.includes(e as Element));
  u.members = u.members.filter((m) => !gone.has(m.id));
  // The formation is still measured against its full make-up (9.26) until others take their places.
  u.lostToe = (u.lostToe ?? 0) + lost.reduce((n, e) => n + (e.addOn ? 0 : e.max), 0);
  return { count: lost.length, names };
}

/** Take the lost battalions off a formation that still has other troops. */
export function strikeLostBattalions(d: Draft, u: Mut<Unit>, reason: string) {
  if (u.members.length === 0) return;
  const { names } = strikeLost(d, u);
  if (names.length > 0) d.events.push({ type: "BattalionsLost", unitId: u.id, side: u.side, hex: u.hex, names, reason });
}

/** A formation whose troops are all gone keeps only its headquarters, that one's own weapons, and vehicles under repair. */
export function reduceToHeadquarters(d: Draft, u: Mut<Unit>, reason: string) {
  const { content } = d;
  if (tankSquad(content, u as Unit)) return;
  const lost = strikeLost(d, u).count;
  if (u.cadre || (lost === 0 && u.elements.every((e) => elementType(content, e as Element).kind === "hq"))) return;
  u.cadre = true;
  u.holdUntilAssaulted = false;
  d.events.push({ type: "HeadquartersLeft", unitId: u.id, name: u.name, side: u.side, hex: u.hex, reason });
}

/** A headquarters with a combat value of its own, even one in parentheses, is not simply picked up (3.36). */
function hasValues(content: GameContent, u: Unit): boolean {
  return u.elements.some((e) => {
    const t = elementType(content, e);
    return e.toe > 0 && t.assaultOffense + t.assaultDefense + t.barrage + t.antiArmor + (t.aa ?? 0) > 0;
  });
}

/** Would the enemy pick up this headquarters where it stands (3.36)? */
export function headquartersInDanger(content: GameContent, state: GameState, u: Unit): boolean {
  return exposed(content, state, u) && zocMap(content, state, otherSide(u.side)).has(u.hex);
}

function exposed(content: GameContent, state: GameState, u: Unit): boolean {
  if (isRommel(content, u) || u.raider) return false;
  // Engineers on their own have no use of their strength (23.11).
  if (bareHeadquarters(content, u) ? hasValues(content, u) : combatToe(content, u) <= 0 || isCombatUnit(content, u)) return false;
  return !Object.values(state.units).some((o) => o.side === u.side && o.hex === u.hex && isCombatUnit(content, o));
}

/** Enemy headquarters alone in a zone of control of `by` are captured, each as one prisoner point (3.36, 10.29). */
export function captureHeadquarters(d: Draft, by: Side) {
  const { content } = d;
  const state = d.s as GameState;
  const alone = Object.values(state.units).filter((u) => u.side !== by && exposed(content, state, u));
  if (alone.length === 0) return;
  const zoc = zocMap(content, state, by);
  for (const u of alone) {
    const from = zoc.get(u.hex)?.[0];
    if (!from) continue;
    d.s.totals[u.side].unitsLost += 1;
    const squad = tankSquad(content, u) !== null;
    if (!squad) d.s.totals[u.side].prisoners += 1;
    d.events.push({ type: "UnitEliminated", unitId: u.id, name: u.name, side: u.side, reason: squad ? "alone next to the enemy" : bareHeadquarters(content, u) ? "headquarters captured, alone next to the enemy" : "captured, alone next to the enemy" });
    rememberLost(d, u);
    delete d.s.units[u.id];
    if (squad) continue; // eliminated, not captured (22.63)
    takePrisoners(d, by, from, 1);
  }
}
