import { describe, expect, it } from "vitest";
import { rollDie, seedRng } from "../src/index.js";

describe("seeded dice", () => {
  it("repeats exactly for the same seed", () => {
    const roll = (seed: number) => {
      let rng = seedRng(seed);
      const out: number[] = [];
      for (let i = 0; i < 20; i++) {
        const [v, next] = rollDie(rng);
        out.push(v);
        rng = next;
      }
      return out;
    };
    expect(roll(42)).toEqual(roll(42));
    expect(roll(42)).not.toEqual(roll(43));
  });

  it("stays in range and uses every face", () => {
    let rng = seedRng(1);
    const seen = new Set<number>();
    for (let i = 0; i < 600; i++) {
      const [v, next] = rollDie(rng);
      expect(v).toBeGreaterThanOrEqual(1);
      expect(v).toBeLessThanOrEqual(6);
      seen.add(v);
      rng = next;
    }
    expect(seen.size).toBe(6);
  });
});
