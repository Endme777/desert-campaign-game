/**
 * Organization (19): formations and the battalions and companies inside them.
 *
 * A formation's counter carries its member units as groups of sub-unit
 * entries. A member can be detached as its own counter, which stays
 * assigned to the formation, and attached again later. Units that are not
 * the formation's own may also be attached, within the Maximum Attachment
 * Chart (19.5), but only in the Reorganization Segment, which the engine
 * takes as the start of the side's own phase, before any unit has moved.
 */
import type { AttachmentLimit, FormationType, GameContent, Nation, OrgChartPeriod, OrgPlace, Side, Trucks, UnitSetup, UnitSize } from "./content.js";
import type { Draft, Mut } from "./draft.js";
import { fitsStack } from "./movement.js";
import type { Element, GameState, Member, Unit } from "./state.js";
import { elementType, FORMATION_HQ, isShell, tankSquad, unitCpa } from "./units.js";
import { mergeLogistics, splitLogistics } from "./logistics.js";

type MUnit = Mut<Unit>;

/** The kind of sub-unit with the most TOE among these elements. */
function mainKind(content: GameContent, elements: readonly Element[]): string {
  const toe = new Map<string, number>();
  for (const e of elements) {
    const k = elementType(content, e).kind;
    toe.set(k, (toe.get(k) ?? 0) + Math.max(e.toe, e.max));
  }
  let best = "hq";
  let n = -1;
  for (const [k, v] of toe) if (k !== "hq" && v > n) [best, n] = [k, v];
  return best;
}

export function defaultFormation(content: GameContent, u: UnitSetup): FormationType {
  if (u.formation) return u.formation;
  const tanks = mainKind(content, u.elements.map((e) => ({ ...e, max: e.toe }))) === "tank";
  if (u.size === "division") return tanks ? "armorDivision" : "infantryDivision";
  if (u.size === "brigade" || u.size === "superBrigade" || u.size === "hq") return tanks ? "tankBrigade" : "brigade";
  return "battalion";
}

export function defaultNation(content: GameContent, u: UnitSetup): Nation {
  if (u.nation) return u.nation;
  for (const e of u.elements) {
    const n = content.elementTypes[e.type]?.nation;
    if (n) return n;
  }
  return u.side === "commonwealth" ? "commonwealth" : "italian";
}

/**
 * Members of a formation, from its sub-unit entries: each non-headquarters
 * entry of a counter with two or more is a battalion or company of its own,
 * unless it joins the one before it. A battalion or company has no members,
 * whatever weapons it mixes.
 */
export function initialMembers(content: GameContent, u: UnitSetup): { elements: Element[]; members: Member[] } {
  const entries = u.elements.map((e, i) => ({ e, i, kind: content.elementTypes[e.type]?.kind }));
  const small = (u.size === "battalion" || u.size === "company") && !u.elements.some((e) => e.unit);
  const extra = (e: { readonly addOn?: boolean }) => (e.addOn ? { addOn: true as const } : {});
  const parts = small ? [] : entries.filter((x) => (x.kind !== "hq" || x.e.unit) && !x.e.joined && !x.e.addOn);
  if (parts.length < 2 && !parts.some((x) => x.e.unit)) return { elements: u.elements.map((e) => ({ type: e.type, toe: e.toe, max: e.max ?? e.toe, ...extra(e) })), members: [] };
  // A tank battalion of several types is not called after the first of them.
  const mixed = new Set(parts.filter((p) => p.kind === "tank" && entries[p.i + 1]?.e.joined && entries[p.i + 1]!.e.type !== p.e.type).map((p) => p.i));
  const members: Member[] = [];
  const count = new Map<string, number>();
  const elements = entries.map(({ e, i, kind }) => {
    const last = members[members.length - 1];
    if (kind === "hq" && !e.unit && !e.joined) return { type: e.type, toe: e.toe, max: e.max ?? e.toe };
    if (e.addOn && !last) return { type: e.type, toe: e.toe, max: e.max ?? e.toe, addOn: true };
    if ((e.joined || e.addOn) && last) return { type: e.type, toe: e.toe, max: e.max ?? e.toe, group: last.id, ...extra(e) };
    const id = e.unit?.id ?? `${u.id}.${i}`;
    const t = content.elementTypes[e.type]!;
    const what = mixed.has(i) ? "tank battalion" : e.type;
    const n = (count.get(what) ?? 0) + 1;
    count.set(what, n);
    const alike = mixed.has(i) ? mixed.size : parts.filter((p) => p.e.type === e.type && !mixed.has(p.i)).length;
    const label = `${mixed.has(i) ? what : t.name}${alike > 1 ? ` ${n}` : ""}`;
    members.push({
      id,
      name: e.unit?.name ?? `${u.name}: ${label}`,
      short: e.unit?.short ?? `${(u.short ?? u.name).slice(0, 6)} ${n}`,
      size: e.unit?.size ?? e.size ?? t.size ?? "battalion",
      assignedTo: e.unit ? (e.unit.assignedTo ?? null) : u.id,
      category: e.unit?.orgCategory ?? e.unit?.orgType ?? e.orgCategory ?? elementCategory(content, e.type),
      ...(e.unit?.under ? { under: e.unit.under } : {}),
      ...(e.unit?.orgType ? { orgType: e.unit.orgType } : {}),
      ...(e.unit?.formation ? { formation: e.unit.formation } : {}),
      ...(e.unit?.morale !== undefined ? { own: { morale: e.unit.morale, trainedMorale: Math.max(e.unit.morale, e.unit.trainedMorale ?? e.unit.morale) } } : {}),
    });
    return { type: e.type, toe: e.toe, max: e.max ?? e.toe, group: id };
  });
  return { elements, members };
}

/** In the Reorganization Segment: the side's own movement, before any of its units has moved. */
export function inReorganization(state: GameState, side: Side): boolean {
  return (
    state.pending.kind === "movement" &&
    state.pending.side === side &&
    state.clock.segment === 1 &&
    !Object.values(state.units).some((u) => u.side === side && u.movedThisSegment)
  );
}

/** Pay CP, with cohesion for anything past the CPA, as for any other action. */
function pay(u: MUnit, cp: number, cpa: number) {
  const over = (x: number) => Math.max(0, x - cpa);
  const before = over(u.cpSpent);
  u.cpSpent += cp;
  u.cohesion -= over(u.cpSpent) - before;
}

function memberElements(u: Unit, memberId: string): Element[] {
  return u.elements.filter((e) => e.group === memberId);
}

/** The members carried by a formation that is itself a member: its battalions, and theirs (19.46). */
function carriedBy(u: Unit, memberId: string): Member[] {
  return u.members.filter((m) => m.under === memberId).flatMap((m) => [m, ...carriedBy(u, m.id)]);
}

