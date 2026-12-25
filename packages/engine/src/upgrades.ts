/**
 * Upgrading units with replacement points (20.5, 20.77).
 *
 * - A reconnaissance or armoured car unit without any anti-armor strength may take light tanks: each point sent to it
 *   makes one of its points an upgraded one, filling a lost point if there is one and otherwise taking the place of an
 *   ordinary point, so that the unit never exceeds its full strength (20.51-20.55). Commonwealth units of infantry
 *   divisions may not.
 * - Later in the war weaker Commonwealth infantry may be raised to the better assault rating with one infantry
 *   point for each of its own, the whole unit at once; those points need no training (20.77).
 *
 * An upgraded point is an entry of its own type: the id of the ordinary type with a plus sign after it. When upgraded
 * reconnaissance points are lost, their places are open to ordinary points again.
 */
import type { GameContent, Side, UpgradeRule } from "./content.js";
import type { Draft, Mut } from "./draft.js";
import type { Element, GameState, ReplacementPoints, Unit } from "./state.js";
import { unitCpa } from "./units.js";

type MElement = Mut<Element>;

function rulesOf(content: GameContent): readonly UpgradeRule[] {
  return content.rules.organization?.upgrades ?? [];
}

const PLUS = "+";

/** The ordinary type behind an upgraded one, or the type itself. */
export function plainType(type: string): string {
  return type.endsWith(PLUS) ? type.slice(0, -PLUS.length) : type;
}

/**
 * Battalions with American tanks alone are smaller from early 1942 on (4.46): their full strength goes down, and points
 * beyond it stay until they are lost.
 */
export function americanTanks(d: Draft) {
  const rule = d.content.rules.organization?.americanTanks;
  if (!rule || d.s.clock.turn < rule.fromTurn) return;
  for (const u of Object.values(d.s.units)) {
    if (u.side !== rule.side) continue;
    for (const g of [undefined, ...u.members.map((m) => m.id)]) {
      const tanks = u.elements.filter((e) => inGroup(e, g) && e.max > 0 && d.content.elementTypes[e.type]?.kind === "tank");
      if (tanks.length === 0 || tanks.some((e) => e.toe > 0 && !rule.types.includes(e.type)) || !tanks.some((e) => e.toe > 0)) continue;
      let over = tanks.reduce((n, e) => n + e.max, 0) - rule.max;
      // Only battalions of the usual ten: a headquarters' tanks or several battalions in one counter are no single battalion.
      if (over !== 1) continue;
      for (const e of [...tanks].sort((a, b) => b.max - b.toe - (a.max - a.toe))) {
        const n = Math.min(over, e.max);
        e.max -= n;
        over -= n;
      }
    }
  }
}

const inGroup = (e: Element, group: string | undefined) => (e.group ?? undefined) === group && !e.addOn;

/** Does the unit, or this battalion in it, belong to a formation whose units are not upgraded (20.51)? */
function barred(state: GameState, rule: UpgradeRule, unit: Unit, group: string | undefined): boolean {
  if (!rule.notIn) return false;
  const is = (u: { readonly id: string; readonly orgType?: string } | undefined) => !!u && (rule.notIn!.orgTypes.includes(u.orgType ?? "") || rule.notIn!.units.includes(u.id));
  // A battalion only attached here answers to its own formation.
  const member = group ? unit.members.find((m) => m.id === group) : undefined;
  let up: string | null = member ? member.assignedTo : unit.id;
  for (let n = 0; up && n < 4; n++) {
    if (rule.notIn.units.includes(up)) return true;
    const f: Unit | undefined = state.units[up];
    if (is(f)) return true;
    up = f?.assignedTo ?? null;
  }
  return false;
}

/** Points on their way to upgrade this unit (or battalion in it). */
function onTheWay(state: GameState, unitId: string, group: string | undefined): number {
  return state.replacements.filter((r) => r.upgrade && r.unitId === unitId && (r.group ?? undefined) === group).reduce((n, r) => n + r.toe, 0);
}

