/**
 * Where each step of the turn is shown. Steps decided from lists and numbers
 * open in a large window; steps where the player picks or judges hexes and
 * units on the map stay in the side panel, with the map in view. Combat is
 * both: the enemy hex is picked on the map, and the battle for it is planned
 * in a large window (App opens it once a hex is picked).
 */
import type { Decision, Topic } from "@desert/engine";
import { topicOf } from "@desert/engine";

export interface StepInfo {
  readonly name: string;
  readonly view: "window" | "map";
}

/** Every kind of decision has to be listed, so a new one cannot be forgotten. */
export const STEPS: Readonly<Record<Decision["kind"], StepInfo>> = {
  initiative: { name: "Initiative", view: "window" },
  navalConvoys: { name: "Naval convoys", view: "window" },
  production: { name: "Replacements", view: "window" },
  strategicAir: { name: "Strategic air", view: "window" },
  maltaRaid: { name: "Raid on Malta", view: "window" },
  convoys: { name: "Truck convoys", view: "window" },
  setup: { name: "Set up your forces", view: "map" },
  startForts: { name: "Fortifications before play", view: "map" },
  fleet: { name: "Fleet", view: "map" },
  airMissions: { name: "Land support air missions", view: "map" },
  movement: { name: "Movement", view: "map" },
  reaction: { name: "Reaction", view: "map" },
  reserveRelease: { name: "Reserve release", view: "map" },
  retreatBeforeAssault: { name: "Retreat before assault", view: "window" },
  question: { name: "Your decision in combat", view: "window" },
  combat: { name: "Combat", view: "map" },
  patrol: { name: "Patrols", view: "map" },
  gameOver: { name: "End of the scenario", view: "map" },
};

const TOPIC_NAMES: Readonly<Record<Topic, string>> = {
  losses: "Your decision in combat",
  retreat: "Your decision in combat",
  assignment: "Your decision in combat",
  barrage: "Your decision in combat",
  captures: "Captures",
  patrol: "The enemy looks at your troops",
  announce: "Your decision on the march",
  repair: "Repair and towing",
  replacements: "Replacements",
  supply: "Supplies",
  fleet: "The fleet",
  air: "The air war",
  withdrawals: "Units going home",
};

/** What a decision is headed: a choice in the middle of a phase goes by what it is about. */
export function stepName(d: Decision): string {
  return d.kind === "question" ? TOPIC_NAMES[topicOf(d.question)] : STEPS[d.kind].name;
}

/** Whether a choice is made in the middle of a battle, so that what happened there so far matters. */
export function inBattle(d: Decision): boolean {
  return d.kind === "question" && ["losses", "retreat", "assignment", "barrage", "captures"].includes(topicOf(d.question));
}
