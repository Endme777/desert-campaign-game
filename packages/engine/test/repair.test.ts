import { describe, expect, it } from "vitest";
import type { BrokenDown, GameContent, GameEvent, GameState } from "../src/index.js";
import { apply, createGame } from "../src/index.js";
import { facilityDistances } from "../src/repair.js";
import { infantry, tanks, testContent } from "./fixture.js";

function ok(r: ReturnType<typeof apply>): { state: GameState; events: readonly GameEvent[] } {
  if (!r.ok) throw new Error(r.error);
  return r;
}

const wreck = (w: Partial<BrokenDown> & Pick<BrokenDown, "hex" | "side">): BrokenDown => ({
  id: `w-${w.hex}`,
  origin: w.side,
  unitId: "a1",
  type: "medium-tank",
  toe: 4,
  destroyed: false,
  towed: false,
  ...w,
});

/** A game with the given wrecks, the Axis about to move first. */
function withWrecks(content: GameContent, wrecks: BrokenDown[], patch: (s: GameState) => GameState = (s) => s): GameState {
  const { state } = createGame(content, 1);
  const started = ok(apply(content, { ...state, brokenDown: wrecks }, { type: "ChooseOrder", side: "axis", goFirst: true })).state;
  return patch(started);
}

describe("wrecks and repair", () => {
  it("lets an enemy battalion capture an unguarded broken-down vehicle by coming next to it", () => {
    const content = testContent([infantry("a1", "axis", "C0101"), tanks("c1", "commonwealth", "C0508")], { supply: [{ side: "axis", hex: "C0102", ammo: 40, fuel: 50 }, { side: "commonwealth", hex: "C0509", ammo: 40, fuel: 50 }] });
    let state = withWrecks(content, [wreck({ hex: "C0505", side: "axis" })]);
    state = ok(apply(content, state, { type: "EndPhase", side: "axis" })).state;
    expect(state.pending.kind).toBe("movement");
    const r = ok(apply(content, state, { type: "MoveUnit", side: "commonwealth", unitId: "c1", to: "C0506" }));
    const captured = r.events.find((e) => e.type === "WreckCaptured");
    expect(captured).toBeDefined();
    expect(r.state.brokenDown[0]!.side).toBe("commonwealth");
    expect(r.state.brokenDown[0]!.origin).toBe("axis");
  });

  it("does not let the enemy take a wreck its owner stands guard over", () => {
    const content = testContent([infantry("a1", "axis", "C0505"), tanks("c1", "commonwealth", "C0508")], { supply: [{ side: "axis", hex: "C0102", ammo: 40, fuel: 50 }, { side: "commonwealth", hex: "C0509", ammo: 40, fuel: 50 }] });
    let state = withWrecks(content, [wreck({ hex: "C0505", side: "axis" })]);
    state = ok(apply(content, state, { type: "EndPhase", side: "axis" })).state;
    const r = ok(apply(content, state, { type: "MoveUnit", side: "commonwealth", unitId: "c1", to: "C0507" }));
    expect(r.events.some((e) => e.type === "WreckCaptured")).toBe(false);
  });

  it("tows wrecks towards the nearest facility in the Repair Phase, and repairs nothing it towed", () => {
    const content = testContent([infantry("a1", "axis", "C0101"), infantry("c1", "commonwealth", "C1010")], {
      repairFacilities: [{ hex: "C0501", kind: "major" }],
      control: { C0501: "axis" },
    });
    let state = withWrecks(content, [wreck({ hex: "C0508", side: "axis", destroyed: true })]);
    const r = ok(apply(content, state, { type: "EndPhase", side: "axis" }));
    const towed = r.events.find((e) => e.type === "WreckTowed");
    expect(towed).toBeDefined();
    state = r.state;
    const w = state.brokenDown[0]!;
    expect(w.towed).toBe(true);
    expect(w.hex).not.toBe("C0508");
    expect(r.events.some((e) => e.type === "RepairAttempt")).toBe(false);
  });

  it("repairs at a facility, and the repaired points rejoin their unit in the next Organization Phase", () => {
    const content = testContent([tanks("a1", "axis", "C0501", 10), infantry("c1", "commonwealth", "C1010")], {
      repairFacilities: [{ hex: "C0501", kind: "major" }],
      control: { C0501: "axis" },
      supply: [{ side: "axis", hex: "C0501", ammo: 40, fuel: 50 }],
    });
    // The unit has lost 4 of its 10 tanks; they wait in the facility.
    let state = withWrecks(content, [wreck({ hex: "C0501", side: "axis" })], (s) => ({
      ...s,
      units: { ...s.units, a1: { ...s.units["a1"]!, elements: [{ type: "medium-tank", toe: 6, max: 10 }] } },
    }));
    const r = ok(apply(content, state, { type: "EndPhase", side: "axis" }));
    const attempt = r.events.find((e) => e.type === "RepairAttempt");
    expect(attempt && attempt.type === "RepairAttempt" && attempt.where).toBe("major");
    const repaired = attempt && attempt.type === "RepairAttempt" ? attempt.repaired : 0;
    expect(repaired).toBeGreaterThan(0); // the demo major column never gives less than 30%
    state = r.state;
    expect(state.replacements).toEqual([expect.objectContaining({ side: "axis", hex: "C0501", toe: repaired, unitId: "a1" })]);
    // Run on to the next Stage's Organization Phase.
    state = ok(apply(content, state, { type: "EndPhase", side: "commonwealth" })).state;
    expect(state.pending.kind).toBe("initiative");
    const next = ok(apply(content, state, { type: "ChooseOrder", side: state.pending.kind === "initiative" ? state.pending.side : "axis", goFirst: true }));
    expect(next.events.some((e) => e.type === "ReplacementsAbsorbed")).toBe(true);
    expect(next.state.units["a1"]!.elements[0]!.toe).toBe(6 + repaired);
    expect(next.state.replacements.some((r) => r.id === state.replacements[0]!.id)).toBe(false);
  });

  it("repairs broken-down tanks in the field when a friendly unit is with them", () => {
    const content = testContent([tanks("a1", "axis", "C0505", 6), infantry("c1", "commonwealth", "C1010")], { supply: [{ side: "axis", hex: "C0505", ammo: 40, fuel: 50 }] });
    const seen = new Set<string>();
    for (let seed = 1; seed <= 30; seed++) {
      const { state } = createGame(content, seed);
      const s = ok(apply(content, { ...state, brokenDown: [wreck({ hex: "C0505", side: "axis", toe: 4 })] }, { type: "ChooseOrder", side: "axis", goFirst: true })).state;
      const r = ok(apply(content, s, { type: "EndPhase", side: "axis" }));
      const a = r.events.find((e) => e.type === "RepairAttempt");
      // No field repairs in a sandstorm or rainstorm (22.13d).
      const storm = s.weather && (s.weather.kind === "sandstorm" || s.weather.kind === "rainstorm") && s.weather.sections.includes("C");
      if (storm) {
        expect(a).toBeUndefined();
        continue;
      }
      expect(a && a.type === "RepairAttempt" && a.where).toBe("field");
      if (a && a.type === "RepairAttempt") seen.add(String(a.repaired));
    }
    // Some attempts succeed and some do not.
    expect(seen.size).toBeGreaterThan(1);
  });

  it("mends broken-down Truck Points in the field on a 1 or 2, putting them back on the road as a convoy (22.23)", () => {
    const content = testContent([infantry("a1", "axis", "C0505"), infantry("c1", "commonwealth", "C1010")]);
    const seen = new Map<number, number>();
    for (let seed = 1; seed <= 40; seed++) {
      const { state } = createGame(content, seed);
      const trucks = [wreck({ hex: "C0505", side: "axis", type: "truck.light", toe: 1, unitId: "cv-x" }), { ...wreck({ hex: "C0505", side: "axis", type: "truck.heavy", toe: 1, unitId: "cv-x" }), id: "w2" }];
      const s0 = { ...state, brokenDown: trucks, logistics: { dumps: [], convoys: [], depleted: [] } };
      const s = ok(apply(content, s0, { type: "ChooseOrder", side: "axis", goFirst: true })).state;
      const r = ok(apply(content, s, { type: "EndPhase", side: "axis" }));
      const a = r.events.find((e) => e.type === "RepairAttempt");
      if (!a || a.type !== "RepairAttempt") continue; // a storm: no field repairs
      seen.set(a.roll, a.repaired);
      const back = r.state.logistics!.convoys.filter((c) => c.side === "axis" && c.hex === "C0505");
      const total = back.reduce((n, c) => n + c.trucks.light + c.trucks.medium + c.trucks.heavy, 0);
      expect(total).toBe(a.repaired);
      // One light truck and one heavy: a 2 mends the light one, a 1 the heavy one (not enough light or medium for two).
      if (a.roll === 2) expect(back[0]!.trucks.light).toBe(1);
      if (a.roll === 1) expect(back[0]!.trucks.heavy).toBe(1);
      if (a.roll >= 3) expect(a.repaired).toBe(0);
    }
    expect(seen.get(1)).toBe(1);
    expect(seen.get(2)).toBe(1);
  });

  it("moves replacement points on only to friendly troops or well away from the enemy, never alone up to it (20.42b)", () => {
    const content = testContent([infantry("a1", "axis", "C0101", 6), infantry("c1", "commonwealth", "C0707")], {
      supply: [{ side: "axis", hex: "C0101", ammo: 40, fuel: 50 }],
    });
    // Points for a1 wait three hexes from the enemy, far from their unit.
    let state = withWrecks(content, [], (s) => ({
      ...s,
      units: { ...s.units, a1: { ...s.units["a1"]!, elements: [{ type: "rifles", toe: 2, max: 8 }] } },
      replacements: [{ id: "rp1", side: "axis", hex: "C1007", type: "rifles", toe: 2, unitId: "a1", trainingLeft: 0 }],
    }));
    state = ok(apply(content, state, { type: "EndPhase", side: "axis" })).state;
    const rp = state.replacements.find((r) => r.id === "rp1");
    expect(rp).toBeDefined();
    // No hex on the way is both nearer their unit and safe, so they wait where they are rather than end alone
    // beside the enemy.
    expect(rp!.hex).toBe("C1007");
  });

  it("asks the owner which wrecks to tow, how many, and where to", () => {
    const content = testContent([infantry("a1", "axis", "C0101"), infantry("c1", "commonwealth", "C1010")], {
      repairFacilities: [{ hex: "C0501", kind: "major" }],
      control: { C0501: "axis" },
    });
    let state = withWrecks(content, [wreck({ hex: "C0508", side: "axis", destroyed: true })]);
    state = ok(apply(content, state, { type: "SetAsks", side: "axis", topics: ["repair"] })).state;
    state = ok(apply(content, state, { type: "EndPhase", side: "axis" })).state;
    const q = state.pending.kind === "question" ? state.pending.question : undefined;
    if (q?.ask !== "repair") throw new Error("no question");
    expect(q.rows).toEqual([expect.objectContaining({ hex: "C0508", toe: 4, repair: false })]);
    expect(q.rows[0]!.options).toContain("C0507");
    expect(apply(content, state, { type: "Answer", side: "axis", answer: { ask: "repair", orders: [{ repair: 0, tow: 3, to: "C0509" }] } }).ok).toBe(false);
    state = ok(apply(content, state, { type: "Answer", side: "axis", answer: { ask: "repair", orders: [{ repair: 0, tow: 3, to: "C0507" }] } })).state;
    expect(state.brokenDown.map((w) => [w.hex, w.toe, w.towed]).sort()).toEqual([["C0507", 3, true], ["C0508", 1, false]]);
    expect(state.brokenDown.some((w) => w.idle)).toBe(false);
  });
});

