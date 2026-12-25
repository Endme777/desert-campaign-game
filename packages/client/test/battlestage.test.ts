import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { demoContent } from "@desert/content";
import type { CombatOrders, GameEvent } from "@desert/engine";
import { createGame, neighbourIds } from "@desert/engine";
import { BattleStage } from "../src/panels/BattleStage.js";

const { state } = createGame(demoContent, 1);
const unit = Object.values(state.units).find((u) => u.side === "axis")!;
const near = neighbourIds(unit.hex)[0]!;
const show = (events: GameEvent[], orders: CombatOrders[] = []) =>
  renderToString(createElement(BattleStage, { content: demoContent, state, human: "axis", records: [{ before: state, orders, events }], onDone() {} })).replace(/<!-- -->/g, "");

describe("battle window", () => {
  it("does not call it an attack when units only give way", () => {
    const html = show([{ type: "ZocFallback", unitId: unit.id, from: unit.hex, to: near }]);
    expect(html).toContain("Falling back from");
    expect(html).toContain("Axis falls back (you)");
    expect(html).not.toContain("attacks");
  });

  it("names attacker and defender in a real battle", () => {
    const html = show([{ type: "Barrage", side: "commonwealth", target: unit.hex, strength: 3, roll: 21, result: "none", losses: [] } as GameEvent]);
    expect(html).toContain("Battle for");
    expect(html).toContain("Commonwealth attacks");
    expect(html).toContain("Axis defends (you)");
  });
});
