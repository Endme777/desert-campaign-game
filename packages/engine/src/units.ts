/**
 * What a unit can do, worked out from its sub-units (elements) and their
 * ratings. Everything here is a pure query on content and state.
 */
import type { HexId } from "./hex.js";
import { mapIndex } from "./map-index.js";
import type { ElementType, GameContent, MoveClass, Mover, Nation, Side } from "./content.js";
import type { Element, GameState, Unit } from "./state.js";

export function elementType(content: GameContent, e: Element): ElementType {
  const t = content.elementTypes[e.type];
  if (!t) throw new Error(`Unknown element type ${e.type}`);
  return t;
}

const FOOT_KINDS = new Set(["infantry", "machinegun", "engineer"]);

/** Infantry-like elements that walk unless given transport. */
export function isFootElement(content: GameContent, e: Element): boolean {
  const t = elementType(content, e);
  return FOOT_KINDS.has(t.kind) && t.cpa < content.rules.motorized.infantryCpa;
}

/** TOE that counts when a unit is judged a shell: added anti-tank guns do not (19.98). */
export function shellToe(unit: Unit): number {
  let n = 0;
  for (const e of unit.elements) if (!e.addOn) n += e.toe;
  return n;
}

export function totalToe(unit: Unit): number {
  let n = 0;
  for (const e of unit.elements) n += e.toe;
  return n;
}

/** Types of the unit's vehicles that broke down and wait for repair, or are on their way back to it. */
export function waitingVehicleTypes(state: GameState, unit: Unit): Set<string> {
  const out = new Set<string>();
  for (const w of state.brokenDown) if (w.unitId === unit.id && w.side === unit.side && !w.destroyed && w.toe > 0) out.add(w.type);
  for (const r of state.replacements) if (r.unitId === unit.id && r.repaired === true && r.toe > 0) out.add(r.type);
  return out;
}

/** A unit whose vehicles have only broken down is not lost (19.62). */
export function awaitsVehicles(state: GameState, unit: Unit): boolean {
  return waitingVehicleTypes(state, unit).size > 0;
}

/** A headquarters with no troops: no combat unit, no stacking points, no zone of control (3.33, 9.12, 10.11). */
export function bareHeadquarters(content: GameContent, unit: Unit): boolean {
  return !unit.raider && combatToe(content, unit) <= 0 && unit.elements.some((e) => e.toe > 0 && elementType(content, e).kind === "hq");
}

/** The category of a formation HQ's own weapons, which take no place on the chart. */
export const FORMATION_HQ = "formationHq";

/** The most TOE a headquarters' own few tanks or guns have (3.34, 3.35); anything larger is a battalion of its own. */
const OWN_WEAPONS = 2;

/** Weapons of the headquarters itself: they may be replaced when lost, as the headquarters is still there. */
export function ownWeapons(content: GameContent, u: Unit, e: Element): boolean {
  if (e.addOn) return false;
  if (e.group) return u.members.find((m) => m.id === e.group)?.category === FORMATION_HQ;
  return e.max <= OWN_WEAPONS && ["tank", "gun", "antitank"].includes(elementType(content, e).kind);
}

/** The few tanks of a headquarters stay out of the fighting while it has troops with it (3.35). */
export function idleHqTanks(content: GameContent, u: Unit, e: Element): boolean {
  if (elementType(content, e).kind !== "tank" || !ownWeapons(content, u, e) || !u.elements.some((x) => elementType(content, x).kind === "hq")) return false;
  return u.elements.some((x) => x.toe > 0 && elementType(content, x).kind !== "hq" && !ownWeapons(content, u, x));
}

