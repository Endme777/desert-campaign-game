/**
 * The Air Game, Land Support missions (33-46), played with the Logistics
 * Game.
 *
 * Planes belong to squadrons based at air facilities. In each Operations
 * Stage's Land Support Air Phase the players assign missions to ready
 * planes; then the engine flies them:
 * 1. scramble: planes standing by take off at an enemy mission in reach,
 *    by a die on the Scramble Table (40.3); fighters on offensive CAP with
 *    three or more planes reach into the six hexes around them (40.23);
 * 2. air-to-air combat in each hex (45): the side with more fighters
 *    attacks; every defending fighter is matched by at least one attacker,
 *    each plane fires on the TacAir Kill Table with its pilot, maneuver and
 *    formation; then fighters left over attack the enemy's bombers and
 *    other planes (screened by escort, or all of them when unescorted);
 * 3. flak (46) from the anti-aircraft points in the hex, at each target
 *    group, after fighters on flak suppression have silenced light AA;
 * 4. the missions: bombing on the Air Bombardment Table (41), strafing on
 *    the Strafing Table (40.5), reconnaissance (42.2);
 * 5. planes that flew return unready; then the Tactical Maintenance
 *    Segment refuels, rearms and refits them, with a die per squadron on
 *    the Aircraft Refit Table, from the supplies at their base (38).
 *
 * Choices a player would make that the engine makes here: which squadrons
 * scramble, and at what (the nearest enemy mission in reach); that every
 * hex with fighters on both sides fights; how fighters are matched against
 * each other (best pilots first, evenly spread); which units bombs pin and
 * which unit strafers attack (the biggest); and that every unready plane is
 * maintained when the supplies allow.
 */
import { isCommando } from "./commandos.js";
import type { AircraftType, ColumnTable, GameContent, RollBand, Side, Trucks } from "./content.js";
import { otherSide, SIDES } from "./content.js";
import type { Draft, Mut } from "./draft.js";
import type { DiceThrow } from "./dice.js";
import { added, one, tens } from "./dice.js";
import { die, twoDice } from "./draft.js";
import type { HexId } from "./hex.js";
import { hexDistance, hexLine, isMapHex, neighbourIds } from "./hex.js";
import { mapIndex } from "./map-index.js";
import { fitsStack, search, stageIndex, zocMap, zocSources } from "./movement.js";
import type { AirMission, AirState, AirTargetKind, Convoy, GameState, IntelReport, SiteKind, Squadron, StrategicMission, Unit } from "./state.js";
import { bombed, elementType, isCombatUnit, isMotorized, totalToe, unitCpa } from "./units.js";
import { ask } from "./questions.js";
import type { AimPoint } from "./combat.js";
import { aimPoints } from "./combat.js";
import { fortLevel } from "./construction.js";
import { beingUpgraded, facilityOf, fieldHit, onWater } from "./fields.js";
import type { Field } from "./fields.js";
import { aaPlaces, changeField, placesAt } from "./malta.js";
import { captureStranded, loseSquadron, rearBases, unitsToSpare } from "./squadrons.js";
import { shareRiders } from "./ride.js";
import { facilityBombed, facilityHit } from "./sites.js";
import { mainKind, whatIsThere } from "./patrol.js";
import { coastalHexes, damageShips, shipsAt } from "./fleet.js";
import { destroyPipelinesAt } from "./fieldworks.js";
import { railAt, roadWhole } from "./works.js";
import { weatherAt } from "./weather.js";
import { baseHas, baseTake, flySupplyError, hitSupplyUnits, losePoints, portToChange, refitCost, simpleAir } from "./airsupply.js";
import type { ConvoyMakeUp } from "./depots.js";
import { afterUse, draw, supplyRoom } from "./supply.js";
import { availableAt, KINDS, loadFraction, putInDump, takeAt, takeAt as takeFrom, totalTrucks, TRUCK_TYPES } from "./logistics.js";

type MSquadron = Mut<Squadron>;

/** Can the Air Game be played, with the Logistics Game or over the simple supply rules (47)? */
export function airAvailable(content: GameContent, logistics = true): boolean {
  return content.rules.air !== undefined && content.scenario.air !== undefined && content.rules.logistics !== undefined && content.scenario.logistics !== undefined && (logistics || content.rules.supply.airGame !== undefined);
}

function rulesOf(content: GameContent) {
  return content.rules.air!;
}

export function aircraft(content: GameContent, type: string): AircraftType {
  const t = rulesOf(content).aircraft[type];
  if (!t) throw new Error(`Unknown aircraft ${type}`);
  return t;
}

/**
 * The class of a plane for the squadron it is in (35.21): fighters, bombers or transports. Scouts and fighter-bombers
 * belong to none and may join any squadron.
 */
export function planeClass(content: GameContent, type: string): "fighter" | "bomber" | "transport" | null {
  const t = aircraft(content, baseType(content, type));
  if (t.fighter) return t.dual || t.loads?.some((l) => aircraft(content, l).dual) ? null : "fighter";
  if (t.transport && !(t.bomb > 0 && (t.bombing || t.dual))) return "transport";
  if (t.recon && !(t.bomb > 0 && t.bombing !== false)) return null;
  return "bomber";
}

/**
 * May planes of this type join the squadron? It holds none of another class (35.21). Italian and German planes never
 * share a squadron, and Italian planes never join a German one; an Italian squadron may fly German planes, but then
 * only those (35.28). Captured Commonwealth planes may join either (34.82). Entries with no planes left do not count.
 */
export function joinsSquadron(content: GameContent, sq: Pick<Squadron, "planes" | "nation">, type: string): boolean {
  const held = sq.planes.filter((p) => p.ready + p.unready > 0);
  const k = planeClass(content, type);
  if (k !== null && !held.every((p) => [null, k].includes(planeClass(content, p.type)))) return false;
  const nation = aircraft(content, type).nation;
  const nations = new Set(held.map((p) => aircraft(content, p.type).nation));
  if (nation === "italian") return sq.nation !== "german" && !nations.has("german");
  if (nation === "german") return !nations.has("italian");
  return true;
}

/**
 * Air transport (42.3) and supply drops (42.4): what the planes carry must
 * start in their base hex. Transports land at a friendly air facility, with
 * supplies or an infantry unit without trucks; drops bring ammunition and
 * stores to a hex friendly troops hold.
 */
function cargoError(content: GameContent, state: GameState, side: Side, sq: Squadron, t: AircraftType, m: Omit<AirMission, "side">, missions: readonly Omit<AirMission, "side">[]): string | null {
  const cap = t.transport!;
  if (stormy(content, state, m.target)) return "No landing or dropping in a storm (42.45)";
  const enemyThere = Object.values(state.units).some((u) => u.side !== side && u.hex === m.target && totalToe(u) > 0);
  if (enemyThere) return "The enemy holds that hex";
  if (m.kind === "transport" && !state.air!.facilities.some((f) => f.hex === m.target)) return "Transports land at an air facility (42.33)";
  if (m.kind === "drop" && !m.unitId && !Object.values(state.units).some((u) => u.side === side && u.hex === m.target)) {
    const err = dropZoneError(content, state, side, m.target);
    if (err) return err;
  }
  if (m.unitId) {
    const u = state.units[m.unitId];
    if (!u || u.side !== side || u.hex !== sq.hex) return "The unit must be in the transports' base hex (42.32)";
    if (totalTrucks(u.trucks) > 0 || u.elements.some((e) => e.toe > 0 && !["infantry", "machinegun", "engineer", "hq"].includes(elementType(content, e).kind) && !elementType(content, e).motorcycles)) return "Only infantry without trucks and motorcycle troops travel by air (42.37)";
    if (m.kind === "drop") {
      if (!u.airborne) return `${u.name} is not a parachute unit (42.41)`;
      if (u.jumped !== undefined && stageIndex(state) - u.jumped < JUMP_REST) return `${u.name} jumps once a month at most (42.48)`;
      const err = dropZoneError(content, state, side, m.target);
      if (err) return err;
      if (!fitsStack(content, state, u, m.target)) return "There is no room for more troops (42.43)";
    } else if (cap.dropOnly) return `${t.name} carries troops only to drop them`;
    if (missionsOfUnit(state, m.unitId) > 0) return `${u.name} is flying already`;
    if (u.cpSpent > 0) return `${u.name} has already moved this Stage`;
    if (totalToe(u) > m.planes * cap.toe) return `${m.planes} plane(s) carry only ${m.planes * cap.toe} TOE points`;
    return null;
  }
  if (m.supplyId) return flySupplyError(content, state, side, m, missions, supplyRoom(content, state, side, m.target));
  if (simpleAir(state)) return "With the simple supply rules planes carry supply units or troops (47.35)";
  const cargo = m.cargo;
  if (!cargo || KINDS.every((k) => cargo[k] <= 0)) return "Load some supplies or a unit";
  if (m.kind === "drop" && (cargo.fuel > 0 || cargo.water > 0)) return "Only ammunition and stores are dropped (42.46)";
  const tons = KINDS.reduce((n, k) => n + cargo[k] * content.rules.logistics!.tons[k], 0);
  if (tons > m.planes * cap.tons + 1e-9) return `${m.planes} plane(s) carry only ${m.planes * cap.tons} tons`;
  for (const k of KINDS) if (cargo[k] > availableAt(content, state, side, sq.hex, k)) return `Not enough ${k} at the base`;
  return null;
}

/** Operations Stages between two jumps of a unit (42.48). */
const JUMP_REST = 12;

function missionsOfUnit(state: GameState, unitId: string): number {
  return state.air!.missions.filter((m) => m.unitId === unitId).length;
}

/**
 * Where parachutes come down (42.43, 42.44): in clear, gravel or desert, not
 * in a major city, next to no enemy, and within two hexes of a landmark: a
 * place, a road, a railroad or an air facility.
 */
function dropZoneError(content: GameContent, state: GameState, side: Side, hex: HexId): string | null {
  const idx = mapIndex(content);
  const info = idx.hexes.get(hex);
  if (!info || info.place?.majorCity || !["clear", "gravel", "desert"].includes(info.terrain.id)) return "Drops come down in clear, gravel or desert hexes (42.43)";
  if (zocSources(content, state, otherSide(side)).size > 0 && zocMap(content, state, otherSide(side)).has(hex)) return "Not next to the enemy (42.43)";
  const near = [hex, ...neighbourIds(hex), ...neighbourIds(hex).flatMap(neighbourIds)];
  const landmark = (h: HexId) => idx.places.has(h) || idx.roadHexes.has(h) || idx.railHexes.has(h) || idx.unfinished.roadHexes.has(h) || (state.works?.roads ?? []).includes(h) || (state.works?.rails ?? []).includes(h) || state.air!.facilities.some((f) => f.hex === h && f.level > 0);
  return near.some(landmark) ? null : "The drop zone has to be within two hexes of a place, road, railroad or air facility (42.44)";
}

/** Deliver what surviving transports carried; what went down with the others is lost. */
function deliver(d: Draft, planes: Plane[]) {
  flySupply(d, planes.filter((p) => p.mission.supplyId));
  const byMission = new Map<AirMission, Plane[]>();
  for (const p of planes) if (!p.mission.supplyId && (p.kind === "transport" || p.kind === "drop")) byMission.set(p.mission, [...(byMission.get(p.mission) ?? []), p]);
  for (const [m, group] of byMission) {
    const share = group.filter((p) => !p.dead && !p.aborted).length / group.length;
    if (m.unitId) {
      const u = d.s.units[m.unitId];
      if (!u) continue;
      // Infantry lost with the planes that went down; the rest land, their CPA used, and may not attack (42.34).
      let lost = Math.round(totalToe(u as Unit) * (1 - share));
      d.s.totals[u.side].toeLost += lost;
      for (const e of u.elements) {
        const n = Math.min(e.toe, lost);
        e.toe -= n;
        lost -= n;
      }
      if (share > 0) {
        u.hex = m.target;
        delete u.onRoad;
        // Dropped, they may move and fight this Stage (42.47); landed, their CPA is used up (42.34).
        if (m.kind === "drop") {
          u.jumped = stageIndex(d.s);
          // Commandos pay for it, but bring what they need (27.83, 27.84).
          if (isCommando(d.content, u as Unit)) {
            u.cpSpent += d.content.rules.commandos!.jumpCp;
            u.ashore = stageIndex(d.s);
          }
        }
        else {
          u.cpSpent = Math.max(u.cpSpent, unitCpa(d.content, u as Unit));
          for (const e of u.elements) e.airPinned = true;
        }
      }
      d.events.push({ type: "AirLift", side: m.side, target: m.target, unitId: u.id, share });
      continue;
    }
    if (!m.cargo) continue;
    const got = { ammo: Math.floor(m.cargo.ammo * share), fuel: Math.floor(m.cargo.fuel * share), stores: Math.floor(m.cargo.stores * share), water: Math.floor(m.cargo.water * share) };
    // Landed supplies have to be handed out first, in the next Organization Phase (42.35).
    if (m.kind === "transport") (d.s.logistics!.landed ??= []).push({ side: m.side, hex: m.target, ...got });
    else putInDump(d, m.side, m.target, got);
    d.events.push({ type: "AirLift", side: m.side, target: m.target, supplies: got, share });
  }
}

/** Supply units carried by many planes together (47.35): what went down with the others is lost; with nobody through, the rest stays at the base. */
function flySupply(d: Draft, planes: readonly Plane[]) {
  for (const id of new Set(planes.map((p) => p.mission.supplyId!))) {
    const group = planes.filter((p) => p.mission.supplyId === id);
    const { side, target } = group[0]!.mission;
    const s = d.s.supply[id];
    if (!s || s.side !== side) continue;
    const through = group.filter((p) => !p.dead && !p.aborted).length;
    const share = group.filter((p) => !p.dead).length / group.length;
    if (share < 1) for (const k of ["ammo", "fuel"] as const) s[k] = Math.floor(s[k] * share);
    if (through > 0 && supplyRoom(d.content, d.s as GameState, side, target)) {
      s.hex = target;
      s.flown = true;
      delete s.order;
      delete s.parked;
    }
    d.events.push({ type: "AirLift", side, target, supplyId: id, share: through / group.length });
    if (s.dummy) {
      if (share === 0) delete d.s.supply[id];
    } else if (share < 1) afterUse(d, s);
  }
}

/** Look up a two-dice column table: the column for `value`, then the band for `roll`; null below the first column. */
export function tableResult<T>(table: ColumnTable<T>, value: number, roll: number, shift = 0): T | null {
  let col = -1;
  table.columns.forEach((c, i) => {
    if (value >= c) col = i;
  });
  if (col < 0) return null;
  col = Math.max(0, Math.min(table.columns.length - 1, col + shift));
  const bands: readonly RollBand<T>[] = table.rows[col]!;
  return bands.find((b) => roll <= b.upTo)?.result ?? null;
}

// ------------------------------------------------------------ set-up and capacity

export function createAir(content: GameContent, aces = false): AirState {
  const setup = content.scenario.air!;
  const levels = rulesOf(content).facilityLevels;
  return {
    facilities: setup.facilities.map((f) => ({ hex: f.hex, kind: f.kind, level: f.level ?? f.room ?? levels[f.kind], max: f.fields ? f.fields.reduce((n, x) => n + levels[x.kind], 0) : (f.room ?? Math.max(f.level ?? 0, levels[f.kind])), ...(f.fields ? { fields: f.fields.map((x) => ({ ...x, max: levels[x.kind] })) } : {}), ...(f.room ? { room: f.room } : {}), ...(f.aa ? { aa: f.aa } : {}), ...(f.port ? { port: f.port } : {}), ...(f.supplied ? { supplied: true } : {}), ...(f.side ? { side: f.side } : {}), ...(f.fromTurn ? { fromTurn: f.fromTurn } : {}), ...(f.keeps ? { keeps: f.keeps } : {}), ...(f.noCover ? { noCover: true } : {}) })),
    squadrons: setup.squadrons.map((s) => ({
      id: s.id,
      side: s.side,
      nation: s.nation,
      hex: s.hex,
      planes: s.planes.map((p) => ({ type: p.type, ready: p.ready, unready: p.count - p.ready })),
      // With pilots making their own aces (40.18) everyone starts unrated, and unrated pilots are not kept count of.
      pilots: aces ? [] : [...(s.pilots ?? [])].sort((a, b) => b - a),
      returning: [],
    })),
    missions: [],
    ...(setup.malta?.aa !== undefined ? { maltaAa: setup.malta.aa } : {}),
  };
}

/** Ready planes a squadron may send out at once (35.23, 37.24). */
export function readyCapacity(content: GameContent, nation: string, turn: number): number {
  const row = rulesOf(content).squadronCapacity.find((r) => r.nation === nation && (r.fromTurn ?? -Infinity) <= turn && turn <= (r.toTurn ?? Infinity));
  return row?.ready ?? 12;
}

/** Squadrons at a facility beyond its level cannot fly or be maintained (36.14, 37.24). */
export function operating(content: GameContent, state: GameState, sq: Squadron): boolean {
  const air = state.air!;
  const f = facilityOf(content, air.facilities, sq);
  if (!f || beingUpgraded(state, f)) return false;
  if (f.fields) {
    // On Malta each facility has its own room (44.13).
    const at = placesAt(content, f, air.squadrons);
    const mine = at.get(sq.id);
    const same = [...at].filter(([, x]) => x === mine).map(([id]) => id).sort();
    return mine !== undefined && same.indexOf(sq.id) < (f.fields.find((x) => x.id === mine)?.level ?? 0);
  }
  const here = air.squadrons.filter((s) => s.hex === sq.hex && facilityOf(content, air.facilities, s) === f).map((s) => s.id).sort();
  return here.indexOf(sq.id) < f.level;
}

/** No plane takes off with an enemy combat unit next to its base, except to escape (39.11, 37.3). Hidden raiders give nothing away here. */
function enemyAtBase(content: GameContent, state: GameState, sq: Squadron): boolean {
  if (!isMapHex(sq.hex)) return false;
  return Object.values(state.units).some((u) => u.side !== sq.side && !u.raider && hexDistance(u.hex, sq.hex) <= 1 && isCombatUnit(content, u));
}

/** Ready planes of each type the squadron can still send this Stage, after missions already assigned. */
export function canSend(content: GameContent, state: GameState, sq: Squadron): Map<string, number> {
  const out = new Map<string, number>();
  if (!operating(content, state, sq) || onStrategic(state, sq.id) || enemyAtBase(content, state, sq)) return out;
  let room = readyCapacity(content, sq.nation, state.clock.turn);
  for (const m of state.air!.missions) if (m.squadronId === sq.id) room -= m.planes;
  for (const p of sq.planes) {
    if (!basedToFly(content, state, sq, p.type)) continue;
    const used = state.air!.missions.filter((m) => m.squadronId === sq.id && m.type === p.type).reduce((n, m) => n + m.planes, 0);
    const n = Math.min(p.ready - used, room);
    if (n > 0) out.set(p.type, n);
  }
  return out;
}

