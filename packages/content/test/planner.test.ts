import { describe, expect, it } from "vitest";
import type { GameContent, GameState, ReplacementPoints, Supplies, UnitSetup, VictoryPoints } from "@desert/engine";
import { apply, createGame, diversionClosed, divertible, fuelAvailable, fuelPerBlock, hexDistance, productionCities, viewFor } from "@desert/engine";
import { airfieldNeeds, campaignObjective, createAi, offensiveStock, planDivert, planSas, planSupplyOrders, productionCity, planAntiTankAddOn, planConvoys, planFormRaider, planProduction, planReserves, planSquadOrders, releaseReserves, trainingPlan, planTravel, planRaid, planRides, planSites, planUpgrade, raiderMoves, stockedForOffensive, strongEnoughToAttack } from "@desert/ai";
import { infantry, tanks, testContent } from "../../engine/test/fixture.js";
import type { BrokenDown } from "@desert/engine";
import { availableContent } from "../src/index.js";

/** Invented places: a rich one held in strength and a poorer one held by a single battalion. */
const VP: VictoryPoints = {
  name: "Points victory",
  locations: [
    { name: "Fortress", hexes: ["C0305"], points: { axis: 50, commonwealth: 40 } },
    { name: "Oasis", hexes: ["C0808"], points: { axis: 10, commonwealth: 10 } },
  ],
};

const unit = (id: string, side: UnitSetup["side"], hex: string, toe = 6): UnitSetup => ({
  id,
  name: id,
  side,
  size: "battalion",
  hex,
  morale: 0,
  elements: [{ type: "rifles", toe }],
});

function content(units: UnitSetup[]): GameContent {
  const c = testContent(units);
  return { ...c, scenario: { ...c.scenario, victoryPoints: VP } };
}

