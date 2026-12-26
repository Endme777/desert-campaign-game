/**
 * Combat: barrage, retreat before assault, anti-armor fire and close
 * assault. The mechanics are written here in our own words; every table
 * and number comes from content.rules.
 *
 * A combat segment runs:
 * 1. the attacker's orders (assaults and barrages) are checked;
 * 2. the defender's guns answer with defensive barrage (automatic);
 * 3. all barrages are resolved at once, each against one battalion;
 * 4. defenders that are not pinned may fall back before the assault;
 * 5. each assault: forces are assigned automatically, anti-armor fire is
 *    exchanged, then the close assault is rolled for both sides;
 * 6. attacking units left in an enemy zone of control without having
 *    attacked the hexes that exert it fall back.
 */
import { moveBreakdown } from "./breakdown.js";
import type { HexId } from "./hex.js";
import { edgeKey, hexDistance, hexLine, neighbourIds } from "./hex.js";
import type { BarrageResult, BarrageTarget, ElementType, GameContent, Mover, RollBand, Side, Trucks } from "./content.js";
import { otherSide } from "./content.js";
import type { LossRecord } from "./commands.js";
import type { Draft, Mut } from "./draft.js";
import type { DiceThrow } from "./dice.js";
import { one, tens } from "./dice.js";
import { die, pick, twoDice } from "./draft.js";
import { pointHexes } from "./recruits.js";
import { ask } from "./questions.js";
import { applySiteHit, shootAtSite, sitesAt, sitesFor, sitesForShip, worthAsking } from "./shelling.js";
import type { SiteHit } from "./shelling.js";
import { mapIndex } from "./map-index.js";
import { linkAt } from "./works.js";
import { crowdedRoads, enemyCombatHexes, fitsStack, forbiddenFor, friendlyCombatHexes, noteRoad, retreatHexes, stepCost, zocMap, zocSources } from "./movement.js";
import type { AssaultOrder, BarrageOrder, CombatOrders, Element, GameState, Obligation, Question, RetreatChoice, SiteKind, SiteTarget, Unit } from "./state.js";
import { draw } from "./supply.js";
import { carriesItsOwn, embark } from "./commandos.js";
import { ammoFor, availableAt, cannotAssault, outOfAmmo, shareAmmo, spendAmmo, vehiclesTooDry, waterFactor, waterVehicles } from "./logistics.js";
import { addWreck } from "./repair.js";
import { abandonVehicles, strandedAt } from "./marsh.js";
import { infantryToe, takePrisoners } from "./prisoners.js";
import { reportOf, seemsArmored } from "./view.js";
import { isWeapon, takeEquipment, takeWeapons } from "./captured.js";
import { builtFort, dummyTanksExposed, fortLevel, minefieldDefenceShift } from "./construction.js";
import { engineerBattalion } from "./sites.js";
import { bombardStrength, hitShips, hulkTarget, landGuns, seaPoints, shipsAt, shoreGuns } from "./fleet.js";
import { rememberLost } from "./rebuild.js";
import { captureLoneConvoys } from "./convoys.js";
import { captureHeadquarters, reduceToHeadquarters, strikeLostBattalions } from "./headquarters.js";
import { isRommel, rommelMorale } from "./rommel.js";
import type { BracketUse } from "./units.js";
import {
  actual,
  allBombed,
  antiArmorOf,
  armorOf,
  awaitsVehicles,
  bareHeadquarters,
  bombed,
  bracketUse,
  combatToe,
  defendersAt,
  defendsItself,
  elementType,
  isFootElement,
  isCombatUnit,
  idleHqTanks,
  isMotorized,
  sizeInCombat,
  sizeOf,
  stackPoints,
  moverOf,
  onlyBrackets,
  strengthInHex,
  unitCpa,
  unitStrength,
  unitsAt,
} from "./units.js";

type MUnit = Mut<Unit>;

function band<T>(bands: readonly RollBand<T>[], roll: number): T | null {
  for (const b of bands) if (roll <= b.upTo) return b.result;
  return null;
}

/** Share of the unit's TOE points that have ammunition in this fight (50.14). */
const armed = (u: Unit): number => u.ammoShare ?? 1;

function canFight(content: GameContent, u: Unit): boolean {
  return combatToe(content, u) > 0 && u.cohesion > content.rules.cohesion.cannotAct;
}

/**
 * Pay a unit's ammunition: `abstractNeed` from supply units in reach, or in the
 * Logistics Game what its TOE points use from their own load and the hex (50.2).
 * With too little there, only as many of its TOE points fight as it lasts for
 * (50.14); only a unit without any is out of ammunition (50.12). `limit`: how
 * much it may use at most, and how much of that from the hex.
 */
function payAmmo(d: Draft, u: MUnit, abstractNeed: number, use: "barrage" | "assault", battle: HexId, enemyArmor = true, limit?: { readonly total?: number; readonly hex?: number }, part: Unit = u as Unit): boolean {
  delete u.ammoShare;
  if (carriesItsOwn(d.content, d.s as GameState, u as Unit)) return true;
  if (u.log) {
    // Only the TOE points that fight use ammunition (50.14).
    const need = ammoFor(d.content, part, use, enemyArmor);
    if (need <= 0) return true;
    const ammo = spendAmmo(d, u, Math.min(need, limit?.total ?? need), limit?.hex);
    if (ammo > 0) d.events.push({ type: "AmmoSpent", unitId: u.id, hex: battle, ammo });
    if (ammo >= need - 1e-6) return true;
    if (ammo > 0) u.ammoShare = ammo / need;
    // A unit that keeps some back for the assault to come is not short of it.
    if (limit?.total === undefined || limit.total >= need) d.events.push({ type: "AmmoShort", unitId: u.id, hex: battle, ...(ammo > 0 ? { share: ammo / need } : {}) });
    return ammo > 0;
  }
  const need = abstractNeed;
  const paid = draw(d, u as Unit, "ammo", need);
  if (!paid) d.events.push({ type: "AmmoShort", unitId: u.id, hex: battle });
  else if (need > 0) d.events.push({ type: "AmmoSpent", unitId: u.id, hex: battle, ammo: need });
  return paid;
}

/** Units of the side whose guns can fire at enemy ships in their own hex (30.35). */
export function shoreUnits(content: GameContent, state: GameState, side: Side): string[] {
  return Object.values(state.units)
    .filter((u) => u.side === side && canFight(content, u) && !allBombed(u) && u.reserve <= 0 && shipsAt(state, u.hex, side, content).length > 0 && shoreGuns(content, u).length > 0)
    .map((u) => u.id);
}

/** Enemy hexes the side can assault (adjacent) or barrage (in range). */
export function combatTargets(content: GameContent, state: GameState, side: Side): HexId[] {
  const enemy = new Set<HexId>();
  // Headquarters that defend themselves can be assaulted, but are no target for guns (12.22).
  const alone = new Set<HexId>();
  for (const u of Object.values(state.units)) {
    if (u.side === side) continue;
    if (combatToe(content, u) > 0) enemy.add(u.hex);
    else if (defendsItself(content, u)) alone.add(u.hex);
  }
  for (const h of pointHexes(content, state, otherSide(side))) alone.add(h);
  const out = new Set<HexId>();
  for (const u of Object.values(state.units)) {
    if (u.side !== side || !canFight(content, u) || u.reserve > 0) continue;
    const range = unitStrength(content, u).barrage > 0 ? content.rules.barrageRange : 1;
    for (const e of enemy) if (hexDistance(u.hex, e) <= range) out.add(e);
    for (const e of alone) if (hexDistance(u.hex, e) === 1) out.add(e);
  }
  // Warships at sea can bombard too (30.2).
  if (side === "commonwealth") for (const s of state.ships ?? []) for (const e of enemy) if (bombardStrength(content, s, e) > 0) out.add(e);
  return [...out].sort();
}

/** Enemy hexes exerting a zone of control on the side's combat units, and the units affected. */
/** Artillery, anti-tank or anti-aircraft and nothing else (10.32). */
function onlyGuns(content: GameContent, u: Unit): boolean {
  return u.elements.every((e) => e.toe <= 0 || ["gun", "antitank", "antiaircraft", "hq"].includes(elementType(content, e).kind));
}

/** Battalions, guns apart, that a barrage has to reach to hold the enemy in a hex off: one barrage point for each (10.34). */
function holdOffPoints(content: GameContent, state: GameState, hex: HexId, side: Side): number {
  let n = 0;
  for (const u of unitsAt(state, hex, side)) {
    if (content.rules.stackPoints[sizeOf(u)] < 1 || u.raider) continue;
    const battalions = new Set<string>();
    u.elements.forEach((e, i) => {
      if (e.toe <= 0 || e.addOn || ["hq", "gun", "antitank", "antiaircraft", "engineer"].includes(elementType(content, e).kind)) return;
      if (u.members.find((m) => m.id === e.group)?.size === "company") return;
      battalions.add(e.group ?? `${i}`);
    });
    n += battalions.size;
  }
  return n;
}

/** Barrage points these units throw at a hex: their raw points over ten (10.34). */
export function holdingOff(content: GameContent, state: GameState, unitIds: readonly string[]): number {
  return unitIds.reduce((n, id) => n + (state.units[id] ? unitStrength(content, state.units[id]!).barrage : 0), 0) / content.rules.rawPerActual;
}

export function zocObligations(content: GameContent, state: GameState, side: Side): Obligation[] {
  // A stack of nothing but guns, or whose other units are all pinned, need not attack; nor need a pinned unit in any stack (10.32).
  const bound = new Set<HexId>();
  for (const u of Object.values(state.units)) {
    if (u.side === side && isCombatUnit(content, u) && !u.pinned && !allBombed(u) && !onlyGuns(content, u)) bound.add(u.hex);
  }
  const sources = zocSources(content, state, otherSide(side));
  const out = new Map<HexId, string[]>();
  for (const u of Object.values(state.units)) {
    if (u.side !== side || !isCombatUnit(content, u) || u.garrison || u.reserve > 0) continue;
    if (u.pinned || allBombed(u) || !bound.has(u.hex)) continue;
    for (const n of neighbourIds(u.hex)) {
      if (!sources.has(n)) continue;
      const zoc = zocMap(content, state, otherSide(side));
      if (!(zoc.get(u.hex) ?? []).includes(n)) continue;
      const list = out.get(n) ?? [];
      list.push(u.id);
      out.set(n, list);
    }
  }
  return [...out].map(([hex, units]) => ({ hex, units, holdOff: holdOffPoints(content, state, hex, otherSide(side)) })).sort((a, b) => a.hex.localeCompare(b.hex));
}

/**
 * Why a unit may not close assault in this Combat Segment, wherever the enemy stands; null if it may.
 * With the state given, what shares its hex counts too.
 */
export function assaultError(content: GameContent, u: Unit, state?: GameState): string | null {
  if (!canFight(content, u)) return `${u.name} cannot fight`;
  if (u.pinned) return `${u.name} is pinned`;
  if (allBombed(u)) return `${u.name} is pinned by bombing and may not attack (41.91)`;
  if (u.reserve > 0) return `${u.name} is in reserve`;
  if (u.releasedFrom > 0 && u.stageAssaults >= 1) return `${u.name} came out of reserve and has already assaulted this Stage`;
  if (unitStrength(content, u).assaultOffense <= 0) return `${u.name} has no close-assault strength`;
  if (state && strengthInHex(content, state, u).assaultOffense <= 0) return `${u.name} can assault only when no other troops are in its hex (15.17)`;
  if (cannotAssault(u)) return `${u.name} has had no water and may not assault`;
  if (state && vehiclesTooDry(content, state, u)) return `${u.name} has no water for its vehicles and may not assault (52.51)`;
  return null;
}

/** Why a unit may not barrage in this Combat Segment, whatever the range; null if it may. */
export function barrageError(content: GameContent, u: Unit): string | null {
  if (allBombed(u)) return `${u.name} is pinned by bombing and may not barrage (41.91)`;
  if (unitStrength(content, u).barrage <= 0) return `${u.name} has no guns`;
  if (!canFight(content, u)) return `${u.name} cannot fight`;
  if (u.reserve > 0) return `${u.name} is in reserve`;
  if (landGuns(content, u).length === 0) return `${u.name} has fired at ships this Stage`;
  return null;
}

/** Check combat orders; returns an error message or null. */
/** Announced close assaults that these orders leave out though they could be made (8.53b): who has to assault where. */
export function owed(content: GameContent, state: GameState, orders: CombatOrders): { unitId: string; hexes: HexId[] }[] {
  const out: { unitId: string; hexes: HexId[] }[] = [];
  for (const a of state.announced ?? []) {
    const u = state.units[a.unitId];
    if (!u || u.side !== orders.side || assaultError(content, u, state)) continue;
    const hexes = [...new Set(a.against.flatMap((id) => (state.units[id] && hexDistance(state.units[id]!.hex, u.hex) === 1 ? [state.units[id]!.hex] : [])))].filter((h) => defendersAt(content, state, h, otherSide(orders.side)).length > 0);
    if (hexes.length > 0 && !orders.assaults.some((x) => x.units.includes(u.id) && assaulted(x).some((h) => hexes.includes(h)))) out.push({ unitId: u.id, hexes });
  }
  return out;
}

