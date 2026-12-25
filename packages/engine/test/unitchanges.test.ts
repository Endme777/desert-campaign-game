import { describe, expect, it } from "vitest";
import type { Command, GameContent, GameState, Scenario, UnitSetup } from "../src/index.js";
import { antiArmorOf, apply, armorOf, createGame, mayFireAtArmor, sizeOf, stackPoints } from "../src/index.js";
import { infantry, testContent } from "./fixture.js";

function ok(r: ReturnType<typeof apply>): GameState {
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

function passUntil(c: GameContent, s: GameState, turn: number, stage: number): GameState {
  for (let i = 0; i < 500; i++) {
    if (s.clock.turn > turn || (s.clock.turn === turn && s.clock.stage >= stage) || s.pending.kind === "gameOver") return s;
    const p = s.pending;
    let cmd: Command;
    if (p.kind === "initiative") cmd = { type: "ChooseOrder", side: p.side, goFirst: true };
    else if (p.kind === "movement") cmd = { type: "EndPhase", side: p.side };
    else if (p.kind === "combat") cmd = { type: "SubmitCombat", side: p.side, assaults: [], barrages: [] };
    else if (p.kind === "patrol") cmd = { type: "SubmitPatrols", side: p.side, patrols: [] };
    else if (p.kind === "reserveRelease") cmd = { type: "ReleaseReserves", side: p.side, units: p.units };
    else cmd = { type: "RetreatBeforeAssault", side: p.side, units: [] };
    s = ok(apply(c, s, cmd));
  }
  return s;
}

const garrison: UnitSetup = {
  id: "gar", name: "Test Garrison", side: "commonwealth", size: "brigade", hex: "C0909", morale: 1, holdUntilAssaulted: true,
  trucks: { light: 0, medium: 4, heavy: 0 },
  elements: [
    { type: "hq", toe: 1 },
    { type: "rifles", toe: 6, unit: { id: "one", name: "First Battalion", short: "1" } },
    { type: "rifles", toe: 6, unit: { id: "two", name: "Second Battalion", short: "2" } },
  ],
};

function withScenario(units: UnitSetup[], extra: Partial<Scenario>): GameContent {
  const c = testContent(units, { supply: [{ side: "axis", hex: "C0101", ammo: 40, fuel: 50 }, { side: "commonwealth", hex: "C1010", ammo: 40, fuel: 50 }] });
  return { ...c, scenario: { ...c.scenario, lastTurn: 3, ...extra } };
}

describe("dated changes to single units", () => {
  it("frees a garrison, then breaks it up into the battalions it carried", () => {
    const c = withScenario([infantry("a1", "axis", "C0101"), garrison], {
      unitChanges: [
        { turn: 1, stage: 2, unitId: "gar", name: "Test Force", free: true },
        { turn: 1, stage: 3, unitId: "gar", disband: true },
      ],
    });
    let s = createGame(c, 1).state;
    expect(s.units["gar"]!.members.map((m) => [m.id, m.name, m.assignedTo])).toEqual([["one", "First Battalion", null], ["two", "Second Battalion", null]]);
    s = passUntil(c, s, 1, 2);
    expect(s.units["gar"]).toMatchObject({ name: "Test Force", holdUntilAssaulted: false });
    s = passUntil(c, s, 1, 3);
    expect(s.units["gar"]).toBeUndefined();
    expect(s.units["one"]).toMatchObject({ hex: "C0909", morale: 1, assignedTo: null });
    expect(s.units["one"]!.trucks.medium + s.units["two"]!.trucks.medium).toBe(4);
  });

  it("withdraws a battalion that is carried in another counter (20.8)", () => {
    const c = withScenario([infantry("a1", "axis", "C0101"), garrison], {
      withdrawals: [{ turn: 1, stage: 2, side: "commonwealth", units: ["one"] }],
      withdrawalHexes: { commonwealth: ["C0909"] },
    });
    const s = passUntil(c, createGame(c, 1).state, 1, 2);
    expect(s.units["one"]).toBeUndefined();
    expect(s.units["gar"]!.members.map((m) => m.id)).toEqual(["two"]);
    expect(s.totals.commonwealth.unitsLost).toBe(0);
  });

  it("turns a unit into its other kind once it is trained", () => {
    const c = withScenario(
      [infantry("a1", "axis", "C0101"), { ...infantry("new", "commonwealth", "C0909", 5), morale: -1, trainedMorale: 0, trainsInto: { type: "motor-rifles", max: 8 } }, { ...infantry("old", "commonwealth", "C0909"), morale: 1 }],
      { trainingHexes: { commonwealth: ["C0909"] } },
    );
    let s = createGame(c, 1).state;
    expect(s.units["new"]!.elements[0]).toMatchObject({ type: "rifles", toe: 5 });
    s = passUntil(c, s, 1, 3);
    expect(s.units["new"]).toMatchObject({ morale: 0, elements: [{ type: "motor-rifles", toe: 5, max: 8 }] });
  });
});

describe("ratings that depend on the state of play", () => {
  it("gives half-track infantry its armor only while it rides", () => {
    const base = testContent([{ ...infantry("ht", "axis", "C0101"), trucks: { light: 0, medium: 6, heavy: 0 } }]);
    const c: GameContent = { ...base, elementTypes: { ...base.elementTypes, rifles: { ...base.elementTypes["rifles"]!, armor: 1, halftracks: true } } };
    const u = createGame(c, 1).state.units["ht"]!;
    expect(armorOf(c, u, u.elements[0]!)).toBe(1);
    expect(armorOf(c, { ...u, dismounted: true }, u.elements[0]!)).toBe(0);
    expect(armorOf(c, { ...u, trucks: { light: 0, medium: 0, heavy: 0 } }, u.elements[0]!)).toBe(0);
  });

  it("counts a dated anti-armor rating from its Game-Turn on, and lets a low-rated gun fire at armor when ordered", () => {
    const base = testContent([]);
    const gun = Object.values(base.elementTypes).find((t) => t.kind === "gun")!;
    const t = { ...gun, antiArmor: 2, antiArmorFrom: 5 };
    expect([antiArmorOf(t, 4), antiArmorOf(t, 5)]).toEqual([0, 2]);
    expect([mayFireAtArmor(t, 4), mayFireAtArmor(t, 5)]).toEqual([false, true]);
  });
});

describe("formations inside formations (19.41, 19.46)", () => {
  const div: UnitSetup = { id: "div", name: "Division", side: "axis", size: "division", hex: "C0505", morale: 1, elements: [{ type: "hq", toe: 1 }, { type: "rifles", toe: 6 }, { type: "rifles", toe: 6 }] };
  const bde: UnitSetup = {
    id: "bde", name: "Brigade", side: "axis", size: "brigade", hex: "C0505", morale: 0, assignedTo: "div", trucks: { light: 0, medium: 6, heavy: 0 },
    elements: [{ type: "hq", toe: 1 }, { type: "rifles", toe: 6 }, { type: "rifles", toe: 5 }],
  };
  const start = () => {
    const c = withScenario([div, bde, infantry("c1", "commonwealth", "C1010")], {});
    return { c, s: ok(apply(c, createGame(c, 1).state, { type: "ChooseOrder", side: "axis", goFirst: true })) };
  };

  it("takes a brigade in with its battalions and lets it go again whole", () => {
    const { c, s } = start();
    const s2 = ok(apply(c, s, { type: "Attach", side: "axis", unitId: "bde", parentId: "div" }));
    expect(s2.units["bde"]).toBeUndefined();
    const m = s2.units["div"]!.members;
    expect(m).toHaveLength(5);
    expect(m.filter((x) => x.under === "bde")).toHaveLength(2);
    const s3 = ok(apply(c, s2, { type: "Detach", side: "axis", unitId: "div", memberId: "bde" }));
    expect(s3.units["div"]!.members).toHaveLength(2);
    expect(s3.units["bde"]).toMatchObject({ size: "brigade", formation: "brigade", morale: 0, assignedTo: "div", startToe: s.units["bde"]!.startToe });
    expect(s3.units["bde"]!.members).toEqual(s.units["bde"]!.members);
    expect(s3.units["bde"]!.elements).toEqual(s.units["bde"]!.elements);
  });

  it("puts a battalion of the brigade back under it", () => {
    const { c, s } = start();
    const own = s.units["bde"]!.members[0]!.id;
    let t = ok(apply(c, s, { type: "Attach", side: "axis", unitId: "bde", parentId: "div" }));
    t = ok(apply(c, t, { type: "Detach", side: "axis", unitId: "div", memberId: own }));
    t = ok(apply(c, t, { type: "Attach", side: "axis", unitId: own, parentId: "div" }));
    expect(t.units["div"]!.members.find((x) => x.id === own)).toMatchObject({ under: "bde", assignedTo: "bde" });
  });

  it("refuses a brigade that belongs elsewhere", () => {
    const c = withScenario([div, { ...bde, assignedTo: undefined }, infantry("c1", "commonwealth", "C1010")], {});
    const s = ok(apply(c, createGame(c, 1).state, { type: "ChooseOrder", side: "axis", goFirst: true }));
    expect(apply(c, s, { type: "Attach", side: "axis", unitId: "bde", parentId: "div" }).ok).toBe(false);
  });
});

describe("the size of a headquarters with units attached (3.33, 9.26-9.28)", () => {
  const regiment = (toe: number): UnitSetup => ({
    id: "reg", name: "Test Regiment", side: "axis", size: "hq", hex: "C0505", morale: 1,
    elements: [{ type: "hq", toe: 1 }, { type: "rifles", toe, unit: { id: "one", name: "First Battalion", short: "1" } }, { type: "rifles", toe, unit: { id: "two", name: "Second Battalion", short: "2" } }],
  });

  it("counts a regiment with battalions as a brigade, and one without as nothing", () => {
    const c = testContent([regiment(6), infantry("c1", "commonwealth", "C0909")]);
    const { state } = createGame(c, 1);
    const u = state.units["reg"]!;
    expect(sizeOf(u)).toBe("brigade");
    expect(stackPoints(c, u)).toBeGreaterThan(0);
    const bare = { ...u, elements: u.elements.filter((e) => !e.group) };
    expect(sizeOf(bare)).toBe("hq");
    expect(stackPoints(c, bare)).toBe(0);
  });
});
