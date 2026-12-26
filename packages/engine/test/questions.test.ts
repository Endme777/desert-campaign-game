import { describe, expect, it } from "vitest";
import type { Answer, Command, GameContent, GameEvent, GameState, Question, UnitSetup } from "../src/index.js";
import { apply, createGame, hexDistance, moverOf, neighbourIds, stepCost, viewFor } from "../src/index.js";
import { infantry, tanks, testContent } from "./fixture.js";

const SUPPLY = [{ side: "axis" as const, hex: "C0504", ammo: 900, fuel: 90 }, { side: "commonwealth" as const, hex: "C0505", ammo: 900, fuel: 90 }];
const unit = (id: string, side: "axis" | "commonwealth", hex: string, elements: UnitSetup["elements"], size: UnitSetup["size"] = "battalion"): UnitSetup => ({ ...infantry(id, side, hex), size, elements });
const ok = (r: ReturnType<typeof apply>) => {
  if (!r.ok) throw new Error(r.error);
  return r;
};
/** Every assault costs both sides the same, and drives the defender back so many hexes. */
const fixed = (c: GameContent, loss: number, retreat = 0): GameContent => ({
  ...c,
  rules: {
    ...c.rules,
    morale: { ...c.rules.morale, table: {} },
    closeAssault: c.rules.closeAssault.map((k) => ({
      ...k,
      attackerLoss: [{ upTo: 66, result: loss }],
      defenderLoss: [{ upTo: 66, result: loss }],
      attackerCaptured: [], defenderCaptured: [], attackerEngaged: [],
      defenderRetreat: [1, 2, 3].map((n) => (n === retreat ? [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] : [])),
    })),
  },
});
const fight = (c: GameContent, asks: GameState["asks"], seed = 1): GameState => {
  let s = ok(apply(c, createGame(c, seed).state, { type: "ChooseOrder", side: "axis", goFirst: true })).state;
  if (s.pending.kind === "movement") s = ok(apply(c, s, { type: "EndMovement", side: "axis", fight: true })).state;
  expect(s.pending.kind).toBe("combat");
  for (const side of ["axis", "commonwealth"] as const) if (asks?.[side]) s = ok(apply(c, s, { type: "SetAsks", side, topics: asks[side]! })).state;
  return s;
};
/** Answers every question; the default is what the engine suggests. */
const play = (c: GameContent, s: GameState, cmd: Command, answer: (q: Question, n: number) => Answer = (q) => q.suggested) => {
  const events: GameEvent[] = [];
  const asked: Question[] = [];
  let r = ok(apply(c, s, cmd));
  events.push(...r.events);
  for (let i = 0; i < 50 && (r.state.pending.kind === "question" || r.state.pending.kind === "retreatBeforeAssault"); i++) {
    const p = r.state.pending;
    if (p.kind === "question") asked.push(p.question);
    r = ok(apply(c, r.state, p.kind === "question" ? { type: "Answer", side: p.side, answer: answer(p.question, asked.length) } : { type: "RetreatBeforeAssault", side: p.side, units: [] }));
    events.push(...r.events);
  }
  return { state: r.state, events, asked };
};
const toe = (s: GameState, id: string) => s.units[id]?.elements.map((e) => e.toe) ?? [];
const attack: Command = { type: "SubmitCombat", side: "axis", assaults: [{ target: "C0505", units: ["a1", "a2"] }], barrages: [] };

