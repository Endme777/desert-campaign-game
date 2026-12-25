/**
 * Truck convoys in the Logistics Game (53): second- and third-line trucks
 * that carry supplies between dumps, moving only in their side's Truck Convoy
 * Movement Phase.
 *
 * A convoy order may split some trucks off as a convoy of their own, load at
 * a dump in its hex, drive, and unload into a dump where it stops. Loading
 * and unloading cost CP (6.3); the convoy may never go past its extended CPA
 * (53.22). It burns fuel as it drives, from what it carries first (49.18),
 * needs water once a Stage when it moves, and breaks down like any vehicle.
 * Convoys keep out of enemy hexes and enemy zones of control unless a
 * friendly combat unit holds the hex. An enemy combat unit that drives into a
 * convoy with no friendly combat unit takes it.
 */
import type { GameContent, Side, Supplies, SupplyKind, Trucks } from "./content.js";
import { otherSide } from "./content.js";
import type { Draft, Mut } from "./draft.js";
import { tens } from "./dice.js";
import { twoDice } from "./draft.js";
import type { HexId } from "./hex.js";
import { hexDistance } from "./hex.js";
import { pathBreakdown, sandstormCost } from "./breakdown.js";
import { ask } from "./questions.js";
import { sandstormShift } from "./weather.js";
import { combatToe, isCombatUnit } from "./units.js";
import { enemyCombatHexes, forbiddenFor, friendlyCombatHexes, pathTo, search, zocMap } from "./movement.js";
import type { Reach } from "./movement.js";
import type { Convoy, GameState } from "./state.js";
import { availableAt, convoyDrawWell, fuelFor, KINDS, loadFraction, NO_SUPPLIES, putInDump, realDumpAt, room, takeAt, takeAtDumps, totalTrucks, truckCapacity, TRUCK_TYPES } from "./logistics.js";
import { trucksInMines, truckMineCost } from "./construction.js";
import { ambush, ambusher } from "./raiders.js";
import { addWreck, truckWreckType } from "./repair.js";
import { getOff } from "./ride.js";

