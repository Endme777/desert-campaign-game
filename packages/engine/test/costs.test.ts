import { describe, expect, it } from "vitest";
import { begin } from "../src/draft.js";
import { maintenance } from "../src/repair.js";
import type { AirSetup, BrokenDown, GameContent, GameState, LogisticsSetup, UnitSetup } from "../src/index.js";
import { apply, constructionError, createGame, raidTargets, seats, unitCpRemaining, unitCpa } from "../src/index.js";
import { infantry, tanks, testContent } from "./fixture.js";

function ok(r: ReturnType<typeof apply>) {
  if (!r.ok) throw new Error(r.error);
  return r;
}

const none = { ammo: 0, fuel: 0, stores: 0, water: 0 };
const sappers = (id: string, side: "axis" | "commonwealth", hex: string): UnitSetup => ({ id, name: id, side, size: "company", hex, morale: 0, elements: [{ type: "sappers", toe: 2 }] });

/** Prices and rolls invented for the tests. */
function content(units: UnitSetup[], logistics: Partial<LogisticsSetup>, air?: AirSetup, extra: Parameters<typeof testContent>[1] = {}): GameContent {
  const c = testContent(units, extra);
  return {
    ...c,
    rules: {
      ...c.rules,
      weather: undefined,
      repair: { ...c.rules.repair!, supplies: { fieldTank: { stores: 0, fuel: 2 }, facility: { stores: 2, fuel: 1 }, destroyed: { stores: 3, fuel: 3 } } },
      construction: { ...c.rules.construction!, supplies: { minefield: { stores: 7, ammo: 9 }, fortification: { stores: 20, ammo: 0 } }, hotWater: 6 },
      raiders: { ...c.rules.raiders!, pipelineHits: [1, 2, 3], airfieldHits: [1, 2], planeHits: [1, 2, 3], planeLossPercent: 15, planeRaiderLost: [6], convoyHits: [1, 2, 3] },
    },
    scenario: { ...c.scenario, lastTurn: 3, logistics: { dumps: [], convoys: [], ...logistics }, ...(air ? { air } : {}) },
  };
}

function start(c: GameContent, air = false): GameState {
  let s = ok(apply(c, createGame(c, 1, { logistics: true, air }).state, { type: "ChooseOrder", side: "axis", goFirst: true })).state;
  while (s.pending.kind === "airMissions") s = ok(apply(c, s, { type: "AssignAirMissions", side: s.pending.side, missions: [] })).state;
  return s;
}

const wreck = (w: Partial<BrokenDown>): BrokenDown => ({ id: "w", side: "axis", origin: "axis", hex: "C0202", unitId: "a1", type: "medium-tank", toe: 4, destroyed: false, towed: false, ...w });

describe("repairs in the Logistics Game (22.26, 22.35, 22.42)", () => {
  const run = (fuel: number, stores: number, w: Partial<BrokenDown>, opts: Parameters<typeof testContent>[1] = {}, enemy = "C0909") => {
    const c = content([{ ...tanks("a1", "axis", "C0202"), trucks: undefined }, infantry("c1", "commonwealth", enemy)], { dumps: [{ side: "axis", hex: "C0202", ...none, fuel, stores }] }, undefined, opts);
    const s = start(c);
    const units = Object.fromEntries(Object.entries(s.units).map(([id, u]) => [id, { ...u, log: { ...u.log!, cargo: none } }]));
    const before = { ...s, units, logistics: { ...s.logistics!, dumps: [{ id: "x", side: "axis" as const, hex: "C0202", ...none, fuel, stores, dummy: false }] }, brokenDown: [wreck(w)] };
    const d = begin(c, before);
    maintenance(d, "axis");
    const e = d.events.find((x) => x.type === "RepairAttempt");
    return { attempted: e?.type === "RepairAttempt" ? e.attempted : 0, dump: d.s.logistics!.dumps[0]! };
  };

  it("take fuel in the field, for as many tanks as there is fuel for", () => {
    expect(run(20, 0, {})).toMatchObject({ attempted: 4, dump: { fuel: 12 } });
    expect(run(5, 0, {})).toMatchObject({ attempted: 2, dump: { fuel: 1 } });
    expect(run(1, 0, {})).toMatchObject({ attempted: 0, dump: { fuel: 1 } });
  });

  it("take stores and fuel at a facility, more for destroyed tanks, which are repaired nowhere else", () => {
    const facility = { repairFacilities: [{ hex: "C0202", kind: "major" as const }], control: { C0202: "axis" as const } };
    expect(run(20, 20, {}, facility)).toMatchObject({ attempted: 4, dump: { fuel: 16, stores: 12 } });
    expect(run(20, 7, { destroyed: true }, facility)).toMatchObject({ attempted: 2, dump: { fuel: 14, stores: 1 } });
    expect(run(20, 20, { destroyed: true })).toMatchObject({ attempted: 0, dump: { fuel: 20, stores: 20 } });
  });

  it("cannot be made in the field next to the enemy, even with friendly troops there (22.13)", () => {
    expect(run(20, 0, {}, {}, "C0203").attempted).toBe(0);
  });
});

