import { describe, expect, it } from "vitest";
import { squadronName } from "../src/describe";
import { andList, plannedPoints, plurals, things } from "../src/plurals";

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
    ["flak at Ismailia (1 point(s)): 0 plane(s) shot down", "flak at Ismailia (1 point): 0 planes shot down"],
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

  it("sets one gun apart from its calibre too", () => {
    expect(things(1, "4.7 cm Panzerjäger I")).toBe("1 × 4.7 cm Panzerjäger I");
  });

  it("joins a list with commas and one and", () => {
    expect(["C", "B C", "B C D"].map((x) => andList(x.split(" ")))).toEqual(["C", "B and C", "B, C and D"]);
  });

  it("adds up planned replacements of one kind and Game-Turn", () => {
    const due = [
      { label: "Infantry", points: 1, turn: 106 },
      { label: "Infantry", points: 1, turn: 106 },
      { label: "L3 tankette", points: 5, turn: 14 },
      { label: "Infantry", points: 1, turn: 107 },
    ];
    expect(plannedPoints(due)).toBe("5 L3 tankettes in Game-Turn 14, 2 infantry points in Game-Turn 106, 1 infantry point in Game-Turn 107");
  });

  it("gives squadrons raised during the game a readable name", () => {
    expect(squadronName("cw-new-61")).toBe("New 61");
    expect(squadronName("10-Gruppo-B")).toBe("10 Gruppo B");
  });
});
