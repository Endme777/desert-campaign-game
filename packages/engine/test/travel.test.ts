import { describe, expect, it } from "vitest";
import type { Command, GameContent, GameEvent, GameState, HexId, Side, TravelOrder, UnitSetup } from "../src/index.js";
import { airliftError, apply, coastersOf, constructionError, createGame, heldBy, railDestinations, travelError, viewFor } from "../src/index.js";
import { infantry, testContent } from "./fixture.js";

const NONE = { ammo: 0, fuel: 0, stores: 0, water: 0 };

function run(c: GameContent, s: GameState, cmd: Command): { state: GameState; events: readonly GameEvent[] } {
  const r = apply(c, s, cmd);
  if (!r.ok) throw new Error(r.error);
  return r;
}

/** Railroad along row 03 from C0301 to C0308, three ports along row 08, a rear off the map for the Axis ships. */
function content(units: UnitSetup[], over: Partial<GameContent["scenario"]> = {}): GameContent {
  const c = testContent([infantry("far", "axis", "C1001"), ...units], { supply: [] });
  return {
    ...c,
    map: {
      ...c.map,
      railroads: Array.from({ length: 7 }, (_, i) => [`C030${i + 1}`, `C030${i + 2}`] as [HexId, HexId]),
      places: [
        { name: "Village", hex: "C0802", kind: "village" },
        { name: "Other", hex: "C0806", kind: "village" },
      ],
    },
    rules: { ...c.rules, weather: undefined, travel: { ...c.rules.travel!, supplyPorts: ["C0802", "C0806"] }, logistics: { ...c.rules.logistics!, railTons: 500, monthStarts: [1, 3] } },
    scenario: {
      ...c.scenario,
      lastTurn: 4,
      railhead: { commonwealth: "C0301" },
      logistics: {
        dumps: [{ side: "commonwealth", hex: "C0307", fuel: 3000, stores: 800, water: 900 }],
        convoys: [],
        ports: [
          { hex: "C0802", name: "West", efficiency: 5, tons: 1000, people: { in: 1, out: 2 } },
          { hex: "C0806", name: "East", efficiency: 5, tons: 1000, people: { in: 2, out: 3 } },
          { hex: "C0809", name: "Small", efficiency: 1, tons: 100, people: { in: "one", out: 1 } },
        ],
      },
      ...over,
    },
  };
}

/** The side's own movement in the first Stage. */
function start(c: GameContent, side: Side = "commonwealth", logistics = false): GameState {
  const { state } = createGame(c, 1, { logistics });
  return run(c, { ...state, pending: { kind: "initiative", side } }, { type: "ChooseOrder", side, goFirst: true }).state;
}
/** Everything the rest of the phase does. */
function finish(c: GameContent, s: GameState): { state: GameState; events: GameEvent[] } {
  const side = s.clock.activeSide;
  const events: GameEvent[] = [];
  let cmd: Command | null = { type: "EndPhase", side };
  while (cmd) {
    const r = run(c, s, cmd);
    s = r.state;
    events.push(...r.events);
    const p: GameState["pending"] = s.pending;
    cmd = p.kind === "convoys" && p.side === side ? { type: "MoveConvoys", side, orders: [] } : p.kind === "patrol" && p.side === side ? { type: "SubmitPatrols", side, patrols: [] } : null;
  }
  return { state: s, events };
}
/** On to the side's movement in the next Stage. */
function nextStage(c: GameContent, s: GameState, side: Side = "commonwealth"): { state: GameState; events: GameEvent[] } {
  const from = `${s.clock.turn}.${s.clock.stage}`;
  const events: GameEvent[] = [];
  for (let i = 0; i < 20; i++) {
    const p = s.pending;
    if (p.kind === "movement" && p.side === side && `${s.clock.turn}.${s.clock.stage}` !== from) return { state: s, events };
    if (p.kind === "initiative") s = run(c, s, { type: "ChooseOrder", side: p.side, goFirst: p.side === side }).state;
    else {
      const r = finish(c, s);
      s = r.state;
      events.push(...r.events);
    }
  }
  throw new Error("no next Stage");
}
const rail = (to: HexId, ...units: string[]): TravelOrder => ({ side: "commonwealth", by: "rail", to, units });
const order = (c: GameContent, s: GameState, o: TravelOrder) => run(c, s, { type: "OrderTravel", side: o.side, order: o }).state;

