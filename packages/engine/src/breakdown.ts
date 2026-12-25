/**
 * Vehicle breakdown (rule 21). Moving vehicles collect breakdown points by
 * terrain; when a unit stops after collecting more than a few, and its total
 * has reached a new column of the breakdown table this Stage, each group of
 * vehicles with the same adjustment rolls for the share that breaks down.
 * Broken-down vehicles stay in the hex where the unit stopped, or, if it set
 * out close to a large enemy force, at least half stay where it started
 * (21.41). A headquarters' own tanks never break down (21.11). A unit's own
 * trucks roll apart from its other vehicles (21.28); what they carried stays
 * behind unless the others have room, and infantry that no longer fits aboard
 * walks on (21.43, 21.45). Trucks used as abstract motorization points never
 * break down (32.55).
 *
 * Weather (21.37): hot weather moves every check one column right, and so
 * does a Stage in which at least half a unit's CP went into sandstorm hexes;
 * in a rainstorm road hexes give track points.
 */
import type { HexId } from "./hex.js";
import { edgeKey, hexDistance, neighbourIds } from "./hex.js";
import type { BreakdownTable, GameContent, Mover, Supplies } from "./content.js";
import type { Draft, Mut } from "./draft.js";
import { tens } from "./dice.js";
import { twoDice } from "./draft.js";
import { mapIndex } from "./map-index.js";
import { linkAt } from "./works.js";
import { stepCost, zocMap } from "./movement.js";
import { cargoTrucks, fuelLeftIn, KINDS, loadFraction, NO_SUPPLIES, putInDump, totalTrucks, TRUCK_TYPES } from "./logistics.js";
import { addWreck, truckWreckType } from "./repair.js";
import type { Element, GameState, Ground, Unit } from "./state.js";
import { combatToe, elementType, isMotorized, moverOf, ownWeapons, SIZE_ORDER, sizeOf, unitCpa } from "./units.js";
import { sandstormShift, weatherAt } from "./weather.js";

/** Breakdown points for moving one hex. */
export function stepBreakdown(content: GameContent, table: BreakdownTable, from: HexId, to: HexId, ground?: Ground): number {
  const idx = mapIndex(content);
  const key = edgeKey(from, to);
  const link = linkAt(content, ground?.works, from, to);
  const rain = weatherAt(content, ground?.weather, to) === "rainstorm";
  if (link?.road && !rain) return table.road;
  const dest = idx.hexes.get(to);
  if (!dest) return 0;
  const factor = link?.track || link?.road ? table.trackFactor : 1;
  let points = (dest.place?.majorCity ? table.city : (dest.terrain.breakdown ?? 0)) * factor;
  const side = idx.sides.get(key);
  if (side) {
    const type = content.hexsideTypes[side.type]!;
    const crossing = side.low === undefined || side.low === from ? type.up : type.down;
    const extra = crossing.breakdown ?? 0;
    // A flooded wadi crossed by road adds nothing beyond the road's own points.
    if (!(link?.road && type.wadi)) points += crossing.breakdownNotHalvedOnTrack ? extra : extra * factor;
  }
  return points;
}

export function pathBreakdown(content: GameContent, table: BreakdownTable, path: readonly HexId[], ground?: Ground): number {
  let n = 0;
  for (let i = 1; i < path.length; i++) n += stepBreakdown(content, table, path[i - 1]!, path[i]!, ground);
  return n;
}

/**
 * Did the move start within two hexes of an enemy combat unit larger than a
 * battalion, with nothing friendly or impassable in between (21.41)?
 */
function startedUnderThreat(d: Draft, unit: Unit, start: HexId): boolean {
  const state = d.s as GameState;
  const big = Object.values(state.units).filter(
    (u) => u.side !== unit.side && combatToe(d.content, u) > 0 && SIZE_ORDER.indexOf(sizeOf(u)) > SIZE_ORDER.indexOf("battalion") && hexDistance(u.hex, start) <= 2,
  );
  if (big.length === 0) return false;
  const friendlyZoc = zocMap(d.content, state, unit.side);
  const friendly = new Set(Object.values(state.units).filter((u) => u.side === unit.side && u.id !== unit.id).map((u) => u.hex));
  const cls = moverOf(d.content, unit);
  return big.some((e) => {
    if (hexDistance(e.hex, start) <= 1) return true;
    return neighbourIds(start).some(
      (n) =>
        hexDistance(n, e.hex) === 1 &&
        !friendly.has(n) &&
        !friendlyZoc.has(n) &&
        stepCost(d.content, cls, start, n, state) !== null &&
        stepCost(d.content, cls, n, e.hex, state) !== null,
    );
  });
}

