import { describe, expect, it } from "vitest";
import type { UnitSetup } from "@desert/engine";
import { createGame, neighbourIds } from "@desert/engine";
import { createAi, decideLegal } from "@desert/ai";
import { testContent } from "../../engine/test/fixture.js";

const unit = (id: string, side: UnitSetup["side"], hex: string, size: UnitSetup["size"], toe: number): UnitSetup => ({ id, name: id, side, size, hex, morale: 0, elements: [{ type: "rifles", toe }] });

describe("the computer's besieged garrison", () => {
  it("leaves no enemy hex next to it alone when it has no way back (10.36)", () => {
    const ring = neighbourIds("C0606");
    const c = testContent([
      ...ring.map((h, i) => unit(`a${i}`, "axis", h, "brigade", 5)),
      ...ring.map((_, i) => unit(`c${i}`, "commonwealth", "C0606", "battalion", 5 + (i % 2))),
    ]);
    let s = createGame(c, 1).state;
    const ais = { axis: createAi("axis", undefined, c), commonwealth: createAi("commonwealth", undefined, c) };
    let fought = 0;
    for (let i = 0; i < 400 && s.pending.kind !== "gameOver" && fought === 0; i++) {
      const side = s.pending.side as "axis" | "commonwealth";
      const combat = s.pending.kind === "combat" && side === "commonwealth" ? s.pending : null;
      const d = decideLegal(c, s, ais[side]);
      if (!d.cmd || !d.result?.ok) throw new Error(`no legal move for ${side}`);
      if (combat && combat.obligations.length > 1 && d.cmd.type === "SubmitCombat") {
        fought++;
        const dealtWith = new Set(d.cmd.assaults.map((a) => a.target));
        expect(combat.obligations.map((o) => o.hex).filter((h) => !dealtWith.has(h))).toEqual([]);
      }
      s = d.result.state;
    }
    expect(fought).toBe(1);
  });
});
