import { describe, expect, it } from "vitest";
import { chartPlaces, createGame } from "@desert/engine";
import { availableContent } from "../src/index.js";

describe.each(availableContent.map((c) => [c.scenario.name, c] as const))("formations of %s", (_name, c) => {
  const { units, reinforcements = [] } = c.scenario;
  const turnOf = new Map<string, number>(reinforcements.map((r) => [r.unit.id, r.turn]));
  // Everybody on the map at once, to look at each formation in the turn it comes in.
  const state = createGame({ ...c, scenario: { ...c.scenario, units: [...units, ...reinforcements.map((r) => r.unit)], reinforcements: [] } }, 1).state;

  it("have a place for each unit they come with", () => {
    const wrong = Object.values(state.units).flatMap((u) => {
      const turn = turnOf.get(u.id) ?? state.clock.turn;
      const p = chartPlaces(c, { ...state, clock: { ...state.clock, turn } }, u);
      return p && p.filled < p.assigned ? [`${u.name} in turn ${turn}: ${p.filled} of ${p.assigned}`] : [];
    });
    expect(wrong).toEqual([]);
  });

  it("are of a kind the rules know", () => {
    const chart = c.rules.organization?.chart ?? {};
    expect([...units, ...reinforcements.map((r) => r.unit)].filter((u) => u.orgType && !chart[u.orgType]).map((u) => u.id)).toEqual([]);
  });
});