/** A member with everything it carries. */
function withCarried(u: Unit, memberId: string): Element[] {
  const ids = new Set([memberId, ...carriedBy(u, memberId).map((m) => m.id)]);
  return u.elements.filter((e) => e.group !== undefined && ids.has(e.group));
}

/** Attached to the counter or to a formation in it, without belonging to either: it counts against the limit (19.5, 19.46). */
function isExtra(u: Unit, m: Member): boolean {
  return m.assignedTo !== u.id && !u.members.some((x) => x.id === m.assignedTo);
}

/** Share of the formation's trucks that goes with a member: in proportion to the foot TOE it takes. */
function truckShare(content: GameContent, u: Unit, memberId: string) {
  const foot = (els: readonly Element[]) => els.filter((e) => ["infantry", "machinegun", "engineer"].includes(elementType(content, e).kind)).reduce((n, e) => n + e.toe, 0);
  const all = foot(u.elements);
  const part = foot(withCarried(u, memberId));
  const f = all > 0 ? part / all : 0;
  return { light: Math.floor(u.trucks.light * f), medium: Math.floor(u.trucks.medium * f), heavy: Math.floor(u.trucks.heavy * f) };
}

/** The counter a member would become if it were detached now, or why it cannot be. */
function splitOff(content: GameContent, state: GameState, side: Side, unitId: string, memberId: string, reacting = false): string | { unit: MUnit; trucks: Trucks } {
  if (!content.rules.organization) return "Units cannot be reorganized in this scenario";
  const parent = state.units[unitId];
  if (!parent || parent.side !== side) return `No unit ${unitId} of yours`;
  if (!reacting && (state.pending.kind !== "movement" || state.pending.side !== side)) return "Units are detached in your own movement";
  if (parent.garrison || parent.holdUntilAssaulted) return `${parent.name} may not split up`;
  const m = parent.members.find((x) => x.id === memberId);
  if (!m) return `${memberId} is not part of ${parent.name}`;
  const els = withCarried(parent, memberId);
  if (els.every((e) => e.toe <= 0)) return `${m.name} has no strength left`;
  // Only the formation's own units leave at any time; others in the Reorganization or Movement Segment (19.43, 19.44), which is where this runs.
  const trucks = truckShare(content, parent, memberId);
  const unit: MUnit = { ...memberUnit(parent, m), trucks };
  if (!fitsStack(content, state, { ...(unit as Unit), hex: "" }, parent.hex)) return `${m.name} would break the stacking limit in ${parent.hex}`;
  return { unit, trucks };
}

/** The battalions of a side next to a hex as they would be if they left their formations to react (8.56). */
export function partsNextTo(content: GameContent, state: GameState, side: Side, near: (hex: string) => boolean): { parent: Unit; unit: Unit }[] {
  const out: { parent: Unit; unit: Unit }[] = [];
  const cost = content.rules.organization?.cp.detach ?? 0;
  for (const u of Object.values(state.units)) {
    if (u.side !== side || u.members.length === 0 || !near(u.hex)) continue;
    for (const m of u.members) {
      const s = splitOff(content, state, side, u.id, m.id, true);
      if (typeof s === "string") continue;
      const gone = new Set([s.unit.id, ...s.unit.members.map((x) => x.id)]);
      const left = { ...u, elements: u.elements.filter((e) => !e.group || !gone.has(e.group)), members: u.members.filter((x) => !gone.has(x.id)), startToe: u.startToe - s.unit.startToe };
      // The formation may not become a shell by it (8.56).
      if (!isShell(content, u) && isShell(content, left)) continue;
      const unit: MUnit = { ...s.unit, hex: u.hex, cpSpent: u.cpSpent };
      pay(unit, cost, unitCpa(content, unit as Unit));
      out.push({ parent: u, unit: unit as Unit });
    }
  }
  return out;
}

/** A unit inside a formation as a counter of its own, with the units it carries, but without its share of the trucks. */
export function memberUnit(parent: Unit, m: Member): MUnit {
  const carried = carriedBy(parent, m.id);
  const all = withCarried(parent, m.id);
  const unit: MUnit = {
    ...(JSON.parse(JSON.stringify(parent)) as MUnit),
    id: m.id,
    name: m.name,
    short: m.short,
    size: m.size,
    homeHex: parent.hex,
    elements: all.map((e) => ({ type: e.type, toe: e.toe, max: e.max, ...(e.group && e.group !== m.id ? { group: e.group } : {}), ...(e.addOn ? { addOn: true } : {}) })),
    startToe: all.reduce((n, e) => n + (e.addOn ? 0 : e.max), 0),
    trucks: { light: 0, medium: 0, heavy: 0 },
    garrison: false,
    holdUntilAssaulted: false,
    members: carried.map(({ under, ...x }) => (under && under !== m.id ? { ...x, under } : x)),
    assignedTo: m.assignedTo,
    formation: m.formation ?? "battalion",
    attachLimit: null,
  };
  delete unit.orgType;
  delete unit.orgCategory;
  delete unit.abroad;
  delete unit.assignSlots;
  delete unit.lostToe;
  delete unit.cadre;
  if (m.orgType) unit.orgType = m.orgType;
  if (m.category) unit.orgCategory = m.category;
  if (m.abroad) unit.abroad = true;
  delete unit.trainsInto;
  if (m.own) {
    unit.morale = m.own.morale;
    unit.trainedMorale = m.own.trainedMorale;
    unit.trainingStages = 0;
    if (m.own.trainsInto) unit.trainsInto = m.own.trainsInto;
  }
  return unit;
}

/** Why the member cannot be detached now, or null. */
export function detachError(content: GameContent, state: GameState, side: Side, unitId: string, memberId: string): string | null {
  const r = splitOff(content, state, side, unitId, memberId);
  return typeof r === "string" ? r : null;
}

/** Take a member out of its counter, with the trucks and supplies given; no cost and no conditions. */
function separate(d: Draft, parent: MUnit, unit: MUnit) {
  const trucks = unit.trucks;
  const gone = new Set([unit.id, ...unit.members.map((m) => m.id)]);
  parent.elements = parent.elements.filter((e) => !e.group || !gone.has(e.group));
  parent.members = parent.members.filter((x) => !gone.has(x.id));
  parent.startToe -= unit.startToe;
  parent.trucks = { light: parent.trucks.light - trucks.light, medium: parent.trucks.medium - trucks.medium, heavy: parent.trucks.heavy - trucks.heavy };
  splitLogistics(d.content, parent, unit);
  d.s.units[unit.id] = unit;
}

