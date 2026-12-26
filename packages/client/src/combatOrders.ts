/** Which combat orders the events of a command belong to. */
import type { CombatOrders, Command, GameState } from "@desert/engine";

export interface OrdersGiven {
  readonly given: CombatOrders | null;
  /** Both sides knew of them before: the defender could fall back first. */
  readonly announced: boolean;
}

export function ordersOf(prev: GameState, cmd: Command): OrdersGiven {
  // An answer goes on with the command it interrupted.
  const orders = prev.resume ? prev.resume.start.pendingCombat : prev.pendingCombat;
  const order = prev.resume?.cmd ?? cmd;
  // Without a retreat before assault to wait for, the whole combat is this one command.
  return { given: orders ?? (order.type === "SubmitCombat" ? order : null), announced: !!orders };
}
