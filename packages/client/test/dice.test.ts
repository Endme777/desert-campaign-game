import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { demoContent } from "@desert/content";
import type { DiceThrow, GameEvent, GameState } from "@desert/engine";
import { createGame, viewFor } from "@desert/engine";
import { isPrivateToEnemy } from "../src/describe.js";
import { diceSummary, tellDice } from "../src/dice.js";
import { DiceMark } from "../src/panels/DiceMark.js";
import { logLines } from "../src/panels/EventLog.js";

const { state } = createGame(demoContent, 1);
const morale = (side: "axis" | "commonwealth"): DiceThrow => ({ kind: "morale", side, dice: [5, 3], tens: true, got: -2 });
const mark = (rolls: readonly DiceThrow[] | undefined) => renderToString(createElement(DiceMark, { rolls, human: "axis" })).replace(/<!-- -->/g, "");

describe("dice in words", () => {
  it("reads the dice with what was added, needed and what came of it", () => {
    const [g] = tellDice([{ kind: "nightSearch", side: "axis", dice: [3], mods: [{ why: "nightFighter", by: -2 }], atMost: 1, got: true }], "axis");
    expect(g!.note).toBe("Needed 1 or less");
    expect(g!.rows[0]).toMatchObject({ reading: "3 \u2212 2 (night fighters) = 1", outcome: "found", won: true });
    expect(tellDice([morale("axis")], "axis")[0]!.rows[0]!.reading).toBe("5 and 3, read as 53");
  });

  it("does not give away enemy rolls that show hidden things", () => {
    const [own, enemy] = tellDice([morale("axis"), morale("commonwealth")], "axis");
    expect(own!.rows).toHaveLength(1);
    expect(enemy!.rows).toHaveLength(0);
    expect(enemy!.secret).toBeTruthy();
    expect(diceSummary([morale("commonwealth")], "axis")).not.toContain("53");
    // What a plane needs to hit would tell how good the enemy's pilot is, whoever fires.
    for (const side of ["axis", "commonwealth"] as const) {
      const text = JSON.stringify(tellDice([{ kind: "airFire", side, dice: [4, 1], tens: true, atMost: 43, got: true }], "axis"));
      expect(text).toContain("41");
      expect(text).not.toContain("43");
    }
    const guards: DiceThrow = { kind: "raidGuards", side: "axis", dice: [6, 5], atLeast: 9, got: true };
    expect(JSON.stringify(tellDice([guards], "axis"))).not.toContain("needed 9");
    expect(tellDice([guards], "commonwealth")[0]!.note).toBe("Needed 9 or more");
  });

  it("keeps a raider that slips by from the side that did not see it", () => {
    const e = { type: "RaiderSpotted", unitId: "r", side: "commonwealth", hex: "C0101", roll: 5, eliminated: false } as GameEvent;
    expect(isPrivateToEnemy(e, state, "axis")).toBe(true);
    expect(isPrivateToEnemy({ ...e, eliminated: true } as GameEvent, state, "axis")).toBe(false);
  });

  it("shows the convoys' tonnage roll to the Axis alone", () => {
    const tonnage = { 1: [{ kind: "tonnage", side: "axis", dice: [4], got: 9000 } as DiceThrow] };
    const s: GameState = { ...state, rolls: { ...state.rolls, tonnage } };
    expect(viewFor(s, "axis").state.rolls?.tonnage).toEqual(tonnage);
    expect(viewFor(s, "commonwealth").state.rolls).not.toHaveProperty("tonnage");
  });
});

describe("the mark", () => {
  it("shows the dice of one throw, the number of several, and nothing without any", () => {
    expect(mark(undefined)).toBe("");
    expect(mark([])).toBe("");
    expect(mark([morale("axis")]).match(/<svg/g)).toHaveLength(2);
    expect(mark([morale("axis"), morale("axis"), morale("commonwealth")])).toContain("\u00d73");
    expect(mark([morale("commonwealth")])).toContain("?</text>");
  });
});

describe("the log", () => {
  it("puts draws on wells in one line with all their dice", () => {
    const unit = Object.values(state.units).find((u) => u.side === "axis")!;
    const draw = (n: number): GameEvent => ({ type: "WellDrawn", unitId: unit.id, side: "axis", hex: unit.hex, water: n * 10, dice: [{ kind: "wellDraw", side: "axis", dice: [n], got: n * 10 }] });
    const lines = logLines([draw(2), draw(3)].map((event, n) => ({ n, event })), state, demoContent, "axis");
    expect(lines).toHaveLength(1);
    expect(lines[0]!.text).toContain("50 water in all");
    expect(lines[0]!.dice!.map((t) => [t.dice[0], t.what])).toEqual([[2, unit.name], [3, unit.name]]);
    expect(logLines([{ n: 1, event: draw(2) }], state, demoContent, "commonwealth")).toHaveLength(0);
  });
});