describe("the computer's campaign planning", () => {
  it("makes for the place it can take, not the richer one the enemy holds in strength", () => {
    const axisFortress = ["a1", "a2", "a3", "a4", "a5", "a6"].map((id, i) => unit(id, "axis", ["C0305", "C0204", "C0405", "C0306", "C0206", "C0404"][i]!));
    const c = content([...axisFortress, unit("a7", "axis", "C0808"), unit("c1", "commonwealth", "C0606"), unit("c2", "commonwealth", "C0607")]);
    const s = createGame(c, 1).state;
    expect(campaignObjective(c, s, "commonwealth")).toBe("C0808");
    expect(strongEnoughToAttack(c, s, "commonwealth")).toBe(false);
  });

  it("goes for the richer place when nothing much guards it, and attacks when clearly stronger", () => {
    const c = content([unit("a1", "axis", "C0305", 1), unit("a7", "axis", "C0808", 1), unit("c1", "commonwealth", "C0606"), unit("c2", "commonwealth", "C0607")]);
    const s = createGame(c, 1).state;
    expect(campaignObjective(c, s, "commonwealth")).toBe("C0305");
    expect(strongEnoughToAttack(c, s, "commonwealth")).toBe(true);
  });

  it("weighs the side's attack strength against the enemy's defence at the ratio asked", () => {
    const c = content([unit("a1", "axis", "C0305"), unit("a2", "axis", "C0306"), unit("a3", "axis", "C0405"), unit("c1", "commonwealth", "C0606")]);
    const s = createGame(c, 1).state;
    expect(strongEnoughToAttack(c, s, "axis", 1)).toBe(true);
    expect(strongEnoughToAttack(c, s, "axis", 100)).toBe(false);
    expect(strongEnoughToAttack(c, s, "commonwealth", 1)).toBe(false);
  });

  it("has engineers and infantry standing in a scoring place it holds start a fortification there (24.4)", () => {
    const sappers: UnitSetup = { id: "c-sap", name: "c-sap", side: "commonwealth", size: "company", hex: "C0808", morale: 0, elements: [{ type: "sappers", toe: 2 }] };
    const c = content([unit("a1", "axis", "C0202"), unit("c1", "commonwealth", "C0808"), sappers]);
    let s = createGame(c, 1).state;
    const ai = createAi("commonwealth", undefined, c);
    for (let i = 0; i < 50 && !(s.pending.kind === "movement" && s.pending.side === "commonwealth"); i++) {
      const p = s.pending;
      if (p.kind === "gameOver") break;
      const cmd = p.side === "commonwealth" ? ai.decide(viewFor(s, "commonwealth", c))! : createAi("axis", undefined, c).decide(viewFor(s, "axis", c))!;
      const r = apply(c, s, cmd);
      if (!r.ok) throw new Error(r.error);
      s = r.state;
    }
    const cmd = ai.decide(viewFor(s, "commonwealth", c));
    expect(cmd).toEqual(expect.objectContaining({ type: "StartConstruction", kind: "fortification", units: expect.arrayContaining(["c-sap"]) }));
  });

  it("spends scarce Axis shipping on tanks before infantry", () => {
    const base = testContent([infantry("a1", "axis", "C0505"), tanks("a2", "axis", "C0505"), infantry("c1", "commonwealth", "C1010")]);
    const c: GameContent = {
      ...base,
      rules: {
        ...base.rules,
        production: {
          items: [
            { id: "inf", side: "axis", label: "Infantry", type: "rifles", total: 50, bands: [{ from: 1, max: 5 }], tons: 30 },
            { id: "tank", side: "axis", label: "Tanks", type: "medium-tank", total: 50, bands: [{ from: 1, max: 2 }], tons: 70 },
          ],
          delay: { axis: 2, commonwealth: 4 },
        } as unknown as NonNullable<GameContent["rules"]["production"]>,
      },
    };
    const s0 = createGame(c, 1).state;
    // Both units have lost half their strength, and the last convoy plan shipped 400 tons.
    const units = Object.fromEntries(Object.entries(s0.units).map(([id, u]) => [id, { ...u, elements: u.elements.map((e) => ({ ...e, toe: Math.floor(e.max / 2) })) }]));
    const s = { ...s0, units, logistics: { navalPlans: [{ tons: 400 }] } } as unknown as GameState;
    const options = [
      { item: "inf", label: "Infantry", max: 5, tons: 30 },
      { item: "tank", label: "Tanks", max: 2, tons: 70 },
    ];
    expect(planProduction(c, s, "axis", options)).toEqual([
      { item: "tank", points: 1 },
      { item: "inf", points: 1 },
    ]);
  });

  it("sends an empty convoy at a well with water for a unit whose vehicles have none (52.51)", () => {
    const base = testContent([tanks("a1", "axis", "C0505", 4), infantry("c1", "commonwealth", "C1010")]);
    const c: GameContent = {
      ...base,
      rules: { ...base.rules, weather: undefined },
      scenario: {
        ...base.scenario,
        lastTurn: 3,
        logistics: {
          dumps: [{ side: "axis", hex: "C0505", fuel: 100, stores: 100 }],
          convoys: [{ side: "axis", hex: "C0501", trucks: { light: 0, medium: 4, heavy: 0 } }],
          unlimited: { axis: ["C0501"] },
        },
      },
    };
    const s0 = createGame(c, 3, { logistics: true }).state;
    // Past the first Stage: the tanks have had no water since.
    const s = { ...s0, units: { ...s0.units, a1: { ...s0.units["a1"]!, log: { ...s0.units["a1"]!.log!, vehiclesWatered: false } } } } as GameState;
    const orders = planConvoys(c, s, "axis");
    const amount = (x: Partial<Supplies> | "all" | undefined, k: keyof Supplies) => (x && x !== "all" ? (x[k] ?? 0) : 0);
    const run = orders.find((o) => amount(o.load, "water") > 0);
    expect(run).toBeDefined();
    expect(run!.to).toBe("C0505");
    expect(amount(run!.unload, "water")).toBeGreaterThan(0);
  });

  it("has an empty convoy fill up at a bir and take the water on, when no unlimited well is near (52.13, 52.51)", () => {
    const base = testContent([tanks("a1", "axis", "C0505", 4), infantry("c1", "commonwealth", "C1010")]);
    const c: GameContent = {
      ...base,
      map: { ...base.map, wells: { C0503: "bir" } },
      rules: { ...base.rules, weather: undefined },
      scenario: {
        ...base.scenario,
        lastTurn: 3,
        logistics: {
          dumps: [{ side: "axis", hex: "C0505", fuel: 100, stores: 100 }],
          convoys: [{ side: "axis", hex: "C0503", trucks: { light: 0, medium: 4, heavy: 0 } }],
        },
      },
    };
    const s0 = createGame(c, 3, { logistics: true }).state;
    const s = { ...s0, units: { ...s0.units, a1: { ...s0.units["a1"]!, log: { ...s0.units["a1"]!.log!, vehiclesWatered: false } } } } as GameState;
    const run = planConvoys(c, s, "axis").find((o) => o.drawWell);
    expect(run).toBeDefined();
    expect(run!.to).toBe("C0505");
    // A well known to be dry is no help.
    const dry = { ...s, logistics: { ...s.logistics!, depleted: ["C0503"] } } as GameState;
    expect(planConvoys(c, dry, "axis").some((o) => o.drawWell)).toBe(false);
  });

  it("gives no drive to a convoy with no water for its trucks, which could not move (52.51), and fills up first at a village well", () => {
    const base = testContent([infantry("a1", "axis", "C0510", 6), infantry("c1", "commonwealth", "C1010")]);
    const make = (wells: Record<string, "village">, water: number): GameContent => ({
      ...base,
      map: { ...base.map, wells },
      rules: { ...base.rules, weather: undefined },
      scenario: {
        ...base.scenario,
        lastTurn: 3,
        logistics: {
          dumps: [{ side: "axis", hex: "C0502", ammo: 50, fuel: 500, stores: 200, water }],
          convoys: [{ side: "axis", hex: "C0502", trucks: { light: 0, medium: 4, heavy: 0 } }],
        },
      },
    });
    const plan = (c: GameContent) => {
      const s0 = createGame(c, 3, { logistics: true }).state;
      // Hungry troops up the road want stores.
      const s = { ...s0, units: { ...s0.units, a1: { ...s0.units["a1"]!, log: { ...s0.units["a1"]!.log!, stores: 0, hungryTurns: 1 } } } } as GameState;
      return { s, orders: planConvoys(c, s, "axis") };
    };
    const wet = plan(make({}, 100));
    const id = wet.s.logistics!.convoys[0]!.id;
    expect(wet.orders.some((o) => o.convoyId === id && o.to)).toBe(true);
    const dry = plan(make({}, 0));
    expect(dry.orders.filter((o) => o.convoyId === id)).toEqual([]);
    const well = plan(make({ C0502: "village" }, 0));
    const mine = well.orders.filter((o) => o.convoyId === id);
    expect(mine[0]).toEqual({ convoyId: id, drawWell: true });
    expect(mine.some((o) => o.to)).toBe(true);
  });

  it("puts down a load of fuel nobody wants in a dump and takes ammunition to troops beside the enemy instead", () => {
    const base = testContent([infantry("a1", "axis", "C0505"), infantry("c1", "commonwealth", "C0506")]);
    const c: GameContent = {
      ...base,
      rules: { ...base.rules, weather: undefined },
      scenario: {
        ...base.scenario,
        lastTurn: 3,
        logistics: { dumps: [{ side: "axis", hex: "C0502", ammo: 300, fuel: 50, stores: 50, water: 50 }], convoys: [{ side: "axis", hex: "C0502", trucks: { light: 0, medium: 6, heavy: 0 } }] },
      },
    };
    const s0 = createGame(c, 1, { logistics: true }).state;
    const cv = s0.logistics!.convoys.find((x) => x.side === "axis")!;
    const a1 = s0.units["a1"]!;
    const s = {
      ...s0,
      units: { ...s0.units, a1: { ...a1, log: { ...a1.log!, ammo: 0 } } },
      logistics: { ...s0.logistics!, convoys: s0.logistics!.convoys.map((x) => (x.id === cv.id ? { ...x, cargo: { ammo: 0, fuel: 150, stores: 0, water: 10 } } : x)) },
    } as GameState;
    const orders = planConvoys(c, s, "axis").filter((o) => o.convoyId === cv.id);
    const amount = (x: Partial<Supplies> | "all" | undefined, k: keyof Supplies) => (x && x !== "all" ? (x[k] ?? 0) : 0);
    expect(amount(orders[0]?.unload, "fuel")).toBeGreaterThan(0);
    expect(orders[0]?.to).toBeUndefined();
    expect(amount(orders[1]?.load, "ammo")).toBeGreaterThan(0);
    expect(orders.some((o) => o.to === "C0505" && amount(o.unload, "ammo") > 0)).toBe(true);
    expect(apply(c, { ...s, pending: { kind: "convoys", side: "axis" } } as GameState, { type: "MoveConvoys", side: "axis", orders }).ok).toBe(true);
  });

  it("waits for a stocked forward depot before an offensive of its own, and has the trucks stock it", () => {
    const base = testContent([tanks("c1", "commonwealth", "C0505", 8), tanks("c2", "commonwealth", "C0505", 8), infantry("a1", "axis", "C0510", 2)]);
    const content = (dumpStores: number): GameContent => ({
      ...base,
      rules: { ...base.rules, weather: undefined },
      scenario: {
        ...base.scenario,
        lastTurn: 3,
        logistics: {
          dumps: [
            { side: "commonwealth", hex: "C0505", ammo: 10, fuel: 10, stores: dumpStores, water: 500 },
          ],
          convoys: [{ side: "commonwealth", hex: "C0101", trucks: { light: 0, medium: 10, heavy: 0 } }],
          // The rear base, where everything can be had.
          unlimited: { commonwealth: ["C0101"] },
        },
      },
    });
    const poor = content(0);
    const s = createGame(poor, 3, { logistics: true }).state;
    const stock = offensiveStock(poor, s, "commonwealth")!;
    expect(stock.depot).toBe("C0505");
    expect(stock.short.stores).toBeGreaterThan(0);
    expect(stockedForOffensive(poor, s, "commonwealth")).toBe(false);
    // Stocking: the empty convoy at the rear base loads for the depot.
    const plain = planConvoys(poor, s, "commonwealth");
    const stocking = planConvoys(poor, s, "commonwealth", true);
    const part = (x: Partial<Supplies> | undefined, k: keyof Supplies) => x?.[k] ?? 0;
    const loaded = (orders: typeof plain) => orders.reduce((n, o) => n + part(o.load, "stores") + part(o.load, "ammo") + part(o.load, "fuel"), 0);
    expect(loaded(stocking)).toBeGreaterThan(loaded(plain));
    // With the depot full, the offensive may go in.
    const rich = content(1000);
    const s2 = { ...createGame(rich, 3, { logistics: true }).state };
    const full = { ...s2, logistics: { ...s2.logistics!, dumps: s2.logistics!.dumps.map((x) => (x.hex === "C0505" ? { ...x, ammo: 1000, fuel: 1000 } : x)) } } as GameState;
    expect(stockedForOffensive(rich, full, "commonwealth")).toBe(true);
  });

  it("sends anti-tank points no unit has room for to an HQ as guns of its own, and leaves needed ones alone", () => {
    const hq: UnitSetup = { id: "rgt", name: "Rgt", side: "axis", size: "brigade", hex: "C0505", morale: 0, orgType: "test.rgt", elements: [{ type: "hq", toe: 1 }] };
    const base = content([hq, unit("ax", "axis", "C0505"), unit("cw", "commonwealth", "C0909")]);
    const rich = { ...base, rules: { ...base.rules, organization: { ...base.rules.organization!, antiTank: { axisHq: { orgTypes: ["test.rgt"], maxToe: 6, firstToe: 3, onMapShare: 0.67 } } } } };
    const s = createGame(rich, 3).state;
    const spare = { ...s, replacements: [{ id: "rp1", side: "axis" as const, hex: "C0505", type: "at-gun", toe: 4, unitId: null, trainingLeft: 0 }] };
    expect(planAntiTankAddOn(rich, spare, "axis")).toEqual({ type: "AddAntiTank", side: "axis", replacementsId: "rp1", unitId: "rgt" });
    const needed = { ...spare, replacements: spare.replacements.map((r) => ({ ...r, unitId: "ax" })) };
    expect(planAntiTankAddOn(rich, needed, "axis")).toBe(null);
  });
});