/** A unit inside another counter comes out of it whatever the state of play, because the schedule calls for it (20.8). Returns it, or undefined if it is nowhere in play. */
export function callOut(d: Draft, unitId: string): MUnit | undefined {
  if (d.s.units[unitId]) return d.s.units[unitId];
  const parent = (Object.values(d.s.units) as MUnit[]).find((u) => u.members.some((m) => m.id === unitId));
  if (!parent) return undefined;
  const m = parent.members.find((x) => x.id === unitId)!;
  separate(d, parent, { ...memberUnit(parent as Unit, m as Member), trucks: truckShare(d.content, parent as Unit, unitId) });
  breakUpGroup(d, parent, d.s.units[unitId]!);
  return d.s.units[unitId];
}

/** The dated changes to single units due this Stage (4.44B, 4.45c). */
export function unitChanges(d: Draft) {
  for (const c of d.content.scenario.unitChanges ?? []) {
    if (c.turn !== d.s.clock.turn || c.stage !== d.s.clock.stage) continue;
    // The unit may be carried in another counter: it is renamed there.
    const name = c.name;
    const inside = (Object.values(d.s.units) as MUnit[]).flatMap((u) => u.members as Mut<Member>[]).find((m) => m.id === c.unitId);
    const u = d.s.units[c.unitId] ?? inside;
    if (!u) continue;
    const was = u.name;
    const side = d.s.units[c.unitId]?.side ?? (Object.values(d.s.units).find((p) => p.members.some((m) => m.id === c.unitId))!.side as Side);
    if (name) u.name = name;
    if (c.short) u.short = c.short;
    const own = d.s.units[c.unitId];
    if (own && c.free) {
      own.garrison = false;
      own.holdUntilAssaulted = false;
    }
    if (own && c.attachLimit) own.attachLimit = c.attachLimit;
    if (own && c.disband) {
      for (const m of [...own.members]) callOut(d, m.id);
      const heirs = (Object.values(d.s.units) as MUnit[]).filter((x) => x.side === own.side && x.hex === own.hex && x.id !== own.id);
      // Its last trucks and supplies go to a unit beside it.
      const heir = heirs[0];
      if (heir) {
        heir.trucks = { light: heir.trucks.light + own.trucks.light, medium: heir.trucks.medium + own.trucks.medium, heavy: heir.trucks.heavy + own.trucks.heavy };
        mergeLogistics(heir, own as Unit);
      }
      delete d.s.units[own.id];
    }
    d.events.push({ type: "UnitChanged", side, unitId: c.unitId, was, name: u.name, disbanded: c.disband ?? false });
  }
}

export function detach(d: Draft, side: Side, unitId: string, memberId: string, cpa: (u: Unit) => number, reacting = false): string | null {
  const split = splitOff(d.content, d.s as GameState, side, unitId, memberId, reacting);
  if (typeof split === "string") return split;
  const { unit } = split;
  const parent = d.s.units[unitId]!;
  const cost = d.content.rules.organization!.cp.detach;
  separate(d, parent, unit);
  pay(parent, cost, cpa(parent as Unit));
  pay(unit, cost, cpa(unit as Unit));
  d.events.push({ type: "Detached", unitId: unit.id, from: parent.id, cp: cost });
  breakUpGroup(d, parent, unit, cpa);
  return null;
}

/**
 * A battle group ends when the last unit of its own nation is detached: units of an ally leave it too, its added
 * anti-tank guns become replacement points, and its last trucks and supplies go to the unit that left last.
 */
function breakUpGroup(d: Draft, group: MUnit, left: MUnit, cpa?: (u: Unit) => number) {
  if (group.formation !== "battleGroup") return;
  const own = (m: Member) => memberNation(d.content, group as Unit, m) === group.nation;
  if (group.members.length > 0 && (group.members.some((m) => own(m as Member)) || left.nation !== group.nation)) return;
  let heir = left;
  for (const m of [...group.members]) {
    heir = { ...memberUnit(group as Unit, m as Member), trucks: truckShare(d.content, group as Unit, m.id) };
    separate(d, group, heir);
    if (cpa) {
      const cost = d.content.rules.organization!.cp.detach;
      pay(heir, cost, cpa(heir as Unit));
      d.events.push({ type: "Detached", unitId: heir.id, from: group.id, cp: cost });
    }
  }
  for (const r of d.s.replacements) {
    if (r.unitId !== group.id) continue;
    r.unitId = null;
    delete r.addOn;
  }
  for (const e of group.elements) {
    if (e.addOn && e.toe > 0) d.s.replacements.push({ id: `rp${d.s.nextId++}`, side: group.side, hex: group.hex, type: e.type, toe: e.toe, unitId: null, trainingLeft: 0 });
  }
  heir.trucks = { light: heir.trucks.light + group.trucks.light, medium: heir.trucks.medium + group.trucks.medium, heavy: heir.trucks.heavy + group.trucks.heavy };
  mergeLogistics(heir, group as Unit);
  delete d.s.units[group.id];
  d.events.push({ type: "BattleGroupDissolved", side: group.side, unitId: group.id, name: group.name });
}

/** The nation of a unit inside a counter, by its weapons. */
function memberNation(content: GameContent, parent: Unit, m: Member): Nation {
  for (const e of memberElements(parent, m.id)) {
    const n = content.elementTypes[e.type]?.nation;
    if (n) return n;
  }
  return parent.nation;
}

/** Why units of this nation, `more` of them, may not join battle groups of `nation`, or null. */
function guestError(content: GameContent, state: GameState, side: Side, nation: Nation, guest: Nation, more: number): string | null {
  if (guest === nation || more === 0) return null;
  const guests = battleGroupRules(content, nation)?.guests;
  if (!guests || guests.nation !== guest) return "A battle group is of one nation";
  let n = more;
  for (const g of Object.values(state.units)) {
    if (g.side === side && g.formation === "battleGroup" && g.nation === nation) n += g.members.filter((m) => memberNation(content, g, m) === guest).length;
  }
  return n > guests.max ? `No more than ${guests.max} units of an ally may be in battle groups at a time` : null;
}

/** The unit whose nation the group will have: the first one, or the first whose nation takes the others in as guests. */
function groupFounder(content: GameContent, units: readonly Unit[]): Unit {
  return units.find((u) => units.every((o) => o.nation === u.nation || battleGroupRules(content, u.nation)?.guests?.nation === o.nation)) ?? units[0]!;
}

function battleGroupRules(content: GameContent, nation: Nation) {
  return content.rules.organization?.battleGroups?.find((b) => b.nation === nation);
}

