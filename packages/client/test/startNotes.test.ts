import { describe, expect, it } from "vitest";
import type { Scenario } from "@desert/engine";
import { startNotesFor } from "../src/startNotes.js";

describe("start-screen notes", () => {
  const scenario = {
    startNotes: [
      { side: "commonwealth", abstractSupply: true, text: "outpost unsupplied" },
      { side: "axis", text: "axis reminder" },
      { text: "for everyone" },
    ],
  } as unknown as Scenario;
  it("shows a side's notes only to that side", () => {
    expect(startNotesFor(scenario, "axis", true)).toEqual(["axis reminder", "for everyone"]);
  });
  it("shows an abstract-supply note only without the Logistics Game", () => {
    expect(startNotesFor(scenario, "commonwealth", true)).toEqual(["outpost unsupplied", "for everyone"]);
    expect(startNotesFor(scenario, "commonwealth", false)).toEqual(["for everyone"]);
  });
  it("is empty for a scenario without notes", () => {
    expect(startNotesFor({} as Scenario, "axis", true)).toEqual([]);
  });
});