describe("the computer's reactions (8.5)", () => {
  it("pulls a unit about to be overrun back a few hexes within its CPA, not as far as it can run", () => {
    const c = testContent([infantry("a1", "axis", "C0505", 90), tanks("c1", "commonwealth", "C0507", 2)], {
      supply: [
        { side: "axis", hex: "C0502", ammo: 40, fuel: 50 },
        { side: "commonwealth", hex: "C0508", ammo: 40, fuel: 50 },
      ],
    });
    let s = createGame(c, 3).state;
    let r = apply(c, s, { type: "ChooseOrder", side: "axis", goFirst: true });
    if (!r.ok) throw new Error(r.error);
    r = apply(c, r.state, { type: "MoveUnit", side: "axis", unitId: "a1", to: "C0506" });
    if (!r.ok) throw new Error(r.error);
    s = r.state;
    expect(s.pending.kind).toBe("reaction");
    const cmd = createAi("commonwealth", undefined, c).decide(viewFor(s, "commonwealth", c));
    expect(cmd?.type).toBe("React");
    const moved = apply(c, s, cmd!);
    if (!moved.ok) throw new Error(moved.error);
    const u = moved.state.units["c1"]!;
    expect(hexDistance(u.hex, "C0506")).toBeGreaterThanOrEqual(2);
    expect(hexDistance(u.hex, "C0506")).toBeLessThanOrEqual(4);
    expect(u.cohesion).toBeGreaterThanOrEqual(0);
  });
});