/**
 * Air distance in hexes (37.4). Between map hexes, the hex distance; from an
 * off-map base with a distance chart, the chart's distance to the listed point
 * nearest the target plus the hexes from there; null when the flight is not
 * possible.
 */
export function airDistance(content: GameContent, from: HexId, to: HexId): number | null {
  if (from === to) return 0;
  if (isMapHex(from) && isMapHex(to)) return hexDistance(from, to);
  const table = content.scenario.air?.offMapDistances;
  if (!isMapHex(from) && !isMapHex(to)) {
    // From one box to another the way may be on the chart (37.4).
    const printed = table?.[from]?.find((r) => r.hex === to) ?? table?.[to]?.find((r) => r.hex === from);
    if (printed) return printed.distance;
    // To or from a base beside the map (36.5), over the points both bases have a distance to.
    if (roomAt(content, from) === null && roomAt(content, to) === null) return null;
    let least = Infinity;
    for (const a of table?.[from] ?? [])
      for (const b of table?.[to] ?? []) if (a.distance !== null && b.distance !== null) least = Math.min(least, a.distance + hexDistance(a.hex, b.hex) + b.distance);
    return least === Infinity ? null : least;
  }
  const [base, hex] = isMapHex(from) ? [to, from] : [from, to];
  const rows = table?.[base];
  if (!rows || !isMapHex(hex)) return null;
  let best: { readonly hex: HexId; readonly distance: number | null } | null = null;
  let bestD = Infinity;
  for (const r of rows) {
    if (!isMapHex(r.hex)) continue;
    const dd = hexDistance(r.hex, hex);
    if (dd < bestD) {
      best = r;
      bestD = dd;
    }
  }
  return best && best.distance !== null ? best.distance + bestD : null;
}

/** The most squadrons an off-map base beside the map holds (36.5), or null where the place is no such base. */
export function roomAt(content: GameContent, hex: HexId): number | null {
  return content.scenario.air?.facilities.find((f) => f.hex === hex)?.room ?? null;
}

/** Can planes fly from this base this Stage at all: on the map, or off it with a distance chart and not busy elsewhere (43.23)? */
function basedToFly(content: GameContent, state: GameState, sq: Squadron, type: string): boolean {
  if (isMapHex(sq.hex)) return true;
  const air = content.scenario.air;
  if (!air?.offMapDistances?.[sq.hex]) return false;
  const idle = air.idleStages?.[sq.hex] ?? 0;
  if (idle > 0 && !aircraft(content, type).fighter) {
    // Months start every four Game-Turns from Game-Turn 3.
    const inMonth = ((((state.clock.turn - 3) % 4) + 4) % 4) * 3 + state.clock.stage - 1;
    if (inMonth < idle) return false;
  }
  return true;
}

/** Squadrons of the side with planes that could fly this Stage. */
export function squadronsReady(content: GameContent, state: GameState, side: Side): string[] {
  if (!state.air) return [];
  // Off-map bases fly only with a distance chart (canSend).
  return state.air.squadrons.filter((s) => s.side === side && canSend(content, state, s).size > 0).map((s) => s.id);
}

// ------------------------------------------------------------ assigning missions

const FIGHTER_KINDS = new Set(["cap", "capOffensive", "scramble", "suppress"]);

function stormy(content: GameContent, state: GameState, hex: HexId): boolean {
  const w = weatherAt(content, state.weather, hex);
  return w === "sandstorm" || w === "rainstorm";
}

export function airMissionError(content: GameContent, state: GameState, side: Side, missions: readonly Omit<AirMission, "side">[]): string | null {
  if (!state.air) return "There is no Air Game in this game";
  const p = state.pending;
  if (p.kind !== "airMissions" || p.side !== side) return "Not your Land Support Air Phase";
  const used = new Map<string, number>();
  for (const m of missions) {
    const sq = state.air.squadrons.find((s) => s.id === m.squadronId);
    if (!sq || sq.side !== side) return `No squadron ${m.squadronId} of yours`;
    const t = rulesOf(content).aircraft[m.type];
    if (!t) return `Unknown aircraft ${m.type}`;
    if (!Number.isInteger(m.planes) || m.planes <= 0) return "Send at least one plane";
    const key = `${sq.id}:${m.type}`;
    used.set(key, (used.get(key) ?? 0) + m.planes);
    const avail = canSend(content, state, sq).get(m.type) ?? 0;
    if (used.get(key)! > avail) return `${sq.id} has only ${avail} ready ${t.name}`;
    if (m.kind === "scramble" && !isMapHex(sq.hex)) return "Planes off the map do not scramble";
    const sent = missions.filter((x) => x.squadronId === sq.id).reduce((n, x) => n + x.planes, 0);
    if (sent > readyCapacity(content, sq.nation, state.clock.turn)) return `${sq.id} sends no more than ${readyCapacity(content, sq.nation, state.clock.turn)} planes in a Stage (37.24)`;
    const target = m.kind === "scramble" ? sq.hex : m.target;
    if (!mapIndex(content).hexes.has(target)) {
      const base = state.air.facilities.find((f) => f.hex === target && (f.room !== undefined || f.aa !== undefined));
      if (!base) return `${target} is not on the map`;
      if (!["bomb", "cap", "capOffensive", "suppress", "scramble"].includes(m.kind)) return "Nothing else is done at a base off the map";
      if (m.kind === "bomb" && base.side === side) return "That base is yours";
      if (base.room !== undefined) {
        // The bases beside the map may be bombed, and fighters may fly there (36.5).
        if (m.kind === "bomb" && m.targetKind !== "facility") return "At a base off the map only the air facility can be bombed";
      } else if (m.kind === "bomb") {
        // The Axis boxes in Africa: only the port and the planes on the ground (41.81), at night only the port (41.86).
        if (m.targetKind !== "facility" && !(m.targetKind === "port" && base.port)) return "Only the port and the planes on the ground can be bombed there (41.81)";
        if (m.night && m.targetKind !== "port") return "Only the port is bombed at night (41.86)";
      }
    }
    const dist = airDistance(content, sq.hex, target);
    if (dist === null) return `${t.name} cannot fly from ${sq.hex} to ${target} (37.4)`;
    if (m.stay && m.kind !== "transport") return "Only transports stay where they land (42.32)";
    const range = t.range * (m.stay ? 2 : 1);
    if (dist > range) return `${t.name} cannot reach ${target} (range ${range})`;
    // A storm, of sand or rain, at either end grounds the planes (37.22).
    if (stormy(content, state, sq.hex) || stormy(content, state, target)) return "No flying into or out of a storm (37.22)";
    if (m.night) {
      // Only missions the plane may fly at night, and no reconnaissance, strafing or flak suppression then (39.42, 41.41).
      if (!(t.night ?? []).includes(m.kind as "bomb")) return `${t.name} cannot fly that mission at night`;
      if (m.kind === "scramble" && !t.nightFighter) return "Only night fighters scramble at night (41.46)";
    } else if (m.kind === "scramble" && t.scrambleNightOnly) return `${t.name} scrambles only at night`;
    switch (m.kind) {
      case "cap":
      case "capOffensive":
      case "suppress":
        if (!t.cap) return `${t.name} cannot fly fighter missions`;
        break;
      case "scramble":
        if (!t.scramble) return `${t.name} cannot scramble`;
        break;
      case "recon":
        if (!t.recon) return `${t.name} cannot fly reconnaissance`;
        if (mapIndex(content).places.get(target)?.majorCity) return "No reconnaissance over a major city (42.22)";
        break;
      case "strafe":
        if (!t.cap && !t.dual && !t.strafeOnly) return `${t.name} cannot strafe`;
        if (mapIndex(content).places.get(target)?.majorCity) return "No strafing in a major city (40.55)";
        if (!["units", "convoy", "dump", "planes", "pipeline", "trucks", "tanks", "port"].includes(m.targetKind ?? "")) return "Strafe infantry, trucks, dumps, planes on the ground, a pipeline or a port";
        if (m.targetKind === "pipeline" && !state.logistics) return "There are no pipelines in this game";
        if (m.targetKind === "tanks" && !t.armorPiercing) return `${t.name} has no guns that pierce armor (40.65)`;
        if (m.targetKind === "port" && !missions.some((x) => x.kind === "bomb" && x.targetKind === "port" && x.target === m.target)) return "A port is strafed along with a bombing raid on it (40.66)";
        break;
      case "transport":
      case "drop": {
        if (!t.transport) return `${t.name} carries no cargo`;
        const err = cargoError(content, state, side, sq, t, m, missions);
        if (err) return err;
        break;
      }
      case "bomb":
        if (!canStrikeConvoy(t)) return `${t.name} cannot bomb`;
        if (t.nightOnly && !m.night) return `${t.name} bombs only at night`;
        if (m.targetKind === "trucks" && !t.dual) return "Only planes that strafe and bomb go after a unit's own trucks (41.32)";
        if (m.targetKind === "mines") {
          if (t.bomb <= 0 || m.torpedoes) return `${t.name} cannot lay mines`;
          if (!state.logistics) return "Mines matter only to the shipping of the Logistics Game";
          if (m.planes < 6) return "Mines are laid by six bombers at a time (41.39)";
          if (!content.scenario.logistics?.ports?.some((x) => x.hex === target)) return "There is no port";
        }
        if (m.torpedoes && !t.torpedo) return `${t.name} carries no torpedoes (41.75)`;
        if (carriesTorpedoes(t, m)) {
          if (m.targetKind !== "ships" && m.targetKind !== "port") return "Torpedoes are for ships and ports (41.17)";
          if (m.night) return "No torpedoes at night (41.45)";
        }
        if (m.targetKind === "ships") {
          if (m.night) return "The fleet is not bombed at night (41.34)";
          if (shipsAt(state, target, side, content).length === 0) return `No enemy ships at ${target}`;
        }
        // Troops in a major city are safe until its fortifications are down to one level, trucks until they are gone (41.31, 41.32).
        if (mapIndex(content).places.get(target)?.majorCity) {
          const level = fortLevel(content, state, target);
          if (m.targetKind === "units" && level > 1) return "Troops in a major city cannot be bombed until its fortifications are down to level 1 (41.31)";
          if (m.targetKind === "convoy" && level > 0) return "Trucks in a major city cannot be bombed until its fortifications are gone (41.32)";
        }
        if (m.targetKind === "trucks" && fortLevel(content, state, target) > 0 && mapIndex(content).places.get(target)?.majorCity) return "Trucks in a major city cannot be bombed until its fortifications are gone (41.32)";
        if (!["units", "convoy", "dump", "facility", "port", "fortification", "ships", "flak", "mines", "trucks", "road", "railroad"].includes(m.targetKind ?? "")) return "Pick what to bomb";
        if (m.targetKind === "road" && (!rulesOf(content).bombing.road || !roadWhole(content, state.works, target))) return "There is no road there to destroy";
        if (m.targetKind === "railroad" && (!rulesOf(content).bombing.railroad || !railAt(content, state.works, target))) return "There is no railroad there to destroy";
        // By night only cities, ports, railroads, and roads on the coast (41.37, 41.38).
        if (m.night) {
          const city = m.targetKind === "fortification" && mapIndex(content).places.get(target)?.majorCity;
          if (!city && m.targetKind !== "port" && m.targetKind !== "railroad" && !(m.targetKind === "road" && coastalHexes(content).includes(target))) return "By night only major cities, ports, railroads and roads on the coast are bombed (41.4)";
        }
        break;
    }
    if (m.targetId) {
      const u = state.units[m.targetId];
      if (!["units", "trucks", "tanks"].includes(m.targetKind ?? "") || !u || u.side === side || u.hex !== target) return "That unit is not there";
    }
  }
  return null;
}

export function assignAirMissions(d: Draft, side: Side, missions: readonly Omit<AirMission, "side">[]) {
  const air = d.s.air!;
  for (const m of missions) {
    const sq = air.squadrons.find((s) => s.id === m.squadronId)!;
    air.missions.push({ ...m, side, target: m.kind === "scramble" ? sq.hex : m.target });
  }
}

// ------------------------------------------------------------ flying

interface Plane {
  readonly side: Side;
  readonly squadron: MSquadron;
  type: AircraftType;
  readonly typeId: string;
  kind: AirMission["kind"];
  hex: HexId;
  readonly targetKind?: AirTargetKind;
  readonly night: boolean;
  readonly mission: AirMission;
  pilot: number;
  dead: boolean;
  aborted: boolean;
  /** Never took off (40.32); dropped its extra fuel tanks (45.7); shot down, but limped home (45.63). */
  stayed?: boolean;
  shortRange?: boolean;
  limping?: boolean;
}

/** Bonus for bombers flying together (45.36). */
function formationBonus(content: GameContent, count: number): number {
  let b = 0;
  for (const f of rulesOf(content).formation) if (count >= f.from) b = f.bonus;
  return b;
}

function maneuverAdjust(content: GameContent, diff: number): number {
  const a = Math.abs(diff);
  const row = rulesOf(content).maneuver.find((r) => a <= r.upTo) ?? rulesOf(content).maneuver[rulesOf(content).maneuver.length - 1]!;
  return Math.sign(diff) * row.adjust;
}

/**
 * A pilot's rating. Pilots are kept as their rating, or, when pilots make their own aces (40.18), as their kills: a
 * rating point for every so many kills.
 */
export function pilotRating(content: GameContent, state: { readonly optional?: { readonly aces?: boolean } }, pilot: number): number {
  if (!state.optional?.aces) return pilot;
  return Math.floor(pilot / (rulesOf(content).acesKillsPerRating ?? 5));
}

/** Tactical air combat differential of one plane against another (45). */
function airDifferential(d: Draft, shooter: Plane, target: Plane, bonus: Map<Plane, number>): number {
  const { content } = d;
  const rating = (p: Plane) => p.type.tacair + pilotRating(content, d.s, p.pilot) + (bonus.get(p) ?? 0);
  // Some night fighters handle worse by day (40.92).
  const maneuver = (p: Plane) => p.type.maneuver + (p.night ? 0 : (p.type.dayManeuver ?? 0));
  return rating(shooter) - rating(target) + maneuverAdjust(content, maneuver(shooter) - maneuver(target));
}

/** One plane fires at another (45.5); true if the target is shot down. */
function fire(d: Draft, shooter: Plane, target: Plane, bonus: Map<Plane, number>, dice: DiceThrow[]): boolean {
  const { content } = d;
  const diff = airDifferential(d, shooter, target, bonus);
  const row = rulesOf(content).kill.find((r) => diff <= r.upTo) ?? rulesOf(content).kill[rulesOf(content).kill.length - 1]!;
  if (row.max === null) return false;
  const thrown = twoDice(d);
  const hit = thrown.twoDigit <= row.max;
  dice.push(tens("airFire", thrown, { side: shooter.side, atMost: row.max, got: hit }));
  return hit;
}

/** Air-to-air combat in one hex (45). */
function airCombat(d: Draft, hex: HexId, planes: Plane[], night = false) {
  const { content } = d;
  const live = (p: Plane) => !p.dead;
  const isFighter = (p: Plane) => FIGHTER_KINDS.has(p.kind);
  const fighters = (s: Side) => planes.filter((p) => p.side === s && live(p) && isFighter(p));
  const others = (s: Side) => planes.filter((p) => p.side === s && live(p) && !isFighter(p));
  if (SIDES.every((s) => fighters(s).length === 0)) return;
  if (SIDES.some((s) => planes.filter((p) => p.side === s).length === 0)) return;
  const bonus = new Map<Plane, number>();
  for (const s of SIDES) {
    // Dive-bombers fly in no formation (45).
    const bombers = others(s).filter((p) => !p.type.fighter && !p.type.dive && p.kind === "bomb");
    // No formation flying at night (39.44).
    const b = night ? 0 : formationBonus(content, bombers.length);
    for (const p of bombers) bonus.set(p, b);
  }
  const dice: DiceThrow[] = [];
  const pilotsLost = { axis: 0, commonwealth: 0 };
  const hadFighters = { axis: fighters("axis").length > 0, commonwealth: fighters("commonwealth").length > 0 };
  // The side with more fighters attacks; on a tie, the side with the initiative (45.16).
  const fa = fighters("axis").length;
  const fc = fighters("commonwealth").length;
  const attacker: Side = fa > fc ? "axis" : fc > fa ? "commonwealth" : d.s.initiative;
  const defender = otherSide(attacker);
  const killedBy = new Map<Plane, Plane>();
  const shot = (shooter: Plane, target: Plane) => {
    if (shooter.dead || target.dead || !fire(d, shooter, target, bonus, dice)) return;
    target.dead = true;
    killedBy.set(target, shooter);
  };
  /** Each match-up in turn (45.24): a plane shot down before its turn does not fire. */
  const shoot = (pairs: [Plane, Plane][], screened: boolean) => {
    const byTarget = new Map<Plane, Plane[]>();
    for (const [a, t] of pairs) byTarget.set(t, [...(byTarget.get(t) ?? []), a]);
    for (const [t, attackers] of byTarget) {
      const against = [...attackers].sort((x, y) => airDifferential(d, t, y, bonus) - airDifferential(d, t, x, bonus));
      if (screened) {
        // Planes on other missions fire first, a bomber at every attacker, a fighter or dive-bomber at one (45.34).
        for (const a of t.type.fighter || t.type.dive ? against.slice(0, 1) : attackers) shot(t, a);
      } else if (attackers.length > 1) {
        // A lone fighter fires first, at one of those attacking it.
        shot(t, against[0]!);
      } else {
        // One against one: the plane at a disadvantage fires first; when even, the better pilot, then the attacker.
        const a = attackers[0]!;
        const diff = airDifferential(d, a, t, bonus);
        const pilots = pilotRating(content, d.s, a.pilot) - pilotRating(content, d.s, t.pilot);
        const attackerFirst = diff < 0 || (diff === 0 && pilots >= 0);
        if (attackerFirst) shot(a, t);
        shot(t, a);
        if (attackerFirst) continue;
      }
      for (const a of attackers) shot(a, t);
    }
  };
  // Fighter against fighter (45.2): every defending fighter is covered, extra attackers spread over them.
  const att = fighters(attacker).sort((a, b) => b.pilot - a.pilot);
  const def = fighters(defender).sort((a, b) => b.pilot - a.pilot);
  if (att.length > 0 && def.length > 0) {
    let foe = att.map((_, i) => i % def.length);
    // The attacker matches them up, seeing the types but not the pilots (45.22, 45.23).
    if (def.length > 1 && att.length > 1)
      foe = [...ask(d, attacker, { ask: "matchUp", hex, attackers: att.map((p) => ({ type: p.typeId, rating: p.pilot })), defenders: def.map((p) => p.typeId), suggested: { ask: "matchUp", foe } }).foe];
    shoot(att.map((a, i) => [a, def[foe[i]!]!] as [Plane, Plane]), false);
  }
  // Fighters left over attack bombers and other planes (45.3): the excess when they are screened, all when they are not.
  for (const s of [attacker, defender]) {
    const enemy = otherSide(s);
    const targets = others(enemy);
    if (targets.length === 0) continue;
    const mine = fighters(s);
    const excess = hadFighters[enemy] ? mine.length - fighters(enemy).length : mine.length;
    if (excess <= 0) continue;
    shoot(mine.slice(0, excess).map((a, i) => [a, targets[i % targets.length]!] as [Plane, Plane]), true);
  }
  // Shot-down fighters may limp home, and their pilots bail out (45.63, 45.66).
  for (const p of planes) if (p.dead && p.type.fighter && !recoverPilot(d, p, dice) && p.pilot > 0) pilotsLost[p.side] += 1;
  // A kill counts toward a fighter pilot's rating when pilots make their own aces, unless the plane got home (40.18, 45.65).
  if (d.s.optional?.aces) for (const [target, by] of killedBy) if (target.dead && by.type.fighter) by.pilot += 1;
  const lost = { axis: 0, commonwealth: 0 };
  for (const p of planes) if (p.dead) lost[p.side] += 1;
  d.events.push({ type: "AirCombat", hex, lost, pilotsLost, ...(dice.length > 0 ? { dice } : {}) });
}