export function validateOrders(content: GameContent, state: GameState, orders: CombatOrders): string | null {
  /** TOE points already sent, by unit and entry. */
  const sent = new Map<string, number[]>();
  const barraging = new Set<string>();
  const struck = new Set<HexId>();
  for (const a of orders.assaults) {
    for (const h of assaulted(a)) {
      if (defendersAt(content, state, h, otherSide(orders.side)).length === 0) return `No enemy to assault in ${h}`;
      if (struck.has(h)) return `${h} can be assaulted only once`;
      struck.add(h);
    }
    if (a.also && hexDistance(a.target, a.also) !== 1) return `${a.target} and ${a.also} are not next to each other`;
    if (a.units.length === 0) return `No units assigned to the assault on ${a.target}`;
    if (new Set(a.units).size !== a.units.length) return "A unit is listed twice";
    for (const id of a.units) {
      const u = state.units[id];
      if (!u || u.side !== orders.side) return `${id} is not your unit`;
      for (const h of assaulted(a)) if (hexDistance(u.hex, h) !== 1) return `${u.name} is not next to ${h}`;
      const err = assaultError(content, u, state);
      if (err) return err;
      // A unit may send some of its TOE points here and others there, none of them twice (15.16).
      const part = a.toe?.[id];
      if (part && (part.length !== u.elements.length || !part.every((n, i) => Number.isInteger(n) && n >= 0 && n <= u.elements[i]!.toe) || part.every((n) => n === 0))) return `${u.name} has no such part to send`;
      const before = sent.get(id);
      const now = u.elements.map((e, i) => (before?.[i] ?? 0) + (part ? part[i]! : e.toe));
      if (before && now.some((n, i) => n > u.elements[i]!.toe)) return `${u.name} is in two assaults`;
      sent.set(id, now);
    }
  }
  for (const b of orders.barrages) {
    if (b.atShips) {
      if (shipsAt(state, b.target, orders.side, content).length === 0) return `No enemy ships at ${b.target}`;
      for (const id of b.units) {
        const u = state.units[id];
        if (!u || u.side !== orders.side) return `${id} is not your unit`;
        if (u.hex !== b.target) return "Guns fire only at ships in their own hex (30.35)";
        if (allBombed(u) || !canFight(content, u) || u.reserve > 0) return `${u.name} cannot fire now`;
        const guns = b.guns?.[id] ?? shoreGuns(content, u);
        if (guns.length === 0 || !guns.every((i) => shoreGuns(content, u).includes(i))) return `${u.name} has no guns that can fire at ships`;
        if (guns.some((i) => barraging.has(`${id}/${i}`))) return `${u.name} barrages twice`;
        for (const i of guns) barraging.add(`${id}/${i}`);
      }
      continue;
    }
    if (b.site) {
      if (!sitesAt(content, state, orders.side, b.target).includes(b.site)) return `There is nothing like that to fire at in ${b.target}`;
      if (b.at || b.aim) return "Guns fire at a place or at troops";
      if (orders.barrages.some((x) => x !== b && x.site === b.site && x.target === b.target)) return "Fire at a place together (12.32)";
    } else if (!unitsAt(state, b.target).some((u) => u.side !== orders.side && combatToe(content, u) > 0)) return `No enemy to barrage in ${b.target}`;
    for (const id of b.units) {
      const u = state.units[id];
      if (!u || u.side !== orders.side) return `${id} is not your unit`;
      const guns = b.guns?.[id] ?? landGuns(content, u);
      if (!guns.every((i) => u.elements[i])) return `${u.name} has no such guns`;
      if (guns.some((i) => barraging.has(`${id}/${i}`))) return `${u.name} barrages twice`;
      if (hexDistance(u.hex, b.target) > content.rules.barrageRange) return `${u.name} is out of range of ${b.target}`;
      const err = barrageError(content, u);
      if (err) return err;
      for (const i of guns) barraging.add(`${id}/${i}`);
    }
    if (b.at && !(state.units[b.at]?.hex === b.target && knownTarget(state, orders.side, b.at))) return "Guns can pick a unit only once a patrol has reported it";
  }
  const firing = new Set<string>();
  for (const o of orders.ships ?? []) {
    const ship = state.ships.find((s) => s.id === o.shipId);
    if (!ship || orders.side !== "commonwealth") return `${o.shipId} is not your ship`;
    if (firing.has(o.shipId)) return `${ship.name} fires once a Stage`;
    if (bombardStrength(content, ship, o.target) <= 0) return `${ship.name} cannot bombard ${o.target}`;
    if (o.site) {
      if (!sitesForShip(content, state, o.shipId).some((t) => t.hex === o.target && t.kinds.includes(o.site!))) return `There is nothing like that to fire at in ${o.target}`;
    } else if (!unitsAt(state, o.target).some((u) => u.side !== orders.side && combatToe(content, u) > 0)) return `No enemy to bombard in ${o.target}`;
    firing.add(o.shipId);
  }
  return null;
}

/** The enemy hexes an assault goes into (15.24). */
export function assaulted(a: AssaultOrder): HexId[] {
  return a.also ? [a.target, a.also] : [a.target];
}

/** Has a patrol of the side reported this unit where it stands now (12.23)? */
export function knownTarget(state: GameState, side: Side, unitId: string): boolean {
  const u = state.units[unitId];
  const report = u ? reportOf(state, side, u) : undefined;
  return !!report && (report.hex === undefined || report.hex === u!.hex);
}

/** Fighting by choice in the Stage a unit came out of Reserve II costs one cohesion point, once (18.24). */
function reserveDisorganization(u: MUnit) {
  if (u.releasedFrom !== 2 || u.reserveDisorganized) return;
  u.reserveDisorganized = true;
  u.cohesion -= 1;
}

/** CP spent in combat; anything over the CPA costs cohesion. */
function spendCp(d: Draft, u: MUnit, cp: number) {
  const cpa = Math.max(unitCpa(d.content, u as Unit), 1);
  const before = Math.max(0, u.cpSpent - cpa);
  u.cpSpent += cp;
  const after = Math.max(0, u.cpSpent - cpa);
  u.cohesion -= after - before;
}

/**
 * What a Combat Segment costs everybody in a hex, whether it took part or not (11.21-11.27): never more than the
 * dearest thing that happened there, so what the segment has already cost a unit counts towards it.
 */
function chargeCombat(d: Draft, side: Side, hexes: Iterable<HexId>, cp: number) {
  const set = new Set(hexes);
  for (const u of Object.values(d.s.units)) {
    if (u.side !== side || !set.has(u.hex) || u.raider) continue;
    const due = cp - (u.combatCp ?? 0);
    if (due <= 0) continue;
    u.combatCp = cp;
    if (u.log) waterVehicles(d, u);
    spendCp(d, u, due);
  }
}

export function battalionEquivalents(content: GameContent, u: Unit, kinds?: (k: string) => boolean): number {
  let n = 0;
  for (const e of u.elements) {
    if (e.toe <= 0) continue;
    const k = elementType(content, e).kind;
    if (k === "hq") continue;
    if (kinds && !kinds(k)) continue;
    n++;
  }
  return n;
}

function gunElements(content: GameContent, u: Unit): number {
  let n = 0;
  for (const e of u.elements) if (e.toe > 0 && (elementType(content, e).barrage > 0 || elementType(content, e).seaBarrage)) n++;
  return n;
}

/** Column shifts for the hex's current fortification level: [barrage, anti-armor, close assault]. */
function fortShift(content: GameContent, state: GameState, hex: HexId, which: 0 | 1 | 2): number {
  const lvl = fortLevel(content, state, hex);
  if (!lvl) return 0;
  return content.rules.fortShifts[String(lvl)]?.[which] ?? 0;
}

/** Hexside crossing an attack from `from` into `to` uses, if any. */
function crossing(content: GameContent, from: HexId, to: HexId) {
  const side = mapIndex(content).sides.get(edgeKey(from, to));
  if (!side) return null;
  const type = content.hexsideTypes[side.type]!;
  return side.low === undefined || side.low === from ? type.up : type.down;
}

// ---------------------------------------------------------------- barrage

type MElement = Mut<Element>;

/** Class of a battalion as a target of guns and bombs (3.22). */
function targetClass(t: ElementType): BarrageTarget {
  if (t.armor > 0 && !t.halftracks) return "armor";
  if (t.kind === "gun" || t.kind === "antitank" || t.kind === "antiaircraft" || t.barrage > 0) return "gun";
  return t.kind === "tank" ? "armor" : "infantry";
}

/** One battalion or battery that guns can aim at (12.22). */
export interface AimPoint {
  readonly key: string;
  readonly cls: BarrageTarget;
  readonly unitId: string;
  /** Places of its entries in the unit's list. */
  readonly at: readonly number[];
  readonly toe: number;
}

/** The battalions of these units; one with both armoured and other weapons is two targets (3.22). */
export function aimPoints(content: GameContent, units: readonly Unit[]): AimPoint[] {
  const out = new Map<string, { cls: BarrageTarget; unitId: string; at: number[]; toe: number }>();
  for (const u of units) {
    const single = u.members.length === 0 && (u.size === "battalion" || u.size === "company");
    u.elements.forEach((e, i) => {
      if (e.toe <= 0) return;
      const t = elementType(content, e);
      if (t.kind === "hq") return;
      const cls = targetClass(t);
      const key = `${u.id}/${single ? "" : (e.group ?? i)}/${cls}`;
      const known = out.get(key);
      if (known) {
        known.at.push(i);
        known.toe += e.toe;
      } else out.set(key, { cls, unitId: u.id, at: [i], toe: e.toe });
    });
  }
  return [...out].map(([key, x]) => ({ key, ...x }));
}

/** How many battalions of each class stand in an enemy hex: the owner has to tell whoever wants to fire at it (12.23). */
export function barrageTargets(content: GameContent, state: GameState, hex: HexId, firing: Side): Record<BarrageTarget, number> {
  const n: Record<BarrageTarget, number> = { infantry: 0, armor: 0, gun: 0 };
  for (const p of aimPoints(content, unitsAt(state, hex, otherSide(firing)))) n[p.cls]++;
  return n;
}

/** What the gunners fire at when nobody told them: the troops that matter most in the coming assault. */
function likelyClass(points: readonly AimPoint[]): BarrageTarget {
  const toe = (c: BarrageTarget) => points.reduce((n, p) => n + (p.cls === c ? p.toe : 0), 0);
  if (toe("armor") > toe("infantry")) return "armor";
  return toe("infantry") > 0 ? "infantry" : "gun";
}

/** Trucks hit by fire, taken evenly from the kinds the unit has most of (12.46). */
export function loseTrucks(u: { trucks: Mut<Trucks> }, points: number, carriersOnly = false): number {
  let lost = 0;
  while (lost < points) {
    const kinds = (carriersOnly ? ["medium", "heavy"] : ["medium", "heavy", "light"]) as ("medium" | "heavy" | "light")[];
    const kind = kinds.reduce((a, b) => (u.trucks[b] > u.trucks[a] ? b : a));
    if (u.trucks[kind] <= 0) break;
    u.trucks[kind] = Math.max(0, u.trucks[kind] - 1);
    lost++;
  }
  return lost;
}

/** A gun battalion that fires: the unit and the place of the entry in its list. */
interface Gun {
  readonly id: string;
  readonly at: number;
}

interface BarrageShot {
  readonly side: Side;
  readonly target: HexId;
  readonly guns: Gun[];
  readonly aim?: BarrageTarget;
  /** The unit a patrol has reported, picked as the target (12.23). */
  readonly at?: string;
  /** Fired at a place, not at troops (12.5). */
  readonly site?: SiteKind;
  /** A warship's off-shore bombardment, with its actual strength. */
  readonly ship?: string;
  readonly actual?: number;
}

/** Defensive barrage: the defender's guns fire at the hexes assaults come from. */
function defensiveBarrage(content: GameContent, state: GameState, orders: CombatOrders): BarrageOrder[] {
  if (orders.assaults.length === 0) return [];
  const defender = otherSide(orders.side);
  const attackFrom = new Map<HexId, number>();
  for (const a of orders.assaults) {
    for (const id of a.units) {
      const u = state.units[id];
      if (u) attackFrom.set(u.hex, (attackFrom.get(u.hex) ?? 0) + strengthInHex(content, state, u).assaultOffense);
    }
  }
  const shots = new Map<HexId, string[]>();
  for (const u of Object.values(state.units)) {
    if (u.side !== defender || !canFight(content, u) || allBombed(u)) continue;
    if (unitStrength(content, u).barrage <= 0) continue;
    let best: HexId | null = null;
    let bestOff = 0;
    for (const [h, off] of attackFrom) {
      if (hexDistance(u.hex, h) <= content.rules.barrageRange && off > bestOff) {
        best = h;
        bestOff = off;
      }
    }
    if (best) shots.set(best, [...(shots.get(best) ?? []), u.id]);
  }
  return [...shots].map(([target, units]) => ({ target, units }));
}

/** Guns of a side with enemy troops next to them. */
export function readyGuns(content: GameContent, state: GameState, side: Side): { unitId: string; targets: HexId[]; ships?: true; sites?: SiteTarget[] }[] {
  const hexes = [...new Set(Object.values(state.units).filter((u) => u.side !== side && combatToe(content, u) > 0).map((u) => u.hex))].sort();
  return Object.values(state.units)
    .filter((u) => u.side === side && canFight(content, u) && !allBombed(u))
    .map((u) => ({
      unitId: u.id,
      sites: sitesFor(content, state, u),
      targets: landGuns(content, u).length > 0 ? hexes.filter((h) => hexDistance(u.hex, h) <= content.rules.barrageRange) : [],
      ...(shipsAt(state, u.hex, u.side, content).length > 0 && shoreGuns(content, u).length > 0 ? { ships: true as const } : {}),
    }))
    .filter((g) => g.targets.length > 0 || g.ships || worthAsking(g.sites))
    .map(({ sites, ...g }) => (sites.length > 0 ? { ...g, sites } : g));
}

/** Warships of a side that can still bombard this Stage, and the enemy hexes each reaches (30.24). */
export function readyShips(content: GameContent, state: GameState, side: Side): { shipId: string; targets: HexId[] }[] {
  if (side !== "commonwealth") return [];
  const hexes = [...new Set(Object.values(state.units).filter((u) => u.side !== side && combatToe(content, u) > 0).map((u) => u.hex))].sort();
  return (state.ships ?? []).map((s) => ({ shipId: s.id, targets: hexes.filter((h) => bombardStrength(content, s, h) > 0) })).filter((w) => w.targets.length > 0);
}

/** Would guns ashore, or the wreck in the harbor, fire at ships in a barrage now without being told (30.35, 30.39)? */
export function shoreAlert(content: GameContent, state: GameState, side: Side): boolean {
  if (hulkTarget(content, state, side)) return true;
  return readyGuns(content, state, side).some((g) => g.ships && shoreGuns(content, state.units[g.unitId]!).some((i) => {
    const t = elementType(content, state.units[g.unitId]!.elements[i]!);
    return !!t.immobile || (t.seaBarrage ?? 0) > 0;
  }));
}

/** The defender's own choice of targets, any hex with enemy troops next to his guns; the engine's plan if it is left to it. */
function defensiveChoice(d: Draft, orders: CombatOrders): { barrages: BarrageOrder[]; ships: { shipId: string; target: HexId; site?: SiteKind }[] } {
  const state = d.s as GameState;
  const barrages = defensiveBarrage(d.content, state, orders);
  const side = otherSide(orders.side);
  const guns = readyGuns(d.content, state, side);
  const warships = readyShips(d.content, state, side);
  if (guns.length === 0 && warships.length === 0) return { barrages, ships: [] };
  // Coastal guns fire at ships in their hex unless they are needed against an assault (30.35).
  const busy = new Set(barrages.flatMap((b) => b.units));
  for (const g of guns) {
    if (!g.ships) continue;
    const u = state.units[g.unitId]!;
    const at = shoreGuns(d.content, u).filter((i) => {
      const t = elementType(d.content, u.elements[i]!);
      return (t.seaBarrage ?? 0) > 0 || (!!t.immobile && !busy.has(u.id));
    });
    if (at.length > 0) barrages.push({ target: u.hex, units: [u.id], guns: { [u.id]: at }, atShips: true });
  }
  // Warships that have not fired yet help against whoever attacks (30.24).
  const attacking = new Set(orders.assaults.flatMap((a) => a.units).flatMap((id) => (state.units[id] ? [state.units[id]!.hex] : [])));
  const ships = warships.flatMap((w) => {
    const target = w.targets.find((h) => attacking.has(h));
    return target ? [{ shipId: w.shipId, target }] : [];
  });
  const answer = ask(d, side, { ask: "barrage", guns, ...(warships.length > 0 ? { warships } : {}), suggested: { ask: "barrage", barrages, ships } });
  return { barrages: [...answer.barrages], ships: [...(answer.ships ?? [])] };
}

/**
 * The gun battalions of an order, and what each fires at. Told to aim at one class, they all fire together at one
 * battalion of it (12.13); Italians combine only with guns in their own hex (12.14). Left to themselves, each gun
 * battalion takes a battalion of its own, which keeps it Back and out of the fight (12.16); only guns too weak alone,
 * or more guns than there are targets, join in with others.
 */