describe("the computer's upgrades (20.5)", () => {
  it("sends points no unit has room for to upgrade the nearest unit that takes them, and leaves points on their way alone", () => {
    const scout = { kind: "recce" as const, cpa: 45, barrage: 0, antiArmor: 0, armor: 1, vulnerability: 0, assaultOffense: 2, assaultDefense: 3, fuel: 1 };
    const cars = (id: string, hex: string): UnitSetup => ({ id, name: id, side: "axis", size: "battalion", hex, morale: 0, elements: [{ type: "cars", toe: 6, max: 6 }] });
    const base = testContent([cars("near", "C0506"), cars("far", "C0510"), infantry("foot", "commonwealth", "C1010", 4)]);
    const c: GameContent = {
      ...base,
      elementTypes: { ...base.elementTypes, cars: { id: "cars", name: "Cars", ...scout }, "cars+": { id: "cars+", name: "Cars, upgraded", ...scout, assaultOffense: 3 } },
      rules: { ...base.rules, organization: { ...base.rules.organization!, upgrades: [{ side: "axis", fromTurn: 1, from: ["cars"], with: ["light-tank"] }] } },
    };
    const s0 = createGame(c, 1).state;
    const loose: GameState = { ...s0, replacements: [{ id: "lt", side: "axis", hex: "C0505", type: "light-tank", toe: 2, unitId: null, trainingLeft: 0 }] };
    expect(planUpgrade(c, loose, "axis")).toEqual({ type: "SendUpgrade", side: "axis", replacementsId: "lt", unitId: "near" });
    const taken: GameState = { ...loose, replacements: loose.replacements.map((r) => ({ ...r, unitId: "near" })) };
    expect(planUpgrade(c, taken, "axis")).toBe(null);
  });
});

describe("the computer's roads and railroad (24.5, 24.6)", () => {
  const sappers = (id: string, hex: string, side: "axis" | "commonwealth"): UnitSetup => ({ id, name: id, side, size: "company", hex, morale: 0, elements: [{ type: "sappers", toe: 2 }] });
  /** Invented ground: a Commonwealth railroad along row 03, an unfinished road along row 05. */
  function ground(units: UnitSetup[], far: string): GameContent {
    const c = testContent([infantry("far", "axis", far), infantry("foe", "commonwealth", "C1010"), ...units], { supply: [] });
    const line = (row: string, from: number, to: number) => Array.from({ length: to - from }, (_, i) => [`C${row}0${from + i}`, `C${row}0${from + i + 1}`] as [string, string]);
    return { ...c, map: { ...c.map, unfinishedRoads: line("05", 4, 8), tracks: line("05", 4, 8), railroads: line("03", 1, 5) } };
  }
  it("cuts the enemy's track where it stands out of reach, and builds the road through quiet ground", () => {
    const axis = ground([sappers("ax", "C0303", "axis")], "C0101");
    expect(planSites(axis, createGame(axis, 1).state, "axis")).toEqual({ type: "StartConstruction", side: "axis", kind: "railCut", units: ["ax"] });
    const cw = ground([sappers("cw", "C0506", "commonwealth")], "C1001");
    expect(planSites(cw, createGame(cw, 1).state, "commonwealth")).toEqual({ type: "StartConstruction", side: "commonwealth", kind: "road", units: ["cw"] });
  });
  it("leaves its own track alone while the hex is safe", () => {
    const cw = ground([sappers("cw", "C0303", "commonwealth")], "C1001");
    const cmd = planSites(cw, createGame(cw, 1).state, "commonwealth");
    expect(cmd && cmd.type === "StartConstruction" ? cmd.kind : null).not.toBe("railCut");
  });
});

describe("the computer's desert raiders (27)", () => {
  const recce = (id: string, hex: string): UnitSetup => ({ id, name: id, side: "axis", size: "battalion", hex, morale: 1, elements: [{ type: "armoured-car", toe: 4 }] });
  function setup(): { c: GameContent; s: GameState } {
    const c = testContent([recce("a1", "C0202"), infantry("c1", "commonwealth", "C0707")], {
      supply: [
        { side: "axis", hex: "C0202", ammo: 40, fuel: 50 },
        { side: "commonwealth", hex: "C1010", ammo: 40, fuel: 50 },
      ],
    });
    const { state } = createGame(c, 2);
    const r = apply(c, state, { type: "ChooseOrder", side: "axis", goFirst: true });
    if (!r.ok) throw new Error(r.error);
    return { c, s: r.state };
  }
  it("forms a raider from recce well back from the enemy, sends it at enemy supply and raids it", () => {
    const { c, s } = setup();
    const form = planFormRaider(c, s, "axis");
    expect(form).toEqual({ type: "FormRaider", side: "axis", unitId: "a1" });
    const r = apply(c, s, form!);
    if (!r.ok) throw new Error(r.error);
    const raider = Object.values(r.state.units).find((u) => u.raider)!;
    expect(planFormRaider(c, r.state, "axis")).toBeNull();
    const [move] = raiderMoves(c, r.state, "axis");
    expect(move?.unitId).toBe(raider.id);
    expect(hexDistance(move!.to, "C1010")).toBeLessThan(hexDistance(raider.hex, "C1010"));
    const there = { ...r.state, units: { ...r.state.units, [raider.id]: { ...raider, hex: "C1009" } } };
    expect(planRaid(c, there, "axis")).toEqual({ type: "Raid", side: "axis", unitId: raider.id, target: "C1010", what: "dump" });
  });
});

describe("the computer's reserves (18)", () => {
  it("keeps a tank unit back in reserve when holding, and brings it in only where the enemy has come close", () => {
    const c = testContent([tanks("t1", "axis", "C0505"), infantry("i1", "axis", "C0505"), infantry("i2", "axis", "C0303"), infantry("i3", "axis", "C0302"), infantry("i4", "axis", "C0301"), infantry("e1", "commonwealth", "C0909")]);
    const s = createGame(c, 1).state;
    expect(planReserves(c, s, "axis", true)).toEqual({ type: "SetReserve", side: "axis", unitId: "t1", reserve: true });
    expect(planReserves(c, s, "axis", false)).toBeNull();
    expect(releaseReserves(c, s, "axis", ["t1"], true)).toEqual([]);
    const near = { ...s, units: { ...s.units, e1: { ...s.units["e1"]!, hex: "C0707" } } };
    expect(releaseReserves(c, near, "axis", ["t1"], true)).toEqual(["t1"]);
    expect(releaseReserves(c, s, "axis", ["t1"], false)).toEqual(["t1"]);
  });
});