/** A headquarters with no units attached, whatever weapons of its own it has: no stacking points and no zone of control (3.33, 9.12). */
export function noTroops(content: GameContent, unit: Unit): boolean {
  if (unit.size === "battalion" || unit.size === "company" || unit.raider) return false;
  const there = unit.elements.filter((e) => e.toe > 0 && elementType(content, e).kind !== "hq");
  return there.every((e) => ownWeapons(content, unit, e)) && unit.elements.some((e) => e.toe > 0 && elementType(content, e).kind === "hq");
}

/** The nation whose tanks this unit delivers and repairs (22.6, 22.7), or null if it is an ordinary unit. */
export function tankSquad(content: GameContent, unit: Pick<Unit, "elements" | "side">): Nation | null {
  for (const e of unit.elements) {
    const t = elementType(content, e as Element);
    if (t.tankSquad) return t.nation ?? (unit.side === "commonwealth" ? "commonwealth" : "german");
  }
  return null;
}

/** A headquarters without troops that can defend itself with its rating in parentheses (3.33, 15.17). */
export function defendsItself(content: GameContent, unit: Unit): boolean {
  return bareHeadquarters(content, unit) && unit.elements.some((e) => e.toe > 0 && elementType(content, e).assaultDefense > 0);
}

/** The side's units that an enemy has to assault in this hex: its troops, or a headquarters that stands there without any. */
export function defendersAt(content: GameContent, state: GameState, hex: HexId, side: Side): Unit[] {
  const there = unitsAt(state, hex, side);
  const troops = there.filter((u) => combatToe(content, u) > 0);
  return troops.length > 0 ? troops : there.filter((u) => defendsItself(content, u));
}

/** TOE that fights: everything but headquarters. */
export function combatToe(content: GameContent, unit: Unit): number {
  let n = 0;
  for (const e of unit.elements) if (elementType(content, e).kind !== "hq") n += e.toe;
  return n;
}

export function footToe(content: GameContent, unit: Unit): number {
  let n = 0;
  for (const e of unit.elements) if (e.toe > 0 && isFootElement(content, e)) n += e.toe;
  return n;
}

/** Motorization points: medium and heavy trucks. */
export function motorizationPoints(unit: Unit): number {
  return unit.trucks.medium + unit.trucks.heavy;
}

/** Enough trucks to lift all its foot elements. */
export function isMotorized(content: GameContent, unit: Unit): boolean {
  const foot = footToe(content, unit);
  return foot > 0 && motorizationPoints(unit) >= foot;
}

/** Armor protection of an entry as it stands: half-track infantry has none on foot (4.46). */
export function armorOf(content: GameContent, unit: Unit, e: Element): number {
  const t = elementType(content, e);
  return t.halftracks && (unit.dismounted || !isMotorized(content, unit)) ? 0 : t.armor;
}

/** Anti-armor rating of a type in this Game-Turn (4.48, 4.49). */
export function antiArmorOf(t: ElementType, turn: number): number {
  return t.antiArmorFrom !== undefined && turn < t.antiArmorFrom ? 0 : t.antiArmor;
}

export function isImmobile(content: GameContent, unit: Unit): boolean {
  if (unit.garrison) return true;
  return unit.elements.some((e) => e.toe > 0 && elementType(content, e).immobile);
}

function hasVehicles(content: GameContent, unit: Unit): boolean {
  return unit.elements.some((e) => {
    if (e.toe <= 0) return false;
    const t = elementType(content, e);
    return t.kind === "tank" || t.kind === "gun" || t.kind === "recce" || t.kind === "antitank" || t.kind === "antiaircraft";
  });
}

/** A CPA of ten or less makes a unit a non-motorized one (8.17). */
const isWalkingGun = (t: ElementType) => (t.kind === "gun" || t.kind === "antitank" || t.kind === "antiaircraft") && t.cpa > 0 && t.cpa <= 10;

export function moveClass(content: GameContent, unit: Unit): MoveClass {
  if (unit.dismounted) return "foot";
  if (footToe(content, unit) > 0) return isMotorized(content, unit) ? "vehicle" : "foot";
  // Guns drawn at a walking pace are no motorized unit either (8.17).
  return unit.elements.some((e) => e.toe > 0 && isWalkingGun(elementType(content, e))) ? "foot" : "vehicle";
}