describe("the searches kept for dragging wrecks", () => {
  it("are searched again when the facility, the enemy in the way, the weather or the works change", () => {
    const plain = testContent([infantry("a1", "axis", "C0101"), infantry("c1", "commonwealth", "C1010")], {
      repairFacilities: [{ hex: "C0501", kind: "major" }],
      control: { C0501: "axis", C0901: "axis" },
    });
    // A road out of the facility, so that the works and the weather matter.
    const road = Array.from({ length: 7 }, (_, i) => [`C050${i + 1}`, `C050${i + 2}`] as [string, string]);
    const content: GameContent = { ...plain, map: { ...plain.map, roads: road } };
    const base = withWrecks(content, []);
    const same = (s: GameState) => {
      const kept = facilityDistances(content, s, "axis");
      expect([...kept].sort()).toEqual([...facilityDistances(content, s, "axis", true)].sort());
      return kept;
    };
    const first = same(base);
    // Each change below alters the distances, and the kept searches must follow.
    const moved: GameState = { ...base, workshops: { list: [{ hex: "C0901", kind: "major", side: "axis" }] } };
    expect(same(moved).get("C0901")).toBe(0);
    const blocked: GameState = { ...base, units: { ...base.units, c1: { ...base.units["c1"]!, hex: "C0502" } } };
    expect(same(blocked).has("C0502")).toBe(false);
    const cut: GameState = { ...base, works: { roadsCut: ["C0503"] } };
    const broken = same(cut);
    const differ = (a: Map<string, number>, b: Map<string, number>) => [...a].some(([h, c]) => b.get(h) !== c);
    expect(differ(broken, first)).toBe(true);
    const rain: GameState = { ...base, weather: { kind: "rainstorm", season: "winter", sections: ["C"] } as GameState["weather"] };
    expect(differ(same(rain), first)).toBe(true);
    // And back again, from what was kept.
    expect([...same(base)].sort()).toEqual([...first].sort());
  });
});