function layGuns(content: GameContent, state: GameState, side: Side, order: BarrageOrder, targets: number, paid: ReadonlySet<string>): BarrageShot[] {
  const italian = (g: Gun) => state.units[g.id]?.nation === "italian";
  const together = (a: Gun, b: Gun) => (!italian(a) && !italian(b)) || (italian(a) && italian(b) && state.units[a.id]!.hex === state.units[b.id]!.hex);
  const guns: { g: Gun; raw: number }[] = [];
  for (const id of order.units) {
    const u = state.units[id];
    if (!u || !paid.has(id)) continue;
    u.elements.forEach((e, at) => {
      if (!(order.guns?.[id] ?? landGuns(content, u)).includes(at)) return;
      const raw = e.toe * elementType(content, e).barrage * armed(u);
      if (raw > 0) guns.push({ g: { id, at }, raw });
    });
  }
  guns.sort((a, b) => b.raw - a.raw);
  const shots: BarrageShot[] = [];
  const most = order.aim || order.at || order.site ? 1 : Math.max(1, targets);
  let own = 0;
  for (const { g, raw } of guns) {
    const alone = own < most && (shots.length === 0 || actual(content, raw) >= 1);
    const join = alone ? undefined : shots.filter((s) => together(s.guns[0]!, g)).sort((a, b) => a.guns.length - b.guns.length)[0];
    if (join) join.guns.push(g);
    else {
      shots.push({ side, target: order.target, guns: [g], ...(order.aim ? { aim: order.aim } : {}), ...(order.at ? { at: order.at } : {}), ...(order.site ? { site: order.site } : {}) });
      own++;
    }
  }
  return shots;
}

/**
 * What the defender's guns may use in the Logistics Game: in a hex about to be assaulted they keep what everybody
 * there needs to defend with, since who has none left then gives up (50.12, 50.14).
 */
function defensiveFireLimits(content: GameContent, state: GameState, orders: CombatOrders, guns: readonly string[]): Map<string, { total: number; hex: number; kept: boolean }> {
  const out = new Map<string, { total: number; hex: number; kept: boolean }>();
  const targets = new Set(orders.assaults.flatMap(assaulted));
  const own = (u: Unit) => (targets.has(u.hex) ? ammoFor(content, u, "assault") : 0);
  const kept = new Map<HexId, number>();
  for (const hex of targets) kept.set(hex, unitsAt(state, hex, otherSide(orders.side)).reduce((n, u) => n + (u.log ? Math.max(0, own(u) - u.log.ammo) : 0), 0));
  const needs = new Map<string, number>();
  for (const id of guns) {
    const u = state.units[id];
    if (u?.log) needs.set(id, ammoFor(content, u, "barrage") + Math.min(own(u), u.log.ammo));
  }
  for (const [id, hex] of shareAmmo(content, state, needs, (h) => kept.get(h) ?? 0)) {
    const u = state.units[id]!;
    out.set(id, { total: Math.max(0, u.log!.ammo - own(u)) + hex, hex, kept: own(u) > 0 });
  }
  return out;
}

/** Units with no ammunition on them, in their hex or with friends beside them there (50.12). */
function dryUnits(content: GameContent, state: GameState): Set<string> {
  const dry = Object.values(state.units).filter((u) => outOfAmmo(content, state, u));
  return new Set(dry.filter((u) => !unitsAt(state, u.hex, u.side).some((o) => (o.log?.ammo ?? 0) > 0)).map((u) => u.id));
}

/** In the Logistics Game, units without any ammunition that find themselves in an enemy zone of control give up (50.12). */
export function dryUnitsGiveUp(d: Draft) {
  const { content } = d;
  const state = d.s as GameState;
  if (!state.logistics) return;
  const dry = dryUnits(content, state);
  if (dry.size === 0) return;
  const lost: { hex: HexId; units: MUnit[]; captor: HexId; side: Side }[] = [];
  for (const side of ["axis", "commonwealth"] as const) {
    const to = otherSide(side);
    const zoc = zocMap(content, state, to);
    const hexes = new Set([...dry].map((id) => d.s.units[id]!).filter((u) => u.side === side && zoc.has(u.hex)).map((u) => u.hex));
    for (const hex of hexes) {
      const captor = Object.values(state.units).find((o) => o.side === to && !o.raider && hexDistance(o.hex, hex) === 1 && isCombatUnit(content, o) && !dry.has(o.id));
      if (captor) lost.push({ hex, units: [...dry].map((id) => d.s.units[id]!).filter((u) => u.hex === hex && u.side === side), captor: captor.hex, side: to });
    }
  }
  for (const x of lost) {
    // With nobody left there who can fight, the replacement points in the hex go with them (17.52).
    const ids = new Set(x.units.map((u) => u.id));
    const others = Object.values(d.s.units).some((u) => u.hex === x.hex && u.side !== x.side && !ids.has(u.id) && combatToe(content, u as Unit) > 0);
    const points = others ? [] : d.s.replacements.filter((r) => r.hex === x.hex && r.side !== x.side);
    surrender(d, x.units, x.side, "surrendered: no ammunition, with the enemy next to it", x.captor, points);
  }
}

function resolveBarrages(d: Draft, orders: CombatOrders) {
  const { content } = d;
  const state = d.s as GameState;
  // Those with nothing to answer with give up when guns fire at them (50.12); whoever fires its last now does not yet.
  const dry = state.logistics ? dryUnits(content, state) : new Set<string>();
  const defense = defensiveChoice(d, orders);
  const planned = [
    ...orders.barrages.map((order) => ({ side: orders.side, order })),
    ...defense.barrages.map((order) => ({ side: otherSide(orders.side), order })),
  ];
  /** Bomb points of the guns that fire at ships, by hex (30.35). */
  const shore = new Map<HexId, number>();
  const shots: BarrageShot[] = [];
  const firing: Record<Side, Set<HexId>> = { axis: new Set(), commonwealth: new Set() };
  const limits = defensiveFireLimits(content, state, orders, planned.filter((p) => p.side !== orders.side).flatMap((p) => p.order.units));
  for (const { side, order } of planned) {
    const phasing = side === orders.side;
    const paid = new Set<string>();
    for (const id of order.units) {
      const u = d.s.units[id];
      if (!u) continue;
      const firingNow = order.guns?.[id] ?? (order.atShips ? shoreGuns(content, u as Unit) : landGuns(content, u as Unit));
      const part = { ...u, elements: u.elements.map((e, i) => (firingNow.includes(i) ? e : { ...e, toe: 0 })) } as Unit;
      const need = gunElements(content, part) * (phasing ? content.rules.ammo.barrageAttack : content.rules.ammo.barrageDefend);
      const limit = limits.get(id);
      // Nothing to spare: the guns wait for the assault.
      if (limit && limit.total <= 0 && limit.kept) continue;
      if (!payAmmo(d, u, need, "barrage", order.target, true, limit, part)) {
        u.outOfAmmo = true;
        continue;
      }
      u.outOfAmmo = false;
      paid.add(id);
      firing[side].add(u.hex);
      if (phasing) reserveDisorganization(u);
      for (const i of firingNow) if (part.elements[i]!.toe > 0) u.elements[i]!.firedAt = order.atShips ? "ships" : "land";
      if (order.atShips) shore.set(order.target, (shore.get(order.target) ?? 0) + seaPoints(content, part, armed(u as Unit)));
    }
    if (order.atShips) continue;
    const laid = layGuns(content, state, side, order, aimPoints(content, unitsAt(state, order.target, otherSide(side))).length, paid);
    for (const shot of laid) if (shot.guns.length > 1) for (const g of shot.guns) d.s.units[g.id]!.elements[g.at]!.forward = true;
    shots.push(...laid);
  }
  // Warships fire with their gun rating as actual points and need no ammunition (30.22).
  for (const o of [...(orders.ships ?? []), ...defense.ships]) {
    const ship = d.s.ships.find((s) => s.id === o.shipId);
    if (!ship || ship.fired) continue;
    shots.push({ side: "commonwealth", target: o.target, guns: [], ship: ship.id, actual: bombardStrength(content, ship, o.target), ...(o.site ? { site: o.site } : {}) });
    ship.fired = true;
  }
  // Work out every result before applying any.
  const results: { shot: BarrageShot; aimed: AimPoint; strength: number; roll: number; result: BarrageResult | "none"; trucks: number; dice: DiceThrow[] }[] = [];
  const hit = new Set<string>();
  const cols = content.rules.barrage;
  const places: SiteHit[] = [];
  const rawOf = (shot: BarrageShot) => shot.guns.reduce((n, g) => n + state.units[g.id]!.elements[g.at]!.toe * elementType(content, state.units[g.id]!.elements[g.at]!).barrage * armed(state.units[g.id]!), 0);
  for (const shot of shots) {
    if (shot.site) {
      const raw = shot.actual !== undefined ? shot.actual * content.rules.rawPerActual : rawOf(shot);
      places.push(shootAtSite(d, shot.side, shot.target, shot.site, raw, shot.actual ?? actual(content, raw), shot.ship));
      if (!d.s.stageCombat.barraged.includes(shot.target)) d.s.stageCombat.barraged.push(shot.target);
      continue;
    }
    const points = aimPoints(content, unitsAt(state, shot.target, otherSide(shot.side)));
    if (points.length === 0) continue;
    // The gunners fire blind at a battalion of the class (12.24), first at one that nobody has fired at yet.
    const wanted = shot.aim ?? likelyClass(points.filter((p) => !hit.has(p.key)).length > 0 ? points.filter((p) => !hit.has(p.key)) : points);
    const ofClass = points.filter((p) => p.cls === wanted);
    const pool = ofClass.length > 0 ? ofClass : points;
    const fresh = pool.filter((p) => !hit.has(p.key));
    const named = shot.at ? (shot.aim ? ofClass : points).filter((p) => p.unitId === shot.at) : [];
    const choice = named.length > 0 ? named : fresh.length > 0 ? fresh : pool;
    const aimed = choice[choice.length > 1 ? pick(d, choice.length) : 0]!;
    hit.add(aimed.key);
    const raw = rawOf(shot);
    const strength = shot.actual ?? actual(content, raw);
    const thrown = twoDice(d);
    const roll = thrown.twoDigit;
    let col = -1;
    for (let i = 0; i < cols.length; i++) if (strength >= cols[i]!.from) col = i;
    // Only the defender's best protection counts, terrain or fortification (12.34); works cover tanks only in a major city.
    const info = mapIndex(content).hexes.get(shot.target);
    const works = aimed.cls === "armor" && !info?.place?.majorCity ? 0 : fortShift(content, state, shot.target, 0);
    if (col >= 0) col += Math.min(info?.terrain.barrageShift ?? 0, works);
    const result = col < 0 || strength <= 0 ? "none" : (band(cols[col]!.results[aimed.cls], roll) ?? 2);
    const dice = [tens("barrage", thrown, { side: shot.side, got: String(result) })];
    // A second throw for the trucks of the unit fired at (12.46).
    let trucks = 0;
    const lorries = state.units[aimed.unitId]!.trucks;
    if (col >= 0 && strength > 0 && cols[col]!.results.truck && lorries.light + lorries.medium + lorries.heavy > 0) {
      const second = twoDice(d);
      const got = band(cols[col]!.results.truck!, second.twoDigit) ?? 2;
      trucks = typeof got === "number" ? got : 0;
      dice.push(tens("barrage", second, { side: shot.side, got: trucks, what: "truck" }));
    }
    results.push({ shot, aimed, strength, roll, result, trucks, dice });
    // A barraged hex cannot be patrolled this Stage (16.21).
    if (!d.s.stageCombat.barraged.includes(shot.target)) d.s.stageCombat.barraged.push(shot.target);
  }
  // The guns on the coast and the wreck in the harbor answer the ships (30.35, 30.39).
  for (const [hex, points] of [...shore].sort()) hitShips(d, "shore", hex, Math.floor(points));
  for (const side of [orders.side, otherSide(orders.side)]) {
    const hex = hulkTarget(content, d.s as GameState, side);
    if (hex) hitShips(d, "shore", hex, content.scenario.hulk!.gun, content.scenario.hulk!.name);
  }
  // Every unit in a hex that fires or is fired at pays for it (11.21-11.25).
  const { combatCp } = content.rules;
  chargeCombat(d, orders.side, firing[orders.side], combatCp.assault);
  chargeCombat(d, otherSide(orders.side), firing[otherSide(orders.side)], combatCp.defend);
  for (const r of results) chargeCombat(d, otherSide(r.shot.side), [r.shot.target], combatCp.barrageOnly);
  for (const r of results) {
    const u = d.s.units[r.aimed.unitId];
    let losses: LossRecord[] = [];
    const pinned: string[] = [];
    if (u) {
      const entries = r.aimed.at.map((i) => u.elements[i]!).filter((e) => !!e);
      // Guns are never pinned (12.44), nor units in a level 3 city (25.24).
      if (r.result !== "none" && r.aimed.cls !== "gun" && fortLevel(content, d.s as GameState, r.shot.target) < 3) {
        for (const e of entries) e.pinned = true;
        u.pinnedThisStage = true;
        u.pinned = u.elements.every((e) => e.toe <= 0 || e.pinned || elementType(content, e).kind === "hq");
        pinned.push(u.id);
      }
      if (r.result === 1 || r.result === 2) {
        const carried = isMotorized(content, u as Unit) && entries.some((e) => isFootElement(content, e as Element));
        losses = absorb(d, { hex: r.shot.target, cause: "barrage" }, entries.map((e) => ({ u, e, worth: 1 })), r.result);
        const toe = losses.reduce((n, l) => n + l.toe, 0);
        // Infantry hit in its trucks loses them too (12.46).
        if (carried) loseTrucks(u, toe, true);
        recordLosses(d, otherSide(r.shot.side), losses, 0);
      }
      if (r.trucks > 0) loseTrucks(u, r.trucks);
    }
    d.events.push({
      type: "Barrage", side: r.shot.side, target: r.shot.target, strength: r.strength, roll: r.roll, result: String(r.result), losses, dice: r.dice, aimedAt: r.aimed.cls,
      ...(pinned.length > 0 ? { pinned } : {}), ...(r.trucks > 0 ? { trucks: r.trucks } : {}), ...(r.shot.ship ? { ship: r.shot.ship } : {}),
    });
    const left = d.s.units[r.aimed.unitId];
    const by = r.shot.guns.map((g) => d.s.units[g.id]).find((x) => x);
    if (left && by && r.strength > 0 && dry.has(left.id)) surrender(d, [left], r.shot.side, "surrendered: under fire without ammunition", by.hex);
  }
  for (const h of places) applySiteHit(d, h);
  removeDestroyed(d, "destroyed by barrage");
}

function recordLosses(d: Draft, side: Side, losses: readonly LossRecord[], prisoners: number) {
  const t = d.s.totals[side];
  for (const l of losses) t.toeLost += l.toe;
  t.prisoners += prisoners;
}

