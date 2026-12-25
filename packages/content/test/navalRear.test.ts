import { describe, expect, it } from "vitest";
import type { GameContent, GameState } from "@desert/engine";
import { createGame, dumpLimit, rearDeliveries } from "@desert/engine";
import { planNavalConvoys } from "@desert/ai";
import { infantry, testContent } from "../../engine/test/fixture.js";

/** An invented Axis rear: one off-map station with plenty of stores and no fuel, trucks to C0101, and one lane to it. */
function rearContent(stationFuel: number): GameContent {
  const c = testContent([infantry("a1", "axis", "C0101"), infantry("c1", "commonwealth", "C1010")]);
  return {
    ...c,
    rules: { ...c.rules, weather: undefined, logistics: { ...c.rules.logistics!, naval: { levelByTurn: { "1": "X" }, capacity: { X: { fixed: 4000, perPip: 0 } }, roundTo: 1000 } } },
    scenario: {
      ...c.scenario,
      logistics: {
        dumps: [{ side: "axis", hex: "C0101", ammo: 500, fuel: 50_000, stores: 500, water: 500 }],
        convoys: [],
        ports: [],
        lanes: [{ id: 1, name: "To the rear", port: "depot", bombing: [] }],
        rear: {
          side: "axis",
          hex: "C0101",
          stations: [{ id: "depot", name: "Depot", stock: { ammo: 100, fuel: stationFuel, stores: 5000, water: 0 }, truckStages: 2, shipStages: 2 }],
          trucks: { light: 0, medium: 1000, heavy: 0 },
          ships: [],
        },
      },
    },
  };
}

describe("the computer's naval convoys to a rear station", () => {
  it("bring the fuel the rear's trucks drive on, though the dumps on the map are full of it", () => {
    const c = rearContent(0);
    const s = createGame(c, 1, { logistics: true }).state;
    const r = c.rules.logistics!;
    const perStage = 1000 * r.trucks.medium.fuelFactor * Math.ceil(r.trucks.medium.cpa.supplies / r.fuelBlockCp);
    const plan = planNavalConvoys(c, s, 4000, [1]);
    expect(plan).toHaveLength(1);
    expect(plan[0]!.cargo.fuel).toBeGreaterThanOrEqual(perStage * c.rules.stagesPerTurn);
  });

  it("send no more fuel there than the usual share when the station already holds enough", () => {
    const rich = rearContent(1_000_000);
    const poor = rearContent(0);
    const fuelTo = (c: GameContent) => planNavalConvoys(c, createGame(c, 1, { logistics: true }).state, 4000, [1])[0]!.cargo.fuel;
    expect(fuelTo(rich)).toBeLessThan(fuelTo(poor));
  });
});

describe("the lorries of the rear", () => {
  const deliver = (dump: { ammo: number; fuel: number; stores: number; water?: number }) => {
    const c = rearContent(100_000);
    const s = JSON.parse(JSON.stringify(createGame(c, 1, { logistics: true }).state)) as GameState;
    const limit = dumpLimit(c, "C0101")!;
    const there = s.logistics!.dumps.find((x) => x.hex === "C0101")!;
    Object.assign(there, { ammo: limit.ammo * dump.ammo, fuel: limit.fuel * dump.fuel, stores: limit.stores * dump.stores, water: limit.water * (dump.water ?? 1) });
    const before = { ...there };
    const stock = { ...s.logistics!.rear!["depot"]! };
    const events: { type: string; supplies?: { ammo: number; fuel: number; stores: number; water: number } }[] = [];
    rearDeliveries({ content: c, s, events } as unknown as Parameters<typeof rearDeliveries>[0], "axis");
    return { before, there, stock, left: s.logistics!.rear!["depot"]!, brought: events.find((e) => e.type === "RearDelivered")?.supplies };
  };

  it("bring what the dump at the end of the road lacks, not what lies about in the station", () => {
    const { brought } = deliver({ ammo: 1, fuel: 0, stores: 1 });
    expect(brought!.fuel).toBeGreaterThan(0);
    expect([brought!.ammo, brought!.stores]).toEqual([0, 0]);
  });

  it("bring water from the wells of the rear, which need no stock, when the dump is short of it (52.11, 52.45)", () => {
    const { there, stock, left, brought } = deliver({ ammo: 1, fuel: 1, stores: 1, water: 0 });
    expect(stock.water).toBe(0);
    expect(left.water).toBe(0);
    expect(brought!.water).toBeGreaterThan(0);
    expect(there.water).toBeCloseTo(brought!.water);
    expect(deliver({ ammo: 1, fuel: 1, stores: 1, water: 1 }).brought).toBeUndefined();
    // It takes up room: with water to bring there is less of the rest.
    const stores = (water: number) => deliver({ ammo: 1, fuel: 1, stores: 0, water }).brought!.stores;
    expect(stores(0)).toBeLessThanOrEqual(stores(1));
  });

  it("lose nothing that finds no room", () => {
    const { before, there, stock, left, brought } = deliver({ ammo: 0.99, fuel: 0.99, stores: 0.99 });
    for (const k of ["ammo", "stores"] as const) {
      expect(there[k] - before[k]).toBeCloseTo(brought![k]);
      expect(stock[k] - left[k]).toBeCloseTo(brought![k]);
    }
    expect(there.fuel - before.fuel).toBeCloseTo(brought!.fuel);
  });
});
