/**
 * Patrols and reconnaissance (16). In the Patrol Phase, a side that made no
 * anti-armor or close assault attack this Stage may detach a few recce,
 * light tank or motorized infantry TOE points to scout enemy hexes up to five
 * hexes away. The patrol may take losses (16.6); what survives learns about
 * some of the battalions there (16.7); and the patrolled hex may lose a
 * point (16.8). In the Logistics Game each point takes ammunition and fuel
 * from the hex it leaves, whatever comes of it (16.16); under abstract
 * logistics patrols are free (32.25).
 *
 * Who is lost is each side's own choice, and so is what the defender tells:
 * which of his battalions, their strength within two points of the truth, and
 * a dummy tank battalion of any strength he likes among them (16.45, 16.52).
 */
import type { HexId } from "./hex.js";
import { hexDistance, neighbourIds } from "./hex.js";
import type { GameContent, Side } from "./content.js";
import { otherSide } from "./content.js";
import type { Draft, Mut } from "./draft.js";
import type { DiceThrow } from "./dice.js";
import { one } from "./dice.js";
import { die } from "./draft.js";
import { ask } from "./questions.js";
import { stepCost, zocMap } from "./movement.js";
import type { Element, GameState, IntelReport, PatrolOrder, Unit } from "./state.js";
import { combatToe, elementType, isFootElement, isMotorized, SIZE_ORDER } from "./units.js";
import { weatherAt } from "./weather.js";
import { takePrisoners } from "./prisoners.js";
import { availableAt, inLogistics, takeAt } from "./logistics.js";
import { loseTrucks } from "./combat.js";
import { leaveExcess } from "./convoys.js";
import { isWeapon, takeWeapons } from "./captured.js";

type MUnit = Mut<Unit>;

/** What each patrol point takes from the hex it leaves (16.16). */
const PATROL_AMMO = 1;
const PATROL_FUEL = 2;
/** A dummy tank battalion can be passed off as any battalion; none is stronger than this (16.45). */
const DUMMY_MOST = 20;

/** The patrol points the supplies in a hex allow. */
function suppliedPoints(content: GameContent, state: GameState, side: Side, hex: HexId): number {
  if (!inLogistics(state)) return Infinity;
  return Math.floor(Math.min(availableAt(content, state, side, hex, "ammo") / PATROL_AMMO, availableAt(content, state, side, hex, "fuel") / PATROL_FUEL));
}

/** Kinds that do not count as combat units for patrols (16.32). */
const NOT_COMBAT = new Set(["hq", "antiaircraft", "engineer"]);

/** Can this element supply patrol points (16.11)? */
function canPatrol(content: GameContent, unit: Unit, type: string): boolean {
  const t = content.elementTypes[type];
  if (!t) return false;
  if (t.kind === "recce" || t.patrol) return true;
  return t.kind === "infantry" && isMotorized(content, unit);
}

function stormy(content: GameContent, state: GameState, hex: HexId): boolean {
  const w = weatherAt(content, state.weather, hex);
  return w === "sandstorm" || w === "rainstorm";
}

/** Patrol points a side could send from each hex, with the enemy hexes each can reach. */
export function patrolOptions(content: GameContent, state: GameState, side: Side): { hex: HexId; points: number; targets: HexId[] }[] {
  const rules = content.rules.patrol;
  if (!rules || state.stageCombat.assaulted.includes(side)) return [];
  const pointsAt = new Map<HexId, number>();
  for (const u of Object.values(state.units)) {
    if (u.side !== side || u.cohesion <= rules.noPatrolAtCohesion) continue;
    let n = 0;
    for (const e of u.elements) if (e.toe > 0 && canPatrol(content, u, e.type)) n += e.toe;
    if (n > 0) pointsAt.set(u.hex, (pointsAt.get(u.hex) ?? 0) + n);
  }
  const enemy = otherSide(side);
  const enemyHexes = new Set(Object.values(state.units).filter((u) => u.side === enemy).map((u) => u.hex));
  const zoc = zocMap(content, state, enemy);
  const out: { hex: HexId; points: number; targets: HexId[] }[] = [];
  for (const [hex, n] of pointsAt) {
    if (stormy(content, state, hex)) continue;
    const points = Math.min(n, rules.maxPointsPerSourceHex, suppliedPoints(content, state, side, hex));
    if (points <= 0) continue;
    const targets = reachableTargets(content, state, hex, enemyHexes, zoc, rules.range).filter(
      (t) => !stormy(content, state, t) && !state.stageCombat.barraged.includes(t),
    );
    if (targets.length > 0) out.push({ hex, points, targets: targets.sort() });
  }
  return out.sort((a, b) => a.hex.localeCompare(b.hex));
}

