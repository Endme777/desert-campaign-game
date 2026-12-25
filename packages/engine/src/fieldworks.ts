/**
 * Engineering and field expedients of the Logistics Game:
 * - water pipelines (52.2): engineers lay one hex a Stage, out from a well
 *   in a major city (or, for the Commonwealth, the railroad), for stores;
 *   an enemy unit entering a pipeline hex destroys it;
 * - blocking a harbor by scuttling ships, and clearing it (55.2): engineers
 *   in the port, one level a Stage, for ammunition and stores in the hex;
 * - poisoning and sweetening wells in towns and villages (52.16, 52.17);
 * - blowing up a supply dump (54.14, 54.17);
 * - siphoning fuel from one unit to another in the same hex (49.17);
 * - dummy supply dumps (24.9).
 * Pipelines and harbor work are construction projects (24); the rest are
 * done during the side's movement.
 */
import type { GameContent, Side } from "./content.js";
import { otherSide } from "./content.js";
import type { Draft, Mut } from "./draft.js";
import type { ThrowMod } from "./dice.js";
import { one } from "./dice.js";
import { die } from "./draft.js";
import type { HexId } from "./hex.js";
import { mapIndex } from "./map-index.js";
import { search } from "./movement.js";
import { fallBackHex } from "./combat.js";
import { coastalHexes } from "./fleet.js";
import { onWater } from "./fields.js";
import { weatherAt } from "./weather.js";
import type { GameState, ProjectKind, Unit } from "./state.js";
import { elementType, shellToe, stackPoints, totalToe, unitCpa } from "./units.js";
import { availableAt, fuelCapacity, KINDS, limitedWell, NO_SUPPLIES, pipelineCanReach, putInDump, realDumpAt, takeAt, takeAtDumps } from "./logistics.js";

export const AIR_WORKS: readonly ProjectKind[] = ["airfield", "strip", "basin", "alighting", "airRepair"];
export const WORK_KINDS: readonly ProjectKind[] = ["pipeline", "blockHarbor", "clearHarbor", "sweepMines", ...AIR_WORKS];

type AirWork = "airfield" | "strip" | "basin" | "alighting" | "airRepair";

function airWorkCost(content: GameContent, kind: ProjectKind) {
  return content.rules.air?.works?.[kind as AirWork];
}

/** Operations Stages a piece of work takes. */
export function workStages(content: GameContent, kind: ProjectKind): number {
  return airWorkCost(content, kind)?.stages ?? 1;
}

/** Engineer battalions, and engineer companies, among the builders (24.72); engineering headquarters do not build air facilities. */
function engineerSizes(content: GameContent, units: readonly Unit[]) {
  const eng = units.filter((u) => u.elements.some((e) => e.toe > 0 && elementType(content, e).kind === "engineer"));
  return { battalion: eng.some((u) => u.size !== "company"), any: eng.length > 0 };
}

/**
 * Building and repairing air facilities (24.7): airfields and flying boat
 * basins need an engineer battalion or a Commonwealth squadron's ground unit,
 * strips, alighting areas and the rebuilding of a level any engineer unit or
 * ground support unit. Fields go in open terrain or major cities, flying boat
 * facilities on the coast, never in an enemy-controlled hex.
 */