describe("construction in the Logistics Game (24.13)", () => {
  it("takes its supplies when it starts, and does not start without them", () => {
    const c = content([sappers("a1", "axis", "C0202"), infantry("a2", "axis", "C0202"), infantry("c1", "commonwealth", "C0909")], { dumps: [{ side: "axis", hex: "C0202", ...none, stores: 25, ammo: 10 }] });
    const s = start(c);
    const bare = { ...s, units: Object.fromEntries(Object.entries(s.units).map(([id, u]) => [id, { ...u, log: { ...u.log!, cargo: none } }])), logistics: { ...s.logistics!, dumps: [{ id: "x", side: "axis" as const, hex: "C0202", ...none, stores: 25, ammo: 10, dummy: false }] } };
    const r = ok(apply(c, bare, { type: "StartConstruction", side: "axis", kind: "minefield", units: ["a1"] }));
    expect(r.state.logistics!.dumps[0]).toMatchObject({ stores: 18, ammo: 1 });
    expect(constructionError(c, { ...r.state, projects: [] }, "axis", "minefield", ["a1"])).toMatch(/24\.13/);
    expect(constructionError(c, { ...r.state, projects: [] }, "axis", "fortification", ["a1", "a2"])).toMatch(/24\.13/);
    expect(constructionError(c, { ...bare, projects: [] }, "axis", "fortification", ["a1", "a2"])).toBeNull();
  });
});