/** One convoy's orders for a Truck Convoy Movement Phase. */
export interface ConvoyOrder {
  readonly convoyId: string;
  /** Split these trucks off as a new convoy (the next free id), which takes the rest of the order; the rest stays. */
  readonly trucks?: Trucks;
  /** Load at a dump in the convoy's hex before it moves. */
  readonly load?: Partial<Supplies>;
  /** Fill up with water at the town well or bir in the convoy's hex before it moves: 1 CP and a roll (52.13). */
  readonly drawWell?: boolean;
  readonly to?: HexId;
  /** Unload where it stops, into a dump: these amounts, or everything. */
  readonly unload?: Partial<Supplies> | "all";
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** The convoy's extended CPA: the slowest kind of truck in it (53.22). */
export function convoyCpa(content: GameContent, c: { readonly trucks: Trucks }): number {
  const r = content.rules.logistics!;
  let cpa = Infinity;
  for (const t of TRUCK_TYPES) if (c.trucks[t] > 0) cpa = Math.min(cpa, r.trucks[t].cpa.supplies);
  return Number.isFinite(cpa) ? cpa : 0;
}

export function convoyFuelRate(content: GameContent, c: { readonly trucks: Trucks }): number {
  const r = content.rules.logistics!;
  return TRUCK_TYPES.reduce((n, t) => n + c.trucks[t] * r.trucks[t].fuelFactor, 0);
}

/** Hexes the convoy can drive to with `budget` CP. */
export function convoyReach(content: GameContent, state: GameState, c: Convoy, budget: number): Reach {
  const enemies = enemyCombatHexes(content, state, c.side);
  const friends = friendlyCombatHexes(content, state, c.side);
  const zoc = zocMap(content, state, otherSide(c.side));
  const forbidden = forbiddenFor(content, c.side);
  return search(content, c.hex, {
    // Light trucks keep out of the soft desert; alone they can cross a salt marsh (8.44, 8.45).
    cls: { cls: "vehicle", light: c.trucks.light > 0, marsh: c.trucks.medium + c.trucks.heavy <= 0 },
    budget,
    blocked: (h) => enemies.has(h) || forbidden(h) || (zoc.has(h) && !friends.has(h)),
    stopsIn: () => false,
    ground: state,
    extraCost: (h) => truckMineCost(content, state, c.side, h, convoyCpa(content, c)),
  });
}

/** Fuel and water a convoy has to hand: its own load, and the hex it stands in. */
function convoyHas(content: GameContent, state: GameState, c: Convoy, kind: SupplyKind): number {
  return c.cargo[kind] + availableAt(content, state, c.side, c.hex, kind);
}

function amounts(x: Partial<Supplies> | undefined): Supplies {
  return { ammo: x?.ammo ?? 0, fuel: x?.fuel ?? 0, stores: x?.stores ?? 0, water: x?.water ?? 0 };
}

/** Check one side's convoy orders against the state; an error message or null. */
/**
 * Check one side's convoy orders; an error message or null. A convoy may
 * have several orders, carried out in turn (drop part of a load, drive on).
 * Convoys split off by an order get the next free ids, so later orders in
 * the same list can name them.
 */
export function convoyOrderError(content: GameContent, state: GameState, side: Side, orders: readonly ConvoyOrder[]): string | null {
  const own = new Set((state.logistics?.convoys ?? []).filter((c) => c.side === side).map((c) => c.id));
  for (const o of orders) {
    const c = state.logistics?.convoys.find((x) => x.id === o.convoyId);
    if (!own.has(o.convoyId) && !/^cv\d+$/.test(o.convoyId)) return `No convoy ${o.convoyId} of yours`;
    if (c && c.side !== side) return `No convoy ${o.convoyId} of yours`;
    if (o.trucks) {
      if (c) for (const t of TRUCK_TYPES) if (o.trucks[t] < 0 || o.trucks[t] > c.trucks[t]) return `${o.convoyId} has not got those trucks`;
      if (totalTrucks(o.trucks) <= 0) return "Split off at least one Truck Point";
    }
    for (const k of KINDS) if ((o.load?.[k] ?? 0) < 0 || (o.unload !== "all" && (o.unload?.[k] ?? 0) < 0)) return "Amounts cannot be negative";
  }
  void content;
  return null;
}

/** Carry out a side's convoy orders, in order. Orders that cannot be done in full are done as far as they can. */
export function moveConvoys(d: Draft, side: Side, orders: readonly ConvoyOrder[]) {
  const { content } = d;
  const r = content.rules.logistics!;
  const logi = d.s.logistics!;
  for (const o of orders) {
    let c = logi.convoys.find((x) => x.id === o.convoyId);
    if (!c || c.side !== side) continue;
    if (o.trucks) {
      // A new convoy with these trucks and their share of the load, by what each part can carry, so neither is overloaded.
      const cargo = { ...NO_SUPPLIES } as Mut<Supplies>;
      for (const k of KINDS) {
        const all = truckCapacity(content, c.trucks, k);
        cargo[k] = all > 0 ? Math.floor(((c.cargo[k] * truckCapacity(content, o.trucks, k)) / all) * 100) / 100 : 0;
        c.cargo[k] = r2(c.cargo[k] - cargo[k]);
      }
      for (const t of TRUCK_TYPES) c.trucks[t] -= o.trucks[t];
      const split: Mut<Convoy> = { id: `cv${d.s.nextId++}`, side, hex: c.hex, trucks: { ...o.trucks }, cargo, cpSpent: c.cpSpent, ...(c.driven !== undefined ? { driven: c.driven } : {}) };
      logi.convoys.push(split);
      if (totalTrucks(c.trucks) <= 0) logi.convoys = logi.convoys.filter((x) => x.id !== c!.id);
      c = split;
    }
    if (o.trucks || (o.to && o.to !== c.hex)) getOff(d, { id: o.convoyId });
    const cpa = convoyCpa(content, c);
    delete c.forTroops;
    if (o.load && KINDS.some((k) => (o.load![k] ?? 0) > 0) && c.cpSpent + r.loadCp <= cpa) {
      const want = amounts(o.load);
      let loaded = false;
      for (const k of KINDS) {
        const fits = Math.min(want[k], room(content, c.trucks, c.cargo, k));
        // Convoys load at dumps (and unlimited bases), not from units' first-line trucks.
        const got = takeAtDumps(d, side, c.hex, k, Math.min(fits, loadable(d, c, k)));
        if (got > 0) loaded = true;
        c.cargo[k] = r2(c.cargo[k] + got);
      }
      if (loaded) c.cpSpent += r.loadCp;
    }
    if (o.drawWell && c.cpSpent + r.water.drawCp <= cpa) convoyDrawWell(d, c);
    if (o.to && o.to !== c.hex) driveConvoy(d, c, o.to, o.unload !== undefined);
    if (o.unload !== undefined && c.cpSpent + r.loadCp <= cpa) {
      const want = o.unload === "all" ? c.cargo : amounts(o.unload);
      const out = { ...NO_SUPPLIES } as Mut<Supplies>;
      for (const k of KINDS) out[k] = Math.min(want[k], c.cargo[k]);
      if (KINDS.some((k) => out[k] > 0)) {
        const over = putInDump(d, side, c.hex, out, true);
        for (const k of KINDS) c.cargo[k] = r2(c.cargo[k] - out[k] + over[k]);
        c.cpSpent += r.loadCp;
        // Without a dump the rest stays on the trucks, for the troops there (24.9).
        if (KINDS.some((k) => over[k] > 0) && !realDumpAt(content, d.s as GameState, side, c.hex)) c.forTroops = over;
        const down = { ...NO_SUPPLIES } as Mut<Supplies>;
        for (const k of KINDS) down[k] = r2(out[k] - over[k]);
        const dump = logi.dumps.find((x) => x.hex === c!.hex && x.side === side && !x.dummy);
        if (dump) {
          const before = dump.fresh ?? NO_SUPPLIES;
          const supplies = { ...NO_SUPPLIES } as Mut<Supplies>;
          for (const k of KINDS) supplies[k] = r2(Math.min(dump[k], before[k] + out[k] - over[k]));
          dump.fresh = supplies;
        }
        d.events.push({ type: "ConvoyUnloaded", convoyId: c.id, side, hex: c.hex, supplies: down });
      }
    }
  }
}

/** How much of a kind the convoy may load in its hex: not what a convoy brought there this Stage, or loads would leapfrog (53.25). */
function loadable(d: Draft, c: Mut<Convoy>, kind: SupplyKind): number {
  const dump = d.s.logistics!.dumps.find((x) => x.hex === c.hex && x.side === c.side && !x.dummy);
  if (dump?.loose) return 0;
  if (!dump?.fresh || dump.fresh[kind] <= 0) return Infinity;
  return Math.max(0, r2(dump[kind] - dump.fresh[kind]));
}

/** Drive a convoy towards `to`, as far as its CP, fuel and water allow. */
export function driveConvoy(d: Draft, c: Mut<Convoy>, to: HexId, keepForUnload: boolean) {
  const { content } = d;
  const r = content.rules.logistics!;
  const state = d.s as GameState;
  const budget = convoyCpa(content, c) - c.cpSpent - (keepForUnload ? r.loadCp : 0);
  if (budget <= 0) return;
  const reach = convoyReach(content, state, c as Convoy, budget);
  let dest = to;
  if (!reach.cost.has(dest)) return;
  let path = pathTo(reach, dest);
  if (!path) return;
  // Water for the trucks the first time they move this Stage (52.42).
  const thirst = totalTrucks(c.trucks) * r.water.vehicleToe * (state.weather?.kind === "hot" ? r.water.hotFactor : 1);
  const driven = c.driven ?? 0;
  if (c.driven === undefined && thirst > 0) {
    if (convoyHas(content, state, c as Convoy, "water") < thirst) return;
    const fromLoad = Math.min(c.cargo.water, thirst);
    c.cargo.water = r2(c.cargo.water - fromLoad);
    takeAt(d, c.side, c.hex, "water", thirst - fromLoad);
  }
  // Fuel: shorten the trip until it can be paid for.
  const rate = convoyFuelRate(content, c);
  const fuelHere = convoyHas(content, d.s as GameState, c as Convoy, "fuel");
  while (path.length > 1 && fuelFor(content, rate, driven, driven + reach.cost.get(dest)!) > fuelHere + 1e-9) {
    path = path.slice(0, -1);
    dest = path[path.length - 1]!;
  }
  if (path.length < 2) return;
  // Enemy raiders near the road may stop it (27.59).
  let trap: ReturnType<typeof ambusher> = null;
  const stop = path.findIndex((h, i) => i > 0 && !!(trap = ambusher(d, c.side, h)));
  if (stop > 0) {
    path = path.slice(0, stop + 1);
    dest = path[stop]!;
  }
  const cost = reach.cost.get(dest)!;
  const fuel = fuelFor(content, rate, driven, driven + cost);
  const fromLoad = Math.min(c.cargo.fuel, fuel);
  c.cargo.fuel = r2(c.cargo.fuel - fromLoad);
  takeAt(d, c.side, c.hex, "fuel", fuel - fromLoad);
  c.cpSpent += cost;
  c.driven = driven + cost;
  c.hex = dest;
  d.events.push({ type: "ConvoyMoved", convoyId: c.id, side: c.side, path, cpCost: cost });
  trucksInMines(d, c.side, path, "trucks", () => {
    const t = [...TRUCK_TYPES].sort((a, b) => c.trucks[b] - c.trucks[a])[0]!;
    c.trucks[t] = Math.max(0, c.trucks[t] - 1);
  });
  if (totalTrucks(c.trucks) <= 0) {
    // The last truck is gone, and what it carried with it.
    d.s.logistics!.convoys = d.s.logistics!.convoys.filter((x) => x.id !== c.id);
    return;
  }
  leaveExcess(d, c);
  convoyBreakdown(d, c, path);
  if (!trap || !d.s.logistics!.convoys.some((x) => x.id === c.id)) return;
  if (!ambush(d, trap, c.id, dest)) return;
  // The fight costs it CP, though never more than it has.
  c.cpSpent = Math.min(convoyCpa(content, c), c.cpSpent + content.rules.raiders!.ambush!.cp);
  if (dest !== to) driveConvoy(d, c, to, keepForUnload);
}

/** Trucks break down on the road like any vehicle (53.0); the lost Truck Points become wrecks where repair rules are in play. */
function convoyBreakdown(d: Draft, c: Mut<Convoy>, path: readonly HexId[]) {
  const table = d.content.rules.breakdown;
  if (!table) return;
  const state = d.s as GameState;
  const points = Math.round(pathBreakdown(d.content, table, path, state));
  if (points <= table.checkAbove) return;
  let col = 0;
  for (let i = 0; i < table.columns.length; i++) if (points >= table.columns[i]!) col = i;
  const sand = sandstormCost(d.content, state, "vehicle", path);
  const shift = (d.content.rules.logistics!.truckBreakdownShift ?? 0) + (state.weather?.kind === "hot" ? 1 : 0) + sandstormShift(state, { groundCp: sand.all, sandstormCp: sand.storm });
  const cc = Math.max(0, Math.min(col + shift, table.columns.length - 1));
  if (cc < 1) return;
  const thrown = twoDice(d);
  const roll = thrown.twoDigit;
  const percent = table.bands[Math.min(cc, table.bands.length - 1)]!.find((b) => roll <= b.upTo)?.result ?? 0;
  let lost = Math.ceil((totalTrucks(c.trucks) * percent) / 100);
  const total = lost;
  const report = { type: "ConvoyBrokeDown", convoyId: c.id, side: c.side, hex: c.hex, trucks: total, dice: [tens("breakdown", thrown, { side: c.side, got: percent })] } as const;
  if (lost <= 0) {
    d.events.push(report);
    return;
  }
  // The biggest group of trucks loses first.
  while (lost > 0 && totalTrucks(c.trucks) > 0) {
    const t = [...TRUCK_TYPES].sort((a, b) => c.trucks[b] - c.trucks[a])[0]!;
    c.trucks[t] -= 1;
    lost--;
    // With repair rules in play the trucks stay as broken-down vehicles to tow and mend (21.4, 22.23).
    if (d.content.rules.repair) addWreck(d, { side: c.side, origin: c.side, hex: c.hex, unitId: c.id, type: truckWreckType(t), toe: 1, destroyed: false });
  }
  d.events.push(report);
  leaveExcess(d, c);
}

/** What lost trucks carried no longer fits on the others and is left in the hex. */
export function leaveExcess(d: Draft, c: Mut<Convoy>) {
  if (totalTrucks(c.trucks) === 0) {
    putInDump(d, c.side, c.hex, c.cargo, true);
    d.s.logistics!.convoys = d.s.logistics!.convoys.filter((x) => x.id !== c.id);
    return;
  }
  const used = loadFraction(d.content, c.trucks, c.cargo);
  if (used <= 1) return;
  const spill = { ...NO_SUPPLIES } as Mut<Supplies>;
  // What stays aboard is rounded down, so that the rounding never leaves the trucks over their load.
  for (const k of KINDS) spill[k] = r2(c.cargo[k] - Math.floor((c.cargo[k] / used) * 100) / 100);
  if (KINDS.some((k) => spill[k] > 0)) {
    putInDump(d, c.side, c.hex, spill, true);
    for (const k of KINDS) c.cargo[k] = r2(c.cargo[k] - spill[k]);
  }
}

/** An enemy combat unit entering a hex takes the convoys there that no friendly combat unit guards (21.5, 50.16, 51.16). */
export function captureConvoysAt(d: Draft, hex: HexId, by: Side) {
  const logi = d.s.logistics;
  if (!logi) return;
  const guarded = friendlyCombatHexes(d.content, d.s as GameState, otherSide(by)).has(hex);
  if (guarded) return;
  const share = d.content.rules.logistics!.captureShare;
  for (const c of logi.convoys) {
    if (c.hex !== hex || c.side === by) continue;
    c.side = by;
    // Rounded up, but never to more than there was: a fraction of a point is not made a whole one.
    c.cargo.ammo = Math.min(c.cargo.ammo, Math.ceil(c.cargo.ammo * share.ammo - 1e-9));
    c.cargo.stores = Math.floor(c.cargo.stores * share.stores + 1e-9);
    d.events.push({ type: "ConvoyCaptured", convoyId: c.id, by, hex });
  }
}

/** The furthest a convoy is offered to get out of the enemy's way, and how many places. */
const REACT_PLACES = 8;

/**
 * An enemy combat unit has come next to convoys that stand with friendly combat
 * units: they may drive off, with the CP and fuel they have left (8.53a, 8.98).
 * By themselves they do so when the enemy next to them is twice as strong as
 * the troops they stand with.
 */
export function convoysReact(d: Draft, hex: HexId, by: Side) {
  const { content } = d;
  const state = d.s as GameState;
  for (const c of [...(d.s.logistics?.convoys ?? [])]) {
    if (c.side === by || hexDistance(c.hex, hex) !== 1) continue;
    const units = Object.values(state.units);
    const friends = units.filter((u) => u.side === c.side && u.hex === c.hex && isCombatUnit(content, u));
    if (friends.length === 0) continue;
    const foes = units.filter((u) => u.side === by && !u.raider && isCombatUnit(content, u));
    const toe = (list: typeof units) => list.reduce((n, u) => n + combatToe(content, u), 0);
    const near = (h: HexId) => foes.reduce((n, f) => Math.min(n, hexDistance(f.hex, h)), 99);
    // Only when the enemy comes up, not again for every unit that follows.
    if (foes.filter((f) => hexDistance(f.hex, c.hex) === 1).length > 1) continue;
    const budget = convoyCpa(content, c as Convoy) - c.cpSpent;
    if (budget <= 0) continue;
    const zoc = zocMap(content, state, by);
    const ways = [...convoyReach(content, state, c as Convoy, budget).cost]
      .filter(([h]) => h !== c.hex && !zoc.has(h))
      .sort((a, b) => Number(near(b[0]) > 4) - Number(near(a[0]) > 4) || a[1] - b[1] || a[0].localeCompare(b[0]))
      .slice(0, REACT_PLACES);
    if (ways.length === 0) continue;
    const weak = toe(foes.filter((f) => hexDistance(f.hex, c.hex) <= 1)) > 2 * toe(friends);
    const { pick } = ask(d, c.side, { ask: "pick", about: "convoyReacts", hex: c.hex, options: [{ hex: c.hex }, ...ways.map(([h]) => ({ hex: h }))], suggested: { ask: "pick", pick: weak ? 1 : 0 } });
    if (pick > 0) driveConvoy(d, c, ways[pick - 1]![0], false);
  }
}

/** Convoys with no friendly combat unit beside them, caught in a zone of control of the side whose movement and combat it is, are taken (10.29). */
export function captureLoneConvoys(d: Draft, by: Side) {
  const convoys = (d.s.logistics?.convoys ?? []).filter((c) => c.side !== by);
  if (convoys.length === 0) return;
  const zoc = zocMap(d.content, d.s as GameState, by);
  for (const hex of new Set(convoys.map((c) => c.hex))) if (zoc.has(hex)) captureConvoysAt(d, hex, by);
}

/** New Stage: convoys have their full CPA again. */
export function resetConvoys(d: Draft) {
  for (const c of d.s.logistics?.convoys ?? []) {
    c.cpSpent = 0;
    delete c.driven;
  }
  for (const x of d.s.logistics?.dumps ?? []) delete x.fresh;
}

/** The side has convoys to give orders to. */
export function hasConvoys(state: GameState, side: Side): boolean {
  return (state.logistics?.convoys ?? []).some((c) => c.side === side && totalTrucks(c.trucks) > 0);
}
