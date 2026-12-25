import { describe, expect, it } from "vitest";
import type { GameContent } from "../src/index.js";
import { ammoCapacity, createGame, fuelCapacity } from "../src/index.js";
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

  it("leaves the unit no more fuel and ammunition than what is left of it holds", () => {
    const base = content();
    const groups = [{ id: "west", side: "axis", label: "Anywhere", area: {} }];
    const units = base.scenario.units.map((u) => (u.id === "mixed" ? { ...u, setup: "west" } : u));
    const c = { ...base, scenario: { ...base.scenario, units, setup: { groups }, logistics: { dumps: [], convoys: [] } } } as unknown as GameContent;
    // Seen while the side places its forces: later the start of play would tidy it up.
    const s = createGame(c, 1, { logistics: true, setup: ["axis"] }).state;
    expect(s.pending.kind).toBe("setup");
    const u = s.units["mixed"]!;
    expect(u.log!.fuel).toBeLessThanOrEqual(fuelCapacity(c, u));
    expect(u.log!.ammo).toBeLessThanOrEqual(ammoCapacity(c, u));
  });
});