/**
 * Enemy hexes within `range` hexes along passable ground, never passing
 * through an enemy-occupied or enemy-controlled hex except the target's own
 * zone of control (16.22).
 */
function reachableTargets(content: GameContent, state: GameState, start: HexId, enemyHexes: Set<HexId>, zoc: Map<HexId, HexId[]>, range: number): HexId[] {
  const found = new Set<HexId>();
  for (const target of enemyHexes) {
    if (hexDistance(start, target) > range) continue;
    let frontier = [start];
    const seen = new Set(frontier);
    for (let step = 0; step < range && !found.has(target); step++) {
      const next: HexId[] = [];
      for (const h of frontier) {
        for (const n of neighbourIds(h)) {
          const passable = stepCost(content, "vehicle", h, n, state) !== null || stepCost(content, "foot", h, n, state) !== null;
          if (seen.has(n) || !passable) continue;
          if (n === target) {
            found.add(target);
            break;
          }
          if (enemyHexes.has(n)) continue;
          const sources = zoc.get(n);
          if (sources && sources.some((s) => s !== target)) continue;
          seen.add(n);
          next.push(n);
        }
      }
      frontier = next;
    }
  }
  return [...found];
}

/** Check the patrol orders; an error message or null. */
export function validatePatrols(content: GameContent, state: GameState, side: Side, patrols: readonly PatrolOrder[]): string | null {
  const rules = content.rules.patrol;
  if (patrols.length === 0) return null;
  if (!rules) return "No patrols in this scenario";
  const options = patrolOptions(content, state, side);
  const used = new Map<HexId, number>();
  for (const p of patrols) {
    let total = 0;
    for (const f of p.from) {
      const opt = options.find((o) => o.hex === f.hex);
      if (!opt || !opt.targets.includes(p.target)) return `No patrol can reach ${p.target} from ${f.hex}`;
      if (f.points <= 0) return "Each patrol needs at least one point";
      used.set(f.hex, (used.get(f.hex) ?? 0) + f.points);
      if (used.get(f.hex)! > opt.points) return `At most ${opt.points} patrol points can leave ${f.hex}`;
      total += f.points;
    }
    if (total > rules.maxPointsPerTarget) return `At most ${rules.maxPointsPerTarget} patrol points can scout one hex`;
  }
  return null;
}

/** The TOE points detached from one hex: recce first (they patrol best), then light tanks, then infantry. */
function detach(content: GameContent, d: Draft, side: Side, hex: HexId, points: number): { unit: MUnit; type: string }[] {
  const out: { unit: MUnit; type: string }[] = [];
  const units = Object.values(d.s.units).filter((u) => u.side === side && u.hex === hex && u.cohesion > content.rules.patrol!.noPatrolAtCohesion) as MUnit[];
  const rank = (type: string) => (content.elementTypes[type]?.kind === "recce" ? 0 : content.elementTypes[type]?.patrol ? 1 : 2);
  const pool: { unit: MUnit; type: string; left: number }[] = [];
  for (const u of units) for (const e of u.elements) if (e.toe > 0 && canPatrol(content, u as Unit, e.type)) pool.push({ unit: u, type: e.type, left: e.toe });
  pool.sort((a, b) => rank(a.type) - rank(b.type) || a.unit.id.localeCompare(b.unit.id));
  for (const p of pool) {
    while (p.left > 0 && out.length < points) {
      out.push({ unit: p.unit, type: p.type });
      p.left--;
    }
  }
  return out;
}

/** A patrol point is lost, with the truck that carried it if it was infantry (16.33). */
function loseOne(d: Draft, unit: MUnit, type: string) {
  const e = unit.elements.find((x) => x.type === type && x.toe > 0);
  if (!e) return;
  const carried = isFootElement(d.content, e) && isMotorized(d.content, unit as Unit);
  e.toe -= 1;
  if (carried) loseTrucks(unit, 1, true);
}

