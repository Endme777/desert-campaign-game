import type { GameContent } from "@desert/engine";
import { demoContent } from "./demo.js";
import { loadLocalContent } from "./local.js";
import { makeAirTutorial, makeSupplyTutorial, makeTutorial } from "./tutorial.js";

/** An invented map for the tests; players do not see it. */
export { demoContent } from "./demo.js";
export { edition } from "./edition.js";
export { glossary } from "./glossary.js";
export type { GlossaryEntry } from "./glossary.js";
export { guide, guideEntry } from "./guide.js";
export type { GuideEntry } from "./guide.js";
export { TUTORIAL_HEXES } from "./tutorial.js";

/** Every scenario. */
export const availableContent: readonly GameContent[] = loadLocalContent();

const base = availableContent[0] ?? demoContent;

/** The practice battles of the tutorials: not in the list of scenarios, because they have a place of their own on the start page. */
export const tutorialContent: GameContent = makeTutorial(base);
/** Absent in a copy without the full supply rules or the air rules. */
export const supplyTutorialContent: GameContent | null = base.rules.logistics ? makeSupplyTutorial(base) : null;
export const airTutorialContent: GameContent | null = base.rules.air && base.rules.logistics && base.rules.supply.airGame ? makeAirTutorial(base) : null;
