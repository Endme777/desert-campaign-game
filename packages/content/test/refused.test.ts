import { describe, expect, it } from "vitest";
import type { Command, UnitSetup } from "@desert/engine";
import { createGame } from "@desert/engine";
import type { Ai } from "@desert/ai";
import { createAi, decideLegal } from "@desert/ai";
import { testContent } from "../../engine/test/fixture.js";

const unit = (id: string, side: UnitSetup["side"], hex: string): UnitSetup => ({ id, name: id, side, size: "battalion", hex, morale: 0, elements: [{ type: "rifles", toe: 5 }] });

describe("orders of the computer that the game refuses", () => {
  const c = testContent([unit("a1", "axis", "C0505"), unit("c1", "commonwealth", "C1010")]);
  const moving = () => {
    let s = createGame(c, 1).state;
    const ais = { axis: createAi("axis", undefined, c), commonwealth: createAi("commonwealth", undefined, c) };
    while (s.pending.kind !== "movement") s = (decideLegal(c, s, ais[(s.pending as { side: "axis" | "commonwealth" }).side]).result as { state: typeof s }).state;
    return { s, side: s.pending.side };
  };

  it("never bring the game to a halt: its movement ends instead", () => {
    const { s, side } = moving();
    const wrong: Command = { type: "MoveUnit", side, unitId: "nobody", to: "C0101" };
    const stubborn = { name: "stubborn", decide: () => wrong, rejected: () => {} } as unknown as Ai;
    const d = decideLegal(c, s, stubborn);
    expect(d.cmd).toEqual({ type: "EndMovement", side });
    expect(d.result?.ok).toBe(true);
  });

  it("are not given again in the same segment", () => {
    const { s, side } = moving();
    const ai = createAi(side, undefined, c);
    const given = new Set<string>();
    for (let i = 0; i < 30; i++) {
      const cmd = ai.decide({ state: s } as unknown as Parameters<Ai["decide"]>[0])!;
      if (cmd.type === "EndMovement" || cmd.type === "EndPhase") return;
      expect(given.has(JSON.stringify(cmd))).toBe(false);
      given.add(JSON.stringify(cmd));
      ai.rejected!(cmd, "no");
    }
  });
});