/** Units, and battalions inside formations, with no fighting strength left are gone for good (19.62). */
export function removeDestroyed(d: Draft, reason: string) {
  for (const u of Object.values(d.s.units)) {
    if (combatToe(d.content, u as Unit) > 0) {
      if (u.cadre) delete u.cadre;
      strikeLostBattalions(d, u, reason);
      continue;
    }
    // Held units whose vehicles wait in the workshops are not lost (61.38).
    if (u.held) continue;
    if (u.raider || isRommel(d.content, u as Unit)) continue;
    // A formation keeps its headquarters when its troops are gone (3.34, 19.62).
    if (bareHeadquarters(d.content, u as Unit)) {
      reduceToHeadquarters(d, u, reason);
      continue;
    }
    // So does a unit whose vehicles have only broken down (19.62).
    if (awaitsVehicles(d.s as GameState, u as Unit)) continue;
    eliminate(d, u, reason);
  }
}

function eliminate(d: Draft, u: MUnit, reason: string) {
  if (u.points) {
    d.events.push({ type: "ReplacementsLost", id: u.points.id, side: u.side, hex: u.hex, toe: u.points.toe });
    delete d.s.units[u.id];
    return;
  }
  d.s.totals[u.side].unitsLost += 1;
  d.events.push({ type: "UnitEliminated", unitId: u.id, name: u.name, side: u.side, reason });
  rememberLost(d, u as Unit);
  delete d.s.units[u.id];
}

// --------------------------------------------------- retreat before assault

/** The unit as it would fight an assault now, with the ammunition on it and in its hex (50.14). */
function supplied(content: GameContent, state: GameState, u: Unit): Unit {
  if (!u.log) return u;
  const need = ammoFor(content, u, "assault");
  const have = u.log.ammo + availableAt(content, state, u.side, u.hex, "ammo");
  return have < need ? { ...u, ammoShare: have / need } : u;
}

/**
 * Units behind the front, or next to an attack without being its target, that may fall back too when an assault is
 * coming (13.1, 13.24): those not farther than a few hexes from the enemy.
 */
export function retreatOthers(content: GameContent, state: GameState, orders: CombatOrders, choices: readonly RetreatChoice[]): string[] {
  const side = otherSide(orders.side);
  const enemies = [...enemyCombatHexes(content, state, side)];
  const asked = new Set(choices.flatMap((c) => c.units));
  const targets = new Set(orders.assaults.flatMap(assaulted));
  return Object.values(state.units)
    .filter(
      (u) =>
        u.side === side && !asked.has(u.id) && !targets.has(u.hex) && !u.raider && !u.garrison && !u.holdUntilAssaulted && !u.frozen && !bombed(u) && !u.pinned && !u.elements.some((e) => e.pinned) &&
        u.cohesion > content.rules.cohesion.cannotAct && unitCpa(content, u) > 0 && enemies.some((e) => hexDistance(e, u.hex) <= BEHIND_FRONT),
    )
    .map((u) => u.id)
    .sort();
}

/** How far from the enemy a unit still has reason to fall back before an assault. */
const BEHIND_FRONT = 4;

/** Units that fell back into a hex under attack themselves are caught there: they share its losses and add nothing (13.28). */
export function caughtFallingBack(d: Draft, orders: CombatOrders, units: readonly string[]) {
  for (const id of units) {
    const u = d.s.units[id];
    if (!u || !orders.assaults.some((a) => assaulted(a).includes(u.hex))) continue;
    u.pinned = true;
    for (const e of u.elements) e.pinned = true;
  }
}

/** Expected differential of an assault, before dice and morale. */
export function previewDifferential(content: GameContent, state: GameState, attackers: readonly Unit[], target: HexId, probe = false, antiArmor?: readonly string[], more: Pick<AssaultOrder, "also" | "toe"> = {}): number {
  const hexes = assaulted({ target, units: [], ...more });
  const defenders = attackers[0] ? hexes.flatMap((h) => defendersAt(content, state, h, otherSide(attackers[0]!.side))) : [];
  return assaultDifferential(content, state, attackers.map((u) => supplied(content, state, u)), defenders, hexes, probe, 0, 0, { antiArmor, toe: more.toe }).differential;
}

/** Defender hexes that may fall back, with the units that can. */
export function retreatChoices(content: GameContent, state: GameState, orders: CombatOrders): RetreatChoice[] {
  const out: RetreatChoice[] = [];
  for (const a of orders.assaults) {
    const attackers = a.units.map((id) => state.units[id]).filter((u): u is Unit => !!u && !u.pinned);
    if (attackers.length === 0) continue;
    // A formation with a pinned battalion stays with it.
    for (const hex of assaulted(a)) {
    const units = unitsAt(state, hex).filter(
      (u) => u.side !== orders.side && !u.elements.some((e) => e.pinned) && !bombed(u) && !u.garrison && !u.holdUntilAssaulted && unitCpa(content, u) > 0 && (canFight(content, u) || bareHeadquarters(content, u)),
    );
    // A headquarters goes with the troops; alone it is a target only if it can defend itself.
    if (!units.some((u) => canFight(content, u) || defendsItself(content, u))) continue;
    const ids = units.filter((u) => fallBackHex(content, state, u.id) !== null).map((u) => u.id);
    if (ids.length === 0) continue;
    out.push({ hex, units: ids, differential: assaultDifferential(content, state, attackers, assaulted(a).flatMap((h) => defendersAt(content, state, h, otherSide(orders.side))), assaulted(a), false, 0, 0).differential });
    }
  }
  return out;
}

/** Best hex for one step back from the attackers, or null. */
function retreatStep(content: GameContent, state: GameState, u: Unit, from: HexId, avoid: readonly HexId[] = []): HexId | null {
  const enemy = otherSide(u.side);
  const zoc = zocMap(content, state, enemy);
  const friends = friendlyCombatHexes(content, state, u.side);
  const enemies = new Set(Object.values(state.units).filter((o) => o.side === enemy).map((o) => o.hex));
  // Replacement points hold their hex as well (20.42).
  const held = pointHexes(content, state, enemy);
  const cls = moverOf(content, u);
  const crowded = crowdedRoads(content, state, u);
  const forbidden = forbiddenFor(content, u.side);
  let best: HexId | null = null;
  let bestScore = -Infinity;
  for (const n of neighbourIds(from)) {
    if (forbidden(n) || enemies.has(n) || held.has(n) || avoid.includes(n)) continue;
    const step = stepCost(content, cls, from, n, state, crowded(n));
    if (step === null) continue;
    if (zoc.has(n) && !friends.has(n)) continue;
    if (!fitsStack(content, state, u, n)) continue;
    let nearest = Infinity;
    for (const e of enemies) nearest = Math.min(nearest, hexDistance(n, e));
    const score = nearest * 10 + (friends.has(n) ? 3 : 0) - step * 0.1;
    if (score > bestScore) {
      bestScore = score;
      best = n;
    }
  }
  return best;
}

/**
 * Where a unit would go if it fell back before the assault now and nobody chose a hex for it, or null when it cannot:
 * the cheapest hex out of reach of the enemy, and of those the farthest from him.
 */
export function fallBackHex(content: GameContent, state: GameState, unitId: string): HexId | null {
  const u = state.units[unitId];
  if (!u) return null;
  const enemies = [...new Set(Object.values(state.units).filter((o) => o.side !== u.side && combatToe(content, o) > 0).map((o) => o.hex))];
  const friends = friendlyCombatHexes(content, state, u.side);
  let best: HexId | null = null;
  let bestScore = -Infinity;
  for (const [h, cost] of retreatHexes(content, state, unitId).cost) {
    if (h === u.hex) continue;
    const near = enemies.reduce((n, e) => Math.min(n, hexDistance(e, h)), Infinity);
    const score = (near >= 2 ? 100 : 0) - cost + Math.min(near, 4) * 0.2 + (friends.has(h) ? 0.1 : 0);
    if (score > bestScore) [best, bestScore] = [h, score];
  }
  return best;
}

// ------------------------------------------------------------ the assault

/**
 * The cohesion and Basic Morale a group fights with: those of its largest
 * units by stacking points, averaged if several tie (6.27, 17.27).
 */
function groupMorale(content: GameContent, units: readonly Unit[]): { morale: number; cohesion: number } {
  let best = -1;
  let top: Unit[] = [];
  for (const u of units) {
    const sp = stackPoints(content, u, null);
    if (sp > best) [best, top] = [sp, [u]];
    else if (sp === best) top.push(u);
  }
  const avg = (f: (u: Unit) => number) => Math.round(top.reduce((n, u) => n + f(u), 0) / Math.max(1, top.length));
  return { morale: avg((u) => u.morale), cohesion: avg((u) => u.cohesion) };
}

/** Adjusted Morale (17.2); `bonus` (Rommel, 17.28) comes on top of the usual limit. The throw is added to `dice`. */
function moraleRoll(d: Draft, group: { morale: number; cohesion: number }, ownRaw: number, enemyRaw: number, bonus: number, side: Side, dice: DiceThrow[]): number | "S" {
  const { morale } = d.content.rules;
  const key = String(Math.max(-17, Math.min(8, group.cohesion)));
  const thrown = twoDice(d);
  let mod = band(morale.table[key] ?? [], thrown.twoDigit) ?? 0;
  if (mod === "S") {
    const immune =
      group.morale >= morale.surrenderImmuneFrom &&
      group.cohesion > morale.surrenderImmuneUnlessCohesion &&
      enemyRaw < ownRaw * morale.surrenderImmuneUnlessOdds;
    if (!immune) {
      dice.push(tens("morale", thrown, { side, got: "S" }));
      return "S";
    }
    mod = morale.immuneAs;
  }
  dice.push(tens("morale", thrown, { side, got: mod }));
  return Math.max(-morale.clamp, Math.min(morale.clamp, group.morale + mod)) + bonus;
}

/** Odds at which units with only ratings in parentheses are swamped, and the loss that decides it, in percent (15.18). */
const PARENTHESES_ODDS = 3;
const PARENTHESES_LOSS = 20;

interface Differential {
  readonly differential: number;
  readonly attRaw: number;
  readonly defRaw: number;
  /** Nothing in the hex has a rating to defend with (15.54). */
  readonly helpless: boolean;
  readonly att: readonly Part[];
  readonly def: readonly Part[];
}

/** Column shift against defenders without any defence rating (15.54). */
const HELPLESS_SHIFT = 3;
/** A gun firing at armor is this easy to lose, whatever its own rating (12.19, 14.14). */
const ANTI_ARMOR_VULNERABILITY = 2;
/** Vulnerability points of Forward guns lost for each raw point lost in the assault (15.84). */
const GUN_LOSS_SHARE = 0.5;
/** All its defenders pinned, a hex is given up: how far they run, and what it costs them (15.29). */
const NO_DEFENCE = { hexes: 3, cohesion: 3 };
/** Percent of losses reconnaissance troops are spared when they probe alone (15.95). */
const RECCE_PROBE_SPARED = 10;

/** What an entry of a unit does in an assault: fires at armor, joins the close assault, is held back, or lies pinned. */
type Role = "antiArmor" | "assault" | "held" | "pinned";

interface Part {
  readonly u: Unit;
  readonly e: Element;
  readonly t: ElementType;
  readonly role: Role;
  /** TOE points that do it: an entry may split between two roles (14.26, 15.16). */
  readonly n: number;
  /** Its close assault rating on this side of the fight, without brackets that do not count here. */
  readonly rating: number;
}

/**
 * Weapons that fire at armor when nobody decides otherwise: tanks and anti-tank guns, field guns that are any good at
 * it, and infantry whose weapons are better against tanks than in the assault. A gun that does so is Forward (12.18).
 */
const FIELD_GUN_ANTI_ARMOR = 4;
export function firesAtArmor(t: ElementType): boolean {
  if (t.antiArmor <= 0) return false;
  if (t.kind === "gun") return t.antiArmor >= FIELD_GUN_ANTI_ARMOR;
  if (t.kind === "infantry" || t.kind === "machinegun" || t.kind === "engineer") return t.antiArmor > Math.max(t.assaultOffense, t.assaultDefense);
  return true;
}

/** Weapons that fire at armor when their player says so: any gun with a rating for it, besides those above (14.13). */
export function mayFireAtArmor(t: ElementType, turn: number): boolean {
  return firesAtArmor(t) || (t.kind === "gun" && antiArmorOf(t, turn) > 0);
}

const isGun = (t: ElementType) => t.kind === "gun" || t.kind === "antitank" || t.kind === "antiaircraft";

/** Vehicles do not assault up an escarpment or into a salt marsh; infantry gets off its trucks to do it (15.34). */
function vehiclesBarred(content: GameContent, from: HexId, targets: readonly HexId[]): boolean {
  return targets.some((target) => !!mapIndex(content).hexes.get(target)?.terrain.noVehicleAssault || !!crossing(content, from, target)?.noVehicleAssault);
}

/** What somebody decided about the forces of one side in an assault. */
interface Forces {
  /** The units whose weapons fire at armor; all others assault. */
  readonly antiArmor?: readonly string[] | undefined;
  /** TOE points sent, for units that do not go with all they have. */
  readonly toe?: AssaultOrder["toe"];
  /** The full assignment, by unit and entry. */
  readonly roles?: ReadonlyMap<string, readonly { readonly antiArmor: number; readonly assault: number }[]>;
  /** The assignment was not the player's own, so a probe still goes with half of it (15.91). */
  readonly byRule?: true;
}

/**
 * The firing side only guesses whether there is armor (14.23). Where it was wrong the forces are settled here: weapons
 * kept for armor that is not there send up to half of their points into the assault instead, the best at it first;
 * with armor nobody expected, everything stays in the assault.
 */
function surprised(content: GameContent, uses: BracketUses, units: readonly Unit[], as: "offense" | "defense", targets: readonly HexId[], forces: Forces, expected: boolean, armor: boolean, turn: number): Forces {
  const ready = forces.antiArmor !== undefined || forces.roles !== undefined || expected;
  if (armor ? ready : !ready) return forces;
  const parts = assign(content, uses, units, as, ready, targets, forces, turn);
  const fire = parts.filter((p) => p.role === "antiArmor");
  if (!armor && fire.length === 0) return forces;
  const roles = new Map(units.map((u) => [u.id, u.elements.map(() => ({ antiArmor: 0, assault: 0 }))]));
  const of = (p: Part) => roles.get(p.u.id)![p.u.elements.indexOf(p.e)]!;
  for (const p of parts) if (p.role === "assault") of(p).assault += p.n;
  let points = Math.floor(fire.reduce((n, p) => n + p.n * antiArmorOf(p.t, turn), 0) / 2);
  for (const p of fire.filter((x) => x.rating > 0 && !(as === "offense" && vehiclesBarred(content, x.u.hex, targets))).sort((a, b) => b.rating - a.rating)) {
    const each = antiArmorOf(p.t, turn);
    const n = each > 0 ? Math.min(p.n, Math.floor(points / each)) : p.n;
    of(p).assault += n;
    points -= n * each;
  }
  return { ...forces, roles, ...(forces.roles ? {} : { byRule: true as const }) };
}

/**
 * Force assignment (14, 15.14): which TOE fires anti-armor and which joins the close assault. With `antiArmor` given,
 * only those units' weapons fire at armor (the player's choice), field guns with any rating for it among them. Guns keep out of the close assault, and so out of its
 * losses, unless there is nothing else in their hex to fight it (12.16-12.18).
 */
