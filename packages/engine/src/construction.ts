/**
 * Engineers, construction, fortifications and minefields (23-26).
 *
 * - In its Construction Segment (taken as the start of the side's own phase,
 *   before anything has moved) a side may start a project in a hex: a real
 *   or dummy minefield with an engineer, or a fortification level with an
 *   engineer and an infantry battalion. The units may not spend CP; each
 *   quiet Stage outside a storm counts, and the work is done after enough
 *   Stages. A unit that leaves abandons the project.
 * - Entering a minefield costs extra CP (less with engineers along).
 *   Vehicles entering an enemy minefield without engineers may lose a point.
 *   A minefield is revealed when the enemy enters it; a dummy is then lifted
 *   at the end of the phase. Engineers who spend a Stage in an enemy
 *   minefield clear it. Defenders fighting in their own minefield get a
 *   column in their favour.
 * - Fortification levels come from the map (major cities) or construction.
 *
 * In the Logistics Game the work takes stores and ammunition when it starts,
 * and water in hot weather; under abstract logistics it is free (32.11).
 */
import type { HexId } from "./hex.js";
import type { GameContent, Side } from "./content.js";
import { otherSide } from "./content.js";
import type { Draft, Mut } from "./draft.js";
import type { DiceThrow } from "./dice.js";
import { one } from "./dice.js";
import { die } from "./draft.js";
import { mapIndex } from "./map-index.js";
import { zocMap } from "./movement.js";
import type { GameState, Minefield, ProjectKind, Unit } from "./state.js";
import { armorOf, elementType, isMotorized, unitCpa } from "./units.js";
import { weatherAt } from "./weather.js";
import { AIR_WORKS, airWorkError, finishWork, payForSite, payForWork, siteSupplyError, siteWatered, WORK_KINDS, workError, workStages } from "./fieldworks.js";
import { beginSite, engineerBattalion, finishSite, railroadOnly, roadOnly, SITE_KINDS, siteError } from "./sites.js";

type MUnit = Mut<Unit>;

/** Has the unit engineers: an engineer sub-unit or a headquarters with engineering capability (23.1)? */
export function hasEngineers(content: GameContent, u: Unit): boolean {
  return u.elements.some((e) => {
    if (e.toe <= 0) return false;
    const t = elementType(content, e);
    return t.kind === "engineer" || t.engineering === true;
  });
}

/** Can the unit deal with minefields: engineers, or a battalion with enough mine-clearing tanks (23.15, 24.18)? */
export function clearsMines(content: GameContent, u: Unit): boolean {
  if (hasEngineers(content, u)) return true;
  const least = Math.min(...u.elements.map((e) => elementType(content, e).mineClearing ?? Infinity));
  return u.elements.reduce((n, e) => n + (elementType(content, e).mineClearing ? e.toe : 0), 0) >= least;
}

/** Will the unit spend a Stage on taking up mines: not the companies that only build railroads or roads (23.13)? */
const sapper = (content: GameContent, u: Unit) => clearsMines(content, u) && !railroadOnly(content, u) && !roadOnly(content, u);

/** Can the unit see others through a minefield: an engineer battalion, a Commonwealth headquarters with engineers, or enough mine-clearing tanks (23.15, 26.24, 26.25)? */
function opensMines(content: GameContent, u: Unit): boolean {
  return clearsMines(content, u) && (!hasEngineers(content, u) || engineerBattalion(content, u, "commonwealth"));
}

/** Such engineers in the unit, or gone ahead into the hex it enters (26.24). */
function minesHandled(content: GameContent, state: Pick<GameState, "units">, unit: Unit, hex: HexId): boolean {
  return opensMines(content, unit) || engineersIn(content, state, unit.side, hex);
}

/** Nothing but engineers, of whatever size: they know their way (26.24). */
function onlyEngineers(content: GameContent, u: Unit): boolean {
  const els = u.elements.filter((e) => e.toe > 0);
  return els.length > 0 && els.every((e) => elementType(content, e).kind === "engineer");
}

/** The current fortification level of a hex. */
export function fortLevel(content: GameContent, state: Pick<GameState, "fortLevels">, hex: HexId): number {
  const set = state.fortLevels?.[hex];
  if (set !== undefined) return set;
  return mapIndex(content).hexes.get(hex)?.place?.fortification ?? 0;
}

