import { describe, expect, it } from "vitest";
import type { GameState } from "@desert/engine";
import { ammoCapacity, combatToe, createGame, fuelRate } from "@desert/engine";
import { planOffMap } from "@desert/ai";
import { availableContent } from "../src/index.js";

const content = availableContent.find((c) => c.scenario.offMap);

describe.skipIf(!content)("the computer's marches off the map", () => {
  it("sends a unit away to refill only when it lacks something it can use", () => {
    const c = content!;
    const { side, edge } = c.scenario.offMap!;
    const start = createGame(c, 4, { logistics: true }).state;
    const s: GameState = { ...start, pending: { kind: "movement", side, round: 1 } as unknown as GameState["pending"] };
    const fighters = Object.values(s.units).filter((u) => u.side === side && u.log && combatToe(c, u) > 0 && ammoCapacity(c, u) > 0);
    const walker = fighters.find((u) => fuelRate(c, u) === 0)!;
    const driver = fighters.find((u) => fuelRate(c, u) > 0 && u.elements.every((e) => c.elementTypes[e.type]?.kind === "tank"))!;
    const at = (u: typeof walker, fuel: number, ammo: number): GameState => ({ ...s, units: { ...s.units, [u.id]: { ...u, hex: edge, log: { ...u.log!, fuel, ammo, hungryTurns: 0, dryStages: 0 } } } });
    // Men on foot burn no fuel: empty tanks are no reason to leave, missing ammunition is.
    expect(planOffMap(c, at(walker, 0, 5), side)).toBeNull();
    expect(planOffMap(c, at(walker, 0, 0), side)).toMatchObject({ type: "MarchOffMap", unitId: walker.id });
    expect(planOffMap(c, at(driver, 5, 5), side)).toBeNull();
    expect(planOffMap(c, at(driver, 0, 5), side)).toMatchObject({ type: "MarchOffMap", unitId: driver.id });
  });
});