/** How the unit moves, with what is special about its vehicles (8.44, 8.45). */
export function moverOf(content: GameContent, unit: Unit): Mover {
  if (moveClass(content, unit) === "foot") return "foot";
  if (unit.raider || unit.escort) return RAIDERS;
  const { light, medium, heavy } = unit.trucks;
  let bikes = false;
  let nimble = medium + heavy <= 0;
  for (const e of unit.elements) {
    if (e.toe <= 0) continue;
    const t = elementType(content, e);
    if (t.motorcycles) bikes = true;
    else if (t.kind !== "recce" && t.kind !== "hq") nimble = false;
  }
  if (light <= 0 && !bikes && !nimble) return "vehicle";
  return { cls: "vehicle", light: light > 0 || bikes, marsh: nimble };
}

const RAIDERS: Mover = { cls: "vehicle", marsh: true };

/** Capability Point Allowance: the slowest element sets the pace. */
export function unitCpa(content: GameContent, unit: Unit): number {
  if (isImmobile(content, unit)) return 0;
  // Commandos with the long-range raiders go at a pace of their own (27.88).
  if (unit.escort) return content.rules.commandos?.units[unit.id]?.escortCpa ?? 0;
  const motorized = isMotorized(content, unit) && !unit.dismounted;
  let cpa = Infinity;
  for (const e of unit.elements) {
    if (e.toe <= 0) continue;
    // Guns added to a Commonwealth battalion move at its CPA (19.97); an Axis HQ moves at its guns' (19.85).
    if (e.addOn && unit.side === "commonwealth") continue;
    const t = elementType(content, e);
    if (t.kind === "hq" && combatToe(content, unit) > 0) continue;
    let c = t.cpa;
    if (isFootElement(content, e) && motorized) c = content.rules.motorized.infantryCpa;
    cpa = Math.min(cpa, c);
  }
  if (unit.dismounted) {
    if (hasVehicles(content, unit)) return 0;
  }
  // Rommel's presence for the whole Stage adds to the CPA (31).
  return Number.isFinite(cpa) ? cpa + (unit.cpaBonus ?? 0) : 0;
}

/** Fuel the unit burns for each CPA's worth of movement. */
export function fuelPerBlock(content: GameContent, unit: Unit): number {
  if (unit.dismounted) return 0;
  let fuel = 0;
  for (const e of unit.elements) {
    if (e.toe <= 0) continue;
    fuel += elementType(content, e).fuel;
  }
  // Trucks burn fuel for each foot battalion they carry.
  if (isMotorized(content, unit)) {
    let carried = 0;
    for (const e of unit.elements) if (e.toe > 0 && isFootElement(content, e)) carried++;
    fuel += carried * content.rules.fuel.perCarriedBattalion;
  }
  return fuel;
}

export interface Strength {
  readonly assaultOffense: number;
  readonly assaultDefense: number;
  readonly barrage: number;
  readonly antiArmor: number;
  /** TOE of elements with armor, and their total protection. */
  readonly armorToe: number;
  readonly tankToe: number;
  readonly infantryToe: number;
  readonly gunToe: number;
  readonly toe: number;
}

/** Which ratings in parentheses count in a hex: those that nothing there has without them (14.15, 15.17). */
export interface BracketUse {
  readonly offense: boolean;
  readonly defense: boolean;
  readonly antiArmor: boolean;
}

