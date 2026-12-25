import { describe, expect, it } from "vitest";
import type { GameContent, GameState, UnitSetup } from "../src/index.js";
import { apply, createGame, viewFor } from "../src/index.js";
import { infantry, testContent } from "./fixture.js";

function ok(r: ReturnType<typeof apply>) {
  if (!r.ok) throw new Error(r.error);
  return r;
}

const scouts = (id: string, hex: string): UnitSetup => ({ id, name: id, side: "axis", size: "battalion", hex, morale: 0, elements: [{ type: "light-tank", toe: 6 }] });

function content(): GameContent {
  return testContent([scouts("a1", "C0505"), infantry("c1", "commonwealth", "C0508", 8)], {
    supply: [
      { side: "axis", hex: "C0505", ammo: 40, fuel: 50 },
      { side: "commonwealth", hex: "C0509", ammo: 40, fuel: 50 },
    ],
  });
}

/** The first seed whose weather allows a patrol. */
function patrolState(c: GameContent): GameState {
  for (let seed = 1; seed < 50; seed++) {
    const s = toPatrol(c, seed);
    if (s.pending.kind === "patrol") return s;
  }
  throw new Error("no seed reached the Patrol Phase");
}

/** Run the Axis phase to its Patrol Phase without moving. */
function toPatrol(c: GameContent, seed: number): GameState {
  const { state } = createGame(c, seed);
  let s = ok(apply(c, state, { type: "ChooseOrder", side: "axis", goFirst: true })).state;
  s = ok(apply(c, s, { type: "EndPhase", side: "axis" })).state;
  return s;
}

