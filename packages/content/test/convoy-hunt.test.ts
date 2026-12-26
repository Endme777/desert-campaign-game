import { describe, expect, it } from "vitest";
import type { GameState } from "@desert/engine";
import { aircraft, createGame, laneDistance, strategicError } from "@desert/engine";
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

  it("still flies when a squadron has more planes ready than may leave at once", () => {
    const crowded: GameState = { ...s, air: { ...s.air!, squadrons: s.air!.squadrons.map((q) => ({ ...q, planes: q.planes.map((x) => (x.ready > 0 ? { ...x, count: 40, ready: 40 } : x)) })) } };
    const plan = planStrategicAir(content, crowded, "commonwealth", p.squadrons, p.lanes);
    expect(plan.some((x) => x.role === "bomb")).toBe(true);
    expect(strategicError(content, crowded, "commonwealth", plan)).toBeNull();
  });

  it("searches first where bombers can follow", () => {
    // One flying boat that reaches both lanes; no bomber but those in Egypt, which reach only the second.
    const boat = s.air!.squadrons.find((q) => q.side === "commonwealth" && q.planes.some((x) => x.ready > 0 && aircraft(content, x.type).recon && p.lanes.every((l) => laneDistance(content, q.hex, l) <= aircraft(content, x.type).range)) && q.hex !== "MALTA")!;
    const some = p.squadrons.filter((id) => id === boat.id || s.air!.squadrons.find((q) => q.id === id)!.hex !== "MALTA");
    const near = p.lanes.filter((l) => some.some((id) => { const q = s.air!.squadrons.find((x) => x.id === id)!; return q.planes.some((x) => x.ready > 0 && aircraft(content, x.type).bomb > 0 && laneDistance(content, q.hex, l) <= aircraft(content, x.type).range); }));
    expect(near).toHaveLength(1);
    const plan = planStrategicAir(content, s, "commonwealth", some, p.lanes);
    expect(plan.find((x) => x.role === "recon")!.lane).toBe(near[0]);
    expect(plan.some((x) => x.role === "bomb" && x.lane === near[0])).toBe(true);
    // A lone bomber that could follow to the other lane does not draw the search there.
    const other = p.lanes.find((l) => l !== near[0])!;
    const lone = p.squadrons.find((id) => { const q = s.air!.squadrons.find((x) => x.id === id)!; return q.hex === "MALTA" && q.planes.some((x) => x.ready > 0 && aircraft(content, x.type).bomb > 0 && aircraft(content, x.type).range >= 120) && !q.planes.some((x) => x.ready > 0 && aircraft(content, x.type).recon); })!;
    const one: GameState = { ...s, air: { ...s.air!, squadrons: s.air!.squadrons.map((q) => (q.id === lone ? { ...q, planes: q.planes.slice(0, 1).map((x) => ({ ...x, count: 1, ready: 1 })) } : q)) } };
    const again = planStrategicAir(content, one, "commonwealth", [...some, lone], p.lanes);
    expect(laneDistance(content, "MALTA", other)).toBeLessThan(120);
    expect(again.find((x) => x.role === "recon")!.lane).toBe(near[0]);
  });
});
