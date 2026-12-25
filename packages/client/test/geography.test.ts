import { describe, expect, it } from "vitest";
import { demoContent } from "@desert/content";
import type { GameContent } from "@desert/engine";
import { mapIndex, neighbourIds } from "@desert/engine";
import { fitWorld, holes } from "../src/map/geography.js";

describe("lands around the map", () => {
  it("are left out where the map names no real towns", () => {
    expect(fitWorld(demoContent)).toBeNull();
  });

  it("leave a gap in the map data showing, and nothing outside the map", () => {
    expect(holes(demoContent)).toEqual([]);
    const { hexes } = mapIndex(demoContent);
    // A hex well inside the map.
    const inner = [...hexes.keys()].find((h) => neighbourIds(h).length === 6 && neighbourIds(h).every((n) => hexes.has(n) && neighbourIds(n).every((m) => hexes.has(m))))!;
    const holed: GameContent = { ...demoContent, map: { ...demoContent.map, hexes: Object.fromEntries(Object.entries(demoContent.map.hexes).filter(([h]) => h !== inner)) } };
    expect(holes(holed)).toEqual([inner]);
  });
});
