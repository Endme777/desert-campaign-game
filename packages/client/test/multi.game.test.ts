import { describe, expect, test } from "vitest";
import { ROLES } from "../src/multi/roles";
import { guest, playedByTwo, player, table } from "./multi.helper";

describe("a game over the wire", () => {
  test("two players, each seeing only their side's view, play a scenario to its end", () => {
    const { commands, end } = playedByTwo(false, 20_000);
    expect(end).toBe("gameOver");
    expect(commands).toBeGreaterThan(100);
  }, 240_000);

  test("the computer plays the side nobody took, and hands it over to a player who joins", () => {
    const { host, run } = table();
    const a = guest(host, "host");
    a.sit("axis", ...ROLES);
    host.start();
    const play = player(a, "axis");
    for (let i = 0; i < 60 && a.steps().every((s) => s.side !== "commonwealth" || s.by !== null); i++) {
      run();
      play();
    }
    run();
    expect(a.steps().some((s) => s.side === "commonwealth" && s.by === null)).toBe(true);
    const b = guest(host, "Ben");
    expect(b.step()).toBeUndefined();
    b.sit("commonwealth", "chief");
    expect(b.step()!.state.seenBy).toBe("commonwealth");
    for (let i = 0; i < 300 && (a.step()!.state.pending as { side?: Side }).side !== "commonwealth"; i++) play();
    const before = a.steps().length;
    run();
    expect(a.steps().length).toBe(before);
  }, 60_000);
});
