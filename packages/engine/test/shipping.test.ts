import { describe, expect, it } from "vitest";
import type { GameContent, GameState } from "../src/index.js";
import { apply, createGame, portRoom, portWeek } from "../src/index.js";
import { infantry, testContent } from "./fixture.js";

function ok(r: ReturnType<typeof apply>): GameState {
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

/** A port in the Axis corner, one convoy lane to it, convoy level "X" every Game-Turn. */
function shippingContent(): GameContent {
  const c = testContent([infantry("a1", "axis", "C0101"), infantry("c1", "commonwealth", "C1010")]);
  return {
    ...c,
    rules: {
      ...c.rules,
      weather: undefined,
      logistics: { ...c.rules.logistics!, naval: { levelByTurn: { "1": "X", "2": "X", "3": "X" }, capacity: { X: { fixed: 1000, perPip: 0 } }, roundTo: 1000 } },
    },
    scenario: {
      ...c.scenario,
      lastTurn: 3,
      logistics: {
        dumps: [{ side: "axis", hex: "C0101", stores: 100, water: 100 }],
        convoys: [],
        ports: [{ hex: "C0101", name: "Port", efficiency: 2, tons: 300, blocked: 1 }],
        lanes: [{ id: 1, name: "Lane", port: "C0101", bombing: [] }],
      },
    },
  };
}

describe("ports and Axis naval convoys", () => {
  it("ask the Axis to plan the convoys, then unload no more a Stage than the blocked port allows (55.14, 56.2)", () => {
    const c = shippingContent();
    let s = createGame(c, 1, { logistics: true }).state;
    expect(s.pending.kind).toBe("navalConvoys");
    // A blocked level halves the port: 150 tons a Stage.
    expect(portRoom(c, s, "C0101")).toBe(150);
    // Plan Game-Turn 1, then Game-Turn 2.
    s = ok(apply(c, s, { type: "PlanNavalConvoys", side: "axis", lanes: [{ lane: 1, cargo: { ammo: 0, fuel: 0, stores: 1000, water: 0 } }] }));
    expect(s.pending.kind).toBe("navalConvoys");
    s = ok(apply(c, s, { type: "PlanNavalConvoys", side: "axis", lanes: [] }));
    const dump = s.logistics!.dumps.find((x) => x.hex === "C0101")!;
    expect(dump.stores).toBe(100 + 150);
    expect(s.logistics!.atSea![0]!.cargo.stores).toBe(850);
  });

  it("say what a port can still unload in a Game-Turn, the queue going first", () => {
    const c = shippingContent();
    let s = createGame(c, 1, { logistics: true }).state;
    expect(portWeek(c, s, "axis", "C0101", 1)).toEqual({ held: true, stage: 150, week: 450, waiting: 0, room: 450 });
    s = ok(apply(c, s, { type: "PlanNavalConvoys", side: "axis", lanes: [{ lane: 1, cargo: { ammo: 0, fuel: 0, stores: 500, water: 0 } }] }));
    // 150 tons are ashore; the next two Stages land 300 of the 350 left, before the coming Game-Turn's ships arrive.
    expect(portWeek(c, s, "axis", "C0101", 2)).toEqual({ held: true, stage: 150, week: 450, waiting: 50, room: 400 });
    // Ships for a port the enemy holds never sail (56.15).
    expect(portWeek(c, { ...s, control: { ...s.control, C0101: "commonwealth" } }, "axis", "C0101", 2)).toMatchObject({ held: false, room: 0 });
  });

  it("refuse plans heavier than the tonnage rolled", () => {
    const c = shippingContent();
    const s = createGame(c, 1, { logistics: true }).state;
    expect(apply(c, s, { type: "PlanNavalConvoys", side: "axis", lanes: [{ lane: 1, cargo: { ammo: 400, fuel: 0, stores: 0, water: 0 } }] }).ok).toBe(false);
  });
});
