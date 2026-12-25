import { describe, expect, it } from "vitest";
import type { Answer, Command, GameContent, GameEvent, GameState, Question, UnitSetup } from "../src/index.js";
import { apply, breakdownForecast, constructionError, createGame, fitsStack, groundForbids, hexStackPoints, loadFraction, mayBreakDown, neighbourIds, wayBack } from "../src/index.js";
import { infantry, tanks, testContent } from "./fixture.js";

const ok = (r: ReturnType<typeof apply>) => {
  if (!r.ok) throw new Error(r.error);
  return r;
};
const first = (c: GameContent, logistics = false): GameState => {
  const s = createGame(c, 3, { logistics }).state;
  return ok(apply(c, s, { type: "ChooseOrder", side: "axis", goFirst: true })).state;
};
const change = (s: GameState, f: (x: any) => void): GameState => {
  const x = JSON.parse(JSON.stringify(s));
  f(x);
  return x;
};

/** Every check above four points costs so many percent; trucks two columns easier would escape column 1. */
function rough(units: UnitSetup[], percent = 50): GameContent {
  const c = testContent(units);
  const result = [{ upTo: 66, result: percent }];
  return {
    ...c,
    terrain: { ...c.terrain, clear: { ...c.terrain["clear"]!, breakdown: 5 } },
    elementTypes: { ...c.elementTypes, "medium-tank": { ...c.elementTypes["medium-tank"]!, breakdownShift: 0 } },
    rules: {
      ...c.rules,
      weather: undefined,
      breakdown: { columns: [0, 1, 2, 4], bands: [[{ upTo: 66, result: 0 }], result, result, result], checkAbove: 0, road: 0.5, trackFactor: 0.5, city: 0.5 },
      logistics: { ...c.rules.logistics!, truckBreakdownShift: -2 },
    },
    scenario: { ...c.scenario, lastTurn: 3, logistics: { dumps: [{ side: "axis", hex: "C0601", ammo: 500, fuel: 500, stores: 500, water: 500 }], convoys: [{ side: "axis", hex: "C0601", trucks: { light: 0, medium: 4, heavy: 0 } }] } },
  } as GameContent;
}
const riders = { ...infantry("a1", "axis", "C0601", 6), trucks: { light: 0, medium: 6, heavy: 0 } } as UnitSetup;
const far = infantry("c1", "commonwealth", "C0110");

describe("a unit's own trucks (21.28, 21.43)", () => {
  it("break down on a roll of their own, stay behind as wrecks, and leave the infantry on foot", () => {
    const c = rough([riders, far]);
    const s = first(c, true);
    const r = ok(apply(c, s, { type: "MoveUnit", side: "axis", unitId: "a1", to: "C0602" }));
    const u = r.state.units["a1"]!;
    expect(u.trucks.medium).toBe(3);
    expect(r.state.brokenDown).toMatchObject([{ type: "truck.medium", toe: 3, unitId: "a1", hex: "C0602" }]);
    expect(r.events.find((e) => e.type === "OnFoot")).toBeDefined();
    expect(r.events.find((e) => e.type === "BreakdownCheck")).toMatchObject({ trucks: true, toeLost: 3, shift: -2 });
  });
  it("are part of what the player is warned of", () => {
    const c = rough([riders, far]);
    const s = first(c, true);
    expect(breakdownForecast(c, s, s.units["a1"]!, ["C0601", "C0602"], 2)).toMatchObject({ checks: true, risk: 1, worst: 3 });
  });
  it("never break down as abstract motorization points (32.55)", () => {
    const c = rough([riders, far]);
    const r = ok(apply(c, first(c), { type: "MoveUnit", side: "axis", unitId: "a1", to: "C0602" }));
    expect(r.state.units["a1"]!.trucks.medium).toBe(6);
  });
});

it("spares the few tanks of a headquarters (21.11)", () => {
  const hq: UnitSetup = { ...tanks("h", "axis", "C0601"), size: "division", elements: [{ type: "medium-tank", toe: 2, max: 2 }, { type: "medium-tank", toe: 8 }] };
  const c = testContent([hq, far]);
  const u = change(first(c), (x) => x.units.h.elements.forEach((e: { group?: string }) => delete e.group)).units["h"]!;
  expect(mayBreakDown(c, u, u.elements).map((e) => e.toe)).toEqual([8]);
});

