import { describe, expect, it } from "vitest";
import { checkInvariants, createAi, decideLegal, DEFAULT_AI_SETTINGS } from "@desert/ai";
import type { GameState } from "@desert/engine";
import { createGame } from "@desert/engine";
import { availableContent } from "../src/index.js";

const MODES = [{}, { logistics: true }, { air: true }, { logistics: true, air: true }];

describe.each(availableContent.map((c) => [c.scenario.name, c] as const))("%s", (_, c) => {
  it("starts in every mode without breaking a rule", () => {
    for (const mode of MODES) {
      const { state } = createGame(c, 1, mode);
      expect(checkInvariants(c, state)).toEqual([]);
      expect(state.result).toBeNull();
    }
  });

  it.each(MODES)("gives both computers something legal to do (%o)", { timeout: 60_000 }, (mode) => {
    const ais = { axis: createAi("axis", DEFAULT_AI_SETTINGS, c), commonwealth: createAi("commonwealth", DEFAULT_AI_SETTINGS, c) };
    let s: GameState = createGame(c, 3, mode).state;
    for (let i = 0; i < 12 && s.pending.kind !== "gameOver"; i++) {
      const { result } = decideLegal(c, s, ais[s.pending.side]);
      if (!result?.ok) throw new Error(result ? result.error : "no decision");
      s = result.state;
    }
    expect(checkInvariants(c, s)).toEqual([]);
  });
});