describe("rail movement (8.7)", () => {
  it("takes units along the line after the convoys, for no CP, within the limit in each direction", () => {
    const c = content([infantry("a", "commonwealth", "C0308"), infantry("b", "commonwealth", "C0308"), infantry("d", "commonwealth", "C0308"), infantry("e", "commonwealth", "C0308"), infantry("w", "commonwealth", "C0302")]);
    let s = order(c, start(c), rail("C0304", "a", "b"));
    s = order(c, s, rail("C0305", "d"));
    expect(travelError(c, s, "commonwealth", rail("C0307", "e"))).toMatch(/3 Stacking Points/);
    // Getting on where the others have got off is another matter, and so is the other direction.
    expect(travelError(c, s, "commonwealth", rail("C0301", "w"))).toBeNull();
    s = order(c, s, rail("C0306", "w"));
    const { state, events } = finish(c, s);
    expect([state.units.a!.hex, state.units.b!.hex, state.units.d!.hex, state.units.w!.hex]).toEqual(["C0304", "C0304", "C0305", "C0306"]);
    expect(state.units.a!.cpSpent).toBe(0);
    expect(events.filter((e) => e.type === "Travelled")).toHaveLength(3);
    expect(state.travel).toBeUndefined();
  });

  it("leaves behind who has moved, and lets an order be taken back", () => {
    const c = content([infantry("a", "commonwealth", "C0308"), infantry("b", "commonwealth", "C0308")]);
    let s = order(c, order(c, start(c), rail("C0304", "a")), rail("C0305", "b"));
    s = run(c, s, { type: "CancelTravel", side: "commonwealth", index: 1 }).state;
    expect(s.travel).toHaveLength(1);
    s = run(c, s, { type: "MoveUnit", side: "commonwealth", unitId: "a", to: "C0408" }).state;
    const { state, events } = finish(c, s);
    expect(state.units.a!.hex).toBe("C0408");
    expect(events.find((e) => e.type === "TravelFailed")).toMatchObject({ reason: expect.stringMatching(/already spent CP/) });
  });

  it("stops at destroyed track, at the enemy's zone of control, and east of an enemy on the line", () => {
    const c = content([infantry("a", "commonwealth", "C0308")]);
    const s = start(c);
    expect(railDestinations(c, s, "commonwealth", "C0308")).toHaveLength(7);
    expect(railDestinations(c, { ...s, works: { railsCut: ["C0304"] } }, "commonwealth", "C0308")).toEqual(["C0305", "C0306", "C0307"]);
    const near = start(content([infantry("a", "commonwealth", "C0308"), infantry("x", "axis", "C0403", 12)]));
    expect(railDestinations(c, near, "commonwealth", "C0308").every((h) => h >= "C0304")).toBe(true);
    const on = start(content([infantry("a", "commonwealth", "C0301"), infantry("x", "axis", "C0305", 1)]));
    expect(railDestinations(c, on, "commonwealth", "C0301")).toEqual([]);
  });

  it("is Commonwealth only and hidden from the enemy", () => {
    const c = content([infantry("a", "commonwealth", "C0308"), infantry("x", "axis", "C0301")]);
    const s = start(c);
    expect(travelError(c, start(c, "axis"), "axis", { side: "axis", by: "rail", to: "C0304", units: ["x"] })).toMatch(/no rolling stock/);
    expect(viewFor(order(content([infantry("a", "commonwealth", "C0308")]), start(content([infantry("a", "commonwealth", "C0308")])), rail("C0304", "a")), "axis").state.travel).toEqual([]);
    expect(s.travel).toBeUndefined();
  });
});

