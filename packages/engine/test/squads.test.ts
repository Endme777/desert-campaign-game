import { describe, expect, it } from "vitest";
import type { BrokenDown, GameContent, GameEvent, GameState } from "../src/index.js";
import { apply, createGame, legalDestinations, stackPoints } from "../src/index.js";
import type { UnitSetup } from "../src/index.js";
import { infantry, tanks, testContent } from "./fixture.js";

function ok(r: ReturnType<typeof apply>): { state: GameState; events: readonly GameEvent[] } {
  if (!r.ok) throw new Error(r.error);
  return r;
}

const squad = (id: string, hex: string): UnitSetup => ({ ...infantry(id, "commonwealth", hex), name: "Squadron", size: "company", elements: [{ type: "tank-squad", toe: 1 }] });
const wreck = (w: Partial<BrokenDown>): BrokenDown => ({ id: "w", side: "commonwealth", origin: "commonwealth", hex: "C0505", unitId: "c1", type: "medium-tank", toe: 4, destroyed: false, towed: false, ...w });

/** The Commonwealth moves first; `patch` changes the state before that. */
function start(content: GameContent, seed: number, patch: (s: GameState) => GameState = (s) => s): GameState {
  const { state } = createGame(content, seed);
  const s = { ...patch(state), pending: { kind: "initiative", side: "commonwealth" } as const };
  return ok(apply(content, s, { type: "ChooseOrder", side: "commonwealth", goFirst: true })).state;
}
const field = (more: UnitSetup[] = [], extra: Parameters<typeof testContent>[1] = {}) =>
  testContent([squad("sq", "C0505"), tanks("c1", "commonwealth", "C0509", 6), infantry("a1", "axis", "C1010"), ...more], { supply: [{ side: "commonwealth", hex: "C0505", ammo: 40, fuel: 50 }], ...extra });
const attempts = (e: readonly GameEvent[]) => e.flatMap((x) => (x.type === "RepairAttempt" ? [x] : []));

