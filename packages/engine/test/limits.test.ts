import { expect, it } from "vitest";
import type { GameContent, GameState } from "../src/index.js";
import { americanTanks, cpBudget, createGame, facilityOf, fieldHit, forbiddenFor, moveClass, operating } from "../src/index.js";
import { infantry, tanks, testContent } from "./fixture.js";

const change = (s: GameState, f: (x: any) => void): GameState => {
  const x = JSON.parse(JSON.stringify(s));
  f(x);
  return x;
};

it("makes battalions with American tanks alone smaller from a Game-Turn on (4.46)", () => {
  const base = testContent([tanks("c1", "commonwealth", "C0505", 10), tanks("c2", "commonwealth", "C0506", 10), infantry("a1", "axis", "C0101")]);
  const c: GameContent = { ...base, rules: { ...base.rules, organization: { ...base.rules.organization!, americanTanks: { side: "commonwealth", fromTurn: 2, types: ["medium-tank"], max: 9 } } } };
  const s = change(createGame(c, 1).state, (x) => (x.units.c2.elements[0].toe = 6));
  const run = (turn: number) => {
    const x = change(s, (y) => (y.clock.turn = turn));
    americanTanks({ content: c, s: x, events: [] } as never);
    return ["c1", "c2"].map((id) => [x.units[id]!.elements[0]!.toe, x.units[id]!.elements[0]!.max]);
  };
  expect(run(1)).toEqual([[10, 10], [6, 10]]);
  // Points beyond the new strength stay until they are lost.
  expect(run(2)).toEqual([[10, 9], [6, 9]]);
});

it("closes the west to a side (8.19)", () => {
  const base = testContent([infantry("c1", "commonwealth", "C0505")]);
  const shut = forbiddenFor({ ...base, scenario: { ...base.scenario, westLimit: { commonwealth: 70 } } }, "commonwealth");
  expect([shut("C0503"), shut("C0504")]).toEqual([true, false]);
});

it("keeps a field and a flying boat facility in one hex apart (24.79, 36.4)", () => {
  const c = testContent([]);
  const fields = [{ hex: "C0505", kind: "alighting", level: 1, max: 1 }, { hex: "C0505", kind: "strip", level: 1, max: 1 }];
  expect(facilityOf(c, fields, { hex: "C0505", planes: [] })?.kind).toBe("strip");
  expect(fieldHit(fields, "C0505")?.kind).toBe("strip");
  expect(fieldHit([fields[0]!], "C0505")?.kind).toBe("alighting");
  // Guns find nothing to hit at an alighting area.
  expect(fieldHit([fields[0]!], "C0505", true)).toBeUndefined();
  const sq = (id: string) => ({ id, side: "axis", nation: "german", hex: "C0505", planes: [], pilots: [], returning: [] });
  const state = change(createGame(c, 1).state, (x) => (x.air = { facilities: fields, squadrons: [sq("s1"), sq("s2")], missions: [] }));
  expect(state.air!.squadrons.map((s) => operating(c, state, s))).toEqual([true, false]);
  // Nobody uses the strip while it becomes an airfield.
  const work = change(state, (x) => x.projects.push({ id: "p", side: "axis", hex: "C0505", kind: "airfield", stages: 0, needed: 3, units: [] }));
  expect(operating(c, work, work.air!.squadrons[0]!)).toBe(false);
});

it("counts guns with a CPA of ten or less as a unit on foot: half as much again at the most (8.17)", () => {
  const base = testContent([{ ...infantry("g1", "axis", "C0505"), elements: [{ type: "field-gun", toe: 4 }] }]);
  const budget = (cpa: number) => {
    const c: GameContent = { ...base, elementTypes: { ...base.elementTypes, "field-gun": { ...base.elementTypes["field-gun"]!, cpa, fuel: 0 } } };
    const u = { ...createGame(c, 1).state.units["g1"]!, cohesion: 10 };
    return [moveClass(c, u), cpBudget(c, { ...createGame(c, 1).state, units: { g1: u } }, u)];
  };
  expect(budget(8)).toEqual(["foot", 12]);
  expect(budget(20)[0]).toBe("vehicle");
});