/** A fortification that was built, not a major city's own defences. */
export function builtFort(content: GameContent, state: Pick<GameState, "fortLevels">, hex: HexId): boolean {
  return !mapIndex(content).hexes.get(hex)?.place?.majorCity && fortLevel(content, state, hex) > 0;
}

export function minefieldAt(state: Pick<GameState, "minefields">, hex: HexId): Minefield | undefined {
  return state.minefields?.find((m) => m.hex === hex);
}

/** Extra CP for this unit to enter the hex because of a minefield (6.3, 26.2). */
export function minefieldCost(content: GameContent, state: GameState, unit: Unit, hex: HexId): number {
  const rules = content.rules.construction;
  const m = minefieldAt(state, hex);
  // The enemy pays for a dummy too, until it is revealed and lifted (26.23).
  if (!rules || !m) return 0;
  // Unless it is engineers itself, a battalion of them must be with the unit: part of it, or gone ahead into the minefield (26.24).
  const eng = onlyEngineers(content, unit) || minesHandled(content, state, unit, hex);
  const vehicle = isMotorized(content, unit) || unit.elements.some((e) => e.toe > 0 && ["tank", "recce", "gun", "antitank", "antiaircraft"].includes(elementType(content, e).kind));
  const c = rules.minefieldCost;
  if (m.side === unit.side) return eng ? c.friendly.withEngineer : vehicle ? c.friendly.vehicle : c.friendly.foot;
  if (eng) return vehicle ? c.enemy.vehicleWithEngineer : c.enemy.footWithEngineer;
  if (!vehicle) return c.enemy.foot;
  return c.enemy.vehicle ?? unitCpa(content, unit);
}

/** Extra CP for trucks on their own to enter the hex, with the CPA they have (26.21, 26.24). */
export function truckMineCost(content: GameContent, state: GameState, side: Side, hex: HexId, cpa: number): number {
  const c = content.rules.construction?.minefieldCost;
  const m = minefieldAt(state, hex);
  if (!c || !m) return 0;
  const eng = engineersIn(content, state, side, hex);
  if (m.side === side) return eng ? c.friendly.withEngineer : c.friendly.vehicle;
  return eng ? c.enemy.vehicleWithEngineer : (c.enemy.vehicle ?? cpa);
}

function engineersIn(content: GameContent, state: Pick<GameState, "units">, side: Side, hex: HexId): boolean {
  return Object.values(state.units).some((u) => u.side === side && u.hex === hex && opensMines(content, u));
}

/** Trucks have driven along `path`: reveal the enemy's minefields on it and roll once in each for the lot. `lose` takes a point away (26.25). */
export function trucksInMines(d: Draft, side: Side, path: readonly HexId[], what: string, lose: () => void) {
  const rules = d.content.rules.construction;
  if (!rules) return;
  for (const hex of path.slice(1)) {
    const m = d.s.minefields.find((x) => x.hex === hex && x.side !== side);
    if (!m) continue;
    m.revealed = true;
    const dice: DiceThrow[] = [];
    let hit = false;
    if (!m.dummy && !engineersIn(d.content, d.s as GameState, side, hex)) {
      const roll = die(d);
      hit = rules.mineLossRolls.includes(roll);
      dice.push(one("mines", roll, { side, wins: rules.mineLossRolls, got: hit }));
      if (hit) lose();
    }
    d.events.push({ type: "TrucksInMinefield", side, what, hex, dummy: m.dummy, lost: hit, ...(dice.length > 0 ? { dice } : {}) });
  }
}

/** A unit has moved along `path`: reveal minefields it entered, and roll for vehicle losses (26.15, 26.25). */
export function enterMinefields(d: Draft, unit: MUnit, path: readonly HexId[]) {
  const rules = d.content.rules.construction;
  if (!rules) return;
  for (const hex of path.slice(1)) {
    const m = d.s.minefields.find((x) => x.hex === hex && x.side !== unit.side);
    if (!m) continue;
    m.revealed = true;
    let losses = 0;
    const dice: DiceThrow[] = [];
    if (!m.dummy && !minesHandled(d.content, d.s as GameState, unit as Unit, hex)) {
      // One die per vehicle battalion: tanks, or motorized infantry.
      const motorized = isMotorized(d.content, unit as Unit);
      const entries = unit.elements.filter((e) => {
        if (e.toe <= 0) return false;
        const k = elementType(d.content, e).kind;
        return k === "tank" || (motorized && k === "infantry");
      });
      for (const e of entries) {
        const roll = die(d);
        const hit = rules.mineLossRolls.includes(roll);
        dice.push(one("mines", roll, { side: unit.side, wins: rules.mineLossRolls, got: hit }));
        if (hit && e.toe > 0) {
          e.toe -= 1;
          losses++;
        }
      }
      d.s.totals[unit.side].toeLost += losses;
    }
    d.events.push({ type: "MinefieldEntered", unitId: unit.id, hex, dummy: m.dummy, losses, ...(dice.length > 0 ? { dice } : {}) });
  }
}

