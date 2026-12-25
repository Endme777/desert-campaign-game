import { describe, expect, it } from "vitest";
import type { Command, GameContent, GameState, Question, UnitSetup } from "../src/index.js";
import { answerError, apply, capturedTargets, createGame, giveUpError, reportOf, viewFor } from "../src/index.js";
import { infantry, tanks, testContent } from "./fixture.js";

const ok = (r: ReturnType<typeof apply>) => {
  if (!r.ok) throw new Error(r.error);
  return r;
};
const SUPPLY = [{ side: "axis" as const, hex: "C0504", ammo: 900, fuel: 90 }, { side: "commonwealth" as const, hex: "C0505", ammo: 900, fuel: 90 }];
const start = (c: GameContent, seed = 1) => ok(apply(c, createGame(c, seed).state, { type: "ChooseOrder", side: "commonwealth", goFirst: true })).state;
const first = (c: GameContent): GameContent => ({ ...c, scenario: { ...c.scenario, fixedInitiative: { [c.scenario.firstTurn]: "commonwealth" } } });

describe("giving up (17.5)", () => {
  const armor: UnitSetup = tanks("c1", "commonwealth", "C0505", 10);
  const c = first(testContent([infantry("a1", "axis", "C0504", 12), infantry("a2", "axis", "C0104", 5), armor, infantry("c2", "commonwealth", "C0505", 6), infantry("c3", "commonwealth", "C0908", 6)], { supply: SUPPLY }));

  it("hands over everything in the hex: men as prisoners, tanks as points of the captor, less what is wrecked", () => {
    const s = start(c);
    expect(giveUpError(c, s, "commonwealth", "C0505")).toBeNull();
    expect(giveUpError(c, s, "commonwealth", "C0908")).toMatch(/no enemy/i);
    const r = ok(apply(c, s, { type: "GiveUp", side: "commonwealth", hex: "C0505", wreck: false }));
    expect(r.state.units.c1).toBeUndefined();
    expect(r.state.units.c2).toBeUndefined();
    expect(r.state.prisoners.reduce((n, p) => n + p.points, 0)).toBe(6);
    expect(r.state.replacements.filter((x) => x.side === "axis").map((x) => x.toe)).toEqual([10]);
    expect(r.state.units.a1!.cpSpent).toBe(2);
    const w = ok(apply(c, s, { type: "GiveUp", side: "commonwealth", hex: "C0505", wreck: true }));
    const e = w.events.find((x) => x.type === "EquipmentWrecked")!;
    const kept = w.state.replacements.filter((x) => x.side === "axis").reduce((n, x) => n + x.toe, 0);
    expect(e.type === "EquipmentWrecked" && e.weapons + kept).toBe(10);
  });

  it("asks the captor where the prisoners go, within three hexes", () => {
    let s = ok(apply(c, start(c), { type: "SetAsks", side: "axis", topics: ["captures"] })).state;
    s = ok(apply(c, s, { type: "GiveUp", side: "commonwealth", hex: "C0505", wreck: false })).state;
    expect(s.pending.kind).toBe("question");
    const q = (s.pending as { question: Extract<Question, { ask: "place" }> }).question;
    expect(q.options.length).toBeGreaterThan(5);
    expect(answerError(q, { ask: "place", to: "C0908" })).not.toBeNull();
    const to = q.options.find((h) => h !== "C0504")!;
    s = ok(apply(c, s, { type: "Answer", side: "axis", answer: { ask: "place", to } })).state;
    expect(s.prisoners[0]!.hex).toBe(to);
    expect(s.units[s.prisoners[0]!.guardId!]!.hex).toBe(to);
  });
});

