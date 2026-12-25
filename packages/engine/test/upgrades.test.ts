import { describe, expect, it } from "vitest";
import type { GameContent, GameState, ReplacementPoints, UnitSetup } from "../src/index.js";
import { absorbReplacements, apply, createGame, upgradeTargets } from "../src/index.js";
import { begin } from "../src/draft.js";
import { infantry, testContent } from "./fixture.js";

function ok(r: ReturnType<typeof apply>): GameState {
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

const scout = { kind: "recce" as const, cpa: 45, barrage: 0, antiArmor: 0, armor: 1, vulnerability: 0, assaultOffense: 2, assaultDefense: 3, fuel: 1 };

function game(cars: UnitSetup, side: "axis" | "commonwealth" = "axis") {
  const base = testContent([cars, infantry("foot", "commonwealth", "C1010", 4)], {
    supply: [
      { side: "axis", hex: "C0505", ammo: 40, fuel: 50 },
      { side: "commonwealth", hex: "C1009", ammo: 40, fuel: 50 },
    ],
  });
  const content: GameContent = {
    ...base,
    elementTypes: {
      ...base.elementTypes,
      cars: { id: "cars", name: "Cars", ...scout },
      "cars+": { id: "cars+", name: "Cars, upgraded", ...scout, antiArmor: 1, assaultOffense: 3 },
      "rifles+": { ...base.elementTypes["rifles"]!, id: "rifles+" },
    },
    rules: {
      ...base.rules,
      organization: {
        ...base.rules.organization!,
        upgrades: [
          { side: "axis", fromTurn: 1, from: ["cars"], with: ["light-tank"], notIn: { orgTypes: ["test.div"], units: [] } },
          { side: "commonwealth", fromTurn: 1, from: ["rifles"], with: ["rifles"], whole: true, untrained: true },
        ],
      },
    },
  };
  let s = ok(apply(content, createGame(content, 4).state, { type: "ChooseOrder", side: "axis", goFirst: side === "axis" }));
  const pts = (id: string, toe: number): ReplacementPoints => ({ id, side, hex: side === "axis" ? "C0505" : "C1010", type: side === "axis" ? "light-tank" : "rifles", toe, unitId: null, trainingLeft: side === "axis" ? 0 : 3 });
  s = { ...s, replacements: [pts("a", 3), pts("b", 3)] };
  return { content, s };
}

const cars = (toe: number, more: Partial<UnitSetup> = {}): UnitSetup => ({ id: "ac", name: "Cars", side: "axis", size: "battalion", hex: "C0505", morale: 0, elements: [{ type: "cars", toe, max: 6 }], ...more });

const absorb = (content: GameContent, s: GameState): GameState => {
  const d = begin(content, s);
  absorbReplacements(d);
  return d.s as GameState;
};

const shape = (s: GameState, id: string) => s.units[id]!.elements.map((e) => [e.type, e.toe, e.max]);

describe("upgrading units with replacement points (20.5, 20.77)", () => {
  it("fills lost points first and then takes the place of ordinary ones, never above full strength", () => {
    const { content, s } = game(cars(5));
    const s2 = ok(apply(content, s, { type: "SendUpgrade", side: "axis", replacementsId: "a", unitId: "ac" }));
    const s3 = absorb(content, s2);
    // One point fills the gap, two replace cars.
    expect(shape(s3, "ac")).toEqual([["cars", 3, 3], ["cars+", 3, 3]]);
    expect(s3.replacements.map((r) => r.id)).toEqual(["b"]);
  });

  it("opens the place of a lost upgraded point to ordinary ones", () => {
    const { content, s } = game(cars(6));
    const s2 = absorb(content, ok(apply(content, s, { type: "SendUpgrade", side: "axis", replacementsId: "a", unitId: "ac" })));
    const hurt: GameState = { ...s2, units: { ...s2.units, ac: { ...s2.units["ac"]!, elements: s2.units["ac"]!.elements.map((e) => (e.type === "cars+" ? { ...e, toe: 1 } : e)) } } };
    expect(shape(absorb(content, hurt), "ac")).toEqual([["cars", 3, 5], ["cars+", 1, 1]]);
  });

  it("leaves the units of infantry divisions as they are (20.51)", () => {
    const { content, s } = game(cars(6, { orgType: "test.div" }));
    expect(apply(content, s, { type: "SendUpgrade", side: "axis", replacementsId: "a", unitId: "ac" }).ok).toBe(false);
    expect(upgradeTargets(content, s, "axis", "a")).toEqual([]);
  });

  it("raises an infantry unit all at once, with points that need no training (20.77)", () => {
    const { content, s } = game(cars(6), "commonwealth");
    const s2 = ok(apply(content, s, { type: "SendUpgrade", side: "commonwealth", replacementsId: "a", unitId: "foot" }));
    expect(s2.replacements.find((r) => r.id === "a")!.trainingLeft).toBe(0);
    // Three points are too few for a battalion of four.
    const waiting = absorb(content, s2);
    expect(shape(waiting, "foot")).toEqual([["rifles", 4, 4]]);
    const s3 = ok(apply(content, waiting, { type: "SendUpgrade", side: "commonwealth", replacementsId: "b", unitId: "foot" }));
    const s4 = absorb(content, s3);
    expect(shape(s4, "foot")).toEqual([["rifles+", 4, 4]]);
    // The two points not needed stay behind.
    expect(s4.replacements.reduce((n, r) => n + r.toe, 0)).toBe(2);
  });
});