/** Why these units cannot form a battle group, or null (19.71-19.73). */
export function battleGroupError(content: GameContent, state: GameState, side: Side, unitIds: readonly string[]): string | null {
  const units = unitIds.map((id) => state.units[id]);
  if (units.length === 0 || units.some((u) => !u || u.side !== side)) return "Choose your own units";
  const first = groupFounder(content, units as Unit[]);
  const rules = battleGroupRules(content, first.nation);
  if (!rules) return `${first.nation === "commonwealth" ? "The Commonwealth does" : "These units do"} not form battle groups`;
  if (units.length < 2 && !rules.alone) return "A battle group takes at least two units";
  if (!inReorganization(state, side)) return "Battle groups are formed before any unit moves this phase (19.71)";
  if (units.some((u) => u!.hex !== first.hex)) return "All the units must be in one hex";
  for (const nation of new Set(units.map((u) => u!.nation))) {
    const guest = guestError(content, state, side, first.nation, nation, units.filter((u) => u!.nation === nation).length);
    if (guest) return guest;
  }
  if (units.some((u) => u!.members.length > 0 || u!.garrison)) return "Only battalions and companies, not formations or garrisons, join a battle group";
  const existing = Object.values(state.units).filter((u) => u.side === side && u.nation === first.nation && u.formation === "battleGroup").length;
  if (rules.max !== undefined && existing >= rules.max) return `No more than ${rules.max} battle groups at a time (19.73)`;
  // Check the limit as if all were attached to an empty group.
  const probe = { ...first, id: "probe", formation: "battleGroup", size: rules.size, members: [], elements: [], attachLimit: rules.limit } as Unit;
  const members: Member[] = [];
  for (const u of units) {
    const err = withinLimit(content, { ...probe, members, elements: members.flatMap((m) => state.units[m.id]!.elements.map((e) => ({ ...e, group: m.id }))) } as Unit, { size: u!.size, elements: u!.elements }, state.clock.turn);
    if (err) return err.replace(first.name, "The battle group").replace("probe", "The battle group");
    members.push({ id: u!.id, name: u!.name, short: u!.short, size: u!.size, assignedTo: "probe-x" });
  }
  return null;
}

/** Form the group: a new counter, which the units then join as attached units. */
export function formBattleGroup(d: Draft, side: Side, unitIds: readonly string[], cpa: (u: Unit) => number): string | null {
  const first = d.s.units[groupFounder(d.content, unitIds.map((id) => d.s.units[id] as Unit)).id]!;
  const rules = battleGroupRules(d.content, first.nation)!;
  const n = Object.values(d.s.units).filter((u) => u.formation === "battleGroup").length + 1;
  const id = `bg-${d.s.nextId++}`;
  const name = first.nation === "german" ? `Kampfgruppe ${n}` : `Raggruppamento ${n}`;
  const group: MUnit = {
    ...(JSON.parse(JSON.stringify(first)) as MUnit),
    id,
    name,
    short: `BG ${n}`,
    size: rules.size,
    homeHex: first.hex,
    elements: [],
    startToe: 0,
    trucks: { light: 0, medium: 0, heavy: 0 },
    members: [],
    assignedTo: null,
    formation: "battleGroup",
    attachLimit: rules.limit,
    cpSpent: 0,
    reserve: 0,
    releasedFrom: 0,
  };
  delete group.lostToe;
  delete (group as { log?: unknown }).log;
  if (first.log) group.log = { fuel: 0, ammo: 0, cargo: { ammo: 0, fuel: 0, stores: 0, water: 0 }, vehiclesWatered: first.log.vehiclesWatered, dryStages: 0, hungryTurns: 0 };
  d.s.units[id] = group;
  for (const uid of unitIds) {
    const err = attach(d, side, uid, id, cpa);
    if (err) return err;
  }
  d.events.push({ type: "BattleGroupFormed", side, unitId: id, name, hex: group.hex, members: [...unitIds] });
  return null;
}

function limitFor(content: GameContent, parent: Unit, turn: number): AttachmentLimit | null {
  if (parent.attachLimit) return parent.attachLimit;
  const rules = content.rules.organization!;
  const row = rules.limits.find(
    (l) => l.nation === parent.nation && l.formation === parent.formation && (l.fromTurn ?? -Infinity) <= turn && turn <= (l.toTurn ?? Infinity),
  );
  return row?.limit ?? null;
}

/** What one attached (not assigned) member counts as against the limit. */
function classify(content: GameContent, size: UnitSize, elements: readonly Element[]) {
  const kind = mainKind(content, elements);
  return {
    company: size === "company",
    shell: elements.reduce((n, e) => n + e.toe, 0) * 2 < elements.reduce((n, e) => n + e.max, 0),
    infantry: kind === "infantry",
    tank: kind === "tank" && size !== "company",
    gun: kind === "gun" || kind === "antitank" || kind === "antiaircraft",
    recce: kind === "recce",
    artillery: kind === "gun",
  };
}

/** Would the formation's attached (not assigned) members fit its limit? */
function withinLimit(content: GameContent, parent: Unit, extra: { size: UnitSize; elements: readonly Element[] }, turn: number, standing: ReadonlySet<string> = new Set()): string | null {
  const limit = limitFor(content, parent, turn);
  if (!limit) return `${parent.name} cannot take in other units`;
  const rules = content.rules.organization!;
  const others = parent.members
    .filter((m) => isExtra(parent, m) && !standing.has(m.id))
    .map((m) => classify(content, m.size, memberElements(parent, m.id)));
  others.push(classify(content, extra.size, extra.elements));
  if (limit.companiesOnly && others.some((o) => !o.company)) return `${parent.name} can take in companies only`;
  if (limit.artilleryOnly && others.some((o) => !o.artillery)) return `${parent.name} can take in artillery only`;
  // Division- and brigade-size formations carry a couple of full-strength companies free; battle groups their own number of companies.
  const bg = parent.formation === "battleGroup";
  let free = bg ? (limit.extraCompanies ?? 0) : parent.size === "division" || parent.size === "brigade" || parent.size === "superBrigade" ? rules.freeCompanies : 0;
  let units = 0;
  for (const o of others) {
    if (o.company && (bg || !o.shell) && free > 0) {
      free--;
      continue;
    }
    units += o.company ? 1 / 3 : 1;
  }
  if (units > limit.units + 1e-9) return `${parent.name} has no room for more units`;
  const n = (f: (o: (typeof others)[number]) => boolean) => others.filter(f).length;
  if (limit.maxInfantry !== undefined && n((o) => o.infantry) > limit.maxInfantry) return `${parent.name} has no room for more infantry`;
  if (limit.maxTank !== undefined && n((o) => o.tank) > limit.maxTank) return `${parent.name} may not take in tanks`;
  if (limit.maxInfantryOrTank !== undefined && n((o) => o.infantry || o.tank) > limit.maxInfantryOrTank) return `${parent.name} may take one infantry or one tank unit`;
  if (limit.maxGun !== undefined && n((o) => o.gun) > limit.maxGun) return `${parent.name} has no room for more guns`;
  if (limit.maxArtillery !== undefined && n((o) => o.artillery) > limit.maxArtillery) return `${parent.name} has no room for more artillery`;
  if (limit.maxRecce !== undefined && n((o) => o.recce) > limit.maxRecce) return `${parent.name} has no room for more recce`;
  return null;
}