/** At night fighters must find the enemy: a die per squadron, 1 finds them, night fighters subtract two (41.47); the rest go home. */
function nightSearch(d: Draft, hex: HexId, planes: Plane[]) {
  const bySquadron = new Map<string, Plane[]>();
  for (const p of planes) if (FIGHTER_KINDS.has(p.kind)) bySquadron.set(`${p.side}:${p.squadron.id}`, [...(bySquadron.get(`${p.side}:${p.squadron.id}`) ?? []), p]);
  for (const group of bySquadron.values()) {
    const hasTargets = planes.some((p) => p.side !== group[0]!.side);
    if (!hasTargets) continue;
    const roll = die(d);
    const by = group[0]!.type.nightFighter ? -2 : 0;
    const found = roll + by <= 1;
    if (!found) for (const p of group) p.aborted = true;
    const { side, squadron } = group[0]!;
    d.events.push({ type: "NightSearch", hex, side, squadronId: squadron.id, found, dice: [one("nightSearch", roll, { side, mods: [{ why: "nightFighter", by }], atMost: 1, got: found })] });
  }
}

/** A shot-down fighter's pilot bails out and comes back on the recovery rolls (45.66); returns whether he lived. */
function recoverPilot(d: Draft, p: Plane, dice: DiceThrow[]): boolean {
  const r = rulesOf(d.content).recovery;
  const roll = die(d);
  dice.push(one("pilot", roll, { side: p.side, got: r.fighterHome.includes(roll) ? "home" : r.pilotSaved.includes(roll) ? "saved" : "lost" }));
  if (r.fighterHome.includes(roll)) {
    // The plane limped home: it is not lost (45.63).
    p.dead = false;
    p.aborted = true;
    p.limping = true;
    if (p.pilot > 0) p.squadron.returning.push({ rating: p.pilot, stages: 3 });
    return true;
  }
  if (r.pilotSaved.includes(roll)) {
    if (p.pilot > 0) p.squadron.returning.push({ rating: p.pilot, stages: 3 });
    return true;
  }
  return false;
}

const isGun = (kind: string) => kind === "gun" || kind === "antitank" || kind === "antiaircraft";

/** With the simple supply rules each unit with guns uses an Ammunition Point to fire at a group (47.21). Returns those that have none. */
function loadFlak(d: Draft, side: Side, hex: HexId): Set<string> {
  const silent = new Set<string>();
  for (const u of Object.values(d.s.units)) {
    if (u.side !== side || u.hex !== hex || !u.elements.some((e) => e.toe > 0 && isGun(elementType(d.content, e).kind) && elementType(d.content, e).aa)) continue;
    if (!draw(d, u as Unit, "ammo", d.content.rules.supply.airGame!.flakAmmo)) silent.add(u.id);
  }
  return silent;
}

/** Anti-aircraft points the side has in the hex for a target group (46.1, 46.22, 36.18), and how many of them are light. */
function flakPoints(content: GameContent, state: GameState, side: Side, hex: HexId, group: "other" | "fighter" | "strafe", silent?: ReadonlySet<string>, field?: string): { total: number; light: number } {
  let total = 0;
  let light = 0;
  for (const u of Object.values(state.units)) {
    if (u.side !== side || u.hex !== hex) continue;
    for (const e of u.elements) {
      if (e.toe <= 0) continue;
      const t = elementType(content, e);
      if (!t.aa) continue;
      // Infantry, recce and tanks fire only at fighter missions, strafers and dive-bombers; tanks not at patrolling fighters (46.16, 46.22).
      if (t.kind === "tank" && group !== "strafe") continue;
      if ((t.kind === "tank" || t.kind === "recce" || t.kind === "infantry") && group === "other") continue;
      if (silent?.has(u.id) && isGun(t.kind)) continue;
      total += e.toe * t.aa;
      if (!t.heavyAa) light += e.toe * t.aa;
    }
  }
  if (group === "strafe" && state.air!.facilities.some((f) => f.hex === hex) && state.air!.squadrons.some((s) => s.hex === hex && s.side === side)) {
    total += rulesOf(content).flak.facilityAa;
    light += rulesOf(content).flak.facilityAa;
  }
  // The AA Points printed in the off-map boxes (41.85).
  const box = state.air!.facilities.find((f) => f.hex === hex && f.aa !== undefined);
  if (box?.aa && box.side === side) total += box.aa;
  // Malta's AA Points (44.18), counted as heavy: fighters cannot silence them.
  if (side === "commonwealth" && hex === content.scenario.air?.malta?.malta) {
    const base = state.air!.facilities.find((f) => f.hex === hex);
    total += field && base?.fields ? (aaPlaces(state, base)[field] ?? 0) : (state.air!.maltaAa ?? 0);
  }
  // Ships always fire, in port as well (30.38), and so does the wreck in the harbor.
  if (side === "commonwealth" && (!field || field === content.scenario.air?.malta?.harbor)) for (const s of shipsAt(state, hex, "axis", content)) {
    total += s.aa;
    light += s.aa;
  }
  const { hulk } = content.scenario;
  if (hulk && hulk.side === side && hulk.hex === hex && !state.hulkGone && !Object.values(state.units).some((u) => u.side !== side && u.hex === hex)) {
    total += hulk.aa;
    light += hulk.aa;
  }
  return { total, light };
}

/** Flak at the planes over a hex (46). */
function flak(d: Draft, hex: HexId, planes: Plane[], night = false, field?: string) {
  const { content } = d;
  const fr = rulesOf(content).flak;
  for (const side of SIDES) {
    const enemy = otherSide(side);
    const over = planes.filter((p) => p.side === enemy && !p.dead && !p.aborted && p.hex === hex);
    if (over.length === 0) continue;
    // Fighters on flak suppression silence light AA, three planes to a point (40.74); they are not fired at (46.24).
    const suppressors = over.filter((p) => p.kind === "suppress").length;
    let silenced = Math.floor(suppressors / fr.suppressPer);
    // Every mission is a target of its own, fighters on patrol are one, and so are strafers with dive-bombers (46.26).
    const missions = new Map<string, Plane[]>();
    for (const p of over.filter((x) => (x.kind === "bomb" && !x.type.dual) || x.kind === "recon" || x.kind === "transport" || x.kind === "drop")) {
      const key = p.kind === "bomb" ? `bomb:${p.targetKind}:${p.mission.targetId ?? ""}` : p.kind;
      missions.set(key, [...(missions.get(key) ?? []), p]);
    }
    const all: { group: "other" | "fighter" | "strafe"; planes: Plane[] }[] = [
      ...[...missions].map(([, of]) => ({ group: "other" as const, planes: of })),
      { group: "fighter" as const, planes: over.filter((p) => p.kind === "cap" || p.kind === "capOffensive" || p.kind === "scramble") },
      { group: "strafe" as const, planes: over.filter((p) => p.kind === "strafe" || (p.kind === "bomb" && p.type.dual)) },
    ].filter((g) => g.planes.length > 0);
    // The owner fires at as many of them as he likes (46.27), and may save the ammunition.
    const can = all.filter((g) => flakPoints(content, d.s as GameState, side, hex, g.group, undefined, field).total > 0);
    if (can.length === 0) continue;
    const { picks } = ask(d, side, {
      ask: "choose",
      about: "flak",
      hex,
      items: can.map((g) => ({ kind: g.group === "other" ? g.planes[0]!.kind : g.group, planes: g.planes.length, ...(night ? { night: true as const } : {}), worth: 0 })),
      suggested: { ask: "choose", picks: can.map((_, i) => i) },
    });
    const groups = can.filter((_, i) => picks.includes(i));
    for (const g of groups) {
      const simple = simpleAir(d.s);
      const pts = flakPoints(content, d.s as GameState, side, hex, g.group, simple ? loadFlak(d, side, hex) : undefined, field);
      const cut = Math.min(silenced, pts.light);
      silenced -= cut;
      let points = pts.total - cut;
      if (points <= 0) continue;
      // Each AA TOE point firing uses an Ammunition Point (50.2); guns without it are silent. Bases kept supplied off the map need none.
      if (!simple && !d.s.air!.facilities.some((f) => f.hex === hex && f.supplied)) {
        points = Math.floor(takeAt(d, side, hex, "ammo", points));
        if (points <= 0) continue;
      }
      let shift = g.group === "other" ? (fr.adjust.filter((a) => g.planes.length >= a.from).pop()?.shift ?? 0) : 0;
      // At night flak fires a column to the left; from the lowest column it does nothing (41.48).
      if (night) {
        if (shift === 0 && !fr.otherDestroyed.columns.some((c, i) => i > 0 && points >= c)) continue;
        shift -= 1;
      }
      const dice: DiceThrow[] = [];
      const shot = twoDice(d);
      const destroyed = tableResult(g.group === "other" ? fr.otherDestroyed : fr.fighterDestroyed, points, shot.twoDigit, shift) ?? 0;
      dice.push(tens("flakShot", shot, { side, got: destroyed }));
      let aborted = 0;
      if (g.group === "other") {
        const turned = twoDice(d);
        aborted = tableResult(fr.otherAborted, points, turned.twoDigit, shift) ?? 0;
        dice.push(tens("flakTurned", turned, { side, got: aborted }));
      }
      const pool = g.planes.filter((p) => !p.dead);
      for (const p of pool.slice(0, destroyed)) {
        p.dead = true;
        if (p.type.fighter) recoverPilot(d, p, dice);
      }
      for (const p of pool.slice(destroyed, destroyed + aborted)) p.aborted = true;
      d.events.push({ type: "Flak", hex, side, points, destroyed: Math.min(destroyed, pool.length), aborted: Math.max(0, Math.min(aborted, pool.length - destroyed)), dice });
    }
  }
}

/** Battalion-equivalents of a battalion or company for bombing pins: tank and gun units count double (41.31). */
function pinWeight(content: GameContent, u: Unit, p: AimPoint): number {
  const base = u.size === "company" ? 1 / 3 : 1;
  const heavy = p.cls === "gun" || p.at.some((i) => elementType(content, u.elements[i]!).kind === "tank");
  return Math.round((heavy ? base * 2 : base) * 100) / 100;
}

/** The kind of truck lost next, so that the kinds suffer as evenly as they can (40.62, 41.32). */
function nextTruck(trucks: Trucks, gone: { light: number; medium: number; heavy: number }): "light" | "medium" | "heavy" {
  const t = TRUCK_TYPES.filter((x) => trucks[x] > 0).sort((a, b) => gone[a] - gone[b] || trucks[b] - trucks[a])[0]!;
  gone[t]++;
  return t;
}

/** Lose Truck Points from the side's convoys in the hex, evenly by kind; what they carried is lost with them, a like share of everything. */
function loseConvoyTrucks(d: Draft, side: Side, hex: HexId, n: number): number {
  if (simpleAir(d.s)) return losePoints(d, side, hex, n);
  let left = n;
  const gone = { light: 0, medium: 0, heavy: 0 };
  for (const c of (d.s.logistics?.convoys ?? []).filter((x) => x.side === side && x.hex === hex)) {
    const had = totalTrucks(c.trucks);
    while (left > 0 && totalTrucks(c.trucks) > 0) {
      const before = totalTrucks(c.trucks);
      const t = nextTruck(c.trucks, gone);
      c.trucks[t] -= 1;
      for (const k of KINDS) c.cargo[k] = Math.floor((c.cargo[k] * (before - 1)) / before * 100) / 100;
      // A big truck carried more than its share by count: what the rest cannot hold went with it.
      const load = totalTrucks(c.trucks) > 0 ? loadFraction(d.content, c.trucks, c.cargo) : 0;
      if (load > 1) for (const k of KINDS) c.cargo[k] = Math.floor((c.cargo[k] / load) * 100) / 100;
      left--;
    }
    shareRiders(d, c as Convoy, had);
  }
  d.s.replacements = d.s.replacements.filter((r) => r.toe > 0);
  d.s.logistics!.convoys = d.s.logistics!.convoys.filter((c) => totalTrucks(c.trucks) > 0);
  return n - left;
}

/** Destroy a share of every dump of the side in the hex. */
function hitDumps(d: Draft, side: Side, hex: HexId, percent: number) {
  if (simpleAir(d.s)) return hitSupplyUnits(d, side, hex, percent);
  // Bombs and shells find out a dummy (54.12).
  if (d.s.logistics?.dumps.some((x) => x.dummy && x.hex === hex && x.side === side)) d.s.logistics.dumps = d.s.logistics.dumps.filter((x) => !(x.dummy && x.hex === hex && x.side === side));
  for (const x of d.s.logistics?.dumps ?? []) {
    if (x.hex !== hex || x.side !== side) continue;
    for (const k of KINDS) x[k] = Math.round(x[k] * (1 - percent / 100) * 100) / 100;
  }
}

/** Planes on the ground of the side in the hex lose `n` (destroyed, or repairable on the recovery roll for strafed ones). */
function hitGrounded(d: Draft, side: Side, hex: HexId, n: number, strafed: boolean, dice: DiceThrow[], field?: string, at: ReadonlySet<string> | null = null) {
  let left = n;
  // On Malta only what stands at the facility that is hit.
  const base = field ? d.s.air!.facilities.find((f) => f.hex === hex && f.fields) : undefined;
  const here = at ?? (base ? new Set([...placesAt(d.content, base as Field, d.s.air!.squadrons as Squadron[])].filter(([, x]) => x === field).map(([id]) => id)) : null);
  for (const sq of d.s.air!.squadrons.filter((s) => s.side === side && s.hex === hex && (!here || here.has(s.id)))) {
    for (const p of sq.planes) {
      while (left > 0 && p.ready + p.unready > 0) {
        left--;
        let repair = false;
        if (strafed) {
          const wins = rulesOf(d.content).recovery.strafedRepair;
          const roll = die(d);
          repair = wins.includes(roll);
          dice.push(one("strafedPlane", roll, { side, wins, got: repair }));
        }
        if (p.ready > 0) p.ready--;
        else p.unready--;
        // Mended for a Stores and a Fuel Point, it flies a Game-Turn later (45.62).
        if (repair && repairGrounded(d, sq, p.type)) addRepair(d.content, sq, p.type, 1, 3);
      }
    }
    prunePlanes(d.content, sq);
  }
}

/** What bombs or shells do to a place (41.35-41.38, 12.5): percent of a dump, levels of an air facility, or a hit on the rest. */
export function hitSite(d: Draft, side: Side, hex: HexId, site: SiteKind, result: number, dice: DiceThrow[] = [], heavy = true, shells = false, field?: string) {
  const { content } = d;
  const enemy = otherSide(side);
  switch (site) {
    case "dump":
      hitDumps(d, enemy, hex, result);
      // A Truck Point of the convoys in the hex for each 10% destroyed (41.35).
      if (heavy) loseConvoyTrucks(d, enemy, hex, Math.floor(result / 10));
      return;
    case "facility": {
      const f = fieldHit(d.s.air?.facilities ?? [], hex, shells);
      if (!f) return;
      const part = field ? f.fields?.find((x) => x.id === field) : undefined;
      const levels = Math.min(result, part?.level ?? f.level);
      // The fields in the Tripoli and Tunisia boxes always have room (41.84).
      const stand = part ? new Set([...placesAt(content, f as Field, d.s.air!.squadrons as Squadron[])].filter(([, at]) => at === field).map(([id]) => id)) : null;
      if (part) changeField(f, field!, -levels);
      else if (f.aa === undefined) f.level -= levels;
      // A tenth of the planes on the ground for each level lost (41.36).
      const grounded = d.s.air!.squadrons.filter((s) => s.side === enemy && s.hex === hex && (!stand || stand.has(s.id))).reduce((n, s) => n + s.planes.reduce((m, p) => m + p.ready + p.unready, 0), 0);
      hitGrounded(d, enemy, hex, Math.floor((grounded * levels * 10) / 100), false, dice, field, stand);
      return;
    }
    case "fortification": {
      // One level at most each Operations Stage (41.37).
      const level = fortLevel(content, d.s as GameState, hex);
      const already = d.s.stageCombat.razed?.includes(hex) ?? false;
      facilityBombed(d, hex);
      if (level > 0 && !already) {
        (d.s.stageCombat.razed ??= []).push(hex);
        d.s.fortLevels[hex] = level - 1;
        facilityHit(d, hex, level - 1);
      }
      return;
    }
    case "road":
      if (roadWhole(content, d.s.works, hex)) d.s.works = { ...d.s.works, roadsCut: [...(d.s.works?.roadsCut ?? []), hex] };
      return;
    case "railroad":
      if (railAt(content, d.s.works, hex)) d.s.works = { ...d.s.works, railsCut: [...(d.s.works?.railsCut ?? []), hex] };
      return;
    case "pipeline":
      destroyPipelinesAt(d, hex, side);
      return;
  }
}