/** CP the ground along a path costs, and how much of it in sandstorm hexes. */
export function sandstormCost(content: GameContent, ground: Ground, cls: Mover, path: readonly HexId[]): { readonly all: number; readonly storm: number } {
  const { weather } = ground;
  let [all, storm] = [0, 0];
  if (weather?.kind !== "sandstorm") return { all, storm };
  for (let i = 1; i < path.length; i++) {
    const cp = stepCost(content, cls, path[i - 1]!, path[i]!, ground) ?? 0;
    all += cp;
    if (weatherAt(content, weather, path[i]!) === "sandstorm") storm += cp;
  }
  return { all, storm };
}

/** The unit's vehicles that can break down, grouped by their adjustment: each group makes its own roll. */
export function breakdownGroups<E extends Element>(content: GameContent, elements: readonly E[], turn: number): Map<number, E[]> {
  const groups = new Map<number, E[]>();
  for (const e of elements) {
    if (e.toe <= 0) continue;
    const t = elementType(content, e);
    if (t.breakdownShift === undefined) continue;
    const shift = t.earlyBreakdownShift && turn <= t.earlyBreakdownShift.throughTurn ? t.earlyBreakdownShift.shift : t.breakdownShift;
    groups.set(shift, [...(groups.get(shift) ?? []), e]);
  }
  return groups;
}

/** What of the unit itself can break down: not the few tanks of a headquarters (21.11). */
export function mayBreakDown<E extends Element>(content: GameContent, unit: Unit, elements: readonly E[]): E[] {
  const hq = unit.size !== "battalion" && unit.size !== "company";
  return elements.filter((e) => !(hq && ownWeapons(content, unit, e)));
}

/** Truck Points of the unit that can break down, and their adjustment; none where trucks are abstract motorization points (32.55). */
export function ownTrucks(content: GameContent, state: Pick<GameState, "logistics">, unit: Unit): { readonly toe: number; readonly shift: number } | null {
  const toe = state.logistics && unit.log ? Math.floor(totalTrucks(unit.trucks)) : 0;
  return toe > 0 ? { toe, shift: content.rules.logistics?.truckBreakdownShift ?? 0 } : null;
}

/** TOE points of a group of `toe` that break down for this roll, in table column `c`. */
export function breakdownLoss(table: BreakdownTable, c: number, roll: number, toe: number): { percent: number; lost: number } {
  const percent = c >= 1 ? (table.bands[Math.min(c, table.bands.length - 1)]!.find((b) => roll <= b.upTo)?.result ?? 0) : 0;
  // Fractions round up, except that a single point ignores a 10% result.
  return { percent, lost: toe === 1 && percent <= 10 ? 0 : Math.ceil((toe * percent) / 100) };
}

export function breakdownColumnOf(table: BreakdownTable, points: number): number {
  let col = 0;
  for (let i = 0; i < table.columns.length; i++) if (points >= table.columns[i]!) col = i;
  return col;
}

