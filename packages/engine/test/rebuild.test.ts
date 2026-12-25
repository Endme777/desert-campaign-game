import { describe, expect, it } from "vitest";
import { removeDestroyed } from "../src/combat.js";
import { begin } from "../src/draft.js";
import type { GameContent, GameState, ReplacementPoints, Unit, UnitSetup } from "../src/index.js";
import { apply, bareHeadquarters, createGame, rebuildError, rebuildTargets, viewFor } from "../src/index.js";
import { infantry, testContent } from "./fixture.js";

const HQ = "test-hq";

function content(units: UnitSetup[]): GameContent {
  const c = testContent(units);
  const base = c.elementTypes["rifles"]!;
  return { ...c, elementTypes: { ...c.elementTypes, [HQ]: { ...base, id: HQ, kind: "hq" }, sappers: { ...base, id: "sappers", kind: "engineer" } } as GameContent["elementTypes"] };
}

const division: UnitSetup = { ...infantry("div", "axis", "C0505"), size: "division", elements: [{ type: HQ, toe: 1 }] };
const battalion = (id: string, hex = "C0506"): UnitSetup => ({ ...infantry(id, "axis", hex), assignedTo: "div" });
const points = (toe: number, more: Partial<ReplacementPoints> = {}): ReplacementPoints => ({ id: "rp", side: "axis", hex: "C0303", type: "rifles", toe, unitId: null, trainingLeft: 0, ...more });
const foe = infantry("c1", "commonwealth", "C1010");

/** The Axis at the start of its movement, with replacement points on the map. */
function start(units: UnitSetup[], pts: ReplacementPoints): { c: GameContent; s: GameState } {
  const c = content([...units, foe]);
  const r = apply(c, createGame(c, 1).state, { type: "ChooseOrder", side: "axis", goFirst: true });
  if (!r.ok) throw new Error(r.error);
  return { c, s: { ...r.state, replacements: [pts] } };
}

/** The state after these units lost everything they had. */
function lose(c: GameContent, s: GameState, ...ids: string[]): GameState {
  const units = { ...s.units };
  for (const id of ids) units[id] = { ...units[id]!, elements: units[id]!.elements.map((e) => ({ ...e, toe: 0 })) };
  const d = begin(c, { ...s, units });
  removeDestroyed(d, "test");
  return d.s as GameState;
}

const rebuild = (c: GameContent, s: GameState, unitId: string) => apply(c, s, { type: "RebuildUnit", side: "axis", unitId, replacementsId: "rp" });

describe("rebuilding lost units", () => {
  it("revives a headquarters with two infantry points while half its units are left (19.63)", () => {
    const { c, s: s0 } = start([division, battalion("b1"), battalion("b2"), battalion("b3", "C0507"), battalion("b4", "C0507")], points(5));
    const s = lose(c, s0, "div", "b1", "b2");
    expect(s.units["div"]).toBeUndefined();
    const r = rebuild(c, s, "div");
    if (!r.ok) throw new Error(r.error);
    const hq = r.state.units["div"]! as Unit;
    expect(hq.hex).toBe("C0303");
    expect(bareHeadquarters(c, hq)).toBe(true);
    expect(r.state.replacements.map((x) => x.toe)).toEqual([3]);
    expect(["b3", "b4"].map((id) => r.state.units[id]!.assignedTo)).toEqual(["div", "div"]);
    expect(r.state.lost).toEqual([]);
  });

  it("does not revive it with fewer units, with those that joined another, or without the points", () => {
    const units = [division, battalion("b1"), battalion("b2"), battalion("b3", "C0507"), battalion("b4", "C0507")];
    const { c, s } = start(units, points(5));
    expect(rebuildError(c, lose(c, s, "div", "b1", "b2", "b3"), "axis", "div", "rp")).toMatch(/half/);
    const two = lose(c, s, "div", "b1", "b2");
    expect(rebuildError(c, two, "axis", "div", "rp")).toBeNull();
    const other = { ...two, units: { ...two.units, b3: { ...two.units["b3"]!, assignedTo: "b4" } } };
    expect(rebuildError(c, other, "axis", "div", "rp")).toMatch(/half/);
    for (const p of [points(1), points(5, { trainingLeft: 1 }), points(5, { type: "field-gun" })]) expect(rebuildError(c, { ...two, replacements: [p] }, "axis", "div", "rp")).not.toBeNull();
  });

  it("counts units lost before the headquarters against it", () => {
    const { c, s } = start([division, battalion("b1"), battalion("b2"), battalion("b3", "C0507")], points(5));
    const later = lose(c, lose(c, s, "b1", "b2"), "div");
    expect(rebuildError(c, later, "axis", "div", "rp")).toMatch(/1 of the 3/);
  });

  it("rebuilds units of one or two points and engineers, but no others (19.62, 23.12)", () => {
    const small: UnitSetup = { ...infantry("small", "axis", "C0505", 2) };
    const sappers: UnitSetup = { ...infantry("eng", "axis", "C0506"), elements: [{ type: "sappers", toe: 3 }] };
    const { c, s: s0 } = start([small, sappers, infantry("big", "axis", "C0507", 3), infantry("rest", "axis", "C0508")], points(5));
    const s = lose(c, s0, "small", "eng", "big");
    expect(rebuildTargets(c, s, "axis", "rp").map((x) => x.unit.id).sort()).toEqual(["eng", "small"]);
    const r = rebuild(c, s, "small");
    if (!r.ok) throw new Error(r.error);
    expect(r.state.units["small"]!.elements.map((e) => e.toe)).toEqual([2]);
    expect(r.state.replacements.map((x) => x.toe)).toEqual([3]);
    expect(rebuild(c, r.state, "small").ok).toBe(false);
  });

  it("remembers small units lost inside a formation that fights on", () => {
    const brigade: UnitSetup = { ...infantry("bde", "axis", "C0505"), size: "brigade", elements: [{ type: HQ, toe: 1 }, { type: "rifles", toe: 6 }, { type: "rifles", toe: 2 }] };
    const { c, s: s0 } = start([brigade], points(5));
    const u = s0.units["bde"]!;
    const d = begin(c, { ...s0, units: { ...s0.units, bde: { ...u, elements: u.elements.map((e, i) => (i === 2 ? { ...e, toe: 0 } : e)) } } });
    removeDestroyed(d, "test");
    const r = rebuild(c, d.s as GameState, "bde.2");
    if (!r.ok) throw new Error(r.error);
    expect(r.state.units["bde.2"]).toMatchObject({ hex: "C0303", assignedTo: "bde", members: [] });
  });

  it("is not told to the enemy", () => {
    const { c, s } = start([infantry("small", "axis", "C0505", 2), infantry("rest", "axis", "C0508")], points(5));
    const after = lose(c, s, "small");
    expect(viewFor(after, "axis", c).state.lost).toHaveLength(1);
    expect(viewFor(after, "commonwealth", c).state.lost).toEqual([]);
  });
});