/** Bombing (41.3) and strafing (40.6) of one target in a hex by one side. */
function strike(d: Draft, side: Side, hex: HexId, targetKind: AirTargetKind, mission: "bomb" | "strafe", planes: readonly Plane[], night = false, targetId?: string, extra = 0, field?: string) {
  const { content } = d;
  const ar = rulesOf(content);
  const enemy = otherSide(side);
  const state = d.s as GameState;
  // Night bombers carry half their load (41.45).
  const load = planes.reduce((n, p) => n + (carriesTorpedoes(p.type, p.mission) ? p.type.torpedo! : p.type.bomb), 0);
  if (targetKind === "ships") {
    // Bombs and torpedoes are rolled for apart (41.72).
    for (const cause of ["bombs", "torpedoes"] as const) {
      const strength = planes.reduce((n, p) => n + (carriesTorpedoes(p.type, p.mission) !== (cause === "torpedoes") ? 0 : cause === "torpedoes" ? p.type.torpedo! : p.type.bomb), 0);
      const ships = shipsAt(d.s as GameState, hex, side, content);
      const table = cause === "torpedoes" ? ar.torpedoes : ar.bombing.units;
      if (strength <= 0 || ships.length === 0 || !table) continue;
      const thrown = twoDice(d);
      const points = tableResult(table, strength, thrown.twoDigit) ?? 0;
      damageShips(d, cause, hex, ships, points, { strength, dice: [tens("airStrike", thrown, { side, got: points })] });
    }
    return;
  }
  const strength = mission === "bomb" ? (night ? Math.floor(load / 2) : load) + extra : planes.reduce((n, p) => n + p.type.tacair, 0);
  if (strength <= 0) return;
  // A bombed hex may not be patrolled this Stage (16.21).
  if (mission === "bomb" && !d.s.stageCombat.barraged.includes(hex)) d.s.stageCombat.barraged.push(hex);
  const thrown = twoDice(d);
  const roll = thrown.twoDigit;
  let result = 0;
  if (mission === "bomb") {
    const table = targetKind === "units" || targetKind === "flak" ? ar.bombing.units : targetKind === "convoy" || targetKind === "trucks" ? ar.bombing.trucks : targetKind === "dump" ? ar.bombing.dump : targetKind === "fortification" ? ar.bombing.fortification : targetKind === "road" ? ar.bombing.road! : targetKind === "railroad" ? ar.bombing.railroad! : ar.bombing.facility;
    result = tableResult(table, strength, roll) ?? 0;
  } else {
    let shift = 0;
    if (targetKind === "convoy" || targetKind === "dump" || targetKind === "trucks") shift = 1;
    if (targetKind === "units") {
      // As printed: one column left in a fortification of level zero or one, two in level two.
      const level = fortLevel(content, state, hex);
      shift = level >= 2 ? -2 : -1;
    }
    result = tableResult(ar.strafing, strength, roll, shift) ?? 0;
  }
  // What is thrown for the effects below is added to the same record.
  const dice: DiceThrow[] = [tens("airStrike", thrown, { side, got: result })];
  d.events.push({ type: "AirStrike", hex, side, targetKind, strength, roll, result, mission, dice });
  if (result <= 0) return;
  const enemies = Object.values(d.s.units).filter((u) => u.side === enemy && u.hex === hex && !u.raider);
  switch (targetKind) {
    case "units": {
      if (mission === "bomb") {
        // The bomber names his targets as for a barrage: a unit he knows of, otherwise only its class (41.31, 12.2).
        const known = (u: Unit) => u.id === targetId || d.s.intel[side][u.id]?.hex === hex;
        // Single battalions, also those within a formation (12.21).
        const targets = aimPoints(content, enemies as Unit[]).sort((a, b) => Number(b.unitId === targetId) - Number(a.unitId === targetId) || a.cls.localeCompare(b.cls) || a.key.localeCompare(b.key));
        const items = targets.map((p) => ({ kind: p.cls, ...(known(d.s.units[p.unitId]! as Unit) ? { unitId: p.unitId } : {}), worth: pinWeight(content, d.s.units[p.unitId]! as Unit, p) }));
        const suggested: number[] = [];
        let left = result;
        items.forEach((x, i) => {
          if (x.worth > left + 1e-9) return;
          suggested.push(i);
          left -= x.worth;
        });
        const picks = suggested.length === items.length || suggested.length === 0 ? suggested : ask(d, side, { ask: "choose", about: "pins", hex, most: result, items, suggested: { ask: "choose", picks: suggested } }).picks;
        for (const i of picks) for (const at of targets[i]!.at) d.s.units[targets[i]!.unitId]!.elements[at]!.airPinned = true;
        // With its last battalion the headquarters lies pinned too.
        for (const u of enemies) if (bombed(u as Unit) && u.elements.every((e) => e.toe <= 0 || e.airPinned || elementType(content, e).kind === "hq")) for (const e of u.elements) e.airPinned = true;
      } else {
        // Strafing: TOE of the biggest infantry unit, and the trucks carrying it (40.61).
        const inf = enemies
          .filter((u) => u.elements.some((e) => e.toe > 0 && ["infantry", "machinegun", "engineer"].includes(elementType(content, e).kind)))
          .sort((a, b) => Number(b.id === targetId) - Number(a.id === targetId) || totalToe(b as Unit) - totalToe(a as Unit))[0];
        if (!inf) return;
        const carried = isMotorized(content, inf as Unit);
        let left = result;
        let lost = 0;
        for (const e of inf.elements) {
          if (left <= 0) break;
          if (e.toe <= 0 || !["infantry", "machinegun", "engineer"].includes(elementType(content, e).kind)) continue;
          const n = Math.min(e.toe, left);
          e.toe -= n;
          left -= n;
          lost += n;
        }
        const gone = { light: 0, medium: 0, heavy: 0 };
        if (carried) for (let i = 0; i < lost && totalTrucks(inf.trucks) > 0; i++) inf.trucks[nextTruck(inf.trucks, gone)]--;
        d.s.totals[enemy].toeLost += lost;
      }
      return;
    }
    case "convoy": {
      loseConvoyTrucks(d, enemy, hex, result);
      return;
    }
    case "trucks": {
      // A unit's own trucks (40.62, 41.32), evenly by kind.
      const gone = { light: 0, medium: 0, heavy: 0 };
      const u = enemies.sort((a, b) => Number(b.id === targetId) - Number(a.id === targetId) || totalTrucks(b.trucks) - totalTrucks(a.trucks))[0];
      if (u) for (let i = 0; i < result && totalTrucks(u.trucks) > 0; i++) u.trucks[nextTruck(u.trucks, gone)]--;
      return;
    }
    case "flak": {
      // Malta's points are kept by facility (44.18).
      if (field !== undefined && d.s.air!.maltaAa !== undefined) {
        const base = d.s.air!.facilities.find((f) => f.hex === hex)!;
        const at = aaPlaces(d.s as GameState, base);
        const lost = Math.min(result, field === "" ? d.s.air!.maltaAa : (at[field] ?? 0));
        if (lost <= 0) return;
        if (field !== "") d.s.air!.maltaAaAt = { ...at, [field]: at[field]! - lost };
        d.s.air!.maltaAa -= lost;
        d.events.push({ type: "MaltaAaLost", points: lost, total: d.s.air!.maltaAa });
        return;
      }
      // Points of anti-aircraft guns, pure anti-aircraft units first (41.33).
      let left = result;
      const guns = enemies
        .flatMap((u) => u.elements.map((e) => ({ u, e, t: elementType(content, e) })))
        .filter((x) => x.t.aa && x.e.toe > 0)
        .sort((a, b) => Number(b.t.kind === "antiaircraft") - Number(a.t.kind === "antiaircraft") || b.e.toe - a.e.toe);
      for (const x of guns) {
        const n = Math.min(left, x.e.toe);
        x.e.toe -= n;
        left -= n;
        d.s.totals[enemy].toeLost += n;
      }
      return;
    }
    case "tanks": {
      // The dice give the armor protection points that have to go (40.65); dummies are found out.
      const hits: number[] = [];
      for (let i = 0; i < result; i++) hits.push(die(d));
      const points = hits.reduce((n, x) => n + x, 0);
      dice.push({ kind: "tanksHit", side, dice: hits, got: points });
      d.s.dummyTanks = d.s.dummyTanks.filter((x) => !(x.hex === hex && x.side === enemy));
      const armored = (u: Mut<Unit>) => u.elements.reduce((n, e) => n + e.toe * elementType(content, e).armor, 0);
      const u = enemies.filter((x) => armored(x) > 0).sort((a, b) => Number(b.id === targetId) - Number(a.id === targetId) || armored(b) - armored(a))[0];
      let left = points;
      for (const e of [...(u?.elements ?? [])].sort((a, b) => b.toe - a.toe)) {
        const { armor } = elementType(content, e);
        if (left <= 0 || armor <= 0) continue;
        const n = Math.min(e.toe, Math.ceil(left / armor));
        e.toe -= n;
        left -= n * armor;
        d.s.totals[enemy].toeLost += n;
      }
      return;
    }
    case "dump":
    case "facility":
    case "fortification":
    case "road":
    case "railroad":
      hitSite(d, side, hex, targetKind, targetKind === "dump" && mission === "strafe" ? result * 10 : result, dice, mission === "bomb", false, field);
      return;
    case "planes": {
      let n = 0;
      const hits: number[] = [];
      for (let i = 0; i < result; i++) hits.push(die(d));
      for (const x of hits) n += x;
      dice.push({ kind: "planesHit", side, dice: hits, got: n });
      hitGrounded(d, enemy, hex, n, true, dice, field);
      return;
    }
    case "port": {
      const p = portToChange(d, portAt(content, hex));
      p.bombed = (p.bombed ?? 0) + result;
      p.hitThisStage = true;
      return;
    }
    case "pipeline": {
      if (result >= 2 && d.s.logistics?.pipelines) d.s.logistics.pipelines = d.s.logistics.pipelines.filter((x) => !(x.hex === hex && x.side === enemy));
      return;
    }
  }
}

/** Air reconnaissance of a hex (42.2): reported like patrols, tanks first, then infantry, then the rest. */
function recon(d: Draft, side: Side, hex: HexId, planes: number) {
  const { content } = d;
  const r = rulesOf(content).recon;
  const thrown = die(d);
  const by = Math.floor(planes / r.perPlanes);
  const roll = thrown + by;
  const n = r.reveal[Math.min(r.reveal.length - 1, Math.max(0, roll - 1))];
  const enemy = otherSide(side);
  const order = (x: { readonly elements: Unit["elements"] }) => ({ tank: 0, recce: 1, infantry: 2, machinegun: 2, engineer: 2 })[mainKind(content, x) as "tank"] ?? 3;
  // Every battalion counts, also those inside a formation's counter.
  const strength = (elements: Unit["elements"]) => elements.reduce((s, e) => s + (elementType(content, e).kind === "hq" ? 0 : e.toe), 0);
  const pool = Object.values((d.s as GameState).units)
    .filter((u) => u.side === enemy && u.hex === hex && !u.raider && totalToe(u) > 0)
    .flatMap((u) => whatIsThere(content, [u]))
    .filter((x) => strength(x.elements) > 0)
    .sort((a, b) => order(a) - order(b) || a.id.localeCompare(b.id));
  let revealed = 0;
  const dummy = d.s.dummyTanks.find((t) => t.hex === hex && t.side === enemy);
  const leeway = content.rules.patrol?.toeLeeway ?? 2;
  // The owner may shade the strengths, by itself that is left to a die; a dummy tank battalion passes for three points (42.24).
  const items = [
    ...(dummy ? [{ id: `dummy:${dummy.id}`, name: "Dummy tank battalion", toe: 3, least: Math.max(0, 3 - leeway), most: 3 + leeway, dummy: true as const }] : []),
    ...pool.map((x) => ({ id: x.id, name: x.name, toe: strength(x.elements), least: Math.max(0, Math.ceil(strength(x.elements) - leeway)), most: Math.floor(strength(x.elements) + leeway) })),
  ];
  // Tanks first, then infantry, then the rest: the order is not the owner's to choose, only what he says of them.
  const seen = items.slice(0, n === null || n === undefined ? items.length : n);
  if (seen.length > 0) {
    const suggested = { ask: "describe" as const, told: seen.map((x) => ({ id: x.id, toe: "dummy" in x ? 3 : Math.min(x.most, Math.max(x.least, Math.round(x.toe + [-1, -0.5, 0, 0, 0.5, 1][die(d) - 1]! * leeway))) })) };
    const { told } = ask(d, enemy, { ask: "describe", planes: true, hex, count: seen.length, items: seen, suggested });
    for (const t of told) {
      const x = pool.find((y) => y.id === t.id);
      const when = { turn: d.s.clock.turn, stage: d.s.clock.stage, toe: t.toe, hex };
      d.s.intel[side][t.id] = x
        ? { ...when, kind: mainKind(content, x), motorized: isMotorized(content, x.unit), ...(x.id !== x.unit.id ? { name: x.name, of: x.unit.id } : {}) }
        : { ...when, kind: "tank", motorized: false };
      revealed++;
    }
  }
  d.events.push({ type: "AirRecon", hex, side, roll, revealed, dice: [one("airRecon", thrown, { side, mods: [{ why: "planes", by }], got: n ?? "all" })] });
}

/** Bombs and strafing by one side in a hex: a roll for each kind of target, and for each unit singled out. */
function strikeAll(d: Draft, side: Side, hex: HexId, mine: readonly Plane[], night: boolean) {
  const keyOf = (p: Plane) => `${p.kind}:${p.targetKind}:${p.mission.targetId ?? ""}`;
  const keys = new Set(mine.filter((p) => p.kind === "bomb" || p.kind === "strafe").map(keyOf));
  for (const key of [...keys].sort()) {
    const [mission, targetKind, targetId] = key.split(":") as ["bomb" | "strafe", AirTargetKind, string];
    const group = mine.filter((p) => keyOf(p) === key);
    // Strafing a port is part of the bombing raid on it (40.66).
    if (mission === "strafe" && targetKind === "port") continue;
    const strafers = targetKind === "port" && mission === "bomb" ? mine.filter((p) => (p.kind === "strafe" && p.targetKind === "port") || (p.kind === "bomb" && p.targetKind === "port" && p.type.dual)) : [];
    if (targetKind === "mines") layMines(d, side, hex, group, night);
    else strike(d, side, hex, targetKind, mission, group, night, targetId || undefined, Math.floor(strafers.reduce((n, p) => n + p.type.tacair, 0) / 2));
    // Planes that may strafe and bomb together also strafe what they bomb (39.2).
    if (mission === "bomb" && (targetKind === "units" || targetKind === "convoy" || targetKind === "dump" || targetKind === "trucks")) {
      const dual = group.filter((p) => p.type.dual);
      if (dual.length > 0) strike(d, side, hex, targetKind, "strafe", dual, false, targetId || undefined);
    }
  }
}

/** The port at a hex, or in an off-map box (41.83), by the name the ports are kept under. */
function portAt(content: GameContent, hex: HexId): string {
  return content.scenario.air?.facilities.find((f) => f.hex === hex)?.port ?? hex;
}

/** Mines dropped in a harbor (41.39): a die for every six bombers, by their average load. Each mine costs the port a level (55.27). */
function layMines(d: Draft, side: Side, hex: HexId, planes: readonly Plane[], night: boolean) {
  const bands = rulesOf(d.content).mining ?? [];
  const dice: DiceThrow[] = [];
  let laid = 0;
  for (let i = 0; i + 6 <= planes.length; i += 6) {
    const load = planes.slice(i, i + 6).reduce((n, p) => n + p.type.bomb, 0) / 6 / (night ? 2 : 1);
    const atMost = bands.find((b) => load <= b.upTo)?.roll ?? 0;
    const roll = die(d);
    if (roll <= atMost) laid++;
    dice.push(one("harborMines", roll, { side, atMost, got: roll <= atMost }));
  }
  if (laid > 0) {
    const p = portToChange(d, portAt(d.content, hex));
    p.mined = (p.mined ?? 0) + laid;
  }
  d.events.push({ type: "HarborMined", side, hex, planes: planes.length, laid, dice });
}

/** Fighters whose maneuver is no more than this below the best enemy patrol's may turn back (39.35). */
const ABORT_MARGIN = 10;

/**
 * Before the shooting over a hex, each side may turn planes back, drop fuel
 * tanks or bombs, and say whether its fighters seek battle (39.3, 45.14,
 * 45.7). Returns false when nobody wants a fight: every plane goes home.
 */
function decideBattle(d: Draft, hex: HexId, planes: readonly Plane[], night: boolean): boolean {
  const { content } = d;
  const isFighter = (p: Plane) => FIGHTER_KINDS.has(p.kind) && p.kind !== "suppress";
  const of = (s: Side) => planes.filter((p) => p.side === s && !p.dead && !p.aborted);
  if (SIDES.some((s) => of(s).length === 0) || !planes.some((p) => !p.dead && !p.aborted && FIGHTER_KINDS.has(p.kind))) return true;
  const choices = SIDES.map((side) => {
    const own = of(side);
    const foes = of(otherSide(side));
    const patrol = foes.filter(isFighter);
    const best = Math.max(-Infinity, ...patrol.map((p) => p.type.maneuver));
    const screen = Math.ceil(patrol.length / 4);
    const cover = own.filter(isFighter).length;
    const groups = new Map<string, Plane[]>();
    for (const p of own) {
      const key = `${p.squadron.id}|${p.typeId}|${p.kind}|${p.targetKind ?? ""}`;
      groups.set(key, [...(groups.get(key) ?? []), p]);
    }
    const lists = [...groups.values()];
    const rows = lists.map((g) => {
      const { type, kind, squadron, typeId } = g[0]!;
      const outflies = patrol.length === 0 || (type.fighter ? type.maneuver - best >= -ABORT_MARGIN : type.maneuver > best);
      const behindScreen = !type.fighter && !outflies && cover >= screen;
      const spare = type.base !== undefined && type.fighter ? (type.bomb > 0 ? ("bombs" as const) : type.cap ? ("tanks" as const) : null) : null;
      return { squadronId: squadron.id, type: typeId, kind, planes: g.length, mayAbort: kind !== "capOffensive" && (outflies || behindScreen), behindScreen, canDrop: spare };
    });
    const must = own.some((p) => p.kind === "capOffensive");
    // Tanks go when the planes can get home without them; bombs stay on.
    const drop = lists.map((g, i) => rows[i]!.canDrop === "tanks" && patrol.length > 0 && (airDistance(content, g[0]!.squadron.hex, hex) ?? Infinity) <= aircraft(content, g[0]!.type.base!).range);
    const answer = ask(d, side, {
      ask: "airBattle",
      hex,
      night,
      must,
      rows,
      screen,
      enemy: { fighters: patrol.length, others: foes.length - patrol.length },
      suggested: { ask: "airBattle", fight: true, abort: rows.map(() => 0), drop },
    });
    return { side, own, lists, answer, must };
  });
  let sought = false;
  for (const c of choices) {
    c.lists.forEach((g, i) => {
      const n = Math.min(c.answer.abort[i]!, g.length);
      for (const p of g.slice(0, n)) p.aborted = true;
      if (!c.answer.drop[i]) return;
      for (const p of g.slice(n)) {
        const bombs = p.type.bomb > 0;
        p.type = aircraft(content, p.type.base!);
        // Without its bombs a fighter-bomber is a fighter again; without its tanks a fighter has the shorter way home (45.7).
        if (bombs) p.kind = "cap";
        else p.shortRange = true;
      }
    });
    const back = c.lists.reduce((n, _, i) => n + c.answer.abort[i]!, 0);
    if (back > 0) d.events.push({ type: "MissionsAborted", side: c.side, hex, planes: back });
    if (c.must || (c.answer.fight && c.own.some((p) => !p.aborted && FIGHTER_KINDS.has(p.kind)))) sought = true;
  }
  if (sought) return true;
  for (const p of planes) if (!p.dead) p.aborted = true;
  d.events.push({ type: "BattleDeclined", hex });
  return false;
}