function assign(content: GameContent, uses: BracketUses, units: readonly Unit[], as: "offense" | "defense", enemyHasArmor: boolean, targets: readonly HexId[], forces: Forces = {}, turn = Infinity): Part[] {
  const { antiArmor } = forces;
  const rows = units.flatMap((u) => {
    const use = uses.get(u.hex) ?? bracketUse(content, [u]);
    const barred = as === "offense" && vehiclesBarred(content, u.hex, targets);
    return u.elements.flatMap((e, i): Part[] => {
      if (e.toe <= 0) return [];
      const t = elementType(content, e);
      // Ratings in parentheses count only for a headquarters without troops (3.33, 14.15).
      if (t.kind === "hq" && combatToe(content, u) > 0) return [];
      if (idleHqTanks(content, u, e)) return [{ u, e, t, role: "held", rating: 0, n: e.toe }];
      const counts = !t.bracketedAssault || use[as];
      const rating = counts ? (as === "offense" ? t.assaultOffense : t.assaultDefense) : 0;
      const willing = antiArmor ? antiArmor.includes(u.id) && mayFireAtArmor(t, turn) : firesAtArmor(t);
      const fires = enemyHasArmor && willing && (!t.bracketedAntiArmor || use.antiArmor);
      const role: Role = e.pinned ? "pinned" : (as === "offense" && e.airPinned) || (barred && !(isFootElement(content, e) || t.kind === "hq")) || (t.bracketedAssault && !counts && !fires) ? "held" : fires ? "antiArmor" : "assault";
      const part = (r: Role, n: number): Part[] => (n > 0 ? [{ u, e, t, role: r, rating, n }] : []);
      const given = forces.roles?.get(u.id)?.[i];
      if (given && role !== "pinned" && !(as === "offense" && e.airPinned)) {
        // Losses since the assignment come off the assault first.
        const fire = Math.min(given.antiArmor, e.toe);
        const charge = Math.min(given.assault, e.toe - fire);
        // Troops a defender holds back share the losses like pinned ones (15.16, 15.83); guns only when overrun.
        return [...part("antiArmor", fire), ...part("assault", charge), ...part(as === "defense" && !isGun(t) && rating > 0 ? "pinned" : "held", e.toe - fire - charge)];
      }
      const sent = Math.min(e.toe, forces.toe?.[u.id]?.[i] ?? e.toe);
      return [...part(role, sent), ...part("held", e.toe - sent)];
    });
  });
  if (forces.roles) return rows;
  // Hexes with something better than guns for the close assault.
  const troops = new Set(rows.filter((r) => r.role === "assault" && !isGun(r.t) && r.rating > 0).map((r) => r.u.hex));
  return rows.map((r) => (r.role === "assault" && isGun(r.t) && troops.has(r.u.hex) ? { ...r, role: "held" as const } : r));
}

type BracketUses = ReadonlyMap<HexId, BracketUse>;

/** Which ratings in parentheses count in the hexes these units stand in. */
function bracketUses(content: GameContent, state: GameState, units: readonly Unit[]): BracketUses {
  const out = new Map<HexId, BracketUse>();
  for (const u of units) if (!out.has(u.hex)) out.set(u.hex, bracketUse(content, unitsAt(state, u.hex, u.side)));
  return out;
}

/**
 * Tanks need as much infantry from the same hex beside them; every one to three points that lack it cost an actual
 * point, up to four, but no more than the tanks bring (15.4).
 */
function unsupportedPenalty(content: GameContent, parts: readonly Part[], share: number, inRaw: boolean, factor: (p: Part) => number): number {
  const byHex = new Map<HexId, { tanks: number; infantry: number }>();
  let tankRaw = 0;
  for (const p of parts) {
    if (p.role !== "assault") continue;
    const h = byHex.get(p.u.hex) ?? { tanks: 0, infantry: 0 };
    if (p.t.kind === "tank") {
      h.tanks += p.n * share;
      tankRaw += p.n * p.rating * share * factor(p);
    }
    if (p.t.kind === "infantry" || p.t.kind === "machinegun") h.infantry += p.n * share;
    byHex.set(p.u.hex, h);
  }
  let alone = 0;
  for (const h of byHex.values()) alone += Math.max(0, h.tanks - h.infantry);
  const { perPenalty, maxPenalty } = content.rules.unsupportedTanks;
  return Math.min(maxPenalty, Math.ceil(alone / perPenalty), inRaw ? tankRaw : actual(content, tankRaw));
}

function armorIn(content: GameContent, units: readonly Unit[]): number {
  let n = 0;
  for (const u of units) for (const e of u.elements) if (!e.pinned && e.toe > 0 && armorOf(content, u, e) > 0) n += e.toe;
  return n;
}

/** Raw close assault points a set of units brings against a hex: what the odds are worked out from. */
export function assaultPoints(content: GameContent, state: GameState, attackers: readonly Unit[], target: HexId, probe = false, antiArmor?: readonly string[], more: Pick<AssaultOrder, "also" | "toe"> = {}): number {
  const hexes = assaulted({ target, units: [], ...more });
  const defenders = attackers[0] ? hexes.flatMap((h) => defendersAt(content, state, h, otherSide(attackers[0]!.side))) : [];
  const parts = assign(content, bracketUses(content, state, attackers), attackers, "offense", armorIn(content, defenders) > 0, hexes, { antiArmor, toe: more.toe }, state.clock.turn);
  const raw = parts.reduce((n, p) => n + (p.role === "assault" ? p.n * p.rating : 0), 0);
  return probe && !more.toe ? Math.floor(raw / 2) : raw;
}

/** What the ground alone adds to the differential of an assault; anyone can read it off the map. */
export function assaultGround(content: GameContent, state: GameState, from: readonly HexId[], target: HexId): { terrain: number; works: number; hexside: number } {
  // One attacker across a hexside is enough for it to count for all (15.33); help and hindrance offset each other (15.36).
  const sides = from.map((h) => crossing(content, h, target)?.closeAssaultShift ?? 0);
  return {
    terrain: mapIndex(content).hexes.get(target)?.terrain.closeAssaultShift ?? 0,
    works: fortShift(content, state, target, 2),
    hexside: Math.max(0, ...sides) + Math.min(0, ...sides),
  };
}

export function assaultDifferential(
  content: GameContent,
  state: GameState,
  attackers: readonly Unit[],
  defenders: readonly Unit[],
  targets: readonly HexId[],
  probe: boolean,
  attMorale: number,
  defMorale: number,
  forces: Forces = {},
  defence: Forces = {},
): Differential {
  const { rules } = content;
  const uses = bracketUses(content, state, [...attackers, ...defenders]);
  const att = assign(content, uses, attackers, "offense", armorIn(content, defenders) > 0, targets, forces, state.clock.turn);
  const def = assign(content, uses, defenders, "defense", armorIn(content, attackers) > 0, targets, defence);
  // A probe goes with half of everything, unless somebody said with what (15.91).
  const half = probe && !forces.toe && (!forces.roles || forces.byRule === true);
  // Without water, units defend at half strength (52.51, 52.52); without ammunition for all, only a part fights (50.14).
  const water = new Map<string, number>();
  const watered = (p: Part, attacking: boolean) => {
    const key = `${p.u.id} ${p.e.type}`;
    let n = water.get(key);
    if (n === undefined) water.set(key, (n = waterFactor(content, state, p.u, p.e.type, attacking)));
    return n;
  };
  const inDefence = (p: Part) => watered(p, false) * armed(p.u);
  const inAttack = (p: Part) => watered(p, true) * armed(p.u);
  const attRawFull = att.reduce((n, p) => n + (p.role === "assault" ? p.n * p.rating * inAttack(p) : 0), 0);
  const attRaw = half ? Math.floor(attRawFull / 2) : attRawFull;
  const defRaw = def.reduce((n, p) => n + (p.role === "assault" ? p.n * p.rating * inDefence(p) : 0), 0);
  // With fewer than ten raw points on both sides the raw points are used as they are (11.33).
  const inRaw = attRaw < rules.rawPerActual && defRaw < rules.rawPerActual;
  const a = (inRaw ? attRaw : actual(content, attRaw)) - unsupportedPenalty(content, att, half ? 0.5 : 1, inRaw, inAttack);
  const b = (inRaw ? defRaw : actual(content, defRaw)) - unsupportedPenalty(content, def, 1, inRaw, inDefence);
  let diff = Math.max(0, a) - Math.max(0, b);
  // Two hexes attacked at once defend as one; what helps them most counts for both.
  const from = attackers.map((u) => u.hex);
  diff += Math.min(
    ...targets.map((h) => {
      const g = assaultGround(content, state, from, h);
      return g.terrain + g.works + g.hexside;
    }),
  );
  if (attackers[0]) {
    // Minefields favour the side that laid them (26.26).
    diff -= Math.max(...targets.map((h) => minefieldDefenceShift(content, state, attackers[0]!.side, from, h)));
    // Engineers help against a built fortification, not a city (23.24).
    if (targets.some((h) => builtFort(content, state, h)) && attackers.some((u) => !u.pinned && engineerBattalion(content, u, "any"))) diff += content.rules.construction?.engineerFortShift ?? 0;
  }
  // Weapons without any rating for defence, alone in a hex, are easy prey (15.54).
  const helpless = defenders.length > 0 && def.length > 0 && def.every((p) => (p.t.bracketedAssault ? p.rating : p.t.assaultDefense) <= 0);
  if (helpless) diff += HELPLESS_SHIFT;
  else if (attRaw >= defRaw * rules.superiority.ratio && defRaw > 0) diff += rules.superiority.shift;
  else if (defRaw >= attRaw * rules.superiority.ratio && attRaw > 0) diff -= rules.superiority.shift;
  // A probe commits less than half of every battalion, so each formation counts one size smaller (9.28, 15.53).
  const aSize = sizeInCombat(content, attackers, probe);
  // A headquarters without troops is the equivalent of no formation (9.12), so size favours nobody.
  const dSize = sizeInCombat(content, defenders.filter((u) => !bareHeadquarters(content, u)));
  diff += rules.sizeShifts[`${aSize}>${dSize}`] ?? -(rules.sizeShifts[`${dSize}>${aSize}`] ?? 0);
  diff += attMorale - defMorale;
  return { differential: diff, attRaw, defRaw, helpless, att, def };
}

/** Column of the close assault table for a differential. */
export function closeAssaultColumn(content: GameContent, diff: number): number {
  const cols = content.rules.closeAssault;
  let col = 0;
  for (let i = 0; i < cols.length; i++) if (diff >= cols[i]!.from) col = i;
  return col;
}

/** One thing that can absorb losses, and how many points each TOE of it absorbs. */
interface Absorber {
  readonly u: MUnit;
  readonly e: MElement;
  readonly worth: number;
  /** No more than these TOE points of the entry were in it. */
  readonly n?: number;
}

/**
 * Remove TOE points until they have absorbed at least this many points (14.43, 15.83): from the largest battalions,
 * and for the last one the cheapest that is enough. The side that takes them may choose for itself.
 */
function absorb(d: Draft, about: { readonly hex: HexId; readonly cause: Extract<Question, { ask: "losses" }>["cause"] }, all: readonly Absorber[], points: number, onLoss?: (x: Absorber) => void, quarter: readonly Absorber[] = []): LossRecord[] {
  const main = all.filter((x) => x.e.toe > 0 && x.worth > 0);
  const most = (x: Absorber) => Math.min(x.n ?? x.e.toe, x.e.toe);
  const total = main.reduce((n, x) => n + most(x) * x.worth, 0);
  // Units with ratings in parentheses only if the side wants it, for a quarter at most (15.17).
  const items = [...main, ...quarter.filter((x) => x.e.toe > 0 && x.worth > 0 && x.worth <= points / 4)];
  const can = items.map(most);
  const take = [...suggestLosses(main.map((x) => ({ toe: x.e.toe, can: most(x), worth: x.worth })), points), ...items.slice(main.length).map(() => 0)];
  // Something to choose only between different things, when not all of it is lost.
  const chosen =
    points > 1e-9 && total > points + 1e-9 && items.length > 1
      ? ask(d, items[0]!.u.side, {
          ask: "losses", hex: about.hex, cause: about.cause, points,
          items: items.map((x, i) => ({ unitId: x.u.id, at: x.u.elements.indexOf(x.e), toe: can[i]!, worth: x.worth, ...(i >= main.length ? { quarter: true as const } : {}) })),
          suggested: { ask: "losses", take },
        }).take
      : take;
  const out = new Map<string, number>();
  items.forEach((x, i) => {
    for (let k = 0; k < chosen[i]!; k++) {
      x.e.toe = Math.max(0, x.e.toe - 1);
      out.set(x.u.id, (out.get(x.u.id) ?? 0) + 1);
      onLoss?.(x);
    }
  });
  return [...out].map(([unitId, toe]) => ({ unitId, toe }));
}

function suggestLosses(items: readonly { toe: number; readonly can: number; readonly worth: number }[], points: number): number[] {
  const take = items.map(() => 0);
  let left = points;
  while (left > 1e-9) {
    const alive = items.map((x, i) => ({ ...x, i, toe: x.toe - take[i]! })).filter((x) => take[x.i]! < x.can);
    if (alive.length === 0) break;
    const enough = alive.filter((x) => x.worth >= left - 1e-9);
    const best = (enough.length > 0 ? enough : alive).reduce((a, b) => {
      if (enough.length > 0 && a.worth !== b.worth) return b.worth < a.worth ? b : a;
      return b.toe > a.toe ? b : a;
    });
    take[best.i]!++;
    left -= best.worth;
  }
  return take;
}

function joinLosses(...lists: readonly (readonly LossRecord[])[]): LossRecord[] {
  const out = new Map<string, number>();
  for (const l of lists) for (const x of l) out.set(x.unitId, (out.get(x.unitId) ?? 0) + x.toe);
  return [...out].map(([unitId, toe]) => ({ unitId, toe }));
}

const live = (p: Part) => ({ u: p.u as MUnit, e: p.e as MElement, n: p.n });

/** Anti-armor fire of one side at the armor of the other: `raw` points were counted before either side lost anything. */
function antiArmorFire(d: Draft, side: Side, raw: number, targets: readonly Part[], target: HexId, phasing: boolean, shift: number) {
  const { content } = d;
  const armored = targets.filter((p) => armorOf(content, p.u, p.e) > 0 && p.e.toe > 0);
  if (raw <= 0 || armored.length === 0) return;
  const table = content.rules.antiArmor;
  let col = raw < table.weakBelow ? 0 : Math.min(actual(content, raw), table.damage[0]!.length - 1);
  if (col === 0 && raw >= table.weakBelow) col = 1;
  col = Math.max(0, Math.min(table.damage[0]!.length - 1, col + shift));
  const thrown = twoDice(d);
  const roll = thrown.twoDigit;
  let row = 0;
  for (let i = 0; i < table.rows.length; i++) if (roll >= table.rows[i]!) row = i;
  if (phasing) row = Math.max(0, row - 1);
  const damage = table.damage[row]![col] ?? 0;
  // Self-propelled guns add their vulnerability (14.47); half-tracks with nothing better beside them count double (14.48).
  const onlyHalftracks = armored.every((p) => isFootElement(content, p.e));
  const worth = (p: Part) => (armorOf(content, p.u, p.e) + (isGun(p.t) ? (p.role === "antiArmor" ? ANTI_ARMOR_VULNERABILITY : p.t.vulnerability) : 0)) * (onlyHalftracks ? 2 : 1);
  const losses = absorb(d, { hex: target, cause: "antiArmor" }, armored.map((p) => ({ ...live(p), worth: worth(p) })), damage, ({ u, e }) => {
    // Tanks leave a wreck that can be recovered; other vehicles are gone (14.46, 14.51).
    if (content.elementTypes[e.type]?.kind === "tank") addWreck(d, { side: u.side, origin: u.side, hex: u.hex, unitId: u.id, type: e.type, toe: 1, destroyed: true });
    // A half-track goes with its men (14.48).
    else if (isFootElement(content, e as Element) && isMotorized(content, u as Unit)) loseTrucks(u, 1, true);
  });
  recordLosses(d, otherSide(side), losses, 0);
  d.events.push({ type: "AntiArmor", side, target, strength: raw, roll, damage, losses, dice: [tens("antiArmor", thrown, { side, got: damage })] });
}