/** The side says which of these points it loses (16.33, 16.34); by itself the first ones. */
function chooseLosses<T extends { readonly unit: MUnit; readonly type: string; readonly toe: number }>(d: Draft, side: Side, hex: HexId, from: readonly T[], points: number): T[] {
  // One line for each battalion and type.
  const items: { x: T; at: number; toe: number }[] = [];
  for (const x of from) {
    const e = (x as { e?: MUnit["elements"][number] }).e;
    const at = e ? x.unit.elements.indexOf(e) : x.unit.elements.findIndex((y) => y.type === x.type && y.toe > 0);
    const same = items.find((i) => i.x.unit === x.unit && i.at === at);
    if (same) same.toe += x.toe;
    else items.push({ x, at, toe: x.toe });
  }
  const total = items.reduce((n, i) => n + i.toe, 0);
  let left = Math.min(points, total);
  const take = items.map((i) => {
    const n = Math.min(i.toe, left);
    left -= n;
    return n;
  });
  const need = Math.min(points, total);
  const chosen =
    need > 0 && need < total && items.length > 1
      ? ask(d, side, { ask: "losses", hex, cause: "patrol", points: need, items: items.map((i) => ({ unitId: i.x.unit.id, at: i.at, toe: i.toe, worth: 1 })), suggested: { ask: "losses", take } }).take
      : take;
  return items.flatMap((i, k) => Array.from({ length: chosen[k]! }, () => i.x)).slice(0, need);
}

/** A Truck Point of the side in the hex is lost: a unit's own first, then a convoy's. False if there is none. */
function loseTruckAt(d: Draft, side: Side, hex: HexId): boolean {
  for (const u of Object.values(d.s.units)) if (u.side === side && u.hex === hex && loseTrucks(u, 1) > 0) return true;
  for (const c of d.s.logistics?.convoys ?? [])
    if (c.side === side && c.hex === hex && loseTrucks(c, 1) > 0) {
      leaveExcess(d, c);
      return true;
    }
  return false;
}

export function mainKind(content: GameContent, u: Pick<Unit, "elements">): string {
  const toe = new Map<string, number>();
  for (const e of u.elements) {
    const k = elementType(content, e).kind;
    toe.set(k, (toe.get(k) ?? 0) + e.toe);
  }
  let best = "hq";
  let n = -1;
  for (const [k, v] of toe) if (k !== "hq" && v > n) [best, n] = [k, v];
  return best;
}

/** One thing a patrol can be told about: a battalion on its own, or one inside a formation's counter (16.53). */
interface Seen {
  readonly id: string;
  readonly name: string;
  readonly unit: Unit;
  readonly elements: readonly Element[];
  readonly battalion: boolean;
}

/** What stands in a hex, battalion by battalion, without headquarters and flak unless there is nothing else (16.53, 16.54). */
export function whatIsThere(content: GameContent, units: readonly Unit[]): Seen[] {
  const all: Seen[] = [];
  const big = SIZE_ORDER.indexOf("battalion");
  for (const u of units) {
    const inside = u.members
      .map((m) => ({ id: m.id, name: m.name, unit: u, elements: u.elements.filter((e) => e.group === m.id), battalion: SIZE_ORDER.indexOf(m.size) === big }))
      .filter((m) => m.elements.some((e) => e.toe > 0));
    all.push(...inside);
    const own = u.elements.filter((e) => !u.members.some((m) => m.id === e.group));
    // The counter itself, for what is in none of its battalions.
    if (inside.length === 0 || own.some((e) => e.toe > 0 && elementType(content, e).kind !== "hq")) all.push({ id: u.id, name: u.name, unit: u, elements: own.length > 0 ? own : u.elements, battalion: SIZE_ORDER.indexOf(u.size) === big });
  }
  const main = (x: Seen) => mainKind(content, x);
  const fighting = all.filter((x) => x.elements.some((e) => e.toe > 0) && !["hq", "antiaircraft"].includes(main(x)));
  const pool = fighting.length > 0 ? fighting : all;
  const battalions = pool.filter((x) => x.battalion);
  return battalions.length > 0 ? battalions : pool;
}

