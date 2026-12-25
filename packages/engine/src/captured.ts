/**
 * Captured weapons (15.86, 17.51, 28.3) and voluntary surrender (17.5).
 *
 * Tanks and guns that surrender, or are taken in a close assault, become
 * replacement points of the captor where he takes them. They need no
 * training, but no unit of his has a place for such things: they stay until
 * he sends them to a unit that has lost points of the same kind, and take the
 * places of those. Once lost, their places are ordinary ones again. Trucks
 * taken with a unit form a convoy of the captor, and the supplies they and the
 * unit carried go into a dump of his, less what he cannot use.
 *
 * All units in a hex may give themselves up to a combat unit next to them
 * that has the time to take them in; they may try to wreck their tanks, guns
 * and trucks first.
 */
import { pool, setPool } from "./depots.js";
import type { HexId } from "./hex.js";
import { hexDistance, neighbourIds } from "./hex.js";
import type { GameContent, Side } from "./content.js";
import { otherSide } from "./content.js";
import type { Draft, Mut } from "./draft.js";
import { die } from "./draft.js";
import { one } from "./dice.js";
import type { Element, GameState, ReplacementPoints, Unit } from "./state.js";
import { combatToe, isCombatUnit, moverOf, unitCpa } from "./units.js";
import { stepCost } from "./movement.js";
import { antiAirAllowed } from "./antiair.js";
import { NO_SUPPLIES, putInDump } from "./logistics.js";
import { loseTrucks, surrender } from "./combat.js";

type MUnit = Mut<Unit>;

/** Weapons that a captor can use. */
const WEAPONS = new Set(["tank", "gun", "antitank", "antiaircraft"]);

export function isWeapon(content: GameContent, type: string): boolean {
  return WEAPONS.has(content.elementTypes[type]?.kind ?? "");
}

const usersCache = new WeakMap<GameContent, Record<Side, Set<string>>>();

/** Is this the other side's equipment: in its order of battle and not in one's own? */
export function isForeign(content: GameContent, side: Side, type: string): boolean {
  let users = usersCache.get(content);
  if (!users) {
    users = { axis: new Set(), commonwealth: new Set() };
    const { scenario } = content;
    for (const u of [...scenario.units, ...(scenario.reinforcements ?? []).map((r) => r.unit)]) for (const e of u.elements) users[u.side].add(e.type);
    for (const r of scenario.replacementArrivals ?? []) users[r.side].add(r.type);
    usersCache.set(content, users);
  }
  return users[otherSide(side)].has(type) && !users[side].has(type);
}

/** `side` takes these weapons into its hands in `hex`. */
export function takeWeapons(d: Draft, side: Side, hex: HexId, items: readonly { readonly type: string; readonly toe: number }[]) {
  const got = new Map<string, number>();
  for (const x of items) if (x.toe > 0 && isWeapon(d.content, x.type) && antiAirAllowed(d.content, d.s as GameState, otherSide(side), x.type)) got.set(x.type, (got.get(x.type) ?? 0) + x.toe);
  for (const [type, toe] of got) {
    const same = d.s.replacements.find((r) => r.side === side && r.hex === hex && r.type === type && !r.unitId && r.trainingLeft <= 0);
    if (same) same.toe += toe;
    else d.s.replacements.push({ id: `rp${d.s.nextId++}`, side, hex, type, toe, unitId: null, trainingLeft: 0 });
  }
  if (got.size > 0) d.events.push({ type: "WeaponsCaptured", side, hex, items: [...got].map(([type, toe]) => ({ type, toe })) });
}

