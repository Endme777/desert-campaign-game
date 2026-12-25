import { describe, expect, it } from "vitest";
import { demoContent } from "@desert/content";
import type { GameEvent } from "@desert/engine";
import { createGame } from "@desert/engine";
import { logLines } from "../src/panels/EventLog.js";

describe("event log", () => {
  it("gives the air missions of a Stage one line for each side and kind", () => {
    const { state } = createGame(demoContent, 1);
    const [a, b] = Object.keys(demoContent.map.hexes) as [string, string];
    const fly = (target: string, planes: number): GameEvent => ({ type: "AirMissionFlown", side: "axis", kind: "bomb", target, planes });
    const stage = (n: number): GameEvent => ({ type: "StageStarted", clock: { ...state.clock, stage: n } }) as GameEvent;
    const log = [stage(1), fly(a, 3), stage(2), fly(a, 4), fly(b, 5)].map((event, n) => ({ n, event }));
    const lines = logLines(log, state, demoContent, "axis");
    expect(lines).toHaveLength(4);
    expect(lines[0]!.text).toContain("9 planes on 2 bombing missions");
    expect(lines[1]!.stage).toBe(true);
    expect(lines[2]!.text).toContain("3 plane(s)");
    expect(new Set(lines.map((l) => l.n)).size).toBe(4);
  });
});
