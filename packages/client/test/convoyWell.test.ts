import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { GameContent, GameState } from "@desert/engine";
import { apply, createGame } from "@desert/engine";
import { infantry, testContent } from "../../engine/test/fixture.js";
import { describe as describeEvent } from "../src/describe.js";
import { DecisionPanel } from "../src/panels/DecisionPanel.js";

/** The Axis Truck Convoy Movement Phase with one convoy standing on a bir. */
function atConvoys(well: boolean): { content: GameContent; state: GameState } {
  const base = testContent([infantry("c1", "commonwealth", "C1010")]);
  const content: GameContent = {
    ...base,
    map: { ...base.map, ...(well ? { wells: { C0303: "bir" as const } } : {}) },
    rules: { ...base.rules, weather: undefined, breakdown: undefined },
    scenario: { ...base.scenario, lastTurn: 3, logistics: { dumps: [], convoys: [{ side: "axis", hex: "C0303", trucks: { light: 0, medium: 5, heavy: 0 } }] } },
  };
  const { state } = createGame(content, 5, { logistics: true });
  let r = apply(content, state, { type: "ChooseOrder", side: "axis", goFirst: true });
  if (!r.ok) throw new Error(r.error);
  if (r.state.pending.kind === "movement") r = apply(content, r.state, { type: "EndPhase", side: "axis" });
  if (!r.ok) throw new Error(r.error);
  expect(r.state.pending.kind).toBe("convoys");
  return { content, state: r.state };
}

const html = (content: GameContent, state: GameState) =>
  renderToStaticMarkup(
    createElement(DecisionPanel, {
      content, state, human: "axis", busy: false, target: null, orders: {} as never, onOrders: () => {}, retreating: [], onRetreating: () => {},
      dispatch: () => {}, decision: "d", onTarget: () => {}, fight: [], setupPiece: null, setupTrucks: null, onSetupPiece: () => {}, onSetupTrucks: () => {},
    }),
  );

describe("the diary", () => {
  it("speaks of a truck convoy at a well, also when the convoy is gone since", () => {
    const { content, state } = atConvoys(true);
    const drawn = { type: "WellDrawn" as const, unitId: "cv999", side: "axis" as const, hex: "C0303", water: 5 };
    expect(describeEvent(drawn, state, content)).toContain("A truck convoy drew 5 water");
    expect(describeEvent({ ...drawn, water: 0 }, state, content)).toContain("A truck convoy got no water");
  });
});

describe("convoy window", () => {
  it("offers to fill up at a bir, and not where there is no well or the well is known dry (52.13)", () => {
    const { content, state } = atConvoys(true);
    expect(html(content, state)).toContain("fill up with water at the");
    expect(html(content, { ...state, logistics: { ...state.logistics!, depleted: ["C0303"] } })).not.toContain("fill up with water at the");
    const plain = atConvoys(false);
    expect(html(plain.content, plain.state)).not.toContain("fill up with water at the");
  });
});