export function airWorkError(
  content: GameContent,
  state: GameState,
  side: Side,
  kind: ProjectKind,
  hex: HexId,
  units: readonly Unit[],
  squadronId: string | undefined,
  enemyZoc: { has(hex: HexId): boolean },
): string | null {
  const cost = airWorkCost(content, kind);
  if (!state.air || !cost) return "Only in the Air Game";
  const eng = engineerSizes(content, units);
  const sq = squadronId ? state.air.squadrons.find((s) => s.id === squadronId && s.side === side && s.hex === hex) : undefined;
  if (squadronId && !sq) return "Choose one of your squadrons in that hex";
  if (sq && (state.air.moved ?? []).includes(sq.id)) return "That squadron moved this Stage";
  const big = kind === "airfield" || kind === "basin";
  if (big ? !(eng.battalion || (sq && side === "commonwealth")) : !(eng.any || sq)) {
    return big ? "Airfields and flying boat basins are built by an engineer battalion (or a Commonwealth ground support unit)" : "That takes engineers or a squadron's ground support unit";
  }
  // A hex has room for one field and one facility for flying boats (24.79).
  const all = state.air.facilities.filter((f) => f.hex === hex);
  if (kind === "airRepair") {
    const here = all.find((f) => f.level < f.max && (f.level > 0 || f.kind === "airfield")) ?? all[0];
    if (!here) return "There is no air facility here";
    if (here.level >= here.max) return "The facility is at full capacity";
    if (here.level <= 0 && here.kind !== "airfield") return "A destroyed strip or flying boat facility is built again from scratch (24.76)";
  } else {
    // A strip becomes an airfield, an alighting area a basin, at the full cost.
    const here = all.find((f) => onWater(f) === onWater({ kind }));
    const grows = here && ((here.kind === "strip" && kind === "airfield") || (here.kind === "alighting" && kind === "basin"));
    if (here && !grows && !(here.level <= 0 && here.kind !== "airfield")) return "There is already such an air facility here (24.79)";
    if (enemyZoc.has(hex)) return "Not in an enemy-controlled hex (24.73)";
    const info = mapIndex(content).hexes.get(hex)!;
    if (kind === "basin" || kind === "alighting") {
      if (!coastalHexes(content).includes(hex)) return "Flying boat facilities are built on the coast (24.73)";
    } else if (!info.place?.majorCity && !(content.rules.air?.fieldTerrain ?? []).includes(info.terrain.id)) {
      return "Fields are built only in clear, rough, desert or sand and gravel hexes, or in major cities (24.73)";
    }
  }
  for (const k of ["fuel", "stores"] as const) {
    if (availableAt(content, state, side, hex, k) < cost[k]) return `That takes ${cost.fuel} fuel and ${cost.stores} stores in the hex (24.17)`;
  }
  return null;
}

function worksOf(content: GameContent) {
  return content.rules.logistics?.works;
}

function engineerUnits(content: GameContent, units: readonly Unit[]): number {
  return units.filter((u) => u.elements.some((e) => e.toe > 0 && (elementType(content, e).kind === "engineer" || elementType(content, e).engineering === true))).length;
}

function harborCost(content: GameContent, hex: HexId, kind: "blockHarbor" | "clearHarbor") {
  const w = worksOf(content)!;
  const port = content.scenario.logistics?.ports?.find((p) => p.hex === hex);
  return kind === "blockHarbor" ? (port?.blockCost ?? w.blockHarbor) : (port?.clearCost ?? w.clearHarbor);
}

/** Why the units cannot start this work, or null; the caller has checked the units and engineers. */
export function workError(content: GameContent, state: GameState, side: Side, kind: ProjectKind, units: readonly Unit[]): string | null {
  const w = worksOf(content);
  if (!w || !state.logistics) return "Only in the Logistics Game";
  const hex = units[0]!.hex;
  if (kind === "pipeline") {
    if (!pipelineCanReach(content, state, side, hex)) return "A pipeline must join a major city's well, the railroad (Commonwealth) or a pipeline that carries water (52.22)";
    if (state.projects.some((p) => p.side === side && p.kind === "pipeline")) return "Only one hex of pipeline at a time (52.24)";
    if (availableAt(content, state, side, hex, "stores") < w.pipelineStores) return `A hex of pipeline needs ${w.pipelineStores} stores in the hex (52.24)`;
    return null;
  }
  const port = content.scenario.logistics?.ports?.find((p) => p.hex === hex);
  if (!port) return "Harbor work is done in a port";
  const blocked = state.logistics.ports?.[hex]?.blocked ?? 0;
  // Mines cost nothing but the engineers' time (55.27).
  if (kind === "sweepMines") return (state.logistics.ports?.[hex]?.mined ?? 0) > 0 ? null : "There are no mines in the harbor";
  if (kind === "blockHarbor") {
    if (port.noBlock) return `${port.name} cannot be blocked (55.21)`;
    if (blocked >= port.efficiency) return "The harbor is already closed";
  } else {
    if (blocked <= 0) return "The harbor is not blocked";
    const need = port.clearEngineers ?? 1;
    if (engineerUnits(content, units) < need) return `Clearing ${port.name} needs ${need} engineer units (55.26)`;
  }
  const cost = harborCost(content, hex, kind as "blockHarbor" | "clearHarbor");
  if (availableAt(content, state, side, hex, "ammo") < cost.ammo || availableAt(content, state, side, hex, "stores") < cost.stores)
    return `That takes ${cost.ammo} ammunition and ${cost.stores} stores in the hex (55.22)`;
  return null;
}

