import { describe, expect, it } from "vitest";
import type { GameContent, GameState, UnitSetup } from "../src/index.js";
import { assaultForecast, breakdownForecast, createGame, drawArea, legalDestinations, apply, moveClass, pathTo, supplyCpa, supplyInRange } from "../src/index.js";
import { DEMO_RULES } from "../src/index.js";
import { infantry, tanks, testContent } from "./fixture.js";

const HEXSIDES = [
  ["C0304", "C0404", "slope", "C0304"],
  ["C0305", "C0405", "escarpment", "C0305"],
] as const;

describe("drawArea", () => {
  it("agrees with supplyInRange for units standing anywhere", () => {
    const hexes = ["C0104", "C0204", "C0304", "C0404", "C0305", "C0405", "C0506", "C0607", "C0808"];
    const units: UnitSetup[] = [infantry("inf", "axis", "C0104"), tanks("tk", "axis", "C0104"), infantry("foe", "commonwealth", "C0306")];
    const content = testContent(units, { hexsides: HEXSIDES as never });
    const start = createGame(content, 1).state;
    for (const id of ["inf", "tk"]) {
      for (const hex of hexes) {
        const state = { ...start, units: { ...start.units, [id]: { ...start.units[id]!, hex } } } as GameState;
        const u = state.units[id]!;
        const area = drawArea(content, state, "axis", moveClass(content, u), supplyCpa(content, u), ["C0103"]);
        expect([id, hex, area.has(hex)]).toEqual([id, hex, supplyInRange(content, state, u).length > 0]);
      }
    }
  });
});

describe("breakdownForecast", () => {
  it("covers what the dice then do, over many seeds", () => {
    const base = testContent([tanks("tk", "axis", "C0104"), infantry("foe", "commonwealth", "C1010")]);
    const content: GameContent = {
      ...base,
      terrain: { ...base.terrain, clear: { ...base.terrain["clear"]!, breakdown: 3 } },
      elementTypes: { ...base.elementTypes, "medium-tank": { ...base.elementTypes["medium-tank"]!, breakdownShift: 1 } },
      rules: {
        ...base.rules,
        breakdown: { columns: [0, 4, 9, 15], bands: [[], [{ upTo: 32, result: 10 }], [{ upTo: 33, result: 20 }], [{ upTo: 22, result: 0 }, { upTo: 66, result: 30 }]], checkAbove: 3, road: 0.5, trackFactor: 0.5, city: 0.5 },
      },
    };
    let checked = 0;
    let lost = 0;
    let expected = 0;
    for (let seed = 1; seed <= 300; seed++) {
      let { state } = createGame(content, seed);
      if (state.pending.kind === "initiative") {
        const r = apply(content, state, { type: "ChooseOrder", side: state.pending.side, goFirst: state.pending.side === "axis" });
        if (r.ok) state = r.state;
      }
      if (state.pending.kind !== "movement" || state.pending.side !== "axis") continue;
      const reach = legalDestinations(content, state, "tk");
      const [to, cost] = [...reach.cost].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]!;
      const f = breakdownForecast(content, state, state.units["tk"]!, pathTo(reach, to)!, cost)!;
      const r = apply(content, state, { type: "MoveUnit", side: "axis", unitId: "tk", to });
      if (!r.ok) throw new Error(r.error);
      const checks = r.events.filter((e) => e.type === "BreakdownCheck");
      expect(checks.length > 0).toBe(f.checks);
      if (!f.checks) continue;
      checked++;
      const n = checks.reduce((x, e) => x + (e.type === "BreakdownCheck" ? e.toeLost : 0), 0);
      expect(n).toBeLessThanOrEqual(f.worst);
      if (f.risk === 0) expect(n).toBe(0);
      lost += n;
      expected += f.expected;
    }
    expect(checked).toBeGreaterThan(100);
    expect(Math.abs(lost - expected) / checked).toBeLessThan(0.25);
  });
});

describe("assaultForecast", () => {
  it("gives the defender more to fear as the differential grows", () => {
    const content = { ...testContent([]), rules: DEMO_RULES };
    const low = assaultForecast(content, -12);
    const high = assaultForecast(content, 15);
    expect(high.defender.average).toBeGreaterThan(low.defender.average);
    expect(high.attacker.average).toBeLessThan(low.attacker.average);
    expect(high.retreat).toBeGreaterThan(low.retreat);
    expect(low.attacker.min).toBeLessThanOrEqual(low.attacker.average);
    expect(low.attacker.max).toBeGreaterThanOrEqual(low.attacker.average);
  });
});