/** Why the unit cannot be taken into the formation's counter now, or null. */
export function attachError(content: GameContent, state: GameState, side: Side, unitId: string, parentId: string): string | null {
  if (!content.rules.organization) return "Units cannot be reorganized in this scenario";
  const unit = state.units[unitId];
  const parent = state.units[parentId];
  if (!unit || unit.side !== side || !parent || parent.side !== side) return "Both units must be yours";
  if (unit.id === parent.id) return "A unit cannot attach to itself";
  if (state.pending.kind !== "movement" || state.pending.side !== side) return "Units are attached in your own movement";
  if (unit.hex !== parent.hex) return `${unit.name} must be in the same hex as ${parent.name}`;
  if (unit.members.length > 0) {
    // A formation comes in with the units it carries, into the one it belongs to or as a stand-in there (19.41, 19.45, 19.46).
    const small = SIZE_ORDER[parent.size] < SIZE_ORDER[unit.size] || unit.formation === "battleGroup" || parent.formation === "battleGroup";
    if (small || (unit.assignedTo !== parent.id && !standsIn(content, state, parent, unit))) return `${unit.name} carries units of its own; only a larger formation with a place for it can take it in`;
    for (const m of unit.members.filter((x) => isExtra(unit, x))) {
      const over = withinLimit(content, parent, { size: m.size, elements: memberElements(unit, m.id) }, state.clock.turn, standIns(content, state, parent));
      if (over) return `${over} (${m.name})`;
    }
  }
  if (unit.garrison || parent.garrison) return "Garrisons are not reorganized";
  if (tankSquad(content, unit) || tankSquad(content, parent)) return "Tank delivery and repair squadrons stay on their own";
  if (parent.formation === "battleGroup") {
    const guest = guestError(content, state, side, parent.nation, unit.nation, 1);
    if (guest) return guest;
  }
  if (parent.size === "company") return `${parent.name} is too small to take in units`;
  if (unit.assignedTo !== parent.id && !parent.members.some((m) => m.id === unit.assignedTo)) {
    // Units that are not the formation's own join only in the Reorganization Segment (19.42).
    if (!inReorganization(state, side)) return `${unit.name} is not part of ${parent.name}: attach it before any unit moves this phase`;
    // A unit standing in for a missing one takes its place and none of the room for attached units (19.45).
    if (standsIn(content, state, parent, unit)) return null;
    return withinLimit(content, parent, { size: unit.size, elements: unit.elements }, state.clock.turn, standIns(content, state, parent));
  }
  return null;
}

function substitutes(parent: Unit): Placed[] {
  return parent.members
    .filter((m) => m.substitute && m.assignedTo !== parent.id)
    .map((m) => ({ id: m.id, name: m.name, category: m.category ?? "unit", size: m.size, inside: true }));
}

/** The stand-ins whose place is still free: once the formation's own unit is there they are ordinary attached units. */
function standIns(content: GameContent, state: GameState, parent: Unit): Set<string> {
  const period = chartPeriod(content, parent.orgType, state.clock.turn);
  const subs = substitutes(parent);
  if (!period || subs.length === 0) return new Set();
  const own = assignedUnits(content, state, parent);
  const out = new Set<string>();
  let held = bestFit(content, period.places, own, state.clock.turn).size;
  const units = [...own];
  for (const s of subs) {
    const n = bestFit(content, period.places, [...units, s], state.clock.turn).size;
    if (n <= held) continue;
    held = n;
    units.push(s);
    out.add(s.id);
  }
  return out;
}

/** Whether the unit would fill a place of the formation that none of its own units has, nor another stand-in (19.45). */
export function standsIn(content: GameContent, state: GameState, parent: Unit, unit: Unit): boolean {
  if (unit.assignedTo === parent.id || !chartPeriod(content, parent.orgType, state.clock.turn)) return false;
  return placeError(content, state, parent, { id: unit.id, name: unit.name, category: unitCategory(content, unit), size: unit.size, inside: true }, undefined, true) === null;
}

export function attach(d: Draft, side: Side, unitId: string, parentId: string, cpa: (u: Unit) => number): string | null {
  const { content } = d;
  const err = attachError(content, d.s as GameState, side, unitId, parentId);
  if (err) return err;
  const rules = content.rules.organization!;
  const unit = d.s.units[unitId]!;
  const parent = d.s.units[parentId]!;
  const under = parent.members.find((m) => m.id === unit.assignedTo)?.id;
  const substitute = !under && standsIn(content, d.s as GameState, parent as Unit, unit as Unit);
  const cost = under || unit.assignedTo === parent.id ? rules.cp.attachAssigned : rules.cp.attachOther;
  // One counter from now on: the slower state of the two, then the cost.
  parent.cpSpent = Math.max(parent.cpSpent, unit.cpSpent);
  parent.cohesion = Math.min(parent.cohesion, unit.cohesion);
  parent.frozen = parent.frozen || unit.frozen;
  parent.movedThisSegment = parent.movedThisSegment || unit.movedThisSegment;
  parent.elements.push(...unit.elements.map((e) => ({ type: e.type, toe: e.toe, max: e.max, group: e.group ?? unit.id, ...(e.addOn ? { addOn: true } : {}) })));
  parent.members.push({
    id: unit.id,
    name: unit.name,
    short: unit.short,
    size: unit.size,
    assignedTo: unit.assignedTo,
    category: unitCategory(content, unit as Unit),
    ...(substitute ? { substitute: true } : {}),
    ...(unit.orgType ? { orgType: unit.orgType } : {}),
    ...(unit.formation !== "battalion" ? { formation: unit.formation } : {}),
    ...(under ? { under } : {}),
    ...(unit.abroad ? { abroad: true } : {}),
    ...(unit.morale !== parent.morale || unit.trainedMorale !== parent.trainedMorale || unit.trainsInto
      ? { own: { morale: unit.morale, trainedMorale: unit.trainedMorale, ...(unit.trainsInto ? { trainsInto: unit.trainsInto } : {}) } }
      : {}),
  });
  parent.members.push(...unit.members.map((m) => ({ ...m, under: m.under ?? unit.id })));
  parent.startToe += unit.startToe;
  parent.trucks = { light: parent.trucks.light + unit.trucks.light, medium: parent.trucks.medium + unit.trucks.medium, heavy: parent.trucks.heavy + unit.trucks.heavy };
  mergeLogistics(parent, unit as Unit);
  pay(parent, cost, cpa(parent as Unit));
  delete d.s.units[unit.id];
  d.events.push({ type: "Attached", unitId: unit.id, to: parent.id, cp: cost });
  return null;
}

/** A formation still in play: a counter of its own, or carried inside another formation's counter. */
export function inPlay(state: GameState, id: string | null): boolean {
  if (id === null) return false;
  return [...Object.values(state.units), ...(state.offMap ?? []).map((o) => o.unit)].some((u) => u.id === id || u.members.some((m) => m.id === id));
}

