/**
 * Victory at the end of a scenario: the scenario lists levels in order of
 * importance; the first one whose conditions all hold decides the result.
 */
import type { GameContent, HoldReadiness, VictoryCondition, Side, VictoryPoints } from "./content.js";
import { otherSide } from "./content.js";
import { canonicalHexId } from "./hex.js";
import { mapIndex } from "./map-index.js";
import type { GameState, Unit, VictoryResult } from "./state.js";
import { battalionEquivalents } from "./combat.js";
import { ammoAvailable, fuelAvailable, tracesToBase } from "./supply.js";
import { fuelPerBlock, isCombatUnit, stackPoints, totalToe, unitCpa, unitsAt } from "./units.js";
import { readyToHold } from "./logistics.js";
import { voluntaryPoints } from "./voluntary.js";

/** TOE points of any type the side has on these map sections (63.91). */
function toeOn(state: GameState, side: Side, sections: readonly string[], except: readonly string[] = []): number {
  let n = 0;
  for (const u of Object.values(state.units)) if (u.side === side && sections.includes(u.hex[0]!) && !except.includes(u.id)) n += totalToe(u);
  return n;
}

function holds(content: GameContent, state: GameState, side: Side, c: VictoryCondition): boolean {
  if (c.kind === "moreToe") return toeOn(state, side, c.sections, c.except) > toeOn(state, otherSide(side), c.enemySections, c.except);
  if (c.kind === "occupy") {
    return c.hexes.some((h) => {
      const there = unitsAt(state, canonicalHexId(h), side).filter((u) => isCombatUnit(content, u));
      return there.reduce((n, u) => n + stackPoints(content, u), 0) >= c.stacking;
    });
  }
  const test = (raw: string) => {
    const hex = canonicalHexId(raw);
    if (state.control[hex] !== side) return false;
    if (c.occupied && !unitsAt(state, hex, side).some((u) => isCombatUnit(content, u))) return false;
    if (c.kind === "holdSupplied" && !tracesToBase(content, state, side, hex)) return false;
    return true;
  };
  if (c.atLeast !== undefined) return new Set(c.hexes.filter(test).map((h) => mapIndex(content).places.get(canonicalHexId(h))?.name ?? h)).size >= c.atLeast; // a city of several hexes counts once
  return c.any ? c.hexes.some(test) : c.hexes.every(test);
}

/**
 * The readiness a scenario asks for, in the Land Game: supply units within reach with ammunition to defend that often
 * and fuel to move that far (32.2). Stores and water are not counted there, and a besieged garrison needs no way out.
 */
function suppliedToHold(content: GameContent, state: GameState, unit: Unit, need: HoldReadiness): boolean {
  if (ammoAvailable(content, state, unit) < battalionEquivalents(content, unit) * content.rules.ammo.assaultDefend * need.firings) return false;
  const moves = need.fuelCp > 0 ? Math.ceil(need.fuelCp / Math.max(1, unitCpa(content, unit))) : 0;
  return fuelAvailable(content, state, unit) >= moves * fuelPerBlock(content, unit);
}

/**
 * A combat unit of the side in the hex that can trace supply (60.82); with
 * `ready`, one that also passes the readiness test (64.73), which in the
 * Logistics Game takes the place of the supply line.
 */
function occupies(content: GameContent, state: GameState, side: Side, raw: string, ready: boolean | HoldReadiness = false, supplyLine?: number): boolean {
  const hex = canonicalHexId(raw);
  const there = unitsAt(state, hex, side).filter((u) => isCombatUnit(content, u) && totalToe(u) >= 1);
  const need = typeof ready === "object" ? ready : undefined;
  const fit = (u: Unit) => !ready || (need && !state.logistics ? suppliedToHold(content, state, u, need) : readyToHold(content, state, u, need));
  const held = there.length > 0 && (need?.everyUnit ? there.every(fit) : there.some(fit));
  if (!held || need || (ready && state.logistics)) return held;
  return tracesToBase(content, state, side, hex, supplyLine);
}

/** Production chart points the side never planned, trucks left out (64.74). */
export function unusedReplacementPoints(content: GameContent, state: GameState, side: Side): number {
  let n = 0;
  for (const item of content.rules.production?.items ?? []) {
    if (item.side !== side || item.truck) continue;
    let used = 0;
    for (const l of state.production?.log ?? []) if (l.item === item.id) used += l.points;
    n += Math.max(0, item.total - used);
  }
  return n;
}

