import { describe, expect, it } from "vitest";
import type { BrokenDown, ConvoySetup, GameContent, GameState, ReplacementPoints, UnitSetup } from "../src/index.js";
import { apply, assaultError, constructionError, createGame, formRaiderError, minefieldCost } from "../src/index.js";
import { captureLoneConvoys, convoysReact } from "../src/convoys.js";
import { enterMinefields } from "../src/construction.js";
import { assaultDifferential, resolveBarragePhase } from "../src/combat.js";
import { begin } from "../src/draft.js";
import { distributeStores, storesNeed } from "../src/logistics.js";
import { reactionCandidates } from "../src/movement.js";
import { maintenance, moveReplacements } from "../src/repair.js";
import { sandstormShift } from "../src/weather.js";
import { infantry, tanks, testContent } from "./fixture.js";

function ok(r: ReturnType<typeof apply>): GameState {
  if (!r.ok) throw new Error(r.error);
  return r.state;
}
const start = (c: GameContent, options = {}): GameState => ok(apply(c, createGame(c, 3, options).state, { type: "ChooseOrder", side: "axis", goFirst: true }));
const sappers = (id: string, side: "axis" | "commonwealth", hex: string, size: "company" | "battalion"): UnitSetup => ({ id, name: id, side, size, hex, morale: 0, elements: [{ type: "sappers", toe: 3 }] });

describe("second reading of the rules", () => {
  it("lets a unit already in a zone of control react only beside other troops (8.53c)", () => {
    const look = (extra: UnitSetup[]) => {
      const c = testContent([tanks("a1", "axis", "C0506"), tanks("a2", "axis", "C0403"), tanks("c1", "commonwealth", "C0507"), ...extra], { supply: [{ side: "axis", hex: "C0502", ammo: 40, fuel: 50 }, { side: "commonwealth", hex: "C0507", ammo: 40, fuel: 50 }] });
      const before = start(c);
      const after = { ...before, units: { ...before.units, a2: { ...before.units["a2"]!, hex: "C0407" } } };
      return reactionCandidates(c, before, after, "a2").units;
    };
    expect(look([])).not.toContain("c1");
    expect(look([infantry("c2", "commonwealth", "C0507")])).toContain("c1");
  });

  it("mends guns on tracks in the field, and not towed ones (22.8)", () => {
    const base = testContent([infantry("a1", "axis", "C0303"), infantry("c1", "commonwealth", "C1010")]);
    const gun = Object.entries(base.elementTypes).find(([, t]) => t.kind === "gun" && t.breakdownShift === undefined)![0];
    const c = { ...base, elementTypes: { ...base.elementTypes, tracked: { ...base.elementTypes[gun]!, breakdownShift: 0 } } };
    const s = { ...start(c), weather: undefined } as unknown as GameState;
    const wreck = (type: string): BrokenDown => ({ id: type, side: "axis", origin: "axis", hex: "C0303", unitId: "a1", type, toe: 4, destroyed: false, towed: false });
    const d = begin(c, { ...s, brokenDown: [wreck("tracked"), wreck(gun)] });
    maintenance(d, "axis");
    expect(d.events.filter((e) => e.type === "RepairAttempt").map((e) => e.type === "RepairAttempt" && e.elementType)).toEqual(["tracked"]);
  });

  it("forms a new raider only when the Game-Turns are over, counted by Stage (27.16)", () => {
    const c = testContent([{ id: "a1", name: "a1", side: "axis", size: "battalion", hex: "C0202", morale: 1, elements: [{ type: "armoured-car", toe: 4 }] }, infantry("c1", "commonwealth", "C1010")]);
    const s = { ...start(c), raidersLost: [{ side: "axis" as const, turn: 1, stage: 2 }] };
    const at = (turn: number, stage: 1 | 2 | 3) => formRaiderError(c, { ...s, clock: { ...s.clock, turn, stage } } as GameState, "axis", "a1");
    expect(at(3, 2)).not.toBeNull();
    expect(at(3, 3)).toBeNull();
  });

  it("takes a battalion of engineers to see others through a minefield (26.24, 26.25)", () => {
    const c = testContent([tanks("a1", "axis", "C0503"), sappers("co", "axis", "C0504", "company"), sappers("bn", "axis", "C0604", "battalion"), infantry("c1", "commonwealth", "C1010")]);
    const s: GameState = { ...start(c), minefields: ["C0504", "C0604"].map((hex, i) => ({ id: `m${i}`, side: "commonwealth" as const, hex, dummy: false, revealed: true })) };
    const cost = c.rules.construction!.minefieldCost.enemy;
    expect(minefieldCost(c, s, s.units["a1"]!, "C0604")).toBe(cost.vehicleWithEngineer);
    expect(minefieldCost(c, s, s.units["a1"]!, "C0504")).toBeGreaterThan(cost.vehicleWithEngineer);
    // The company itself knows its way.
    expect(minefieldCost(c, s, s.units["co"]!, "C0504")).toBe(cost.footWithEngineer);
    const rolls = (hex: string) => {
      const d = begin(c, s);
      enterMinefields(d, d.s.units["a1"]!, ["C0503", hex]);
      return d.events.some((e) => e.type === "MinefieldEntered" && !!e.dice);
    };
    expect(rolls("C0504")).toBe(true);
    expect(rolls("C0604")).toBe(false);
  });

  it("allows two works in a hex, but nothing beside a fortification, and rebuilds under the enemy's eyes (24.45, 24.46)", () => {
    const c = testContent([sappers("e1", "axis", "C0505", "battalion"), sappers("e2", "axis", "C0505", "battalion"), infantry("a1", "axis", "C0505"), infantry("c1", "commonwealth", "C0506")]);
    const s = start(c);
    const project = (kind: "minefield" | "fortification" | "pipeline") => ({ ...s, projects: [{ id: "p", side: "axis" as const, hex: "C0505", kind, units: ["e2"], stages: 0, needed: 3 }] }) as GameState;
    const fort = (x: GameState) => constructionError(c, x, "axis", "fortification", ["e1", "a1"]);
    expect(fort(s)).toContain("24.44");
    expect(fort({ ...s, fortLevels: { C0505: 0 } })).toBeNull();
    expect(fort({ ...project("minefield"), fortLevels: { C0505: 0 } })).toContain("24.46");
    const mines = (x: GameState) => constructionError(c, x, "axis", "minefield", ["e1"]);
    expect(mines(project("fortification"))).toContain("24.46");
    expect(mines(project("minefield"))).toContain("already");
    expect(mines(project("pipeline"))).not.toContain("already");
  });

  it("measures a sandstorm by what was spent on moving (21.37)", () => {
    const weather = { kind: "sandstorm", season: "", sections: ["C"] } as unknown as GameState["weather"];
    expect(sandstormShift({ weather }, { groundCp: 8, sandstormCp: 4 })).toBe(1);
    expect(sandstormShift({ weather }, { groundCp: 9, sandstormCp: 4 })).toBe(0);
  });
});