describe("choices in the middle of a command", () => {
  const c = fixed(testContent([infantry("a1", "axis", "C0504", 12), infantry("a2", "axis", "C0504", 12), infantry("c1", "commonwealth", "C0505", 12), infantry("c2", "commonwealth", "C0505", 8)], { supply: SUPPLY }), 20);
  const s = fight(c, { axis: ["losses"], commonwealth: ["losses"] });

  it("ends as it would have without asking when the suggestions are taken, with every event told once", () => {
    const quiet = play(c, { ...s, asks: {} }, attack);
    const asked = play(c, s, attack);
    expect(asked.asked.map((q) => q.ask)).toEqual(["losses", "losses"]);
    expect(asked.events).toEqual(quiet.events);
    const { asks: _a, resume: _r, ...x } = asked.state;
    const { asks: _b, ...y } = quiet.state;
    expect(x).toEqual(y);
  });

  it("lets each side say who takes its losses", () => {
    const all = play(c, s, attack, (q) => (q.ask === "losses" ? { ask: "losses", take: q.items.map((x) => (x.unitId === "c2" || x.unitId === "a2" ? Math.ceil(q.points / x.worth) : 0)) } : q.suggested));
    expect(toe(all.state, "c1")).toEqual([12]);
    expect(toe(all.state, "a1")).toEqual([12]);
    expect(toe(all.state, "c2")[0]).toBeLessThan(8);
    expect(toe(all.state, "a2")[0]).toBeLessThan(12);
  });

  it("does not take too little, and stops asking when told so", () => {
    let r = ok(apply(c, s, attack));
    while (r.state.pending.kind !== "question") r = ok(apply(c, r.state, { type: "RetreatBeforeAssault", side: "commonwealth", units: [] }));
    const p = r.state.pending;
    if (p.kind !== "question" || p.question.ask !== "losses") throw new Error("no question");
    expect(apply(c, r.state, { type: "Answer", side: p.side, answer: { ask: "losses", take: p.question.items.map(() => 0) } }).ok).toBe(false);
    expect(apply(c, r.state, { type: "Answer", side: p.side === "axis" ? "commonwealth" : "axis", answer: p.question.suggested }).ok).toBe(false);
    const rest = ok(apply(c, r.state, { type: "Answer", side: p.side, answer: { ...p.question.suggested, rest: true } }));
    expect(rest.state.pending.kind).not.toBe("retreatBeforeAssault");
    // Nobody sees the game kept behind the question.
    expect(viewFor(r.state, "axis", c).state.resume).toBeUndefined();
  });
});

describe("falling back after an assault (15.82)", () => {
  const c = fixed(testContent([infantry("a1", "axis", "C0504", 12), infantry("a2", "axis", "C0504", 12), infantry("c1", "commonwealth", "C0505", 20)], { supply: SUPPLY }), 0, 2);
  it("goes where the player says, or stands for ten percent a hex", () => {
    const s = fight(c, { commonwealth: ["retreat"] });
    const stay = play(c, s, attack, (q) => (q.ask === "fallBack" ? { ask: "fallBack", to: "C0505" } : q.suggested));
    expect(stay.state.units["c1"]!.hex).toBe("C0505");
    expect(stay.events.find((e) => e.type === "Retreated")).toMatchObject({ extraLossPct: 20 });
    expect(toe(stay.state, "c1")).toEqual([16]);
    const back = play(c, s, attack, (q) => (q.ask === "fallBack" ? { ask: "fallBack", to: q.options.filter((o) => o.extraPct === 0).at(-1)!.to } : q.suggested));
    expect(hexDistance(back.state.units["c1"]!.hex, "C0504")).toBe(3);
    expect(toe(back.state, "c1")).toEqual([20]);
  });
});

