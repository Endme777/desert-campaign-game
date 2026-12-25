/**
 * Replacement points on the map as troops (20.42). They never attack, but
 * they hold their hex: nobody drives over them, and an assault on them is
 * fought like any other, with a Basic Morale of -3. For the Combat Segment
 * those in reach of the enemy stand up as units, and what is left of them
 * goes back to being points when it is over.
 */
import type { GameContent, Side } from "./content.js";
import { otherSide } from "./content.js";
import type { Draft, Mut } from "./draft.js";
import type { HexId } from "./hex.js";
import { hexDistance } from "./hex.js";
import { NO_SUPPLIES } from "./logistics.js";
import type { GameState, ReplacementPoints, Unit } from "./state.js";
import { elementType, unitCpa, unitStrength } from "./units.js";

/** Basic Morale of points that have not joined a unit (20.42c). */
const MORALE = -3;
/** Points that make a battalion (20.43). */
const BATTALION = 5;
/** Cohesion of points that went beyond their CPA (20.42d). */
const SPENT = -26;

const NAMES: Readonly<Record<string, string>> = { axis: "Axis", commonwealth: "Commonwealth" };

/** The points as a counter. In the Logistics Game they have no ammunition but what is in their hex (20.45). */
export function asUnit(content: GameContent, state: GameState, r: ReplacementPoints): Unit {
  const name = `${NAMES[r.side]} replacements (${elementType(content, { type: r.type, toe: 1, max: 1 }).name})`;
  return {
    id: `points-${r.id}`,
    name,
    short: "Repl",
    side: r.side,
    size: r.toe >= BATTALION ? "battalion" : "company",
    hex: r.hex,
    homeHex: r.hex,
    morale: MORALE,
    elements: [{ type: r.type, toe: r.toe, max: r.toe }],
    startToe: r.toe,
    trucks: { light: 0, medium: 0, heavy: 0 },
    garrison: false,
    holdUntilAssaulted: false,
    cohesion: r.spent ? SPENT : 0,
    cpSpent: r.cpSpent ?? 0,
    fuelPaidTo: 0,
    dismounted: false,
    movedThisSegment: false,
    frozen: false,
    pinned: false,
    engaged: false,
    outOfAmmo: false,
    breakdownPoints: 0,
    breakdownColumn: -1,
    sandstormCp: 0,
    reserve: 0,
    releasedFrom: 0,
    stageAssaults: 0,
    reserveDisorganized: false,
    members: [],
    assignedTo: null,
    formation: "battalion",
    nation: (r.unitId ? state.units[r.unitId]?.nation : undefined) ?? content.elementTypes[r.type]?.nation ?? (r.side === "axis" ? "italian" : "commonwealth"),
    attachLimit: null,
    trainedMorale: MORALE,
    trainingStages: 0,
    raider: false,
    revealed: false,
    raiderSupplyTurn: 0,
    raidedThisStage: false,
    cpaBonus: 0,
    ...(state.logistics ? { log: { fuel: 0, ammo: 0, cargo: NO_SUPPLIES, vehiclesWatered: false, dryStages: 0, hungryTurns: 0 } } : {}),
    points: r,
  };
}

/** Points that can defend themselves in a close assault; the others are taken by whoever drives in. */
export function defends(content: GameContent, state: GameState, r: ReplacementPoints): boolean {
  return r.toe > 0 && unitStrength(content, asUnit(content, state, r)).assaultDefense > 0;
}

/** Hexes held by a side's replacement points. */
export function pointHexes(content: GameContent, state: GameState, side: Side): Set<HexId> {
  return new Set(state.replacements.filter((r) => r.side === side && defends(content, state, r)).map((r) => r.hex));
}

/** The Combat Segment begins: points next to the enemy's troops stand up. */
export function standUp(d: Draft, attacker: Side) {
  const state = d.s as GameState;
  const side = otherSide(attacker);
  const enemies = Object.values(state.units).filter((u) => u.side === attacker).map((u) => u.hex);
  const range = Math.max(1, d.content.rules.barrageRange);
  for (const r of [...d.s.replacements]) {
    if (r.side !== side || !defends(d.content, state, r) || !enemies.some((h) => hexDistance(h, r.hex) <= range)) continue;
    const u = asUnit(d.content, state, r) as Mut<Unit>;
    d.s.units[u.id] = u;
    d.s.replacements = d.s.replacements.filter((x) => x !== r);
  }
}

/** The fighting is over: what is left are points again, where they ended up. */
export function standDown(d: Draft) {
  for (const u of Object.values(d.s.units)) {
    if (!u.points) continue;
    delete d.s.units[u.id];
    const toe = u.elements.reduce((n, e) => n + e.toe, 0);
    if (toe <= 0) continue;
    const r: Mut<ReplacementPoints> = { ...u.points, hex: u.hex, toe, cpSpent: u.cpSpent };
    if (u.cpSpent > unitCpa(d.content, u as Unit) || u.points.spent) r.spent = true;
    d.s.replacements.push(r);
  }
}