/** What else falls into the captor's hands with a unit: its weapons, its trucks, and what they carry (17.51, 32.56, 50.16, 51.16). */
export function takeEquipment(d: Draft, side: Side, hex: HexId, units: readonly Unit[]) {
  takeWeapons(d, side, hex, units.flatMap((u) => u.elements));
  const logi = d.s.logistics;
  if (!logi) {
    // Land Game: their motorization points change hands (32.56).
    const n = units.reduce((k, u) => k + u.trucks.medium + u.trucks.heavy, 0);
    if (n > 0) {
      setPool(d, side, pool(d.content, d.s as GameState, side) + n);
      d.events.push({ type: "TrucksCaptured", side, hex, trucks: n });
    }
    return;
  }
  const share = d.content.rules.logistics!.captureShare;
  const trucks = { light: 0, medium: 0, heavy: 0 };
  const load = { ...NO_SUPPLIES } as Mut<typeof NO_SUPPLIES>;
  for (const u of units) {
    for (const k of ["light", "medium", "heavy"] as const) trucks[k] += u.trucks[k];
    if (!u.log) continue;
    load.fuel += u.log.fuel + u.log.cargo.fuel;
    load.water += u.log.cargo.water;
    load.ammo += Math.ceil((u.log.ammo + u.log.cargo.ammo) * share.ammo - 1e-9);
    load.stores += Math.floor(u.log.cargo.stores * share.stores + 1e-9);
  }
  const n = trucks.light + trucks.medium + trucks.heavy;
  if (n > 0) {
    logi.convoys.push({ id: `cv${d.s.nextId++}`, side, hex, trucks, cargo: { ...NO_SUPPLIES }, cpSpent: 0 });
    d.events.push({ type: "TrucksCaptured", side, hex, trucks: n });
  }
  if (load.fuel + load.water + load.ammo + load.stores > 0) putInDump(d, side, hex, load);
}

// ------------------------------------------------------------- using them

const kindOf = (content: GameContent, type: string) => content.elementTypes[type]?.kind;

/** The entries of the unit (or the battalion in it) with lost points of the kind these weapons are. */
function openPlaces(content: GameContent, unit: Unit, type: string, memberId?: string): Element[] {
  return unit.elements.filter((e) => !e.addOn && e.toe < e.max && kindOf(content, e.type) === kindOf(content, type) && (memberId === undefined || e.group === memberId));
}

/** Places for one's own guns and tanks of another model: any artillery serves an artillery unit, any tank a tank unit (19.64). Emplaced guns are built in. */
export function otherModelRoom(content: GameContent, unit: Unit, type: string, memberId?: string): number {
  if (!isWeapon(content, type)) return 0;
  return openPlaces(content, unit, type, memberId)
    .filter((e) => !content.elementTypes[e.type]!.immobile)
    .reduce((n, e) => n + e.max - e.toe, 0);
}

/** Are these captured points, which go only where their owner sends them? */
export function isCaptured(content: GameContent, r: Pick<ReplacementPoints, "side" | "type">): boolean {
  return isWeapon(content, r.type) && isForeign(content, r.side, r.type);
}

/** Why captured points cannot be sent to this unit (or battalion in it), or how many it can take. */
export function capturedError(content: GameContent, state: GameState, side: Side, replacementsId: string, unitId: string, memberId?: string): { error: string } | { room: number } {
  const r = state.replacements.find((x) => x.id === replacementsId);
  if (!r || r.side !== side || !isWeapon(content, r.type)) return { error: "No such weapons of yours" };
  if (r.addOn || r.upgrade || r.repaired) return { error: "These points are already on their way to a unit" };
  const u = state.units[unitId];
  if (!u || u.side !== side) return { error: `No unit ${unitId} of yours` };
  if (memberId && !u.members.some((m) => m.id === memberId)) return { error: `${memberId} is not part of ${u.name}` };
  if (r.unitId === unitId && (r.group ?? undefined) === memberId) return { error: `They already go to ${u.name}` };
  const coming = state.replacements.filter((x) => x.id !== r.id && x.unitId === unitId && (x.group ?? undefined) === memberId && kindOf(content, x.type) === kindOf(content, r.type)).reduce((n, x) => n + x.toe, 0);
  const room = openPlaces(content, u, r.type, memberId).reduce((n, e) => n + e.max - e.toe, 0) - coming;
  return room > 0 ? { room } : { error: `${u.name} has lost nothing these could stand in for` };
}