/** Each side's points for the places it occupies, plus unused replacements and voluntary withdrawals where the scenario counts them. */
export function victoryPointTotals(content: GameContent, state: GameState, vp: VictoryPoints): Record<Side, number> {
  const out: Record<Side, number> = { axis: 0, commonwealth: 0 };
  for (const loc of vp.locations) {
    for (const side of ["axis", "commonwealth"] as const) {
      const test = (h: string) => occupies(content, state, side, h, vp.readiness, vp.supplyLine);
      if (loc.all ? loc.hexes.every(test) : loc.hexes.some(test)) out[side] += loc.points[side];
    }
  }
  if (vp.unusedReplacements) for (const side of ["axis", "commonwealth"] as const) out[side] += unusedReplacementPoints(content, state, side);
  if (vp.voluntaryWithdrawal) out[vp.voluntaryWithdrawal.side] += voluntaryPoints(content, state, vp.voluntaryWithdrawal.side);
  return out;
}

/** Whether the side holds every sudden-death hex with a supplied combat unit (64.71). */
export function holdsSuddenDeath(content: GameContent, state: GameState, vp: VictoryPoints): boolean {
  const sd = vp.suddenDeath;
  return !!sd && sd.hexes.length > 0 && sd.hexes.every((h) => occupies(content, state, sd.side, h, false, sd.supplyLine));
}

/**
 * A result that ends the game before its last Game-Turn, checked at the end of
 * each Game-Turn after `suddenDeathHeld` is brought up to date: the sudden-death
 * hexes held for a full Game-Turn (64.71), or a side cut off from supply (64.72).
 */
export function earlyVictory(content: GameContent, state: GameState): VictoryResult | null {
  const vp = content.scenario.victoryPoints;
  if (!vp) return null;
  if (vp.suddenDeath && (state.suddenDeathHeld ?? 0) >= 2) return { winner: vp.suddenDeath.side, level: vp.suddenDeath.name };
  const w = vp.wipeout;
  if (w && w.fromTurn !== undefined && state.clock.turn >= w.fromTurn && !anySupplied(content, state, w.side, w.supplyLine)) {
    return { winner: w.side === "axis" ? "commonwealth" : "axis", level: w.name };
  }
  return null;
}

/** Whether any combat unit of the side on the map can trace supply. */
function anySupplied(content: GameContent, state: GameState, side: Side, supplyLine?: number): boolean {
  const seen = new Set<string>();
  for (const u of Object.values(state.units)) {
    if (u.side !== side || seen.has(u.hex) || !isCombatUnit(content, u)) continue;
    seen.add(u.hex);
    if (tracesToBase(content, state, side, u.hex, supplyLine)) return true;
  }
  return false;
}

function pointsResult(content: GameContent, state: GameState, vp: VictoryPoints): VictoryResult {
  if (vp.wipeout && !anySupplied(content, state, vp.wipeout.side, vp.wipeout.supplyLine)) {
    return { winner: vp.wipeout.side === "axis" ? "commonwealth" : "axis", level: vp.wipeout.name };
  }
  const t = victoryPointTotals(content, state, vp);
  const score = `(${t.axis} to ${t.commonwealth})`;
  if (t.axis === t.commonwealth) return vp.tie ? { winner: vp.tie.side, level: `${vp.tie.name} ${score}` } : { winner: null, level: `Draw ${score}` };
  const winner: Side = t.axis > t.commonwealth ? "axis" : "commonwealth";
  let name = vp.name ?? "Victory";
  if (vp.ratio && vp.ratio.length > 0) {
    const hi = Math.max(t.axis, t.commonwealth);
    const lo = Math.min(t.axis, t.commonwealth);
    const r = lo === 0 ? Infinity : hi / lo;
    name = (vp.ratio.find((l) => l.upTo === undefined || r <= l.upTo) ?? vp.ratio[vp.ratio.length - 1]!).name;
  }
  if (vp.margin) {
    const by = Math.abs(t.axis - t.commonwealth);
    name = [...vp.margin].sort((a, b) => b.atLeast - a.atLeast).find((l) => by >= l.atLeast)?.name ?? name;
  }
  return { winner, level: `${name} ${score}` };
}

export function victoryResult(content: GameContent, state: GameState): VictoryResult {
  for (const level of content.scenario.victory) {
    if (level.all.every((c) => holds(content, state, level.side, c))) return { winner: level.side, level: level.name };
  }
  const vp = content.scenario.victoryPoints;
  if (vp) return pointsResult(content, state, vp);
  return { winner: null, level: "Draw" };
}

/** Which victory levels hold right now, for the report. */
export function victoryStatus(content: GameContent, state: GameState): { side: Side; name: string; met: boolean }[] {
  return content.scenario.victory.map((level) => ({
    side: level.side,
    name: level.name,
    met: level.all.every((c) => holds(content, state, level.side, c)),
  }));
}
