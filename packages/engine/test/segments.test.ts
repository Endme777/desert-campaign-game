import { describe, expect, it } from "vitest";
import type { GameContent, GameEvent, GameState, UnitSetup } from "../src/index.js";
import { apply, assaultError, barrageError, createGame, reachableHexes, zocObligations } from "../src/index.js";
import { infantry, tanks, testContent } from "./fixture.js";

function ok(r: ReturnType<typeof apply>): GameState {
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

function start(c: ReturnType<typeof testContent>, seed = 1): GameState {
  return ok(apply(c, createGame(c, seed).state, { type: "ChooseOrder", side: "axis", goFirst: true }));
}

/** Answer whatever the other side is asked, by standing still. */
function stand(c: ReturnType<typeof testContent>, s: GameState): GameState {
  for (let i = 0; i < 5; i++) {
    if (s.pending.kind === "reaction") s = ok(apply(c, s, { type: "React", side: s.pending.side, moves: [] }));
    else if (s.pending.kind === "retreatBeforeAssault") s = ok(apply(c, s, { type: "RetreatBeforeAssault", side: s.pending.side, units: [] }));
    else break;
  }
  return s;
}

describe("movement segments", () => {
  it("hold a unit that moved into an enemy zone of control for the rest of the segment (8.14)", () => {
    const c = testContent([tanks("a1", "axis", "C0502"), infantry("c1", "commonwealth", "C0506")]);
    let s = start(c);
    s = ok(apply(c, s, { type: "MoveUnit", side: "axis", unitId: "a1", to: "C0503" }));
    // Out in the open it may go on.
    expect(reachableHexes(c, s, "a1").cost.size).toBeGreaterThan(1);
    s = stand(c, ok(apply(c, s, { type: "MoveUnit", side: "axis", unitId: "a1", to: "C0505" })));
    expect([...reachableHexes(c, s, "a1").cost.keys()]).toEqual(["C0505"]);
    expect(apply(c, s, { type: "MoveUnit", side: "axis", unitId: "a1", to: "C0504" }).ok).toBe(false);
  });

  it("let a side fight again from where it stands when it asks to (8.25)", () => {
    const c = testContent([infantry("a1", "axis", "C0505", 10), infantry("c1", "commonwealth", "C0506", 10)], { supply: [{ side: "axis", hex: "C0505", ammo: 40, fuel: 50 }, { side: "commonwealth", hex: "C0506", ammo: 40, fuel: 50 }] });
    let s = start(c);
    s = ok(apply(c, s, { type: "EndMovement", side: "axis" }));
    s = stand(c, ok(apply(c, s, { type: "SubmitCombat", side: "axis", assaults: [{ target: "C0506", units: ["a1"], probe: true }], barrages: [] })));
    expect(s.pending).toMatchObject({ kind: "movement", side: "axis" });
    expect(s.clock.segment).toBe(2);
    expect(ok(apply(c, s, { type: "EndMovement", side: "axis", fight: true })).pending).toMatchObject({ kind: "combat", side: "axis" });
    const over = ok(apply(c, s, { type: "EndMovement", side: "axis" }));
    expect(over.pending.kind === "combat" && over.pending.side === "axis").toBe(false);
  });
});

describe("the duty to attack (10.3)", () => {
  const guns = (id: string, hex: string): UnitSetup => ({ id, name: id, side: "axis", size: "battalion", hex, morale: 0, elements: [{ type: "field-gun", toe: 6 }] });
  // Two enemy stacks, each with a zone of control over C0505.
  const foe = [infantry("c1", "commonwealth", "C0506", 12), infantry("c2", "commonwealth", "C0506", 12), infantry("c3", "commonwealth", "C0405", 12), infantry("c4", "commonwealth", "C0405", 12)];

  it("binds troops, but not pinned ones nor a stack of guns alone (10.32)", () => {
    const c = testContent([infantry("a1", "axis", "C0505", 10), ...foe]);
    const s = start(c);
    expect(zocObligations(c, s, "axis").map((o) => o.hex)).toEqual(["C0405", "C0506"]);
    const pinned: GameState = { ...s, units: { ...s.units, a1: { ...s.units["a1"]!, elements: s.units["a1"]!.elements.map((e) => ({ ...e, airPinned: true })) } } };
    expect(zocObligations(c, pinned, "axis")).toEqual([]);
    const g = testContent([guns("g1", "C0505"), ...foe]);
    expect(zocObligations(g, start(g), "axis")).toEqual([]);
  });

  it("costs a unit once, however many enemy hexes it leaves alone (10.36)", () => {
    const c = testContent([infantry("a1", "axis", "C0505", 10), ...foe]);
    const s = ok(apply(c, start(c), { type: "EndMovement", side: "axis" }));
    const r = apply(c, s, { type: "SubmitCombat", side: "axis", assaults: [], barrages: [] });
    expect(r.ok && r.events.filter((e) => e.type === "ZocFallback").length).toBe(1);
  });
});

describe("combat orders", () => {
  it("say beforehand which units may not attack", () => {
    const c = testContent([infantry("a1", "axis", "C0505"), infantry("c1", "commonwealth", "C0506")]);
    const u = start(c).units["a1"]!;
    expect(assaultError(c, u)).toBeNull();
    expect(assaultError(c, { ...u, elements: u.elements.map((e) => ({ ...e, airPinned: true })) })).toContain("41.91");
    expect(assaultError(c, { ...u, reserve: 1 })).toContain("reserve");
    expect(barrageError(c, u)).toContain("no guns");
  });
});

describe("a unit once short of ammunition", () => {
  const assaulted = (ammo: number) => {
    const c = testContent([infantry("a1", "axis", "C0505", 10), infantry("c1", "commonwealth", "C0506", 10)], {
      supply: [{ side: "axis", hex: "C0505", ammo: 40, fuel: 50 }, { side: "commonwealth", hex: "C0506", ammo, fuel: 50 }],
    });
    const s = start(c);
    const marked: GameState = { ...s, units: { ...s.units, c1: { ...s.units["c1"]!, outOfAmmo: true } } };
    const combat = ok(apply(c, marked, { type: "EndMovement", side: "axis" }));
    return stand(c, ok(apply(c, combat, { type: "SubmitCombat", side: "axis", assaults: [{ target: "C0506", units: ["a1"], probe: true }], barrages: [] })));
  };

  it("does not surrender when assaulted after it has been resupplied (15.15, 50.12)", () => {
    expect(assaulted(40).units["c1"]).toMatchObject({ outOfAmmo: false });
  });

  it("fights with the part of its strength it has ammunition for in the Logistics Game (50.12, 50.14)", () => {
    const ready = (each: number) => {
      const base = testContent([infantry("a1", "axis", "C0505", 10), infantry("c1", "commonwealth", "C0506", 10), infantry("c2", "commonwealth", "C0506", 10)]);
      const c = { ...base, rules: { ...base.rules, weather: undefined }, scenario: { ...base.scenario, logistics: { dumps: [{ side: "axis" as const, hex: "C0505", ammo: 500, fuel: 500 }, ...(each > 0 ? [{ side: "commonwealth" as const, hex: "C0506", ammo: each * 2 }] : [])], convoys: [] } } } as unknown as GameContent;
      let s = ok(apply(c, createGame(c, 4, { logistics: true }).state, { type: "ChooseOrder", side: "axis", goFirst: true }));
      const empty = (id: string) => ({ ...s.units[id]!, log: { ...s.units[id]!.log!, ammo: 0 } });
      s = { ...s, units: { ...s.units, c1: empty("c1"), c2: empty("c2") } };
      return { c, s };
    };
    const fight = (each: number) => {
      const { c, s: before } = ready(each);
      const s = ok(apply(c, before, { type: "EndMovement", side: "axis" }));
      const events: GameEvent[] = [];
      let r = apply(c, s, { type: "SubmitCombat", side: "axis", assaults: [{ target: "C0506", units: ["a1"], probe: true }], barrages: [] });
      while (r.ok) {
        events.push(...r.events);
        if (r.state.pending.kind !== "retreatBeforeAssault") break;
        r = apply(c, r.state, { type: "RetreatBeforeAssault", side: "commonwealth", units: [] });
      }
      if (!r.ok) throw new Error(r.error);
      return { events, assault: events.find((e) => e.type === "CloseAssault")!, units: r.state.units };
    };
    // With nothing at all, and the enemy next to them, they give up before he attacks; one with a friend who has some does not.
    const none = ready(0);
    expect(Object.keys(ok(apply(none.c, none.s, { type: "EndMovement", side: "axis" })).units).filter((id) => id.startsWith("c"))).toEqual([]);
    const c2 = none.s.units["c2"]!;
    const helped = { ...none.s, units: { ...none.s.units, c2: { ...c2, log: { ...c2.log!, ammo: 5 } } } };
    expect(Object.keys(ok(apply(none.c, helped, { type: "EndMovement", side: "axis" })).units)).toEqual(["a1", "c1", "c2"]);
    const half = fight(5);
    // Both get their half of what lies in the hex, and neither gives up for lack of it.
    expect(half.events.filter((e) => e.type === "AmmoShort")).toMatchObject([{ unitId: "c1", share: 0.5 }, { unitId: "c2", share: 0.5 }]);
    expect(half.assault).toMatchObject({ surrendered: [] });
    const full = fight(10);
    expect(full.events.filter((e) => e.type === "AmmoShort")).toEqual([]);
    expect((half.assault as { differential: number }).differential).toBeGreaterThan((full.assault as { differential: number }).differential);
    expect(Object.values(half.units).every((u) => u.ammoShare === undefined)).toBe(true);
  });

  it("still surrenders with nothing to fire", () => {
    expect(assaulted(0).units["c1"]).toBeUndefined();
  });
});
