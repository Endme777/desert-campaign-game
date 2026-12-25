import { describe, expect, it } from "vitest";
import { createAi, decideLegal } from "@desert/ai";
import { createGame } from "@desert/engine";
import { availableContent } from "../src/index.js";

const content = availableContent.find((c) => c.scenario.id === "italian-advance-1940");

describe.skipIf(!content)("the computer's movement rounds", () => {
  it("do not send a unit without ammunition forward and back again until its fuel is gone", () => {
    const c = content!;
    const ais = { axis: createAi("axis", undefined, c), commonwealth: createAi("commonwealth", undefined, c) };
    let s = createGame(c, 1, { logistics: true }).state;
    let rounds = 0;
    while (s.clock.turn === c.scenario.firstTurn && s.pending.kind !== "gameOver") {
      const { result } = decideLegal(c, s, ais[s.pending.side]);
      if (!result?.ok) throw new Error(`stuck at ${s.pending.kind}`);
      s = result.state;
      rounds = Math.max(rounds, s.clock.segment);
    }
    expect(rounds).toBeLessThan(8);
  }, 60_000);
});
