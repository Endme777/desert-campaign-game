import { describe, expect, it } from "vitest";
import type { GameState } from "@desert/engine";
import { aircraft, createGame } from "@desert/engine";
import { createAi, DEFAULT_AI_SETTINGS, decideLegal, planStrategicAir } from "@desert/ai";
import { availableContent } from "../src/index.js";

describe("the Commonwealth's hunt for the Axis convoys (41.6, 42.53)", () => {
  const content = availableContent.find((c) => c.id === "crusader-1941")!;
  // Played by the computer up to the first Strategic Air Planning Stage.
  let s: GameState = createGame(content, 1, { logistics: true, air: true }).state;
  const ais = { axis: createAi("axis", DEFAULT_AI_SETTINGS, content), commonwealth: createAi("commonwealth", DEFAULT_AI_SETTINGS, content) };
  for (let i = 0; i < 20000 && !(s.pending.kind === "strategicAir" && s.pending.side === "commonwealth"); i++) {
    const { result } = decideLegal(content, s, ais[(s.pending as { side: "axis" }).side]) as { result: { ok: boolean; state: GameState } };
    s = result.state;
  }
  const p = s.pending as { kind: string; squadrons: string[]; lanes: number[] };

  it("searches every lane it can reach, with no more planes than the search table rewards", () => {
    expect(p.kind).toBe("strategicAir");
    const plan = planStrategicAir(content, s, "commonwealth", p.squadrons, p.lanes);
    const scouts = new Map<number, number>();
    for (const m of plan.filter((x) => x.role === "recon")) scouts.set(m.lane, (scouts.get(m.lane) ?? 0) + m.planes);
    expect([...scouts.keys()].sort()).toEqual([...p.lanes].sort());
    for (const n of scouts.values()) expect(n).toBeLessThanOrEqual(content.rules.air!.convoyStrike!.recon.length);
  });

  it("shares the bombers among the lanes searched, none piled on past the table's top column", () => {
    const plan = planStrategicAir(content, s, "commonwealth", p.squadrons, p.lanes);
    const searched = new Set(plan.filter((x) => x.role === "recon").map((x) => x.lane));
    const bombs = plan.filter((x) => x.role === "bomb");
    expect(new Set(bombs.map((x) => x.lane)).size).toBeGreaterThan(1);
    for (const b of bombs) expect(searched.has(b.lane)).toBe(true);
    const top = Math.max(...content.rules.air!.convoyStrike!.bombing.columns);
    for (const lane of searched) {
      const here = bombs.filter((x) => x.lane === lane).map((x) => x.planes * aircraft(content, x.type).bomb);
      const points = here.reduce((a, b) => a + b, 0);
      // The last squadron sent may carry it past the top column, no more.
      expect(points - Math.max(0, ...here)).toBeLessThan(top);
    }
  });
});