/** Scramble (40.3): each squadron standing by may go for an enemy mission in reach, by a die on the distance. */
function scramble(d: Draft, planes: readonly Plane[]) {
  const { content } = d;
  const table = rulesOf(content).scramble;
  const groups = new Map<string, Plane[]>();
  for (const p of planes) if (p.kind === "scramble") groups.set(p.squadron.id, [...(groups.get(p.squadron.id) ?? []), p]);
  const rolls: { group: Plane[]; target: HexId; need: number }[] = [];
  for (const [squadronId, group] of groups) {
    const { side, night, squadron } = group[0]!;
    const base = squadron.hex;
    const foes = planes.filter((p) => p.side !== side && p.kind !== "scramble" && p.night === night);
    const fighterHexes = new Set(foes.filter((p) => FIGHTER_KINDS.has(p.kind)).map((p) => p.hex));
    const reach = Math.min(...group.map((p) => p.type.range));
    const options = [...new Set(foes.map((p) => p.hex))]
      .filter((h) => isMapHex(h) && hexDistance(base, h) <= reach)
      // The way there leads past no other enemy fighters (40.33).
      .filter((h) => !hexLine(base, h).slice(0, -1).some((x) => fighterHexes.has(x)))
      .map((h) => ({ h, row: table.find((r) => hexDistance(base, h) <= r.upTo) }))
      .filter((x) => x.row)
      .sort((a, b) => hexDistance(base, a.h) - hexDistance(base, b.h) || a.h.localeCompare(b.h))
      // Night fighters scrambling against a night raid add two (40.91).
      .map(({ h, row }) => ({ hex: h, need: row!.roll - (night ? 2 : 0), fighters: fighterHexes.has(h), others: foes.some((p) => p.hex === h && !FIGHTER_KINDS.has(p.kind)) }))
      .filter((o) => o.need > 0);
    const { pick } = options.length === 0 ? { pick: null } : ask(d, side, { ask: "scramble", squadronId, planes: group.length, night, options, suggested: { ask: "scramble", pick: 0 } });
    // Nobody has to take off (40.32): planes that stay on the ground stay ready.
    if (pick === null) for (const p of group) p.stayed = p.aborted = true;
    else rolls.push({ group, target: options[pick]!.hex, need: options[pick]!.need });
  }
  for (const { group, target, need } of rolls) {
    const { side, night, squadron } = group[0]!;
    const roll = die(d);
    const by = night ? 2 : 0;
    const success = roll <= need;
    d.events.push({ type: "Scramble", side, squadronId: squadron.id, target, roll, success, dice: [one("scramble", roll, { side, mods: [{ why: "night", by }], atMost: need + by, got: success })] });
    for (const p of group) {
      if (success) {
        p.kind = "capOffensive";
        p.hex = target;
      } else p.aborted = true;
    }
  }
}

/**
 * Three or more fighters on offensive patrol reach into the six hexes around
 * them (40.23): with no enemy in their own hex they attack a mission in one
 * of those (40.26), or may catch one flying past, by the straight way from its
 * base (40.27).
 */
function patrols(d: Draft, planes: Plane[]) {
  const passing: { hex: HexId; group: Plane[]; foes: Plane[] }[] = [];
  for (const side of SIDES) {
    const groups = new Map<HexId, Plane[]>();
    // No air zone of control at night (40.93).
    for (const p of planes) if (p.side === side && p.kind === "capOffensive" && !p.aborted && !p.night) groups.set(p.hex, [...(groups.get(p.hex) ?? []), p]);
    for (const [hex, group] of groups) {
      const foes = planes.filter((p) => p.side !== side && !p.aborted && !p.night);
      if (group.length < 3 || !isMapHex(hex) || foes.some((p) => p.hex === hex)) continue;
      const option = (target: HexId, of: readonly Plane[]) => ({ target, fighters: of.some((p) => FIGHTER_KINDS.has(p.kind)), others: of.some((p) => !FIGHTER_KINDS.has(p.kind)) });
      const near = new Set(neighbourIds(hex));
      const next = [...near]
        .map((h) => ({ h, of: foes.filter((p) => p.hex === h) }))
        .filter((x) => x.of.length > 0)
        .sort((a, b) => b.of.length - a.of.length || a.h.localeCompare(b.h));
      if (next.length > 0) {
        const { pick } = ask(d, side, { ask: "intercept", hex, planes: group.length, must: true, options: next.map((x) => option(x.h, x.of)), suggested: { ask: "intercept", pick: 0 } });
        for (const p of group) p.hex = next[pick ?? 0]!.h;
        continue;
      }
      near.add(hex);
      const passes = new Map<HexId, Plane[]>();
      for (const p of foes) {
        // Fighters that scrambled are after a mission themselves; from bases off the map no way is drawn.
        if (p.mission.kind === "scramble" || !isMapHex(p.squadron.hex) || !isMapHex(p.hex)) continue;
        if (hexLine(p.squadron.hex, p.hex).slice(1).some((h) => near.has(h))) passes.set(p.hex, [...(passes.get(p.hex) ?? []), p]);
      }
      const ways = [...passes].map(([target, of]) => ({ target, of })).sort((a, b) => b.of.length - a.of.length || a.target.localeCompare(b.target));
      if (ways.length === 0) continue;
      const escort = ways[0]!.of.filter((p) => FIGHTER_KINDS.has(p.kind)).length;
      const { pick } = ask(d, side, { ask: "intercept", hex, planes: group.length, must: false, options: ways.map((x) => option(x.target, x.of)), suggested: { ask: "intercept", pick: group.length >= escort ? 0 : null } });
      if (pick !== null) passing.push({ hex, group, foes: ways[pick]!.of });
    }
  }
  for (const { hex, group, foes } of passing) {
    const here = [...group, ...foes].filter((p) => !p.dead && !p.aborted);
    if (here.every((p) => p.side === group[0]!.side) || here.every((p) => p.side !== group[0]!.side)) continue;
    d.events.push({ type: "Intercepted", side: group[0]!.side, hex, target: foes[0]!.hex });
    decideBattle(d, hex, here, false);
    airCombat(d, hex, here.filter((p) => !p.aborted), false);
    // One mission a Stage (40.27); what is left of it flies on.
    for (const p of group) if (!p.dead) p.aborted = true;
  }
}

/** Fly all missions assigned this Stage. */
export function flyMissions(d: Draft) {
  const { content } = d;
  const air = d.s.air!;
  const planes: Plane[] = [];
  for (const m of air.missions) {
    const sq = air.squadrons.find((s) => s.id === m.squadronId);
    if (!sq) continue;
    const entry = sq.planes.find((p) => p.type === m.type);
    if (!entry) continue;
    const n = Math.min(m.planes, entry.ready);
    entry.ready -= n;
    const t = aircraft(content, m.type);
    // Cargo is loaded at the base as the transports take off.
    if (m.cargo && d.s.logistics && !air.facilities.some((f) => f.hex === sq.hex && f.supplied)) for (const k of KINDS) takeAt(d, m.side, sq.hex, k, m.cargo[k]);
    // Fighters take the squadron's best pilots; the rest fly with unrated ones (40.16).
    for (let i = 0; i < n; i++) {
      const pilot = t.fighter && sq.pilots.length > 0 ? sq.pilots.shift()! : 0;
      planes.push({ side: m.side, squadron: sq, type: t, typeId: m.type, kind: m.kind, hex: m.target, targetKind: m.targetKind, night: m.night === true, mission: m, pilot, dead: false, aborted: false });
    }
    if (m.kind !== "scramble") d.events.push({ type: "AirMissionFlown", side: m.side, kind: m.kind, target: m.target, planes: n, ...(m.targetKind ? { targetKind: m.targetKind } : {}), ...(isMapHex(sq.hex) ? {} : { from: sq.hex }) });
  }
  scramble(d, planes);
  patrols(d, planes);
  // Day missions first, then night missions (41.44).
  for (const night of [false, true]) {
    const live = (p: Plane) => !p.aborted && !p.dead && p.night === night;
    for (const hex of [...new Set(planes.filter(live).map((p) => p.hex))].sort()) {
      const here = planes.filter((p) => p.hex === hex && live(p));
      if (night) nightSearch(d, hex, here);
      if (decideBattle(d, hex, here, night)) {
        // Bombers from bases without cover (Crete, 43.24) fly "naked": the enemy's fighters meet them on their own, then the rest.
        const naked = here.filter((p) => !p.aborted && !p.type.fighter && d.s.air!.facilities.some((f) => f.hex === p.squadron.hex && f.noCover));
        if (naked.length > 0) {
          const side = naked[0]!.side;
          airCombat(d, hex, [...naked, ...here.filter((p) => !p.aborted && p.side !== side && FIGHTER_KINDS.has(p.kind))], night);
        }
        airCombat(d, hex, here.filter((p) => !p.aborted && !naked.includes(p)), night);
      }
      flak(d, hex, here, night);
      // The missions (41, 40.5, 42.2).
      for (const side of SIDES) {
        const mine = here.filter((p) => p.side === side && !p.dead && !p.aborted);
        const bombed = mine.some((p) => p.kind === "bomb");
        strikeAll(d, side, hex, mine, night);
        const scouts = mine.filter((p) => p.kind === "recon").length;
        // No reconnaissance of a hex under air bombardment (42.25).
        if (scouts > 0 && !bombed && !here.some((p) => p.side !== side && p.kind === "bomb")) recon(d, side, hex, scouts);
      }
    }
  }
  deliver(d, planes);
  comeHome(d, planes);
  for (const sq of air.squadrons) sq.pilots.sort((a, b) => b - a);
  air.missions = [];
}

/**
 * The way back (37.23): planes go home and must be refitted; when their base
 * cannot take them any more, or is too far without the tanks they dropped, they
 * land at another field of the side in reach, or crash near one.
 */
function comeHome(d: Draft, planes: readonly Plane[]) {
  const { content } = d;
  const air = d.s.air!;
  const state = d.s as GameState;
  const crashed = new Map<MSquadron, Plane[]>();
  for (const p of planes) {
    const sq = p.squadron;
    if (p.stayed) {
      sq.planes.find((x) => x.type === p.typeId)!.ready += 1;
      if (p.type.fighter && p.pilot > 0) sq.pilots.push(p.pilot);
      continue;
    }
    if (p.dead) continue;
    // Transports that stay where they landed wait there for a ground unit to look after them (42.32).
    if (p.mission.stay && !p.aborted) {
      const left = (air.stranded ??= []);
      const type = baseType(content, p.typeId);
      const same = left.find((x) => x.side === p.side && x.nation === sq.nation && x.hex === p.hex && x.type === type);
      if (same) same.planes++;
      else left.push({ side: p.side, nation: sq.nation, hex: p.hex, type, planes: 1 });
      continue;
    }
    const reach = (h: HexId) => {
      const dist = airDistance(content, p.hex, h);
      return dist === null ? !p.shortRange : dist <= p.type.range;
    };
    const home = operating(content, state, sq) && reach(sq.hex);
    const elsewhere = () => air.facilities.some((f) => f.hex !== sq.hex && holdsFacility(state, p.side, f) && air.squadrons.filter((s) => s.hex === f.hex).length < f.level && reach(f.hex));
    if (p.limping) {
      // Shot down but back at the base (45.63): repaired for a Stores and a Fuel Point (45.64), or written off.
      if (repairGrounded(d, sq, p.typeId)) addRepair(content, sq, p.typeId, 1, 3);
    } else if (home || elsewhere()) addUnready(content, sq, p.typeId, 1);
    else {
      crashed.set(sq, [...(crashed.get(sq) ?? []), p]);
      continue;
    }
    if (p.type.fighter && p.pilot > 0 && !p.limping) sq.pilots.push(p.pilot);
  }
  for (const [sq, group] of crashed) {
    const dice: DiceThrow[] = [];
    let saved = 0;
    for (const p of group) {
      const first = die(d);
      const lands = first <= 3;
      dice.push(one("crashLanding", first, { side: sq.side, atMost: 3, got: lands }));
      let pilot = 2;
      if (lands) {
        saved++;
        addRepair(content, sq, p.typeId, 1, 2);
      } else {
        const second = die(d);
        dice.push(one("pilot", second, { side: sq.side, got: second <= 2 ? "saved" : "lost" }));
        if (second > 2) continue;
        pilot = 3;
      }
      if (p.type.fighter && p.pilot > 0) sq.returning.push({ rating: p.pilot, stages: pilot });
    }
    d.events.push({ type: "CrashLanding", side: sq.side, squadronId: sq.id, planes: group.length, saved, dice });
  }
  for (const sq of air.squadrons) prunePlanes(content, sq);
}

/** Does the side use this facility: its own box or base, its squadrons there, or the hex under its control? */
export function holdsFacility(state: GameState, side: Side, f: { readonly hex: HexId; readonly side?: Side; readonly fromTurn?: number }): boolean {
  if (f.fromTurn !== undefined && state.clock.turn < f.fromTurn) return false;
  if (f.side) return f.side === side;
  const there = state.air!.squadrons.find((s) => s.hex === f.hex);
  if (there) return there.side === side;
  return state.control[f.hex] === side;
}

/** The plane itself, when it is readied as another row of the chart. */
export function baseType(content: GameContent, type: string): string {
  return aircraft(content, type).base ?? type;
}

/** Planes that have to be refitted: they lose whatever load they had. */
export function addUnready(content: GameContent, sq: MSquadron, type: string, planes: number) {
  if (planes <= 0) return;
  const base = baseType(content, type);
  const entry = sq.planes.find((p) => p.type === base);
  if (entry) entry.unready += planes;
  else sq.planes.push({ type: base, ready: 0, unready: planes });
}

function addRepair(content: GameContent, sq: MSquadron, type: string, planes: number, stages: number) {
  const list = (sq.repairing ??= []);
  const base = baseType(content, type);
  const same = list.find((r) => r.type === base && r.stages === stages);
  if (same) same.planes += planes;
  else list.push({ type: base, planes, stages });
}

/** Rows of the chart no ready plane has any more. */
function prunePlanes(content: GameContent, sq: MSquadron) {
  sq.planes = sq.planes.filter((p) => p.ready + p.unready > 0 || aircraft(content, p.type).base === undefined);
}

/** A Stores and a Fuel Point to mend a damaged plane (45.62), if they are there. */
function repairGrounded(d: Draft, sq: Squadron, _type: string): boolean {
  if (d.s.air!.facilities.some((f) => f.hex === sq.hex && f.supplied)) return true;
  if (simpleAir(d.s)) {
    // Stores are not counted (32.11).
    if (!baseHas(d.content, d.s as GameState, sq.side, sq.hex, "fuel", 1)) return false;
    baseTake(d, sq.side, sq.hex, "fuel", 1);
    return true;
  }
  if (availableAt(d.content, d.s as GameState, sq.side, sq.hex, "stores") < 1 || availableAt(d.content, d.s as GameState, sq.side, sq.hex, "fuel") < 1) return false;
  takeAt(d, sq.side, sq.hex, "stores", 1);
  takeAt(d, sq.side, sq.hex, "fuel", 1);
  return true;
}

// ------------------------------------------------------------ maintenance

/** A sandstorm over a base puts a fifth of its ready planes, rounded up, out of order until they are refitted (29.47, 38.37). */
export function sandstormOnBases(d: Draft) {
  const air = d.s.air;
  if (!air || d.s.weather?.kind !== "sandstorm") return;
  for (const side of SIDES)
    for (const hex of [...new Set(air.squadrons.filter((s) => s.side === side && isMapHex(s.hex)).map((s) => s.hex))].sort()) {
      if (weatherAt(d.content, d.s.weather, hex) !== "sandstorm") continue;
      const entries = air.squadrons.filter((s) => s.side === side && s.hex === hex).flatMap((s) => s.planes.map((p) => ({ s, p })));
      const planes = Math.ceil((entries.reduce((n, e) => n + e.p.ready, 0) * rulesOf(d.content).sandstormPercent) / 100);
      // Spread as evenly as can be: each time one plane of the biggest group still ready.
      for (let i = 0; i < planes; i++) {
        const { s, p } = entries.reduce((a, b) => (b.p.ready > a.p.ready ? b : a));
        p.ready--;
        addUnready(d.content, s, p.type, 1);
      }
      if (planes > 0) d.events.push({ type: "PlanesInSandstorm", side, hex, planes });
    }
}

/**
 * Tactical Maintenance Segment (38): each squadron at an operating facility
 * keeps its ground unit going (a Fuel and a Water Point each Stage, a Stores
 * Point each Game-Turn, 35.14), then tries to refit its unready planes:
 * a Stores Point for the attempt, fuel for each plane and an Ammunition Point
 * for the squadron and each bomber, then a die on the refit table.
 */
