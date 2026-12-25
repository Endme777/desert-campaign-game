import { describe, expect, it } from "vitest";
import type { GameContent } from "../src/index.js";
import { createGame } from "../src/index.js";
import { infantry, testContent } from "./fixture.js";

/** Invented forces: an anti-aircraft battalion and a mixed battalion with some AA guns. */
function content(): GameContent {
  const base = testContent([
    { id: "flak", name: "flak", side: "axis", size: "battalion", hex: "C0105", morale: 0, elements: [{ type: "aa-gun", toe: 4 }] },
    { id: "mixed", name: "mixed", side: "axis", size: "battalion", hex: "C0205", morale: 0, elements: [{ type: "rifles", toe: 6 }, { type: "aa-gun", toe: 2 }] },
    { id: "other", name: "other", side: "commonwealth", size: "battalion", hex: "C0909", morale: 0, elements: [{ type: "rifles", toe: 6 }, { type: "aa-gun", toe: 3 }] },
  ]);
  return {
    ...base,
    scenario: {
      ...base.scenario,
      reinforcements: [{ turn: 2, stage: 1, unit: { ...infantry("late-flak", "axis", "C0105"), elements: [{ type: "aa-gun", toe: 3 }] } }],
      abstractAntiAir: { units: ["flak", "late-flak"], elements: [{ type: "aa-gun", side: "axis" }] },
    },
  };
}

describe("anti-aircraft forces without the Air Game (32.8)", () => {
  it("removes the listed units and the listed strength points at the start", () => {
    const s = createGame(content(), 1).state;
    expect(s.units["flak"]).toBeUndefined();
    expect(s.units["mixed"]!.elements.find((e) => e.type === "aa-gun")!.toe).toBe(0);
    expect(s.units["mixed"]!.elements.find((e) => e.type === "rifles")!.toe).toBe(6);
    // Only the side named loses its points.
    expect(s.units["other"]!.elements.find((e) => e.type === "aa-gun")!.toe).toBe(3);
  });
});