describe("the railroad in the Logistics Game (54.3)", () => {
  const cargo = (kind: "fuel" | "stores" | "water", amount: number, to: HexId = "C0303"): TravelOrder => ({ side: "commonwealth", by: "rail", to, from: "C0307", cargo: { ...NONE, [kind]: amount } });

  it("carries one kind of supply up to its tonnage, or troops, in a direction", () => {
    const c = content([infantry("a", "commonwealth", "C0308")]);
    let s = start(c, "commonwealth", true);
    expect(travelError(c, s, "commonwealth", cargo("stores", 700))).toMatch(/railroad carries 500/);
    expect(travelError(c, s, "commonwealth", cargo("water", 10))).toMatch(/no water/);
    expect(travelError(c, s, "commonwealth", { ...cargo("stores", 100), cargo: { ...NONE, stores: 50, fuel: 50 } })).toMatch(/one kind/);
    s = order(c, s, cargo("stores", 300));
    expect(travelError(c, s, "commonwealth", rail("C0304", "a"))).toMatch(/carries supplies/);
    const { state } = finish(c, s);
    expect(state.logistics!.dumps.find((x) => x.hex === "C0303")!.stores).toBe(300);
  });

  it("rests one Stage a month: the first without an order, or the last", () => {
    const c = content([infantry("a", "commonwealth", "C0308")]);
    let s = start(c, "commonwealth", true);
    const idle = finish(c, s);
    expect(idle.events.some((e) => e.type === "RailRested")).toBe(true);
    expect(idle.state.logistics!.railRested).toEqual({ commonwealth: 1 });
    s = order(c, s, cargo("stores", 100));
    const busy = finish(c, s);
    expect(busy.events.some((e) => e.type === "RailRested")).toBe(false);
    const last = { ...s, travel: undefined, clock: { ...s.clock, turn: 2, stage: c.rules.stagesPerTurn } };
    expect(travelError(c, last, "commonwealth", cargo("stores", 100))).toMatch(/last Stage of the month/);
  });
});

describe("the Axis on the enemy's railroad (54.4)", () => {
  const units = [infantry("x", "axis", "C0301")];
  const axis = (c: GameContent) => {
    const s = start(c, "axis", true);
    return { ...s, works: { railHeld: ["C0301", "C0302", "C0303", "C0304"] } } as GameState;
  };
  const withDump = () => {
    const c = content(units);
    return { ...c, scenario: { ...c.scenario, logistics: { ...c.scenario.logistics!, dumps: [{ side: "axis" as const, hex: "C0302", stores: 700, fuel: 300 }] } } };
  };

  it("takes the hexes its troops cross, and needs rolling stock on enough of them", () => {
    const c = withDump();
    let s = start(c, "axis", true);
    s = run(c, s, { type: "MoveUnit", side: "axis", unitId: "x", to: "C0303" }).state;
    expect(s.works!.railHeld).toEqual(["C0301", "C0302", "C0303"]);
    expect(apply(c, s, { type: "BringRollingStock", side: "axis", hex: "C0302" })).toMatchObject({ ok: false, error: expect.stringMatching(/4 hexes/) });
    s = axis(c);
    s = run(c, s, { type: "BringRollingStock", side: "axis", hex: "C0302" }).state;
    expect(s.logistics!.rollingTons).toBe(200);
    const load: TravelOrder = { side: "axis", by: "rail", to: "C0304", from: "C0302", cargo: { ...NONE, stores: 200 } };
    expect(travelError(c, s, "axis", load)).toBeNull();
    expect(travelError(c, s, "axis", { ...load, to: "C0305" })).toMatch(/No train/);
    // Half a Stacking Point is not enough for a battalion; twice the stock is.
    expect(travelError(c, s, "axis", { side: "axis", by: "rail", to: "C0304", units: ["x"] })).toMatch(/0.5 Stacking Points/);
    s = run(c, s, { type: "BringRollingStock", side: "axis", hex: "C0302" }).state;
    expect(travelError(c, s, "axis", { side: "axis", by: "rail", to: "C0304", units: ["x"] })).toBeNull();
  });

  it("loses the rolling stock with the line, and may mend what it holds", () => {
    const c = content([...units, infantry("cw", "commonwealth", "C0305"), { id: "e", name: "e", side: "axis", size: "company", hex: "C0202", morale: 0, elements: [{ type: "sappers", toe: 2 }] }]);
    const s = { ...axis(c), works: { railHeld: ["C0302", "C0303", "C0304", "C0305"], railsCut: ["C0303"] } } as GameState;
    expect(constructionError(c, { ...s, units: { ...s.units, e: { ...s.units.e!, hex: "C0302" } } }, "axis", "railRepair", ["e"])).toMatch(/stores/);
    const mine = { ...s, units: Object.fromEntries(Object.entries(s.units).filter(([id]) => id !== "x")), logistics: { ...s.logistics!, rollingTons: 200 }, pending: { kind: "movement", side: "commonwealth", movableUnits: [] }, clock: { ...s.clock, activeSide: "commonwealth" } } as GameState;
    const r = run(c, mine, { type: "MoveUnit", side: "commonwealth", unitId: "cw", to: "C0304" });
    expect(r.state.works!.railHeld).toEqual(["C0302", "C0303"]);
    expect(r.state.logistics!.rollingTons).toBe(0);
    expect(r.events.some((e) => e.type === "RollingStockLost")).toBe(true);
  });
});