describe("tank delivery and repair squadrons (22.6, 22.7)", () => {
  it("takes one off the field repair roll, and repairs destroyed tanks on a 1 without junking any", () => {
    const content = field();
    let mended = 0;
    let tried = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const s = start(content, seed, (x) => ({ ...x, brokenDown: [wreck({}), wreck({ id: "x", destroyed: true, toe: 3 })] }));
      const list = attempts(ok(apply(content, s, { type: "EndPhase", side: "commonwealth" })).events);
      if (list.length === 0) continue; // a storm
      const broken = list.find((a) => !a.destroyed)!;
      expect(broken.dice![0]!.mods).toEqual([{ why: "squad", by: -1 }]);
      const dead = list.find((a) => a.destroyed)!;
      expect(dead.where).toBe("field");
      expect(dead.junked).toBe(0);
      expect(dead.repaired).toBe(dead.dice!.filter((x) => x.dice[0] === 1).length);
      mended += dead.repaired;
      tried += dead.attempted;
    }
    expect(mended).toBeGreaterThan(0);
    expect(mended).toBeLessThan(tried / 2);
  });

  it("does not touch captured tanks, nor any after going past its CPA", () => {
    const content = field();
    for (const [w, patch] of [
      [wreck({ origin: "axis", destroyed: true }), {}],
      [wreck({ destroyed: true }), { overworked: true }],
    ] as const) {
      const s = start(content, 3, (x) => ({ ...x, brokenDown: [w], units: { ...x.units, sq: { ...x.units["sq"]!, ...patch } } }));
      expect(attempts(ok(apply(content, s, { type: "EndPhase", side: "commonwealth" })).events)).toEqual([]);
    }
  });

  it("remembers for a Stage that it went past its CPA", () => {
    const content = field();
    let s = start(content, 3, (x) => ({ ...x, units: { ...x.units, sq: { ...x.units["sq"]!, cpSpent: 26 } } }));
    s = ok(apply(content, s, { type: "EndPhase", side: "commonwealth" })).state;
    s = ok(apply(content, s, { type: "EndPhase", side: "axis" })).state;
    expect(s.units["sq"]).toMatchObject({ cpSpent: 0, overworked: true });
  });

  it("tows a few points twice as far instead of repairing", () => {
    const content = field([], { repairFacilities: [{ hex: "C0501", kind: "major" }], control: { C0501: "commonwealth" } });
    let s = start(content, 3, (x) => ({ ...x, brokenDown: [wreck({ destroyed: true })] }));
    expect(apply(content, s, { type: "SetSquadTowing", side: "commonwealth", unitId: "c1", tow: true }).ok).toBe(false);
    s = ok(apply(content, s, { type: "SetSquadTowing", side: "commonwealth", unitId: "sq", tow: true })).state;
    const r = ok(apply(content, s, { type: "EndPhase", side: "commonwealth" }));
    const towed = r.events.flatMap((e) => (e.type === "WreckTowed" ? [e] : []));
    expect(towed.map((t) => t.toe).sort()).toEqual([2, 2]);
    expect(r.state.brokenDown.reduce((n, w) => n + w.toe, 0)).toBe(4);
    expect(attempts(r.events)).toEqual([]);
  });

  it("carries a reserve of tanks, which can go to any unit later", () => {
    const content = field();
    const pts = { id: "r1", side: "commonwealth", hex: "C0505", type: "medium-tank", toe: 5, unitId: null, trainingLeft: 0 } as const;
    let s = start(content, 3, (x) => ({ ...x, replacements: [pts], units: { ...x.units, c1: { ...x.units["c1"]!, elements: [{ type: "medium-tank", toe: 3, max: 6 }] } } }));
    s = ok(apply(content, s, { type: "SendReserve", side: "commonwealth", replacementsId: "r1", unitId: "sq" })).state;
    expect(s.replacements.find((r) => r.id === "r1")).toMatchObject({ toe: 2, unitId: "sq" });
    s = ok(apply(content, s, { type: "MoveUnit", side: "commonwealth", unitId: "sq", to: "C0506" })).state;
    expect(s.replacements.find((r) => r.id === "r1")!.hex).toBe("C0506");
    s = ok(apply(content, s, { type: "SendReserve", side: "commonwealth", replacementsId: "r1", unitId: "c1" })).state;
    expect(s.replacements.find((r) => r.id === "r1")!.unitId).toBe("c1");
  });

  it("takes no room, keeps to its CPA and out of the enemy's reach, and comes back after it is lost", () => {
    const short = field([infantry("a2", "axis", "C0508")]);
    const content: GameContent = { ...short, scenario: { ...short.scenario, lastTurn: 4 } };
    const s = start(content, 3);
    expect(stackPoints(content, s.units["sq"]!)).toBe(0);
    const reach = legalDestinations(content, s, "sq");
    expect(reach.cost.has("C0506")).toBe(true);
    expect(reach.cost.has("C0507")).toBe(false);
    expect(Math.max(...reach.cost.values())).toBeLessThanOrEqual(25);

    let t = start(content, 3, (x) => ({ ...x, units: { ...x.units, sq: { ...x.units["sq"]!, hex: "C0507" } } }));
    t = ok(apply(content, t, { type: "EndPhase", side: "commonwealth" })).state;
    const r = ok(apply(content, t, { type: "EndPhase", side: "axis" }));
    expect(r.state.units["sq"]).toBeUndefined();
    expect(r.state.totals.commonwealth.prisoners).toBe(0);
    expect(r.state.squadsLost).toEqual([{ id: "sq", side: "commonwealth", turn: 3, stage: 1 }]);
    let u = r.state;
    for (let i = 0; i < 40 && !u.units["sq"] && u.clock.turn <= 3; i++) {
      const p = u.pending;
      if (p.kind === "initiative") u = ok(apply(content, u, { type: "ChooseOrder", side: p.side, goFirst: true })).state;
      else if (p.kind === "movement") u = ok(apply(content, u, { type: "EndPhase", side: p.side })).state;
      else throw new Error(p.kind + JSON.stringify(p));
    }
    expect(u.clock.turn).toBe(3);
    expect(u.units["sq"]?.hex).toBe("C0505");
    expect(u.squadsLost).toEqual([]);
  });
});

describe("workshops in damaged cities (22.8)", () => {
  it("adds to the roll while the city's level is below three", () => {
    const place = { name: "City", hex: "C0505", kind: "city", majorCity: true, fortification: 3 } as const;
    const base = testContent([tanks("c1", "commonwealth", "C0505", 6), infantry("a1", "axis", "C1010")], { repairFacilities: [{ hex: "C0505", kind: "major" }], control: { C0505: "commonwealth" }, supply: [{ side: "commonwealth", hex: "C0505", ammo: 40, fuel: 50 }] });
    const content: GameContent = { ...base, map: { ...base.map, places: [...base.map.places, place] } };
    for (const [level, by] of [[3, 0], [2, 1], [1, 1], [0, 2]] as const) {
      const s = start(content, 3, (x) => ({ ...x, fortLevels: { C0505: level }, brokenDown: [wreck({})] }));
      const a = attempts(ok(apply(content, s, { type: "EndPhase", side: "commonwealth" })).events)[0]!;
      expect((a.dice![0]!.mods ?? []).reduce((n, m) => n + m.by, 0)).toBe(by);
    }
  });
});
