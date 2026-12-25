import { describe, expect, it } from "vitest";
import { demoContent } from "@desert/content";
import type { GameContent } from "@desert/engine";
import { tonsOf } from "@desert/engine";
import { load, MIXES, mixOf, NO_CARGO, planTons, remix } from "../src/convoyPlan.js";

const content: GameContent = demoContent;

describe("a convoy plan", () => {
  it("never loads more than the tons given, whatever the mix, and wastes less than a point of each kind", () => {
    const t = content.rules.logistics!.tons;
    for (const { mix } of MIXES) {
      expect(mix.ammo + mix.fuel + mix.stores).toBeCloseTo(1);
      for (const tons of [0, 50, 1234, 10_000]) {
        const got = tonsOf(content, load(content, tons, mix));
        expect(got).toBeLessThanOrEqual(tons + 1e-6);
        expect(got).toBeGreaterThan(tons - t.ammo - t.fuel - t.stores - 1e-6);
      }
    }
  });

  it("keeps the tons to each port when the mix changes, and an empty ship takes the mix in force", () => {
    const plan = remix(content, { 1: 2000, 2: 500 }, MIXES[1]!.mix);
    expect(planTons(content, plan)).toBeGreaterThan(2480);
    expect(mixOf(content, plan[1]!, MIXES[0]!.mix).ammo).toBeCloseTo(MIXES[1]!.mix.ammo, 1);
    expect(mixOf(content, NO_CARGO, MIXES[2]!.mix)).toBe(MIXES[2]!.mix);
  });
});
