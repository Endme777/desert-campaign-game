/** The tutorials on the start page: each a practice battle, the rules it is played with, and what the coach says. */
import type { GameContent } from "@desert/engine";
import { airTutorialContent, supplyTutorialContent, tutorialContent } from "@desert/content";
import type { newGame } from "./session";
import type { Step } from "./tutorial";
import { STEPS } from "./tutorial";
import { AIR_STEPS } from "./tutorialAir";
import { SUPPLY_STEPS } from "./tutorialSupply";

export interface Lesson {
  readonly id: "first" | "supply" | "air";
  readonly name: string;
  /** What it teaches, for the start page. */
  readonly about: string;
  readonly content: GameContent;
  readonly rules: Parameters<typeof newGame>[2];
  /** The same dice every time, so that it goes much the same for everybody. */
  readonly seed: number;
  readonly steps: readonly Step[];
}

/** The lessons this copy has the rules for. */
export const LESSONS: readonly Lesson[] = [
  { id: "first", name: "First steps", about: "Start here: move, attack, look after supply and send a patrol.", content: tutorialContent, rules: {}, seed: 1940, steps: STEPS },
  ...(supplyTutorialContent
    ? [{ id: "supply" as const, name: "Supply", about: "The Logistics Game: ships, dumps and truck convoys, and how shells reach your guns.", content: supplyTutorialContent, rules: { logistics: true }, seed: 1940, steps: SUPPLY_STEPS }]
    : []),
  ...(airTutorialContent
    ? [{ id: "air" as const, name: "Air", about: "The Air Game: scouting, bombing with an escort, and getting planes ready again.", content: airTutorialContent, rules: { air: true }, seed: 1940, steps: AIR_STEPS }]
    : []),
];
