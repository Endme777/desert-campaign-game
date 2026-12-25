import { describe, expect, it } from "vitest";
import type { Command, GameContent, GameEvent, GameState } from "../src/index.js";
import { ammoAvailable, apply, createGame, freePoints, laneLoss, pool, startKit } from "../src/index.js";
import { infantry, tanks, testContent } from "./fixture.js";

const SUPPLY: GameContent["scenario"]["supply"] = [
  { side: "axis", hex: "C0502", ammo: 30, fuel: 40 },
  { side: "axis", hex: "C0502", ammo: 5, fuel: 5 },
  { side: "commonwealth", hex: "C1003", ammo: 40, fuel: 50 },
];

function game(units: Parameters<typeof testContent>[0], scenario: Partial<GameContent["scenario"]> = {}, supply = SUPPLY, rules: Partial<GameContent["rules"]["supply"]> = {}) {
  const base = testContent(units, { supply });
  const c: GameContent = { ...base, rules: { ...base.rules, supply: { ...base.rules.supply, ...rules } }, scenario: { ...base.scenario, lastTurn: 8, ...scenario } };
  return { c, s: createGame(c, 3).state };
}

/** A command that has to work. */
function run(c: GameContent, s: GameState, cmd: Command): { state: GameState; events: readonly GameEvent[] } {
  const r = apply(c, s, cmd);
  if (!r.ok) throw new Error(`${cmd.type}: ${r.error}`);
  return r;
}
const start = (c: GameContent, s: GameState) => run(c, s, { type: "ChooseOrder", side: (s.pending as { side: "axis" }).side, goFirst: true }).state;
const pass = (s: GameState): Command => {
  const p = s.pending;
  if (p.kind === "initiative") return { type: "ChooseOrder", side: p.side, goFirst: true };
  if (p.kind === "movement") return { type: "EndPhase", side: p.side };
  if (p.kind === "combat") return { type: "SubmitCombat", side: p.side, assaults: [], barrages: [] };
  if (p.kind === "patrol") return { type: "SubmitPatrols", side: p.side, patrols: [] };
  if (p.kind === "reserveRelease") return { type: "ReleaseReserves", side: p.side, units: [] };
  if (p.kind === "question") return { type: "Answer", side: p.side, answer: p.question.suggested };
  if (p.kind === "retreatBeforeAssault") return { type: "RetreatBeforeAssault", side: p.side, units: [] };
  throw new Error(p.kind);
};
function until(c: GameContent, s: GameState, turn: number) {
  const events: GameEvent[] = [];
  for (let i = 0; i < 900 && s.clock.turn < turn; i++) {
    const r = run(c, s, pass(s));
    s = r.state;
    events.push(...r.events);
  }
  return { s, events };
}
const units = [infantry("a1", "axis", "C0502"), tanks("a2", "axis", "C0502"), infantry("c1", "commonwealth", "C0909")];

