/** Units in an enemy zone of control have to attack or fall back: is that seen to by the orders drawn up so far? */
import type { GameContent, GameState, Obligation } from "@desert/engine";
import { holdingOff } from "@desert/engine";
import type { OrdersDraft } from "./panels/DecisionPanel";

/** A probe is not counted: at bad odds it does not meet the duty, and the odds are often unknown. */
export function dutyMet(content: GameContent, state: GameState, duty: Obligation, orders: OrdersDraft): boolean {
  if (Object.entries(orders).some(([hex, o]) => (hex === duty.hex || o.also === duty.hex) && o.assault.length > 0 && !o.probe)) return true;
  const guns = orders[duty.hex]?.barrage ?? [];
  return guns.length > 0 && holdingOff(content, state, guns) >= Math.max(duty.holdOff, 1e-6);
}
