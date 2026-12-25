import { describe, expect, it } from "vitest";
import { begin } from "../src/draft.js";
import { resolveAssaults } from "../src/combat.js";
import type { GameContent, GameState, UnitSetup } from "../src/index.js";
import { assaultError, createGame, previewDifferential, strengthInHex, unitStrength, validateOrders, zocSources } from "../src/index.js";
import { infantry, testContent } from "./fixture.js";

const FLAK = "test-flak";

/** The test content with a flak gun whose ratings are in parentheses, strong enough to notice when they count. */
function setup(units: UnitSetup[], rating = 5): { c: GameContent; s: GameState } {
  const base = testContent(units, { supply: [{ side: "axis", hex: "C0504", ammo: 90, fuel: 50 }, { side: "commonwealth", hex: "C0507", ammo: 90, fuel: 50 }] });
  const gun = { ...base.elementTypes["aa-gun"]!, id: FLAK, antiArmor: 5, assaultOffense: rating, assaultDefense: rating, bracketedAssault: true, bracketedAntiArmor: true };
  const c = { ...base, elementTypes: { ...base.elementTypes, [FLAK]: gun } as GameContent["elementTypes"] };
  return { c, s: createGame(c, 1).state };
}

const flak = (hex: string, side: "axis" | "commonwealth" = "axis", toe = 4): UnitSetup => ({ ...infantry("flak", side, hex), elements: [{ type: FLAK, toe }] });

function assaults(c: GameContent, s: GameState, units: string[]) {
  return Array.from({ length: 80 }, (_, i) => {
    const d = begin(c, { ...s, rng: { s: (i + 1) * 7919 } });
    resolveAssaults(d, { side: "commonwealth", assaults: [{ target: "C0505", units }], barrages: [] });
    const e = d.events.find((x) => x.type === "CloseAssault");
    if (e?.type !== "CloseAssault") throw new Error("no assault");
    return { e, state: d.s as GameState };
  });
}

describe("ratings in parentheses (14.15, 15.17, 15.18, 46.12)", () => {
  it("count while the flak is alone, and for nothing beside troops with ratings of their own", () => {
    const alone = setup([flak("C0505"), infantry("c1", "commonwealth", "C0506")]);
    expect(strengthInHex(alone.c, alone.s, alone.s.units["flak"]!)).toMatchObject({ assaultOffense: 20, assaultDefense: 20, antiArmor: 20 });
    const both = setup([flak("C0505"), infantry("a1", "axis", "C0505"), infantry("c1", "commonwealth", "C0506")]);
    // The infantry has no anti-armor rating, so the guns keep theirs.
    expect(strengthInHex(both.c, both.s, both.s.units["flak"]!)).toMatchObject({ assaultOffense: 0, assaultDefense: 0, antiArmor: 20 });
    const without = setup([infantry("a1", "axis", "C0505"), infantry("c1", "commonwealth", "C0506")]);
    const odds = (x: { c: GameContent; s: GameState }) => previewDifferential(x.c, x.s, [x.s.units["c1"]!], "C0505");
    expect(odds(both)).toBe(odds(without));
    expect(odds(alone)).not.toBe(odds(both));
  });

  it("count for nothing inside a formation with troops, nor for its zone of control", () => {
    const { c, s } = setup([{ ...infantry("a1", "axis", "C0505"), elements: [{ type: "rifles", toe: 1 }, { type: FLAK, toe: 4 }] }, infantry("c1", "commonwealth", "C0909")]);
    const rifle = c.elementTypes["rifles"]!;
    expect(unitStrength(c, s.units["a1"]!).assaultDefense).toBe(rifle.assaultDefense);
    const strict = { ...c, rules: { ...c.rules, zoc: { ...c.rules.zoc, minStackPoints: 0, minDefenseRaw: rifle.assaultDefense + 1 } } };
    expect(zocSources(strict, s, "axis").has("C0505")).toBe(false);
  });

  it("still count beside engineers, who are no combat unit", () => {
    const { c, s } = setup([flak("C0505"), { ...infantry("e1", "axis", "C0505"), elements: [{ type: "sappers", toe: 1 }] }, infantry("c1", "commonwealth", "C0909")]);
    expect(strengthInHex(c, s, s.units["flak"]!).assaultDefense).toBe(20);
  });

  it("do not fire at armor beside anti-tank guns", () => {
    const { c, s } = setup([flak("C0505"), { ...infantry("at", "axis", "C0505"), elements: [{ type: "at-gun", toe: 2 }] }, infantry("c1", "commonwealth", "C0506")]);
    expect(strengthInHex(c, s, s.units["flak"]!).antiArmor).toBe(0);
    expect(strengthInHex(c, s, s.units["at"]!).antiArmor).toBeGreaterThan(0);
  });

  it("let flak attack only from a hex without other troops", () => {
    const orders = { side: "commonwealth" as const, assaults: [{ target: "C0505", units: ["flak"] }], barrages: [] };
    const alone = setup([infantry("a1", "axis", "C0505"), flak("C0506", "commonwealth")]);
    expect(validateOrders(alone.c, alone.s, orders)).toBeNull();
    const beside = setup([infantry("a1", "axis", "C0505"), flak("C0506", "commonwealth"), infantry("c1", "commonwealth", "C0506")]);
    expect(validateOrders(beside.c, beside.s, orders)).toMatch(/15\.17/);
    expect(assaultError(beside.c, beside.s.units["flak"]!)).toBeNull();
  });

  it("spare the flak the losses of an assault it had no part in", () => {
    const { c, s } = setup([flak("C0505"), infantry("a1", "axis", "C0505"), infantry("c1", "commonwealth", "C0506")]);
    const hit = assaults(c, s, ["c1"]).filter((x) => x.e.defenderLosses.length > 0);
    expect(hit.length).toBeGreaterThan(0);
    for (const x of hit) expect(x.e.defenderLosses.map((l) => l.unitId)).toEqual(["a1"]);
  });

  it("give flak on its own up at three to one on losses of 20 percent, but not at less", () => {
    const weak = setup([flak("C0505", "axis", 1), infantry("c1", "commonwealth", "C0506")], 1);
    const lost = assaults(weak.c, weak.s, ["c1"]).filter((x) => x.e.attackerRoll > 0 && x.e.defenderLossPct >= 20);
    expect(lost.length).toBeGreaterThan(0);
    for (const x of lost) expect(x.state.units["flak"]).toBeUndefined();
    const strong = setup([flak("C0505", "axis", 5), infantry("c1", "commonwealth", "C0506")], 5);
    const held = assaults(strong.c, strong.s, ["c1"]).filter((x) => x.e.defenderLossPct >= 20 && x.e.defenderLossPct < 100);
    for (const x of held) expect(x.e.surrendered).toEqual([]);
  });
});
