/**
 * Roads, railroads and repair facilities (24.5, 24.6, 24.8).
 *
 * - Roads: the unfinished stretches on the map can be finished, hex by hex,
 *   by engineers or by an infantry battalion; engineers in strength finish
 *   the hex they are in and two next to it in one Stage.
 * - Railroad: only the railroad construction companies lay track, always at
 *   the end of the line. Any engineers of the side that runs the trains can
 *   mend destroyed track, and engineers or infantry of either side destroy it
 *   by spending a quiet Stage on it.
 * - Repair facilities: engineers build temporary ones in towns, villages and
 *   major cities, take them down again for some of the material, and rebuild
 *   the facility of a city whose defences were bombed down. A side has two
 *   temporary ones at most; the enemy's can be destroyed by troops in the hex.
 *
 * All of it is construction (24.1): it starts before anything has moved, the
 * builders spend no CP, and in the Logistics Game the supplies are paid at
 * the start.
 */
import type { GameContent, RepairFacility, Side, Supplies } from "./content.js";
import { otherSide } from "./content.js";
import type { Draft } from "./draft.js";
import type { HexId } from "./hex.js";
import { edgeKey, neighbourIds } from "./hex.js";
import { mapIndex } from "./map-index.js";
import { zocMap } from "./movement.js";
import type { GameState, Project, ProjectKind, Unit } from "./state.js";
import { elementType, isCombatUnit } from "./units.js";
import { availableAt, NO_SUPPLIES, putInDump, takeAt } from "./logistics.js";
import { fortLevel } from "./construction.js";
import { linkAt, nextRailHex, railAt, railLaid, roadToBuild } from "./works.js";

export const SITE_KINDS: readonly ProjectKind[] = ["road", "railroad", "railRepair", "railCut", "repairFacility", "dismantleFacility", "rebuildFacility"];
type Facility = NonNullable<NonNullable<GameState["workshops"]>["list"]>[number];

const rulesOf = (content: GameContent) => content.rules.construction?.sites;

// ------------------------------------------------------------ builders

/** The engineers in the units: a battalion of them, a company or a headquarters with engineers, or none. */
function engineersIn(content: GameContent, units: readonly Unit[]): "battalion" | "company" | null {
  let best: "company" | null = null;
  for (const u of units) {
    for (const e of u.elements) {
      if (e.toe <= 0) continue;
      const t = elementType(content, e);
      if (t.kind !== "engineer" && !t.engineering) continue;
      const size = u.members.find((m) => m.id === e.group)?.size ?? (u.elements.filter((x) => x.toe > 0).length === 1 ? u.size : (t.size ?? "battalion"));
      if (t.kind !== "hq" && size !== "company" && size !== "hq") return "battalion";
      best = "company";
    }
  }
  return best;
}

/** A battalion of engineers in the unit, or a headquarters with engineers; of the Commonwealth's only, where `hq` says so (23.24, 26.24, 26.25). */
export function engineerBattalion(content: GameContent, unit: Unit, hq: "any" | "commonwealth"): boolean {
  if (engineersIn(content, [unit]) === "battalion") return true;
  if (hq === "commonwealth" && unit.side !== "commonwealth") return false;
  return unit.elements.some((e) => e.toe > 0 && elementType(content, e).kind === "hq" && elementType(content, e).engineering === true);
}

/** An infantry battalion with this many points in it (24.53, 24.66). */
function infantryIn(content: GameContent, units: readonly Unit[], toe: number): boolean {
  return units.some((u) => u.elements.some((e) => elementType(content, e).kind === "infantry" && !elementType(content, e).engineering && e.toe >= toe));
}

/** The railroad companies do nothing but lay and mend track (24.61). */
export function railroadOnly(content: GameContent, unit: Pick<Unit, "id">): boolean {
  return rulesOf(content)?.rail.builders.includes(unit.id) ?? false;
}

/** The South African road construction unit works on roads alone (23.13). */
export function roadOnly(content: GameContent, unit: Pick<Unit, "id">): boolean {
  return rulesOf(content)?.road.only?.includes(unit.id) ?? false;
}

// ------------------------------------------------------------ facilities

/** Every repair facility on the map now. */
export function repairFacilities(content: GameContent, state: Pick<GameState, "workshops">): readonly Facility[] {
  return state.workshops?.list ?? (content.scenario.repairFacilities ?? []).map((f) => {
    const side = content.scenario.control[f.hex];
    return side ? { ...f, side } : f;
  });
}

function isTemporary(content: GameContent, state: GameState, hex: HexId): boolean {
  return repairFacilities(content, state).some((f) => f.hex === hex && f.kind === "temporary");
}