/** Units (and battalions in them) that captured points could go to. */
export function capturedTargets(content: GameContent, state: GameState, side: Side, replacementsId: string): { unitId: string; memberId?: string; room: number }[] {
  const out: { unitId: string; memberId?: string; room: number }[] = [];
  const r = state.replacements.find((x) => x.id === replacementsId);
  if (!r || r.side !== side || !isWeapon(content, r.type) || r.addOn || r.upgrade || r.repaired) return out;
  for (const u of Object.values(state.units)) {
    if (u.side !== side) continue;
    // A battalion inside a counter is named, so that the points go where they are wanted.
    const groups = [...new Set(u.elements.map((e) => e.group))];
    for (const g of groups) {
      const c = capturedError(content, state, side, replacementsId, u.id, g);
      if ("room" in c) out.push({ unitId: u.id, ...(g ? { memberId: g } : {}), room: c.room });
    }
  }
  return out;
}

export function sendCaptured(d: Draft, side: Side, replacementsId: string, unitId: string, memberId?: string): string | null {
  const c = capturedError(d.content, d.s as GameState, side, replacementsId, unitId, memberId);
  if ("error" in c) return c.error;
  const r = d.s.replacements.find((x) => x.id === replacementsId)!;
  if (r.toe > c.room) {
    const { group: _g, repaired: _r, ...rest } = r;
    d.s.replacements.push({ ...rest, id: `rp${d.s.nextId++}`, toe: r.toe - c.room, unitId: null });
    r.toe = c.room;
  }
  r.unitId = unitId;
  delete r.repaired;
  if (memberId) r.group = memberId;
  else delete r.group;
  d.events.push({ type: "ReserveSent", side, unitId, elementType: r.type, toe: r.toe });
  return null;
}

/** Captured weapons that reached their unit take the places of lost points; how many did. */
export function absorbCaptured(content: GameContent, unit: MUnit, r: Mut<ReplacementPoints>): number {
  let n = 0;
  for (const e of openPlaces(content, unit as Unit, r.type, r.group) as Mut<Element>[]) {
    const take = Math.min(r.toe, e.max - e.toe);
    if (take <= 0) continue;
    n += take;
    r.toe -= take;
    if (e.type === r.type) {
      e.toe += take;
      continue;
    }
    e.max -= take;
    const same = unit.elements.find((x) => x.type === r.type && (x.group ?? undefined) === (e.group ?? undefined) && !x.addOn);
    if (same) {
      same.toe += take;
      same.max += take;
    } else {
      unit.elements.splice(unit.elements.indexOf(e) + 1, 0, { type: r.type, toe: take, max: take, standsFor: e.type, ...(e.group ? { group: e.group } : {}) });
    }
  }
  return n;
}

/** The places of captured weapons that were lost take the unit's own kind again. */
export function reopenCaptured(d: Draft) {
  for (const u of Object.values(d.s.units)) {
    for (const e of [...u.elements]) {
      if (!e.standsFor || e.toe >= e.max) continue;
      // Broken-down ones may still come back.
      const away = d.s.brokenDown.filter((w) => w.side === u.side && w.unitId === u.id && w.type === e.type && !w.destroyed).reduce((n, w) => n + w.toe, 0);
      const back = d.s.replacements.filter((r) => r.unitId === u.id && r.type === e.type).reduce((n, r) => n + r.toe, 0);
      const lost = Math.max(0, e.max - e.toe - away - back);
      if (lost <= 0) continue;
      let own = u.elements.find((x) => x.type === e.standsFor && (x.group ?? undefined) === (e.group ?? undefined) && !x.addOn);
      if (!own) {
        own = { type: e.standsFor, toe: 0, max: 0, ...(e.group ? { group: e.group } : {}) };
        u.elements.splice(u.elements.indexOf(e), 0, own);
      }
      own.max += lost;
      e.max -= lost;
      if (e.max <= 0) u.elements.splice(u.elements.indexOf(e), 1);
    }
  }
}