/** End of a phase: revealed dummy minefields are lifted (26.14, 26.23). */
export function liftRevealedDummies(d: Draft) {
  d.s.minefields = d.s.minefields.filter((m) => !(m.dummy && m.revealed));
}

/**
 * Dummy tanks are found out by a close assault on their hex, or by anti-armor
 * fire that leaves no real armor there (16.46).
 */
export function dummyTanksExposed(d: Draft, hex: HexId, assault: boolean) {
  const content = d.content;
  for (const t of [...d.s.dummyTanks]) {
    if (t.hex !== hex) continue;
    const armor = Object.values(d.s.units).some((u) => u.side === t.side && u.hex === hex && u.elements.some((e) => e.toe > 0 && armorOf(content, u, e) > 0));
    if (assault || !armor) d.s.dummyTanks = d.s.dummyTanks.filter((x) => x.id !== t.id);
  }
}

/** Column shift in the defender's favour when the fight is in its minefield or the attackers stand in one (26.26). */
export function minefieldDefenceShift(content: GameContent, state: GameState, attackerSide: Side, attackerHexes: readonly HexId[], target: HexId): number {
  const rules = content.rules.construction;
  if (!rules) return 0;
  const defender = otherSide(attackerSide);
  const inOwn = state.minefields.some((m) => m.hex === target && m.side === defender && !m.dummy);
  const attackersInEnemy = attackerHexes.some((h) => state.minefields.some((m) => m.hex === h && m.side === defender && !m.dummy));
  return inOwn || attackersInEnemy ? rules.minefieldShift : 0;
}

/** Projects that change the same thing in a hex, so that only one of them can be under way. */
const SAME_SITE: readonly (readonly ProjectKind[])[] = [
  ["minefield", "dummyMinefield", "liftMines"],
  ["railroad", "railRepair", "railCut"],
  ["repairFacility", "dismantleFacility", "rebuildFacility"],
  ["blockHarbor", "clearHarbor", "sweepMines"],
];

/** Next to work on a fortification there is room for no other; two different works may go on side by side (24.46). */
function otherWorkHere(state: GameState, hex: HexId, kind: ProjectKind): string | null {
  const here = state.projects.filter((p) => p.hex === hex);
  if (here.length === 0) return null;
  if (kind === "fortification" || here.some((p) => p.kind === "fortification")) return "Nothing else is built in a hex while its fortification is worked on (24.46)";
  const site = AIR_WORKS.includes(kind) ? AIR_WORKS : (SAME_SITE.find((s) => s.includes(kind)) ?? [kind]);
  return here.some((p) => site.includes(p.kind)) ? "Such work is already going on in that hex" : null;
}