export function maintainAircraft(d: Draft, only?: ReadonlySet<string>) {
  const { content } = d;
  const ar = rulesOf(content);
  const air = d.s.air!;
  // Pilots coming back from bailing out (45.66).
  for (const sq of air.squadrons) {
    if (only) break;
    for (const r of sq.returning) r.stages -= 1;
    for (const r of sq.returning.filter((x) => x.stages <= 0)) sq.pilots.push(r.rating);
    sq.returning = sq.returning.filter((x) => x.stages > 0);
    // Planes mended after a crash or strafing come back to be refitted (37.23, 45.62).
    for (const r of sq.repairing ?? []) r.stages -= 1;
    for (const r of (sq.repairing ?? []).filter((x) => x.stages <= 0)) addUnready(content, sq, r.type, r.planes);
    if (sq.repairing) sq.repairing = sq.repairing.filter((x) => x.stages > 0);
    sq.pilots.sort((a, b) => b - a);
  }
  const state = () => d.s as GameState;
  const helped = new Map<string, number>();
  for (const sq of air.squadrons) {
    const unready = sq.planes.reduce((n, p) => n + p.unready, 0);
    if (only && !only.has(sq.id)) continue;
    if (onStrategic(state(), sq.id)) continue;
    // Planes whose own ground unit cannot work may be seen to by another one there with room to spare, not as well (35.17, 38.33).
    let host: string | null = null;
    let most = Infinity;
    if (!operating(content, state(), sq)) {
      if (unready === 0) continue;
      const spare = (o: MSquadron) => squadronSize(content, o.nation, d.s.clock.turn) - o.planes.reduce((n, p) => n + p.unready, 0) - (helped.get(o.id) ?? 0);
      const other = air.squadrons.filter((o) => o.id !== sq.id && o.side === sq.side && o.hex === sq.hex && !onStrategic(state(), o.id) && operating(content, state(), o as Squadron)).sort((a, b) => spare(b) - spare(a))[0];
      if (!other || spare(other) <= 0) continue;
      host = other.id;
      most = Math.min(unready, spare(other));
      helped.set(other.id, (helped.get(other.id) ?? 0) + most);
    }
    const from = content.scenario.air?.refitFrom;
    if (from?.side === sq.side && (d.s.clock.turn < from.turn || (d.s.clock.turn === from.turn && d.s.clock.stage < from.stage))) continue;
    // Bases kept supplied off the map (Malta, 44.16) need nothing from dumps.
    // With the simple supply rules a squadron pays once for all it readies (47.22, 47.23).
    const simple = simpleAir(d.s);
    const supplied = simple || air.facilities.some((f) => f.hex === sq.hex && f.supplied);
    const upkeep = host ? { fuel: 0, water: 0, stores: 0 } : { fuel: 1, water: 1, stores: d.s.clock.stage === 1 ? 1 : 0 };
    const has = (k: "fuel" | "water" | "stores" | "ammo", n: number) => supplied || availableAt(content, state(), sq.side, sq.hex, k) >= n;
    const takeAt = (dd: Draft, side: Side, hex: HexId, k: "fuel" | "water" | "stores" | "ammo", n: number) => {
      if (!supplied) takeFrom(dd, side, hex, k, n);
    };
    if (!has("fuel", upkeep.fuel) || !has("water", upkeep.water) || !has("stores", upkeep.stores)) {
      if (unready > 0) d.events.push({ type: "AirRefit", side: sq.side, squadronId: sq.id, roll: 0, refitted: 0, short: "the ground unit has no supplies" });
      continue;
    }
    takeAt(d, sq.side, sq.hex, "fuel", upkeep.fuel);
    takeAt(d, sq.side, sq.hex, "water", upkeep.water);
    takeAt(d, sq.side, sq.hex, "stores", upkeep.stores);
    if (unready === 0) continue;
    if (!has("stores", 1) || !has("ammo", 1)) {
      d.events.push({ type: "AirRefit", side: sq.side, squadronId: sq.id, roll: 0, refitted: 0, short: "no stores or ammunition" });
      continue;
    }
    takeAt(d, sq.side, sq.hex, "stores", 1);
    takeAt(d, sq.side, sq.hex, "ammo", 1);
    const cost = simple ? refitCost(content, sq, sq.planes.every((p) => p.unready <= 0 || aircraft(content, sq.loads?.[p.type] ?? p.type).fighter)) : { fuel: 0, ammo: 0 };
    if (!baseHasBoth(d, sq, cost)) {
      d.events.push({ type: "AirRefit", side: sq.side, squadronId: sq.id, roll: 0, refitted: 0, short: "no fuel or ammunition in reach" });
      continue;
    }
    let roll = 0;
    let can: number;
    const dice: DiceThrow[] = [];
    const perPlane = d.s.optional?.refitPerPlane ? ar.refitPerPlane?.[sq.nation] : undefined;
    if (perPlane !== undefined) {
      // Optional: two dice for each plane (38.39).
      can = 0;
      for (let i = 0; i < Math.min(unready, most); i++) {
        const thrown = twoDice(d);
        const ok = thrown.sum + (host ? 1 : 0) <= perPlane;
        if (ok) can++;
        dice.push(added("refitPlane", thrown, { side: sq.side, atMost: perPlane - (host ? 1 : 0), got: ok }));
      }
    } else {
      roll = die(d);
      const mod = sq.nation === "italian" ? ar.refit.italian : sq.nation === "german" ? ar.refit.german : 0;
      const percent = ar.refit.percent[Math.min(ar.refit.percent.length - 1, roll + mod + (host ? 1 : 0) - 1)] ?? 0;
      can = Math.ceil((Math.min(unready, most) * percent) / 100);
      dice.push(one("refit", roll, { side: sq.side, mods: [{ why: "nation", by: mod }, ...(host ? [{ why: "otherGroundUnit" as const, by: 1 }] : [])], got: percent }));
    }
    let done = 0;
    for (const p of [...sq.planes]) {
      // Readied as the row of the chart the owner asked for (4.44).
      const as = sq.loads?.[p.type] ?? p.type;
      const t = aircraft(content, as);
      while (can > 0 && p.unready > 0) {
        const ammo = t.fighter && !(t.base && t.bomb > 0) ? 0 : 1;
        if (!has("fuel", t.fuel) || !has("ammo", ammo)) break;
        takeAt(d, sq.side, sq.hex, "fuel", t.fuel);
        if (ammo) takeAt(d, sq.side, sq.hex, "ammo", ammo);
        p.unready--;
        const ready = sq.planes.find((x) => x.type === as);
        if (ready) ready.ready++;
        else sq.planes.push({ type: as, ready: 1, unready: 0 });
        can--;
        done++;
      }
    }
    if (done > 0) for (const k of ["fuel", "ammo"] as const) if (cost[k] > 0) baseTake(d, sq.side, sq.hex, k, cost[k]);
    d.events.push({ type: "AirRefit", side: sq.side, squadronId: sq.id, roll, refitted: done, dice });
  }
}

/** Is there fuel and ammunition in reach for a squadron's refit (47.13)? */
function baseHasBoth(d: Draft, sq: Squadron, cost: { readonly fuel: number; readonly ammo: number }): boolean {
  return (["fuel", "ammo"] as const).every((k) => cost[k] <= 0 || baseHas(d.content, d.s as GameState, sq.side, sq.hex, k, cost[k]));
}

/** Ground units and planes in a hex an enemy combat unit enters are lost to it (35.12, 35.27). */
export function overrunSquadrons(d: Draft, hex: HexId, by: Side) {
  const air = d.s.air;
  if (!air) return;
  for (const sq of air.squadrons.filter((s) => s.hex === hex && s.side !== by)) loseSquadron(d, sq, by);
  captureStranded(d, hex, by);
}

/** Ports recover a level lost to bombing for each Stage they are not bombed (55.18). */
export function portsRecover(d: Draft) {
  for (const p of Object.values(d.s.logistics?.ports ?? d.s.air?.ports ?? {})) {
    if ((p.bombed ?? 0) > 0 && !p.hitThisStage) p.bombed = (p.bombed ?? 0) - 1;
    p.hitThisStage = false;
  }
}

export function isFighterMission(kind: string): boolean {
  return FIGHTER_KINDS.has(kind);
}


/** Squadron size: ready plus reserve (35.23). */
export function squadronSize(content: GameContent, nation: string, turn: number): number {
  const row = rulesOf(content).squadronCapacity.find((r) => r.nation === nation && (r.fromTurn ?? -Infinity) <= turn && turn <= (r.toTurn ?? Infinity));
  return row ? row.ready + row.reserve : 16;
}

/**
 * Plane reinforcements (34.84): they join squadrons of their nation flying
 * the same type that are short of planes (35.22), or go to a base in the rear,
 * where they form new squadrons. The owner may name the base for each type
 * (34.81). They arrive unready, having flown in.
 */
export function airReinforcements(d: Draft) {
  const { content } = d;
  const air = d.s.air;
  if (!air || d.s.clock.stage !== 1) return;
  const turn = d.s.clock.turn;
  const chosen = chooseBases(d);
  for (const r of content.scenario.air?.reinforcements ?? []) {
    if (r.turn !== turn) continue;
    let left = r.count;
    const size = squadronSize(content, r.nation, turn);
    const ready = readyCapacity(content, r.nation, turn);
    const boat = !!aircraft(content, r.type).flyingBoat;
    const rear = rearBases(content, d.s as GameState, r.side);
    const base = r.base ?? chosen.get(r);
    for (const sq of air.squadrons.filter((s) => s.side === r.side && s.nation === r.nation && (base === undefined || s.hex === base))) {
      const entry = sq.planes.find((p) => baseType(content, p.type) === r.type);
      if (!entry || left <= 0) continue;
      const total = sq.planes.reduce((n, p) => n + p.ready + p.unready, 0);
      // Away from the bases in the rear, only squadrons under half their ready strength are made up (35.22).
      if (rear.length > 0 && isMapHex(sq.hex) && !rear.includes(sq.hex) && sq.planes.reduce((n, p) => n + p.ready, 0) * 2 >= ready) continue;
      const n = Math.min(left, size - total);
      if (n <= 0) continue;
      addUnready(content, sq, r.type, n);
      left -= n;
    }
    while (left > 0) {
      const own = new Set(air.squadrons.filter((s) => s.side === r.side).map((s) => s.hex));
      const water = (f: { readonly kind: string }) => f.kind === "basin" || f.kind === "alighting";
      let fields = air.facilities.filter((f) => (base !== undefined ? f.hex === base : rear.length > 0 ? rear.includes(f.hex) : own.has(f.hex) && isMapHex(f.hex)) && (f.supplied || water(f) === boat));
      // Bases on the map need a ground unit for them (34.82); those off it have crews enough (36.5).
      if (base === undefined && rear.length > 0) {
        const spare = unitsToSpare(d.s as GameState, r.side, r.nation) > 0;
        const open = fields.filter((f) => air.squadrons.filter((s) => s.hex === f.hex).length < f.level && f.hex !== content.scenario.air?.malta?.malta && (!isMapHex(f.hex) || spare));
        if (open.length > 0) fields = open;
      }
      if (fields.length === 0) break;
      fields.sort((a, b) => Number(isMapHex(b.hex)) - Number(isMapHex(a.hex)) || air.squadrons.filter((s) => s.hex === a.hex).length - a.level - (air.squadrons.filter((s) => s.hex === b.hex).length - b.level) || a.hex.localeCompare(b.hex));
      const n = Math.min(left, size);
      air.squadrons.push({ id: `${r.side === "axis" ? "ax" : "cw"}-new-${d.s.nextId++}`, side: r.side, nation: r.nation, hex: fields[0]!.hex, planes: [{ type: r.type, ready: 0, unready: n }], pilots: [], returning: [] });
      left -= n;
    }
    d.events.push({ type: "AirReinforcements", side: r.side, type_: r.type, count: r.count - left });
  }
}

/** The bases the owners name for this Game-Turn's planes (34.81): any in the rear, but Malta takes only a tenth of a month's, and the Commonwealth's bases off the map no more than they have room for. */
function chooseBases(d: Draft): Map<unknown, HexId> {
  const { content } = d;
  const air = d.s.air!;
  const turn = d.s.clock.turn;
  const all = content.scenario.air?.reinforcements ?? [];
  const month = (t: number) => Math.floor((t - 3) / 4);
  const malta = content.scenario.air?.malta?.malta;
  const out = new Map<unknown, HexId>();
  for (const side of SIDES) {
    const mine = all.filter((r) => r.turn === turn && r.side === side && r.base === undefined);
    const bases = rearBases(content, d.s as GameState, side);
    if (mine.length === 0 || bases.length === 0) continue;
    const rows = mine.map((r) => {
      const boat = !!aircraft(content, r.type).flyingBoat;
      return { type: r.type, planes: r.count, bases: bases.filter((b) => air.facilities.some((f) => f.hex === b && ((f.kind === "basin" || f.kind === "alighting") === boat || (f.supplied && (!boat || f.kind === "airfield") && !isMapHex(b))))) };
    });
    const limit: Record<HexId, number> = {};
    if (malta && bases.includes(malta)) {
      const total = all.filter((r) => r.side === side && month(r.turn) === month(turn)).reduce((n, r) => n + r.count, 0);
      const sent = air.maltaSent?.month === month(turn) ? air.maltaSent.planes : 0;
      limit[malta] = Math.max(0, Math.floor(total / 10) - sent);
    }
    if (side === "commonwealth") {
      const size = squadronSize(content, mine[0]!.nation, turn);
      const coming = rows.reduce((n, r) => n + r.planes, 0);
      for (const b of bases) {
        const f = isMapHex(b) ? undefined : air.facilities.find((x) => x.hex === b);
        if (!f) continue;
        const there = air.squadrons.filter((s) => s.hex === b);
        const room = Math.max(0, (f.level - there.length) * size) + there.reduce((n, s) => n + Math.max(0, size - s.planes.reduce((m, p) => m + p.ready + p.unready, 0)), 0);
        if (room < Math.min(limit[b] ?? Infinity, coming)) limit[b] = room;
      }
    }
    const { to } = ask(d, side, { ask: "newPlanes", rows, limit, suggested: { ask: "newPlanes", to: rows.map(() => null) } });
    to.forEach((h, i) => {
      if (h === null) return;
      out.set(mine[i]!, h);
      if (h === malta) air.maltaSent = { month: month(turn), planes: (air.maltaSent?.month === month(turn) ? air.maltaSent.planes : 0) + mine[i]!.count };
    });
  }
  return out;
}

/**
 * Squadron withdrawals (34.85). Unless the owner picks, among the
 * squadrons that qualify, the ones with the fewest ready planes go first.
 */
export function airWithdrawals(d: Draft) {
  const { content } = d;
  const air = d.s.air;
  if (!air || d.s.clock.stage !== 1) return;
  for (const w of content.scenario.air?.withdrawals ?? []) {
    if (w.turn !== d.s.clock.turn) continue;
    const able = (sq: Squadron) =>
      sq.planes
        .filter((p) => {
          const t = aircraft(content, p.type);
          if (w.minBomb !== undefined && t.bomb < w.minBomb) return false;
          if (w.types && !w.types.includes(p.type)) return false;
          return w.kind === "fighter" ? t.cap === true : w.kind === "bomber" ? t.bombing === true || (t.dual === true && t.bomb > 0) : t.recon === true;
        })
        .reduce((n, p) => n + p.ready + p.unready, 0);
    const ready = (sq: Squadron) => sq.planes.reduce((n, p) => n + p.ready, 0);
    const fit = air.squadrons
      .filter((sq) => sq.side === w.side && able(sq) >= w.minPlanes)
      .sort((a, b) => ready(a) - ready(b) || a.id.localeCompare(b.id));
    // They leave from Malta, a box off the map or the home map section; those elsewhere only when there are not enough of them.
    const sections = (content.scenario.withdrawalHexes?.[w.side] ?? []).map((h) => h[0]);
    const home = fit.filter((sq) => !isMapHex(sq.hex) || sections.length === 0 || sections.includes(sq.hex[0]));
    const options = home.length >= w.count ? home : [...home, ...fit.filter((sq) => !home.includes(sq))];
    const ids =
      options.length > w.count
        ? ask(d, w.side, {
            ask: "withdraw",
            what: "squadrons",
            count: w.count,
            options: options.map((sq) => {
              const planes = sq.planes.reduce((n, p) => n + p.ready + p.unready, 0);
              return { id: sq.id, name: sq.id, hex: sq.hex, toe: ready(sq), max: planes, able: true };
            }),
            suggested: { ask: "withdraw", ids: options.slice(0, w.count).map((s) => s.id) },
          }).ids
        : options.map((s) => s.id);
    const pick = options.filter((s) => ids.includes(s.id));
    for (const sq of pick) {
      const planes = sq.planes.reduce((n, p) => n + p.ready + p.unready, 0);
      d.events.push({ type: "SquadronWithdrawn", side: sq.side, squadronId: sq.id, kind: w.kind, planes, pilots: sq.pilots.length });
    }
    const gone = new Set(pick.map((s) => s.id));
    air.squadrons = air.squadrons.filter((s) => !gone.has(s.id));
    air.missions = air.missions.filter((m) => !gone.has(m.squadronId));
  }
}

/**
 * Pilot arrivals (34.83): two dice on the nation's table. The computer
 * assigns the new pilots for the owner, best first, each to the squadron of
 * that nation with the most fighters per pilot.
 */
export function pilotArrivals(d: Draft, atStart = false) {
  const { content } = d;
  const air = d.s.air;
  if (!air || (d.s.clock.stage !== 1 && !atStart)) return;
  // No pilot reinforcements when pilots make their own aces (40.18).
  if (d.s.optional?.aces) return;
  const turn = d.s.clock.turn;
  for (const a of content.scenario.air?.pilotArrivals ?? []) {
    const ratings: number[] = [];
    let roll = 0;
    let dice: DiceThrow[] | undefined;
    if (a.turns.includes(turn)) {
      const thrown = twoDice(d);
      roll = thrown.sum;
      const row = a.table[roll - 2] ?? [];
      dice = [added("pilots", thrown, { side: a.side, got: row.reduce((n, x) => n + x, 0) })];
      row.forEach((n, i) => {
        for (let k = 0; k < n; k++) ratings.push(i + 1);
      });
    }
    for (const f of a.fixed ?? []) if (f.turn === turn) ratings.push(f.rating);
    if (ratings.length === 0) {
      if (roll) d.events.push({ type: "PilotsArrived", side: a.side, nation: a.nation, roll, ratings: [], ...(dice ? { dice } : {}) });
      continue;
    }
    ratings.sort((x, y) => y - x);
    const fighters = (sq: Squadron) => sq.planes.filter((p) => aircraft(content, p.type).fighter).reduce((n, p) => n + p.ready + p.unready, 0);
    const placed: number[] = [];
    for (const r of ratings) {
      const sqs = air.squadrons.filter((s) => s.side === a.side && s.nation === a.nation && fighters(s) > 0);
      if (sqs.length === 0) break;
      const best = [...sqs].sort((x, y) => x.pilots.length - fighters(x) - (y.pilots.length - fighters(y)) || x.id.localeCompare(y.id))[0]!;
      best.pilots.push(r);
      placed.push(r);
    }
    d.events.push({ type: "PilotsArrived", side: a.side, nation: a.nation, roll, ratings: placed, ...(dice ? { dice } : {}) });
  }
}

// ------------------------------------------------------------ Malta (44)

/** Availability Levels the Axis may still use for a raid on Malta this Game-Turn (44.23, 44.41). */
export function maltaLevels(content: GameContent, state: GameState): number[] {
  const m = content.scenario.air?.malta;
  if (!m || !state.air) return [];
  const used = state.air.maltaUses ?? [];
  return [1, 2, 3, 4].filter((l) => {
    const u = m.uses[l - 1];
    return u === null || (u ?? 0) > (used[l - 1] ?? 0);
  });
}

/** Is there anything to raid Malta with, and a Malta to raid? */
export function maltaRaidPossible(content: GameContent, state: GameState): boolean {
  const m = content.scenario.air?.malta;
  if (!m || !state.air || !state.air.facilities.some((f) => f.hex === m.malta)) return false;
  return state.air.squadrons.some((s) => s.side === "axis" && m.from.includes(s.hex) && s.planes.some((p) => p.ready + p.unready > 0));
}

/** The damaged Commonwealth bases beside the map: one throw on the Malta table gives the levels they get back between them, the worst hit first (36.5). */
export function offMapRebuild(d: Draft) {
  const m = d.content.scenario.air?.malta;
  const hurt = (d.s.air?.facilities ?? []).filter((f) => f.room !== undefined && f.level < f.max);
  if (!m || hurt.length === 0) return;
  const roll = die(d);
  let n = 0;
  for (let left = m.construction[roll - 1] ?? 0; left > 0; left--) {
    const f = hurt.filter((x) => x.level < x.max).sort((a, b) => a.level - b.level || a.hex.localeCompare(b.hex))[0];
    if (!f) break;
    f.level++;
    n++;
  }
  d.events.push({ type: "OffMapBasesRebuilt", roll, levels: n, dice: [one("maltaRebuild", roll, { side: "commonwealth", got: n })] });
}

export function maltaRaidError(content: GameContent, state: GameState, side: Side, level: number): string | null {
  const p = state.pending;
  if (p.kind !== "maltaRaid" || p.side !== side) return "Not planning a raid on Malta now";
  if (level !== 0 && !p.levels.includes(level)) return "That Availability Level cannot be used again";
  return null;
}