describe("desert raiders in the Logistics and Air Games (27.35, 27.5)", () => {
  const raiders: UnitSetup = { id: "a1", name: "a1", side: "axis", size: "battalion", hex: "C0202", morale: 1, elements: [{ type: "armoured-car", toe: 4 }] };
  const air: AirSetup = {
    facilities: [{ hex: "C0101", kind: "airfield" }, { hex: "C0808", kind: "airfield" }],
    squadrons: [{ id: "cw", side: "commonwealth", nation: "commonwealth", hex: "C0808", planes: [{ type: "demo-bomber", count: 8, ready: 8 }] }],
  };
  function game() {
    const c = content([raiders, infantry("c1", "commonwealth", "C0505")], {
      dumps: [{ side: "axis", hex: "C0202", ...none, ammo: 50, fuel: 500, stores: 50, water: 50 }, { side: "commonwealth", hex: "C0808", ...none, ammo: 100, fuel: 100, stores: 100 }],
      convoys: [{ side: "commonwealth", hex: "C0808", trucks: { light: 1, medium: 4, heavy: 0 }, }],
    } as Partial<LogisticsSetup>, air);
    const s0 = ok(apply(c, start(c, true), { type: "FormRaider", side: "axis", unitId: "a1" })).state;
    const formed = Object.values(s0.units).find((u) => u.raider)!;
    expect(unitCpRemaining(c, s0, formed.id)).toBe(unitCpa(c, formed) - formed.cpSpent);
    const id = Object.values(s0.units).find((u) => u.raider)!.id;
    return { c, id, s: { ...s0, units: { ...s0.units, [id]: { ...s0.units[id]!, hex: "C0807" } }, logistics: { ...s0.logistics!, pipelines: [{ side: "commonwealth" as const, hex: "C0808" }], convoys: s0.logistics!.convoys.map((x) => ({ ...x, cargo: { ...none, fuel: 50 } })) } } };
  }

  it("draw their supplies from dumps", () => {
    const { c, id, s } = game();
    const thirsty = { ...s, units: { ...s.units, [id]: { ...s.units[id]!, hex: "C0202", raiderSupplyTurn: -5 } } };
    const fuel = (x: GameState) => x.logistics!.dumps.filter((y) => y.side === "axis").reduce((n, y) => n + y.fuel, 0);
    const r = ok(apply(c, thirsty, { type: "MoveUnit", side: "axis", unitId: id, to: "C0203" })).state;
    expect(r.units[id]!.raiderSupplyTurn).toBe(1);
    expect(fuel(thirsty) - fuel(r)).toBe(1);
    const dry = { ...thirsty, logistics: { ...thirsty.logistics!, dumps: [] }, units: { ...thirsty.units, a1: { ...thirsty.units["a1"]!, log: { ...thirsty.units["a1"]!.log!, cargo: none } } } };
    expect(apply(c, dry, { type: "MoveUnit", side: "axis", unitId: id, to: "C0203" }).ok).toBe(false);
  });

  it("get no water from a dry or poisoned well, and find that out as they pass (27.35, 52.14, 52.16)", () => {
    const { c: base, id, s } = game();
    const c: GameContent = { ...base, rules: { ...base.rules, raiders: { ...base.rules.raiders!, needsWater: true } }, map: { ...base.map, wells: { ...base.map.wells, C0806: "bir" } } };
    const thirsty: GameState = { ...s, units: { ...s.units, [id]: { ...s.units[id]!, raiderWaterTurn: 0 } } };
    const go = (x: GameState) => ok(apply(c, x, { type: "MoveUnit", side: "axis", unitId: id, to: "C0806" })).state;
    expect(go(thirsty).units[id]!.raiderWaterTurn).toBe(1);
    const dry = go({ ...thirsty, logistics: { ...thirsty.logistics!, depleted: ["C0806"], depletedBy: [{ hex: "C0806", side: "commonwealth", revealed: false }] } });
    expect(dry.units[id]!.raiderWaterTurn).toBe(0);
    expect(dry.logistics!.depletedBy![0]!.revealed).toBe(true);
    const bad = go({ ...thirsty, logistics: { ...thirsty.logistics!, poisoned: [{ hex: "C0806", side: "commonwealth", revealed: false }] } });
    expect(bad.units[id]!.raiderWaterTurn).toBe(0);
    expect(bad.logistics!.poisoned![0]!.revealed).toBe(true);
  });

  it("raid dumps, pipelines, airfields, planes and convoys", () => {
    const { c, id, s } = game();
    expect(raidTargets(c, s, "axis", id).map((t) => t.what).sort()).toEqual(["airfield", "convoy", "dump", "pipeline", "planes"]);
    const hit = (what: "dump" | "pipeline" | "airfield" | "planes" | "convoy") => {
      for (let seed = 1; seed < 200; seed++) {
        const r = ok(apply(c, { ...s, rng: { s: seed * 7919 } }, { type: "Raid", side: "axis", unitId: id, target: "C0808", what }));
        const e = r.events.find((x) => x.type === "RaidResolved");
        if (e?.type === "RaidResolved" && ((e.destroyed ?? 0) > 0 || e.fuelLost > 0)) return r.state;
      }
      throw new Error("never hit");
    };
    expect(hit("dump").logistics!.dumps.find((x) => x.hex === "C0808")).toMatchObject({ fuel: 80, stores: 80 });
    expect(hit("pipeline").logistics!.pipelines).toEqual([]);
    const field = (x: GameState) => x.air!.facilities.find((f) => f.hex === "C0808")!.level;
    const after = hit("airfield");
    expect(field(after)).toBe(field(s) - 1);
    expect(raidTargets(c, { ...after, units: { ...after.units, [id]: { ...after.units[id]!, raidedThisStage: false, cpSpent: 0 } } }, "axis", id).map((t) => t.what)).not.toContain("airfield");
    // 15% of eight planes, rounded up.
    expect(hit("planes").air!.squadrons[0]!.planes.reduce((n, p) => n + p.ready + p.unready, 0)).toBe(6);
    expect(hit("convoy").logistics!.convoys[0]).toMatchObject({ trucks: { light: 0, medium: 4, heavy: 0 } });
    // The light truck was as full as the convoy: it held less than a fifth of the whole.
    const left = hit("convoy").logistics!.convoys[0]!.cargo.fuel;
    expect(left).toBeGreaterThan(40);
    expect(left).toBeLessThan(50);
  });

  it("meet men in the trucks: harder to raid, and a trap when they fill the convoy (27.58)", () => {
    const { c, id, s } = game();
    const cv = s.logistics!.convoys[0]!;
    const men = (toe: number, fuel: number): GameState => ({ ...s, logistics: { ...s.logistics!, convoys: [{ ...cv, cargo: { ...none, fuel } }] }, replacements: [{ id: "rp1", side: "commonwealth", hex: "C0808", type: "rifles", toe, unitId: null, trainingLeft: 0, ride: cv.id }] });
    const raids = (from: GameState) => Array.from({ length: 40 }, (_, i) => ok(apply(c, { ...from, rng: { s: (i + 1) * 7919 } }, { type: "Raid", side: "axis", unitId: id, target: "C0808", what: "convoy" })).events.find((x) => x.type === "RaidResolved"));
    for (const e of raids(men(seats(c, { ...cv, cargo: none }), 0))) expect(e).toMatchObject({ destroyed: 0, raiderLost: true });
    for (const e of raids(men(1, 50))) if (e?.type === "RaidResolved") expect([e.destroyed, e.raiderLost]).toEqual([c.rules.raiders!.convoyHits!.includes(e.roll! + 1) ? 1 : 0, e.roll! >= 5]);
  });

  it("find only dumps to raid where combat units stand guard", () => {
    const { c, id, s } = game();
    const guarded = { ...s, units: { ...s.units, c1: { ...s.units["c1"]!, hex: "C0808" } } };
    expect(raidTargets(c, guarded, "axis", id).map((t) => t.what)).toEqual(["dump"]);
  });
});