/** Why the units cannot start this project, or null. */
export function constructionError(content: GameContent, state: GameState, side: Side, kind: ProjectKind, unitIds: readonly string[], squadronId?: string): string | null {
  const rules = content.rules.construction;
  if (!rules) return "No construction in this scenario";
  if (AIR_WORKS.includes(kind)) {
    const units = unitIds.map((id) => state.units[id]);
    if (units.some((u) => !u || u.side !== side)) return "Choose your own units";
    const sq = squadronId ? state.air?.squadrons.find((s) => s.id === squadronId) : undefined;
    const hex = units[0]?.hex ?? sq?.hex;
    if (!hex) return "Choose the builders";
    if (units.some((u) => u!.hex !== hex)) return "All the builders must be in one hex";
    if (units.some((u) => u!.pinned)) return "Pinned units cannot build (24.23)";
    if (units.some((u) => state.projects.some((p) => p.units.includes(u!.id))) || (squadronId && state.projects.some((p) => p.squadronId === squadronId))) return "A unit can work on one project at a time (24.15)";
    const busy = otherWorkHere(state, hex, kind);
    if (busy) return busy;
    return airWorkError(content, state, side, kind, hex, units as Unit[], squadronId, zocMap(content, state, otherSide(side)));
  }
  const units = unitIds.map((id) => state.units[id]);
  if (units.length === 0 || units.some((u) => !u || u.side !== side)) return "Choose your own units";
  const hex = units[0]!.hex;
  if (units.some((u) => u!.hex !== hex)) return "All the builders must be in one hex";
  if (units.some((u) => u!.pinned)) return "Pinned units cannot build (24.23)";
  if (kind === "dummyTanks") {
    // Dummy tank battalions (16.4): no Italians, a few per side, one per hex; free under abstract logistics.
    const max = content.rules.patrol?.maxDummyTanks ?? 0;
    if (units.every((u) => u!.nation === "italian")) return "Italian formations may not use dummy tanks (16.43)";
    if (state.dummyTanks.filter((t) => t.side === side).length >= max) return `No more than ${max} dummy tank battalions at a time`;
    if (state.dummyTanks.some((t) => t.hex === hex && t.side === side)) return "Only one dummy tank battalion per hex";
    return siteSupplyError(content, state, side, kind, hex);
  }
  if (units.some((u) => state.projects.some((p) => p.units.includes(u!.id)))) return "A unit can work on one project at a time (24.15)";
  const busy = otherWorkHere(state, hex, kind);
  if (busy) return busy;
  if (SITE_KINDS.includes(kind)) return siteError(content, state, side, kind, units as Unit[]);
  if (kind === "liftMines") {
    if (!units.some((u) => sapper(content, u!))) return "Mines are lifted by engineers (26.13)";
    return state.minefields.some((m) => m.side === side && m.hex === hex) ? null : "You have no minefield here";
  }
  if (!units.some((u) => hasEngineers(content, u!))) return "Construction needs engineers";
  if (units.every((u) => !hasEngineers(content, u!) || railroadOnly(content, u!) || roadOnly(content, u!))) return "Those companies only work on railroads or on roads (23.13)";
  if (WORK_KINDS.includes(kind)) return workError(content, state, side, kind, units as Unit[]);
  const info = mapIndex(content).hexes.get(hex)!;
  const enemyZoc = zocMap(content, state, otherSide(side));
  if (kind === "minefield" || kind === "dummyMinefield") {
    if (!rules.minefieldTerrain.includes(info.terrain.id) || info.place?.majorCity) return "Minefields can be laid only in clear, gravel or rough hexes outside major cities (24.35)";
    if (minefieldAt(state, hex)) return "That hex already has a minefield";
    if (enemyZoc.has(hex)) return "Not in an enemy-controlled hex (24.36)";
    return siteSupplyError(content, state, side, kind, hex);
  }
  // Fortification: engineers plus an infantry battalion of a few points (24.42).
  const infantry = units.some((u) => u!.elements.some((e) => elementType(content, e).kind === "infantry" && e.toe >= rules.fortInfantryMinToe));
  if (!infantry) return `A fortification needs an infantry battalion of ${rules.fortInfantryMinToe} or more TOE points`;
  const base = info.place?.majorCity ? (info.place.fortification ?? 0) : rules.maxBuiltFortLevel;
  const now = fortLevel(content, state, hex);
  if (now >= base) return "The fortification is already at its highest level";
  const rebuilding = info.place?.majorCity === true;
  if (!rebuilding && rules.noFortTerrain.includes(info.terrain.id)) return "No fortifications in that terrain (24.44)";
  // One that was shelled or bombed down may be rebuilt there (24.45).
  if (!rebuilding && now === 0 && state.fortLevels[hex] === undefined && enemyZoc.has(hex)) return "New fortifications cannot be started in an enemy zone of control (24.44)";
  return siteSupplyError(content, state, side, kind, hex);
}