interface AssaultLoss {
  readonly losses: LossRecord[];
  /** Each point lost, with the raw points it was worth. */
  readonly fallen: readonly { readonly type: string; readonly worth: number }[];
  /** Share of the TOE in the fight that was lost, in percent. */
  readonly share: number;
}

/**
 * Losses of one side in a close assault (15.83, 15.84). The percentage is taken once, of all the raw points in the
 * fight, and TOE points worth at least that much are removed, from each hex in proportion to what it put in. `share` is
 * the part of the strength that was committed: half in a probe. Guns that were Forward then lose half as many
 * vulnerability points; `overrun` brings everything in the hex into it.
 */
function assaultLosses(d: Draft, parts: readonly Part[], forwardGuns: readonly Part[], pct: number, opt: { roundUp: boolean; share: number; offense: boolean; overrun: boolean }): AssaultLoss {
  const { content } = d;
  const rated = (p: Part) => (opt.offense ? p.rating : p.t.bracketedAssault ? p.rating : p.t.assaultDefense);
  const inFight = parts.filter((p) => p.e.toe > 0 && (p.role === "assault" || (!opt.offense && (p.role === "pinned" || opt.overrun))));
  const strong = (p: Part) => Math.min(p.n, p.e.toe);
  const raw = inFight.reduce((n, p) => n + strong(p) * rated(p), 0) * opt.share;
  const points = opt.roundUp ? Math.ceil((raw * pct) / 100 - 1e-9) : Math.floor((raw * pct) / 100 + 1e-9);
  const before = inFight.reduce((n, p) => n + strong(p), 0) * opt.share;
  const fallen: { type: string; worth: number }[] = [];
  const count = ({ e, worth }: Absorber) => void fallen.push({ type: e.type, worth });
  const byHex = new Map<HexId, Part[]>();
  for (const p of inFight) byHex.set(p.u.hex, [...(byHex.get(p.u.hex) ?? []), p]);
  // Each hex its share, the largest remainders making up the whole.
  const shares = [...byHex].map(([hex, list]) => {
    const exact = raw > 0 ? (points * list.reduce((n, p) => n + strong(p) * rated(p), 0) * opt.share) / raw : 0;
    return { hex, list, whole: Math.floor(exact + 1e-9), rest: exact - Math.floor(exact + 1e-9) };
  });
  let spare = points - shares.reduce((n, x) => n + x.whole, 0);
  for (const x of [...shares].sort((a, b) => b.rest - a.rest || a.hex.localeCompare(b.hex))) if (spare > 0) [x.whole, spare] = [x.whole + 1, spare - 1];
  const beside = (hex: HexId) =>
    parts.filter((p) => p.u.hex === hex && !inFight.includes(p) && p.t.bracketedAssault && p.t.kind !== "hq").map((p) => ({ ...live(p), worth: opt.offense ? p.t.assaultOffense : p.t.assaultDefense }));
  const taken = shares.flatMap((x) => absorb(d, { hex: x.hex, cause: "assault" }, x.list.map((p) => ({ ...live(p), worth: rated(p) })), x.whole, count, beside(x.hex)));
  let guns: LossRecord[] = [];
  if (points > 0) {
    // Anti-aircraft guns are exempt (15.84b). A gun taking part in an offensive assault is twice as easy to lose (12.18).
    const exposed = forwardGuns.filter((p) => p.e.toe > 0 && p.t.vulnerability > 0 && p.t.kind !== "antiaircraft" && p.t.kind !== "hq");
    const worth = (p: Part) => (p.role === "antiArmor" ? ANTI_ARMOR_VULNERABILITY : opt.offense && p.role === "assault" ? Math.ceil(p.t.vulnerability / 2) : p.t.vulnerability);
    guns = absorb(d, { hex: exposed[0]?.u.hex ?? "", cause: "guns" }, exposed.map((p) => ({ ...live(p), worth: worth(p) })), Math.max(1, points * GUN_LOSS_SHARE), count);
  }
  const losses = joinLosses(taken, guns);
  const lost = losses.reduce((n, x) => n + x.toe, 0);
  return { losses, fallen, share: before > 0 ? (lost / before) * 100 : 0 };
}

/** The part of the points just lost that the enemy captured: the loser says which, counting in raw points and rounding up (15.85, 15.86). */
function handOver(d: Draft, from: Side, hex: HexId, fallen: AssaultLoss["fallen"], percent: number): { men: number; weapons: { type: string; toe: number }[] } {
  const { content } = d;
  const items: { type: string; toe: number; worth: number }[] = [];
  for (const x of fallen) {
    const same = items.find((i) => i.type === x.type && i.worth === x.worth);
    if (same) same.toe++;
    else items.push({ ...x, toe: 1 });
  }
  const points = Math.ceil((items.reduce((n, x) => n + x.toe * x.worth, 0) * percent) / 100 - 1e-9);
  // Left to itself a side gives up men sooner than weapons, and no more than it has to.
  const man = (type: string) => ["infantry", "machinegun", "engineer"].includes(content.elementTypes[type]?.kind ?? "");
  const take = items.map(() => 0);
  let left = points;
  for (const i of items.map((_, i) => i).sort((a, b) => Number(man(items[b]!.type)) - Number(man(items[a]!.type)) || a - b)) {
    while (left > 1e-9 && take[i]! < items[i]!.toe) {
      take[i]!++;
      left -= items[i]!.worth;
    }
  }
  const suggested = { ask: "handOver" as const, take };
  const chosen = points > 0 && percent < 100 && items.length > 1 ? ask(d, from, { ask: "handOver", hex, points, items, suggested }).take : take;
  const taken = items.map((x, i) => ({ type: x.type, toe: chosen[i]! })).filter((x) => x.toe > 0);
  return { men: taken.filter((x) => man(x.type)).reduce((n, x) => n + x.toe, 0), weapons: taken.filter((x) => isWeapon(content, x.type)) };
}

/** A unit that cannot go back as far as it must loses this share of its raw points instead (15.82). */
function standingLoss(d: Draft, u: MUnit, pct: number): LossRecord[] {
  const alone = defendsItself(d.content, u as Unit);
  const items = u.elements
    .map((e) => ({ u, e, t: elementType(d.content, e as Element) }))
    .filter((x) => x.e.toe > 0 && (alone || x.t.kind !== "hq") && x.t.assaultDefense > 0)
    .map((x) => ({ u, e: x.e, worth: x.t.assaultDefense }));
  const raw = items.reduce((n, x) => n + x.e.toe * x.worth, 0);
  return absorb(d, { hex: u.hex, cause: "standing" }, items, Math.floor((raw * pct) / 100 + 1e-9));
}

/** Units give up; their infantry becomes prisoners held by `to` in `captorHex` (28.11). */
export function surrender(d: Draft, units: MUnit[], to: Side, reason: string, captorHex: HexId, points: Mut<GameState["replacements"]> = []): string[] {
  const ids: string[] = [];
  // A headquarters on its own counts as one prisoner point (3.36).
  const alone = units.filter((u) => bareHeadquarters(d.content, u as Unit)).length;
  // Replacement points give up with the troops around them (17.52).
  const recruits = points.filter((r) => !isWeapon(d.content, r.type));
  const pows = infantryToe(d.content, units as Unit[]) + alone + recruits.filter((r) => ["infantry", "machinegun", "engineer"].includes(d.content.elementTypes[r.type]?.kind ?? "")).reduce((n, r) => n + r.toe, 0);
  takeEquipment(d, to, captorHex, units as Unit[]);
  if (points.length > 0) {
    takeWeapons(d, to, captorHex, points);
    for (const r of points) d.events.push({ type: "ReplacementsLost", id: r.id, side: r.side, hex: r.hex, toe: r.toe });
    d.s.replacements = d.s.replacements.filter((r) => !points.some((x) => x.id === r.id));
  }
  for (const u of units) {
    const toe = combatToe(d.content, u as Unit);
    d.s.totals[u.side].toeLost += toe;
    d.s.totals[u.side].prisoners += toe || 1;
    ids.push(u.id);
    eliminate(d, u, reason);
  }
  takePrisoners(d, to, captorHex, pows);
  return ids;
}

/**
 * Where a unit can go that has to fall back, by hexes gained on the enemy, with the way there; it may also stay (15.82).
 * Every step leads farther from him or at least not nearer.
 */
function retreatWays(content: GameContent, state: GameState, u: Unit, hexes: number, attackers: readonly HexId[], acrossMarsh = false): Map<HexId, { path: HexId[]; gained: number; cost: number }> {
  const zoc = zocMap(content, state, otherSide(u.side));
  const friends = friendlyCombatHexes(content, state, u.side);
  const enemies = new Set(Object.values(state.units).filter((o) => o.side !== u.side && !o.raider).map((o) => o.hex));
  // Replacement points hold their hex as well (20.42).
  for (const h of pointHexes(content, state, otherSide(u.side))) enemies.add(h);
  const own = moverOf(content, u);
  const cls: Mover = acrossMarsh ? { ...(typeof own === "string" ? { cls: "vehicle" as const } : own), marsh: true } : own;
  const crowded = crowdedRoads(content, state, u);
  const away = (h: HexId) => attackers.reduce((n, a) => Math.min(n, hexDistance(a, h)), Infinity);
  const start = away(u.hex);
  const out = new Map([[u.hex, { path: [u.hex], gained: 0, cost: 0 }]]);
  let edge = [u.hex];
  for (let i = 0; i < hexes; i++) {
    const next: HexId[] = [];
    for (const at of edge) {
      const from = out.get(at)!;
      for (const n of neighbourIds(at)) {
        if (enemies.has(n) || (zoc.has(n) && !friends.has(n)) || away(n) < away(at)) continue;
        const step = stepCost(content, cls, at, n, state, crowded(n));
        if (step === null || !fitsStack(content, state, u, n)) continue;
        const known = out.get(n);
        if (known && (known.path.length <= from.path.length || known.cost <= from.cost + step)) continue;
        out.set(n, { path: [...from.path, n], gained: Math.max(0, away(n) - start), cost: from.cost + step });
        next.push(n);
      }
    }
    edge = next;
  }
  return out;
}

/** Move a unit back up to `hexes` hexes; returns how many it did not take. In a major city it may stay for nothing. */
function forcedRetreat(d: Draft, u: MUnit, hexes: number, attackers: readonly HexId[], city: boolean): number {
  const { content } = d;
  const state = d.s as GameState;
  // Back aboard is retreat enough (27.77).
  if (embark(d, u)) return 0;
  const visited: HexId[] = [u.hex];
  if (!city)
    while (visited.length <= hexes) {
      const to = retreatStep(content, state, u as Unit, visited[visited.length - 1]!, [...visited, ...attackers]);
      if (!to) break;
      visited.push(to);
    }
  const missing = (way: { readonly path: readonly HexId[]; readonly gained: number }) =>
    way.path.length === visited.length && way.path[way.path.length - 1] === visited[visited.length - 1] ? hexes + 1 - visited.length : hexes - way.gained;
  const ways = retreatWays(content, state, u as Unit, hexes, attackers);
  const own = visited[visited.length - 1]!;
  // Without another way out the owner may leave the vehicles in a salt marsh and save the men (8.44, 53.31).
  const swamped = new Map<HexId, HexId>();
  if (d.s.asks?.[u.side]?.includes("retreat") && missing({ path: visited, gained: visited.length - 1 }) > 0 && moverOf(content, u as Unit) !== "foot" && infantryToe(content, [u as Unit]) > 0)
    for (const [h, way] of retreatWays(content, state, u as Unit, hexes, attackers, true)) {
      const at = ways.has(h) ? null : strandedAt(content, state, u as Unit, way.path);
      if (!at) continue;
      ways.set(h, way);
      swamped.set(h, at);
    }
  if (!ways.has(own) || ways.get(own)!.gained < visited.length - 1) ways.set(own, { path: visited, gained: visited.length - 1, cost: 0 });
  // In or behind a major city the rest of the retreat may be ignored (15.82).
  const safe = (h: HexId) => mapIndex(content).hexes.get(h)?.place?.majorCity === true;
  const cost = content.rules.retreat.lossPerHexNotTaken;
  const extra = (h: HexId) => (safe(h) ? 0 : Math.max(0, missing(ways.get(h)!)) * cost);
  const { to } = ask(d, u.side, {
    ask: "fallBack", unitId: u.id, hexes,
    options: [...ways.keys()].map((h) => ({ to: h, extraPct: extra(h), ...(swamped.has(h) ? { abandons: true as const } : {}) })).sort((a, b) => a.extraPct - b.extraPct || a.to.localeCompare(b.to)),
    suggested: { ask: "fallBack", to: own },
  });
  const { path } = ways.get(to)!;
  const swamp = swamped.get(to);
  const crowded = crowdedRoads(content, state, u as Unit);
  for (let i = 1; i < path.length; i++) {
    // Going back costs CP like any other way (8.12, 15.82).
    spendCp(d, u, stepCost(content, moverOf(content, u as Unit), path[i - 1]!, path[i]!, d.s as GameState, crowded(path[i]!)) ?? (swamp && path[i] === swamp ? mapIndex(content).hexes.get(swamp)?.terrain.cost.vehicle : 0) ?? 0);
    u.hex = path[i]!;
    if (u.hex === swamp) abandonVehicles(d, u, swamp);
  }
  if (path.length > 1) noteRoad(content, d.s as GameState, u, u as Unit, path[path.length - 2]!, to);
  return extra(to) / cost;
}

/**
 * Who fires at tanks, who joins the close assault and who is held back, if the side decides that itself: after the
 * barrage and any retreat before assault, so what the orders said is only a suggestion.
 */