describe("attaching and detaching first line trucks (8.97, 53.11)", () => {
  const c = rough([riders, infantry("a2", "axis", "C0601", 6), far], 0);
  const s = first(c, true);
  const cv = s.logistics!.convoys[0]!.id;
  const shift = (st: GameState, from: string, to: string | null, medium: number) => apply(c, st, { type: "ShiftTrucks", side: "axis", from, to, trucks: { light: 0, medium, heavy: 0 } });
  it("goes from a convoy to a unit, from unit to unit, and back into a convoy", () => {
    let r = ok(shift(s, cv, "a2", 4)).state;
    expect(r.units["a2"]!.trucks.medium).toBe(4);
    expect(r.logistics!.convoys).toEqual([]);
    r = ok(shift(r, "a1", "a2", 2)).state;
    expect([r.units["a1"]!.trucks.medium, r.units["a2"]!.trucks.medium]).toEqual([4, 6]);
    r = ok(shift(r, "a2", null, 6)).state;
    expect(r.logistics!.convoys).toMatchObject([{ hex: "C0601", trucks: { medium: 6 }, cpSpent: 0 }]);
  });
  it("loses nothing of what is carried", () => {
    const sum = (x: GameState) => (["water", "stores", "ammo"] as const).map((k) => Math.round([...x.logistics!.dumps, ...x.logistics!.convoys.map((v) => v.cargo), ...Object.values(x.units).filter((u) => u.side === "axis").map((u) => u.log!.cargo)].reduce((n, y) => n + y[k], 0)));
    expect(sum(ok(shift(s, "a1", null, 6)).state)).toEqual(sum(s));
  });
  it("holds trucks to a unit in disorder (53.23), and to the time before anything moves", () => {
    expect(shift(change(s, (x) => (x.units.a1.cohesion = -5)), "a1", null, 1).ok).toBe(false);
    expect(shift(change(s, (x) => (x.units.a1.cohesion = -5)), cv, "a1", 1).ok).toBe(true);
    expect(shift(ok(apply(c, s, { type: "MoveUnit", side: "axis", unitId: "a2", to: "C0602" })).state, "a1", null, 1).ok).toBe(false);
    expect(shift(s, "a1", null, 7).ok).toBe(false);
  });
  it("never leaves the smaller trucks of a convoy over their load", () => {
    const mixed = change(s, (x) => {
      x.logistics.convoys[0].trucks = { light: 3, medium: 4, heavy: 0 };
      x.logistics.convoys[0].cargo = { ammo: 0, fuel: 0, stores: 0, water: 0 };
    });
    const full = change(mixed, (x) => {
      const cap = loadFraction(c, x.logistics.convoys[0].trucks, { ammo: 0, fuel: 0, stores: 0, water: 100 });
      x.logistics.convoys[0].cargo.water = Math.floor(100 / cap);
    });
    const r = ok(shift(full, cv, "a2", 4)).state;
    const left = r.logistics!.convoys.find((x) => x.id === cv)!;
    expect(left.trucks).toEqual({ light: 3, medium: 0, heavy: 0 });
    expect(loadFraction(c, left.trucks, left.cargo)).toBeLessThanOrEqual(1);
  });
  it("makes trucks pay for getting away from the enemy (8.64)", () => {
    const r = ok(shift(change(s, (x) => (x.units.a1.engaged = true)), "a1", null, 6)).state;
    expect(r.logistics!.convoys.find((x) => x.id !== cv)!.cpSpent).toBe(c.rules.zoc.leaveEngagedCp);
  });
});

