import { describe, expect, it } from "vitest";
import { demoContent } from "@desert/content";
import { mapIndex } from "@desert/engine";
import { hexCenter } from "../src/map/layout.js";
import { hexHeights, paintGround } from "../src/map/ground.js";

describe("the drawn desert", () => {
  it("paints sea on sea hexes and land on land hexes", () => {
    const pic = paintGround(demoContent, 4);
    for (const hex of mapIndex(demoContent).hexes.values()) {
      const p = hexCenter(hex.id);
      const i = (Math.round((p.y - pic.y) / pic.unit) * pic.width + Math.round((p.x - pic.x) / pic.unit)) * 4;
      expect([hex.id, pic.data[i + 3]]).toEqual([hex.id, 255]);
      expect([hex.id, pic.data[i + 2]! > pic.data[i]!]).toEqual([hex.id, hex.terrain.water === true]);
    }
  });

  it("puts the low side of an escarpment below the high side", () => {
    const h = hexHeights(demoContent);
    const sides = demoContent.map.hexsides.filter((s) => s[2] === "escarpment" && s[3]);
    expect(sides.length).toBeGreaterThan(0);
    const right = sides.filter(([a, b, , low]) => h.get(low!)! < h.get(low === a ? b : a)!);
    expect(right.length / sides.length).toBeGreaterThan(0.9);
  });
});