/** Supplies for the work are spent when it starts. */
export function payForWork(d: Draft, side: Side, kind: ProjectKind, hex: HexId) {
  const air = airWorkCost(d.content, kind);
  if (air) {
    spend(d, side, hex, "fuel", air.fuel);
    spend(d, side, hex, "stores", air.stores);
    return;
  }
  const w = worksOf(d.content)!;
  if (kind === "pipeline") {
    takeAtDumps(d, side, hex, "stores", w.pipelineStores);
    return;
  }
  if (kind === "sweepMines") return;
  const cost = harborCost(d.content, hex, kind as "blockHarbor" | "clearHarbor");
  spend(d, side, hex, "ammo", cost.ammo);
  spend(d, side, hex, "stores", cost.stores);
}

type FieldWork = "minefield" | "dummyMinefield" | "fortification" | "dummyTanks";

/** Minefields, fortifications and dummy tanks take supplies in the Logistics Game (16.42, 24.33, 24.34, 24.43); why they are lacking, or null. */
export function siteSupplyError(content: GameContent, state: GameState, side: Side, kind: ProjectKind, hex: HexId): string | null {
  const cost = content.rules.construction?.supplies?.[kind as FieldWork];
  if (!cost || !state.logistics) return null;
  if (availableAt(content, state, side, hex, "stores") >= cost.stores && availableAt(content, state, side, hex, "ammo") >= cost.ammo) return null;
  return `That takes ${cost.stores} stores${cost.ammo > 0 ? ` and ${cost.ammo} ammunition` : ""} in the hex (24.13)`;
}

export function payForSite(d: Draft, side: Side, kind: ProjectKind, hex: HexId) {
  const cost = d.content.rules.construction?.supplies?.[kind as FieldWork];
  if (!cost || !d.s.logistics) return;
  takeAt(d, side, hex, "stores", cost.stores);
  takeAt(d, side, hex, "ammo", cost.ammo);
}

/** In hot weather a site needs water, or the Stage does not count (24.21). */
export function siteWatered(d: Draft, side: Side, hex: HexId): boolean {
  const need = d.content.rules.construction?.hotWater ?? 0;
  if (!d.s.logistics || need <= 0 || weatherAt(d.content, (d.s as GameState).weather, hex) !== "hot") return true;
  if (availableAt(d.content, d.s as GameState, side, hex, "water") < need) return false;
  takeAt(d, side, hex, "water", need);
  return true;
}

/** From dumps first, then from units' trucks. */
function spend(d: Draft, side: Side, hex: HexId, kind: "ammo" | "fuel" | "stores", amount: number) {
  let left = amount - takeAtDumps(d, side, hex, kind, amount);
  for (const u of Object.values(d.s.units)) {
    if (left <= 0) break;
    if (u.side !== side || u.hex !== hex || !u.log) continue;
    const t = Math.min(u.log.cargo[kind], left);
    u.log.cargo[kind] -= t;
    left -= t;
  }
}

