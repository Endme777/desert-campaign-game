import { describe, expect, it } from "vitest";
import { plurals } from "../src/plurals";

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
