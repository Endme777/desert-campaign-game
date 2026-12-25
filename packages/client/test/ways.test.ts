import { describe, expect, it } from "vitest";
import { demoContent } from "@desert/content";
import type { GameContent, HexId } from "@desert/engine";
import { mapIndex, neighbourIds } from "@desert/engine";
import { changedWays, waysAt } from "../src/map/ways.js";

// A straight way of four hexes over the demo map, clear of its own roads and railroad.
const ids = mapIndex(demoContent).hexes;
const used = new Set([...demoContent.map.roads, ...demoContent.map.tracks, ...demoContent.map.railroads].flat());
const line = (() => {
  for (const a of ids.keys()) for (let d = 0; d < 6; d++) {
    const out: HexId[] = [a];
    while (out.length < 4) out.push(neighbourIds(out.at(-1)!)[d]!);
    if (out.every((h) => ids.has(h) && !used.has(h))) return out as [HexId, HexId, HexId, HexId];
  }
  throw new Error("no room on the demo map");
})();
const [a, b, c, d] = line;
const map = demoContent.map;
const roads: GameContent = { ...demoContent, map: { ...map, roads: [...map.roads, [a, b]], tracks: [...map.tracks, [b, c], [c, d]], unfinishedRoads: [[b, c], [c, d]] } };
const { railhead: _none, ...scenario } = demoContent.scenario;
const rails: GameContent = { ...demoContent, scenario, map: { ...map, railroads: [...map.railroads, [a, b]], unfinishedRailroads: [[b, c], [c, d]] } };

describe("roads and railroad on the map", () => {
  it("shows an unfinished road as a track, and each built hex as road at once", () => {
    expect(waysAt(roads, undefined, c)).toMatchObject({ road: [], track: [b, d].sort((x, y) => neighbourIds(c).indexOf(x) - neighbourIds(c).indexOf(y)) });
    const works = { roads: [c] };
    expect(waysAt(roads, works, c).road).toHaveLength(2);
    expect(waysAt(roads, works, c).track).toEqual([]);
    // Joined to the old road, but not yet to the hex that is still to be built.
    expect(waysAt(roads, works, b).road).toHaveLength(2);
    expect(waysAt(roads, works, d)).toMatchObject({ road: [], track: [c] });
  });

  it("shows new railroad once it is built, and destroyed track as laid but broken", () => {
    expect(waysAt(rails, undefined, b).rail).toEqual([a]);
    expect(waysAt(rails, undefined, c).rail).toEqual([]);
    const built = { rails: [c] };
    expect(waysAt(rails, built, c)).toMatchObject({ rail: [b], cut: false });
    const cut = { rails: [c], railsCut: [b] };
    expect(waysAt(rails, cut, b).cut).toBe(true);
    expect(waysAt(rails, cut, b).rail).toHaveLength(2);
    expect(waysAt(rails, cut, c)).toMatchObject({ rail: [b], cut: false });
  });

  it("redraws only around what changed, repairs included", () => {
    const one = { railsCut: [b] };
    expect(changedWays(one, one).size).toBe(0);
    expect(changedWays(undefined, one)).toEqual(new Set([b, ...neighbourIds(b)]));
    expect(changedWays(one, { railsCut: [] })).toEqual(new Set([b, ...neighbourIds(b)]));
  });
});