/** Work finished at the end of a Stage. */
export function finishWork(d: Draft, side: Side, kind: ProjectKind, hex: HexId) {
  const air = d.s.air;
  if (air && AIR_WORKS.includes(kind)) {
    if (kind === "airRepair") {
      const f = air.facilities.find((x) => x.hex === hex && x.level < x.max && (x.level > 0 || x.kind === "airfield"));
      if (f) f.level = Math.min(f.max, f.level + 1);
      return;
    }
    const level = d.content.rules.air!.facilityLevels[kind as "airfield"];
    air.facilities = [...air.facilities.filter((f) => f.hex !== hex || onWater(f) !== onWater({ kind })), { hex, kind: kind as "airfield", level, max: level }];
    return;
  }
  const logi = d.s.logistics!;
  if (kind === "pipeline") {
    (logi.pipelines ??= []).push({ side, hex });
    return;
  }
  const ports = (logi.ports ??= {});
  const p = (ports[hex] ??= { blocked: 0, used: 0 });
  if (kind === "sweepMines") {
    // A die for every mine: 1 to 3 clears it (55.27).
    const mines = p.mined ?? 0;
    const dice = Array.from({ length: mines }, () => {
      const roll = die(d);
      return one("sweepMines", roll, { side, atMost: 3, got: roll <= 3 });
    });
    p.mined = dice.filter((x) => !x.got).length;
    d.events.push({ type: "MinesSwept", side, hex, swept: mines - p.mined, left: p.mined, dice });
    return;
  }
  p.blocked = Math.max(0, p.blocked + (kind === "blockHarbor" ? 1 : -1));
}

/** An enemy unit in a pipeline hex destroys the pipeline there (52.25). */
export function destroyPipelinesAt(d: Draft, hex: HexId, by: Side) {
  const logi = d.s.logistics;
  if (!logi?.pipelines) return;
  const before = logi.pipelines.length;
  logi.pipelines = logi.pipelines.filter((x) => !(x.hex === hex && x.side !== by));
  if (logi.pipelines.length < before) d.events.push({ type: "PipelineDestroyed", hex, side: otherSide(by) });
}

// ------------------------------------------------------------ wells

function inMovement(state: GameState, side: Side): boolean {
  return state.pending.kind === "movement" && state.pending.side === side;
}

export function poisonError(content: GameContent, state: GameState, side: Side, unitId: string, sweeten: boolean): string | null {
  const w = worksOf(content);
  const u = state.units[unitId];
  if (!w || !state.logistics) return "Only in the Logistics Game";
  if (!u || u.side !== side) return `No unit ${unitId} of yours`;
  if (!inMovement(state, side)) return "Wells are poisoned or sweetened in your own movement";
  if (!limitedWell(content, u.hex)) return "Only the wells of towns, villages and birs can be poisoned or sweetened (52.16)";
  const poisoned = (state.logistics.poisoned ?? []).some((x) => x.hex === u.hex && (x.side === side || x.revealed));
  const cp = sweeten ? w.sweetenCp : w.poisonCp;
  if (sweeten) {
    if (!poisoned) return "The well is not poisoned, as far as you know";
    if (u.cpSpent + cp > unitCpa(content, u)) return "A unit may not go past its CPA sweetening a well (52.17)";
  } else {
    if ((state.logistics.poisoned ?? []).some((x) => x.hex === u.hex && x.side === side)) return "You have already poisoned this well";
    if ((state.logistics.tried ?? []).includes(`well:${u.hex}`)) return "One attempt on a well per Operations Stage (52.16)";
    if (u.cpSpent + cp > unitCpa(content, u)) return "Not enough CP left";
  }
  return null;
}

