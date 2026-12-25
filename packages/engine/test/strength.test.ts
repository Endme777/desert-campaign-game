import { describe, expect, it } from "vitest";
import { createGame } from "../src/index.js";
import { tanks, testContent } from "./fixture.js";

describe("under- and over-strength set-up (U@n, O@n)", () => {
  it("keeps the code's maximum given in the set-up, else the starting TOE", () => {
    const under = { ...tanks("c-under", "commonwealth", "C0909", 3), elements: [{ type: "medium-tank", toe: 3, max: 7 }] };
    const over = { ...tanks("c-over", "commonwealth", "C0908", 8), elements: [{ type: "medium-tank", toe: 8, max: 7 }] };
    const c = testContent([tanks("a1", "axis", "C0303"), under, over, tanks("c-plain", "commonwealth", "C0810", 5)]);
    const s = createGame(c, 1).state;
    expect(s.units["c-under"]!.elements[0]).toMatchObject({ toe: 3, max: 7 });
    expect(s.units["c-over"]!.elements[0]).toMatchObject({ toe: 8, max: 7 });
    expect(s.units["c-plain"]!.elements[0]).toMatchObject({ toe: 5, max: 5 });
  });
});