/** Add the points for a move, then check for breakdown where the unit stops. */
export function moveBreakdown(d: Draft, unit: Mut<Unit>, path: readonly HexId[]) {
  const table = d.content.rules.breakdown;
  if (path.length < 2) return;
  const sand = sandstormCost(d.content, d.s as GameState, moverOf(d.content, unit as Unit), path);
  unit.sandstormCp += sand.storm;
  if (sand.all > 0) unit.groundCp = (unit.groundCp ?? 0) + sand.all;
  if (!table) return;
  const groups = breakdownGroups(d.content, mayBreakDown(d.content, unit as Unit, unit.elements), d.s.clock.turn);
  const trucks = ownTrucks(d.content, d.s as GameState, unit as Unit);
  if (groups.size === 0 && !trucks) return;
  const weather = (d.s as GameState).weather;
  unit.breakdownPoints += pathBreakdown(d.content, table, path, d.s as GameState);
  const points = Math.round(unit.breakdownPoints);
  if (points <= table.checkAbove) return;
  const col = breakdownColumnOf(table, points);
  if (col <= unit.breakdownColumn) return;
  unit.breakdownColumn = col;
  const weatherShift = (weather?.kind === "hot" ? 1 : 0) + sandstormShift(d.s as GameState, unit);
  // Starting next to a large enemy force, at least half the breakdowns stay where the move began (21.41).
  const start = path[0]!;
  const leftBehind = startedUnderThreat(d, unit as Unit, start);
  for (const [rating, els] of [...groups].sort((a, b) => a[0] - b[0])) {
    const shift = rating + weatherShift;
    // Never beyond the last column (21.33).
    const c = Math.min(col + shift, table.columns.length - 1);
    const toe = els.reduce((n, e) => n + e.toe, 0);
    const thrown = twoDice(d);
    const roll = thrown.twoDigit;
    const result = breakdownLoss(table, c, roll, toe);
    const percent = result.percent;
    let lost = result.lost;
    const toeLost = lost;
    const atStart = leftBehind ? Math.ceil(lost / 2) : 0;
    // Spread the loss evenly, largest element first.
    for (let i = 0; lost > 0; i++) {
      const e = [...els].sort((a, b) => b.toe - a.toe)[0]!;
      if (e.toe <= 0) break;
      const fuel = fuelLeftIn(d.content, unit, e.type, 1);
      (e as { toe: number }).toe -= 1;
      lost--;
      addWreck(d, { side: unit.side, origin: unit.side, hex: i < atStart ? start : unit.hex, unitId: unit.id, type: e.type, toe: 1, destroyed: false, ...(fuel > 0 ? { fuel } : {}) });
    }
    d.events.push({ type: "BreakdownCheck", unitId: unit.id, points, shift, roll, percent, toeLost, dice: [tens("breakdown", thrown, { side: unit.side, got: percent })] });
  }
  if (!trucks) return;
  const shift = trucks.shift + weatherShift;
  const thrown = twoDice(d);
  const roll = thrown.twoDigit;
  const { percent, lost } = breakdownLoss(table, Math.min(col + shift, table.columns.length - 1), roll, trucks.toe);
  d.events.push({ type: "BreakdownCheck", unitId: unit.id, points, shift, roll, percent, toeLost: lost, trucks: true, dice: [tens("breakdown", thrown, { side: unit.side, got: percent })] });
  if (lost > 0) loseOwnTrucks(d, unit, lost, start, leftBehind ? Math.ceil(lost / 2) : 0);
}

/** Truck Points of the unit break down, the biggest group first; so many of them where the move began. */
function loseOwnTrucks(d: Draft, unit: Mut<Unit>, lost: number, start: HexId, atStart: number) {
  const { content } = d;
  const rode = isMotorized(content, unit as Unit) && !unit.dismounted;
  for (let i = 0; i < lost; i++) {
    const t = [...TRUCK_TYPES].sort((a, b) => unit.trucks[b] - unit.trucks[a])[0]!;
    if (unit.trucks[t] < 1) break;
    const type = truckWreckType(t);
    const fuel = fuelLeftIn(content, unit, type, 1);
    unit.trucks[t] -= 1;
    addWreck(d, { side: unit.side, origin: unit.side, hex: i < atStart ? start : unit.hex, unitId: unit.id, type, toe: 1, destroyed: false, ...(fuel > 0 ? { fuel } : {}) });
  }
  // Infantry that no longer all fits aboard gets off and walks: what it spent riding counts, up to its own allowance (21.43, 21.45).
  if (rode && !isMotorized(content, unit as Unit)) {
    const cpa = unitCpa(content, unit as Unit);
    unit.cpSpent = Math.min(cpa, unit.cpSpent + DISMOUNT_CP);
    d.events.push({ type: "OnFoot", unitId: unit.id, side: unit.side, hex: unit.hex });
  }
  if (!unit.log) return;
  const { cargo } = unit.log;
  const used = loadFraction(content, cargoTrucks(content, unit as Unit), cargo);
  if (used <= 1 + 1e-9) return;
  const spill = { ...NO_SUPPLIES } as Mut<Supplies>;
  for (const k of KINDS) {
    const keep = Math.floor((cargo[k] / used) * 100) / 100;
    spill[k] = Math.round((cargo[k] - keep) * 100) / 100;
    cargo[k] = keep;
  }
  putInDump(d, unit.side, unit.hex, spill, true);
}

/** CP for infantry to get off its trucks (21.45). */
const DISMOUNT_CP = 1;