describe("salt marsh and soft desert (8.44, 8.45, 53.3)", () => {
  const dry = ["C0504", "C0505", "C0501", "C0502", "C0503", "C0808"];
  const lorries = { light: 0, medium: 20, heavy: 0 };
  const c = fixed(
    testContent(
      [infantry("a1", "axis", "C0504", 12), infantry("a2", "axis", "C0504", 12), { ...unit("c1", "commonwealth", "C0505", [{ type: "rifles", toe: 12 }, { type: "field-gun", toe: 4 }], "brigade"), trucks: lorries }],
      { supply: SUPPLY, terrainAt: (h) => (dry.includes(h) ? "clear" : "saltmarsh") },
    ),
    0,
    2,
  );

  it("lets troops with no other way out go on on foot, and takes them if the enemy is near", () => {
    const s = fight(c, { commonwealth: ["retreat"] });
    const r = play(c, s, attack, (q) => (q.ask === "fallBack" ? { ask: "fallBack", to: q.options.find((o) => o.abandons && o.extraPct === 0)!.to } : q.suggested));
    expect(r.events.find((e) => e.type === "VehiclesAbandoned")).toMatchObject({ toe: 4, trucks: 20 });
    expect(r.state.units["c1"]).toMatchObject({ stranded: true, trucks: { medium: 0 } });
    expect(toe(r.state, "c1")).toEqual([12, 0]);
    let end = r.state;
    for (let i = 0; i < 20 && end.brokenDown.some((w) => w.abandoned === "fresh"); i++) {
      const p = end.pending;
      const cmd: Command = p.kind === "movement" ? { type: "EndPhase", side: p.side } : p.kind === "question" ? { type: "Answer", side: p.side, answer: p.question.suggested } : { type: "SubmitCombat", side: "axis", assaults: [], barrages: [] };
      end = ok(apply(c, end, cmd)).state;
    }
    expect(end.units["c1"]).toBeUndefined();
    expect(end.brokenDown.map((w) => [w.side, w.toe]).sort()).toEqual([["axis", 20], ["axis", 4]]);
  });

  it("keeps the vehicles for engineers to get out", () => {
    const eng = { ...unit("e1", "axis", "C0505", [{ type: "sappers", toe: 1 }]), trucks: { light: 0, medium: 2, heavy: 0 } };
    const k = testContent([eng, infantry("c1", "commonwealth", "C0909")], { supply: [{ side: "axis", hex: "C0505", ammo: 90, fuel: 90 }], terrainAt: (h) => (dry.includes(h) ? "clear" : "saltmarsh") });
    let s = ok(apply(k, createGame(k, 1).state, { type: "ChooseOrder", side: "axis", goFirst: true })).state;
    const swamp = neighbourIds("C0505").find((h) => !dry.includes(h))!;
    s = { ...s, brokenDown: [{ id: "w1", side: "axis", origin: "axis", hex: swamp, unitId: "", type: "field-gun", toe: 3, destroyed: false, towed: false, abandoned: "left" }] };
    s = ok(apply(k, s, { type: "RecoverVehicles", side: "axis", unitId: "e1", wreckId: "w1" })).state;
    expect(s.brokenDown).toEqual([]);
    expect(s.units["e1"]!.cpSpent).toBe(10);
    expect(s.replacements[0]).toMatchObject({ hex: "C0505", type: "field-gun", toe: 3 });
  });

  it("lets armoured cars leave the track in a marsh, and keeps light trucks out of soft sand", () => {
    const k = testContent([unit("cars", "axis", "C0505", [{ type: "armoured-car", toe: 4 }]), tanks("t", "axis", "C0505")], { supply: [{ side: "axis", hex: "C0505", ammo: 90, fuel: 90 }], terrainAt: (h) => (dry.includes(h) ? "clear" : "saltmarsh") });
    const s = createGame(k, 1).state;
    const swamp = neighbourIds("C0505").find((h) => !dry.includes(h))!;
    const go = (x: GameContent, u: GameState["units"][string]) => stepCost(x, moverOf(x, u), "C0505", swamp, s);
    expect(go(k, s.units["cars"]!)).not.toBeNull();
    expect(go(k, s.units["t"]!)).toBeNull();
    const sand: GameContent = { ...k, map: { ...k.map, hexes: { ...k.map.hexes, [swamp]: "desert" } }, terrain: { ...k.terrain, desert: { ...k.terrain["desert"]!, noLightVehicles: true } } };
    expect(go(sand, s.units["t"]!)).not.toBeNull();
    expect(go(sand, { ...s.units["t"]!, trucks: { light: 1, medium: 0, heavy: 0 } })).toBeNull();
  });
});

