/** Roads, tracks and railroad as they are now: those on the map, those built since, and destroyed track. */
import type { GameContent, HexId, Works } from "@desert/engine";
import { edgeKey, linkAt, mapIndex, neighbourIds, railLaid } from "@desert/engine";

/** What runs from the middle of a hex towards which neighbours. */
export interface Ways {
  readonly track: readonly HexId[];
  readonly road: readonly HexId[];
  /** Laid, whether or not trains can use it. */
  readonly rail: readonly HexId[];
  /** The railroad in this hex is destroyed. */
  readonly cut: boolean;
}

export function waysAt(content: GameContent, works: Works | undefined, id: HexId): Ways {
  const { unfinished } = mapIndex(content);
  const out = { track: [] as HexId[], road: [] as HexId[], rail: [] as HexId[] };
  const laid: Works | undefined = works && { ...works, railsCut: [] };
  const built = works?.roads?.includes(id) === true && !works.roadsCut?.includes(id);
  for (const n of neighbourIds(id)) {
    const key = edgeKey(id, n);
    const link = linkAt(content, laid, id, n);
    // A road is built hex by hex: a finished hex shows its half before the next one is done.
    if (link?.road || (built && unfinished.roads.has(key))) out.road.push(n);
    else if (link?.track) out.track.push(n);
    if (link?.rail) out.rail.push(n);
  }
  return { ...out, cut: works?.railsCut?.includes(id) === true && railLaid(content, works, id) };
}

/** Hexes that may look different after a change of works: those built or destroyed, and their neighbours. */
export function changedWays(before: Works | undefined, after: Works | undefined): Set<HexId> {
  const out = new Set<HexId>();
  if (before === after) return out;
  for (const kind of ["roads", "roadsCut", "rails", "railsCut"] as const) {
    const a = new Set(before?.[kind]);
    const b = new Set(after?.[kind]);
    for (const h of [...a, ...b]) if (a.has(h) !== b.has(h)) for (const x of [h, ...neighbourIds(h)]) out.add(x);
  }
  return out;
}
