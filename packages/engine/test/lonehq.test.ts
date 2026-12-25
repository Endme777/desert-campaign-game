import { describe, expect, it } from "vitest";
import { begin } from "../src/draft.js";
import { resolveAssaults } from "../src/combat.js";
import type { GameContent, GameState, UnitSetup } from "../src/index.js";
import { combatTargets, createGame, reachableHexes, unitStrength, validateOrders } from "../src/index.js";
import { infantry, testContent } from "./fixture.js";

const HQ = "test-hq";

/** The test content with a headquarters type of this much defence. */
function content(units: UnitSetup[], defence: number): GameContent {
  const c = testContent(units, { supply: [{ side: "axis", hex: "C0504", ammo: 40, fuel: 50 }, { side: "commonwealth", hex: "C0507", ammo: 40, fuel: 50 }] });
  const base = c.elementTypes["rifles"]!;
  const hq = { ...base, id: HQ, kind: "hq", assaultOffense: 0, assaultDefense: defence, antiArmor: 0, barrage: 0 };
  return { ...c, elementTypes: { ...c.elementTypes, [HQ]: hq } as GameContent["elementTypes"] };
}

const hq = (toe = 1): UnitSetup => ({ ...infantry("hq", "axis", "C0505"), size: "division", elements: [{ type: HQ, toe }] });
const guns: UnitSetup = { ...infantry("guns", "commonwealth", "C0507"), elements: [{ type: "field-gun", toe: 4 }] };

function setup(units: UnitSetup[], defence = 1): { c: GameContent; s: GameState } {
  const c = content(units, defence);
  return { c, s: createGame(c, 1).state };
}

/** The end of an assault by these units on the headquarters, for each of many throws of the dice. */
function assaults(c: GameContent, s: GameState, units: string[]) {
  return Array.from({ length: 80 }, (_, i) => {
    const d = begin(c, { ...s, rng: { s: (i + 1) * 7919 } });
    resolveAssaults(d, { side: "commonwealth", assaults: [{ target: "C0505", units }], barrages: [] });
    const e = d.events.find((x) => x.type === "CloseAssault");
    if (e?.type !== "CloseAssault") throw new Error("no assault");
    return { e, hq: d.s.units["hq"], state: d.s as GameState };
  });
}

describe("a headquarters with a rating in parentheses (3.33, 15.17, 15.18)", () => {
  it("holds its hex when alone: it has to be assaulted, and guns cannot fire at it", () => {
    const { c, s } = setup([hq(), infantry("c1", "commonwealth", "C0506"), guns]);
    expect(reachableHexes(c, s, "c1").cost.has("C0505")).toBe(false);
    expect(combatTargets(c, s, "commonwealth")).toEqual(["C0505"]);
    expect(validateOrders(c, s, { side: "commonwealth", assaults: [{ target: "C0505", units: ["c1"] }], barrages: [] })).toBeNull();
    expect(validateOrders(c, s, { side: "commonwealth", assaults: [], barrages: [{ target: "C0505", units: ["guns"] }] })).toMatch(/No enemy/);
  });

  it("does not hold it without a rating", () => {
    const { c, s } = setup([hq(), infantry("c1", "commonwealth", "C0506")], 0);
    expect(reachableHexes(c, s, "c1").cost.has("C0505")).toBe(true);
    expect(combatTargets(c, s, "commonwealth")).toEqual([]);
  });

  it("adds nothing to troops, its own or others in the hex", () => {
    const brigade: UnitSetup = { ...infantry("bde", "axis", "C0505"), size: "brigade", elements: [{ type: HQ, toe: 1 }, { type: "rifles", toe: 6 }] };
    const { c, s } = setup([brigade, infantry("a", "axis", "C0404"), infantry("c1", "commonwealth", "C0909")], 50);
    expect(unitStrength(c, s.units["bde"]!).assaultDefense).toBe(unitStrength(c, s.units["a"]!).assaultDefense);
  });

  it("is captured by three to one on losses of 20 percent, which cost the attacker 20 percent less", () => {
    const { c, s } = setup([hq(), infantry("c1", "commonwealth", "C0506")]);
    const all = assaults(c, s, ["c1"]).filter((x) => x.e.attackerRoll > 0);
    for (const { e, hq: left } of all) if (e.defenderLossPct >= 20) expect(left).toBeUndefined();
    expect(all.some((x) => x.e.defenderLossPct >= 20)).toBe(true);
    expect(all.some((x) => x.e.defenderLossPct < 20 && x.hq)).toBe(true);
    const most = Math.max(...c.rules.closeAssault.flatMap((k) => k.attackerLoss.map((b) => b.result)));
    expect(Math.max(...all.map((x) => x.e.attackerLossPct))).toBeLessThanOrEqual(most - 20);
    const taken = all.find((x) => !x.hq)!;
    expect(taken.state.prisoners.reduce((n, p) => n + p.points, 0)).toBe(1);
    expect(taken.state.totals.axis).toMatchObject({ unitsLost: 1, prisoners: 1 });
  });

  it("fights on against less than three to one", () => {
    const { c, s } = setup([hq(3), infantry("c1", "commonwealth", "C0506")]);
    for (const { e, hq: left } of assaults(c, s, ["c1"])) if (e.attackerRoll > 0 && e.defenderLossPct < 100) expect(left).toBeDefined();
  });
});
