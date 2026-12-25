/**
 * What the dice may bring: the spread of results for a move's breakdown
 * check and for a close assault, worked out from the tables without rolling.
 * Shown to the player before the choice is made, so callers pass a side's
 * view of the state, never more.
 */
import type { GameContent } from "./content.js";
import type { HexId } from "./hex.js";
import type { GameState, Unit } from "./state.js";
import { breakdownColumnOf, breakdownGroups, breakdownLoss, mayBreakDown, ownTrucks, pathBreakdown, sandstormCost } from "./breakdown.js";
import { sandstormShift } from "./weather.js";
import { moverOf } from "./units.js";
import { closeAssaultColumn } from "./combat.js";

/** The 36 ways two dice can fall, as read by the tables. */
const ROLLS: readonly { readonly twoDigit: number; readonly sum: number }[] = Array.from({ length: 36 }, (_, i) => {
  const a = Math.floor(i / 6) + 1;
  const b = (i % 6) + 1;
  return { twoDigit: Math.max(a, b) * 10 + Math.min(a, b), sum: a + b };
});

export interface BreakdownForecast {
  /** Breakdown points this Stage once the move is made. */
  readonly points: number;
  /** Will the unit have to roll where it stops? */
  readonly checks: boolean;
  /** Chance that at least one TOE point breaks down, 0 to 1. */
  readonly risk: number;
  /** TOE points lost on average, and at worst. */
  readonly expected: number;
  readonly worst: number;
}

/** The breakdown check at the end of a move along `path` costing `cpCost` (21.3). Null when nothing in the unit can break down. */
export function breakdownForecast(content: GameContent, state: GameState, unit: Unit, path: readonly HexId[], cpCost: number): BreakdownForecast | null {
  const table = content.rules.breakdown;
  if (!table || path.length < 2 || unit.raider) return null;
  const groups = [...breakdownGroups(content, mayBreakDown(content, unit, unit.elements), state.clock.turn)].map(([shift, els]) => ({ shift, toe: els.reduce((n, e) => n + e.toe, 0) }));
  // The unit's own trucks roll by themselves (21.28).
  const trucks = ownTrucks(content, state, unit);
  if (trucks) groups.push(trucks);
  if (groups.length === 0) return null;
  const points = Math.round(unit.breakdownPoints + pathBreakdown(content, table, path, state));
  const col = breakdownColumnOf(table, points);
  if (points <= table.checkAbove || col <= unit.breakdownColumn) return { points, checks: false, risk: 0, expected: 0, worst: 0 };
  const sand = sandstormCost(content, state, moverOf(content, unit), path);
  const after = { groundCp: (unit.groundCp ?? 0) + sand.all, sandstormCp: unit.sandstormCp + sand.storm };
  const weatherShift = (state.weather?.kind === "hot" ? 1 : 0) + sandstormShift(state, after);
  let safe = 1;
  let expected = 0;
  let worst = 0;
  for (const { shift, toe } of groups) {
    const c = Math.min(col + shift + weatherShift, table.columns.length - 1);
    const lost = ROLLS.map((r) => breakdownLoss(table, c, r.twoDigit, toe).lost);
    safe *= lost.filter((n) => n === 0).length / ROLLS.length;
    expected += lost.reduce((n, x) => n + x, 0) / ROLLS.length;
    worst += Math.max(...lost);
  }
  return { points, checks: true, risk: 1 - safe, expected, worst };
}

export interface LossSpread {
  /** Average, smallest and largest loss, in percent of the TOE. */
  readonly average: number;
  readonly min: number;
  readonly max: number;
}

export interface AssaultForecast {
  readonly attacker: LossSpread;
  readonly defender: LossSpread;
  /** Chance the defender has to retreat, 0 to 1. */
  readonly retreat: number;
}

/** What the close assault table gives at this differential, before the morale of either side changes it (15). */
export function assaultForecast(content: GameContent, differential: number): AssaultForecast {
  const col = content.rules.closeAssault[closeAssaultColumn(content, differential)]!;
  const spread = (bands: typeof col.attackerLoss): LossSpread => {
    const pct = ROLLS.map((r) => bands.find((b) => r.twoDigit <= b.upTo)?.result ?? 0);
    return { average: pct.reduce((n, x) => n + x, 0) / pct.length, min: Math.min(...pct), max: Math.max(...pct) };
  };
  return {
    attacker: spread(col.attackerLoss),
    defender: spread(col.defenderLoss),
    retreat: ROLLS.filter((r) => col.defenderRetreat.some((sums) => sums.includes(r.sum))).length / ROLLS.length,
  };
}