describe("orders for supply units (32.15, 32.17, 32.33, 32.5)", () => {
  it("drives a supply unit to its hex and keeps another where it is", () => {
    const { c, s: s0 } = game(units);
    let s = start(c, s0);
    s = run(c, s, { type: "OrderSupply", side: "axis", supplyId: "sup-ax-1", order: { to: "C0508" } }).state;
    s = run(c, s, { type: "OrderSupply", side: "axis", supplyId: "sup-ax-2", order: { to: null } }).state;
    s = until(c, s, 2).s;
    expect(s.supply["sup-ax-1"]!.hex).toBe("C0508");
    expect(s.supply["sup-ax-2"]!.hex).toBe("C0502");
    expect(s.supply["sup-ax-1"]!.fuel).toBeLessThan(40);
  });

  it("takes a supply unit along with the unit it drives with", () => {
    const { c, s: s0 } = game(units);
    let s = start(c, s0);
    s = run(c, s, { type: "OrderSupply", side: "axis", supplyId: "sup-ax-1", order: { with: "a2" } }).state;
    s = run(c, s, { type: "MoveUnit", side: "axis", unitId: "a2", to: "C0504" }).state;
    expect(s.supply["sup-ax-1"]).toMatchObject({ hex: "C0504", moved: true });
    expect(freePoints(c, s, "axis")).toBe(pool(c, s, "axis") - c.rules.supply.truckCost);
    expect(s.supply["sup-ax-2"]!.hex).toBe("C0502");
  });

  it("shifts points between supply units in one hex, within what one holds", () => {
    const { c, s: s0 } = game(units);
    let s = start(c, s0);
    expect(apply(c, s, { type: "ShiftSupply", side: "axis", from: "sup-ax-2", to: "sup-ax-1", ammo: 5, fuel: 200 }).ok).toBe(false);
    const had = s.supply["sup-ax-1"]!.fuel;
    const { fuel } = s.supply["sup-ax-2"]!;
    s = run(c, s, { type: "ShiftSupply", side: "axis", from: "sup-ax-2", to: "sup-ax-1", ammo: 5, fuel }).state;
    expect(s.supply["sup-ax-1"]).toMatchObject({ ammo: 35, fuel: had + fuel });
    expect(s.supply["sup-ax-2"]).toBeUndefined();
  });

  it("draws last on what the owner saves for last", () => {
    const { c, s: s0 } = game(units);
    let s = start(c, s0);
    s = run(c, s, { type: "OrderSupply", side: "axis", supplyId: "sup-ax-1", use: "last" }).state;
    const [first, second] = [s.supply["sup-ax-1"]!.fuel, s.supply["sup-ax-2"]!.fuel];
    s = run(c, s, { type: "MoveUnit", side: "axis", unitId: "a2", to: "C0504" }).state;
    expect(s.supply["sup-ax-1"]!.fuel).toBe(first);
    expect(s.supply["sup-ax-2"]!.fuel).toBeLessThan(second);
  });

  it("tries to destroy the supply units in a hex once per segment, for half the CPA of the units there", () => {
    const { c, s: s0 } = game(units);
    let s = start(c, s0);
    const r = run(c, s, { type: "DestroySupply", side: "axis", hex: "C0502" });
    s = r.state;
    const tries = r.events.filter((e) => e.type === "SupplyBlown");
    expect(tries).toHaveLength(2);
    expect(Object.values(s.supply).filter((x) => x.side === "axis")).toHaveLength(tries.filter((e) => e.type === "SupplyBlown" && !e.destroyed).length);
    expect(s.units["a1"]!.cpSpent).toBeGreaterThan(0);
    expect(apply(c, s, { type: "DestroySupply", side: "axis", hex: "C0502" }).ok).toBe(false);
  });

  it("gives motorization points to those who ride, and takes them back", () => {
    const { c, s: s0 } = game(units);
    let s = start(c, s0);
    expect(apply(c, s, { type: "MotorizeUnit", side: "axis", unitId: "a2", points: 1 }).ok).toBe(false);
    expect(apply(c, s, { type: "MotorizeUnit", side: "axis", unitId: "a1", points: 7 }).ok).toBe(false);
    s = run(c, s, { type: "MotorizeUnit", side: "axis", unitId: "a1", points: 6 }).state;
    expect(pool(c, s, "axis")).toBe(94);
    s = run(c, s, { type: "MotorizeUnit", side: "axis", unitId: "a1", points: -2 }).state;
    expect(s.units["a1"]!.trucks.medium).toBe(4);
    expect(pool(c, s, "axis")).toBe(96);
  });

  it("lets a supply unit drive off when an enemy comes up to it (32.58)", () => {
    const { c, s: s0 } = game([infantry("a1", "axis", "C0106"), tanks("c1", "commonwealth", "C0506")]);
    let s: GameState = { ...s0, asks: { axis: ["supply"] } };
    s = run(c, s, { type: "ChooseOrder", side: (s.pending as { side: "axis" }).side, goFirst: false }).state;
    s = run(c, s, { type: "MoveUnit", side: "commonwealth", unitId: "c1", to: "C0503" }).state;
    if (s.pending.kind !== "question" || s.pending.question.ask !== "pick") throw new Error("not asked");
    const q = s.pending.question;
    expect(q.about).toBe("supplyFlees");
    s = run(c, s, { type: "Answer", side: "axis", answer: { ask: "pick", pick: 1 } }).state;
    expect(Object.values(s.supply).some((x) => x.hex === q.options[1]!.hex)).toBe(true);
  });
});

describe("trucks that start loaded (59.66)", () => {
  const riders = { ...infantry("a1", "axis", "C0110", 4), trucks: { light: 0, medium: 10, heavy: 0 } };
  it("load the spare trucks, share them with neighbors and use them up first", () => {
    const { c, s } = game([riders, infantry("a3", "axis", "C0110"), infantry("c1", "commonwealth", "C0909")], {}, [{ side: "commonwealth", hex: "C1003", ammo: 40, fuel: 50 }], { startLoaded: true });
    expect(startKit(c, { ...s.units["a1"]!, trucks: riders.trucks })).toEqual({ ammo: 6, fuel: 0 });
    expect(s.units["a1"]!.kit!.ammo + s.units["a3"]!.kit!.ammo).toBe(6);
    expect(s.units["a3"]!.trucks.medium).toBe(3);
    expect(ammoAvailable(c, s, s.units["a3"]!)).toBe(3);
  });
});