export function startConstruction(d: Draft, side: Side, kind: ProjectKind, unitIds: readonly string[], squadronId?: string) {
  const rules = d.content.rules.construction!;
  const hex = unitIds.length > 0 ? d.s.units[unitIds[0]!]!.hex : d.s.air!.squadrons.find((s) => s.id === squadronId)!.hex;
  payForSite(d, side, kind, hex);
  if (kind === "dummyTanks") {
    d.s.dummyTanks.push({ id: `dt${d.s.nextId++}`, side, hex });
    d.events.push({ type: "ConstructionDone", side, hex, kind });
    return;
  }
  if (SITE_KINDS.includes(kind)) {
    d.s.projects.push({ id: `pj${d.s.nextId++}`, side, hex, kind, units: [...unitIds], stages: 0, ...beginSite(d, side, kind, unitIds) });
    d.events.push({ type: "ConstructionStarted", side, hex, kind, units: [...unitIds] });
    return;
  }
  // Pipelines and harbor work take one Construction Phase and are paid for at once (52.24, 55.22).
  if (WORK_KINDS.includes(kind)) payForWork(d, side, kind, hex);
  const needed = WORK_KINDS.includes(kind) ? workStages(d.content, kind) : kind === "fortification" ? rules.fortStages : rules.minefieldStages;
  d.s.projects.push({ id: `pj${d.s.nextId++}`, side, hex, kind, units: [...unitIds], ...(squadronId ? { squadronId } : {}), stages: 0, needed });
  d.events.push({ type: "ConstructionStarted", side, hex, kind, units: [...unitIds] });
}

/** End of an Operations Stage: count construction, finish what is done, and let engineers clear enemy minefields. */
export function constructionStep(d: Draft) {
  const { content } = d;
  const rules = content.rules.construction;
  if (!rules) return;
  const state = d.s as GameState;
  const keep: typeof d.s.projects = [];
  for (const p of d.s.projects) {
    const units = p.units.map((id) => d.s.units[id]);
    const sq = p.squadronId ? d.s.air?.squadrons.find((s) => s.id === p.squadronId) : undefined;
    if (units.some((u) => !u || u.hex !== p.hex) || (p.squadronId && sq?.hex !== p.hex)) {
      d.events.push({ type: "ConstructionHalted", side: p.side, hex: p.hex, kind: p.kind, abandoned: true });
      continue;
    }
    const w = weatherAt(content, state.weather, p.hex);
    const counts = units.every((u) => u!.cpSpent === 0 && !u!.pinned && !u!.pinnedThisStage) && !(sq && (d.s.air?.moved ?? []).includes(sq.id)) && w !== "sandstorm" && w !== "rainstorm" && siteWatered(d, p.side, p.hex);
    if (!counts) {
      d.events.push({ type: "ConstructionHalted", side: p.side, hex: p.hex, kind: p.kind, abandoned: false });
      keep.push(p);
      continue;
    }
    p.stages += 1;
    if (p.stages < p.needed) {
      keep.push(p);
      continue;
    }
    if (SITE_KINDS.includes(p.kind)) {
      finishSite(d, p.side, p.kind, p.hex, p.hexes);
      d.events.push({ type: "ConstructionDone", side: p.side, hex: p.hex, kind: p.kind, ...(p.hexes ? { hexes: [...p.hexes] } : {}) });
    } else if (WORK_KINDS.includes(p.kind)) {
      finishWork(d, p.side, p.kind, p.hex);
      d.events.push({ type: "ConstructionDone", side: p.side, hex: p.hex, kind: p.kind });
    } else if (p.kind === "liftMines") {
      // Its own minefield, when the owner wants it gone (24.38, 26.13).
      if (state.minefields.some((m) => m.hex === p.hex && m.side === p.side)) d.events.push({ type: "MinefieldCleared", hex: p.hex, side: p.side, by: p.side });
      d.s.minefields = d.s.minefields.filter((m) => m.hex !== p.hex || m.side !== p.side);
    } else if (p.kind === "fortification") {
      const level = fortLevel(content, state, p.hex) + 1;
      d.s.fortLevels[p.hex] = level;
      d.events.push({ type: "ConstructionDone", side: p.side, hex: p.hex, kind: p.kind, level });
    } else {
      d.s.minefields.push({ id: `mf${d.s.nextId++}`, side: p.side, hex: p.hex, dummy: p.kind === "dummyMinefield", revealed: false });
      d.events.push({ type: "ConstructionDone", side: p.side, hex: p.hex, kind: p.kind });
    }
  }
  d.s.projects = keep;
  // Engineers spending a whole quiet Stage in an enemy minefield clear it (23.22, 26.13).
  d.s.minefields = d.s.minefields.filter((m) => {
    const sappers = Object.values(state.units).some((u) => u.side !== m.side && u.hex === m.hex && u.cpSpent === 0 && sapper(content, u));
    if (sappers && !m.dummy) d.events.push({ type: "MinefieldCleared", hex: m.hex, side: m.side, by: otherSide(m.side) });
    return !(sappers && !m.dummy);
  });
}
