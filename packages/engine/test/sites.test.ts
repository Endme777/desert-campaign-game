import { describe, expect, it } from "vitest";
import type { Command, GameContent, GameEvent, GameState, HexId, ProjectKind, UnitSetup } from "../src/index.js";
import { apply, constructionError, createGame, facilityBombed, facilityHit, facilityLevel, freeWater, linkAt, railheadOf, repairFacilities, stepCost } from "../src/index.js";
import { infantry, testContent } from "./fixture.js";

function ok(r: ReturnType<typeof apply>): GameState {
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

const sappers = (id: string, hex: string, side: "axis" | "commonwealth" = "commonwealth", size: "company" | "battalion" = "company"): UnitSetup => ({ id, name: id, side, size, hex, morale: 0, elements: [{ type: "sappers", toe: 2 }] });

/** Road along row 05 to C0504, unfinished on to C0508; railroad along row 03 to C0304, unbuilt on to C0307. */
function content(units: UnitSetup[]): GameContent {
  const c = testContent([infantry("far", "axis", "C1010"), ...units], { control: { C0202: "commonwealth" }, supply: [] });
  const line = (row: string, from: number, to: number) => Array.from({ length: to - from }, (_, i) => [`C${row}0${from + i}`, `C${row}0${from + i + 1}`] as [HexId, HexId]);
  const unfinishedRoads = line("05", 4, 8);
  const sites = c.rules.construction!.sites!;
  return {
    ...c,
    map: {
      ...c.map,
      unfinishedRoads,
      tracks: unfinishedRoads,
      railroads: [...line("03", 1, 4), ...line("09", 1, 3)],
      unfinishedRailroads: line("03", 4, 7),
      places: [
        { name: "Village", hex: "C0202", kind: "village" },
        { name: "Other", hex: "C0204", kind: "village" },
        { name: "City", hex: "C0208", kind: "city", majorCity: true, fortification: 3 },
        { name: "Third", hex: "C0206", kind: "town" },
      ],
    },
    rules: { ...c.rules, weather: undefined, construction: { ...c.rules.construction!, sites: { ...sites, rail: { ...sites.rail, builders: ["rr1", "rr2"] } } } },
    scenario: { ...c.scenario, lastTurn: 4, railhead: { commonwealth: "C0304" } },
  };
}

function start(c: GameContent, patch: (s: GameState) => GameState = (s) => s): GameState {
  const { state } = createGame(c, 1);
  return ok(apply(c, { ...patch(state), pending: { kind: "initiative", side: "commonwealth" } }, { type: "ChooseOrder", side: "commonwealth", goFirst: true }));
}
const build = (c: GameContent, s: GameState, kind: ProjectKind, ...units: string[]) => ok(apply(c, s, { type: "StartConstruction", side: "commonwealth", kind, units }));
/** To the Commonwealth's movement of the next Stage. */
function nextStage(c: GameContent, s: GameState): GameState {
  const from = `${s.clock.turn}.${s.clock.stage}`;
  for (let i = 0; i < 30; i++) {
    const p = s.pending;
    if (`${s.clock.turn}.${s.clock.stage}` !== from && p.kind === "movement" && p.side === "commonwealth") return s;
    const cmd: Command = p.kind === "initiative" ? { type: "ChooseOrder", side: p.side, goFirst: p.side === "commonwealth" } : p.kind === "movement" ? { type: "EndPhase", side: p.side } : { type: "SubmitPatrols", side: "axis", patrols: [] };
    s = ok(apply(c, s, cmd));
  }
  throw new Error("no next Stage");
}

describe("building roads (24.5)", () => {
  it("lets infantry build one hex and engineers in strength three, and the road then moves like any other", () => {
    const c = content([infantry("i", "commonwealth", "C0505"), infantry("weak", "commonwealth", "C0507", 2), sappers("e", "C0506"), sappers("b", "C0506", "commonwealth", "battalion")]);
    const s = start(c);
    expect(stepCost(c, "vehicle", "C0504", "C0505", s)).toBe(1); // a track until it is built
    expect(constructionError(c, s, "commonwealth", "road", ["weak"])).toMatch(/3 or more/);
    expect(build(c, s, "road", "i").projects[0]!.hexes).toEqual(["C0505"]);
    expect(build(c, s, "road", "e").projects[0]!.hexes).toEqual(["C0506"]);
    let t = build(c, s, "road", "b");
    expect([...t.projects[0]!.hexes!].sort()).toEqual(["C0505", "C0506", "C0507"]);
    t = nextStage(c, t);
    expect(stepCost(c, "vehicle", "C0504", "C0505", t)).toBe(0.5);
    expect(stepCost(c, "vehicle", "C0506", "C0507", t)).toBe(0.5);
    expect(stepCost(c, "vehicle", "C0507", "C0508", t)).toBe(1); // its far end is not built
    expect(constructionError(c, t, "commonwealth", "road", ["e"])).toMatch(/finished/);
  });

  it("only follows the unfinished roads of the map and stays out of the enemy's reach", () => {
    const c = content([sappers("off", "C0701"), sappers("near", "C0508"), infantry("a", "axis", "C0509")]);
    const s = start(c);
    expect(constructionError(c, s, "commonwealth", "road", ["off"])).toMatch(/no unfinished road/);
    expect(constructionError(c, s, "commonwealth", "road", ["near"])).toMatch(/enemy-controlled/);
  });
});

describe("the railroad (24.6)", () => {
  it("is laid by the railroad companies alone, in order, in two Stages or one with both", () => {
    const c = content([sappers("rr1", "C0305"), sappers("rr2", "C0305"), sappers("e", "C0305")]);
    let s = start(c);
    expect(constructionError(c, s, "commonwealth", "railroad", ["e"])).toMatch(/railroad construction companies/);
    expect(constructionError(c, s, "commonwealth", "minefield", ["rr1"])).toMatch(/only work on railroads/);
    expect(freeWater(c, "commonwealth", "C0305", s)).toBe(false);
    let one = nextStage(c, build(c, s, "railroad", "rr1"));
    expect(one.works?.rails ?? []).toEqual([]);
    one = nextStage(c, one);
    expect(one.works?.rails).toEqual(["C0305"]);
    s = nextStage(c, build(c, s, "railroad", "rr1", "rr2"));
    expect(s.works?.rails).toEqual(["C0305"]);
    expect(linkAt(c, s.works, "C0304", "C0305")?.rail).toBe(true);
    expect(linkAt(c, s.works, "C0305", "C0306")?.rail ?? false).toBe(false);
    expect(railheadOf(c, s, "commonwealth", () => true)).toBe("C0305");
    expect(freeWater(c, "commonwealth", "C0305", s)).toBe(true);
    expect(constructionError(c, s, "commonwealth", "railroad", ["rr1"])).toMatch(/C0306/);
  });

  it("does not send trains to a hex without troops in front of the enemy", () => {
    const c = content([infantry("i", "commonwealth", "C0303")]);
    const s: GameState = { ...start(c), works: { ...start(c).works, rails: ["C0305", "C0306"] } as NonNullable<GameState["works"]> };
    const at = (...there: [string, HexId][]) => railheadOf(c, { ...s, units: { ...s.units, ...Object.fromEntries(there.map(([id, hex]) => [id, { ...s.units[id]!, hex }])) } }, "commonwealth", () => true);
    expect(at()).toBe("C0306");
    expect(at(["far", "C0308"])).toBe("C0305");
    expect(at(["far", "C0307"])).toBe("C0304");
    expect(at(["far", "C0307"], ["i", "C0305"])).toBe("C0305");
  });

  it("can be destroyed and mended, and the old separate line never runs", () => {
    const c = content([infantry("i", "commonwealth", "C0303"), sappers("e", "C0304")]);
    let s = start(c);
    expect(freeWater(c, "commonwealth", "C0902", s)).toBe(false);
    expect(freeWater(c, "commonwealth", "C0303", s)).toBe(true);
    s = nextStage(c, build(c, s, "railCut", "i"));
    expect(linkAt(c, s.works, "C0302", "C0303")?.rail).toBe(false);
    expect(freeWater(c, "commonwealth", "C0303", s)).toBe(false);
    expect(constructionError(c, s, "commonwealth", "railRepair", ["i"])).toMatch(/engineers/);
    s = nextStage(c, build(c, s, "railRepair", "e"));
    expect(linkAt(c, s.works, "C0302", "C0303")?.rail).toBe(true);
  });
});

describe("repair facilities (24.8)", () => {
  it("are built in towns and villages, two at most, and can be taken down or destroyed", () => {
    const c = content([sappers("e1", "C0202"), sappers("e2", "C0204"), sappers("e3", "C0206"), sappers("e4", "C0702")]);
    let s = start(c);
    expect(constructionError(c, s, "commonwealth", "repairFacility", ["e4"])).toMatch(/villages/);
    s = build(c, build(c, s, "repairFacility", "e1"), "repairFacility", "e2");
    expect(constructionError(c, s, "commonwealth", "repairFacility", ["e3"])).toMatch(/No more than 2/);
    s = nextStage(c, nextStage(c, s));
    expect(repairFacilities(c, s)).toEqual([{ hex: "C0202", kind: "temporary", side: "commonwealth" }, { hex: "C0204", kind: "temporary", side: "commonwealth" }]);
    expect(s.control["C0204"]).toBe("commonwealth");
    const down = nextStage(c, build(c, s, "dismantleFacility", "e1"));
    expect(repairFacilities(c, down).map((f) => f.hex)).toEqual(["C0204"]);
    // An enemy unit that takes the village may destroy the other.
    const axis = { ...s, units: { ...s.units, far: { ...s.units["far"]!, hex: "C0204" } }, pending: { kind: "movement", side: "axis", movableUnits: [] } } as GameState;
    expect(repairFacilities(c, ok(apply(c, axis, { type: "DestroyFacility", side: "axis", unitId: "far" }))).map((f) => f.hex)).toEqual(["C0202"]);
    expect(apply(c, s, { type: "DestroyFacility", side: "commonwealth", unitId: "e1" }).ok).toBe(false);
  });

  it("costs supplies in the Logistics Game and gives some back", () => {
    const base = content([sappers("e1", "C0202")]);
    const c: GameContent = { ...base, scenario: { ...base.scenario, logistics: { ...base.scenario.logistics, dumps: [{ side: "commonwealth", hex: "C0202", ammo: 0, fuel: 200, stores: 300, water: 100 }], convoys: [] } as GameContent["scenario"]["logistics"] } };
    const { state } = createGame(c, 1, { logistics: true });
    const s = { ...state, pending: { kind: "movement", side: "commonwealth", movableUnits: [] } } as GameState;
    const stock = (x: GameState) => x.logistics!.dumps.find((y) => y.hex === "C0202")!;
    const poor = { ...s, logistics: { ...s.logistics!, dumps: s.logistics!.dumps.map((x) => ({ ...x, stores: 99 })) } };
    expect(constructionError(c, poor, "commonwealth", "repairFacility", ["e1"])).toMatch(/100 stores and 60 fuel/);
    const t = build(c, s, "repairFacility", "e1");
    expect([stock(t).stores, stock(t).fuel]).toEqual([stock(s).stores - 100, stock(s).fuel - 60]);
  });

  it("suffer from bombs: closed for the Stage in a village, worse in a city until rebuilt", () => {
    const c = content([sappers("e", "C0208")]);
    const s = start(c, (x) => ({ ...x, control: { ...x.control, C0208: "commonwealth" }, workshops: { list: [{ hex: "C0202", kind: "temporary", side: "commonwealth" }, { hex: "C0208", kind: "major", side: "commonwealth" }] } }));
    const events: GameEvent[] = [];
    const d = { content: c, s: JSON.parse(JSON.stringify(s)), events } as unknown as Parameters<typeof facilityBombed>[0];
    expect(facilityBombed(d, "C0208")).toBe(false);
    expect(facilityBombed(d, "C0202")).toBe(true);
    d.s.fortLevels["C0208"] = 1;
    facilityHit(d, "C0208", 1);
    let t = d.s as GameState;
    expect(t.workshops?.out).toEqual(["C0202"]);
    expect(constructionError(c, t, "commonwealth", "rebuildFacility", ["e"])).toMatch(/fortifications first/);
    t = { ...t, fortLevels: { C0208: 3 } };
    expect(facilityLevel(c, t, "C0208")).toBe(1);
    t = nextStage(c, build(c, t, "rebuildFacility", "e"));
    expect(facilityLevel(c, t, "C0208")).toBe(3);
    expect(t.workshops?.out).toBeUndefined();
  });
});
