import { expect, it } from "vitest";
import type { GameState } from "../src/index.js";
import { createGame, upgradeState } from "../src/index.js";
import { infantry, testContent } from "./fixture.js";

it("carries a bomb pin saved on the whole unit over to each of its elements (41.31)", () => {
  const content = testContent([infantry("a", "axis", "C0303"), infantry("b", "axis", "C0304")]);
  const { state } = createGame(content, 1);
  const old = JSON.parse(JSON.stringify(state)) as GameState & { units: Record<string, { airPinned?: boolean }> };
  old.units.a!.airPinned = true;
  const s = upgradeState(old);
  expect(s.units.a!.elements.every((e) => e.toe <= 0 || e.airPinned)).toBe(true);
  expect("airPinned" in s.units.a!).toBe(false);
  expect(s.units.b!.elements.some((e) => e.airPinned)).toBe(false);
});