/** Out of use this Stage: bombed (22.34b), or being taken down (24.88). */
export function facilityClosed(state: GameState, f: RepairFacility): boolean {
  return (state.workshops?.out?.includes(f.hex) ?? false) || state.projects.some((p) => p.hex === f.hex && p.kind === "dismantleFacility");
}

/** The level that counts for repairs in a city: its fortification now, or what it had fallen to until the facility is rebuilt (22.34a, 24.84). */
export function facilityLevel(content: GameContent, state: GameState, hex: HexId): number {
  return Math.min(fortLevel(content, state, hex), state.workshops?.damage?.[hex] ?? Infinity);
}

/** A city's level fell: its repair facility suffers with it. */
export function facilityHit(d: Draft, hex: HexId, level: number) {
  const state = d.s as GameState;
  if (!repairFacilities(d.content, state).some((f) => f.hex === hex)) return;
  const damage = state.workshops?.damage ?? {};
  d.s.workshops = { ...d.s.workshops, damage: { ...damage, [hex]: Math.min(level, damage[hex] ?? Infinity) } };
}

/** Bombs on a temporary facility outside a major city put it out of action for the Stage (22.34b, 41.37). */
export function facilityBombed(d: Draft, hex: HexId): boolean {
  const state = d.s as GameState;
  if (mapIndex(d.content).places.get(hex)?.majorCity || !isTemporary(d.content, state, hex)) return false;
  d.s.workshops = { ...d.s.workshops, out: [...(state.workshops?.out ?? []).filter((h) => h !== hex), hex] };
  d.events.push({ type: "FacilityClosed", hex, side: state.control[hex] ?? null });
  return true;
}

/** Start of a Stage: bombed facilities work again. */
export function reopenFacilities(d: Draft) {
  if (d.s.workshops?.out) {
    const { out: _out, ...rest } = d.s.workshops;
    d.s.workshops = rest;
  }
}

/** Why the unit cannot destroy a temporary repair facility of the enemy's in its hex, or null (24.81). */
export function destroyFacilityError(content: GameContent, state: GameState, side: Side, unitId: string): string | null {
  const u = state.units[unitId];
  if (!u || u.side !== side) return `No unit ${unitId} of yours`;
  if (state.pending.kind !== "movement" || state.pending.side !== side) return "Only in your own movement";
  if (!isCombatUnit(content, u)) return "It takes a combat unit";
  if (!repairFacilities(content, state).some((f) => f.hex === u.hex && f.kind === "temporary" && f.side === otherSide(side))) return "No temporary repair facility of the enemy's here";
  return null;
}

export function setFacilities(d: Draft, list: readonly Facility[]) {
  d.s.workshops = { ...d.s.workshops, list: list.map((f) => ({ ...f })) };
}

export function destroyFacility(d: Draft, side: Side, unitId: string) {
  const { hex } = d.s.units[unitId]!;
  setFacilities(d, repairFacilities(d.content, d.s as GameState).filter((f) => f.hex !== hex));
  d.s.projects = d.s.projects.filter((p) => !(p.hex === hex && (p.kind === "dismantleFacility" || p.kind === "rebuildFacility")));
  d.events.push({ type: "FacilityDestroyed", hex, side: otherSide(side) });
}

// ------------------------------------------------------------ roads and track

/** Hexes the builders can work on together: their own, then those next to it, up to `most`. */
function stretch(hex: HexId, most: number, wanted: (h: HexId) => boolean, joined: (h: HexId) => boolean): HexId[] {
  const out = wanted(hex) ? [hex] : [];
  if (most > 1) for (const n of neighbourIds(hex)) if (out.length < most && wanted(n) && joined(n)) out.push(n);
  return out.slice(0, most);
}

/** The road or railroad hexes these units would work on, before supplies are counted. */
function hexesFor(content: GameContent, state: GameState, side: Side, kind: ProjectKind, units: readonly Unit[]): HexId[] {
  const r = rulesOf(content)!;
  const hex = units[0]!.hex;
  const zoc = zocMap(content, state, otherSide(side));
  const enemies = new Set(Object.values(state.units).filter((u) => u.side !== side).map((u) => u.hex));
  const mine = (h: HexId) => !zoc.has(h) && !enemies.has(h) && !state.projects.some((p) => p.hexes?.includes(h));
  if (kind === "road") {
    const eng = engineersIn(content, units);
    const inf = infantryIn(content, units, r.road.infantryToe);
    if (!eng && !inf) return [];
    const most = eng === "battalion" || (eng && inf) ? r.road.together : 1;
    const { unfinished: { roads }, links } = mapIndex(content);
    return stretch(hex, most, (h) => mine(h) && roadToBuild(content, state.works, h), (h) => roads.has(edgeKey(hex, h)) || links.get(edgeKey(hex, h))?.road === true);
  }
  if (kind === "railRepair") {
    const cut = state.works?.railsCut ?? [];
    // The other side mends what it holds of the line (54.42).
    const ours = (h: HexId) => side === r.rail.side || (state.works?.railHeld ?? []).includes(h);
    return stretch(hex, r.rail.repairHexes, (h) => mine(h) && cut.includes(h) && ours(h), () => true);
  }
  return [hex];
}

