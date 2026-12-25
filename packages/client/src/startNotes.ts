import type { Scenario, Side } from "@desert/engine";

/** The scenario's start-screen warnings that apply to this player and choice of supply rules. */
export function startNotesFor(scenario: Scenario, human: Side, abstractSupply: boolean): string[] {
  return (scenario.startNotes ?? []).filter((n) => (!n.side || n.side === human) && (!n.abstractSupply || abstractSupply)).map((n) => n.text);
}