describe("armor that is not there (14.23)", () => {
  const supply = [{ side: "axis" as const, hex: "C0504", ammo: 900, fuel: 90 }, { side: "commonwealth" as const, hex: "C0505", ammo: 900, fuel: 90 }];
  const c = testContent([tanks("a1", "axis", "C0504", 60), infantry("c1", "commonwealth", "C0505", 12)], { supply });
  const cmd: Command = { type: "SubmitCombat", side: "axis", assaults: [{ target: "C0505", units: ["a1"] }], barrages: [] };
  const run = (fire: number) => {
    let s = ok(apply(c, first(c), { type: "EndMovement", side: "axis", fight: true })).state;
    s = ok(apply(c, s, { type: "SetAsks", side: "axis", topics: ["assignment"] })).state;
    let r = ok(apply(c, s, cmd));
    const events: GameEvent[] = [...r.events];
    let q: Question | undefined;
    for (let i = 0; i < 20 && (r.state.pending.kind === "question" || r.state.pending.kind === "retreatBeforeAssault"); i++) {
      const p = r.state.pending;
      if (p.kind === "question") q = p.question;
      const answer: Answer | undefined = p.kind === "question" ? (p.question.ask === "assignment" ? { ask: "assignment", antiArmor: [fire], assault: [60 - fire] } : p.question.suggested) : undefined;
      r = ok(apply(c, r.state, answer ? { type: "Answer", side: p.side, answer } : { type: "RetreatBeforeAssault", side: p.side, units: [] }));
      events.push(...r.events);
    }
    return { q, assault: events.find((e) => e.type === "CloseAssault") as Extract<GameEvent, { type: "CloseAssault" }> | undefined, fired: events.some((e) => e.type === "AntiArmor" && e.side === "axis") };
  };
  it("lets half of the points kept for it join the assault", () => {
    const all = run(0);
    const half = run(60);
    expect(all.q).toMatchObject({ ask: "assignment", enemyArmor: false });
    expect(half.fired).toBe(false);
    expect(half.assault).toBeDefined();
    expect(half.assault!.differential).toBeLessThan(all.assault!.differential);
  });
});

describe("ground that forbids an attack (15.34)", () => {
  it("sends vehicles back one hex only", () => {
    const base = testContent([tanks("a1", "axis", "C0505"), infantry("a2", "axis", "C0505"), infantry("c1", "commonwealth", "C0506")], { terrainAt: (h) => (h === "C0506" ? "saltmarsh" : "clear") });
    const c: GameContent = { ...base, terrain: { ...base.terrain, saltmarsh: { ...base.terrain["clear"]!, id: "saltmarsh", noVehicleAssault: true } } };
    const s = first(c);
    expect(groundForbids(c, s.units["a1"]!, "C0506")).toBe(true);
    expect(groundForbids(c, s.units["a2"]!, "C0506")).toBe(false);
    expect(wayBack(c, s, s.units["a1"]!, "C0506", 1)).toHaveLength(2);
    expect(neighbourIds("C0505")).toContain(wayBack(c, s, s.units["a1"]!, "C0506", 1)![1]);
  });
});

describe("minefields of one's own (24.38, 26.13)", () => {
  it("are taken up by engineers who are told to, after a quiet Stage", () => {
    const sappers: UnitSetup = { ...infantry("e1", "axis", "C0101"), size: "company", elements: [{ type: "sappers", toe: 2 }] };
    const base = testContent([sappers, far]);
    const c: GameContent = { ...base, rules: { ...base.rules, weather: undefined }, scenario: { ...base.scenario, lastTurn: 3 } };
    let s = first(c);
    expect(constructionError(c, s, "axis", "liftMines", ["e1"])).not.toBeNull();
    s = change(s, (x) => x.minefields.push({ id: "m", side: "axis", hex: "C0101", dummy: false, revealed: false }));
    s = ok(apply(c, s, { type: "StartConstruction", side: "axis", kind: "liftMines", units: ["e1"] })).state;
    for (let i = 0; i < 40 && s.clock.stage === 1; i++) {
      const p = s.pending as { kind: string; side: "axis" };
      s = ok(apply(c, s, p.kind === "combat" ? { type: "SubmitCombat", side: p.side, assaults: [], barrages: [] } : p.kind === "patrol" ? { type: "SubmitPatrols", side: p.side, patrols: [] } : { type: "EndPhase", side: p.side })).state;
    }
    expect(s.minefields).toEqual([]);
  });
});

it("gives instructors room in a training area (17.35)", () => {
  const base = testContent([{ ...infantry("new", "axis", "C0505"), morale: -1, trainedMorale: 1 }, { ...infantry("old", "axis", "C0505"), morale: 1 }, infantry("x", "axis", "C0504"), far]);
  const area: GameContent = { ...base, scenario: { ...base.scenario, trainingHexes: { axis: ["C0505"] } } };
  const s = first(base);
  expect(hexStackPoints(area, s, "C0505", "axis")).toBe(hexStackPoints(base, s, "C0505", "axis") - 1);
  expect(fitsStack(area, s, s.units["x"]!, "C0505")).toBe(true);
});