/** Supplies for the work, or null when it is free. */
function costOf(content: GameContent, kind: ProjectKind, hexes: number): { stores: number; fuel: number } | null {
  const r = rulesOf(content)!;
  switch (kind) {
    case "road":
      return { stores: r.road.stores * hexes, fuel: 0 };
    case "railroad":
    case "railRepair":
      return { stores: r.rail.stores * hexes, fuel: 0 };
    case "repairFacility":
      return r.facility.build;
    case "rebuildFacility":
      return r.facility.rebuild;
    default:
      return null;
  }
}

/** Why the units cannot start this work, or null; the caller has checked that they are the side's, in one hex, free and not pinned. */
export function siteError(content: GameContent, state: GameState, side: Side, kind: ProjectKind, units: readonly Unit[]): string | null {
  const r = rulesOf(content);
  if (!r) return "Not in this scenario";
  const hex = units[0]!.hex;
  const idx = mapIndex(content);
  const eng = engineersIn(content, units);
  const enemyZoc = zocMap(content, state, otherSide(side));
  let hexes: HexId[] = [hex];
  switch (kind) {
    case "road":
      if (!idx.unfinished.roadHexes.has(hex) && !state.works?.roadsCut?.length) return "There is no unfinished road here, nor a destroyed one (24.51)";
      if (!eng && !infantryIn(content, units, r.road.infantryToe)) return `Roads are built by engineers or an infantry battalion of ${r.road.infantryToe} or more TOE points (24.53)`;
      hexes = hexesFor(content, state, side, kind, units);
      if (hexes.length === 0) return enemyZoc.has(hex) ? "Not in an enemy-controlled hex (24.55)" : "There is no unfinished or destroyed road here";
      break;
    case "railroad": {
      if (!units.some((u) => railroadOnly(content, u))) return "Only the railroad construction companies lay new track (24.61)";
      const next = nextRailHex(content, state.works);
      if (!next) return "The railroad is finished";
      if (hex !== next) return `The next railroad hex to build is ${next} (24.67)`;
      if (enemyZoc.has(hex)) return "Not in an enemy-controlled hex (24.65)";
      break;
    }
    case "railRepair":
      if (!eng) return "Track is mended by engineers (24.61)";
      hexes = hexesFor(content, state, side, kind, units);
      if (hexes.length === 0) return "No destroyed track in reach that the enemy does not control (24.65)";
      break;
    case "railCut":
      if (!eng && !infantryIn(content, units, r.rail.cutInfantryToe)) return `Track is destroyed by engineers or infantry of ${r.rail.cutInfantryToe} or more TOE points (24.66)`;
      if (!railLaid(content, state.works, hex)) return "There is no railroad here";
      if (!railAt(content, state.works, hex)) return "The track here is destroyed already";
      break;
    case "repairFacility": {
      if (!eng) return "Repair facilities are built by engineers (24.82)";
      const place = idx.places.get(hex);
      if (!(place && (place.majorCity || ["city", "town", "village"].includes(place.kind))) && idx.wells.get(hex) !== "village") return "Repair facilities are built in major cities and villages (24.85)";
      const all = repairFacilities(content, state);
      if (all.some((f) => f.hex === hex)) return "There is already a repair facility here";
      const own = all.filter((f) => f.kind === "temporary" && state.control[f.hex] === side).length + state.projects.filter((p) => p.side === side && p.kind === "repairFacility").length;
      if (own >= r.facility.most) return `No more than ${r.facility.most} temporary repair facilities at a time (24.85)`;
      if (enemyZoc.has(hex)) return "Not in an enemy-controlled hex (24.87)";
      break;
    }
    case "dismantleFacility":
      if (!eng) return "Repair facilities are taken down by engineers (24.86)";
      if (!isTemporary(content, state, hex) || state.control[hex] !== side) return "No temporary repair facility of yours here";
      break;
    case "rebuildFacility":
      if (!eng) return "Repair facilities are rebuilt by engineers (24.82)";
      if (state.workshops?.damage?.[hex] === undefined || !repairFacilities(content, state).some((f) => f.hex === hex)) return "No damaged repair facility here";
      if (fortLevel(content, state, hex) < (idx.places.get(hex)?.fortification ?? 0)) return "Rebuild the city's fortifications first (24.84)";
      break;
    default:
      return "Unknown work";
  }
  if (units.some((u) => railroadOnly(content, u)) && kind !== "railroad" && kind !== "railRepair" && kind !== "railCut") return "The railroad companies only work on railroads (24.61)";
  if (kind !== "road" && units.some((u) => roadOnly(content, u))) return "The road construction company only works on roads (23.13)";
  // As many hexes as there are supplies for, but at least one.
  const cost = state.logistics ? costOf(content, kind, 1) : null;
  if (cost) for (const k of ["stores", "fuel"] as const) if (availableAt(content, state, side, hex, k) < cost[k]) return `That takes ${cost.stores} stores${cost.fuel > 0 ? ` and ${cost.fuel} fuel` : ""} in the hex`;
  return null;
}