export function poisonWell(d: Draft, unitId: string, sweeten: boolean) {
  const w = worksOf(d.content)!;
  const u = d.s.units[unitId]!;
  const logi = d.s.logistics!;
  u.cpSpent += sweeten ? w.sweetenCp : w.poisonCp;
  const roll = die(d);
  if (sweeten) {
    const ok = w.sweetenRolls.includes(roll);
    if (ok) logi.poisoned = (logi.poisoned ?? []).filter((x) => x.hex !== u.hex);
    d.events.push({ type: "WellSweetened", hex: u.hex, side: u.side, success: ok, roll, dice: [one("sweeten", roll, { side: u.side, wins: w.sweetenRolls, got: ok })] });
    return;
  }
  (logi.tried ??= []).push(`well:${u.hex}`);
  const ok = w.poisonRolls.includes(roll);
  if (ok) (logi.poisoned ??= []).push({ hex: u.hex, side: u.side, revealed: false });
  d.events.push({ type: "WellPoisoned", hex: u.hex, side: u.side, success: ok, roll, dice: [one("poison", roll, { side: u.side, wins: w.poisonRolls, got: ok })] });
}

// ------------------------------------------------------------ blowing dumps

/** Is the unit asked whether it falls back before an assault? It may blow supplies first (13.25). */
export function mayFallBack(state: GameState, side: Side, unitId: string): boolean {
  const p = state.pending;
  return p.kind === "retreatBeforeAssault" && p.side === side && (p.choices.some((c) => c.units.includes(unitId)) || (p.others ?? []).includes(unitId));
}

/** CP for blowing a dump: a third of the basic CPA, more for each extra third spent (54.14). */
export function blowCp(content: GameContent, u: Unit, extraThirds: number): number {
  return Math.ceil(unitCpa(content, u) / 3) * (1 + extraThirds);
}

export function blowError(content: GameContent, state: GameState, side: Side, unitId: string, extraThirds: number): string | null {
  const w = worksOf(content);
  const u = state.units[unitId];
  if (!w || !state.logistics) return "Only in the Logistics Game";
  if (!u || u.side !== side) return `No unit ${unitId} of yours`;
  if (!inMovement(state, side) && !mayFallBack(state, side, unitId)) return "Dumps are blown in your own movement, or before falling back from an assault (13.25)";
  // Falling back leaves time for the least effort only, and the unit has to go then (54.14).
  if (!inMovement(state, side) && (extraThirds !== 0 || !fallBackHex(content, state, unitId))) return "Falling back it can spend one third of its CPA, and needs somewhere to go (54.14)";
  if (!Number.isInteger(extraThirds) || extraThirds < 0 || extraThirds > 2) return "Spend one, two or three thirds of the CPA";
  if (u.elements.some((e) => e.toe > 0 && ["gun", "antitank", "antiaircraft"].includes(elementType(content, e).kind))) return "Only units without guns may blow a dump (54.14)";
  if (!state.logistics.dumps.some((x) => x.hex === u.hex && x.side === side && !x.dummy)) return "No dump of yours here";
  if ((state.logistics.tried ?? []).includes(`dump:${u.hex}`)) return "One attempt on a dump per hex each phase (54.14)";
  if (u.cpSpent + blowCp(content, u, extraThirds) > unitCpa(content, u)) return "A unit may not go past its CPA blowing a dump (54.14)";
  return null;
}

