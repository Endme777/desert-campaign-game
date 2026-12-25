import { describe, expect, it } from "vitest";
import type { AirSetup, Command, GameContent, GameEvent, GameState } from "../src/index.js";
import { ammoAvailable, apply, baseHas, baseSupplies, convoyLoss, createGame, planesToCarry, truckCost } from "../src/index.js";
import { baseTake, hitSupplyUnits, losePoints, parkTrucks, pointsAt } from "../src/airsupply.js";
import { airAvailable, airMissionError, maintainAircraft } from "../src/air.js";
import { begin } from "../src/draft.js";
import { infantry, testContent } from "./fixture.js";

const bombers: AirSetup["squadrons"][number] = { id: "ax-b", side: "axis", nation: "italian", hex: "C0101", planes: [{ type: "demo-bomber", count: 8, ready: 2 }] };
const fighters: AirSetup["squadrons"][number] = { id: "ax-f", side: "axis", nation: "italian", hex: "C0101", planes: [{ type: "demo-fighter", count: 8, ready: 2 }], pilots: [2] };
const scouts: AirSetup["squadrons"][number] = { id: "cw-s", side: "commonwealth", nation: "commonwealth", hex: "C1010", planes: [{ type: "demo-scout", count: 6, ready: 6 }] };

type Supply = GameContent["scenario"]["supply"];
const STOCK: Supply = [
  { side: "axis", hex: "C0101", ammo: 20, fuel: 20 },
  { side: "axis", hex: "C0102", ammo: 40, fuel: 180, air: true, depot: true },
  { side: "commonwealth", hex: "C1010", ammo: 5, fuel: 10 },
];

function content(supply: Supply = STOCK, squadrons = [bombers, fighters, scouts]): GameContent {
  const c = testContent([infantry("a1", "axis", "C0102"), infantry("c1", "commonwealth", "C0909")], { supply });
  return {
    ...c,
    rules: { ...c.rules, weather: undefined },
    scenario: {
      ...c.scenario,
      lastTurn: 4,
      logistics: { dumps: [], convoys: [] },
      air: { facilities: [{ hex: "C0101", kind: "airfield" }, { hex: "C1010", kind: "airfield" }, { hex: "C1006", kind: "airfield" }], squadrons },
    },
  };
}
const game = (c: GameContent) => createGame(c, 3, { air: true }).state;
const depot = (s: GameState) => Object.values(s.supply).find((x) => x.side === "axis" && x.fuel > 100)!;

function run(c: GameContent, s: GameState, cmd: Command): { state: GameState; events: readonly GameEvent[] } {
  const r = apply(c, s, cmd);
  if (!r.ok) throw new Error(`${cmd.type}: ${r.error}`);
  return r;
}
function pass(s: GameState): Command {
  const p = s.pending;
  switch (p.kind) {
    case "initiative":
      return { type: "ChooseOrder", side: p.side, goFirst: true };
    case "movement":
      return { type: "EndPhase", side: p.side };
    case "combat":
      return { type: "SubmitCombat", side: p.side, assaults: [], barrages: [] };
    case "patrol":
      return { type: "SubmitPatrols", side: p.side, patrols: [] };
    case "reserveRelease":
      return { type: "ReleaseReserves", side: p.side, units: [] };
    case "airMissions":
      return { type: "AssignAirMissions", side: p.side, missions: [] };
    case "question":
      return { type: "Answer", side: p.side, answer: p.question.suggested };
    default:
      throw new Error(p.kind);
  }
}