/** Units assigned to a formation, inside its counter or split off as counters of their own (19.2). */
export function assignedCount(state: GameState, parent: Unit): number {
  return assignedUnits(null, state, parent).length;
}

/** What a unit counts as on the Formation Organization Chart (19.3). */
export function elementCategory(content: GameContent, type: string): string {
  const t = content.elementTypes[type];
  if (!t) return "unit";
  if (t.orgCategory) return t.orgCategory;
  if (t.kind === "gun") return "artillery";
  if (t.kind === "antiaircraft") return t.heavyAa ? "haa" : "laa";
  return t.kind;
}

export function unitCategory(content: GameContent, u: Unit): string {
  if (u.orgCategory) return u.orgCategory;
  if (u.orgType) return u.orgType;
  const kind = mainKind(content, u.elements);
  const main = u.elements.find((e) => elementType(content, e).kind === kind) ?? u.elements[0];
  return main ? elementCategory(content, main.type) : "unit";
}

interface Placed {
  readonly id: string;
  readonly name: string;
  readonly category: string;
  readonly size: UnitSize;
  /** Inside the formation's counter (a member), or a counter of its own. */
  readonly inside: boolean;
}

export function assignedUnits(content: GameContent | null, state: GameState, parent: Unit): Placed[] {
  // A formation's own HQ weapons are carried as members but take no place (19.3).
  const inside = parent.members
    .filter((m) => m.assignedTo === parent.id && m.category !== FORMATION_HQ)
    .map((m) => ({ id: m.id, name: m.name, category: m.category ?? "unit", size: m.size, inside: true }));
  const outside = Object.values(state.units)
    .filter((u) => u.assignedTo === parent.id)
    .map((u) => ({ id: u.id, name: u.name, category: content ? unitCategory(content, u) : "unit", size: u.size, inside: false }));
  return [...inside, ...outside];
}

/** The make-up of a kind of formation in this Game-Turn, or null when the kind is not on the chart. */
export function chartPeriod(content: GameContent, orgType: string | undefined, turn: number): OrgChartPeriod | null {
  if (!orgType) return null;
  const rows = content.rules.organization?.chart?.[orgType];
  return rows?.find((r) => (r.fromTurn ?? 1) <= turn && turn <= (r.toTurn ?? Infinity)) ?? null;
}

/** Sizes that count as "small" for a shared place: companies, or battalions when the place says so. */
const SIZE_ORDER: Record<UnitSize, number> = { company: 0, battalion: 1, hq: 2, brigade: 3, superBrigade: 4, division: 5 };

/**
 * The places of a formation: a place for another kind of formation may stand for that formation's own places, when
 * its units are carried here rather than in a counter of its own. Every way of opening those places up is listed.
 */
function layouts(content: GameContent, places: readonly OrgPlace[], turn: number, depth = 0): OrgPlace[][] {
  let out: OrgPlace[][] = [[]];
  for (const p of places) {
    const nested = depth < 2 ? p.of.map((c) => chartPeriod(content, c, turn)).filter((x): x is OrgChartPeriod => !!x) : [];
    const options: OrgPlace[][] = [[p], ...nested.flatMap((n) => layouts(content, n.places, turn, depth + 1))];
    const next: OrgPlace[][] = [];
    for (const a of out) for (const b of options) if (next.length < 256) next.push([...a, ...b]);
    out = next;
  }
  return out;
}

/** The most of these units that fit the places, and which ones: the first best set found, trying units and places in order. */
export function fit(places: readonly OrgPlace[], units: readonly Placed[]): Set<string> {
  const room = places.map((p) => p.upTo ?? 1);
  const share = (p: OrgPlace, u: Placed) => (p.upTo && SIZE_ORDER[u.size] <= SIZE_ORDER[p.small ?? "company"] ? 1 : (p.upTo ?? 1));
  let best = new Set<string>();
  const chosen: string[] = [];
  const allows = (p: OrgPlace, u: Placed) => (p.upTo ?? 1) >= share(p, u) && p.of.includes(u.category) && (!p.sizes || p.sizes.includes(u.size));
  // How many of the units from each one on could have a place at all.
  const hopeful = [...units.map(() => 0), 0];
  for (let i = units.length - 1; i >= 0; i--) hopeful[i] = hopeful[i + 1]! + (places.some((p) => allows(p, units[i]!)) ? 1 : 0);
  // Places alike in everything but the room left are interchangeable: a position is the room left in each kind.
  const kinds = new Map<string, number[]>();
  places.forEach((p, k) => {
    const key = JSON.stringify([p.of, p.sizes ?? null, p.upTo ?? null, p.small ?? null]);
    kinds.set(key, [...(kinds.get(key) ?? []), k]);
  });
  const alike = [...kinds.values()];
  // The most units placed on reaching a position: coming back with no more cannot end better.
  const reached = new Map<string, number>();
  const go = (i: number) => {
    if (chosen.length + hopeful[i]! <= best.size) return;
    const position = `${i}|${alike.map((ks) => ks.map((k) => room[k]!).sort((a, b) => a - b).join()).join(";")}`;
    if ((reached.get(position) ?? -1) >= chosen.length) return;
    reached.set(position, chosen.length);
    if (i === units.length) {
      best = new Set(chosen);
      return;
    }
    const u = units[i]!;
    for (let k = 0; k < places.length; k++) {
      const p = places[k]!;
      const need = share(p, u);
      if (room[k]! < need || !allows(p, u)) continue;
      room[k]! -= need;
      chosen.push(u.id);
      go(i + 1);
      chosen.pop();
      room[k]! += need;
      if (best.size === hopeful[0]) return;
    }
    go(i + 1);
  };
  go(0);
  return best;
}

/** The units that fit a formation's make-up this Game-Turn, or null when its kind is not on the chart. */
function bestFit(content: GameContent, places: readonly OrgPlace[], units: readonly Placed[], turn: number): Set<string> {
  let best = new Set<string>();
  for (const layout of layouts(content, places, turn)) {
    const f = fit(layout, units);
    if (f.size > best.size) best = f;
    if (best.size === units.length) break;
  }
  return best;
}

/**
 * Why the member attached to this formation may not be assigned to it now, or null (19.2). An independent unit fills
 * a free place on the Formation Organization Chart (19.21, 19.3); formations whose kind is not on the chart have as
 * many places as they had units at the start. A Commonwealth battalion may also move from one brigade to another
 * (19.26). Units of formations that never came to Africa stay with them (19.27).
 *
 * With `replaces`, the unit takes the place of that battalion of a Commonwealth brigade (19.26). The battalion pulled
 * out goes to the brigade the newcomer leaves, or is independent when the newcomer was: no battalion is simply let go.
 */