export function blowDump(d: Draft, unitId: string, extraThirds: number) {
  const { content } = d;
  const w = worksOf(content)!;
  const u = d.s.units[unitId]!;
  const state = d.s as GameState;
  const logi = d.s.logistics!;
  u.cpSpent += blowCp(content, u as Unit, extraThirds);
  (logi.tried ??= []).push(`dump:${u.hex}`);
  const dumps = logi.dumps.filter((x) => x.hex === u.hex && x.side === u.side && !x.dummy);
  const total = dumps.reduce((n, x) => n + KINDS.reduce((m, k) => m + x[k], 0), 0);
  const mods: ThrowMod[] = [{ why: "effort", by: extraThirds }];
  if (u.size === "division" && shellToe(u as Unit) > u.startToe * content.rules.shellFraction) mods.push({ why: "strongUnit", by: 1 });
  else if (stackPoints(content, u as Unit) <= 1) mods.push({ why: "weakUnit", by: -1 });
  if (mapIndex(content).places.get(u.hex)?.majorCity) mods.push({ why: "city", by: -2 });
  else if (total <= 500) mods.push({ why: "smallDump", by: 1 });
  else if (total >= 4000) mods.push({ why: "bigDump", by: -1 });
  const justTaken = dumps.some((x) => x.captured === d.s.clock.turn * 10 + d.s.clock.stage);
  if (justTaken) mods.push({ why: "justTaken", by: 1 });
  else if (!enemyWithin(content, state, u as Unit, 20)) mods.push({ why: "noEnemyNear", by: -1 });
  const roll = die(d);
  const m = mods.reduce((n, x) => n + x.by, roll);
  const table = w.demolition;
  const i = Math.max(0, Math.min(table.percent.length - 1, m - table.fromRoll));
  const percent = m < table.fromRoll ? 0 : table.percent[i]!;
  for (const x of dumps) for (const k of KINDS) x[k] = Math.round(x[k] * (1 - percent / 100) * 100) / 100;
  d.events.push({ type: "DumpBlown", hex: u.hex, side: u.side, roll, modified: m, percent, dice: [one("demolition", roll, { side: u.side, mods, got: percent })] });
}

/** Is an enemy combat unit within `cp` CP of a medium truck's drive? */
function enemyWithin(content: GameContent, state: GameState, u: Unit, cp: number): boolean {
  const enemies = new Set(Object.values(state.units).filter((o) => o.side !== u.side && totalToe(o) > 0).map((o) => o.hex));
  const reach = search(content, u.hex, { cls: "vehicle", budget: cp, blocked: () => false, stopsIn: () => false, ground: state });
  for (const h of reach.cost.keys()) if (enemies.has(h)) return true;
  return false;
}

// ------------------------------------------------------------ siphoning

export function siphonError(content: GameContent, state: GameState, side: Side, fromId: string, toId: string, fuel: number): string | null {
  const w = worksOf(content);
  const a = state.units[fromId];
  const b = state.units[toId];
  const wreck = state.brokenDown.find((x) => x.id === fromId);
  if (w && state.logistics && wreck && b && b.side === side) {
    // Broken-down and abandoned vehicles, the enemy's too, but none that are destroyed (49.17).
    if (!inMovement(state, side)) return "Fuel is siphoned in your own movement (49.17)";
    if (wreck.hex !== b.hex) return "The vehicles must be in its hex";
    if (wreck.destroyed || !(fuel > 0) || fuel > (wreck.fuel ?? 0)) return "They have not that much fuel";
    if ((b.log?.fuel ?? 0) + fuel > fuelCapacity(content, b) + 1e-9) return `${b.name}'s tanks will not hold that much`;
    return b.cpSpent + w.siphonCp > unitCpa(content, b) + Math.max(0, b.cohesion - content.rules.cohesion.limitForOverspend) ? `${b.name} has not the CP` : null;
  }
  if (!w || !state.logistics) return "Only in the Logistics Game";
  if (!a || !b || a.side !== side || b.side !== side || a.id === b.id) return "Pick two of your units";
  if (!inMovement(state, side)) return "Fuel is siphoned in your own movement (49.17)";
  if (a.hex !== b.hex) return "Both units must be in one hex";
  if (!(fuel > 0) || fuel > (a.log?.fuel ?? 0)) return `${a.name} has not that much fuel`;
  if ((b.log?.fuel ?? 0) + fuel > fuelCapacity(content, b) + 1e-9) return `${b.name}'s tanks will not hold that much`;
  for (const u of [a, b]) if (u.cpSpent + w.siphonCp > unitCpa(content, u) + Math.max(0, u.cohesion - content.rules.cohesion.limitForOverspend)) return `${u.name} has not the CP`;
  return null;
}