/** The rule these points could upgrade these entries by, and how many points it takes. */
function match(content: GameContent, state: GameState, unit: Unit, group: string | undefined, type: string): { rule: UpgradeRule; from: Element; points: number } | null {
  for (const rule of rulesOf(content)) {
    if (rule.side !== unit.side || !rule.with.includes(type)) continue;
    const from = unit.elements.find((e) => inGroup(e, group) && rule.from.includes(e.type) && e.max > 0);
    if (!from) continue;
    // Room for as many points as the unit may have; a whole unit needs one for each point it has now.
    return { rule, from, points: rule.whole ? from.toe : from.max };
  }
  return null;
}

/** Why these replacement points may not go to upgrade this unit (or battalion in it), or how many it can take. */
export function upgradeError(content: GameContent, state: GameState, side: Side, replacementsId: string, unitId: string, memberId?: string): { error: string } | { room: number } {
  const pts = state.replacements.find((r) => r.id === replacementsId);
  if (!pts || pts.side !== side) return { error: "No such replacement points of yours" };
  if (pts.upgrade || pts.addOn) return { error: "These points are already on their way to a unit" };
  const unit = state.units[unitId];
  if (!unit || unit.side !== side) return { error: `No unit ${unitId} of yours` };
  const member = memberId ? unit.members.find((m) => m.id === memberId) : undefined;
  if (memberId && !member) return { error: `${memberId} is not part of ${unit.name}` };
  const name = member?.name ?? unit.name;
  const m = match(content, state, unit, memberId, pts.type);
  if (!m) return { error: `${name} cannot be upgraded with these points` };
  if (state.clock.turn < m.rule.fromTurn) return { error: `Not before Game-Turn ${m.rule.fromTurn}` };
  if (barred(state, m.rule, unit, memberId)) return { error: `${name} belongs to an infantry division, whose reconnaissance units are not upgraded` };
  const room = m.points - onTheWay(state, unit.id, memberId);
  if (room <= 0) return { error: `${name} needs no more points to upgrade` };
  return { room };
}

/** Send replacement points to a unit to upgrade it. */
export function sendUpgrade(d: Draft, side: Side, replacementsId: string, unitId: string, memberId?: string): string | null {
  const check = upgradeError(d.content, d.s as GameState, side, replacementsId, unitId, memberId);
  if ("error" in check) return check.error;
  const pts = d.s.replacements.find((r) => r.id === replacementsId)!;
  if (pts.toe > check.room) {
    const { group: _g, repaired: _r, ...rest } = pts;
    d.s.replacements.push({ ...rest, id: `rp${d.s.nextId++}`, toe: pts.toe - check.room, unitId: null } as Mut<ReplacementPoints>);
    pts.toe = check.room;
  }
  pts.unitId = unitId;
  pts.upgrade = true;
  delete pts.repaired;
  if (memberId) pts.group = memberId;
  else delete pts.group;
  const rule = match(d.content, d.s as GameState, d.s.units[unitId] as Unit, memberId, pts.type)!.rule;
  if (rule.untrained) pts.trainingLeft = 0;
  d.events.push({ type: "UpgradeSent", side, unitId, memberId: memberId ?? null, elementType: pts.type, toe: pts.toe });
  return null;
}

/** Units (and battalions inside them) these points may upgrade now, for the UI and the computer. */
export function upgradeTargets(content: GameContent, state: GameState, side: Side, replacementsId: string): { unitId: string; memberId?: string; room: number }[] {
  const pts = state.replacements.find((r) => r.id === replacementsId);
  if (!pts || !rulesOf(content).some((r) => r.side === side && r.with.includes(pts.type) && state.clock.turn >= r.fromTurn)) return [];
  const out: { unitId: string; memberId?: string; room: number }[] = [];
  for (const u of Object.values(state.units)) {
    if (u.side !== side) continue;
    for (const g of [undefined, ...u.members.map((m) => m.id)]) {
      const r = upgradeError(content, state, side, replacementsId, u.id, g);
      if ("room" in r) out.push({ unitId: u.id, ...(g ? { memberId: g } : {}), room: r.room });
    }
  }
  return out;
}