export function assignError(content: GameContent, state: GameState, side: Side, parentId: string, memberId: string, replaces?: string): string | null {
  if (!content.rules.organization) return "Units cannot be reorganized in this scenario";
  const parent = state.units[parentId];
  if (!parent || parent.side !== side) return "Not your formation";
  if (!inReorganization(state, side)) return "Units are assigned in your Reorganization Segment, before any unit moves";
  const m = parent.members.find((x) => x.id === memberId);
  if (!m) return "That unit is not attached to this formation";
  if (m.assignedTo === parent.id) return `${m.name} already belongs to ${parent.name}`;
  const brigade = (u: { size: UnitSize } | undefined) => !!u && (u.size === "brigade" || u.size === "superBrigade");
  const shuffle = side === "commonwealth" && brigade(parent) && m.size === "battalion";
  if (m.abroad && !shuffle) return `${m.name} belongs to a formation that never came to Africa`;
  const old = m.assignedTo !== null ? state.units[m.assignedTo] : undefined;
  if (inPlay(state, m.assignedTo) && (!shuffle || !brigade(old))) return `${m.name} belongs to ${old?.name ?? "another formation"}`;
  if (replaces !== undefined) {
    const out = assignedUnits(content, state, parent).find((x) => x.id === replaces);
    if (!out) return "That battalion does not belong to this formation";
    if (!shuffle || out.size !== "battalion") return "Only battalions of Commonwealth brigades are exchanged";
    if (chartPeriod(content, parent.orgType, state.clock.turn)) {
      const err = placeError(content, state, parent, { id: m.id, name: m.name, category: m.category ?? "unit", size: m.size, inside: true }, out.id);
      if (err) return err;
    }
    return old && chartPeriod(content, old.orgType, state.clock.turn) ? placeError(content, state, old, { ...out, inside: false }, m.id) : null;
  }
  const period = chartPeriod(content, parent.orgType, state.clock.turn);
  if (!period) {
    if (assignedCount(state, parent) >= (parent.assignSlots ?? 0)) return `${parent.name} has no free place for another unit`;
    return null;
  }
  return placeError(content, state, parent, { id: m.id, name: m.name, category: m.category ?? "unit", size: m.size, inside: true });
}

/** Why a formation on the chart cannot take this unit into a free place (19.21), or null; `leaving` is a unit giving up its place. */
function placeError(content: GameContent, state: GameState, parent: Unit, candidate: Placed, leaving?: string, withStandIns = false): string | null {
  const period = chartPeriod(content, parent.orgType, state.clock.turn);
  if (!period) return null;
  const units = assignedUnits(content, state, parent).filter((u) => u.id !== leaving);
  if (withStandIns) units.push(...substitutes(parent));
  const before = bestFit(content, period.places, units, state.clock.turn).size;
  const after = bestFit(content, period.places, [...units, candidate], state.clock.turn);
  if (after.size <= before || !after.has(candidate.id)) return `${parent.name} has no free place for a unit like ${candidate.name}`;
  // A cap on some kinds of unit, here or in a formation this one belongs to (the 15th Schutzen Brigade's six battalions).
  for (let f: Unit | undefined = parent, depth = 0; f && depth < 3; f = f.assignedTo ? state.units[f.assignedTo] : undefined, depth++) {
    const most = chartPeriod(content, f.orgType, state.clock.turn)?.most;
    if (!most || !most.of.includes(candidate.category)) continue;
    const count = (u: Unit): number =>
      assignedUnits(content, state, u).filter((x) => x.id !== leaving).reduce((n, x) => n + (most.of.includes(x.category) ? 1 : 0) + (x.inside || !state.units[x.id] ? 0 : count(state.units[x.id]!)), 0);
    if (count(f) + 1 > most.count) return `${f.name} may hold no more than ${most.count} such units`;
  }
  return null;
}

/** The places of a formation this Game-Turn and how many are filled, for the log sheet; null when not on the chart. */
export function chartPlaces(content: GameContent, state: GameState, parent: Unit): { places: readonly OrgPlace[]; filled: number; assigned: number } | null {
  const period = chartPeriod(content, parent.orgType, state.clock.turn);
  if (!period) return null;
  const units = assignedUnits(content, state, parent);
  return { places: period.places, filled: bestFit(content, period.places, units, state.clock.turn).size, assigned: units.length };
}

/** A unit's TOE, whether it is a counter of its own or carried in one. */
function placedToe(parent: Unit, state: GameState, u: Placed): number {
  const els = u.inside ? memberElements(parent, u.id) : (state.units[u.id]?.elements ?? []);
  return els.reduce((n, e) => n + e.toe, 0);
}

/**
 * Units a Commonwealth formation has to give up because its make-up changes this Game-Turn (19.25: the armored
 * divisions, brigades and support groups): how many, and which ones may go. Any unit may go whose leaving still lets
 * the formation keep as many as it can hold. Null when it holds no more than it may. Other formations whose make-up
 * changes keep what they have.
 */
export function mustUnassign(content: GameContent, state: GameState, parent: Unit): { readonly count: number; readonly candidates: readonly { readonly id: string; readonly name: string }[] } | null {
  const turn = state.clock.turn;
  if (parent.side !== "commonwealth" || turn === 1 || state.clock.stage !== 1) return null;
  const period = chartPeriod(content, parent.orgType, turn);
  if (!period || (period.fromTurn ?? 1) !== turn) return null;
  const units = assignedUnits(content, state, parent);
  const held = bestFit(content, period.places, units, turn).size;
  if (held >= units.length) return null;
  const candidates = units.filter((u) => bestFit(content, period.places, units.filter((x) => x !== u), turn).size === held);
  return { count: units.length - held, candidates: candidates.map(({ id, name }) => ({ id, name })) };
}

/** Why the player may not take this unit out of the formation now, or null (19.25). */
export function unassignError(content: GameContent, state: GameState, side: Side, parentId: string, unitId: string): string | null {
  const parent = state.units[parentId];
  if (!parent || parent.side !== side) return "Not your formation";
  if (!inReorganization(state, side)) return "Units are unassigned in your Reorganization Segment, before any unit moves";
  const over = mustUnassign(content, state, parent);
  if (!over) return `${parent.name} has no units to give up`;
  if (!over.candidates.some((c) => c.id === unitId)) return "That unit still has a place in the formation";
  return null;
}

/** The player picks a unit the formation gives up (19.25); it becomes independent. */
export function unassign(d: Draft, side: Side, parentId: string, unitId: string): string | null {
  const state = d.s as GameState;
  const err = unassignError(d.content, state, side, parentId, unitId);
  if (err) return err;
  const name = mustUnassign(d.content, state, state.units[parentId]!)!.candidates.find((c) => c.id === unitId)!.name;
  setAssigned(d, unitId, null);
  d.events.push({ type: "Unassigned", unitId, name, from: parentId });
  return null;
}