describe("captured weapons (15.86)", () => {
  it("stand in for lost points of the same kind, where they are sent", () => {
    const own: UnitSetup = { ...tanks("a1", "axis", "C0504", 10), elements: [{ type: "ax.tank", toe: 4, max: 10 }] };
    const base = first(testContent([own, infantry("a2", "axis", "C0504", 12), tanks("c1", "commonwealth", "C0505", 5), infantry("c3", "commonwealth", "C0908", 6)], { supply: SUPPLY }));
    const types = Object.keys(base.elementTypes);
    const tank = (side: string) => base.scenario.units.find((u) => u.side === side && base.elementTypes[u.elements[0]!.type]!.kind === "tank")!.elements[0]!.type;
    expect(types.length).toBeGreaterThan(0);
    // The two sides have different tanks.
    const foreign = `${tank("commonwealth")}.x`;
    const c: GameContent = {
      ...base,
      elementTypes: { ...base.elementTypes, "ax.tank": base.elementTypes[tank("commonwealth")]!, [foreign]: base.elementTypes[tank("commonwealth")]! },
      scenario: { ...base.scenario, units: base.scenario.units.map((u) => (u.id === "c1" ? { ...u, elements: [{ type: foreign, toe: 5 }] } : u)) },
    };
    let s = ok(apply(c, start(c), { type: "GiveUp", side: "commonwealth", hex: "C0505", wreck: false })).state;
    const pts = s.replacements.find((r) => r.type === foreign)!;
    expect(pts.unitId).toBeNull();
    expect(capturedTargets(c, s, "axis", pts.id)).toEqual([{ unitId: "a1", room: 6 }]);
    for (let i = 0; i < 40 && !(s.pending.kind === "movement" && s.pending.side === "axis"); i++) {
      const p = s.pending;
      const cmd: Command = p.kind === "movement" ? { type: "EndPhase", side: p.side } : p.kind === "patrol" ? { type: "SubmitPatrols", side: p.side, patrols: [] } : { type: "ChooseOrder", side: (p as { side: "axis" }).side, goFirst: true };
      s = ok(apply(c, s, cmd)).state;
    }
    s = ok(apply(c, s, { type: "SendCaptured", side: "axis", replacementsId: pts.id, unitId: "a1" })).state;
    for (let i = 0; i < 40 && s.replacements.some((r) => r.id === pts.id); i++) {
      const p = s.pending;
      const cmd: Command = p.kind === "movement" ? { type: "EndPhase", side: p.side } : p.kind === "patrol" ? { type: "SubmitPatrols", side: p.side, patrols: [] } : { type: "ChooseOrder", side: (p as { side: "axis" }).side, goFirst: true };
      s = ok(apply(c, s, cmd)).state;
    }
    expect(s.units.a1!.elements.map((e) => [e.type, e.toe, e.max])).toEqual([["ax.tank", 4, 5], [foreign, 5, 5]]);
  });
});

describe("reports on battalions (16.53)", () => {
  it("make up the picture of their formation", () => {
    const c = testContent([infantry("a1", "axis", "C0504", 12), infantry("c1", "commonwealth", "C0505", 8)], { supply: SUPPLY });
    const s = start(first(c));
    const r = { turn: 1, stage: 1, kind: "infantry", motorized: false, toe: 3, hex: "C0505" };
    const u = { ...s.units.c1!, members: [{ id: "m1", name: "1st", short: "1", size: "battalion" as const, assignedTo: null }, { id: "m2", name: "2nd", short: "2", size: "battalion" as const, assignedTo: null }], elements: [{ ...s.units.c1!.elements[0]!, group: "m1" }, { ...s.units.c1!.elements[0]!, group: "m2" }] };
    const t: GameState = { ...s, units: { ...s.units, c1: u as never }, intel: { ...s.intel, axis: { m1: { ...r, name: "1st", of: "c1" } } } };
    expect(reportOf(t, "axis", t.units.c1!)).toMatchObject({ toe: 3, partial: true });
    expect(viewFor(t, "axis", c).state.units.c1!.elements.map((e) => e.toe)).toEqual([3, 8]);
  });
});