/** For the units of one side in one hex; those without ammunition do not stand in the way. */
export function bracketUse(content: GameContent, units: readonly Unit[]): BracketUse {
  let offense = true, defense = true, antiArmor = true;
  for (const u of units) {
    if (u.outOfAmmo) continue;
    for (const e of u.elements) {
      if (e.toe <= 0) continue;
      const t = elementType(content, e);
      // Neither headquarters nor engineers are combat units (3.33, 23.11).
      if (t.kind === "hq" || t.kind === "engineer" || t.engineering) continue;
      if (!t.bracketedAssault && t.assaultOffense > 0) offense = false;
      if (!t.bracketedAssault && t.assaultDefense > 0) defense = false;
      if (!t.bracketedAntiArmor && t.antiArmor > 0) antiArmor = false;
    }
  }
  return { offense, defense, antiArmor };
}

/** A unit whose troops all have their close assault ratings in parentheses (15.18), as most flak has. */
export function onlyBrackets(content: GameContent, unit: Unit): boolean {
  return combatToe(content, unit) > 0 && unit.elements.every((e) => e.toe <= 0 || elementType(content, e).kind === "hq" || !!elementType(content, e).bracketedAssault);
}

/** The unit's strength where it stands, with what the other units in its hex make of its ratings in parentheses. */
export function strengthInHex(content: GameContent, state: GameState, unit: Unit): Strength {
  return unitStrength(content, unit, bracketUse(content, unitsAt(state, unit.hex, unit.side)), state.clock.turn);
}

/** Is a battalion of it pinned by bombing? The formation goes no faster than that one, unless it leaves it behind (41.91). */
export function bombed(unit: Unit): boolean {
  return unit.elements.some((e) => e.toe > 0 && e.airPinned);
}

/** Are all its battalions pinned by bombing? */
export function allBombed(unit: Unit): boolean {
  return bombed(unit) && unit.elements.every((e) => e.toe <= 0 || e.airPinned);
}

/** A unit's strength; on its own, unless told which ratings in parentheses count in its hex. */
export function unitStrength(content: GameContent, unit: Unit, use: BracketUse = bracketUse(content, [{ ...unit, outOfAmmo: false }]), turn = content.scenario.firstTurn): Strength {
  let assaultOffense = 0, assaultDefense = 0, barrage = 0, antiArmor = 0, armorToe = 0, tankToe = 0, infantryToe = 0, gunToe = 0, toe = 0;
  // Ratings in parentheses count only for a headquarters without troops (3.33).
  const troops = combatToe(content, unit) > 0;
  for (const e of unit.elements) {
    if (e.toe <= 0) continue;
    const t = elementType(content, e);
    if (troops && t.kind === "hq") continue;
    // Pinned by bombing it neither attacks nor barrages, but defends itself (41.91).
    if (!e.airPinned && (!t.bracketedAssault || use.offense)) assaultOffense += e.toe * t.assaultOffense;
    if (!t.bracketedAssault || use.defense) assaultDefense += e.toe * t.assaultDefense;
    if (!e.airPinned) barrage += e.toe * t.barrage;
    if (!t.bracketedAntiArmor || use.antiArmor) antiArmor += e.toe * antiArmorOf(t, turn);
    if (armorOf(content, unit, e) > 0) armorToe += e.toe;
    if (t.kind === "tank") tankToe += e.toe;
    if (FOOT_KINDS.has(t.kind)) infantryToe += e.toe;
    if (t.kind === "gun") gunToe += e.toe;
    if (t.kind !== "hq") toe += e.toe;
  }
  return { assaultOffense, assaultDefense, barrage, antiArmor, armorToe, tankToe, infantryToe, gunToe, toe };
}

export function addStrength(a: Strength, b: Strength): Strength {
  return {
    assaultOffense: a.assaultOffense + b.assaultOffense,
    assaultDefense: a.assaultDefense + b.assaultDefense,
    barrage: a.barrage + b.barrage,
    antiArmor: a.antiArmor + b.antiArmor,
    armorToe: a.armorToe + b.armorToe,
    tankToe: a.tankToe + b.tankToe,
    infantryToe: a.infantryToe + b.infantryToe,
    gunToe: a.gunToe + b.gunToe,
    toe: a.toe + b.toe,
  };
}