describe("troops and supply units by sea (30.5, 32.35, 32.36)", () => {
  const sea = (to: HexId, ...units: string[]): TravelOrder => ({ side: "commonwealth", by: "sea", to, units });

  it("go between two ports, one shipment each, within the smaller capacity, and land with their CPA spent", () => {
    const c = content([infantry("a", "commonwealth", "C0806"), infantry("b", "commonwealth", "C0806"), infantry("w", "commonwealth", "C0802")]);
    let s = start(c);
    expect(travelError(c, s, "commonwealth", sea("C0802", "a", "b"))).toMatch(/1 Stacking Points at most/);
    expect(travelError(c, s, "commonwealth", sea("C0809", "a"))).toMatch(/only one unit of no Stacking Points/);
    s = order(c, s, sea("C0802", "a"));
    expect(travelError(c, s, "commonwealth", sea("C0806", "w"))).toMatch(/One shipment a Stage/);
    const { state } = finish(c, s);
    expect(state.units.a).toMatchObject({ hex: "C0802" });
    expect(state.units.a!.cpSpent).toBeGreaterThan(0);
    expect(travelError(c, start(c, "axis"), "axis", { side: "axis", by: "sea", to: "C0802", units: ["far"] })).toMatch(/not a port|Only the Commonwealth/);
  });

  it("need a port at two thirds of its level or better", () => {
    const c = content([infantry("a", "commonwealth", "C0806")]);
    const s = start(c, "commonwealth", true);
    const blocked = (n: number) => ({ ...s, logistics: { ...s.logistics!, ports: { ...s.logistics!.ports, C0802: { blocked: n, used: 0 } } } }) as GameState;
    expect(travelError(c, blocked(2), "commonwealth", sea("C0802", "a"))).toBeNull();
    expect(travelError(c, blocked(3), "commonwealth", sea("C0802", "a"))).toMatch(/take in no troops/);
  });

  it("ship one supply unit a Stage between the named ports", () => {
    const c = content([infantry("a", "commonwealth", "C0101")], { supply: [{ side: "commonwealth", hex: "C0806", ammo: 5, fuel: 20, count: 2 }] });
    let s = start(c);
    const [one, two] = Object.keys(s.supply);
    s = order(c, s, { side: "commonwealth", by: "sea", to: "C0802", supply: [one!] });
    expect(travelError(c, s, "commonwealth", { side: "commonwealth", by: "sea", to: "C0802", supply: [two!] })).not.toBeNull();
  });
});