/** One of the unit's points becomes an upgraded one: in a lost point's place if there is one (20.52). */
function convertOne(unit: Mut<Unit>, from: MElement) {
  const to = from.type + PLUS;
  let plus = unit.elements.find((e) => e.type === to && (e.group ?? undefined) === (from.group ?? undefined) && !e.addOn);
  if (!plus) {
    plus = { type: to, toe: 0, max: 0, ...(from.group ? { group: from.group } : {}) };
    unit.elements.splice(unit.elements.indexOf(from) + 1, 0, plus);
  }
  if (from.toe >= from.max) from.toe -= 1;
  from.max -= 1;
  plus.toe += 1;
  plus.max += 1;
}

/** The places of upgraded points that were lost are ordinary ones again. */
export function reopenUpgraded(content: GameContent, d: Draft) {
  const partial = new Set(rulesOf(content).filter((r) => !r.whole).flatMap((r) => r.from));
  if (partial.size === 0) return;
  for (const u of Object.values(d.s.units)) {
    for (const e of [...u.elements]) {
      const plain = plainType(e.type);
      if (plain === e.type || !partial.has(plain) || e.toe >= e.max) continue;
      let own = u.elements.find((x) => x.type === plain && (x.group ?? undefined) === (e.group ?? undefined) && !x.addOn);
      if (!own) {
        own = { type: plain, toe: 0, max: 0, ...(e.group ? { group: e.group } : {}) };
        u.elements.splice(u.elements.indexOf(e), 0, own);
      }
      const lost = e.max - e.toe;
      own.max += lost;
      e.max -= lost;
      if (e.max <= 0) u.elements.splice(u.elements.indexOf(e), 1);
    }
  }
}

/** Organization Phase: points sent to upgrade a unit that have reached it do so (20.49). */
export function absorbUpgrades(d: Draft) {
  reopenUpgraded(d.content, d);
  const state = d.s as GameState;
  const done = new Set<string>();
  // The unit may have joined a formation's counter or left one meanwhile.
  for (const r of d.s.replacements) {
    if (!r.upgrade || !r.unitId) continue;
    const id = r.group ?? r.unitId;
    const carrier = Object.values(state.units).find((u) => u.members.some((x) => x.id === id));
    if (carrier) {
      r.unitId = carrier.id;
      r.group = id;
    } else if (r.group && state.units[r.group]) {
      r.unitId = r.group;
      delete r.group;
    }
  }
  for (const r of d.s.replacements) {
    if (!r.upgrade || done.has(`${r.unitId}|${r.group ?? ""}`)) continue;
    const unit = r.unitId ? d.s.units[r.unitId] : undefined;
    const m = unit && unit.side === r.side ? match(d.content, state, unit as Unit, r.group, r.type) : null;
    if (!unit || !m || m.points <= 0) {
      // The unit is gone or needs them no longer: they go where they are wanted.
      delete r.upgrade;
      delete r.group;
      r.unitId = null;
      continue;
    }
    done.add(`${r.unitId}|${r.group ?? ""}`);
    const here = d.s.replacements.filter((x) => x.upgrade && x.unitId === r.unitId && (x.group ?? undefined) === (r.group ?? undefined) && x.hex === unit.hex && x.trainingLeft <= 0);
    const have = here.reduce((n, x) => n + x.toe, 0);
    const from = m.from as MElement;
    const n = Math.min(have, m.points);
    // The whole unit is upgraded together, or not at all (20.77).
    if (n <= 0 || (m.rule.whole && n < m.points)) continue;
    if (m.rule.whole) from.type += PLUS;
    else for (let i = 0; i < n; i++) convertOne(unit, from);
    let left = n;
    for (const x of here) {
      const t = Math.min(left, x.toe);
      x.toe -= t;
      left -= t;
      if (x.toe > 0) {
        delete x.upgrade;
        delete x.group;
      }
    }
    const perCp = d.content.rules.training?.absorbPerCp;
    if (perCp) {
      const over = () => Math.max(0, unit.cpSpent - unitCpa(d.content, unit as Unit));
      const before = over();
      unit.cpSpent += Math.ceil(n / perCp);
      unit.cohesion -= over() - before;
    }
    d.events.push({ type: "UnitUpgraded", side: unit.side, unitId: unit.id, memberId: r.group ?? null, elementType: plainType(from.type), toe: n });
  }
  d.s.replacements = d.s.replacements.filter((x) => x.toe > 0);
}