describe("trucks and replacements in the Logistics Game", () => {
  const game = (units: UnitSetup[], convoys: ConvoySetup[]) => {
    const c = testContent(units);
    const content: GameContent = {
      ...c,
      rules: { ...c.rules, weather: undefined, breakdown: undefined },
      scenario: { ...c.scenario, lastTurn: 3, logistics: { dumps: [{ side: "axis", hex: "C0101", ammo: 50, fuel: 2000, stores: 50, water: 500 }], convoys } },
    };
    return { content, state: start(content, { logistics: true }) };
  };
  const loaded = (s: GameState): GameState => ({ ...s, logistics: { ...s.logistics!, convoys: s.logistics!.convoys.map((x) => ({ ...x, cargo: { ammo: 0, fuel: 50, stores: 0, water: 20 } })) } });

  it("convoys beside troops may drive off when the enemy comes up; alone they are taken (8.53a, 10.29)", () => {
    const { content, state } = game([infantry("a1", "axis", "C0505"), tanks("c1", "commonwealth", "C0506", 30)], [{ side: "axis", hex: "C0505", trucks: { light: 0, medium: 3, heavy: 0 } }]);
    const d = begin(content, loaded(state));
    convoysReact(d, "C0506", "commonwealth");
    expect(d.s.logistics!.convoys[0]).toMatchObject({ side: "axis" });
    expect(d.s.logistics!.convoys[0]!.hex).not.toBe("C0505");
    const stay = begin(content, loaded(state));
    captureLoneConvoys(stay, "commonwealth");
    expect(stay.s.logistics!.convoys[0]!.side).toBe("axis");
    delete stay.s.units["a1"];
    convoysReact(stay, "C0506", "commonwealth");
    expect(stay.s.logistics!.convoys[0]!.hex).toBe("C0505");
    captureLoneConvoys(stay, "commonwealth");
    expect(stay.s.logistics!.convoys[0]!.side).toBe("commonwealth");
  });

  const points = (x: Partial<ReplacementPoints>): ReplacementPoints => ({ id: "rp", side: "axis", hex: "C0101", type: "medium-tank", toe: 4, unitId: null, trainingLeft: 0, order: "C0110", ...x });

  it("an engineer unit eats one point as a whole (51.13), and hunger is counted over all the infantry in a hex (51.22)", () => {
    const { content, state } = game([sappers("e1", "axis", "C0101", "battalion"), infantry("a1", "axis", "C0505", 7), infantry("a2", "axis", "C0505", 7), infantry("a3", "axis", "C0708", 7), infantry("c1", "commonwealth", "C1010")], []);
    expect(storesNeed(content, state.units["e1"]!)).toBe(content.rules.logistics!.stores.hqOrEngineer);
    const c: GameContent = { ...content, rules: { ...content.rules, logistics: { ...content.rules.logistics!, stores: { ...content.rules.logistics!.stores, lossPercentPerTwoTurns: 5 } } } };
    const d = begin(c, state);
    for (const id of ["a1", "a2", "a3"]) d.s.units[id]!.log!.hungryTurns = 1;
    distributeStores(d);
    // 5% of 14 points is a whole point; 5% of 7 is none.
    expect(d.s.units["a1"]!.elements[0]!.toe + d.s.units["a2"]!.elements[0]!.toe).toBe(13);
    expect(d.s.units["a3"]!.elements[0]!.toe).toBe(7);
  });

  it("vehicles on their way to a unit burn fuel, and stand still without it (20.45)", () => {
    const { content, state } = game([infantry("a1", "axis", "C0110"), infantry("c1", "commonwealth", "C1010")], []);
    const go = (r: ReplacementPoints) => {
      const d = begin(content, { ...state, replacements: [r] });
      moveReplacements(d, "axis");
      return { r: d.s.replacements[0]!, fuel: d.s.logistics!.dumps[0]!.fuel };
    };
    const a = go(points({}));
    expect(a.r.hex).not.toBe("C0101");
    expect(a.fuel).toBeLessThan(2000);
    expect(go(points({ hex: "C0103", tank: 0 })).r.hex).toBe("C0103");
    const foot = go(points({ type: "rifles" }));
    expect(foot.r.hex).not.toBe("C0101");
    expect(foot.fuel).toBe(2000);
  });

  it("vehicles on their way break down like others (21.11)", () => {
    const { content, state } = game([infantry("a1", "axis", "C0110"), infantry("c1", "commonwealth", "C1010")], []);
    const table = { columns: [0, 4], road: 0.5, trackFactor: 0.5, city: 0.5 };
    const bad: GameContent = {
      ...content,
      terrain: { ...content.terrain, clear: { ...content.terrain["clear"]!, breakdown: 3 } },
      elementTypes: { ...content.elementTypes, "medium-tank": { ...content.elementTypes["medium-tank"]!, breakdownShift: 0 } },
      rules: { ...content.rules, breakdown: { ...table, checkAbove: 0, bands: [0, 1].map(() => [{ upTo: 66, result: 50 }]) } },
    };
    const d = begin(bad, { ...state, replacements: [points({})] });
    moveReplacements(d, "axis");
    expect(d.s.replacements[0]!.toe).toBe(2);
    expect(d.s.brokenDown[0]).toMatchObject({ type: "medium-tank", toe: 2, hex: d.s.replacements[0]!.hex });
  });

  it("takes troops without ammunition that are fired at from a distance (50.12)", () => {
    const gunner: UnitSetup = { id: "a1", name: "Guns", side: "axis", size: "battalion", hex: "C0505", morale: 0, elements: [{ type: "field-gun", toe: 12 }] };
    const c = testContent([gunner, infantry("c1", "commonwealth", "C0506", 10)]);
    const lc = { ...c, scenario: { ...c.scenario, logistics: { dumps: [{ side: "axis" as const, hex: "C0505", ammo: 500, fuel: 500, stores: 500, water: 500 }], convoys: [] } } } as unknown as GameContent;
    const s = ok(apply(lc, createGame(lc, 4, { logistics: true }).state, { type: "ChooseOrder", side: "axis", goFirst: true }));
    const shell = (ammo: number) => {
      const d = begin(lc, { ...s, units: { ...s.units, c1: { ...s.units["c1"]!, log: { ...s.units["c1"]!.log!, ammo } } } });
      resolveBarragePhase(d, { side: "axis", assaults: [], barrages: [{ target: "C0506", units: ["a1"] }] });
      return d.s.units["c1"] !== undefined;
    };
    expect(shell(0)).toBe(false);
    expect(shell(20)).toBe(true);
  });

  it("lets vehicles without water not assault, and defend at half (52.42, 52.51)", () => {
    const base = testContent([{ ...tanks("a1", "axis", "C0505"), trucks: { light: 0, medium: 0, heavy: 0 } }, tanks("c1", "commonwealth", "C0506")]);
    const c = { ...base, scenario: { ...base.scenario, logistics: { dumps: [{ side: "axis" as const, hex: "C0505", ammo: 500, fuel: 500, stores: 500, water: 500 }, { side: "commonwealth" as const, hex: "C0506", ammo: 500, fuel: 500, stores: 500, water: 500 }], convoys: [] } } } as unknown as GameContent;
    const s = ok(apply(c, createGame(c, 4, { logistics: true }).state, { type: "ChooseOrder", side: "axis", goFirst: true }));
    const dry = (id: string, hex: string): GameState => ({
      ...s,
      units: { ...s.units, [id]: { ...s.units[id]!, log: { ...s.units[id]!.log!, vehiclesWatered: false, cargo: { ...s.units[id]!.log!.cargo, water: 0 } } } },
      logistics: { ...s.logistics!, dumps: s.logistics!.dumps.map((x) => (x.hex === hex ? { ...x, water: 0 } : x)) },
    });
    const raw = (x: GameState) => assaultDifferential(c, x, [x.units["a1"]!], [x.units["c1"]!], ["C0506"], false, 0, 0);
    const [plain, dryAttack, dryDefence] = [raw(s), raw(dry("a1", "C0505")), raw(dry("c1", "C0506"))];
    expect(dryDefence.defRaw).toBe(plain.defRaw / 2);
    expect(dryAttack).toMatchObject({ attRaw: 0, defRaw: plain.defRaw });
    expect(assaultError(c, dry("a1", "C0505").units["a1"]!, dry("a1", "C0505"))).toMatch(/52.51/);
    expect(assaultError(c, s.units["a1"]!, s)).toBeNull();
  });

  it("keeps the tanks of a headquarters out of the fighting while it has troops (3.35)", () => {
    const hq = (more: UnitSetup["elements"]): UnitSetup => ({ id: "a1", name: "Brigade", side: "axis", size: "brigade", hex: "C0505", morale: 0, elements: [{ type: "hq", toe: 1 }, { type: "light-tank", toe: 1, orgCategory: "formationHq" }, ...more] });
    const raw = (more: UnitSetup["elements"]) => {
      const base = testContent([hq(more), infantry("c1", "commonwealth", "C0506", 10)]);
      const c: GameContent = { ...base, elementTypes: { ...base.elementTypes, hq: { ...base.elementTypes["rifles"]!, id: "hq", kind: "hq" as const, assaultOffense: 0, assaultDefense: 0 } } };
      const s = start(c);
      return { at: assaultDifferential(c, s, [s.units["a1"]!], [s.units["c1"]!], ["C0506"], false, 0, 0).attRaw, c };
    };
    const { at, c } = raw([]);
    expect(at).toBe(c.elementTypes["light-tank"]!.assaultOffense);
    expect(raw([{ type: "rifles", toe: 5 }]).at).toBe(5 * c.elementTypes["rifles"]!.assaultOffense);
  });
});
