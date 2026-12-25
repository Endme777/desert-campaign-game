import { describe, expect, it } from "vitest";
import type { GameState, Side } from "@desert/engine";
import { airAvailable, apply, createGame, logisticsAvailable, setupProblems } from "@desert/engine";
import { availableContent } from "../src/index.js";

describe("what a side places itself", () => {
  for (const content of availableContent.filter((c) => c.scenario.setup)) {
    it(`starts where it may in ${content.scenario.name}`, { timeout: 60_000 }, () => {
      const both: Side[] = ["axis", "commonwealth"];
      const modes = [{}, ...(logisticsAvailable(content) ? [{ logistics: true }] : []), ...(airAvailable(content) ? [{ logistics: true, air: true }] : []), ...(airAvailable(content, false) ? [{ air: true }] : [])];
      for (const mode of modes) {
        let s: GameState = createGame(content, 1, { ...mode, setup: both }).state;
        while (s.pending.kind === "setup") {
          const { side } = s.pending;
          expect(setupProblems(content, s).map((x) => `${x.piece.group} ${x.piece.start}: ${x.error}`)).toEqual([]);
          const r = apply(content, s, { type: "FinishSetup", side });
          if (!r.ok) throw new Error(r.error);
          s = r.state;
        }
      }
    });
  }
});
