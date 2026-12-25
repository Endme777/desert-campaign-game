import type { GameContent } from "@desert/engine";
import { loadLocalContent } from "./local.js";

/** An invented map for the tests; players do not see it. */
export { demoContent } from "./demo.js";
export { edition } from "./edition.js";
export { glossary } from "./glossary.js";
export type { GlossaryEntry } from "./glossary.js";
export { guide, guideEntry } from "./guide.js";
export type { GuideEntry } from "./guide.js";

/** Every scenario. */
export const availableContent: readonly GameContent[] = loadLocalContent();
