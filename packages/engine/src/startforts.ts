/**
 * Fortifications a scenario lets a side place before play (61.6): a number of
 * them, of a given level, anywhere near a named place on ground that can be
 * fortified.
 */
import type { GameContent, Side } from "./content.js";
import type { HexId } from "./hex.js";
import type { Draft } from "./draft.js";
import { hexDistance } from "./hex.js";
import { mapIndex } from "./map-index.js";
import type { Decision, GameState } from "./state.js";

/** Hexes where the scenario's starting fortifications may go. */
export function startFortHexes(content: GameContent): HexId[] {
  const f = content.scenario.startForts;
  if (!f) return [];
  const bad = content.rules.construction?.noFortTerrain ?? [];
  const out: HexId[] = [];
  for (const [h, info] of mapIndex(content).hexes) {
    if (hexDistance(h, f.around) > f.within) continue;
    if (info.terrain.id === "sea" || bad.includes(info.terrain.id) || info.place?.majorCity) continue;
    out.push(h);
  }
  return out.sort();
}

/** The decision to ask before play, wrapping the first ordinary one. */
export function startFortsDecision(content: GameContent, next: Decision): Decision {
  const f = content.scenario.startForts!;
  return { kind: "startForts", side: f.side, hexes: startFortHexes(content), count: f.count, level: f.level, next };
}

export function startFortsError(state: GameState, side: Side, hexes: readonly HexId[]): string | null {
  const p = state.pending;
  if (p.kind !== "startForts" || p.side !== side) return "Not placing starting fortifications now";
  if (new Set(hexes).size !== hexes.length) return "A hex is listed twice";
  if (hexes.length > p.count) return `At most ${p.count} fortifications`;
  const off = hexes.find((h) => !p.hexes.includes(h));
  if (off) return `${off} is not a hex where a starting fortification may go`;
  return null;
}

export function placeStartForts(d: Draft, side: Side, hexes: readonly HexId[]): string | null {
  const err = startFortsError(d.s as GameState, side, hexes);
  if (err) return err;
  const p = d.s.pending as Extract<Decision, { kind: "startForts" }>;
  for (const h of hexes) d.s.fortLevels[h] = p.level;
  d.events.push({ type: "StartFortsPlaced", side, hexes: [...hexes], level: p.level });
  (d.s as { pending: Decision }).pending = p.next;
  return null;
}
