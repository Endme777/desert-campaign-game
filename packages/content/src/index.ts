import type { GameContent } from "@desert/engine";
import { demoContent } from "./demo.js";
import { loadLocalContent } from "./local.js";
import { makeTutorial } from "./tutorial.js";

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

/** The practice battle of the tutorial: not in the list of scenarios, because it has a place of its own on the start page. */
export const tutorialContent: GameContent = makeTutorial(availableContent[0] ?? demoContent);
