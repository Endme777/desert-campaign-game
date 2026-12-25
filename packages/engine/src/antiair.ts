/**
 * Anti-aircraft forces without the Air Game (32.8): when air combat is
 * handled by the abstract rules, the anti-aircraft units and the
 * anti-aircraft strength points the scenario lists leave play, with their
 * replacement points. The Air Game keeps them all.
 */
import type { AntiAirRemoval, GameContent, Side } from "./content.js";
import type { Draft, Mut } from "./draft.js";
import { clampCarried } from "./logistics.js";
import type { GameState, Unit } from "./state.js";

function removal(content: GameContent, state: GameState): AntiAirRemoval | null {
  return state.air ? null : (content.scenario.abstractAntiAir ?? null);
}

/** Does the rule take points of this element type away from this side, in this unit (if one is given)? */
function strips(r: AntiAirRemoval, type: string, side: Side, unitId: string | null): boolean {
  return r.elements.some((x) => x.type === type && (!x.side || x.side === side) && (!x.units || (unitId !== null && x.units.includes(unitId))));
}

/** Is this unit taken out of play by the abstract anti-aircraft rule? */
export function antiAirRemoved(content: GameContent, state: GameState, unitId: string): boolean {
  return removal(content, state)?.units.includes(unitId) ?? false;
}

/** May this side still plan replacement points of this element type? */
export function antiAirAllowed(content: GameContent, state: GameState, side: Side, type: string): boolean {
  const r = removal(content, state);
  return !r || !r.elements.some((x) => x.type === type && (!x.side || x.side === side) && !x.units);
}

/** The listed units leave play; listed strength points leave their units and the replacement pools. */
export function removeAntiAir(d: Draft) {
  const r = removal(d.content, d.s as GameState);
  if (!r) return;
  for (const id of r.units) delete d.s.units[id];
  for (const u of Object.values(d.s.units) as Mut<Unit>[]) {
    if (!u.elements.some((e) => (e.toe > 0 || e.max > 0) && strips(r, e.type, u.side, u.id))) continue;
    u.elements = u.elements.map((e) => (strips(r, e.type, u.side, u.id) ? { ...e, toe: 0, max: 0 } : e));
  }
  d.s.replacements = d.s.replacements.filter((p) => !strips(r, p.type, p.side, p.unitId));
  // The guns take the fuel and ammunition they were given with them.
  clampCarried(d);
}