describe("who does what in an assault (14.26, 15.16)", () => {
  const c = fixed(testContent([tanks("a1", "axis", "C0504", 10), infantry("a2", "axis", "C0504", 12), tanks("c1", "commonwealth", "C0505", 10), infantry("c2", "commonwealth", "C0505", 12)], { supply: SUPPLY }), 0);
  const split = (tank: [number, number], foot: [number, number]) => (q: Question): Answer =>
    q.ask === "assignment"
      ? { ask: "assignment", antiArmor: q.rows.map((r) => (r.antiArmor > 0 ? tank[0] : foot[0])), assault: q.rows.map((r) => (r.antiArmor > 0 ? tank[1] : foot[1])) }
      : q.suggested;
  it("fires with some tanks and charges with the others", () => {
    const s = fight(c, { axis: ["assignment"] });
    const fire = (n: number) => (play(c, s, attack, split([n, 10 - n], [0, 12])).events.find((e) => e.type === "AntiArmor" && e.side === "axis") as Extract<GameEvent, { type: "AntiArmor" }>).strength;
    expect(fire(4)).toBeCloseTo(0.4 * fire(10));
  });
  it("makes a probe of it when less than half goes in", () => {
    const s = fight(c, { axis: ["assignment"] });
    const probe = (a: [number, number], b: [number, number]) => (play(c, s, attack, split(a, b)).events.find((e) => e.type === "CloseAssault") as Extract<GameEvent, { type: "CloseAssault" }>).probe;
    expect(probe([0, 5], [0, 5])).toBe(true);
    expect(probe([5, 5], [0, 12])).toBe(false);
  });
  it("does not call it a probe because bombs or shells have pinned troops, or because guns stay back", () => {
    const k = fixed(testContent([unit("a1", "axis", "C0504", [5, 12].map((toe) => ({ ...infantry("a1", "axis", "C0504").elements[0]!, toe }))), unit("g1", "axis", "C0504", [{ type: "field-gun", toe: 9 }]), infantry("c1", "commonwealth", "C0505", 12)], { supply: SUPPLY }), 0);
    const s = fight(k, { axis: ["assignment"] });
    const pinned: GameState = { ...s, units: { ...s.units, a1: { ...s.units["a1"]!, elements: s.units["a1"]!.elements.map((e, i) => (i === 1 ? { ...e, airPinned: true } : e)) } } };
    const all: Command = { type: "SubmitCombat", side: "axis", assaults: [{ target: "C0505", units: ["a1", "g1"] }], barrages: [] };
    const probe = (x: GameState, answer?: (q: Question) => Answer) => (play(k, x, all, answer).events.find((e) => e.type === "CloseAssault") as Extract<GameEvent, { type: "CloseAssault" }>).probe;
    const copy = (q: Question): Answer => ({ ...q.suggested });
    expect(probe({ ...pinned, asks: {} })).toBe(false);
    expect(probe(pinned)).toBe(false);
    // The page sends an answer of its own, also when the player changes nothing.
    expect(probe(pinned, copy)).toBe(false);
    expect(probe(s, (q) => (q.ask === "assignment" ? { ...q.suggested, assault: q.suggested.assault.map((n) => Math.floor(n / 3)) } : q.suggested))).toBe(true);
  });
  it("runs from an assault when the defender holds everything back (15.29)", () => {
    const s = fight(c, { commonwealth: ["assignment"] });
    const r = play(c, s, attack, split([0, 0], [0, 0]));
    expect(r.events.find((e) => e.type === "CloseAssault")).toMatchObject({ undefended: true, retreat: 3 });
  });
});

