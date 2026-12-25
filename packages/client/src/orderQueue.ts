/** Orders for several units, given one after the other as the game allows. */
import type { Command, GameState, Side } from "@desert/engine";

export interface OrderQueue {
  readonly left: readonly Command[];
  readonly started: boolean;
  /** The movement round they were given in. */
  readonly round: string;
}

export const roundOf = (s: GameState): string => `${s.clock.turn}.${s.clock.stage}.${s.clock.half}.${s.clock.segment}`;

/**
 * What to do with the queue now: give the next order, wait, or drop it. A decision that comes up on the way, such as
 * whether a unit attacks the enemy it has caught, only holds the others up: they go on once it is made.
 */
export function nextStep(q: OrderQueue, s: GameState, side: Side, on: { readonly busy: boolean; readonly reading: boolean; readonly error: boolean }): "give" | "wait" | "stop" {
  if (on.busy) return "wait";
  if (roundOf(s) !== q.round || s.pending.kind === "gameOver") return "stop";
  if (s.pending.kind === "question") return "wait";
  if (s.pending.kind !== "movement" || s.pending.side !== side || q.left.length === 0 || (q.started && on.error)) return "stop";
  return on.reading ? "wait" : "give";
}