/** Is the squadron based in Africa, on the map or in one of the boxes west of it, within reach of Malta (44.21)? */
function raidsFromAfrica(content: GameContent, sq: Squadron, t: AircraftType, malta: HexId): boolean {
  if (!isMapHex(sq.hex) && !content.scenario.air?.facilities.some((f) => f.hex === sq.hex && f.aa !== undefined)) return false;
  return (airDistance(content, sq.hex, malta) ?? Infinity) <= t.range;
}

/**
 * A raid on Malta in the Strategic Air Phase (44.24-44.29). Two dice on the
 * Availability Table give the share of each type based in Italy and Sicily
 * that may go, and the share added from the strategic forces outside play;
 * planes from Africa may join them, no more of a type than those (44.27).
 * The Axis then says who flies against which of the island's facilities, as
 * bombers on the field or its guns, as strafers or as escort, or calls the
 * raid off (44.29). The defenders are ready fighters on Malta. The planes in
 * play take only their share of the losses, rounded up; the others never
 * take any (44.28).
 */
export function maltaRaid(d: Draft, level: number) {
  const { content } = d;
  const m = content.scenario.air!.malta!;
  const air = d.s.air!;
  if (level === 0) return; // counts as Level I, which is unlimited (44.25)
  const used = [...(air.maltaUses ?? [0, 0, 0, 0])];
  used[level - 1] = (used[level - 1] ?? 0) + 1;
  air.maltaUses = used;
  const thrown = twoDice(d);
  const roll = thrown.sum;
  const cell = m.table[roll - 2]?.[level - 1] ?? null;
  const report = (x: Partial<{ bombers: number; fighters: number; actualShare: number; lost: number; lostInPlay: number; levelsLost: number; cancelled: true; at: string[] }>) =>
    d.events.push({ type: "MaltaRaid", level, roll, bombers: 0, fighters: 0, actualShare: 0, lost: 0, lostInPlay: 0, levelsLost: 0, dice: [added("maltaRaid", thrown, { side: "axis", got: cell ? cell.actual : 0 })], ...x });
  if (!cell) return report({});
  const base = air.facilities.find((x) => x.hex === m.malta)!;
  const fields = base.fields ?? [{ id: "", name: "Malta", kind: base.kind, level: base.level, max: base.max }];

  // What may fly, by type and where it comes from.
  type Role = "bomb" | "flak" | "strafe" | "escort";
  const bombs = (t: AircraftType) => (t.bombing === true || t.dual === true) && t.bomb > 0;
  const can = (t: AircraftType): Role[] => [...(bombs(t) ? (["bomb", "flak"] as const) : []), ...(t.fighter && t.tacair > 0 ? (["strafe"] as const) : []), ...(t.fighter ? (["escort"] as const) : [])];
  const at = (s: MSquadron) => operating(content, d.s as GameState, s as Squadron);
  const based = air.squadrons.filter((s) => s.side === "axis" && m.from.includes(s.hex) && at(s));
  const totals = new Map<string, number>();
  for (const sq of based) for (const e of sq.planes) totals.set(e.type, (totals.get(e.type) ?? 0) + e.ready + e.unready);
  const rows: { type: string; from: "base" | "outside" | string; max: number; can: Role[] }[] = [];
  const limits: Record<string, number> = {};
  for (const [type, total] of [...totals].sort()) {
    const t = aircraft(content, type);
    if (can(t).length === 0) continue;
    const ready = based.reduce((n, sq) => n + (sq.planes.find((x) => x.type === type)?.ready ?? 0), 0);
    const share = Math.floor((total * cell.actual) / 100);
    const outside = Math.floor((total * cell.strategic) / 100);
    if (Math.min(ready, share) > 0) rows.push({ type, from: "base", max: Math.min(ready, share), can: can(t) });
    if (outside > 0) rows.push({ type, from: "outside", max: outside, can: can(t) });
    limits[type] = share + outside;
    for (const sq of air.squadrons) {
      const e = sq.planes.find((x) => x.type === type);
      if (sq.side !== "axis" || !e || e.ready <= 0 || limits[type] === 0 || !raidsFromAfrica(content, sq as Squadron, t, m.malta) || !at(sq) || enemyAtBase(content, d.s as GameState, sq as Squadron)) continue;
      rows.push({ type, from: sq.id, max: Math.min(e.ready, readyCapacity(content, sq.nation, d.s.clock.turn), limits[type]), can: can(t) });
    }
  }
  if (rows.every((r) => r.from !== "base" && r.from !== "outside")) return report({});
  // Left to itself everything but the planes from Africa goes, against the fields with the most capacity: one for every thirty bombers.
  const targets = [...fields].filter((f) => f.level > 0).sort((a, b) => b.level - a.level);
  if (targets.length === 0) targets.push(fields[0]!);
  const free = rows.map((r, row) => ({ ...r, row })).filter((r) => r.from === "base" || r.from === "outside");
  const many = Math.min(targets.length, Math.max(1, Math.ceil(free.filter((r) => r.can.includes("bomb")).reduce((n, r) => n + r.max, 0) / 30)));
  const groups = free.flatMap((r) =>
    targets.slice(0, many).flatMap((f, i) => {
      const planes = Math.floor(r.max / many) + (i < r.max % many ? 1 : 0);
      return planes > 0 ? [{ row: r.row, planes, role: r.can.includes("bomb") && !r.can.includes("escort") ? ("bomb" as const) : r.can.includes("escort") ? ("escort" as const) : r.can[0]!, field: f.id }] : [];
    }),
  );
  const plan = ask(d, "axis", { ask: "maltaRaid", level, rows, limits, fields: fields.map((f) => ({ id: f.id, name: f.name, kind: f.kind, level: f.level })), suggested: { ask: "maltaRaid", groups } }).groups;
  if (plan.length === 0) return report({ cancelled: true });
  air.maltaRaided = true;

  const planes: Plane[] = [];
  const actual: Plane[] = [];
  const over = new Map<Plane, string>();
  const add = (side: Side, sq: MSquadron, typeId: string, role: Role, field: string, inPlay: boolean) => {
    const t = aircraft(content, typeId);
    const targetKind = role === "bomb" ? ("facility" as const) : role === "flak" ? ("flak" as const) : role === "strafe" ? ("planes" as const) : undefined;
    const kind = role === "escort" ? ("cap" as const) : role === "strafe" ? ("strafe" as const) : ("bomb" as const);
    const mission = { side, squadronId: sq.id, type: typeId, kind, target: m.malta, planes: 0 } as unknown as AirMission;
    const pilot = t.fighter && inPlay && sq.pilots.length > 0 ? sq.pilots.shift()! : 0;
    const p: Plane = { side, squadron: sq, type: t, typeId, kind, hex: m.malta, targetKind, night: false, mission, pilot, dead: false, aborted: false };
    planes.push(p);
    over.set(p, field);
    if (inPlay && side === "axis") actual.push(p);
  };
  const outside: MSquadron = { id: "strategic-forces", side: "axis", nation: "italian", hex: m.malta, planes: [], pilots: [], returning: [] };
  for (const g of plan) {
    const r = rows[g.row]!;
    if (r.from === "outside") {
      outside.planes.push({ type: r.type, ready: 0, unready: 0 });
      for (let i = 0; i < g.planes; i++) add("axis", outside, r.type, g.role, g.field, false);
      continue;
    }
    let left = g.planes;
    for (const sq of r.from === "base" ? based : air.squadrons.filter((s) => s.id === r.from)) {
      const e = sq.planes.find((x) => x.type === r.type);
      for (; e && left > 0 && e.ready > 0; left--) {
        e.ready--;
        add("axis", sq, r.type, g.role, g.field, true);
      }
    }
  }
  // The defenders: ready fighters on Malta, as many as their owner sends up.
  const home = air.squadrons.filter((s) => s.side === "commonwealth" && s.hex === m.malta && at(s));
  const up = home.flatMap((sq) => sq.planes.filter((e) => e.ready > 0 && aircraft(content, e.type).fighter).flatMap((e) => Array.from({ length: e.ready }, () => ({ sq, e }))));
  const options = [...new Set([up.length, Math.ceil((up.length * 3) / 4), Math.ceil(up.length / 2), Math.ceil(up.length / 4), 0])].map((n) => ({ n }));
  const send = up.length === 0 ? 0 : options[ask(d, "commonwealth", { ask: "pick", about: "maltaDefence", hex: m.malta, options, suggested: { ask: "pick", pick: 0 } }).pick]!.n;
  for (const { sq, e } of up.slice(0, send)) {
    e.ready--;
    add("commonwealth", sq, e.type, "escort", "", true);
  }
  const before = base.level;
  airCombat(d, m.malta, planes);
  const raided = fields.filter((f) => plan.some((g) => g.field === f.id));
  for (const f of raided) {
    const here = planes.filter((p) => p.side === "axis" && over.get(p) === f.id);
    flak(d, m.malta, here, false, f.id);
    // The guns first, as they are bombed to help the others, then the planes on the ground and the field itself.
    for (const what of ["flak", "planes", "facility"] as const) {
      const group = here.filter((p) => p.targetKind === what && !p.dead && !p.aborted);
      if (group.length > 0) strike(d, "axis", m.malta, what, what === "planes" ? "strafe" : "bomb", group, false, undefined, 0, f.id);
    }
  }
  // The planes in play take their share of the Axis losses (44.28).
  const axisAll = planes.filter((p) => p.side === "axis");
  const lost = axisAll.filter((p) => p.dead).length;
  const lostInPlay = Math.min(actual.length, Math.ceil((lost * actual.length) / axisAll.length));
  const order = [...actual].sort((a, b) => Number(b.dead) - Number(a.dead));
  order.forEach((p, i) => (p.dead = i < lostInPlay));
  // Home again: the survivors need refitting; fighters' pilots go back to their squadrons.
  for (const p of planes) {
    if (p.squadron === outside || p.dead) continue;
    // A type the squadron had none of left at home was taken out of its list meanwhile: it comes back.
    let entry = p.squadron.planes.find((x) => x.type === p.typeId);
    if (!entry) p.squadron.planes.push((entry = { type: p.typeId, ready: 0, unready: 0 }));
    entry.unready += 1;
    if (p.type.fighter && p.pilot > 0 && !p.limping) p.squadron.pilots.push(p.pilot);
  }
  for (const sq of air.squadrons) sq.pilots.sort((a, b) => b - a);
  report({
    bombers: axisAll.filter((p) => p.kind === "bomb").length,
    fighters: axisAll.filter((p) => p.kind !== "bomb").length,
    actualShare: Math.round((actual.length / axisAll.length) * 100),
    lost,
    lostInPlay,
    levelsLost: before - base.level,
    at: raided.map((f) => f.name),
  });
}

// ------------------------------------------------------------ strategic missions against Axis convoys (41.6, 42.5)

/** Air distance from a base to a convoy lane, by the best rally point (56.18); Infinity if the lane has none. */
export function laneDistance(content: GameContent, base: HexId, laneId: number): number {
  const lane = content.scenario.logistics?.lanes?.find((l) => l.id === laneId);
  let best = lane?.bases?.[base] ?? Infinity;
  for (const r of lane?.rally ?? []) best = Math.min(best, hexDistance(base, r.hex) + r.extra + r.distance);
  return best;
}

/** Planes that have no bombs always carry torpedoes; others when told to. */
export function carriesTorpedoes(t: AircraftType, m: { readonly torpedoes?: boolean }): boolean {
  return (t.torpedo ?? 0) > 0 && (t.bomb <= 0 || m.torpedoes === true);
}

/** Planes that can hurt a convoy: bombers, and torpedo planes (41.75). */
export function canStrikeConvoy(t: AircraftType): boolean {
  return ((t.bombing || t.dual) && t.bomb > 0) || (t.torpedo ?? 0) > 0;
}

/** Commonwealth squadrons with planes that could fly a strategic mission this Game-Turn. */
export function strategicCandidates(content: GameContent, state: GameState, lanes: readonly number[], side: Side = "commonwealth"): string[] {
  if (!state.air || !content.rules.air?.convoyStrike) return [];
  return state.air.squadrons
    .filter((sq) => sq.side === side && operating(content, state, sq) && !onStrategic(state, sq.id) && !enemyAtBase(content, state, sq))
    .filter((sq) =>
      sq.planes.some((p) => {
        const t = aircraft(content, p.type);
        const fits = side === "commonwealth" ? t.recon || canStrikeConvoy(t) || silencesConvoy(t) || convoyCap(t, sq) : convoyCap(t, sq);
        return p.ready > 0 && fits && lanes.some((l) => laneDistance(content, sq.hex, l) <= t.range);
      }),
    )
    .map((sq) => sq.id);
}

/** Fighters from any base in reach may keep a convoy's flak busy (41.63, 40.7). */
export function silencesConvoy(t: AircraftType): boolean {
  return t.fighter && t.tacair > 0;
}

/** Only fighters based off the map fly cover over or against the convoys (40.24). */
function convoyCap(t: AircraftType, sq: Squadron): boolean {
  return t.fighter && !!t.cap && !isMapHex(sq.hex);
}

export function strategicError(content: GameContent, state: GameState, side: Side, missions: readonly StrategicMission[]): string | null {
  const p = state.pending;
  if (p.kind !== "strategicAir" || p.side !== side) return "Not the Strategic Air Planning Stage";
  const used = new Map<string, number>();
  for (const m of missions) {
    if (!p.squadrons.includes(m.squadronId)) return `${m.squadronId} cannot fly a strategic mission now`;
    if (!p.lanes.includes(m.lane)) return `Lane ${m.lane} is not open`;
    const sq = state.air!.squadrons.find((s) => s.id === m.squadronId)!;
    const entry = sq.planes.find((x) => x.type === m.type);
    const t = rulesOf(content).aircraft[m.type];
    if (!entry || !t) return `${m.squadronId} has no ${m.type}`;
    const key = `${m.squadronId}:${m.type}`;
    used.set(key, (used.get(key) ?? 0) + m.planes);
    if (!Number.isInteger(m.planes) || m.planes <= 0 || used.get(key)! > Math.min(entry.ready, readyCapacity(content, sq.nation, state.clock.turn))) return `${m.squadronId} has not that many ready ${t.name}`;
    if (m.role === "suppress" && !silencesConvoy(t)) return `${t.name} cannot keep the flak busy`;
    if (m.role === "cap" && !convoyCap(t, sq)) return "Only fighters based off the map fly cover over the convoys (40.24)";
    if (side === "axis" && m.role !== "cap") return "The Axis flies only cover over its convoys";
    if (m.role === "recon" && !t.recon) return `${t.name} cannot fly reconnaissance`;
    if (m.role === "bomb" && !canStrikeConvoy(t)) return `${t.name} cannot bomb`;
    const dist = laneDistance(content, sq.hex, m.lane);
    if (dist > t.range) return `${t.name} cannot reach lane ${m.lane} (${dist} hexes, range ${t.range})`;
  }
  return null;
}

/** Commit the squadrons: their planes fly this Game-Turn and do no land support until it ends (39.16, 39.19). */
export function assignStrategic(d: Draft, missions: readonly StrategicMission[]) {
  const air = d.s.air!;
  const squadrons = [...new Set(missions.map((m) => m.squadronId))];
  for (const m of missions) {
    const entry = air.squadrons.find((s) => s.id === m.squadronId)!.planes.find((p) => p.type === m.type)!;
    entry.ready -= m.planes;
  }
  // Both sides' strategic missions of the Game-Turn are kept together.
  const before = air.strategic?.turn === d.s.clock.turn ? air.strategic : undefined;
  air.strategic = {
    turn: d.s.clock.turn,
    squadrons: [...(before?.squadrons ?? []), ...squadrons],
    missions: [...(before?.missions ?? []), ...missions.map((m) => ({ ...m }))],
  };
}

/** Is the squadron committed to strategic missions this Game-Turn? */
export function onStrategic(state: GameState, squadronId: string): boolean {
  const s = state.air?.strategic;
  return !!s && s.turn === state.clock.turn && s.squadrons.includes(squadronId);
}

/**
 * A convoy sails on a lane: reconnaissance must find it (42.53); then the
 * bombers face the convoy's flak, a point for each 1,000 tons (56.16), and
 * bomb it on the convoy row of the Air Bombardment Table (41.66). Returns
 * the percent of the cargo lost.
 */
export function strikeConvoy(d: Draft, laneId: number, tons: number, aboard?: ConvoyMakeUp): number {
  const { content } = d;
  const cs = rulesOf(content).convoyStrike;
  const s = d.s.air?.strategic;
  if (!cs || !s || s.turn !== d.s.clock.turn) return 0;
  const here = (d.s.air!.strategic!.missions as Mut<StrategicMission>[]).filter((m) => m.lane === laneId);
  const scouts = here.filter((m) => m.role === "recon").reduce((n, m) => n + m.planes, 0);
  if (scouts <= 0) return 0;
  const thrown = twoDice(d);
  const roll = thrown.twoDigit;
  const atMost = cs.recon[Math.min(scouts, cs.recon.length) - 1] ?? 0;
  const located = roll <= atMost;
  // Bombers and fighters take off only once the convoy is found (41.65).
  for (const m of here) if (m.role === "recon" || located) m.flew = true;
  d.events.push({ type: "ConvoyRecon", lane: laneId, planes: scouts, roll, located, ...(located && aboard ? { aboard } : {}), dice: [tens("convoySearch", thrown, { side: "commonwealth", atMost, got: located })] });
  const bombers = here.filter((m) => m.role === "bomb");
  if (!located || bombers.length === 0) return 0;
  // Fighter cover from Italy, Sicily and Crete meets the bombers and the Malta fighters with them (40.24, 45).
  const lane = content.scenario.logistics?.lanes?.find((l) => l.id === laneId);
  const where = lane?.name ?? `lane ${laneId}`;
  const sideOf = (m: StrategicMission) => d.s.air!.squadrons.find((q) => q.id === m.squadronId)?.side ?? "commonwealth";
  const flying: { m: Mut<StrategicMission>; p: Plane }[] = [];
  for (const m of here.filter((x) => x.role !== "recon")) {
    const sq = d.s.air!.squadrons.find((q) => q.id === m.squadronId);
    if (!sq) continue;
    const t = aircraft(content, m.type);
    const mission = { side: sideOf(m), squadronId: sq.id, type: m.type, kind: m.role === "cap" ? "cap" : m.role === "suppress" ? "suppress" : "bomb", target: where, planes: m.planes } as AirMission;
    // The squadron's best pilots fly, as on any mission (40.16).
    for (let i = 0; i < m.planes; i++)
      flying.push({ m, p: { side: sideOf(m), squadron: sq as MSquadron, type: t, typeId: m.type, kind: mission.kind, hex: where, night: false, mission, pilot: t.fighter && sq.pilots.length > 0 ? sq.pilots.shift()! : 0, dead: false, aborted: false } });
  }
  if (flying.some((f) => f.p.side === "axis")) {
    airCombat(d, where, flying.map((f) => f.p));
    for (const f of flying) if (f.p.dead) f.m.planes -= 1;
  }
  for (const f of flying) if (f.p.type.fighter && !f.p.dead && !f.p.limping && f.p.pilot > 0) f.p.squadron.pilots.push(f.p.pilot);
  for (const q of d.s.air!.squadrons) q.pilots.sort((a, b) => b - a);
  // Flak from the convoy at the bombers still there, by plane.
  const planes = flying.filter((f) => f.m.role === "bomb" && !f.p.dead && !f.p.aborted).map((f) => ({ m: f.m, t: f.p.type, dead: false, aborted: false }));
  if (planes.length === 0) return 0;
  const fr = rulesOf(content).flak;
  // Three fighters keep a point of it busy (40.74).
  const busy = Math.floor(flying.filter((f) => f.p.kind === "suppress" && !f.p.dead && !f.p.aborted).length / fr.suppressPer);
  const points = Math.max(0, Math.floor(tons / cs.tonsPerFlak) - busy);
  let flakDestroyed = 0;
  const dice: DiceThrow[] = [];
  if (points > 0) {
    const shift = fr.adjust.filter((a) => planes.length >= a.from).pop()?.shift ?? 0;
    const shot = twoDice(d);
    const turned = twoDice(d);
    const destroyed = tableResult(fr.otherDestroyed, points, shot.twoDigit, shift) ?? 0;
    const aborted = tableResult(fr.otherAborted, points, turned.twoDigit, shift) ?? 0;
    dice.push(tens("flakShot", shot, { side: "axis", got: destroyed }), tens("flakTurned", turned, { side: "axis", got: aborted }));
    planes.slice(0, destroyed).forEach((p) => (p.dead = true));
    planes.slice(destroyed, destroyed + aborted).forEach((p) => (p.aborted = true));
    flakDestroyed = Math.min(destroyed, planes.length);
    // Planes shot down do not come home.
    for (const p of planes.filter((x) => x.dead)) p.m.planes -= 1;
  }
  // Torpedo planes count their torpedo load; with half or more of the planes carrying torpedoes the total goes up a quarter (41.73).
  const torpedoes = planes.filter((p) => carriesTorpedoes(p.t, p.m)).length;
  const delivered = planes.filter((p) => !p.dead && !p.aborted).reduce((n, p) => n + (carriesTorpedoes(p.t, p.m) ? p.t.torpedo! : p.t.bomb), 0);
  const bombPoints = torpedoes * 2 >= planes.length ? Math.ceil(delivered * 1.25) : delivered;
  const bombed = twoDice(d);
  const strikeRoll = bombed.twoDigit;
  const lostPercent = bombPoints > 0 ? (tableResult(cs.bombing, bombPoints, strikeRoll) ?? 0) : 0;
  dice.push(tens("convoyBombing", bombed, { side: "commonwealth", got: lostPercent }));
  d.events.push({ type: "ConvoyStrike", lane: laneId, bombers: planes.length, flakDestroyed, bombPoints, roll: strikeRoll, lostPercent, dice });
  return lostPercent;
}