describe("the computer's tank squadrons tow under threat (22.65)", () => {
  const squad = (id: string, hex: string): UnitSetup => ({ ...infantry(id, "commonwealth", hex), name: "Squadron", size: "company", elements: [{ type: "tank-squad", toe: 1 }] });
  const wreck: BrokenDown = { id: "w", side: "commonwealth", origin: "commonwealth", hex: "C0505", unitId: "c1", type: "medium-tank", toe: 4, destroyed: false, towed: false };
  it("tows its wrecks away when the enemy is close, and repairs them otherwise", () => {
    const content = (foe: string) => testContent([squad("sq", "C0505"), tanks("c1", "commonwealth", "C0509", 6), infantry("a1", "axis", foe)]);
    const far = content("C1010");
    const s = { ...createGame(far, 1).state, brokenDown: [wreck] };
    expect(planSquadOrders(far, { ...s, pending: { kind: "movement", side: "commonwealth", movableUnits: [] } }, "commonwealth")).toBeNull();
    const close = content("C0707");
    const t = { ...createGame(close, 1).state, brokenDown: [wreck] };
    expect(planSquadOrders(close, t, "commonwealth")).toEqual({ type: "SetSquadTowing", side: "commonwealth", unitId: "sq", tow: true });
  });
});

describe("the computer trains its untrained units (17.3)", () => {
  const recruits: UnitSetup = { ...infantry("new", "commonwealth", "C0505"), morale: -1, trainedMorale: 1 };
  const veterans: UnitSetup = { ...infantry("old", "commonwealth", "C0808"), morale: 1 };
  function ground(units: UnitSetup[]): GameContent {
    const c = testContent(units);
    return { ...c, scenario: { ...c.scenario, trainingHexes: { axis: [], commonwealth: ["C0909"] } } };
  }
  it("sends recruits to the training area, brings a trained battalion to them and keeps both there", () => {
    const c = ground([recruits, veterans]);
    const s = createGame(c, 1).state;
    expect(trainingPlan(c, s, "commonwealth").goals.get("new")).toBe("C0909");
    const there: GameState = { ...s, units: { ...s.units, new: { ...s.units["new"]!, hex: "C0909" } } };
    const p = trainingPlan(c, there, "commonwealth");
    expect(p.stay.has("new")).toBe(true);
    expect(p.goals.get("old")).toBe("C0909");
    const both = { ...there, units: { ...there.units, old: { ...there.units["old"]!, hex: "C0909" } } };
    const q = trainingPlan(c, both, "commonwealth");
    expect([...q.stay].sort()).toEqual(["new", "old"]);
  });
});

describe("the computer's journeys by rail (8.7)", () => {
  /** Invented ground: a Commonwealth railroad along row 03 from C0301 to C0308, the enemy at the C01 end. */
  function ground(units: UnitSetup[]): GameContent {
    const c = testContent([infantry("foe", "axis", "C0101"), ...units], { supply: [] });
    return {
      ...c,
      map: { ...c.map, railroads: Array.from({ length: 7 }, (_, i) => [`C030${i + 1}`, `C030${i + 2}`] as [string, string]) },
      rules: { ...c.rules, weather: undefined, logistics: { ...c.rules.logistics!, monthStarts: [1, 3] } },
      scenario: { ...c.scenario, railhead: { commonwealth: "C0301" } },
    };
  }
  it("sends a unit far from the enemy by train to the stop nearest him that is still safe", () => {
    const c = ground([infantry("rear", "commonwealth", "C0308")]);
    const s0 = createGame(c, 1).state;
    const r = apply(c, { ...s0, pending: { kind: "initiative", side: "commonwealth" } }, { type: "ChooseOrder", side: "commonwealth", goFirst: true });
    if (!r.ok) throw new Error(r.error);
    const cmd = planTravel(c, r.state, "commonwealth", 5, 2);
    expect(cmd?.type).toBe("OrderTravel");
    if (cmd?.type !== "OrderTravel") return;
    expect(cmd.order.units).toEqual(["rear"]);
    expect(hexDistance(cmd.order.to, "C0101")).toBeLessThan(hexDistance("C0308", "C0101"));
    expect(hexDistance(cmd.order.to, "C0101")).toBeGreaterThanOrEqual(4);
    expect(apply(c, r.state, cmd).ok).toBe(true);
  });
});

describe("the computer's supply orders (32.33)", () => {
  it("sends the nearest supply unit with fuel to troops that have none left, and leaves it to the game once they have gone", () => {
    const c = testContent([tanks("t1", "commonwealth", "C0909"), infantry("foe", "axis", "C0505")], {
      supply: [
        { side: "commonwealth", hex: "C0909", ammo: 40, fuel: 0 },
        { side: "commonwealth", hex: "C0101", ammo: 40, fuel: 50 },
        { side: "commonwealth", hex: "C0102", ammo: 40, fuel: 50 },
      ],
    });
    const s0 = createGame(c, 1).state;
    const s: GameState = { ...s0, pending: { kind: "movement", side: "commonwealth", movableUnits: [] } };
    const t1 = s.units["t1"]!;
    expect(fuelAvailable(c, s, t1)).toBeLessThan(fuelPerBlock(c, t1));
    const far = Object.values(s.supply).filter((x) => x.fuel > 0).sort((a, b) => hexDistance(a.hex, "C0909") - hexDistance(b.hex, "C0909"))[0]!;
    const cmd = planSupplyOrders(c, s, "commonwealth");
    expect(cmd).toEqual({ type: "OrderSupply", side: "commonwealth", supplyId: far.id, order: { to: "C0909" } });
    const ordered = apply(c, s, cmd!);
    if (!ordered.ok) throw new Error(ordered.error);
    expect(ordered.state.supply[far.id]!.order).toEqual({ to: "C0909" });
    // One supply unit on its way is enough.
    const going: GameState = { ...s, supply: ordered.state.supply };
    expect(planSupplyOrders(c, going, "commonwealth")).toBe(null);
    // Arrived and told to stay, it is left to the game once no troops of its side are near.
    const arrived: GameState = { ...s, supply: { ...s.supply, [far.id]: { ...far, hex: "C0909", order: { to: null } } } };
    expect(planSupplyOrders(c, arrived, "commonwealth")).toBe(null);
    const gone: GameState = { ...arrived, units: { ...arrived.units, t1: { ...t1, hex: "C0101" } } };
    expect(planSupplyOrders(c, gone, "commonwealth")).toEqual({ type: "OrderSupply", side: "commonwealth", supplyId: far.id });
    // The Logistics Game has no supply units to order.
    expect(planSupplyOrders(c, { ...s, logistics: {} as GameState["logistics"] }, "commonwealth")).toBe(null);
  });
});

