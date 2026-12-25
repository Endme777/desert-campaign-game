/** Several units picked together: where all of them can go in one move. */
import type { GameContent, GameState, HexId, Reach, Unit } from "@desert/engine";
import { hexStackPoints, legalDestinations, mapIndex, sizeOf } from "@desert/engine";

/** Room for all of them together, those already in the hex included. */
function fitTogether(content: GameContent, state: GameState, units: readonly Unit[], hex: HexId): boolean {
  const info = mapIndex(content).hexes.get(hex);
  if (!info) return false;
  const coming = units.filter((u) => u.hex !== hex);
  const limit = info.place?.majorCity ? content.rules.cityStackLimit : info.terrain.stackLimit;
  return hexStackPoints(content, state, hex, units[0]!.side) + coming.reduce((n, u) => n + content.rules.stackPoints[sizeOf(u)], 0) <= limit;
}

/** Hexes every one of these units can reach; the costs and the path are those of the first. Units already there stay. */
export function groupReach(content: GameContent, state: GameState, ids: readonly string[]): Reach {
  const units = ids.flatMap((id) => (state.units[id] ? [state.units[id]!] : []));
  const [lead, ...others] = units.map((u) => legalDestinations(content, state, u.id));
  if (!lead) return { cost: new Map(), prev: new Map() };
  if (others.length === 0) return lead;
  const cost = new Map([...lead.cost].filter(([h]) => others.every((r) => r.cost.has(h)) && fitTogether(content, state, units, h)));
  return { cost, prev: lead.prev };
}