/** Start the work: its supplies are spent, and the hexes and Stages it takes are settled. */
export function beginSite(d: Draft, side: Side, kind: ProjectKind, unitIds: readonly string[]): Pick<Project, "needed"> & { readonly hexes?: HexId[] } {
  const { content } = d;
  const state = d.s as GameState;
  const r = rulesOf(content)!;
  const units = unitIds.map((id) => state.units[id]!);
  const hex = units[0]!.hex;
  let hexes = hexesFor(content, state, side, kind, units);
  if (state.logistics) {
    const one = costOf(content, kind, 1);
    if (one && (kind === "road" || kind === "railRepair")) hexes = hexes.slice(0, Math.max(1, Math.floor(availableAt(content, state, side, hex, "stores") / one.stores + 1e-9)));
    const cost = costOf(content, kind, hexes.length);
    if (cost) for (const k of ["stores", "fuel"] as const) if (cost[k] > 0) takeAt(d, side, hex, k, cost[k]);
  }
  const alone = units.filter((u) => railroadOnly(content, u)).length < 2;
  const needed = kind === "railroad" ? (alone ? r.rail.stagesAlone : 1) : kind === "repairFacility" ? r.facility.buildStages : 1;
  return kind === "road" || kind === "railRepair" ? { needed, hexes } : { needed };
}

/** The work is done. */
export function finishSite(d: Draft, side: Side, kind: ProjectKind, hex: HexId, hexes: readonly HexId[] = [hex]) {
  const { content } = d;
  const state = d.s as GameState;
  const works = state.works ?? {};
  const add = (list: readonly HexId[] | undefined, more: readonly HexId[]) => [...(list ?? []), ...more.filter((h) => !list?.includes(h))];
  switch (kind) {
    case "road":
      d.s.works = {
        ...d.s.works,
        roads: add(works.roads, hexes.filter((h) => !mapIndex(content).roadHexes.has(h))),
        ...(works.roadsCut ? { roadsCut: works.roadsCut.filter((h) => !hexes.includes(h)) } : {}),
      };
      return;
    case "railroad":
      d.s.works = { ...d.s.works, rails: add(works.rails, [hex]) };
      return;
    case "railCut":
      d.s.works = { ...d.s.works, railsCut: add(works.railsCut, [hex]) };
      return;
    case "railRepair":
      d.s.works = { ...d.s.works, railsCut: (works.railsCut ?? []).filter((h) => !hexes.includes(h)) };
      return;
    case "repairFacility":
      setFacilities(d, [...repairFacilities(content, state), { hex, kind: "temporary", side }]);
      d.s.control[hex] = side;
      return;
    case "dismantleFacility": {
      setFacilities(d, repairFacilities(content, state).filter((f) => f.hex !== hex));
      const back: Supplies = { ...NO_SUPPLIES, ...rulesOf(content)!.facility.salvage };
      if (d.s.logistics) putInDump(d, side, hex, back);
      return;
    }
    case "rebuildFacility": {
      const { [hex]: _done, ...damage } = d.s.workshops?.damage ?? {};
      d.s.workshops = { ...d.s.workshops, damage };
      return;
    }
  }
}

/** Is there road in this hex on any side of it now? For the map and the hex panel. */
export function hasRoad(content: GameContent, state: Pick<GameState, "works">, hex: HexId): boolean {
  return neighbourIds(hex).some((n) => linkAt(content, state.works, hex, n)?.road);
}