export const NO_STRENGTH: Strength = { assaultOffense: 0, assaultDefense: 0, barrage: 0, antiArmor: 0, armorToe: 0, tankToe: 0, infantryToe: 0, gunToe: 0, toe: 0 };

/** Raw points to actual points. */
export function actual(content: GameContent, raw: number): number {
  const { rawPerActual, rawMinimum } = content.rules;
  if (raw < rawMinimum) return 0;
  return Math.round(raw / rawPerActual);
}

/** Strength below which a battalion, or an artillery battalion, is a shell, and share of its battalions below which a brigade is (9.26). */
const SHELL = { battalion: 0.5, artillery: 0.25, brigade: 2 / 3, division: 0.5 };

/** Battalions that make up brigades: the kinds of unit that fill the places of infantry, tank and cavalry formations on the chart. */
const LINE = new Set(["infantry", "machinegun", "tank", "brs", "brsMc", "cavalry", "paraHeavy"]);

/**
 * Brigade equivalents that belong in a formation of this kind, and battalions of the line that belong in it directly,
 * by the Formation Organization Chart (19.3). Where the make-up changes with the date, the smallest one counts.
 */
function fullMakeUp(content: GameContent, orgType: string | undefined): { brigades: number; battalions: number } | null {
  const chart = content.rules.organization?.chart;
  const rows = orgType ? chart?.[orgType] : undefined;
  if (!rows) return null;
  const least = (count: (of: readonly string[]) => boolean) => Math.min(...rows.map((r) => r.places.filter((p) => count(p.of)).length));
  return { brigades: least((of) => of.some((k) => chart![k])), battalions: least((of) => of.every((k) => LINE.has(k))) };
}

/**
 * Is a formation so weak that it counts as one size smaller (9.26-9.28)? Its battalions count at full strength or, if
 * they are shells themselves, not at all; what they are measured against is the make-up it started with. With
 * `fighting`, battalions pinned by a barrage add nothing (15.53).
 */
export function isShell(content: GameContent, unit: Unit, fighting = false): boolean {
  if (unit.size === "company" || sizeOf(unit) === "hq") return false;
  const entries = unit.elements.filter((e) => !e.addOn && elementType(content, e).kind !== "hq");
  const present = (e: Element) => (fighting && e.pinned ? 0 : e.toe);
  const gunsOnly = entries.every((e) => elementType(content, e).kind === "gun");
  const headquarters = unit.elements.reduce((n, e) => n + (elementType(content, e).kind === "hq" ? e.toe : 0), 0);
  const full = Math.max(unit.startToe - headquarters, 0);
  if (unit.size === "battalion") {
    const toe = entries.reduce((n, e) => n + present(e), 0);
    return toe < full * (gunsOnly ? SHELL.artillery : SHELL.battalion);
  }
  const battalions = new Map<string, { toe: number; max: number; guns: boolean }>();
  entries.forEach((e, i) => {
    const b = battalions.get(e.group ?? `${i}`) ?? { toe: 0, max: 0, guns: true };
    b.toe += present(e);
    b.max += e.max;
    b.guns &&= elementType(content, e).kind === "gun";
    battalions.set(e.group ?? `${i}`, b);
  });
  const there = [...battalions.values()].filter((b) => b.toe > 0);
  const sound = there.filter((b) => b.toe >= b.max * (b.guns ? SHELL.artillery : SHELL.battalion));
  // On the chart: the brigades or battalions attached, themselves no shells, against those that belong there (9.26, 9.27).
  const chart = fullMakeUp(content, unit.orgType);
  const line = [...battalions].filter(([id, b]) => b.toe > 0 && (unit.members.find((m) => m.id === id) ? LINE.has(unit.members.find((m) => m.id === id)!.category ?? "") : !b.guns));
  if (chart && unit.size === "division" && chart.brigades > 0) {
    const under = new Map<string, number>();
    let loose = 0;
    for (const [id, b] of line) {
      if (!sound.includes(b)) continue;
      const of = unit.members.find((m) => m.id === id)?.under;
      if (of) under.set(of, (under.get(of) ?? 0) + 1);
      else loose++;
    }
    const needs = (id: string) => Math.ceil((fullMakeUp(content, unit.members.find((m) => m.id === id)?.orgType)?.battalions ?? 3) * SHELL.brigade);
    // Battalions carried without a brigade of their own make one for every two.
    const whole = [...under].filter(([id, n]) => n >= Math.max(1, needs(id) || 0)).length + Math.floor(loose / 2);
    return whole <= chart.brigades * SHELL.division;
  }
  if (chart && unit.size !== "division" && chart.battalions > 0) {
    const good = line.filter(([, b]) => sound.includes(b)).length;
    if (chart.battalions === 2) return !(line.length >= 2 && good >= 1);
    return good < chart.battalions * SHELL.brigade - 1e-9;
  }
  const share = full > 0 ? sound.reduce((n, b) => n + b.max, 0) / full : 1;
  if (unit.size === "division") return share <= SHELL.division;
  // A brigade of two battalions needs only one that is no shell.
  if (there.length === 2 && battalions.size === 2 && !unit.lostToe && sound.length >= 1) return false;
  return share < SHELL.brigade;
}

