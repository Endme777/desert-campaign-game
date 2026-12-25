import { describe, expect, it } from "vitest";
import { selfPlay } from "@desert/ai";
import type { GameEvent } from "@desert/engine";
import { throwTotal } from "@desert/engine";
import { demoContent } from "../src/index.js";

/** Events whose `roll` is the reading of their first throw. */
const ROLLED = new Set<GameEvent["type"]>(["WeatherDetermined", "Barrage", "AntiArmor", "BreakdownCheck", "NavalTonnage", "AirStrike", "RommelAway", "MaltaRebuilt"]);

describe("the record of the dice", () => {
  it("tells of every throw what the event itself says", { timeout: 60_000 }, () => {
    let seen = 0;
    for (const seed of [1, 2, 3]) {
      for (const e of selfPlay(demoContent, seed).events) {
        for (const t of e.dice ?? []) {
          seen++;
          expect(t.dice.every((n) => Number.isInteger(n) && n >= 1 && n <= 6)).toBe(true);
          if (t.tens) expect(t.dice[0]!).toBeGreaterThanOrEqual(t.dice[1]!);
        }
        if (ROLLED.has(e.type)) {
          expect(e.dice, e.type).toBeDefined();
          expect(throwTotal(e.dice![0]!)).toBe((e as { roll: number }).roll);
        }
        if (e.type === "InitiativeDecided" && e.rolls) expect(e.dice!.slice(-2).map((t) => t.got)).toEqual([e.rolls.axis, e.rolls.commonwealth]);
        if (e.type === "CloseAssault" && e.attackerRoll > 0) {
          const of = (kind: string) => throwTotal(e.dice!.find((t) => t.kind === kind)!);
          expect([of("assaultAttacker"), of("assaultDefender")]).toEqual([e.attackerRoll, e.defenderRoll]);
          expect(e.dice!.filter((t) => t.kind === "morale")).toHaveLength(2);
        }
      }
    }
    expect(seen).toBeGreaterThan(20);
  });
});