function chooseForces(d: Draft, order: AssaultOrder, units: readonly Unit[], attacking: boolean, enemyArmor: boolean, forces: Forces): Forces {
  const { content } = d;
  const side = units[0]?.side;
  if (!side || !d.s.asks?.[side]?.includes("assignment")) return forces;
  const targets = assaulted(order);
  const uses = bracketUses(content, d.s as GameState, units);
  const parts = assign(content, uses, units, attacking ? "offense" : "defense", enemyArmor, targets, forces);
  const rows: Extract<Question, { ask: "assignment" }>["rows"][number][] = [];
  const antiArmor: number[] = [];
  const assault: number[] = [];
  for (const u of units) {
    const use = uses.get(u.hex) ?? bracketUse(content, [u]);
    const barred = attacking && vehiclesBarred(content, u.hex, targets);
    u.elements.forEach((e, at) => {
      const own = parts.filter((p) => p.e === e);
      const p = own[0];
      if (!p || own.some((x) => x.role === "pinned")) return;
      const toe = Math.min(e.toe, forces.toe?.[u.id]?.[at] ?? e.toe);
      const fires = p.t.antiArmor > 0 && (!p.t.bracketedAntiArmor || use.antiArmor);
      const charges = !(barred && !(isFootElement(content, e) || p.t.kind === "hq")) && (!p.t.bracketedAssault || p.rating > 0);
      if (toe <= 0 || (!fires && !charges)) return;
      const sum = (r: Role) => own.reduce((n, x) => n + (x.role === r ? x.n : 0), 0);
      rows.push({ unitId: u.id, at, toe, antiArmor: fires ? p.t.antiArmor : 0, assault: charges, rating: p.rating });
      antiArmor.push(sum("antiArmor"));
      assault.push(sum("assault"));
    });
  }
  // One battalion with one thing it can do leaves nothing to decide, unless it could stay out of it.
  if (rows.length === 0) return forces;
  const question = { ask: "assignment", target: order.target, attacking, enemyArmor, rows, suggested: { ask: "assignment", antiArmor, assault } } as const;
  const answer = ask(d, side, question);
  if (answer === question.suggested) return forces;
  const roles = new Map(units.map((u) => [u.id, u.elements.map(() => ({ antiArmor: 0, assault: 0 }))]));
  rows.forEach((r, i) => (roles.get(r.unitId)![r.at] = { antiArmor: answer.antiArmor[i]!, assault: answer.assault[i]! }));
  return { ...forces, roles };
}

/** TOE points of one entry in an assault: all of them, and how many go, here or into another assault. */
export interface Committed {
  readonly toe: number;
  readonly goes: number;
  /** Guns that stay Back, and weapons with a rating in parentheses only, are not troops held back: they count if they go. */
  readonly optional: boolean;
}

/** Whether a weapon counts among the points an assault could have sent only when it goes (12.16, 15.13, 15.17). */
export const optionalInAssault = (t: ElementType): boolean => isGun(t) || t.bracketedAssault === true;

/** With less than half of the points that could go sent in, an assault is a probe (15.25, 15.91). */
export function sentIn(list: readonly Committed[]): { readonly going: number; readonly able: number; readonly probe: boolean } {
  const guns = list.every((x) => x.optional);
  const able = list.reduce((n, x) => n + (x.optional && !guns ? x.goes : x.toe), 0);
  const going = list.reduce((n, x) => n + x.goes, 0);
  return { going, able, probe: going < able / 2 };
}

/** Resolves one assault; returns its differential before morale if there was a fight, minus infinity if nobody could attack. */
function resolveAssault(d: Draft, order: AssaultOrder, side: Side, elsewhere: (id: string, at: number) => number = () => 0): number | undefined {
  const { content } = d;
  const targets = assaulted(order);
  const { rules } = content;
  const defenderSide = otherSide(side);
  let attackers = order.units
    .map((id) => d.s.units[id])
    .filter((u): u is MUnit => !!u && !u.pinned && targets.every((h) => hexDistance(u.hex, h) === 1) && canFight(content, u as Unit));
  let defenders = targets.flatMap((h) => defendersAt(content, d.s as GameState, h, defenderSide)) as MUnit[];
  // Nothing there but headquarters that defend themselves with their ratings in parentheses (15.17, 15.18).
  const onlyHq = defenders.length > 0 && defenders.every((u) => bareHeadquarters(content, u as Unit));
  if (attackers.length === 0) return -Infinity;
  // Everybody fell back before the assault: that earns the attackers nothing (6.24).
  if (defenders.length === 0) return;
  // Ammunition. Attackers without it drop out; defenders without it give up.
  const defendersArmored = armorIn(content, defenders as Unit[]) > 0;
  const attackersArmored = armorIn(content, attackers as Unit[]) > 0;
  // Both sides say who fires at tanks and who assaults before either knows what the other does (14.26, 15.14).
  // Nor does either know for sure whether the other has any armor (14.23).
  const expectAtTarget = targets.some((h) => seemsArmored(content, d.s as GameState, side, h));
  const expectFrom = [...new Set(attackers.map((u) => u.hex))].some((h) => seemsArmored(content, d.s as GameState, defenderSide, h));
  let forces = chooseForces(d, order, attackers as Unit[], true, expectAtTarget, { antiArmor: order.antiArmor, toe: order.toe });
  let defence = chooseForces(d, order, defenders as Unit[], false, expectFrom, {});
  const inFight = (u: MUnit, f: Forces): Unit => {
    const roles = f.roles?.get(u.id);
    const sent = f.toe?.[u.id];
    return roles || sent ? ({ ...u, elements: u.elements.map((e, i) => ({ ...e, toe: Math.min(e.toe, roles ? roles[i]!.antiArmor + roles[i]!.assault : sent![i]!) })) } as Unit) : (u as Unit);
  };
  const withheld = (u: MUnit, f: Forces) => (f.roles?.has(u.id) || !!f.toe?.[u.id]) && combatToe(content, inFight(u, f)) <= 0;
  attackers = attackers.filter((u) => !withheld(u, forces));
  if (attackers.length === 0) return -Infinity;
  const portions = (units: readonly MUnit[], armor: boolean, f: Forces) =>
    shareAmmo(content, d.s as GameState, new Map(units.filter((u) => u.log).map((u) => [u.id, ammoFor(content, inFight(u, f), "assault", armor)])));
  const attPortions = portions(attackers, defendersArmored, forces);
  attackers = attackers.filter((u) => {
    const ok = payAmmo(d, u, battalionEquivalents(content, inFight(u, forces)) * rules.ammo.assaultAttack, "assault", order.target, defendersArmored, { hex: attPortions.get(u.id) }, inFight(u, forces));
    u.outOfAmmo = !ok;
    return ok;
  });
  if (attackers.length === 0) return -Infinity;
  const fromHexes = new Set(attackers.map((u) => u.hex));
  // A side that has assaulted may not patrol this Stage (16.21).
  if (!d.s.stageCombat.assaulted.includes(side)) d.s.stageCombat.assaulted.push(side);
  for (const u of attackers) {
    u.stageAssaults += 1;
    reserveDisorganization(u);
  }
  const defPortions = portions(defenders, attackersArmored, defence);
  for (const u of defenders) {
    u.holdUntilAssaulted = false;
    // Only what it has now counts: a shortage earlier on is over once it is resupplied (15.15, 50.12).
    // Troops held back spend nothing, and do not give up for want of it.
    u.outOfAmmo = !withheld(u, defence) && !payAmmo(d, u, battalionEquivalents(content, inFight(u, defence)) * rules.ammo.assaultDefend, "assault", u.hex, attackersArmored, { hex: defPortions.get(u.id) }, inFight(u, defence));
  }
  // In the Logistics Game each unit without ammunition surrenders on its own (50.12). With abstract supply the hex gives
  // up only when all its defenders are out; else those without take no part, but share the losses (15.15).
  const broken = (u: MUnit) => u.cohesion <= rules.cohesion.surrenderWhenAssaulted;
  const allOut = defenders.filter((u) => !broken(u)).every((u) => u.outOfAmmo);
  const giveUp = defenders.filter((u) => broken(u) || (u.outOfAmmo && (!!u.log || allOut)));
  const surrendered = giveUp.length > 0 ? surrender(d, giveUp, side, "surrendered when assaulted", attackers[0]!.hex) : [];
  defenders = defenders.filter((u) => !surrendered.includes(u.id));
  // Vehicles and trucks that spend CP need their water for the Stage (52.42).
  for (const u of [...attackers, ...defenders]) if (u.log) waterVehicles(d, u);

  // Troops the barrage has pinned, and vehicles the ground keeps out, could not go: they are not held back.
  const committed = attackers.flatMap((u) => {
    const barred = vehiclesBarred(content, u.hex, targets);
    return u.elements.flatMap((e, i): Committed[] => {
      const t = elementType(content, e);
      if (e.toe <= 0 || t.kind === "hq" || e.pinned || e.airPinned || (barred && !isFootElement(content, e)) || idleHqTanks(content, u as Unit, e)) return [];
      const role = forces.roles?.get(u.id)?.[i];
      const goes = role ? role.antiArmor + role.assault : (forces.toe?.[u.id]?.[i] ?? e.toe);
      return [{ toe: e.toe, goes: Math.min(e.toe, goes + elsewhere(u.id, i)), optional: optionalInAssault(t) }];
    });
  });
  const probe = order.probe === true || sentIn(committed).probe;
  if (defenders.length > 0) {
    // Anti-armor fire, both ways at once. Nothing can fire, or be fired at, across some hexsides (14.34).
    const over = (hex: HexId, target: HexId): number | null => {
      const c = crossing(content, hex, target);
      if (!c) return 0;
      const link = linkAt(content, (d.s as GameState).works, hex, target);
      return c.antiArmorOnlyByRoad && !link?.road && !link?.track ? null : c.antiArmorShift;
    };
    const across = (hex: HexId): number | null => {
      const open = targets.map((h) => over(hex, h)).filter((n): n is number => n !== null);
      return open.length > 0 ? Math.min(...open) : null;
    };
    const uses = bracketUses(content, d.s as GameState, [...attackers, ...defenders] as Unit[]);
    forces = surprised(content, uses, attackers as Unit[], "offense", targets, forces, expectAtTarget, defendersArmored, d.s.clock.turn);
    defence = surprised(content, uses, defenders as Unit[], "defense", targets, defence, expectFrom, attackersArmored, d.s.clock.turn);
    const att = assign(content, uses, attackers as Unit[], "offense", defendersArmored, targets, forces, d.s.clock.turn).filter((p) => across(p.u.hex) !== null);
    const def = assign(content, uses, defenders.filter((u) => !u.outOfAmmo) as Unit[], "defense", attackersArmored, targets, defence);
    const points = (parts: readonly Part[]) => parts.reduce((n, p) => n + (p.role === "antiArmor" ? p.n * antiArmorOf(p.t, d.s.clock.turn) * armed(p.u) : 0), 0);
    const committed = (parts: readonly Part[]) => parts.filter((p) => p.role === "antiArmor" || p.role === "assault");
    // The best of terrain and works counts, the hexside comes on top (14.33); the worst hexside goes for all.
    const ground = Math.min(...targets.flatMap((h) => [mapIndex(content).hexes.get(h)?.terrain.antiArmorShift ?? 0, fortShift(content, d.s as GameState, h, 1)]));
    const sideShift = Math.min(0, ...att.filter((p) => p.role === "antiArmor").map((p) => across(p.u.hex) ?? 0));
    const mineShift = Math.max(...targets.map((h) => minefieldDefenceShift(content, d.s as GameState, side, attackers.map((u) => u.hex), h)));
    const [fire, reply] = [points(att), points(def)];
    const [hitDef, hitAtt] = [committed(def), committed(att)];
    antiArmorFire(d, side, fire, hitDef, order.target, true, ground + sideShift - mineShift);
    antiArmorFire(d, defenderSide, reply, hitAtt, order.target, false, mineShift);
    // Anti-armor fire, then the close assault itself, gives away dummy tanks (16.46).
    for (const h of targets) dummyTanksExposed(d, h, false);
  }
  for (const h of targets) dummyTanksExposed(d, h, true);
  removeDestroyed(d, "destroyed by anti-armor fire");
  attackers = attackers.filter((u) => d.s.units[u.id] && combatToe(content, u as Unit) > 0);
  defenders = defenders.filter((u) => d.s.units[u.id] && (onlyHq || combatToe(content, u as Unit) > 0));
  if (attackers.length === 0) return;
  // Defenders without ammunition, or pinned, only share the losses (15.12, 15.15); left on their own the first give up.
  const fighting = defenders.filter((u) => !u.outOfAmmo && !u.pinned && !withheld(u, defence));
  if (defenders.length > 0 && defenders.every((u) => u.outOfAmmo)) {
    surrendered.push(...surrender(d, defenders, side, "surrendered when assaulted", attackers[0]!.hex));
    defenders = [];
  }

  // Tanks were fired at and nobody goes in: there is no close assault (15.29), and it does not meet the duty to attack.
  if (forces.roles && !attackers.some((u) => forces.roles!.get(u.id)?.some((r, i) => r.assault > 0 && (u.elements[i]?.toe ?? 0) > 0))) {
    chargeCombat(d, side, [...fromHexes], rules.combatCp.assault);
    chargeCombat(d, defenderSide, targets, rules.combatCp.defend);
    return -Infinity;
  }

  let retreat = 0;
  let basic: number | undefined;
  let engaged = false;
  let undefended = false;
  let attackerLossPct = 0;
  let defenderLossPct = 0;
  let attackerLosses: LossRecord[] = [];
  let defenderLosses: LossRecord[] = [];
  const prisoners: Record<Side, number> = { axis: 0, commonwealth: 0 };
  let differential = 0;
  let column = 0;
  let attackerRoll = 0;
  let defenderRoll = 0;
  const dice: DiceThrow[] = [];
  if (defenders.length > 0 && fighting.length === 0) {
    // Nobody left to defend: they run, as if they had lost heavily (15.29).
    undefended = true;
    retreat = NO_DEFENCE.hexes;
    for (const u of defenders) u.cohesion -= NO_DEFENCE.cohesion;
  } else if (defenders.length > 0) {
    const pre = assaultDifferential(content, d.s as GameState, attackers as Unit[], fighting as Unit[], targets, probe, 0, 0, forces, defence);
    basic = pre.differential;
    const st = d.s as GameState;
    const am = moraleRoll(d, groupMorale(content, attackers as Unit[]), pre.attRaw, pre.defRaw, rommelMorale(content, st, side, attackers.map((u) => u.hex)), side, dice);
    const dm = moraleRoll(d, groupMorale(content, fighting as Unit[]), pre.defRaw, pre.attRaw, rommelMorale(content, st, defenderSide, targets), defenderSide, dice);
    if (am === "S" && dm === "S") {
      // Both sides break: no assault, both stay locked together (17.25).
      engaged = true;
    } else if (dm === "S") {
      surrendered.push(...surrender(d, defenders, side, "surrendered: morale broke", attackers[0]!.hex));
      defenders = [];
    } else if (am === "S") {
      // The attackers give themselves up to the defenders (17.25).
      surrendered.push(...surrender(d, attackers, defenderSide, "surrendered: morale broke", order.target));
      attackers = [];
    } else {
      const attMorale = am;
      const res = assaultDifferential(content, d.s as GameState, attackers as Unit[], fighting as Unit[], targets, probe, attMorale, dm, forces, defence);
      differential = res.differential;
      column = closeAssaultColumn(content, differential);
      const col = rules.closeAssault[column]!;
      const ar = twoDice(d);
      const dr = twoDice(d);
      attackerRoll = ar.twoDigit;
      defenderRoll = dr.twoDigit;
      attackerLossPct = band(col.attackerLoss, ar.twoDigit) ?? 0;
      defenderLossPct = band(col.defenderLoss, dr.twoDigit) ?? 0;
      engaged = !probe && col.attackerEngaged.includes(ar.sum);
      const attCaptured = col.attackerCaptured.includes(ar.sum);
      const defCaptured = col.defenderCaptured.includes(dr.sum);
      retreat = 0;
      col.defenderRetreat.forEach((sums, i) => {
        if (sums.includes(dr.sum)) retreat = i + 1;
      });
      // At three to one the attacker shrugs off its first losses, and takes what is left on any real result (15.18).
      const bracketed = onlyHq || defenders.every((u) => onlyBrackets(content, u as Unit));
      const swamped = bracketed && res.attRaw >= res.defRaw * PARENTHESES_ODDS;
      if (swamped) attackerLossPct = Math.max(0, attackerLossPct - PARENTHESES_LOSS);
      if (res.helpless) attackerLossPct = 0;
      const onlyRecce = attackers.every((u) => u.elements.every((e) => e.toe <= 0 || ["recce", "hq"].includes(elementType(content, e as Element).kind)));
      if (probe && onlyRecce) attackerLossPct = Math.max(0, attackerLossPct - RECCE_PROBE_SPARED);
      const overrun = differential >= rules.overrunDifferential;
      // Everything in the hex shares the losses, pinned or out of ammunition or not.
      const uses = bracketUses(content, st, [...attackers, ...defenders] as Unit[]);
      const defParts = [...res.def, ...assign(content, uses, defenders.filter((u) => !fighting.includes(u)) as Unit[], "defense", false, targets).map((p) => ({ ...p, role: "pinned" as const }))];
      const attHexes = new Set(attackers.map((u) => u.hex));
      const behind = Object.values(d.s.units).filter((u) => u.side === side && attHexes.has(u.hex) && !attackers.includes(u)) as Unit[];
      const attGuns = [...res.att, ...assign(content, uses, behind, "offense", false, targets).map((p) => ({ ...p, role: "held" as const }))];
      // All the guns of a battalion stand together: with one kind Forward they all are (12.11).
      const battalion = (p: Part) => `${p.u.id}|${p.e.group ?? (p.e.addOn ? `+${p.u.elements.indexOf(p.e)}` : "")}`;
      const inFront = (p: Part) => !!p.e.forward || p.role === "antiArmor" || (p.role === "assault" && p.rating > 0);
      const forwardGuns = new Set([...defParts, ...attGuns].filter((p) => isGun(p.t) && p.e.toe > 0 && inFront(p)).map(battalion));
      const exposed = (p: Part) => inFront(p) || (isGun(p.t) && forwardGuns.has(battalion(p)));
      const lostA = assaultLosses(d, res.att, attGuns.filter(exposed), attackerLossPct, { roundUp: true, share: probe && !forces.toe && (!forces.roles || forces.byRule) ? 0.5 : 1, offense: true, overrun: false });
      const lostD = assaultLosses(d, defParts, overrun ? defParts : defParts.filter(exposed), defenderLossPct, { roundUp: overrun, share: 1, offense: false, overrun });
      attackerLosses = lostA.losses;
      defenderLosses = lostD.losses;
      dice.push(tens("assaultAttacker", ar, { side, got: attackerLossPct }), tens("assaultDefender", dr, { side: defenderSide, got: defenderLossPct }));
      const taken = (from: Side, { fallen }: AssaultLoss) => {
        const roll = die(d);
        const percent = rules.prisoners[roll - 1] ?? 0;
        // The throw belongs to the side that takes them.
        dice.push(one("prisoners", roll, { side: otherSide(from), got: percent }));
        return handOver(d, from, from === side ? attackers[0]!.hex : order.target, fallen, percent);
      };
      const ofAttacker = attCaptured ? taken(side, lostA) : null;
      const ofDefender = defCaptured ? taken(defenderSide, lostD) : null;
      prisoners[side] = ofAttacker?.men ?? 0;
      prisoners[defenderSide] = ofDefender?.men ?? 0;
      recordLosses(d, side, attackerLosses, prisoners[side]);
      // Captured men become prisoner points of the other side, where its troops stand (28.11).
      takePrisoners(d, defenderSide, order.target, prisoners[side]);
      takePrisoners(d, side, attackers[0]!.hex, prisoners[defenderSide]);
      if (ofAttacker) takeWeapons(d, defenderSide, order.target, ofAttacker.weapons);
      if (ofDefender) takeWeapons(d, side, attackers[0]!.hex, ofDefender.weapons);
      recordLosses(d, defenderSide, defenderLosses, prisoners[defenderSide]);
      // Heavy losses are counted in TOE points of those in the fight (15.87).
      if (lostA.share >= rules.cohesion.heavyLossShare) for (const u of attackers) u.cohesion -= rules.cohesion.heavyLossPoints;
      if (lostD.share >= rules.cohesion.heavyLossShare) for (const u of defenders) u.cohesion -= rules.cohesion.heavyLossPoints;
      if (onlyHq) {
        const fallen = defenders.filter((u) => u.elements.every((e) => e.toe <= 0));
        for (const u of fallen) eliminate(d, u, "destroyed in close assault");
        defenders = defenders.filter((u) => !fallen.includes(u));
      }
      if (swamped && defenderLossPct >= PARENTHESES_LOSS && attackers.some((u) => combatToe(content, u as Unit) > 0)) {
        const left = defenders.filter((u) => onlyHq || combatToe(content, u as Unit) > 0);
        surrendered.push(...surrender(d, left, side, "overrun and captured", attackers[0]!.hex));
        defenders = defenders.filter((u) => !left.includes(u));
      }
    }
  }
  // Combat costs CP on both sides, all units in the hexes (11.25); a hopeless attack asks little of the defence, a hopeless probe nothing (11.27, 15.96).
  const hopeless = !undefended && differential <= rules.combatCp.hopelessDifferential;
  chargeCombat(d, side, [...fromHexes], probe ? rules.combatCp.probe : rules.combatCp.assault);
  chargeCombat(d, defenderSide, targets, probe ? (hopeless ? 0 : rules.combatCp.defendProbe) : hopeless ? rules.combatCp.defendHopeless : rules.combatCp.defend);
  // A retreat breaks the fight off (15.74).
  if (retreat > 0) engaged = false;
  if (engaged) for (const u of [...attackers, ...defenders]) u.engaged = true;

  d.events.push({
    type: "CloseAssault",
    attacker: side,
    target: order.target,
    ...(order.also ? { also: order.also } : {}),
    differential,
    column: rules.closeAssault[column]?.from ?? 0,
    probe,
    attackerRoll,
    defenderRoll,
    attackerLossPct,
    defenderLossPct,
    attackerLosses,
    defenderLosses,
    prisoners,
    retreat,
    engaged,
    surrendered,
    ...(undefended ? { undefended } : {}),
    dice,
  });
  removeDestroyed(d, "destroyed in close assault");
  // Headquarters standing with the defenders go back with them (15.82).
  defenders = Object.values(d.s.units).filter((u) => defenders.includes(u) || (u.side === defenderSide && targets.includes(u.hex) && bareHeadquarters(content, u as Unit)));
  // Retreat after combat; who holds a major city need not go (15.82).
  if (retreat > 0) {
    const from = attackers.map((u) => u.hex);
    for (const u of defenders) {
      const start = u.hex;
      const city = mapIndex(content).hexes.get(start)?.place?.majorCity === true;
      const short = forcedRetreat(d, u, retreat, from, city);
      if (city && u.hex === start) continue;
      let extra = 0;
      if (short > 0) {
        extra = short * rules.retreat.lossPerHexNotTaken;
        const l = standingLoss(d, u, extra);
        recordLosses(d, u.side, l, 0);
      }
      u.engaged = false;
      d.events.push({ type: "Retreated", unitId: u.id, from: start, to: u.hex, extraLossPct: extra });
      moveBreakdown(d, u, hexLine(start, u.hex));
    }
    removeDestroyed(d, "destroyed in the retreat");
  }
  captureHeadquarters(d, side);
  captureLoneConvoys(d, side);
  const stillThere = targets.some((h) => defendersAt(content, d.s as GameState, h, defenderSide).length > 0);
  if (!stillThere) for (const u of attackers) if (d.s.units[u.id]) u.cohesion = Math.min(rules.cohesion.max, u.cohesion + rules.cohesion.vacateGain);
  return basic;
}

