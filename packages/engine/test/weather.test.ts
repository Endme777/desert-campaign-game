import { describe, expect, it } from "vitest";
import type { GameContent, GameState, Weather } from "../src/index.js";
import { apply, createGame, seasonOf, stepBreakdown, stepCost, weatherAt } from "../src/index.js";
import { infantry, testContent } from "./fixture.js";

const storm = (kind: Weather["kind"], sections: string[] = ["C"]): Weather => ({ kind, season: "fall", sections });

describe("weather", () => {
  it("knows the season of each Game-Turn", () => {
    const content = testContent([]);
    expect(seasonOf(content, 1)).toBe("summer");
    expect(seasonOf(content, 15)).toBe("winter");
  });

  it("puts storms only on their map sections, never sandstorms over the delta or the sea", () => {
    const content = testContent([], { terrainAt: (id) => (id === "C0909" ? "delta" : id === "C1010" ? "sea" : "clear") });
    expect(weatherAt(content, storm("sandstorm"), "C0505")).toBe("sandstorm");
    expect(weatherAt(content, storm("sandstorm", ["D"]), "C0505")).toBe("normal");
    expect(weatherAt(content, storm("sandstorm"), "C0909")).toBe("normal");
    expect(weatherAt(content, storm("sandstorm"), "C1010")).toBe("normal");
    expect(weatherAt(content, storm("rainstorm"), "C1010")).toBe("rainstorm");
    expect(weatherAt(content, storm("hot", []), "C0505")).toBe("hot");
  });

  it("doubles movement costs in a sandstorm", () => {
    const content = testContent([]);
    expect(stepCost(content, "foot", "C0505", "C0506")).toBe(2);
    expect(stepCost(content, "foot", "C0505", "C0506", { weather: storm("sandstorm") })).toBe(4);
    expect(stepCost(content, "foot", "C0505", "C0506", { weather: storm("sandstorm", ["D"]) })).toBe(2);
  });

  it("turns roads into tracks and floods wadis and rivers in a rainstorm", () => {
    const content = testContent([], {
      hexsides: [
        ["C0503", "C0504", "wadi"],
        ["C0606", "C0607", "wadi"],
        ["C0706", "C0707", "minorRiver"],
      ],
    });
    const rain = storm("rainstorm");
    // Road: vehicles pay the track cost.
    expect(stepCost(content, "vehicle", "C0501", "C0502")).toBe(0.5);
    expect(stepCost(content, "vehicle", "C0501", "C0502", { weather: rain })).toBe(1);
    // A wadi on the road can still be crossed, at a fixed extra cost; elsewhere it cannot.
    expect(stepCost(content, "vehicle", "C0503", "C0504", { weather: rain })).toBe(1 + 1);
    expect(stepCost(content, "foot", "C0606", "C0607")).toBe(3);
    expect(stepCost(content, "foot", "C0606", "C0607", { weather: rain })).toBeNull();
    // A river with no road or railroad is impassable.
    expect(stepCost(content, "foot", "C0706", "C0707", { weather: rain })).toBeNull();
  });

  it("closes the delta to vehicles off the road in a rainstorm", () => {
    const content = testContent([], { terrainAt: (id) => (id === "C0505" || id === "C0808" ? "delta" : "clear") });
    const rain = storm("rainstorm");
    expect(stepCost(content, "vehicle", "C0807", "C0808", { weather: rain })).toBeNull();
    expect(stepCost(content, "foot", "C0807", "C0808", { weather: rain })).not.toBeNull();
    expect(stepCost(content, "vehicle", "C0807", "C0808")).not.toBeNull();
  });

  it("gives track breakdown points on roads in a rainstorm", () => {
    const content: GameContent = { ...testContent([]), rules: { ...testContent([]).rules, breakdown: { columns: [0, 4], bands: [[], []], checkAbove: 3, road: 0.5, trackFactor: 0.5, city: 0.5 } } };
    const table = content.rules.breakdown!;
    const clear = { ...content, terrain: { ...content.terrain, clear: { ...content.terrain["clear"]!, breakdown: 4 } } };
    expect(stepBreakdown(clear, table, "C0501", "C0502")).toBe(0.5);
    expect(stepBreakdown(clear, table, "C0501", "C0502", { weather: storm("rainstorm") })).toBe(2);
  });

  it("rolls the weather after the order is chosen, and hot weather costs fuel in supply", () => {
    const content = testContent([infantry("a1", "axis", "C0101"), infantry("c1", "commonwealth", "C1010")]);
    let hot: { before: GameState; after: GameState } | null = null;
    for (let seed = 1; seed < 200 && !hot; seed++) {
      const { state } = createGame(content, seed);
      expect(state.weather).toBeUndefined();
      const r = apply(content, state, { type: "ChooseOrder", side: "axis", goFirst: true });
      if (!r.ok) throw new Error(r.error);
      const w = r.events.find((e) => e.type === "WeatherDetermined");
      expect(w).toBeDefined();
      expect(r.state.weather?.season).toBe("summer");
      if (r.state.weather?.kind === "hot") hot = { before: state, after: r.state };
    }
    expect(hot).not.toBeNull();
    const fuel = (s: GameState) => Object.values(s.supply).reduce((n, u) => n + u.fuel, 0);
    // The demo content loses 4% of its fuel.
    expect(fuel(hot!.after)).toBeCloseTo(fuel(hot!.before) * 0.96, 5);
  });
});
