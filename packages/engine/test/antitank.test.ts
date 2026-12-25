import { describe, expect, it } from "vitest";
import type { GameContent, GameState, ReplacementPoints, UnitSetup } from "../src/index.js";
import { absorbReplacements, antiTankTargets, apply, createGame, reachableHexes, unitCpa } from "../src/index.js";
import { begin } from "../src/draft.js";
import { infantry, testContent } from "./fixture.js";

function ok(r: ReturnType<typeof apply>): GameState {
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

const antiTank = {
  axisHq: { orgTypes: ["test.rgt"], maxToe: 6, firstToe: 3, onMapShare: 0.67 },
  battalions: { fromTurn: 1, cpa: 10, assault: [[1, 2], [2, 2]] as [number, number][], motorizedToe: 2, footToe: 1 },
};

/** An Axis regiment HQ counter, an anti-tank battalion, and Commonwealth rifle and motor rifle battalions. */
function game(atToe = 6, side: "axis" | "commonwealth" = "axis") {
  const units: UnitSetup[] = [
    { id: "rgt", name: "Test Regiment", side: "axis", size: "brigade", hex: "C0505", morale: 0, orgType: "test.rgt", elements: [{ type: "hq", toe: 1 }] },
    { id: "atb", name: "Test AT Battalion", side: "axis", size: "battalion", hex: "C0505", morale: 0, elements: [{ type: "at-gun", toe: atToe, max: 6 }] },
    { ...infantry("foot", "commonwealth", "C1010") },
    { id: "mot", name: "Motor Rifles", side: "commonwealth", size: "battalion", hex: "C1010", morale: 0, elements: [{ type: "motor-rifles", toe: 6 }] },
  ];
  const base = testContent(units, {
    supply: [
      { side: "axis", hex: "C0505", ammo: 40, fuel: 50 },
      { side: "commonwealth", hex: "C1009", ammo: 40, fuel: 50 },
    ],
  });
  const content: GameContent = { ...base, rules: { ...base.rules, organization: { ...base.rules.organization!, antiTank } } };
  let s = ok(apply(content, createGame(content, 4).state, { type: "ChooseOrder", side: "axis", goFirst: side === "axis" }));
  const pts = (id: string, toe: number, hex: string): ReplacementPoints => ({ id, side, hex, type: "at-gun", toe, unitId: null, trainingLeft: 0 });
  s = { ...s, replacements: [pts("rp-a", 4, side === "axis" ? "C0505" : "C1010"), pts("rp-b", 2, side === "axis" ? "C0505" : "C1010")] };
  return { content, s };
}


describe("anti-tank add-ons (19.8, 19.9)", () => {
  it("gives an Axis infantry HQ a battery of anti-tank guns once its anti-tank units are up to strength (19.81-19.83)", () => {
    const { content, s } = game();
    // A first batch below three points is refused.
    const small = apply(content, s, { type: "AddAntiTank", side: "axis", replacementsId: "rp-b", unitId: "rgt" });
    expect(small.ok).toBe(false);
    const s2 = ok(apply(content, s, { type: "AddAntiTank", side: "axis", replacementsId: "rp-a", unitId: "rgt" }));
    const hq = s2.units["rgt"]!;
    expect(hq.elements.find((e) => e.addOn)).toMatchObject({ type: "at-gun", toe: 0, max: 6 });
    expect(s2.replacements.find((r) => r.id === "rp-a")).toMatchObject({ unitId: "rgt", addOn: true });
    // Now two more points fit: six at most.
    const s3 = ok(apply(content, s2, { type: "AddAntiTank", side: "axis", replacementsId: "rp-b", unitId: "rgt" }));
    expect(s3.replacements.filter((r) => r.unitId === "rgt").reduce((n, r) => n + r.toe, 0)).toBe(6);
    // The HQ still moves while the guns are on their way.
    expect(reachableHexes(content, s3, "rgt").cost.size).toBeGreaterThan(1);
  });

  it("fills the added guns only with points sent to them, and other points only the anti-tank battalion", () => {
    const { content, s } = game(5);
    const s2 = ok(apply(content, s, { type: "AddAntiTank", side: "axis", replacementsId: "rp-a", unitId: "rgt" }));
    // rp-b is meant for the anti-tank battalion's one missing point; the HQ's empty guns never draw it.
    const d = begin(content, { ...s2, replacements: s2.replacements.map((r) => (r.id === "rp-b" ? { ...r, toe: 1, unitId: "atb" } : r)) });
    absorbReplacements(d);
    const after = d.s as GameState;
    expect(after.units["rgt"]!.elements.find((e) => e.addOn)!.toe).toBe(4);
    expect(after.units["atb"]!.elements[0]!.toe).toBe(6);
    expect(after.replacements).toEqual([]);
  });

  it("refuses while an anti-tank unit is below 67% strength (19.82)", () => {
    const { content, s } = game(3);
    const r = apply(content, s, { type: "AddAntiTank", side: "axis", replacementsId: "rp-a", unitId: "rgt" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/up to strength/);
    expect(antiTankTargets(content, s, "axis", "rp-a")).toEqual([]);
  });

  it("moves the HQ at its guns' CPA once they join, and never sends other points there by itself (19.85)", () => {
    const { content, s } = game();
    let s2 = ok(apply(content, s, { type: "AddAntiTank", side: "axis", replacementsId: "rp-a", unitId: "rgt" }));
    // The guns have joined.
    s2 = { ...s2, replacements: s2.replacements.filter((r) => r.id !== "rp-a"), units: { ...s2.units, rgt: { ...s2.units["rgt"]!, elements: s2.units["rgt"]!.elements.map((e) => (e.addOn ? { ...e, toe: 4 } : e)) } } };
    expect(unitCpa(content, s2.units["rgt"]!)).toBe(content.elementTypes["at-gun"]!.cpa);
  });

  it("lets an HQ with battalions attached take guns, and then the slower of them sets its CPA (19.81, 19.85)", () => {
    const { content, s } = game();
    const hq = s.units["rgt"]!;
    const full: GameState = {
      ...s,
      units: {
        ...s.units,
        rgt: {
          ...hq,
          elements: [...hq.elements, { type: "motor-rifles", toe: 6, max: 6, group: "bn" }],
          members: [{ id: "bn", name: "Battalion", short: "Bn", size: "battalion", assignedTo: "rgt" }],
        },
      },
    };
    const s2 = ok(apply(content, full, { type: "AddAntiTank", side: "axis", replacementsId: "rp-a", unitId: "rgt" }));
    const armed = { ...s2.units["rgt"]!, elements: s2.units["rgt"]!.elements.map((e) => (e.addOn ? { ...e, toe: 4 } : e)) };
    const slow: GameContent = { ...content, elementTypes: { ...content.elementTypes, "at-gun": { ...content.elementTypes["at-gun"]!, cpa: 3 } } };
    expect(unitCpa(slow, armed)).toBe(3);
  });

  it("looks at the anti-tank regiment of the formation a battalion belongs to, not one it is only attached to (19.96)", () => {
    const { content, s } = game(6, "commonwealth");
    const bn = s.units["foot"]!;
    const carrier = { ...bn, id: "carrier", name: "Carrier", size: "brigade" as const, assignedTo: null };
    const at = { ...s.units["atb"]!, side: "commonwealth" as const, elements: [{ type: "at-gun", toe: 5, max: 6 }] };
    const state = (own: string, atOf: string): GameState => ({
      ...s,
      units: {
        ...s.units,
        home: { ...carrier, id: "home", name: "Home", elements: [{ type: "hq", toe: 1, max: 1 }], members: [] },
        carrier: {
          ...carrier,
          elements: [{ type: "hq", toe: 1, max: 1 }, { ...bn.elements[0]!, group: "in" }],
          members: [{ id: "in", name: "Inside", short: "In", size: "battalion", assignedTo: own }],
        },
        cwat: { ...at, id: "cwat", assignedTo: atOf },
      },
    });
    const takes = (st: GameState) => apply(content, st, { type: "AddAntiTank", side: "commonwealth", replacementsId: "rp-a", unitId: "carrier", memberId: "in" }).ok;
    expect(takes(state("home", "home"))).toBe(false);
    expect(takes(state("home", "carrier"))).toBe(true);
    expect(takes(state("carrier", "carrier"))).toBe(false);
  });

  it("gives Commonwealth rifle battalions one point and motorized ones two (19.92-19.94), at the infantry's CPA (19.97)", () => {
    const { content, s } = game(6, "commonwealth");
    const targets = antiTankTargets(content, s, "commonwealth", "rp-a");
    expect(targets).toEqual(expect.arrayContaining([{ unitId: "foot", room: 1 }, { unitId: "mot", room: 2 }]));
    const s2 = ok(apply(content, s, { type: "AddAntiTank", side: "commonwealth", replacementsId: "rp-a", unitId: "mot" }));
    // Two points go to the battalion; the other two stay behind on their own.
    expect(s2.replacements.find((r) => r.id === "rp-a")).toMatchObject({ unitId: "mot", toe: 2, addOn: true });
    expect(s2.replacements.filter((r) => r.id !== "rp-b" && r.unitId === null && r.toe === 2)).toHaveLength(1);
    const withGuns = { ...s2.units["mot"]!, elements: s2.units["mot"]!.elements.map((e) => (e.addOn ? { ...e, toe: 2 } : e)) };
    expect(unitCpa(content, withGuns)).toBe(unitCpa(content, s.units["mot"]!));
  });

  it("does not let the Commonwealth add guns before the Game-Turn the rule starts", () => {
    const { content, s } = game(6, "commonwealth");
    const late = { ...content, rules: { ...content.rules, organization: { ...content.rules.organization!, antiTank: { ...antiTank, battalions: { ...antiTank.battalions, fromTurn: 5 } } } } };
    const r = apply(late, s, { type: "AddAntiTank", side: "commonwealth", replacementsId: "rp-a", unitId: "foot" });
    expect(r.ok).toBe(false);
  });
});