/** The size a unit counts as: a regimental headquarters with units attached is a brigade equivalent (3.33, 9.12, 9.22). */
export function sizeOf(unit: Unit): Unit["size"] {
  const has = (id: string) => unit.elements.some((e) => e.group === id && e.toe > 0);
  return unit.size === "hq" && unit.members.some((m) => m.category !== FORMATION_HQ && has(m.id)) ? "brigade" : unit.size;
}

/** Stacking points; `hex` is where it is to stand, null for the unit's size wherever it is. */
export function stackPoints(content: GameContent, unit: Unit, hex: HexId | null = unit.hex): number {
  if (unit.garrison && hex === unit.homeHex) return 0;
  if (bareHeadquarters(content, unit) || noTroops(content, unit)) return 0;
  const base = content.rules.stackPoints[sizeOf(unit)];
  return isShell(content, unit) ? Math.floor(base / 2) : base;
}

export function unitsAt(state: GameState, hex: HexId, side?: Side): Unit[] {
  const out: Unit[] = [];
  for (const u of Object.values(state.units)) if (u.hex === hex && (side === undefined || u.side === side)) out.push(u);
  return out;
}

/** Units grouped by hex, for one side or both. */
export function unitsByHex(state: GameState, side?: Side): Map<HexId, Unit[]> {
  const m = new Map<HexId, Unit[]>();
  for (const u of Object.values(state.units)) {
    if (side !== undefined && u.side !== side) continue;
    const list = m.get(u.hex);
    if (list) list.push(u);
    else m.set(u.hex, [u]);
  }
  return m;
}

/** Flak and nothing else (46.17). */
function onlyFlak(content: GameContent, unit: Unit): boolean {
  const there = unit.elements.filter((e) => e.toe > 0);
  return there.length > 0 && there.every((e) => elementType(content, e).kind === "antiaircraft");
}

/** Stacking points of a side in a hex. */
export function hexStackPoints(content: GameContent, state: GameState, hex: HexId, side: Side): number {
  return stackedPoints(content, state, hex, unitsAt(state, hex, side));
}