describe("supply units by air (32.37)", () => {
  it("fly once a Game-Turn between villages, for fuel, to a formation of the side's, away from the enemy", () => {
    const brigade = { ...infantry("bde", "commonwealth", "C0802"), size: "brigade" as const };
    const division = { ...infantry("div", "commonwealth", "C0801"), size: "division" as const };
    const c = content([brigade, division], { supply: [{ side: "commonwealth", hex: "C0806", ammo: 5, fuel: 20, count: 2 }] });
    let s = start(c);
    const [one, two] = Object.keys(s.supply);
    expect(airliftError(c, s, "commonwealth", one!, "C0804")).toMatch(/villages/);
    s = run(c, s, { type: "FlySupply", side: "commonwealth", supplyId: one!, to: "C0802" }).state;
    expect(s.supply[one!]).toMatchObject({ hex: "C0802", flown: true });
    expect(s.supply[two!]!.fuel).toBe(10);
    expect(airliftError(c, s, "commonwealth", two!, "C0802")).toMatch(/One supply unit/);
    expect(finish(c, s).state.supply[one!]!.hex).toBe("C0802");
  });
});

describe("Axis coastal ships (56.3)", () => {
  const rear = { side: "axis" as const, hex: "C0101", shipHex: "C0802", trucks: { light: 0, medium: 0, heavy: 0 }, ships: [200], stations: [{ id: "base", name: "Base", stock: { ammo: 0, fuel: 0, stores: 900, water: 0 }, truckStages: 2, shipStages: 1, port: { efficiency: 5, tons: 5000 } }] };
  const c = (() => {
    const x = content([infantry("p", "axis", "C0802")]);
    return { ...x, scenario: { ...x.scenario, logistics: { ...x.scenario.logistics!, rear } } };
  })();

  it("ply by themselves, one kind a voyage, or carry what they are told where they are told", () => {
    let s = start(c, "axis", true);
    expect(coastersOf(c, s)).toEqual([{ id: "A", tons: 200, at: "base" }]);
    const auto = finish(c, s).state;
    expect(auto.logistics!.dumps.find((x) => x.hex === "C0802")?.stores).toBe(200);
    expect(apply(c, s, { type: "OrderCoaster", side: "axis", shipId: "A", to: "C0806", load: { kind: "stores", amount: 250 } })).toMatchObject({ ok: false });
    s = run(c, s, { type: "OrderCoaster", side: "axis", shipId: "A", to: "C0806", load: { kind: "stores", amount: 150 } }).state;
    const first = nextStage(c, s, "axis").state;
    expect(first.logistics!.coasters![0]).toMatchObject({ at: "C0806", cargo: { kind: "stores", amount: 150 } });
    const second = finish(c, first).state;
    expect(second.logistics!.dumps.find((x) => x.hex === "C0806")?.stores).toBe(150);
    expect(second.logistics!.coasters![0]).toMatchObject({ at: "C0806", own: true });
  });
});

describe("trains and enemy replacement points (20.42)", () => {
  const pts = (type: string, hex: HexId) => ({ id: "rp1", side: "axis" as const, hex, type, toe: 2, unitId: null, trainingLeft: 0 });
  it("do not stop where points that defend themselves hold the hex", () => {
    const c = content([infantry("a", "commonwealth", "C0308")]);
    const s: GameState = { ...start(c), replacements: [pts("rifles", "C0305")] };
    expect(railDestinations(c, s, "commonwealth", "C0308")).not.toContain("C0305");
    expect(travelError(c, s, "commonwealth", rail("C0305", "a"))).not.toBeNull();
    // Nor do ships land in a port they hold.
    expect(heldBy(c, { ...s, replacements: [pts("rifles", "C0806")] }, "commonwealth", "C0806")).toBe(false);
    expect(heldBy(c, s, "commonwealth", "C0806")).toBe(true);
  });

  it("take points there that cannot defend themselves, as troops marching in would", () => {
    const base = content([infantry("a", "commonwealth", "C0308")]);
    const c: GameContent = { ...base, elementTypes: { ...base.elementTypes, "gun-crew": { ...base.elementTypes["field-gun"]!, id: "gun-crew", assaultOffense: 0, assaultDefense: 0 } } };
    let s: GameState = { ...start(c), replacements: [pts("gun-crew", "C0305")] };
    s = order(c, s, rail("C0305", "a"));
    const { state, events } = finish(c, s);
    expect(state.units.a!.hex).toBe("C0305");
    expect(state.replacements.filter((r) => r.hex === "C0305" && r.side === "axis")).toEqual([]);
    expect(events.some((e) => e.type === "ReplacementsLost")).toBe(true);
  });
});
