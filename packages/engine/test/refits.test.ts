import { describe, expect, it } from "vitest";
import type { GameContent, GameState, UnitSetup } from "../src/index.js";
import { apply, createGame, refitError, viewFor } from "../src/index.js";
import { begin } from "../src/draft.js";
import { advanceRefits } from "../src/refits.js";
import { infantry, testContent } from "./fixture.js";

function ok(r: ReturnType<typeof apply>): GameState {
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

const guns: UnitSetup = { id: "regt", name: "Field regiment", side: "commonwealth", size: "battalion", hex: "C0505", morale: 1, assignedTo: "div", elements: [{ type: "field-gun", toe: 5, max: 6 }] };
const div: UnitSetup = { id: "div", name: "Division", side: "commonwealth", size: "division", hex: "C0506", morale: 1, orgType: "test.armd", elements: [{ type: "light-tank", toe: 1 }] };
const at: UnitSetup = { ...guns, id: "at", name: "Anti-tank regiment", elements: [{ type: "pak", toe: 6 }] };

function game() {
  const base = testContent([infantry("foot", "axis", "C1010", 4), guns, div, at], { supply: [{ side: "commonwealth", hex: "C0505", ammo: 40, fuel: 50 }] });
  const gun = base.elementTypes["field-gun"]!;
  const common = { side: "commonwealth" as const, place: "Town", hexes: ["C0505", "C0504"], fromTurn: 1 };
  const content: GameContent = {
    ...base,
    elementTypes: { ...base.elementTypes, pak: { ...gun, id: "pak", kind: "antitank" }, sp: { ...gun, id: "sp", armor: 2 }, sppak: { ...gun, id: "sppak", kind: "antitank", armor: 1 } },
    rules: {
      ...base.rules,
      organization: {
        ...base.rules.organization!,
        refits: [
          { ...common, id: "free", units: ["regt", "other"], from: ["field-gun"], to: "sp", stages: 3, free: true, assignedTo: "test.armd", notBefore: { "*": { turn: 2, stage: 2 } } },
          { ...common, id: "swap", units: ["at"], from: ["pak"], to: "sppak", stages: 2 },
        ],
      },
    },
  };
  const s = ok(apply(content, createGame(content, 4).state, { type: "ChooseOrder", side: "axis", goFirst: false }));
  return { content, s };
}

/** The Organization Phase of a Stage. */
const phase = (content: GameContent, s: GameState, turn: number, stage: number): GameState => {
  const d = begin(content, { ...s, clock: { ...s.clock, turn, stage } as GameState["clock"] });
  advanceRefits(d);
  return d.s as GameState;
};
const shape = (s: GameState, id: string) => s.units[id]!.elements.map((e) => [e.type, e.toe, e.max]);

describe("refitting regiments with self-propelled guns (4.43)", () => {
  it("gives one regiment of an armored division free guns after its time in the town", () => {
    const { content, s } = game();
    let t = ok(apply(content, s, { type: "StartRefit", side: "commonwealth", ruleId: "free", regimentId: "regt" }));
    expect(viewFor(t, "axis", content).state.refits).toEqual([]);
    // Two of its guns are lost meanwhile: it still gets as many as it had.
    t = { ...t, units: { ...t.units, regt: { ...t.units["regt"]!, elements: [{ type: "field-gun", toe: 3, max: 6 }] } } };
    t = phase(content, t, 1, 2);
    t = phase(content, t, 1, 3);
    t = phase(content, t, 2, 1);
    // The time is up, but it is too early in the war.
    expect(shape(t, "regt")).toEqual([["field-gun", 3, 6]]);
    t = phase(content, t, 2, 2);
    expect(shape(t, "regt")).toEqual([["sp", 5, 5], ["field-gun", 0, 1]]);
    expect(t.refits).toBeUndefined();
    expect(refitError(content, t, "commonwealth", "free", "regt")).toMatch(/Only one/);
  });

  it("needs the division, and breaks off when the regiment leaves", () => {
    const { content, s } = game();
    const free = { ...s, units: { ...s.units, regt: { ...s.units["regt"]!, assignedTo: null } } };
    expect(refitError(content, free, "commonwealth", "free", "regt")).toMatch(/armored division/);
    expect(refitError(content, { ...s, units: { ...s.units, regt: { ...s.units["regt"]!, hex: "C0601" } } }, "commonwealth", "free", "regt")).toMatch(/Town/);
    let t = ok(apply(content, s, { type: "StartRefit", side: "commonwealth", ruleId: "free", regimentId: "regt" }));
    t = ok(apply(content, t, { type: "MoveUnit", side: "commonwealth", unitId: "regt", to: "C0504" }));
    expect(t.refits).toHaveLength(1);
    t = ok(apply(content, t, { type: "MoveUnit", side: "commonwealth", unitId: "regt", to: "C0503" }));
    expect(t.refits).toBeUndefined();
    expect(refitError(content, t, "commonwealth", "free", "regt")).toMatch(/Town/);
  });

  it("changes anti-tank guns for replacement points that wait with the regiment, as often as wanted", () => {
    const { content, s } = game();
    expect(refitError(content, s, "commonwealth", "swap", "at")).toMatch(/points/);
    const points = { id: "p", side: "commonwealth" as const, hex: "C0505", type: "sppak", toe: 4, unitId: null, trainingLeft: 0 };
    let t = ok(apply(content, { ...s, replacements: [points] }, { type: "StartRefit", side: "commonwealth", ruleId: "swap", regimentId: "at" }));
    t = phase(content, t, 1, 2);
    t = phase(content, t, 1, 3);
    expect(shape(t, "at")).toEqual([["sppak", 4, 4], ["pak", 2, 2]]);
    expect(t.replacements).toMatchObject([{ type: "pak", toe: 4, unitId: null, trainingLeft: 0 }]);
    expect(refitError(content, { ...t, replacements: [...t.replacements, points] }, "commonwealth", "swap", "at")).toBeNull();
  });
});