describe("the Air Game with the simple supply rules (47)", () => {
  it("needs no dumps and trucks, and places its own supply units only when the planes fly (47.0)", () => {
    const c = content();
    expect(airAvailable(c, false)).toBe(true);
    expect(Object.keys(game(c).supply)).toHaveLength(3);
    expect(Object.keys(createGame(c, 3).state.supply)).toHaveLength(2);
    const old = { ...c, rules: { ...c.rules, supply: { ...c.rules.supply, airGame: undefined } } } as unknown as GameContent;
    expect(airAvailable(old, false)).toBe(false);
    expect(airAvailable(old, true)).toBe(true);
  });

  it("keeps depots for the squadrons until little fuel is left (47.14)", () => {
    const c = content();
    const s = game(c);
    // The infantry stands on the depot and still finds only the ordinary unit's ammunition.
    expect(ammoAvailable(c, s, s.units["a1"]!)).toBe(20);
    expect(baseSupplies(c, s, "axis", "C0101")).toMatchObject([{ depot: true }, { ammo: 20 }]);
    const d = begin(c, s);
    baseTake(d, "axis", "C0101", "fuel", 129);
    expect(depot(d.s as GameState) === undefined || depot(d.s as GameState).depot).toBe(true);
    baseTake(d, "axis", "C0101", "fuel", 1);
    const after = d.s as GameState;
    const left = Object.values(after.supply).find((x) => x.ammo === 40)!;
    expect(left.fuel).toBe(50);
    expect(left.depot).toBeUndefined();
    expect(ammoAvailable(c, after, after.units["a1"]!)).toBe(60);
  });

  it("refits a squadron whole for a few points, fighters without ammunition (47.22, 47.23)", () => {
    const c = content();
    const d = begin(c, game(c));
    d.s.clock = { ...d.s.clock, stage: 2 };
    maintainAircraft(d);
    const x = Object.values(d.s.supply).find((y) => y.side === "axis" && y.fuel > 100)!;
    expect([x.ammo, x.fuel]).toEqual([39, 177]);
    expect(d.events.filter((e) => e.type === "AirRefit" && e.refitted > 0).length).toBe(2);
  });

  it("leaves the planes out of order when nothing is in reach, but not at a base supplied from outside (47.12)", () => {
    const c = content([{ side: "commonwealth", hex: "C1010", ammo: 5, fuel: 10 }]);
    const s = game(c);
    expect(baseHas(c, s, "axis", "C0101", "fuel", 1)).toBe(false);
    const d = begin(c, s);
    maintainAircraft(d);
    expect(d.events.find((e) => e.type === "AirRefit" && e.side === "axis")).toMatchObject({ refitted: 0, short: "no fuel or ammunition in reach" });
    const rich: GameContent = { ...c, scenario: { ...c.scenario, air: { ...c.scenario.air!, facilities: c.scenario.air!.facilities.map((f) => (f.hex === "C0101" ? { ...f, supplied: true } : f)) } } };
    expect(baseSupplies(rich, game(rich), "axis", "C0101")).toBe("unlimited");
  });

  it("flies a supply unit with enough transports together, a full one with more (47.35)", () => {
    const c = content();
    const s = game(c);
    const own = Object.values(s.supply).find((x) => x.side === "commonwealth")!;
    expect(planesToCarry(c, own)).toBe(5);
    expect(planesToCarry(c, { ...own, ammo: 6 })).toBe(10);
    expect(planesToCarry(c, { ...own, dummy: true })).toBe(4);
    expect(planesToCarry(c, depot(s))).toBeNull();
    const m = { squadronId: "cw-s", type: "demo-scout", planes: 5, kind: "transport" as const, target: "C1006", supplyId: own.id };
    // Flown for real, it is there after the phase.
    let t = s;
    const events: GameEvent[] = [];
    for (let i = 0; i < 60 && !events.some((e) => e.type === "AirLift"); i++) {
      if (t.pending.kind === "airMissions" && t.pending.side === "commonwealth") {
        expect(airMissionError(c, t, "commonwealth", [m])).toBeNull();
        expect(airMissionError(c, t, "commonwealth", [{ ...m, planes: 4 }])).toMatch(/5 transport planes/);
        const { supplyId: _own, ...rest } = m;
        expect(airMissionError(c, t, "commonwealth", [{ ...rest, cargo: { ammo: 1, fuel: 0, stores: 0, water: 0 } }])).toMatch(/47.35/);
      }
      const cmd: Command = t.pending.kind === "airMissions" && t.pending.side === "commonwealth" ? { type: "AssignAirMissions", side: "commonwealth", missions: [m] } : pass(t);
      const r = run(c, t, cmd);
      events.push(...r.events);
      t = r.state;
    }
    expect(t.supply[own.id]!.hex).toBe("C1006");
  });

  it("lets bombs find the trucks of supply units that moved, and what lies there (47.51)", () => {
    const c = content();
    const d = begin(c, game(c));
    const own = Object.values(d.s.supply).find((x) => x.side === "commonwealth")!;
    expect(pointsAt(d.s as GameState, "commonwealth", "C1010")).toBe(0);
    own.moved = true;
    parkTrucks(d);
    const cost = truckCost(c, own);
    expect(pointsAt(d.s as GameState, "commonwealth", "C1010")).toBe(cost);
    d.s.motorization = { ...d.s.motorization!, commonwealth: 100 };
    expect(losePoints(d, "commonwealth", "C1010", 3)).toBe(3);
    expect(d.s.motorization.commonwealth).toBe(97);
    expect(pointsAt(d.s as GameState, "commonwealth", "C1010")).toBe(cost - 3);
    hitSupplyUnits(d, "commonwealth", "C1010", 50);
    expect(d.s.supply[own.id]).toMatchObject({ ammo: 2.5, fuel: 5 });
  });

  it("loses depots of a convoy only to heavy bombing, after the other units (47.65)", () => {
    const load = { units: 2, depots: 2, points: 20 };
    expect(convoyLoss(load, 0)).toEqual({ units: 0, depots: 0, points: 0 });
    expect(convoyLoss(load, 10)).toEqual({ units: 0, depots: 0, points: 2 });
    expect(convoyLoss(load, 20)).toEqual({ units: 1, depots: 0, points: 4 });
    expect(convoyLoss(load, 30)).toEqual({ units: 1, depots: 0, points: 6 });
    expect(convoyLoss(load, 100)).toEqual({ units: 2, depots: 2, points: 20 });
  });

  it("plays on through the Game-Turns with depots arriving (47.41, 47.42)", () => {
    const base = content();
    const c: GameContent = { ...base, scenario: { ...base.scenario, supplySources: { axis: ["C0101"], commonwealth: ["C1010"] } } };
    let s = game(c);
    const events: GameEvent[] = [];
    for (let i = 0; i < 900 && s.pending.kind !== "gameOver"; i++) {
      const r = run(c, s, pass(s));
      s = r.state;
      events.push(...r.events);
    }
    expect(s.pending.kind).toBe("gameOver");
    const planned = events.filter((e) => e.type === "SupplyPlanned");
    for (const e of planned) if (e.side === "axis") expect(e.depots ?? 0).toBe(e.count);
    expect(planned.some((e) => (e.depots ?? 0) > 0)).toBe(true);
    expect(events.some((e) => e.type === "SupplyArrived" && e.depot)).toBe(true);
  });
});