describe("patrols", () => {
  it("are offered to light tanks within range of the enemy", () => {
    const c = content();
    const s = patrolState(c);
    expect(s.pending).toEqual({ kind: "patrol", side: "axis", sources: [{ hex: "C0505", points: 2, targets: ["C0508"] }] });
  });

  it("are refused beyond the limits", () => {
    const c = content();
    const s = patrolState(c);
    expect(apply(c, s, { type: "SubmitPatrols", side: "axis", patrols: [{ target: "C0508", from: [{ hex: "C0505", points: 3 }] }] }).ok).toBe(false);
    expect(apply(c, s, { type: "SubmitPatrols", side: "axis", patrols: [{ target: "C1010", from: [{ hex: "C0505", points: 1 }] }] }).ok).toBe(false);
  });

  it("report on enemy units to the patrolling side only, and may cost either side", () => {
    const c = content();
    let revealed = 0;
    let lossesSeen = false;
    for (let seed = 1; seed <= 40; seed++) {
      const s = toPatrol(c, seed);
      if (s.pending.kind !== "patrol") continue;
      const r = ok(apply(c, s, { type: "SubmitPatrols", side: "axis", patrols: [{ target: "C0508", from: [{ hex: "C0505", points: 2 }] }] }));
      const e = r.events.find((x) => x.type === "Patrol");
      expect(e).toBeDefined();
      if (!e || e.type !== "Patrol") continue;
      // There are combat units in the hex, so the survival table is used.
      expect(e.survivalRoll).not.toBeNull();
      if (e.killed + e.captured + e.enemyKilled + e.enemyCaptured > 0) lossesSeen = true;
      for (const x of e.revealed) {
        revealed++;
        expect(Math.abs(x.report.toe - 8)).toBeLessThanOrEqual(2);
        expect(r.state.intel.axis[x.unitId]).toEqual(x.report);
        // The other side's view does not hold the Axis findings.
        expect(viewFor(r.state, "commonwealth").state.intel.axis).toEqual({});
      }
    }
    expect(revealed).toBeGreaterThan(0);
    expect(lossesSeen).toBe(true);
  });

  it("are told about a dummy tank battalion as if it were real", () => {
    const c = content();
    let found = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const s0 = toPatrol(c, seed);
      if (s0.pending.kind !== "patrol") continue;
      const s = { ...s0, dummyTanks: [{ id: "dt1", side: "commonwealth" as const, hex: "C0508" }] };
      const r = apply(c, s, { type: "SubmitPatrols", side: "axis", patrols: [{ target: "C0508", from: [{ hex: "C0505", points: 2 }] }] });
      if (!r.ok) throw new Error(r.error);
      const report = r.state.intel.axis["dummy:dt1"];
      if (report) {
        found++;
        expect(report).toEqual(expect.objectContaining({ kind: "tank", hex: "C0508" }));
      }
    }
    expect(found).toBeGreaterThan(0);
  });

  it("are not allowed after an assault in the same Stage", () => {
    const c = testContent([scouts("a1", "C0507"), infantry("c1", "commonwealth", "C0508", 2)], {
      supply: [
        { side: "axis", hex: "C0507", ammo: 40, fuel: 50 },
        { side: "commonwealth", hex: "C0509", ammo: 40, fuel: 50 },
      ],
    });
    const { state } = createGame(c, 3);
    let s = ok(apply(c, state, { type: "ChooseOrder", side: "axis", goFirst: true })).state;
    s = ok(apply(c, s, { type: "EndMovement", side: "axis" })).state;
    expect(s.pending.kind).toBe("combat");
    let r = ok(apply(c, s, { type: "SubmitCombat", side: "axis", assaults: [{ target: "C0508", units: ["a1"] }], barrages: [] }));
    if (r.state.pending.kind === "retreatBeforeAssault") r = ok(apply(c, r.state, { type: "RetreatBeforeAssault", side: "commonwealth", units: [] }));
    expect(r.state.stageCombat.assaulted).toContain("axis");
    const end = ok(apply(c, r.state, { type: "EndPhase", side: "axis" }));
    expect(end.state.pending.kind).not.toBe("patrol");
  });

  /** Logistics Game: scouts at C0505 with what `ammo` and `fuel` say, and one enemy unit at C0508. */
  function supplied(ammo: number, fuel: number, enemy: UnitSetup, trucks = 0): GameContent {
    const c = testContent([scouts("a1", "C0505"), enemy]);
    return {
      ...c,
      rules: { ...c.rules, weather: undefined },
      scenario: {
        ...c.scenario,
        logistics: {
          dumps: [{ side: "axis", hex: "C0505", ammo, fuel, stores: 50, water: 50 }, { side: "commonwealth", hex: "C0508", ammo: 50, fuel: 50, stores: 50, water: 50 }],
          convoys: trucks ? [{ side: "commonwealth", hex: "C0508", trucks: { light: 0, medium: trucks, heavy: 0 } }] : [],
          ports: [],
        },
      },
    };
  }

  function toPatrolSupplied(c: GameContent, seed: number): GameState {
    let s = ok(apply(c, createGame(c, seed, { logistics: true }).state, { type: "ChooseOrder", side: "axis", goFirst: true })).state;
    for (let guard = 0; guard < 6 && s.pending.kind !== "patrol" && s.clock.half === 0; guard++) {
      if (s.pending.kind === "movement") s = ok(apply(c, s, { type: "EndPhase", side: "axis" })).state;
      else if (s.pending.kind === "convoys") s = ok(apply(c, s, { type: "MoveConvoys", side: "axis", orders: [] })).state;
      else break;
    }
    return s;
  }

  it("take one ammunition and two fuel a point from the hex they leave (16.16)", () => {
    const c = supplied(30, 30, infantry("c1", "commonwealth", "C0508", 8));
    const s = toPatrolSupplied(c, 1);
    expect(s.pending).toMatchObject({ kind: "patrol", sources: [{ hex: "C0505", points: 2 }] });
    const dump = (x: GameState) => x.logistics!.dumps.find((d) => d.hex === "C0505")!;
    const r = ok(apply(c, s, { type: "SubmitPatrols", side: "axis", patrols: [{ target: "C0508", from: [{ hex: "C0505", points: 2 }] }] }));
    const spent = (k: "ammo" | "fuel") => dump(s)[k] - dump(r.state)[k];
    expect(spent("ammo")).toBe(2);
    expect(spent("fuel")).toBeGreaterThanOrEqual(4);
  });

  it("are limited by the ammunition and fuel there", () => {
    expect(toPatrolSupplied(supplied(1, 30, infantry("c1", "commonwealth", "C0508", 8)), 1).pending).toMatchObject({ kind: "patrol", sources: [{ points: 1 }] });
    expect(toPatrolSupplied(supplied(0, 30, infantry("c1", "commonwealth", "C0508", 8)), 1).pending.kind).not.toBe("patrol");
  });

  it("cost a hex without combat units its trucks before its engineers (16.34)", () => {
    const enemy: UnitSetup = { id: "c1", name: "c1", side: "commonwealth", size: "company", hex: "C0508", morale: 0, elements: [{ type: "sappers", toe: 3 }] };
    let hits = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const c = supplied(30, 30, enemy, 5);
      const r = ok(apply(c, toPatrolSupplied(c, seed), { type: "SubmitPatrols", side: "axis", patrols: [{ target: "C0508", from: [{ hex: "C0505", points: 2 }] }] }));
      const e = r.events.find((x) => x.type === "Patrol");
      if (e?.type !== "Patrol") throw new Error("no patrol");
      expect(e.enemyKilled + e.enemyCaptured).toBe(0);
      expect(r.state.units["c1"]!.elements[0]!.toe).toBe(3);
      if (e.trucks) {
        hits++;
        expect(r.state.logistics!.convoys[0]!.trucks.medium).toBe(5 - e.trucks);
      }
    }
    expect(hits).toBeGreaterThan(0);
  });

  it("leave what a column's last lorry carried in the hex", () => {
    const enemy: UnitSetup = { id: "c1", name: "c1", side: "commonwealth", size: "company", hex: "C0508", morale: 0, elements: [{ type: "sappers", toe: 3 }] };
    let hits = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const c = supplied(30, 30, enemy, 1);
      const s = toPatrolSupplied(c, seed);
      const l = s.logistics!;
      const cargo = { ammo: 0, fuel: 7, stores: 0, water: 0 };
      const loaded: GameState = { ...s, logistics: { ...l, convoys: l.convoys.map((x) => ({ ...x, cargo })) } };
      const fuel = (x: GameState) => x.logistics!.dumps.filter((d) => d.side === "commonwealth" && d.hex === "C0508").reduce((n, d) => n + d.fuel, 0);
      const r = ok(apply(c, loaded, { type: "SubmitPatrols", side: "axis", patrols: [{ target: "C0508", from: [{ hex: "C0505", points: 2 }] }] }));
      const e = r.events.find((x) => x.type === "Patrol");
      if (e?.type !== "Patrol" || !e.trucks) continue;
      hits++;
      expect(r.state.logistics!.convoys).toEqual([]);
      expect(fuel(r.state)).toBeGreaterThan(fuel(loaded));
    }
    expect(hits).toBeGreaterThan(0);
  });
});