/** Pins, gun positions and the CP already paid last for one Combat Segment (12.12, 12.44, 11.24). */
export function clearPins(d: Draft) {
  for (const u of Object.values(d.s.units)) {
    u.pinned = false;
    delete u.combatCp;
    for (const e of u.elements) {
      delete e.pinned;
      delete e.forward;
    }
  }
}

/** Barrages, then (after any retreat before assault) the assaults are resolved by resolveAssaults. */
export function resolveBarragePhase(d: Draft, orders: CombatOrders): CombatOrders {
  clearPins(d);
  // Whom the guns hold off is settled by what they fire (10.34).
  const state = d.s as GameState;
  const heldOff = zocObligations(d.content, state, orders.side)
    .filter((o) => holdingOff(d.content, state, orders.barrages.filter((b) => b.target === o.hex).flatMap((b) => b.units)) >= Math.max(o.holdOff, 1e-6))
    .map((o) => o.hex);
  resolveBarrages(d, orders);
  return { ...orders, heldOff };
}

export function resolveAssaults(d: Draft, orders: CombatOrders) {
  // A probe at worse odds than this does not count as an attack (10.31).
  const feeble = new Set<HexId>();
  for (const a of orders.assaults) {
    // What a unit sends into its other assaults this segment (15.16).
    const elsewhere = (id: string, at: number) => orders.assaults.reduce((n, o) => n + (o !== a ? (o.toe?.[id]?.[at] ?? 0) : 0), 0);
    const basic = resolveAssault(d, a, orders.side, elsewhere);
    if (basic === -Infinity || (a.probe && basic !== undefined && basic < PROBE_COUNTS_FROM)) for (const h of assaulted(a)) feeble.add(h);
  }
  for (const u of Object.values(d.s.units)) if (u.ammoShare !== undefined) delete u.ammoShare;
  enforceZocObligations(d, orders, feeble);
}

/** The basic differential from which a probe satisfies the duty to attack (10.31). */
export const PROBE_COUNTS_FROM = -4;

/**
 * The way back for a unit that does not attack an enemy next to it (10.36): so many hexes, ending that far from him,
 * clear of the other zones of control. Null when there is none, and the unit has to give itself up.
 */
export function wayBack(content: GameContent, state: GameState, u: Unit, from: HexId, steps = content.rules.unmetZoc.retreatHexes): HexId[] | null {
  const zoc = zocMap(content, state, otherSide(u.side));
  const friends = friendlyCombatHexes(content, state, u.side);
  const enemies = new Set(Object.values(state.units).filter((o) => o.side !== u.side && !o.raider).map((o) => o.hex));
  // Enemy replacement points that defend themselves hold their hex too (20.42).
  for (const h of pointHexes(content, state, otherSide(u.side))) enemies.add(h);
  const cls = moverOf(content, u);
  // A road full of friends does not carry vehicles past them: they go around, where the ground lets them (9.33).
  const crowded = crowdedRoads(content, state, u);
  const forbidden = forbiddenFor(content, u.side);
  let paths: { path: HexId[]; cost: number }[] = [{ path: [u.hex], cost: 0 }];
  for (let i = 0; i < steps; i++) {
    const next = new Map<HexId, { path: HexId[]; cost: number }>();
    for (const p of paths) {
      const at = p.path[p.path.length - 1]!;
      for (const n of neighbourIds(at)) {
        // No doubling back: every step leads away from him or at least not nearer.
        if (p.path.includes(n) || forbidden(n) || enemies.has(n) || hexDistance(n, from) < hexDistance(at, from)) continue;
        if (zoc.has(n) && !friends.has(n)) continue;
        const step = stepCost(content, cls, at, n, state, crowded(n));
        // Full stacks of his own may be passed; only where he stops there must be room (9.32). A retreat forced by an assault is stricter (9.35).
        if (step === null || (i === steps - 1 && !fitsStack(content, state, u, n))) continue;
        const cost = p.cost + step;
        if (cost < (next.get(n)?.cost ?? Infinity)) next.set(n, { path: [...p.path, n], cost });
      }
    }
    paths = [...next.values()];
  }
  const far = paths.filter((p) => hexDistance(p.path[p.path.length - 1]!, from) >= steps);
  far.sort((a, b) => a.cost - b.cost || a.path.join().localeCompare(b.path.join()));
  return far[0]?.path ?? null;
}

/** The ground keeps the unit from attacking that enemy at all: vehicles below an escarpment or before a salt marsh, with no infantry to send (15.34). */
export function groundForbids(content: GameContent, u: Unit, hex: HexId): boolean {
  return vehiclesBarred(content, u.hex, [hex]) && !u.elements.some((e) => e.toe > 0 && isFootElement(content, e));
}

/** Units left in an enemy zone without attacking its source fall back and lose cohesion; those that cannot, surrender (10.36). */
function enforceZocObligations(d: Draft, orders: CombatOrders, feeble: ReadonlySet<HexId>) {
  const { content } = d;
  // What the guns could throw before the fight counts, whatever they have lost since.
  const attacked = new Set<HexId>(orders.assaults.flatMap(assaulted).filter((h) => !feeble.has(h)));
  for (const h of orders.heldOff ?? []) attacked.add(h);
  // However many enemy hexes a unit leaves unattacked, it falls back and pays once (10.36).
  const done = new Set<string>();
  const unmet = zocObligations(content, d.s as GameState, orders.side).filter((ob) => !attacked.has(ob.hex));
  for (const ob of unmet) {
    for (const id of ob.units) {
      const u = d.s.units[id];
      if (!u || unitCpa(content, u as Unit) === 0 || u.holdUntilAssaulted || u.held || done.has(id)) continue;
      // One that could not have attacked him goes back a single hex, at no other cost (15.34), unless it left another alone.
      const excused = groundForbids(content, u as Unit, ob.hex);
      if (excused && unmet.some((o) => o.units.includes(id) && !groundForbids(content, u as Unit, o.hex))) continue;
      done.add(id);
      const from = u.hex;
      // Back aboard is retreat enough (27.77).
      if (embark(d, u)) continue;
      const path = wayBack(content, d.s as GameState, u as Unit, ob.hex, excused ? 1 : undefined);
      if (!path && excused) continue;
      if (!path) {
        surrender(d, [u], otherSide(orders.side), "surrendered: nowhere to fall back to", ob.hex);
        continue;
      }
      const crowded = crowdedRoads(content, d.s as GameState, u as Unit);
      for (let i = 1; i < path.length; i++) {
        spendCp(d, u, stepCost(content, moverOf(content, u as Unit), path[i - 1]!, path[i]!, d.s as GameState, crowded(path[i]!)) ?? 0);
        u.hex = path[i]!;
      }
      if (path.length > 1) noteRoad(content, d.s as GameState, u, u as Unit, path[path.length - 2]!, u.hex);
      if (!excused) u.cohesion -= content.rules.unmetZoc.cohesionLoss;
      u.engaged = false;
      d.events.push({ type: "ZocFallback", unitId: id, from, to: u.hex });
      moveBreakdown(d, u, path);
    }
  }
}