describe("the computer's reinforcements at a second port (20.15)", () => {
  it("names those the rules let land there, a battalion a Stage, and none when the port is closed or the rule is the enemy's", () => {
    const small = (id: string, size: "battalion" | "company") => ({ ...infantry(id, "axis", "C0101", 3), size, trucks: { light: 0, medium: 14, heavy: 0 } });
    const base = testContent([infantry("a1", "axis", "C0303"), infantry("c1", "commonwealth", "C0909")]);
    const c: GameContent = {
      ...base,
      scenario: {
        ...base.scenario,
        diversion: { side: "axis", hex: "C0304", eastOf: "C0506", level: 3, trucks: 10 },
        reinforcements: [
          { turn: 2, stage: 1, lands: { turn: 1, stage: 2 }, unit: small("bn", "battalion") },
          { turn: 2, stage: 1, lands: { turn: 1, stage: 2 }, unit: small("co", "company") },
        ],
      },
    };
    const s0 = createGame(c, 1).state;
    const s: GameState = { ...s0, pending: { kind: "movement", side: "axis", movableUnits: [] } };
    expect(planDivert(c, s, "axis")).toEqual({ type: "Divert", side: "axis", unitId: "bn", on: true });
    // The battalion fills that Stage's landing.
    expect(planDivert(c, { ...s, divert: ["bn"] }, "axis")).toBe(null);
    expect(planDivert(c, { ...s, pending: { kind: "movement", side: "commonwealth", movableUnits: [] } }, "commonwealth")).toBe(null);
    const west = { ...s, units: { ...s.units, c1: { ...s.units["c1"]!, hex: "C0506" } } };
    expect(planDivert(c, west, "axis")).toBe(null);
  });
});

describe("where the computer's new troops land (20.76, 20.78)", () => {
  it("names the city of its own nearest the enemy, with the trucks' quarter when that is the second city", () => {
    const c = availableContent.find((x) => x.id === "italian-campaign-1940")!;
    const s = createGame(c, 1).state;
    const cities = productionCities(c, "commonwealth");
    expect(cities.length).toBe(2);
    const plan = productionCity(c, s, "commonwealth");
    const axis = Object.values(s.units).filter((u) => u.side === "axis" && u.hex).map((u) => u.hex);
    const front = (h: string) => Math.min(...axis.map((a) => hexDistance(a, h)));
    const near = [...cities].sort((a, b) => front(a.hexes[0]!) - front(b.hexes[0]!))[0]!;
    expect(plan.city).toBe(near.name);
    expect(plan.trucksToSecond ?? false).toBe(near.name === cities[1]!.name);
    // With the near city in enemy hands it lands at the other as before.
    expect(productionCity(c, { ...s, control: { ...s.control, [near.hexes[0]!]: "axis" } }, "commonwealth")).toEqual({});
    expect(productionCity(c, s, "axis")).toEqual({});
  });
});

describe("the computer's Special Air Service (27.8)", () => {
  const recce = (id: string, hex: string): UnitSetup => ({ id, name: id, side: "commonwealth", size: "battalion", hex, morale: 1, elements: [{ type: "armoured-car", toe: 4 }] });
  function sasContent(): GameContent {
    const c = testContent([infantry("sas", "commonwealth", "C0202"), recce("r1", "C0202"), infantry("a1", "axis", "C0901")], { supply: [{ side: "commonwealth", hex: "C0202", ammo: 40, fuel: 50 }] });
    return { ...c, rules: { ...c.rules, commandos: { sea: { cp: 5, hexes: 5 }, jumpCp: 5, freeStages: 3, units: { sas: { freeGround: true, raid: { cp: 3, percent: [50, 50, 50, 50, 50, 50], restStages: 6 }, escortCpa: 30 } } } } } as GameContent;
  }
  const put = (s: GameState, id: string, u: Partial<GameState["units"][string]>): GameState => ({ ...s, units: { ...s.units, [id]: { ...s.units[id]!, ...u } } });
  const planes = (s: GameState, hex: string): GameState =>
    ({ ...s, air: { facilities: [{ hex, kind: "strip", level: 1, max: 1 }], squadrons: [{ id: "q", side: "axis", nation: "german", hex, planes: [{ type: "x", ready: 6, unready: 4 }], pilots: [], returning: [] }], missions: [] } }) as unknown as GameState;

  it("raids the planes in reach, rides with a raider while there are none, and gets off where there are", () => {
    const c = sasContent();
    let s = createGame(c, 1).state;
    s = { ...s, pending: { kind: "movement", side: "commonwealth", movableUnits: [] } };
    // No raider and no planes: nothing to do.
    expect(planSas(c, s, "commonwealth")).toBe(null);
    const formed = apply(c, s, { type: "FormRaider", side: "commonwealth", unitId: "r1" });
    if (!formed.ok) throw new Error(formed.error);
    const withRaider: GameState = { ...formed.state, pending: s.pending };
    expect(planSas(c, withRaider, "commonwealth")).toEqual({ type: "JoinRaider", side: "commonwealth", unitId: "sas" });
    // Planes next to it, nobody guarding them: the raid.
    const near = planes(withRaider, "C0203");
    expect(planSas(c, near, "commonwealth")).toEqual({ type: "RaidPlanes", side: "commonwealth", unitId: "sas", target: "C0203" });
    // Riding with the raider, it gets off next to them.
    const riding = put(put(near, "sas", { escort: "r1", raider: true }), "r1", {});
    expect(planSas(c, riding, "commonwealth")).toEqual({ type: "LeaveRaider", side: "commonwealth", unitId: "sas" });
    // Guarded planes are left alone.
    expect(planSas(c, put(near, "a1", { hex: "C0203" }), "commonwealth")?.type).toBe("JoinRaider");
  });
});

