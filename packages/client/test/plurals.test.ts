import { describe, expect, it } from "vitest";
import { squadronName } from "../src/describe";
import { plurals, things } from "../src/plurals";

describe("plurals", () => {
  it.each([
    ["1 Axis replacement point(s) of Italian infantry arrived.", "1 Axis replacement point of Italian infantry arrived."],
    ["14 Commonwealth unit(s) are frozen in place.", "14 Commonwealth units are frozen in place."],
    ["1 Commonwealth unit(s) are frozen in place.", "1 Commonwealth unit is frozen in place."],
    ["Axis supply for Game-Turn 3: 2 supply unit(s) and 1 depot(s).", "Axis supply for Game-Turn 3: 2 supply units and 1 depot."],
    ["attacker lost 0%, defender 0%, 1 unit(s) surrendered.", "attacker lost 0%, defender 0%, 1 unit surrendered."],
    ["lost 2 47/32 anti-tank gun point(s), 0 truck point(s) lost", "lost 2 47/32 anti-tank gun points, 0 truck points lost"],
    ["the patrol of 2 took 1 point(s)", "the patrol of 2 took 1 point"],
    ["1.5 point(s)", "1.5 points"],
    ["At C4611 nothing(s) changed", "At C4611 nothing(s) changed"],
  ])("%s", (from, to) => expect(plurals(from)).toBe(to));
});

describe("vehicles and guns by their number", () => {
  it("adds an s where the name takes one, and sets the number apart from a calibre", () => {
    expect(things(1, "L3 tankette")).toBe("1 L3 tankette");
    expect(things(2, "L3 tankette")).toBe("2 L3 tankettes");
    expect(things(3, "75/27 field gun")).toBe("3 × 75/27 field gun");
    expect(things(4, "British infantry")).toBe("4 British infantry");
    expect(things(9, "broken-down medium truck")).toBe("9 broken-down medium trucks");
  });

  it("gives squadrons raised during the game a readable name", () => {
    expect(squadronName("cw-new-61")).toBe("New 61");
    expect(squadronName("10-Gruppo-B")).toBe("10 Gruppo B");
  });
});
