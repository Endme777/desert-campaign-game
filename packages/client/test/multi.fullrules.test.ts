import { expect, test } from "vitest";
import { playedByTwo } from "./multi.helper";

// In a file of its own so that it runs beside the other long game.
test("two players, each seeing only their side's view, play with the Logistics and Air Games", () => {
  expect(playedByTwo(true, 400).commands).toBeGreaterThan(100);
}, 240_000);