describe("the computer's landings at the second port on the scenario's own data (20.15)", () => {
  it("names the first small reinforcement once the Axis holds the port and no Commonwealth troops stand at the line or west of it", () => {
    const c = availableContent.find((x) => x.id === "race-to-tobruk-1941")!;
    const s0 = createGame(c, 1).state;
    const units = Object.fromEntries(Object.entries(s0.units).map(([id, u]) => [id, u.side === "commonwealth" ? { ...u, hex: "E4002" } : u]));
    const port = c.scenario.diversion!.hex;
    const s: GameState = { ...s0, units, control: { ...s0.control, [port]: "axis" }, pending: { kind: "movement", side: "axis", movableUnits: [] } };
    expect(diversionClosed(c, s)).toBe(null);
    const first = divertible(c, s, "axis")[0];
    expect(first).toBeDefined();
    expect(planDivert(c, s, "axis")).toEqual({ type: "Divert", side: "axis", unitId: first!.unit.id, on: true });
    // As the game starts, the Commonwealth holds the port and stands west of the line: nobody is named.
    expect(planDivert(c, { ...s0, pending: s.pending }, "axis")).toBe(null);
  });
});

describe("the computer's lifts for replacement points (20.44)", () => {
  const rifles = (extra: Partial<ReplacementPoints> = {}): ReplacementPoints => ({ id: "rp1", side: "axis", hex: "C0101", type: "rifles", toe: 1, unitId: "a1", trainingLeft: 0, ...extra });
  function game(convoys: { medium: number; fuel: number; water: number }[]) {
    const c = testContent([infantry("a1", "axis", "C0110"), infantry("c1", "commonwealth", "C1010")]);
    const content: GameContent = {
      ...c,
      rules: { ...c.rules, weather: undefined, breakdown: undefined },
      scenario: {
        ...c.scenario,
        logistics: {
          dumps: [{ side: "axis", hex: "C0101", ammo: 50, fuel: 2000, stores: 50, water: 500 }],
          convoys: convoys.map((x) => ({ side: "axis" as const, hex: "C0101", trucks: { light: 0, medium: x.medium, heavy: 0 } })),
        },
      },
    };
    const start = createGame(content, 5, { logistics: true }).state;
    const loaded = start.logistics!.convoys.map((x, i) => ({ ...x, cargo: { ammo: 0, fuel: convoys[i]!.fuel, stores: 0, water: convoys[i]!.water } }));
    const r = apply(content, { ...start, logistics: { ...start.logistics!, convoys: loaded } }, { type: "ChooseOrder", side: "axis", goFirst: true });
    if (!r.ok) throw new Error(r.error);
    return { content, state: { ...r.state, replacements: [rifles()] } };
  }

  it("go only in trucks with fuel and water of their own, the fewest that seat them", () => {
    const { content, state } = game([{ medium: 2, fuel: 0, water: 0 }]);
    // Empty trucks would take them one drive and stand at the first hex without fuel.
    expect(planRides(content, state, "axis")).toBeNull();
    const fed = game([{ medium: 10, fuel: 100, water: 30 }, { medium: 2, fuel: 20, water: 6 }]);
    const small = fed.state.logistics!.convoys.find((x) => x.trucks.medium === 2)!;
    expect(planRides(fed.content, fed.state, "axis")).toMatchObject({ type: "OrderReplacements", replacementsId: "rp1", convoyId: small.id });
  });

  it("trucks carrying men fill their own tanks and water cans at a source", () => {
    const { content, state } = game([{ medium: 2, fuel: 0, water: 0 }]);
    const c = state.logistics!.convoys[0]!;
    const riding: GameState = { ...state, replacements: [rifles({ ride: c.id })] };
    const order = planConvoys(content, riding, "axis").find((o) => o.convoyId === c.id);
    expect(order?.to).toBeUndefined();
    expect(order?.load?.fuel).toBeGreaterThan(0);
    expect(order?.load?.water).toBeGreaterThan(0);
  });
});

describe("the computer's guards in scoring places", () => {
  it("leaves one unit to hold a scoring place near the enemy, and the others go", () => {
    const c = content([unit("a1", "axis", "C0805", 1), unit("c1", "commonwealth", "C0808"), unit("c2", "commonwealth", "C0808"), unit("c3", "commonwealth", "C0808", 2)]);
    let s = createGame(c, 1).state;
    const cw = createAi("commonwealth", undefined, c);
    const axis = createAi("axis", undefined, c);
    for (let i = 0; i < 50 && !(s.pending.kind === "movement" && s.pending.side === "commonwealth"); i++) {
      if (s.pending.kind === "gameOver") break;
      const r = apply(c, s, (s.pending.side === "commonwealth" ? cw : axis).decide(viewFor(s, s.pending.side, c))!);
      if (!r.ok) throw new Error(r.error);
      s = r.state;
    }
    expect(s.pending).toMatchObject({ kind: "movement", side: "commonwealth" });
    for (let i = 0; i < 20 && s.pending.kind === "movement" && s.pending.side === "commonwealth"; i++) {
      const cmd = cw.decide(viewFor(s, "commonwealth", c))!;
      if (cmd.type === "EndMovement") break;
      const r = apply(c, s, cmd);
      if (!r.ok) throw new Error(r.error);
      s = r.state;
    }
    const staying = ["c1", "c2", "c3"].filter((id) => s.units[id]!.hex === "C0808");
    // The weakest stands guard; the stronger battalions are not held back by it.
    expect(staying).toEqual(["c3"]);
  });
});