const strength = (content: GameContent, elements: readonly Element[]) => elements.reduce((n, e) => n + (elementType(content, e).kind === "hq" ? 0 : e.toe), 0);

/** Resolve the side's patrols, in order. */
export function resolvePatrols(d: Draft, side: Side, patrols: readonly PatrolOrder[]) {
  const { content } = d;
  const rules = content.rules.patrol!;
  const enemy = otherSide(side);
  for (const p of patrols) {
    const party = p.from.flatMap((f) => detach(content, d, side, f.hex, f.points));
    if (party.length === 0) continue;
    if (d.s.logistics) {
      for (const f of p.from) {
        takeAt(d, side, f.hex, "ammo", f.points * PATROL_AMMO);
        takeAt(d, side, f.hex, "fuel", f.points * PATROL_FUEL);
      }
    }
    const defenders = () => Object.values(d.s.units).filter((u) => u.side === enemy && u.hex === p.target) as MUnit[];
    const combat = defenders().filter((u) => combatToe(content, u as Unit) > 0 && !NOT_COMBAT.has(mainKind(content, u as Unit)));
    // Patrol survival, unless there is nothing there to fight (16.32).
    const dice: DiceThrow[] = [];
    let survivalRoll: number | null = null;
    let killed = 0;
    let captured = 0;
    if (combat.length > 0) {
      const allRecce = party.every((x) => content.elementTypes[x.type]?.kind === "recce");
      const roll = die(d);
      const bonus = allRecce ? rules.allRecceModifier : 0;
      survivalRoll = roll + bonus;
      const r = rules.survival.find((b) => survivalRoll! <= b.upTo) ?? rules.survival[rules.survival.length - 1]!;
      killed = Math.min(r.killed, party.length);
      captured = Math.min(r.captured, party.length - killed);
      dice.push(one("patrolSurvival", roll, { side, mods: [{ why: "recce", by: bonus }], got: killed + captured }));
      const gone = chooseLosses(d, side, p.target, party.map((x) => ({ unit: x.unit, type: x.type, toe: 1 })).reverse(), killed + captured);
      let prisoners = 0;
      gone.forEach((x, i) => {
        party.splice(party.findIndex((y) => y.unit === x.unit && y.type === x.type), 1);
        loseOne(d, x.unit, x.type);
        if (i >= killed) {
          if (isWeapon(content, x.type)) takeWeapons(d, enemy, p.target, [{ type: x.type, toe: 1 }]);
          else prisoners++;
        }
      });
      d.s.totals[side].toeLost += killed + captured;
      d.s.totals[side].prisoners += captured;
      takePrisoners(d, enemy, p.target, prisoners);
    }
    // Reconnaissance (16.7, 16.5).
    let reconRoll: number | null = null;
    const revealed: { unitId: string; report: IntelReport }[] = [];
    if (party.length > 0) {
      reconRoll = die(d);
      const row = rules.recon[reconRoll - 1] ?? [];
      const n = row[Math.min(party.length, row.length) - 1];
      // The die that blurs the reported strengths is left out: it would give the true ones away.
      dice.push(one("patrolRecon", reconRoll, { side, got: n ?? "all" }));
      const known = d.s.intel[side];
      const { turn, stage } = d.s.clock;
      // Not about units the patrol asked to be spared (16.55); by itself it leaves out those already known this Stage.
      const all = whatIsThere(content, defenders() as Unit[]).filter((x) => !p.skip?.includes(x.id) && !p.skip?.includes(x.unit.id));
      const isNew = (x: Seen) => !(known[x.id] && known[x.id]!.turn === turn && known[x.id]!.stage === stage);
      const pool = [...all.filter(isNew), ...all.filter((x) => !isNew(x))];
      const dummy = d.s.dummyTanks.find((t) => t.hex === p.target && t.side === enemy);
      const dummyId = dummy && `dummy:${dummy.id}`;
      const leeway = rules.toeLeeway;
      const items = [
        // A dummy tank battalion in the hex is passed off as the real thing first (16.45).
        ...(dummyId && !p.skip?.includes(dummyId) ? [{ id: dummyId, name: "Dummy tank battalion", toe: rules.dummyTankToe ?? 0, least: 1, most: DUMMY_MOST, dummy: true as const }] : []),
        ...pool.map((x) => {
          const toe = strength(content, x.elements);
          return { id: x.id, name: x.name, toe, least: Math.max(0, Math.ceil(toe - leeway)), most: Math.floor(toe + leeway) };
        }),
      ];
      const count = Math.min(items.length, n ?? items.length);
      if (count > 0) {
        // The owner may shade the figures; by itself that is left to a die.
        const suggested = {
          ask: "describe" as const,
          told: items.slice(0, count).map((x) => ({ id: x.id, toe: "dummy" in x ? x.toe : Math.min(x.most, Math.max(x.least, Math.round(x.toe + [-1, -0.5, 0, 0, 0.5, 1][die(d) - 1]! * leeway))) })),
        };
        const { told } = ask(d, enemy, { ask: "describe", hex: p.target, count, items, suggested });
        for (const t of told) {
          const x = pool.find((y) => y.id === t.id);
          const report: IntelReport = x
            ? { turn, stage, kind: mainKind(content, x), motorized: isMotorized(content, x.unit), toe: t.toe, hex: p.target, ...(x.id !== x.unit.id ? { name: x.name, of: x.unit.id } : {}) }
            : { turn, stage, kind: "tank", motorized: false, toe: t.toe, hex: p.target };
          known[t.id] = report;
          revealed.push({ unitId: t.id, report });
        }
      }
    }
    // Losses the patrol inflicts (16.8, 16.34).
    const objectiveRoll = die(d);
    const o = rules.objective.find((b) => objectiveRoll <= b.upTo) ?? rules.objective[rules.objective.length - 1]!;
    let enemyKilled = o.killed;
    let enemyCaptured = o.captured;
    if (party.length === 0 && enemyCaptured > 0) {
      enemyKilled += enemyCaptured;
      enemyCaptured = 0;
    }
    const lose = enemyKilled + enemyCaptured;
    let trucks = 0;
    dice.push(one("patrolObjective", objectiveRoll, { side, got: lose }));
    if (lose > 0) {
      // With no combat unit there, trucks go first and are no TOE points; then flak, engineers and headquarters, in that order (16.34).
      let left = lose;
      while (combat.length === 0 && left > 0 && loseTruckAt(d, enemy, p.target)) {
        trucks++;
        left--;
      }
      const order = combat.length > 0 ? [["infantry", "machinegun", "recce", "gun", "antitank", "tank", "antiaircraft", "engineer", "hq"]] : [["antiaircraft"], ["engineer"], ["hq"]];
      const victims = [...(combat.length > 0 ? combat : defenders())].sort((a, b) => combatToe(content, b as Unit) - combatToe(content, a as Unit) || a.id.localeCompare(b.id));
      const gone: { unit: MUnit; type: string }[] = [];
      for (const kinds of order) {
        if (left <= 0) break;
        const items = kinds.flatMap((kind) => victims.flatMap((u) => u.elements.filter((e) => e.toe > 0 && elementType(content, e as Element).kind === kind).map((e) => ({ unit: u, type: e.type, toe: e.toe, e }))));
        const taken = chooseLosses(d, enemy, p.target, items, left);
        for (const x of taken) x.e.toe -= 1;
        gone.push(...taken);
        left -= taken.length;
      }
      const toe = gone.length;
      // Trucks and points that were not there take no prisoners with them.
      enemyCaptured = Math.min(enemyCaptured, toe);
      enemyKilled = toe - enemyCaptured;
      d.s.totals[enemy].toeLost += toe;
      d.s.totals[enemy].prisoners += enemyCaptured;
      const taken = gone.slice(0, enemyCaptured);
      const weapons = taken.filter((x) => isWeapon(content, x.type));
      takeWeapons(d, side, p.from[0]!.hex, weapons.map((x) => ({ type: x.type, toe: 1 })));
      takePrisoners(d, side, p.from[0]!.hex, enemyCaptured - weapons.length);
    }
    d.events.push({
      type: "Patrol",
      side,
      target: p.target,
      points: p.from.reduce((n, f) => n + f.points, 0),
      survivalRoll,
      killed,
      captured,
      reconRoll,
      revealed,
      objectiveRoll,
      enemyKilled,
      enemyCaptured,
      ...(trucks > 0 ? { trucks } : {}),
      dice,
    });
  }
}
