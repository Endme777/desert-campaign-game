import { describe, expect, it } from "vitest";
import type { GameContent, GameState, UnitSetup } from "@desert/engine";
import { apply, createGame } from "@desert/engine";
import { aboutToFall, planDummies, planExpedient, planReorganize, shiftGoals } from "@desert/ai";
import { infantry, tanks, testContent } from "../../engine/test/fixture.js";

function ok(r: ReturnType<typeof apply>): GameState {
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

/** Invented positions: a Commonwealth dump with one battalion, Axis units closing in. */
function logisticsGame(units: UnitSetup[]): { content: GameContent; state: GameState } {
  const base = testContent(units);
  const content: GameContent = {
    ...base,
    rules: { ...base.rules, weather: undefined },
    scenario: {
      ...base.scenario,
      lastTurn: 3,
      logistics: {
        dumps: [
          { side: "commonwealth", hex: "C0505", ammo: 100, fuel: 100, stores: 100, water: 500 },
          { side: "axis", hex: "C0101", ammo: 100, fuel: 100, stores: 100, water: 500 },
        ],
        convoys: [],
      },
    },
  };
  const s = createGame(content, 1, { logistics: true }).state;
  return { content, state: ok(apply(content, s, { type: "ChooseOrder", side: "axis", goFirst: false })) };
}

describe("the computer's field expedients and dummies", () => {
  it("blows a dump the enemy is about to take, and leaves one it can hold", () => {
    const threatened = logisticsGame([infantry("c1", "commonwealth", "C0505"), tanks("a1", "axis", "C0506"), tanks("a2", "axis", "C0507")]);
    expect(aboutToFall(threatened.content, threatened.state, "commonwealth", "C0505")).toBe(true);
    const cmd = planExpedient(threatened.content, threatened.state, "commonwealth");
    expect(cmd).toMatchObject({ type: "BlowDump", side: "commonwealth", unitId: "c1" });
    expect(apply(threatened.content, threatened.state, cmd!).ok).toBe(true);
    const held = logisticsGame([infantry("c1", "commonwealth", "C0505"), infantry("c2", "commonwealth", "C0505"), tanks("a1", "axis", "C0507")]);
    expect(aboutToFall(held.content, held.state, "commonwealth", "C0505")).toBe(false);
    expect(planExpedient(held.content, held.state, "commonwealth")?.type).not.toBe("BlowDump");
  });

  it("sets up a dummy dump with a unit near the front, but not under the enemy's nose", () => {
    const g = logisticsGame([infantry("c1", "commonwealth", "C0505"), infantry("c2", "commonwealth", "C0305"), tanks("a1", "axis", "C0309")]);
    // First dummy tank battalions with units that have no tanks, then the dump.
    let s = g.state;
    const done: string[] = [];
    for (let cmd = planDummies(g.content, s, "commonwealth"); cmd && done.length < 6; cmd = planDummies(g.content, s, "commonwealth")) {
      done.push(cmd.type === "StartConstruction" ? cmd.kind : cmd.type);
      s = ok(apply(g.content, s, cmd));
    }
    expect(done).toContain("dummyTanks");
    expect(done).toContain("BuildDummyDump");
    expect(s.dummyTanks.filter((t) => t.side === "commonwealth").length).toBeLessThanOrEqual(g.content.rules.patrol!.maxDummyTanks!);
    expect(s.logistics!.dumps.filter((x) => x.dummy && x.hex === "C0305")).toHaveLength(1);
  });
});

describe("the computer's minefields", () => {
  it("has engineers lay a real minefield near a scoring place it holds, and a dummy elsewhere when not outnumbered", () => {
    const sappers = (id: string, hex: string): UnitSetup => ({ id, name: id, side: "commonwealth", size: "company", hex, morale: 0, elements: [{ type: "sappers", toe: 2 }] });
    // Two battalions in hand against one enemy: not outnumbered, so a dummy away from the scoring place. Engineers do not count.
    const base = testContent([sappers("e1", "C0505"), infantry("c2", "commonwealth", "C0504"), infantry("c3", "commonwealth", "C0504"), infantry("a1", "axis", "C0509")]);
    const at = (vpHex: string): GameContent => ({
      ...base,
      scenario: { ...base.scenario, control: { ...base.scenario.control, [vpHex]: "commonwealth" }, victoryPoints: { name: "Points", locations: [{ name: "Town", hexes: [vpHex], points: { axis: 10, commonwealth: 10 } }] } },
    });
    const kindFor = (vpHex: string) => {
      const c = at(vpHex);
      let s = ok(apply(c, createGame(c, 1).state, { type: "ChooseOrder", side: "axis", goFirst: false }));
      // Past the dummy tank battalions to the minefield.
      for (let i = 0; i < 5; i++) {
        const cmd = planDummies(c, s, "commonwealth");
        if (!cmd || cmd.type !== "StartConstruction") return null;
        if (cmd.kind !== "dummyTanks") return cmd.kind;
        s = ok(apply(c, s, cmd));
      }
      return null;
    };
    expect(kindFor("C0503")).toBe("minefield");
    expect(kindFor("C0101")).toBe("dummyMinefield");
  });
});

describe("the computer's reorganization", () => {
  it("takes an independent battalion standing with a formation into a free place, attaching then assigning it", () => {
    const bde: UnitSetup = { id: "bde", name: "Brigade", side: "commonwealth", size: "brigade", hex: "C0505", morale: 0, orgType: "test.bde", elements: [{ type: "hq", toe: 1 }, { type: "rifles", toe: 6 }] };
    const base = testContent([bde, infantry("c1", "commonwealth", "C0505"), infantry("a1", "axis", "C0110")]);
    const content: GameContent = {
      ...base,
      rules: { ...base.rules, organization: { ...base.rules.organization!, chart: { "test.bde": [{ places: [{ of: ["infantry"] }, { of: ["infantry"] }] }] } } },
    };
    let s = ok(apply(content, createGame(content, 1).state, { type: "ChooseOrder", side: "axis", goFirst: false }));
    const attach = planReorganize(content, s, "commonwealth");
    expect(attach).toEqual({ type: "Attach", side: "commonwealth", unitId: "c1", parentId: "bde" });
    s = ok(apply(content, s, attach!));
    const assign = planReorganize(content, s, "commonwealth");
    expect(assign).toEqual({ type: "Assign", side: "commonwealth", parentId: "bde", memberId: "c1" });
    s = ok(apply(content, s, assign!));
    expect(planReorganize(content, s, "commonwealth")).toBe(null);
  });

  it("sends a unit due a historical change of assignment (19.24) to its new formation's hex", () => {
    const div: UnitSetup = { id: "div", name: "New Division", side: "axis", size: "division", hex: "C0505", morale: 0, elements: [{ type: "hq", toe: 1 }] };
    const rgt: UnitSetup = { id: "rgt", name: "Test Regiment", side: "axis", size: "battalion", hex: "C0202", morale: 0, elements: [{ type: "rifles", toe: 6 }] };
    const base = testContent([div, rgt, infantry("c1", "commonwealth", "C1010")]);
    const c: GameContent = { ...base, scenario: { ...base.scenario, historicalShifts: [{ unitId: "rgt", to: "div", fromTurn: 1, toTurn: 1 }] } };
    const goals = (on: boolean) => shiftGoals(c, createGame(c, 1, { optional: { historicalShifts: on } }).state, "axis");
    expect(goals(true).get("rgt")).toBe("C0505");
    expect(goals(false).size).toBe(0);
  });
});