describe("one unit against two hexes", () => {
  const NEXT = neighbourIds("C0504").find((h) => h !== "C0505" && hexDistance(h, "C0505") === 1)!;
  const c = fixed(testContent([infantry("a1", "axis", "C0504", 12), infantry("a2", "axis", "C0504", 12), infantry("c1", "commonwealth", "C0505", 12), infantry("c2", "commonwealth", NEXT, 12)], { supply: [...SUPPLY, { side: "commonwealth", hex: NEXT, ammo: 900, fuel: 90 }] }), 20);
  it("sends part of its strength to each (15.16), never more than it has", () => {
    const s = fight(c, {});
    const both = (n: number): Command => ({ type: "SubmitCombat", side: "axis", barrages: [], assaults: [{ target: "C0505", units: ["a1", "a2"], toe: { a1: [n] } }, { target: NEXT, units: ["a1"], toe: { a1: [6] } }] });
    expect(apply(c, s, both(7)).ok).toBe(false);
    const r = play(c, s, both(6));
    expect(r.events.filter((e) => e.type === "CloseAssault")).toHaveLength(2);
  });
  it("or attacks both at once, and both sides' losses are spread (15.24)", () => {
    const s = fight(c, {});
    const r = play(c, s, { type: "SubmitCombat", side: "axis", barrages: [], assaults: [{ target: "C0505", also: NEXT, units: ["a1", "a2"] }] });
    const e = r.events.find((x) => x.type === "CloseAssault") as Extract<GameEvent, { type: "CloseAssault" }>;
    expect(e.also).toBe(NEXT);
    expect(e.defenderLosses.map((l) => l.unitId).sort()).toEqual(["c1", "c2"]);
  });
});

describe("a unit with guns against two hexes", () => {
  it("counts the guns it sends elsewhere among the points that could go (15.25)", () => {
    const NEXT = neighbourIds("C0504").find((h) => h !== "C0505" && hexDistance(h, "C0505") === 1)!;
    const foot = infantry("a1", "axis", "C0504").elements[0]!;
    const c = fixed(testContent([unit("a1", "axis", "C0504", [{ ...foot, toe: 10 }, { type: "field-gun", toe: 4 }]), infantry("c1", "commonwealth", "C0505", 12), infantry("c2", "commonwealth", NEXT, 12)], { supply: SUPPLY }), 0);
    const at = (men: number) => {
      const r = play(c, fight(c, {}), { type: "SubmitCombat", side: "axis", barrages: [], assaults: [{ target: "C0505", units: ["a1"], toe: { a1: [men, 0] } }, { target: NEXT, units: ["a1"], toe: { a1: [0, 4] } }] });
      return (r.events.find((e) => e.type === "CloseAssault" && e.target === "C0505") as Extract<GameEvent, { type: "CloseAssault" }>).probe;
    };
    // 2 men and 4 guns of 14 points are less than half; 4 men and 4 guns are more.
    expect(at(2)).toBe(true);
    expect(at(4)).toBe(false);
  });
});

describe("defensive barrage (12.1)", () => {
  const c = fixed(testContent([infantry("a1", "axis", "C0504", 12), infantry("a2", "axis", "C0504", 12), infantry("c1", "commonwealth", "C0505", 12), unit("g1", "commonwealth", "C0505", [{ type: "field-gun", toe: 6 }])], { supply: SUPPLY }), 0);
  const shots = (r: { events: GameEvent[] }) => r.events.filter((e) => e.type === "Barrage" && e.side === "commonwealth");
  it("is the defender's to lay, or to save the ammunition", () => {
    const s = fight(c, { commonwealth: ["barrage"] });
    expect(shots(play(c, s, attack)).length).toBeGreaterThan(0);
    expect(shots(play(c, s, attack, (q) => (q.ask === "barrage" ? { ask: "barrage", barrages: [] } : q.suggested)))).toHaveLength(0);
    // Also when nobody attacks him.
    const calm = play(c, s, { type: "SubmitCombat", side: "axis", assaults: [], barrages: [] }, (q) => (q.ask === "barrage" ? { ask: "barrage", barrages: [{ target: "C0504", units: ["g1"], aim: "infantry" }] } : q.suggested));
    expect(shots(calm)).toHaveLength(1);
  });
});
