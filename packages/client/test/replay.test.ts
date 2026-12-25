import { beforeEach, describe, expect, it, vi } from "vitest";
import { createGame } from "@desert/engine";
import { demoContent } from "@desert/content";
import { EMPTY } from "../src/chronicle";
import { replayAt } from "../src/panels/Diary";
import { autoSave, deleteSave, listAutoSaves, listSaves, saveGame } from "../src/session";

describe("replay", () => {
  it("never leaves the campaign, even when a frame is stamped before the click that started it", () => {
    expect(replayAt(0, -3, 800, 40)).toBe(0);
    expect(replayAt(5, -3, 800, 40)).toBe(5);
    expect(replayAt(5, 80, 800, 40)).toBeCloseTo(5.1);
    expect(replayAt(39.99, 10_000, 300, 40)).toBe(40);
  });
});

describe("automatic saves", () => {
  const demo = demoContent;
  const { state } = createGame(demo, 3, {});
  const snap = (turn: number) => ({ turn, state, chronicle: EMPTY });
  let room = Infinity;
  beforeEach(() => {
    room = Infinity;
    const kept = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => kept.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if ([...kept].reduce((n, [key, x]) => (key === k ? n : n + x.length), v.length) > room) throw new Error("full");
        kept.set(k, v);
      },
    });
  });

  it("keeps the latest Game-Turn of the last three games, apart from the player's own saves", () => {
    saveGame(demo, "axis", snap(1));
    for (const [game, turn] of [[1, 2], [1, 3], [2, 2], [3, 2], [4, 5]] as const) autoSave(demo, "axis", snap(turn), game);
    expect(listAutoSaves().map((s) => [s.auto, s.turn])).toEqual([[4, 5], [3, 2], [2, 2]]);
    expect(listSaves()).toHaveLength(1);
    deleteSave("auto-3");
    expect(listAutoSaves().map((s) => s.auto)).toEqual([4, 2]);
    expect(listSaves()).toHaveLength(1);
  });

  it("gives way to the player's own save when the browser has no room for both", () => {
    autoSave(demo, "axis", snap(2), 1);
    room = JSON.stringify(state).length * 1.5;
    saveGame(demo, "axis", snap(3));
    expect(listSaves().map((s) => s.turn)).toEqual([3]);
    expect(listAutoSaves()).toEqual([]);
  });

  it("lets the oldest saves of the same scenario make room, and says so", () => {
    const other = { ...demo, id: "other" };
    saveGame(other, "axis", snap(1));
    for (const turn of [2, 3]) expect(saveGame(demo, "axis", snap(turn))).toEqual({ kept: true, dropped: 0 });
    room = JSON.stringify(state).length * 3.5;
    expect(saveGame(demo, "axis", snap(4))).toEqual({ kept: true, dropped: 1 });
    expect(listSaves().map((s) => s.turn)).toEqual([4, 3, 1]);
  });

  it("does not claim to have saved when there is no room at all, and loses nothing", () => {
    autoSave(demo, "axis", snap(2), 1);
    const before = listAutoSaves();
    room = JSON.stringify(before).length;
    const longer = { ...state, note: "x".repeat(1000) } as typeof state;
    expect(saveGame(demo, "axis", { ...snap(3), state: longer })).toEqual({ kept: false, dropped: 0 });
    expect(listSaves()).toEqual([]);
    expect(listAutoSaves()).toEqual(before);
  });
});