describe("supply planned ahead (32.43) and Axis convoys (32.6)", () => {
  const lanes = [
    { id: 2, name: "Far", port: "far", bombing: [] },
    { id: 6, name: "Near", port: "C0103", bombing: [] },
  ];
  const sea = {
    supplySources: { axis: ["C0103"], commonwealth: ["C1003"] },
    logistics: {
      dumps: [],
      convoys: [],
      lanes,
      rear: { side: "axis", hex: "C0103", trucks: { light: 0, medium: 0, heavy: 0 }, ships: [], stations: [{ id: "far", name: "Far", stock: { ammo: 0, fuel: 0, stores: 0, water: 0 }, truckStages: 2, shipStages: 1 }] },
    } as unknown as GameContent["scenario"]["logistics"],
  };

  it("rolls two Game-Turns ahead for the Axis and four for the Commonwealth, and lands what was rolled", () => {
    const { c, s } = game(units, sea);
    const due = (side: string) => (s.supplyDue ?? []).filter((x) => x.side === side).map((x) => x.turn);
    expect(due("axis")).toEqual([2, 3]);
    expect(due("commonwealth")).toEqual([2, 3, 4, 5]);
    const units2 = (side: string) => s.supplyDue!.find((x) => x.side === side && x.turn === 2)!.units;
    const { events } = until(c, s, 2);
    const landed = (side: string) => events.reduce((n, e) => n + (e.type === "SupplyArrived" && e.side === side ? e.count : 0), 0);
    expect(landed("axis")).toBe(units2("axis"));
    expect(landed("commonwealth")).toBe(units2("commonwealth"));
  });

  it("asks the Axis for the lanes, keeps to their limits, and brings the far load up the road", () => {
    const { c, s: s0 } = game(units, sea);
    let s: GameState = { ...s0, asks: { axis: ["supply"] }, supplyDue: [{ side: "axis", turn: 2, units: 5, points: 10 }], supplyPlanned: { axis: 8, commonwealth: 8 } };
    s = run(c, s, { type: "ChooseOrder", side: "axis", goFirst: true }).state;
    if (s.pending.kind !== "question") throw new Error("not asked");
    expect(apply(c, s, { type: "Answer", side: "axis", answer: { ask: "lanes", load: [{ lane: 6, units: 4, points: 0 }], people: 6 } }).ok).toBe(false);
    s = run(c, s, { type: "Answer", side: "axis", answer: { ask: "lanes", load: [{ lane: 2, units: 3, points: 10 }], people: 6 } }).state;
    // Two found no place and wait for the next ships.
    expect(s.supplyDue).toContainEqual({ side: "axis", turn: 3, units: 2, points: 0 });
    const before = pool(c, s, "axis");
    s = until(c, s, 2).s;
    expect(pool(c, s, "axis")).toBe(before + 10);
    expect(s.supplyRoad).toEqual([{ side: "axis", hex: "C0103", units: 3, stages: 1 }]);
  });

  it("suggests a share by the road from the rear while vehicles stand at its end without fuel", () => {
    const suggestion = (hex: string) => {
      const { c, s: s0 } = game([tanks("a2", "axis", hex), infantry("c1", "commonwealth", "C0909")], sea, []);
      const s = run(c, { ...s0, asks: { axis: ["supply"] }, supplyDue: [{ side: "axis", turn: 2, units: 3, points: 0 }], supplyPlanned: { axis: 8, commonwealth: 8 } }, { type: "ChooseOrder", side: "axis", goFirst: true }).state;
      if (s.pending.kind !== "question") throw new Error("not asked");
      const q = s.pending.question;
      if (q.ask !== "lanes") throw new Error(q.ask);
      return Object.fromEntries(q.suggested.load.map((x) => [x.lane, x.units]));
    };
    expect(suggestion("C0502")).toEqual({ 2: 0, 6: 3 });
    expect(suggestion("C0103")).toEqual({ 2: 1, 6: 2 });
  });

  it("loses by the lane: small losses spare the supply units, larger ones take at least one (32.65)", () => {
    expect(laneLoss(3, 10, "units")).toBe(0);
    expect(laneLoss(3, 20, "units")).toBe(1);
    expect(laneLoss(20, 10, "points")).toBe(2);
    expect(laneLoss(5, 5, "people")).toBe(1);
    expect(laneLoss(0, 50, "units")).toBe(0);
  });
});
