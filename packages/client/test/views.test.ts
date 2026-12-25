import { describe, expect, it } from "vitest";
import type { GameState, UnitSetup } from "@desert/engine";
import { createGame, viewFor } from "@desert/engine";
import { infantry, tanks, testContent } from "../../engine/test/fixture.js";
import { frontLines, joinEdges } from "../src/map/front.js";
import { previewAttack } from "../src/map/preview.js";
import { mapView, shortages } from "../src/map/views.js";

function setup(units: UnitSetup[]) {
  const content = testContent(units);
  return { content, state: createGame(content, 1).state };
}

const report = { turn: 1, stage: 1, kind: "infantry", motorized: false, toe: 6 };

describe("map views", () => {
  it("shows the enemy's strength only once every unit in the hex has been reported", () => {
    const { content, state } = setup([infantry("a", "axis", "C0104"), infantry("c1", "commonwealth", "C0505"), infantry("c2", "commonwealth", "C0505")]);
    const text = (s: GameState) => mapView(content, viewFor(s, "axis", content).state, "axis", "strength", null)!.marks.find((m) => m.hex === "C0505")!.text;
    expect(text(state)).toBe("?");
    expect(text({ ...state, intel: { ...state.intel, axis: { c1: report } } })).toBe("?");
    expect(text({ ...state, intel: { ...state.intel, axis: { c1: report, c2: report } } })).toMatch(/^~/);
  });

  it("marks a unit out of supply, and not one next to its supply", () => {
    const { content, state } = setup([infantry("near", "axis", "C0104"), infantry("far", "axis", "C1010"), infantry("c", "commonwealth", "C0808")]);
    expect(shortages(content, state, state.units["near"]!)).toEqual([]);
    expect(shortages(content, state, state.units["far"]!)).toContain("ammo");
    const view = mapView(content, viewFor(state, "axis", content).state, "axis", "supply", null)!;
    expect(view.marks.map((m) => m.hex)).toEqual(["C1010"]);
  });
});

describe("attack preview", () => {
  const { content, state } = setup([tanks("a", "axis", "C0404"), infantry("c", "commonwealth", "C0405")]);

  it("gives no odds against a unit nobody has scouted", () => {
    const p = previewAttack(content, viewFor(state, "axis", content).state, "axis", "C0405", undefined, new Set())!;
    expect(p.attackers.map((u) => u.id)).toEqual(["a"]);
    expect(p.unreported).toBe(1);
    expect(p.differential).toBeNull();
  });

  it("works from the report, not from the enemy's true strength", () => {
    const odds = (s: GameState) => previewAttack(content, viewFor(s, "axis", content).state, "axis", "C0405", undefined, new Set())!.differential;
    const scouted: GameState = { ...state, intel: { ...state.intel, axis: { c: report } } };
    const c = scouted.units["c"]!;
    const weakened: GameState = { ...scouted, units: { ...scouted.units, c: { ...c, elements: c.elements.map((e) => ({ ...e, toe: 1 })) } } };
    expect(odds(scouted)).not.toBeNull();
    expect(odds(weakened)).toBe(odds(scouted));
  });
});

describe("front line", () => {
  it("runs between the armies", () => {
    const { content, state } = setup([infantry("a", "axis", "C0502"), infantry("c", "commonwealth", "C0509")]);
    const lines = frontLines(content, state);
    expect(lines.length).toBeGreaterThan(0);
    expect(Math.max(...lines.map((l) => l.length))).toBeGreaterThan(8);
  });

  it("joins edges into one line whatever their order", () => {
    const p = (x: number) => ({ x: x * 10, y: 0 });
    expect(joinEdges([[p(2), p(3)], [p(0), p(1)], [p(1), p(2)]])).toHaveLength(1);
  });
});
