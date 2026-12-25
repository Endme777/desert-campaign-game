import { describe, expect, it } from "vitest";
import { createGame } from "@desert/engine";
import { availableContent, demoContent } from "@desert/content";
import type { SavedGame } from "../src/session";
import { parseSaveFile, saveFileText } from "../src/session";

describe("save files", () => {
  const state = createGame(demoContent, 1).state;
  const save: SavedGame = { id: "1", contentId: demoContent.id, contentSource: demoContent.source, scenarioName: demoContent.scenario.name, turn: 1, savedAt: "2026-01-01T00:00:00.000Z", human: "axis", state };

  it("carry every field of a save, including ones this version does not know", () => {
    const withMore = { ...save, chronicle: [{ turn: 1, text: "An invented diary line" }] } as SavedGame;
    const back = parseSaveFile(saveFileText(withMore)) as SavedGame & { chronicle?: unknown };
    expect(back.chronicle).toEqual([{ turn: 1, text: "An invented diary line" }]);
    expect(back.state.clock).toEqual(state.clock);
    expect(back.scenarioName).toBe(save.scenarioName);
    expect("kind" in back).toBe(false);
  });

  // The public edition does not have these two scenarios.
  it.skipIf(!availableContent.some((c) => c.id === "campaign-1940"))("from before the full campaigns were renamed still find their scenario", () => {
    for (const id of ["campaign-1940", "campaign-1941"]) {
      const content = availableContent.find((c) => c.id === id)!;
      const old: SavedGame = { ...save, contentId: id, contentSource: "local", scenarioName: "An earlier title", state: createGame(content, 1).state };
      const back = parseSaveFile(saveFileText(old));
      expect(availableContent.find((c) => c.id === back.contentId && c.source === back.contentSource)?.scenario.name).toMatch(/^The Desert War/);
      expect(back.state).toEqual(old.state);
    }
  });

  it("refuse a file that is not a save", () => {
    expect(() => parseSaveFile("{}")).toThrow(/not a saved game file/);
    expect(() => parseSaveFile("null")).toThrow(/not a saved game file/);
    expect(() => parseSaveFile('{"kind"')).toThrow(/damaged/);
  });
});