/** Stacking points of these units together in a hex. Flak stacks free in major cities, one unit at a landing strip and three at an airfield (9.16, 46.17). */
export function stackedPoints(content: GameContent, state: GameState, hex: HexId, units: readonly Unit[]): number {
  let n = 0;
  const flak: number[] = [];
  const teachers = instructors(content, hex, units);
  for (const u of units) {
    if (teachers.has(u)) continue;
    const sp = stackPoints(content, u, hex);
    if (sp > 0 && onlyFlak(content, u)) flak.push(sp);
    else n += sp;
  }
  if (flak.length === 0) return n;
  const field = state.air?.facilities.find((f) => f.hex === hex && (f.kind === "airfield" || f.kind === "strip"))?.kind;
  const free = mapIndex(content).hexes.get(hex)?.place?.majorCity ? Infinity : field === "airfield" ? 3 : field === "strip" ? 1 : 0;
  return flak.sort((a, b) => b - a).slice(free).reduce((a, b) => a + b, n);
}

/** May the battalion teach units like this one (17.35): at its own morale and strength enough, and of the same arm? */
export function canInstruct(content: GameContent, u: Unit, pupil: Unit): boolean {
  if (u.side !== pupil.side || u.morale < u.trainedMorale || combatToe(content, u) <= 0) return false;
  if (u.elements.reduce((n, e) => n + e.toe, 0) < u.startToe * (content.rules.training?.instructorMinShare ?? 0)) return false;
  const has = (x: Unit, kind: string) => x.elements.some((e) => e.toe > 0 && elementType(content, e).kind === kind);
  if (has(pupil, "tank")) return has(u, "tank");
  return ["infantry", "machinegun", "engineer"].some((k) => has(u, k));
}

/** The battalion of each arm that instructs others in a training area takes no room there (17.35). */
function instructors(content: GameContent, hex: HexId, units: readonly Unit[]): Set<Unit> {
  const out = new Set<Unit>();
  const side = units[0]?.side;
  if (!side || !content.scenario.trainingHexes?.[side]?.includes(hex)) return out;
  for (const pupil of units) {
    if (pupil.morale >= pupil.trainedMorale) continue;
    if ([...out].some((u) => canInstruct(content, u, pupil))) continue;
    const u = units.find((x) => x !== pupil && x.size === "battalion" && canInstruct(content, x, pupil));
    if (u) out.add(u);
  }
  return out;
}

/** Headquarters without troops and engineers on their own are no combat units (3.33, 10.29, 23.11), nor are mine-clearing tanks (23.15). */
export function isCombatUnit(content: GameContent, unit: Unit): boolean {
  return unit.elements.some((e) => {
    if (e.toe <= 0) return false;
    const t = elementType(content, e);
    return t.kind !== "hq" && t.kind !== "engineer" && !t.mineClearing;
  });
}

/** Unit size order, for the organization-size shift. */
export const SIZE_ORDER: readonly string[] = ["hq", "company", "battalion", "brigade", "superBrigade", "division"];

export function largestSize(units: readonly Unit[]): Unit["size"] {
  let best: Unit["size"] = "hq";
  for (const u of units) if (SIZE_ORDER.indexOf(sizeOf(u)) > SIZE_ORDER.indexOf(best)) best = sizeOf(u);
  return best;
}

const NEXT_SMALLER: Readonly<Record<Unit["size"], Unit["size"]>> = { division: "brigade", superBrigade: "battalion", brigade: "battalion", battalion: "company", company: "company", hq: "hq" };

/** The largest formation taking part in a fight, shells and formations of which only `part` fights counting one size smaller (9.28, 15.53). */
export function sizeInCombat(content: GameContent, units: readonly Unit[], part = false): Unit["size"] {
  return largestSize(units.map((u) => (part || isShell(content, u, true) ? { ...u, size: NEXT_SMALLER[u.size] } : u)));
}

/** The unit whose morale and cohesion speak for a group: the biggest. */
export function leadUnit(content: GameContent, units: readonly Unit[]): Unit | undefined {
  let best: Unit | undefined;
  let bestToe = -1;
  for (const u of units) {
    const t = combatToe(content, u);
    if (t > bestToe) {
      best = u;
      bestToe = t;
    }
  }
  return best;
}
