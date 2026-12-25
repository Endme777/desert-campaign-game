import { describe, expect, it } from "vitest";
import type { GameState } from "@desert/engine";
import { nextStep, roundOf, type OrderQueue } from "../src/orderQueue";

const at = (pending: object, segment = 2) => ({ clock: { turn: 3, stage: 1, half: 0, segment }, pending }) as unknown as GameState;
const moving = at({ kind: "movement", side: "axis", movableUnits: [] });
const asked = at({ kind: "question", side: "axis", question: {} });
const queue: OrderQueue = { left: [{ type: "MoveUnit", side: "axis", unitId: "a2", to: "C0101" }], started: true, round: roundOf(moving) };
const quiet = { busy: false, reading: false, error: false };

describe("orders for a group", () => {
  it("wait for a decision that comes up on the way, then go on", () => {
    expect(nextStep(queue, asked, "axis", quiet)).toBe("wait");
    // An answer that was refused is no reason to give up the others.
    expect(nextStep(queue, asked, "axis", { ...quiet, error: true })).toBe("wait");
    expect(nextStep(queue, moving, "axis", quiet)).toBe("give");
  });

  it("wait while the enemy plays or a report is open", () => {
    expect(nextStep(queue, moving, "axis", { ...quiet, busy: true })).toBe("wait");
    expect(nextStep(queue, moving, "axis", { ...quiet, reading: true })).toBe("wait");
  });

  it("stop when an order fails, when all are given, and when the round is over", () => {
    expect(nextStep(queue, moving, "axis", { ...quiet, error: true })).toBe("stop");
    expect(nextStep({ ...queue, left: [] }, moving, "axis", quiet)).toBe("stop");
    expect(nextStep(queue, at({ kind: "combat", side: "axis" }), "axis", quiet)).toBe("stop");
    expect(nextStep(queue, at({ kind: "movement", side: "axis", movableUnits: [] }, 3), "axis", quiet)).toBe("stop");
    expect(nextStep(queue, at({ kind: "question", side: "axis", question: {} }, 3), "axis", quiet)).toBe("stop");
  });
});
