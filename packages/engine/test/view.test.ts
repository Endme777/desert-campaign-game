import { describe, expect, it } from "vitest";
import type { GameState, Unit, UnitSetup } from "../src/index.js";
import { combatToe, createGame, viewFor } from "../src/index.js";
import { infantry, testContent } from "./fixture.js";

/** A formation of three battalions of the same type, so that a type's total differs from a battalion's share. */
const brigade: UnitSetup = {
  id: "bde",
  name: "Test Brigade",
  short: "Bde",
  side: "axis",
  size: "brigade",
  hex: "C0505",
  morale: 0,
  elements: [
    { type: "hq", toe: 1 },
    { type: "rifles", toe: 6 },
    { type: "rifles", toe: 5 },
    { type: "rifles", toe: 4 },
    { type: "field-gun", toe: 3 },
  ],
};

const content = testContent([brigade, infantry("c", "commonwealth", "C1010")]);
const start = createGame(content, 1).state;
const seen = (s: GameState): Unit => viewFor(s, "commonwealth", content).state.units["bde"]!;
const toes = (u: Unit) => u.elements.map((e) => e.toe);
const change = (s: GameState, f: (u: Unit) => Unit): GameState => ({ ...s, units: { ...s.units, bde: f(s.units["bde"]!) } });
const reported = (toe: number): GameState => ({
  ...start,
  intel: { ...start.intel, commonwealth: { bde: { turn: 1, stage: 1, kind: "infantry", motorized: false, toe, hex: "C0505" } } },
});

describe("an enemy unit's strength (3.61)", () => {
  it("is that of the order of battle, each battalion with its own", () => {
    expect(toes(seen(start))).toEqual([1, 6, 5, 4, 3]);
    expect(combatToe(content, seen(start))).toBe(18);
  });

  it("does not show losses or added guns", () => {
    const hit = change(start, (u) => ({ ...u, elements: u.elements.map((e) => ({ ...e, toe: Math.min(e.toe, 1) })) }));
    expect(toes(seen(hit))).toEqual([1, 6, 5, 4, 3]);
    const guns = change(start, (u) => ({ ...u, elements: [...u.elements, { type: "field-gun", toe: 2, max: 2, addOn: true }] }));
    expect(toes(seen(guns))).toEqual([1, 6, 5, 4, 3]);
  });

  it("leaves out what the scenario's options took out of play", () => {
    const less = change(start, (u) => ({ ...u, elements: u.elements.map((e) => (e.type === "field-gun" ? { ...e, toe: 0, max: 0 } : e)) }));
    expect(toes(seen(less))).toEqual([1, 6, 5, 4, 0]);
  });

  it("is what a patrol reported, headquarters aside", () => {
    for (const toe of [1, 7, 9, 18, 20]) expect(combatToe(content, seen(reported(toe)))).toBe(toe);
    expect(combatToe(content, seen(reported(0)))).toBe(1);
  });

  it("follows a battalion that leaves its formation", () => {
    const u = start.units["bde"]!;
    const m = u.members[1]!;
    const alone: Unit = { ...u, id: m.id, members: [], elements: u.elements.filter((e) => e.group === m.id).map(({ group: _g, ...e }) => ({ ...e, toe: 2 })) };
    const s = { ...start, units: { ...start.units, [m.id]: alone } } as GameState;
    expect(toes(viewFor(s, "commonwealth", content).state.units[m.id]!)).toEqual([5]);
  });
});
