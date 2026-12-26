import { describe, expect, it } from "vitest";
import type { GameEvent, GameState } from "@desert/engine";
import { createGame } from "@desert/engine";
import { createAi, DEFAULT_AI_SETTINGS, decideLegal } from "@desert/ai";
import { demoContent } from "@desert/content";
import { turnDate, turnTrack } from "../src/turnTrack";
import { fightEvents } from "../src/session";
import { battlesOf } from "../src/combatReport";

const demo = demoContent;

describe("turn bar", () => {
  it("dates the Game-Turns by the campaign calendar", () => {
    expect(turnDate(1)).toBe("3rd week of September 1940");
    expect(turnDate(2)).toBe("4th week of September 1940");
    expect(turnDate(3)).toBe("1st week of October 1940");
    expect(turnDate(15)).toBe("1st week of January 1941");
  });

  it("always marks one stage, and one phase within an Operations Stage, through a whole game", () => {
    const ais = { axis: createAi("axis", DEFAULT_AI_SETTINGS, demo), commonwealth: createAi("commonwealth", DEFAULT_AI_SETTINGS, demo) };
    let state: GameState = createGame(demo, 3, {}).state;
    const seen = new Set<string>();
    for (let i = 0; i < 5000 && state.pending.kind !== "gameOver"; i++) {
      const t = turnTrack(state);
      expect(t.stages).toHaveLength(9);
      expect(t.stages.filter((x) => x.progress === "now" && x.used)).toHaveLength(1);
      if (t.phases.length > 0) expect(t.phases.filter((x) => x.progress === "now" && x.used)).toHaveLength(1);
      expect(t.next).toBeTruthy();
      seen.add(state.pending.kind);
      const r = decideLegal(demo, state, ais[state.pending.side]).result!;
      if (!r.ok) throw new Error(r.error);
      state = r.state;
    }
    expect(state.pending.kind).toBe("gameOver");
    expect(seen.has("initiative") && seen.has("movement")).toBe(true);
    // Neither the Air nor the Logistics Game was on.
    const t = turnTrack(state);
    expect(t.stages.filter((x) => !x.used).map((x) => x.label)).toEqual(["Strategic air", "Stores", "Air recovery"]);
  }, 60_000);
});

describe("combat results", () => {
  const barrage: GameEvent = { type: "Barrage", side: "axis", target: "A0101", strength: 3, roll: 22, result: "none", losses: [] };
  const lost = (unitId: string): GameEvent => ({ type: "UnitEliminated", unitId, name: unitId, side: "axis", reason: "test" });

  it("takes the combat of a command and nothing from the phases after it", () => {
    expect(fightEvents([barrage, lost("a"), { type: "PhaseEnded", side: "axis" }, lost("b")])).toEqual([barrage, lost("a")]);
    expect(fightEvents([lost("a")])).toEqual([]);
    // A combat that stopped for a choice: who was lost before the next stop belongs to its report.
    expect(fightEvents([lost("a"), { type: "PhaseEnded", side: "axis" }, lost("b")], true)).toEqual([lost("a")]);
  });

  it("gathers events by the hex fought over", () => {
    const other: GameEvent = { ...barrage, target: "A0202" };
    expect(battlesOf([barrage, lost("a"), other, barrage]).map((b) => [b.hex, b.events.length])).toEqual([
      ["A0101", 3],
      ["A0202", 1],
    ]);
  });
});