describe("the computer's airfields in the Logistics Game (38.3)", () => {
  function game(dumps: { hex: string; stores: number; ammo?: number; fuel?: number; water?: number; loose?: boolean }[], convoys: { hex: string; medium: number }[] = []) {
    const c = testContent([infantry("a1", "axis", "C0101"), infantry("c1", "commonwealth", "C1010")]);
    const content: GameContent = {
      ...c,
      rules: {
        ...c.rules,
        weather: undefined,
        construction: { ...c.rules.construction, dump: { cp: 3, stores: 20 } } as GameContent["rules"]["construction"],
        // Without a dump only a little ammunition and stores may lie in a hex (24.9).
        logistics: { ...c.rules.logistics!, dumpCapacity: { ...c.rules.logistics!.dumpCapacity, none: { ammo: 50, fuel: 0, stores: 50, water: 0 } } },
      },
      scenario: {
        ...c.scenario,
        logistics: {
          dumps: dumps.map((x) => ({ side: "axis" as const, hex: x.hex, ammo: x.ammo ?? 0, fuel: x.fuel ?? 0, stores: x.stores, water: x.water ?? 0 })),
          convoys: convoys.map((x) => ({ side: "axis" as const, hex: x.hex, trucks: { light: 0, medium: x.medium, heavy: 0 } })),
        },
        air: {
          facilities: [{ hex: "C0101", kind: "airfield" }, { hex: "C1010", kind: "airfield" }],
          squadrons: [{ id: "ax-b", side: "axis", nation: "italian", hex: "C0101", planes: [{ type: "demo-bomber", count: 8, ready: 2 }] }],
        },
      },
    };
    const start = createGame(content, 3, { logistics: true, air: true }).state;
    const loose = start.logistics!.dumps.map((x) => (dumps.find((y) => y.hex === x.hex)?.loose ? { ...x, loose: true } : x));
    return { content, state: { ...start, logistics: { ...start.logistics!, dumps: loose } } as GameState };
  }

  it("stocks an airfield with what its planes need to be readied, the field being a dump by itself (36.17)", () => {
    const { content, state } = game([{ hex: "C0102", stores: 500 }]);
    const need = airfieldNeeds(content, state, "axis").get("C0101")!;
    for (const k of ["fuel", "water", "stores", "ammo"] as const) expect(need[k]).toBeGreaterThan(0);
    expect(airfieldNeeds(content, state, "commonwealth").size).toBe(0);
    // What lies there already counts against it.
    const stocked = game([{ hex: "C0101", stores: 500 }]);
    expect(airfieldNeeds(stocked.content, stocked.state, "axis").get("C0101")?.stores ?? 0).toBe(0);
  });

  it("loads all that an airfield wants when it fits on the trucks", () => {
    const g = game([{ hex: "C0102", stores: 1000, ammo: 1000, fuel: 1000, water: 1000 }], [{ hex: "C0102", medium: 40 }]);
    // The troops there have all the ammunition they want: what is loaded is the airfield's.
    const a1 = g.state.units["a1"]!;
    const state = { ...g.state, units: { ...g.state.units, a1: { ...a1, log: { ...a1.log!, ammo: 999 } } } } as GameState;
    const need = airfieldNeeds(g.content, state, "axis").get("C0101")!;
    const load = planConvoys(g.content, state, "axis").find((o) => o.load)!.load as Supplies;
    expect(need.ammo).toBeGreaterThan(0);
    expect(load.ammo).toBe(need.ammo);
  });

  it("does not load at an airfield what the airfield itself is short of", () => {
    // Fuel for less than two Game-Turns of its planes, and plenty of the rest.
    const { content, state } = game([{ hex: "C0101", stores: 500, ammo: 100, fuel: 20, water: 400 }], [{ hex: "C0101", medium: 4 }]);
    expect(airfieldNeeds(content, state, "axis").get("C0101")!.fuel).toBeGreaterThan(0);
    const orders = planConvoys(content, state, "axis");
    expect(orders.some((o) => (o.load?.fuel ?? 0) > 0)).toBe(false);
  });

  it("still loads water at a well without limit where troops want water too", () => {
    const g = game([{ hex: "C0101", stores: 500, ammo: 100, fuel: 2000 }], [{ hex: "C0101", medium: 4 }]);
    const content = { ...g.content, map: { ...g.content.map, wells: { C0101: "oasis" } } } as GameContent;
    const orders = planConvoys(content, g.state, "axis");
    expect(orders.some((o) => (o.load?.water ?? 0) > 0)).toBe(true);
  });
});

describe("the computer's attacks on weak points", () => {
  function moved(units: UnitSetup[], frozen: string[]): GameState {
    const c = testContent(units);
    let s = createGame(c, 1).state;
    const cw = createAi("commonwealth", undefined, c);
    const axis = createAi("axis", undefined, c);
    for (let i = 0; i < 50 && !(s.pending.kind === "movement" && s.pending.side === "commonwealth"); i++) {
      if (s.pending.kind === "gameOver") break;
      const r = apply(c, s, (s.pending.side === "commonwealth" ? cw : axis).decide(viewFor(s, s.pending.side, c))!);
      if (!r.ok) throw new Error(r.error);
      s = r.state;
    }
    expect(s.pending).toMatchObject({ kind: "movement", side: "commonwealth" });
    // Frozen only now: the battalion still counts towards the weak point, but does not move this Stage.
    s = { ...s, units: Object.fromEntries(Object.entries(s.units).map(([id, u]) => [id, frozen.includes(id) ? { ...u, frozen: true } : u])) };
    for (let i = 0; i < 20 && s.pending.kind === "movement" && s.pending.side === "commonwealth"; i++) {
      const cmd = cw.decide(viewFor(s, "commonwealth", c))!;
      if (cmd.type === "EndMovement") break;
      const r = apply(c, s, cmd);
      if (!r.ok) throw new Error(r.error);
      s = r.state;
    }
    return s;
  }

  it("waits two hexes off until enough of the attackers can go in together", () => {
    // The big battalion cannot move this Stage: the rifles alone would only be thrown back, so they wait close by.
    const alone = moved([unit("a1", "axis", "C0505", 2), unit("c1", "commonwealth", "C0508", 3), unit("c2", "commonwealth", "C0507", 8)], ["c2"]);
    expect(hexDistance(alone.units["c1"]!.hex, "C0505")).toBe(2);
    // Together they are strong enough, and both close in.
    const together = moved([unit("a1", "axis", "C0505", 2), unit("c1", "commonwealth", "C0508", 3), unit("c2", "commonwealth", "C0507", 8)], []);
    expect(["c1", "c2"].map((id) => hexDistance(together.units[id]!.hex, "C0505"))).toEqual([1, 1]);
  });

  it("does not step beside more enemy hexes than units will stand there to answer them (10.31, 10.36)", () => {
    // Alone, it could answer only one of the two: it closes in beside one of them.
    for (const [a2, c1] of [["C0605", "C0508"], ["C0705", "C0508"]]) {
      const s = moved([unit("a1", "axis", "C0505", 2), unit("a2", "axis", a2!, 2), unit("c1", "commonwealth", c1!, 8)], []);
      const h = s.units["c1"]!.hex;
      expect(["C0505", a2!].filter((e) => hexDistance(e, h) === 1)).toHaveLength(1);
    }
  });
});
