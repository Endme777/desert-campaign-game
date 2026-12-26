import { describe, expect, it } from "vitest";
import { createGame, viewFor } from "@desert/engine";
import { infantry, testContent } from "../../engine/test/fixture.js";
import { readComfort } from "../src/comfort.js";
import { EscapeStack } from "../src/escape.js";
import { findOnMap } from "../src/find.js";
import { cycle, isTyping, keyAction } from "../src/keys.js";
import { colours, setSafeColours, sideColours } from "../src/map/palette.js";
import { STEPS } from "../src/tutorial.js";

const press = (key: string, more = {}) => keyAction({ key, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, ...more });

describe("comfort settings", () => {
  it("follow the system for motion until the player chooses", () => {
    expect(readComfort(null, true).lessMotion).toBe(true);
    expect(readComfort('{"lessMotion":false}', true).lessMotion).toBe(false);
  });

  it("survive a damaged store", () => {
    const usual = { textSize: 1, lessMotion: false, safeColours: false, confirmMoves: false };
    for (const raw of ["{", "null", "7", '{"textSize":40,"safeColours":"yes"}']) expect(readComfort(raw, false)).toEqual(usual);
  });

  it("change the colours of the sides and the views, and back", () => {
    const before = [sideColours("axis"), colours().tones.good];
    setSafeColours(true);
    expect(sideColours("axis")).not.toEqual(before[0]);
    // Good and bad must not be the green and red that many cannot tell apart.
    const { good, bad } = colours().tones;
    expect(good & 255).toBeGreaterThan((good >> 16) & 255);
    expect(bad & 255).toBeLessThan((bad >> 16) & 255);
    setSafeColours(false);
    expect([sideColours("axis"), colours().tones.good]).toEqual(before);
  });
});

describe("keys", () => {
  it("leave the browser its own", () => {
    expect(press("f", { ctrlKey: true })).toBeNull();
    expect(press("+", { metaKey: true })).toBeNull();
    expect(press("q")).toBeNull();
  });

  it("move, zoom, switch views and go through the units", () => {
    expect(press("ArrowLeft")).toEqual({ do: "drive", x: -1, y: 0 });
    expect(press("W", { shiftKey: true })).toEqual({ do: "drive", x: 0, y: -1 });
    expect(press("2")).toEqual({ do: "view", view: "supply" });
    expect(press("9")).toBeNull();
    expect(press("N", { shiftKey: true })).toEqual({ do: "next", step: -1 });
    expect(press("?", { shiftKey: true })).toEqual({ do: "keys" });
  });

  it("write in a field, and slide a slider", () => {
    const at = (tagName: string, type?: string) => isTyping({ tagName, type } as unknown as EventTarget);
    expect(at("INPUT", "search") && at("INPUT", "range") && at("TEXTAREA") && at("SELECT")).toBe(true);
    expect(at("INPUT", "checkbox") || at("BUTTON") || at("BODY") || isTyping(null)).toBe(false);
  });

  it("go round the units, and start at one end", () => {
    expect(cycle(["a", "b", "c"], "c", 1)).toBe("a");
    expect(cycle(["a", "b", "c"], "a", -1)).toBe("c");
    expect(cycle(["a", "b", "c"], "gone", 1)).toBe("a");
    expect(cycle([], "a", 1)).toBeNull();
  });
});

describe("escape", () => {
  it("closes the window opened last, and only that", () => {
    const stack = new EscapeStack();
    const closed: string[] = [];
    const window = stack.add({ close: () => closed.push("window"), covers: true });
    const list = stack.add({ close: () => closed.push("list"), covers: false });
    stack.press();
    expect(closed).toEqual(["list"]);
    list();
    stack.press();
    expect(closed).toEqual(["list", "window"]);
    expect(stack.covered).toBe(true);
    window();
    expect(stack.covered).toBe(false);
    expect(stack.press()).toBe(false);
  });
});

describe("finding something on the map", () => {
  const content = testContent([infantry("mine", "axis", "C0104"), infantry("foe", "commonwealth", "C0505")]);
  const state = viewFor(createGame(content, 1).state, "axis", content).state;
  const find = (typed: string) => findOnMap(content, state, "axis", typed);

  it("knows hexes, in either case, and nothing off the map", () => {
    expect(find("c0505")[0]).toMatchObject({ hex: "C0505", label: "Hex C0505" });
    expect(find("Z9999")).toEqual([]);
    expect(find("  ")).toEqual([]);
  });

  it("finds the player's units and never the enemy's", () => {
    expect(find(state.units["mine"]!.name).map((f) => f.unitId)).toContain("mine");
    expect(find(state.units["foe"]!.name).map((f) => f.unitId)).not.toContain("foe");
  });

  it("finds a town by the beginning of its name, once", () => {
    const town = { ...content, map: { ...content.map, places: ["C0102", "C0103"].map((hex) => ({ hex, name: "El Test", majorCity: true })) } };
    const found = findOnMap(town, state, "axis", "tes");
    expect(found.map((f) => [f.label, f.hex])).toEqual([["El Test", "C0102"]]);
    expect(findOnMap(town, state, "axis", "\u00c9l t")).toHaveLength(1);
  });
});

describe("the lessons", () => {
  it("call the counters by the colour they have", () => {
    const text = () => (STEPS.find((x) => x.id === "words")!.text as () => string)();
    expect(text()).toContain("The green counters are yours");
    setSafeColours(true);
    expect(text()).toContain("The blue counters are yours");
    setSafeColours(false);
  });
});