// ------------------------------------------------------- giving up (17.5)

/** CP the captor needs to take prisoners in (17.54). */
const ACCEPT_CP = 2;

/** Enemy combat units next to a hex that could take everything in it prisoner (17.52, 17.54). */
export function captors(content: GameContent, state: GameState, side: Side, hex: HexId): string[] {
  const here = Object.values(state.units).filter((u) => u.side === side && u.hex === hex);
  const near = new Set(neighbourIds(hex).filter((n) => here.every((u) => stepCost(content, moverOf(content, u), hex, n, state) !== null)));
  return Object.values(state.units)
    .filter((u) => u.side !== side && near.has(u.hex) && isCombatUnit(content, u) && u.cpSpent + ACCEPT_CP <= unitCpa(content, u))
    .sort((a, b) => combatToe(content, b) - combatToe(content, a) || a.id.localeCompare(b.id))
    .map((u) => u.id);
}

/** Why the units in a hex cannot give themselves up, or null. */
export function giveUpError(content: GameContent, state: GameState, side: Side, hex: HexId): string | null {
  const here = Object.values(state.units).filter((u) => u.side === side && u.hex === hex);
  if (here.length === 0) return "None of your units is there";
  if (here.some((u) => u.raider)) return "Desert raiders do not give up";
  const next = Object.values(state.units).some((u) => u.side !== side && hexDistance(u.hex, hex) === 1 && isCombatUnit(content, u));
  if (!next) return "There is no enemy combat unit next to them to give up to";
  return captors(content, state, side, hex).length > 0 ? null : "No enemy unit next to them has the time to take them in";
}

/** Everything in the hex surrenders; `wreck`: they try to destroy tanks, guns and trucks first (17.55, 17.56). */
export function giveUp(d: Draft, side: Side, hex: HexId, wreck: boolean): string | null {
  const { content } = d;
  const state = d.s as GameState;
  const err = giveUpError(content, state, side, hex);
  if (err) return err;
  const captor = d.s.units[captors(content, state, side, hex)[0]!]!;
  const units = Object.values(d.s.units).filter((u) => u.side === side && u.hex === hex);
  const points = d.s.replacements.filter((r) => r.side === side && r.hex === hex);
  if (wreck) {
    // What can be moved in this phase only: not what waits for repair or drives in convoy (17.55).
    const weapons = [...units.flatMap((u) => u.elements), ...points].filter((e) => e.toe > 0 && isWeapon(content, e.type));
    const total = weapons.reduce((n, e) => n + e.toe, 0);
    const trucks = units.reduce((n, u) => n + u.trucks.light + u.trucks.medium + u.trucks.heavy, 0);
    const dice = [];
    let guns = 0;
    let lorries = 0;
    if (total > 0) {
      const roll = die(d);
      guns = Math.floor((total * (roll - 1) * 10) / 100 + 1e-9);
      dice.push(one("wreckGuns", roll, { side, got: guns }));
    }
    if (trucks > 0) {
      const roll = die(d);
      lorries = Math.floor((trucks * (roll - 1) * 20) / 100 + 1e-9);
      dice.push(one("wreckTrucks", roll, { side, got: lorries }));
    }
    // The best go first.
    const worth = (type: string) => {
      const t = content.elementTypes[type]!;
      return (t.antiArmor ?? 0) + (t.armor ?? 0) + (t.barrage ?? 0);
    };
    let left = guns;
    for (const e of weapons.sort((a, b) => worth(b.type) - worth(a.type))) {
      const n = Math.min(left, e.toe);
      e.toe -= n;
      left -= n;
    }
    d.s.totals[side].toeLost += guns;
    let gone = lorries;
    for (const u of units) gone -= loseTrucks(u, gone);
    d.events.push({ type: "EquipmentWrecked", side, hex, weapons: guns, trucks: lorries, dice });
  }
  captor.cpSpent += ACCEPT_CP;
  surrender(d, units, captor.side, "gave themselves up", captor.hex, points);
  return null;
}