/** At the start of a new period: say which Commonwealth formations have to give up units (19.25). */
export function announceChartPeriod(d: Draft) {
  if (!d.content.rules.organization?.chart) return;
  for (const parent of Object.values(d.s.units)) {
    const over = mustUnassign(d.content, d.s as GameState, parent as Unit);
    if (over) d.events.push({ type: "MakeUpShrank", unitId: parent.id, excess: over.count });
  }
}

/**
 * Units still over a formation's new make-up when the Commonwealth's first Reorganization Segment of the period ends
 * become independent (19.25). The strongest units that fit stay.
 */
export function chartPeriodChanges(d: Draft) {
  const { content } = d;
  const state = d.s as GameState;
  if (!content.rules.organization?.chart || !inReorganization(state, "commonwealth")) return;
  for (const parent of Object.values(d.s.units)) {
    if (!mustUnassign(content, state, parent as Unit)) continue;
    const toe = (u: Placed) => placedToe(parent as Unit, state, u);
    const units = assignedUnits(content, state, parent as Unit).sort((a, b) => toe(b) - toe(a));
    const kept = bestFit(content, chartPeriod(content, parent.orgType, state.clock.turn)!.places, units, state.clock.turn);
    for (const u of units) {
      if (kept.has(u.id)) continue;
      setAssigned(d, u.id, null);
      d.events.push({ type: "Unassigned", unitId: u.id, name: u.name, from: parent.id });
    }
  }
}

/** Change which formation a unit belongs to, whether it is a counter of its own or carried in one. */
function setAssigned(d: Draft, id: string, to: string | null) {
  const unit = d.s.units[id];
  if (unit) unit.assignedTo = to;
  for (const u of Object.values(d.s.units)) {
    const i = u.members.findIndex((x) => x.id === id);
    if (i >= 0) u.members[i] = { ...u.members[i]!, assignedTo: to };
  }
}

/** A unit that joins a formation for good makes up for one it lost (19.66). */
function takePlace(parent: MUnit, memberId: string) {
  const n = Math.min(parent.lostToe ?? 0, memberElements(parent as Unit, memberId).reduce((s, e) => s + (e.addOn ? 0 : e.max), 0));
  if (n <= 0) return;
  parent.startToe -= n;
  parent.lostToe! -= n;
}

export function assign(d: Draft, side: Side, parentId: string, memberId: string, replaces?: string): string | null {
  const err = assignError(d.content, d.s as GameState, side, parentId, memberId, replaces);
  if (err) return err;
  const parent = d.s.units[parentId]!;
  const i = parent.members.findIndex((x) => x.id === memberId);
  const m = parent.members[i]!;
  const from = m.assignedTo && d.s.units[m.assignedTo] ? m.assignedTo : null;
  if (replaces !== undefined) {
    const name = assignedUnits(d.content, d.s as GameState, parent as Unit).find((x) => x.id === replaces)!.name;
    setAssigned(d, replaces, from);
    d.events.push(from ? { type: "Assigned", unitId: replaces, name, to: from, from: parent.id } : { type: "Unassigned", unitId: replaces, name, from: parent.id });
  }
  const { substitute: _place, ...own } = m;
  parent.members[i] = { ...own, assignedTo: parent.id };
  if (replaces === undefined) takePlace(parent, m.id);
  d.events.push({ type: "Assigned", unitId: m.id, name: m.name, to: parent.id, from });
  return null;
}

/** Whether a formation on the chart has a free place for this unit of the side's (19.21); true when off the chart. */
export function hasPlaceFor(content: GameContent, state: GameState, parent: Unit, unit: Unit): boolean {
  return placeError(content, state, parent, { id: unit.id, name: unit.name, category: unitCategory(content, unit), size: unit.size, inside: true }) === null;
}

/** A historical shift of assignment open to this unit now (19.24), if the players chose the optional rule. */
export function historicalShift(content: GameContent, state: GameState, unitId: string): { readonly to: string } | null {
  if (!state.optional?.historicalShifts) return null;
  const turn = state.clock.turn;
  const s = (content.scenario.historicalShifts ?? []).find((x) => x.unitId === unitId && turn >= x.fromTurn && turn <= x.toTurn);
  return s ? { to: s.to } : null;
}

/** A unit of the side's by id: a counter of its own, or a member of the counter that carries it. */
function findPlaced(content: GameContent, state: GameState, side: Side, id: string): (Placed & { readonly assignedTo: string | null; readonly carrier: Unit }) | null {
  const u = state.units[id];
  if (u) return u.side === side ? { id, name: u.name, category: unitCategory(content, u), size: u.size, inside: false, assignedTo: u.assignedTo ?? null, carrier: u } : null;
  for (const carrier of Object.values(state.units)) {
    const m = carrier.side === side ? carrier.members.find((x) => x.id === id) : undefined;
    if (m) return { id, name: m.name, category: m.category ?? "unit", size: m.size, inside: true, assignedTo: m.assignedTo, carrier };
  }
  return null;
}

/**
 * Why the unit cannot make its historical shift of assignment now, or null (19.24 within 19.21). It has to be with its
 * new formation: attached to it, or in its hex, since a counter that carries units of its own cannot be attached.
 */
export function historicalShiftError(content: GameContent, state: GameState, side: Side, unitId: string): string | null {
  const unit = findPlaced(content, state, side, unitId);
  if (!unit) return `No unit ${unitId} of yours`;
  const shift = historicalShift(content, state, unitId);
  if (!shift) return `${unit.name} has no historical change of assignment this month`;
  if (!inReorganization(state, side)) return "Units are assigned in your Reorganization Segment, before any unit moves";
  const to = state.units[shift.to];
  if (!to || to.side !== side) return "The formation it went to is not in play";
  if (unit.assignedTo === to.id) return `${unit.name} already belongs to ${to.name}`;
  if (unit.inside ? unit.carrier.id !== to.id : unit.carrier.hex !== to.hex) return `${unit.name} must be with ${to.name}: attached to it or in the same hex`;
  return placeError(content, state, to, unit);
}

/** The unit leaves its formation for the one it historically went to (19.24). */
export function makeHistoricalShift(d: Draft, side: Side, unitId: string): string | null {
  const err = historicalShiftError(d.content, d.s as GameState, side, unitId);
  if (err) return err;
  const unit = findPlaced(d.content, d.s as GameState, side, unitId)!;
  const to = historicalShift(d.content, d.s as GameState, unitId)!.to;
  const from = unit.assignedTo && d.s.units[unit.assignedTo] ? unit.assignedTo : null;
  setAssigned(d, unitId, to);
  if (unit.inside) takePlace(d.s.units[to]!, unitId);
  d.events.push({ type: "Assigned", unitId, name: unit.name, to, from });
  return null;
}

export type { MUnit };