/** Strategic Air Recovery Stage (VIII): the planes come home to their squadrons, unready; the squadrons are free again. */
export function recoverStrategic(d: Draft) {
  const air = d.s.air;
  const s = air?.strategic;
  if (!air || !s) return;
  for (const m of s.missions) {
    const entry = air.squadrons.find((q) => q.id === m.squadronId)?.planes.find((p) => p.type === m.type);
    if (!entry) continue;
    if (m.flew) addUnready(d.content, air.squadrons.find((q) => q.id === m.squadronId)!, m.type, m.planes);
    else entry.ready += m.planes;
  }
  delete air.strategic;
  // Aircraft Maintenance Phase for the planes that flew strategic missions.
  maintainAircraft(d, new Set(s.squadrons));
}

// ------------------------------------------------------------ moving squadrons and transfers (35.12, 35.22, 42.1)

/** How far a plane flies one way before doubling (37.21): on a transfer it carries whatever takes it farthest. */
export function ferryRange(content: GameContent, type: string): number {
  const t = aircraft(content, baseType(content, type));
  return Math.max(t.range, t.ferry ?? 0, ...(t.loads ?? []).map((l) => aircraft(content, l).range));
}

/** CP a squadron's ground support unit drives: as medium trucks in convoy (35.12, 53.22). */
export function sgsuCpa(content: GameContent): number {
  return content.rules.logistics?.trucks.medium.cpa.supplies ?? 30;
}

/** The rows of the basing rules in force this Game-Turn (43.1). */
function basingRows(content: GameContent, turn: number) {
  return (content.scenario.air?.basing ?? []).filter((r) => turn >= (r.fromTurn ?? 0) && turn <= (r.toTurn ?? Infinity));
}

/** Planes of the row's types, in all and at its bases, with one squadron somewhere else if given. */
function basedShare(content: GameContent, state: GameState, row: NonNullable<NonNullable<GameContent["scenario"]["air"]>["basing"]>[number], moved?: Squadron, to?: HexId): { all: number; there: number } {
  let all = 0;
  let there = 0;
  for (const s of state.air!.squadrons) {
    if (s.nation !== row.nation) continue;
    const n = s.planes.reduce((m, p) => m + ((row.types ? row.types.includes(baseType(content, p.type)) : bomberType(content, p.type)) ? p.ready + p.unready : 0), 0);
    all += n;
    if (row.bases.includes(s === moved || s.id === moved?.id ? to! : s.hex)) there += n;
  }
  return { all, there };
}

const bomberType = (content: GameContent, type: string) => {
  const t = aircraft(content, type);
  return !t.fighter && t.bomb > 0;
};

/** Would the move leave too few of the bombers in the Mediterranean (43.11-43.13)? */
function basingError(content: GameContent, state: GameState, sq: Squadron, to: HexId): string | null {
  for (const row of basingRows(content, state.clock.turn)) {
    const now = basedShare(content, state, row);
    const then = basedShare(content, state, row, sq, to);
    if (then.there < now.there && then.there < then.all * row.share - 1e-9)
      return `At least ${Math.round(row.share * 100)}% of ${row.types ? `your ${row.types.map((t) => aircraft(content, t).name).join(", ")}` : "the German bombers"} must stay based in ${row.name} (43.1)`;
  }
  return null;
}

/** Bombers the rules want at a base go there by themselves when their share falls short, whole squadrons at a time (43.13). */
export function rebaseBombers(d: Draft) {
  const { content } = d;
  if (!d.s.air) return;
  for (const row of basingRows(content, d.s.clock.turn)) {
    const to = row.bases.find((b) => d.s.air!.facilities.some((f) => f.hex === b && (f.fromTurn ?? 0) <= d.s.clock.turn));
    if (!row.sends || !to) continue;
    for (const sq of [...d.s.air.squadrons].sort((a, b) => a.id.localeCompare(b.id))) {
      const { all, there } = basedShare(content, d.s as GameState, row);
      if (there >= all * row.share - 1e-9) break;
      if (sq.nation !== row.nation || isMapHex(sq.hex) || row.bases.includes(sq.hex) || !sq.planes.some((p) => p.ready + p.unready > 0 && (row.types ? row.types.includes(baseType(content, p.type)) : bomberType(content, p.type)))) continue;
      moveSquadron(d, sq.id, to);
    }
  }
}

/**
 * Why the squadron cannot move to `to` now, or null. Its ground unit drives
 * there by road and track within its CPA, keeping out of enemy hexes and
 * zones of control; its planes fly there on a transfer flight within twice
 * their range (42.13) and arrive unready. Once a Stage, in the side's own
 * movement, to an air facility.
 */
/**
 * Moving a squadron to or from an off-map base: the planes fly over within twice
 * their range by the distance chart (42.13, 44.17); between two off-map bases of
 * the side it takes the Stage (43.14). No ground unit drives there: the bases
 * keep their own (43.21, 44.14).
 */
function offMapMoveError(content: GameContent, state: GameState, side: Side, sq: Squadron, to: HexId): string | null {
  const air = state.air!;
  const from = air.facilities.find((f) => f.hex === sq.hex);
  const dest = air.facilities.find((f) => f.hex === to)!;
  if (dest.side && dest.side !== side) return "That base is not yours";
  if (dest.fromTurn !== undefined && state.clock.turn < dest.fromTurn) return "That base is not open yet";
  const share = content.scenario.air?.facilities.find((f) => f.hex === to)?.share;
  if (share !== undefined && sq.hex !== to) {
    const planes = (of: readonly Squadron[]) => of.reduce((n, s) => n + s.planes.reduce((m, p) => m + p.ready + p.unready, 0), 0);
    const own = air.squadrons.filter((s) => s.side === side);
    if (planes(own.filter((s) => s.hex === to || s === sq)) > planes(own) * share) return `No more than ${Math.round(share * 100)}% of your planes may be based there (63.46)`;
  }
  const basing = basingError(content, state, sq, to);
  if (basing) return basing;
  if (!isMapHex(sq.hex) && isMapHex(to) && from?.keeps && sq.nation === "german" && sq.planes.some((p) => p.ready + p.unready > 0 && from.keeps!.includes(p.type)))
    return "These bombers must stay based in the Mediterranean (43.1)";
  if (isMapHex(to) && Object.values(state.units).some((u) => u.side !== side && u.hex === to && totalToe(u) > 0)) return "The enemy holds that facility";
  const boats = dest.kind === "basin" || dest.kind === "alighting";
  // Malta and the Axis bases take every kind of plane.
  if (boats || isMapHex(to) || dest.room !== undefined)
    if (sq.planes.some((p) => p.ready + p.unready > 0 && !!aircraft(content, p.type).flyingBoat !== boats)) return "Flying boats use basins and alighting areas, other planes airfields and strips (34.4)";
  if (!isMapHex(sq.hex) && !isMapHex(to) && from?.room === undefined && dest.room === undefined) return null;
  // From the bases in the rear a ground unit has to come along, as many as the planes allow (34.82).
  if (isMapHex(to) && content.scenario.air?.facilities.some((f) => f.hex === sq.hex && f.rear) && sq.hex !== content.scenario.air.malta?.malta && unitsToSpare(state, side, sq.nation, sq) <= 0)
    return "There is no ground unit to spare for another squadron on the map (34.82)";
  for (const p of sq.planes) {
    if (p.ready + p.unready === 0) continue;
    const t = aircraft(content, p.type);
    const dist = airDistance(content, sq.hex, to);
    if (dist === null || dist > ferryRange(content, p.type) * 2) return `The ${t.name} cannot fly that far (42.13)`;
  }
  return null;
}

export function moveSquadronError(content: GameContent, state: GameState, side: Side, squadronId: string, to: HexId, byTrain = false): string | null {
  const sq = state.air?.squadrons.find((s) => s.id === squadronId);
  if (!sq || sq.side !== side) return `No squadron ${squadronId} of yours`;
  if (state.pending.kind !== "movement" || state.pending.side !== side) return "Squadrons move in your own movement";
  if (sq.hex === to) return "The squadron is already there";
  const dest = state.air!.facilities.find((f) => f.hex === to);
  if (!dest) return "Squadrons move to air facilities";
  if (state.air!.moved?.includes(sq.id)) return "A squadron moves once a Stage";
  if (!isMapHex(sq.hex) || !isMapHex(to)) return offMapMoveError(content, state, side, sq, to);
  if (Object.values(state.units).some((u) => u.side !== side && u.hex === to && totalToe(u) > 0)) return "The enemy holds that facility";
  if (state.air!.squadrons.some((s) => s.side !== side && s.hex === to)) return "Enemy squadrons are based there";
  if (!byTrain && !groundReach(content, state, side, sq.hex, sgsuCpa(content)).has(to)) return `The ground unit cannot drive there this Stage (${sgsuCpa(content)} CP)`;
  for (const p of sq.planes) {
    const t = aircraft(content, p.type);
    if (p.ready + p.unready > 0 && hexDistance(sq.hex, to) > ferryRange(content, p.type) * 2) return `The ${t.name} cannot fly that far (42.13)`;
    if (!!t.flyingBoat !== state.air!.facilities.some((f) => f.hex === to && (f.kind === "basin" || f.kind === "alighting"))) return "Flying boats use basins and alighting areas, other planes airfields and strips (34.4)";
  }
  return null;
}

export function groundReach(content: GameContent, state: GameState, side: Side, from: HexId, budget: number): Set<HexId> {
  const enemies = new Set(Object.values(state.units).filter((u) => u.side !== side && totalToe(u) > 0).map((u) => u.hex));
  const reach = search(content, from, { cls: "vehicle", budget, blocked: (h) => enemies.has(h), stopsIn: () => false, ground: state });
  return new Set(reach.cost.keys());
}

export function moveSquadron(d: Draft, squadronId: string, to: HexId) {
  const air = d.s.air!;
  const sq = air.squadrons.find((s) => s.id === squadronId)!;
  const from = sq.hex;
  sq.hex = to;
  // The planes fly over on a transfer flight: they must be refitted before their next mission (42.14).
  for (const p of sq.planes) {
    const n = p.ready;
    p.ready = 0;
    addUnready(d.content, sq, p.type, n);
  }
  prunePlanes(d.content, sq);
  (air.moved ??= []).push(sq.id);
  d.events.push({ type: "SquadronMoved", side: sq.side, squadronId, from, to });
}

/** Planes may join another squadron only when it has under half its ready capacity ready (35.22 b), within transfer range. */
export function transferError(content: GameContent, state: GameState, side: Side, fromId: string, toId: string, type: string, planes: number): string | null {
  const air = state.air;
  const a = air?.squadrons.find((s) => s.id === fromId);
  const b = air?.squadrons.find((s) => s.id === toId);
  if (!a || !b || a.side !== side || b.side !== side || a.id === b.id) return "Pick two of your squadrons";
  // Before the first turn the planes are shared out freely (59.33).
  const free = state.pending.kind === "setup" && state.pending.side === side;
  if (!free && (state.pending.kind !== "movement" || state.pending.side !== side)) return "Planes are transferred in your own movement";
  const entry = a.planes.find((p) => p.type === type);
  if (!entry || !Number.isInteger(planes) || planes <= 0 || planes > entry.ready + entry.unready) return `${fromId} has not that many of them`;
  const t = aircraft(content, type);
  if (a.side !== b.side) return "Pick two of your squadrons";
  if (!joinsSquadron(content, b, type)) return planeClass(content, type) !== null && !b.planes.every((p) => p.ready + p.unready <= 0 || [null, planeClass(content, type)].includes(planeClass(content, p.type))) ? "A squadron holds one class of planes (35.21)" : "Italian and German planes do not mix (35.28)";
  const cap = readyCapacity(content, b.nation, state.clock.turn);
  const ready = b.planes.reduce((n, p) => n + p.ready, 0);
  if (free) {
    const total = b.planes.reduce((n, p) => n + p.ready + p.unready, 0);
    return total + planes > squadronSize(content, b.nation, state.clock.turn) ? `${toId} takes no more than ${squadronSize(content, b.nation, state.clock.turn)} planes (35.23)` : (isMapHex(a.hex) !== isMapHex(b.hex) ? "These planes are based elsewhere" : null);
  }
  if (ready * 2 >= cap) return `${toId} is not below half its ready capacity (35.22)`;
  const dist = a.hex === b.hex ? 0 : airDistance(content, a.hex, b.hex);
  if (dist === null || dist > ferryRange(content, type) * 2) return `The ${t.name} cannot fly that far (42.13)`;
  return null;
}

export function transferPlanes(d: Draft, fromId: string, toId: string, type: string, planes: number) {
  const air = d.s.air!;
  const a = air.squadrons.find((s) => s.id === fromId)!;
  const b = air.squadrons.find((s) => s.id === toId)!;
  const entry = a.planes.find((p) => p.type === type)!;
  let left = planes;
  const fromUnready = Math.min(entry.unready, left);
  entry.unready -= fromUnready;
  left -= fromUnready;
  entry.ready -= left;
  a.planes = a.planes.filter((p) => p.ready + p.unready > 0);
  // Planes that fly to their new squadron need refitting (42.14); in the same hex they are ready as they were.
  const sameHex = a.hex === b.hex || d.s.pending.kind === "setup";
  const arriveReady = sameHex ? left : 0;
  const target = b.planes.find((p) => p.type === type);
  if (target) target.ready += arriveReady;
  else if (arriveReady > 0) b.planes.push({ type, ready: arriveReady, unready: 0 });
  addUnready(d.content, b, type, planes - arriveReady);
  d.events.push({ type: "PlanesTransferred", side: a.side, from: fromId, to: toId, planes });
}

/**
 * Emergency flight (37.3): when an enemy combat unit comes next to an air
 * facility, its ready planes try to get away, each on a die (fighters more
 * easily), to another squadron of their class at a facility out of the
 * enemy's way within twice their range; they arrive unready. The rest stay
 * on the ground. Here every squadron in danger tries, once a Stage.
 */
export function emergencyFlight(d: Draft, hex: HexId, by: Side) {
  const { content } = d;
  const air = d.s.air;
  const rules = rulesOf(content).emergency;
  if (!air || !rules) return;
  const enemyHexes = () => new Set(Object.values(d.s.units).filter((u) => u.side === by && totalToe(u as Unit) > 0).map((u) => u.hex));
  for (const sq of air.squadrons) {
    if (sq.side === by || hexDistance(sq.hex, hex) > 1 || (air.emergency ?? []).includes(sq.id)) continue;
    if (sq.planes.every((p) => p.ready === 0)) continue;
    (air.emergency ??= []).push(sq.id);
    const ready = sq.planes.reduce((n, p) => n + p.ready, 0);
    if (!ask(d, sq.side, { ask: "escape", squadronId: sq.id, hex: sq.hex, planes: ready, suggested: { ask: "escape", fly: true } }).fly) continue;
    const danger = enemyHexes();
    let escaped = 0;
    const dice: DiceThrow[] = [];
    for (const p of sq.planes) {
      const t = aircraft(content, p.type);
      const refuge = air.squadrons
        .filter((o) => o.side === sq.side && o.id !== sq.id && o.hex !== sq.hex && hexDistance(o.hex, sq.hex) <= ferryRange(content, p.type) * 2)
        .filter((o) => ![...danger].some((h) => hexDistance(h, o.hex) <= 1))
        .filter((o) => joinsSquadron(content, o, p.type))
        .sort((a, b) => hexDistance(a.hex, sq.hex) - hexDistance(b.hex, sq.hex) || a.id.localeCompare(b.id))[0];
      if (!refuge) continue;
      const ok = t.fighter ? rules.fighter : rules.other;
      let away = 0;
      for (let i = 0; i < p.ready; i++) {
        const roll = die(d);
        if (ok.includes(roll)) away++;
        dice.push(one("escape", roll, { side: sq.side, wins: ok, got: ok.includes(roll) }));
      }
      if (away === 0) continue;
      p.ready -= away;
      addUnready(content, refuge, p.type, away);
      escaped += away;
    }
    sq.planes = sq.planes.filter((p) => p.ready + p.unready > 0);
    d.events.push({ type: "EmergencyFlight", side: sq.side, squadronId: sq.id, escaped, ...(dice.length > 0 ? { dice } : {}) });
  }
}
