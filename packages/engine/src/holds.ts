/**
 * Units held at the start of a scenario and released a few at a time (61.38):
 * units refitting or recalled in a hurry, which may not move until the side
 * releases them.
 */
import type { GameContent, HoldGroup, Side } from "./content.js";
import type { Draft } from "./draft.js";
import type { GameState, Unit } from "./state.js";
import { elementType } from "./units.js";

export function holdGroupOf(content: GameContent, unitId: string): HoldGroup | undefined {
  return content.scenario.holds?.find((g) => g.units.includes(unitId));
}

/** Battalions the unit counts as: its parts other than headquarters; a headquarters alone counts as none. */
export function releaseCost(content: GameContent, group: HoldGroup, unit: Unit): number {
  const set = group.cost?.[unit.id];
  if (set !== undefined) return set;
  return unit.elements.filter((e) => elementType(content, e).kind !== "hq").length;
}

/** Releases the group has earned up to now, before any are used. */
function releasesEarned(content: GameContent, state: GameState, group: HoldGroup): number {
  const per = content.rules.stagesPerTurn;
  const stages = (state.clock.turn - group.from.turn) * per + (state.clock.stage - group.from.stage) + 1;
  return stages <= 0 ? 0 : stages * group.perStage;
}

/** Releases the group still has in hand this Stage. */
export function releasesLeft(content: GameContent, state: GameState, group: HoldGroup): number {
  return releasesEarned(content, state, group) - (state.releasesUsed?.[group.id] ?? 0);
}

/** Share of its full tank strength a unit has fit, or null without tanks. */
function tankShare(content: GameContent, unit: Unit): number | null {
  let toe = 0;
  let max = 0;
  for (const e of unit.elements) {
    if (elementType(content, e).kind !== "tank") continue;
    toe += e.toe;
    max += e.max;
  }
  return max > 0 ? toe / max : null;
}

/** Why the held unit cannot be released now, or null. */
export function releaseError(content: GameContent, state: GameState, side: Side, unitId: string): string | null {
  const u = state.units[unitId];
  if (!u || u.side !== side) return "No such unit";
  if (!u.held) return `${u.name} is not held`;
  if (state.pending.kind !== "movement" || state.pending.side !== side) return "Units are released in your movement";
  const g = holdGroupOf(content, unitId);
  if (!g) return `${u.name} is not held`;
  const cost = releaseCost(content, g, u);
  const left = releasesLeft(content, state, g);
  if (left < cost) {
    return left <= 0 && releasesEarned(content, state, g) === 0
      ? `${g.name}: no releases before Game-Turn ${g.from.turn}, Stage ${g.from.stage} (61.38)`
      : `${g.name}: ${u.name} counts as ${cost} battalion(s), ${Math.max(0, left)} release(s) in hand (61.38)`;
  }
  const share = tankShare(content, u);
  if (g.tankShare !== undefined && share !== null && share < g.tankShare) {
    return `${u.name} needs ${Math.round(g.tankShare * 100)}% of its tanks repaired first (61.38)`;
  }
  return null;
}

export function releaseHeld(d: Draft, side: Side, unitId: string) {
  const u = d.s.units[unitId]!;
  const g = holdGroupOf(d.content, unitId)!;
  const cost = releaseCost(d.content, g, u as Unit);
  u.held = false;
  const used = (d.s.releasesUsed ??= {});
  used[g.id] = (used[g.id] ?? 0) + cost;
  d.events.push({ type: "UnitReleased", unitId, name: u.name, side });
}

/** Held units of the side, for the interface and the computer. */
export function heldUnits(state: GameState, side: Side): Unit[] {
  return Object.values(state.units).filter((u) => u.side === side && u.held);
}