export function siphon(d: Draft, fromId: string, toId: string, fuel: number) {
  const w = worksOf(d.content)!;
  const b = d.s.units[toId]! as Mut<Unit>;
  const wreck = d.s.brokenDown.find((x) => x.id === fromId);
  if (wreck) {
    wreck.fuel = Math.round(((wreck.fuel ?? 0) - fuel) * 100) / 100;
    b.log!.fuel += fuel;
    b.cpSpent += w.siphonCp;
    d.events.push({ type: "Siphoned", from: fromId, to: toId, fuel });
    return;
  }
  const a = d.s.units[fromId]! as Mut<Unit>;
  a.log!.fuel -= fuel;
  b.log!.fuel += fuel;
  a.cpSpent += w.siphonCp;
  b.cpSpent += w.siphonCp;
  d.events.push({ type: "Siphoned", from: fromId, to: toId, fuel });
}

// ------------------------------------------------------------ dumps

/** Why the unit cannot build a supply dump in its hex (24.9), or null. */
export function dumpError(content: GameContent, state: GameState, side: Side, unitId: string): string | null {
  const rule = content.rules.construction?.dump;
  const u = state.units[unitId];
  if (!rule || !state.logistics) return "Only in the Logistics Game";
  if (!u || u.side !== side) return `No unit ${unitId} of yours`;
  if (!inMovement(state, side)) return "Dumps are built in your own movement";
  if (totalToe(u) < 1) return "It takes a unit with some strength";
  if (realDumpAt(content, state, side, u.hex)) return "There is a dump here already";
  if (u.cpSpent + rule.cp > unitCpa(content, u)) return "Not enough CP left";
  if (availableAt(content, state, side, u.hex, "stores") < rule.stores) return `It takes ${rule.stores} stores in the hex`;
  return null;
}

export function buildDump(d: Draft, unitId: string) {
  const u = d.s.units[unitId]!;
  const rule = d.content.rules.construction!.dump!;
  u.cpSpent += rule.cp;
  takeAt(d, u.side, u.hex, "stores", rule.stores, unitId);
  // A dummy becomes a real one.
  d.s.logistics!.dumps = d.s.logistics!.dumps.filter((x) => !(x.hex === u.hex && x.side === u.side && x.dummy));
  putInDump(d, u.side, u.hex, NO_SUPPLIES);
  d.events.push({ type: "DumpBuilt", side: u.side, hex: u.hex, unitId });
}

// ------------------------------------------------------------ dummy dumps

/** Why the unit cannot set up a dummy supply dump in its hex (24.9), or null. */
export function dummyDumpError(content: GameContent, state: GameState, side: Side, unitId: string): string | null {
  const cp = content.rules.construction?.dummyDumpCp;
  const u = state.units[unitId];
  if (cp === undefined || !state.logistics) return "Only in the Logistics Game";
  if (!u || u.side !== side) return `No unit ${unitId} of yours`;
  if (!inMovement(state, side)) return "Dummy dumps are set up in your own movement";
  if (totalToe(u) <= 0) return "It takes a unit with some strength";
  if (state.logistics.dumps.some((x) => x.hex === u.hex && x.side === side)) return "You already have a dump here";
  if (u.cpSpent + cp > unitCpa(content, u)) return "Not enough CP left";
  // Never more dummies than half the real dumps (24.17).
  const own = state.logistics.dumps.filter((x) => x.side === side && !x.loose);
  const dummies = own.filter((x) => x.dummy).length;
  if (content.rules.construction?.dump && (dummies + 1) * 2 > own.length - dummies) return "Only one dummy dump for every two real ones (24.17)";
  return null;
}

export function buildDummyDump(d: Draft, unitId: string) {
  const u = d.s.units[unitId]!;
  u.cpSpent += d.content.rules.construction!.dummyDumpCp!;
  d.s.logistics!.dumps.push({ id: `dp${d.s.nextId++}`, side: u.side, hex: u.hex, ammo: 0, fuel: 0, stores: 0, water: 0, dummy: true });
  d.events.push({ type: "DummyDumpBuilt", side: u.side, hex: u.hex, unitId });
}
