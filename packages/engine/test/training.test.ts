import { describe, expect, it } from "vitest";
import type { Command, GameContent, GameState, Scenario, UnitSetup } from "../src/index.js";
import { apply, comingWithdrawals, createGame } from "../src/index.js";
import { infantry, testContent } from "./fixture.js";

function ok(r: ReturnType<typeof apply>): GameState {
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

function withScenario(units: UnitSetup[], extra: Partial<Scenario>): GameContent {
  const c = testContent(units, {
    supply: [
      { side: "axis", hex: "C0101", ammo: 40, fuel: 50 },
      { side: "commonwealth", hex: "C1010", ammo: 40, fuel: 50 },
    ],
  });
  return { ...c, scenario: { ...c.scenario, lastTurn: 3, ...extra } };
}

/** Both sides pass every decision until the given Game-Turn and Stage begin (or the game ends). */
function passUntil(c: GameContent, s: GameState, turn: number, stage: number): GameState {
  for (let i = 0; i < 500; i++) {
    if (s.clock.turn > turn || (s.clock.turn === turn && s.clock.stage >= stage) || s.pending.kind === "gameOver") return s;
    const p = s.pending;
    let cmd: Command;
    if (p.kind === "initiative") cmd = { type: "ChooseOrder", side: p.side, goFirst: true };
    else if (p.kind === "movement") cmd = { type: "EndPhase", side: p.side };
    else if (p.kind === "combat") cmd = { type: "SubmitCombat", side: p.side, assaults: [], barrages: [] };
    else if (p.kind === "patrol") cmd = { type: "SubmitPatrols", side: p.side, patrols: [] };
    else if (p.kind === "reserveRelease") cmd = { type: "ReleaseReserves", side: p.side, units: p.units };
    else if (p.kind === "convoys") cmd = { type: "MoveConvoys", side: p.side, orders: [] };
    else cmd = { type: "RetreatBeforeAssault", side: p.side, units: [] };
    s = ok(apply(c, s, cmd));
  }
  return s;
}

const recruits: UnitSetup = { ...infantry("new", "commonwealth", "C0909"), morale: -1, trainedMorale: 1 };
const veterans: UnitSetup = { ...infantry("old", "commonwealth", "C0909"), morale: 1 };

describe("training", () => {
  it("raises an untrained unit's morale a point every few quiet Stages with an instructor", () => {
    const c = withScenario([infantry("a1", "axis", "C0101"), recruits, veterans], { trainingHexes: { commonwealth: ["C0909"] } });
    let s = createGame(c, 1).state;
    expect(s.units["new"]!.morale).toBe(-1);
    // The demo rules give a point for every two Stages.
    s = passUntil(c, s, 1, 3);
    expect(s.units["new"]!.morale).toBe(0);
    s = passUntil(c, s, 2, 2);
    expect(s.units["new"]!.morale).toBe(1);
    // Never past the trained rating.
    s = passUntil(c, s, 3, 3);
    expect(s.units["new"]!.morale).toBe(1);
  });

  it("does not train without an instruction battalion", () => {
    const c = withScenario([infantry("a1", "axis", "C0101"), recruits], { trainingHexes: { commonwealth: ["C0909"] } });
    const s = passUntil(c, createGame(c, 1).state, 2, 2);
    expect(s.units["new"]!.morale).toBe(-1);
  });
});

describe("replacements and withdrawals", () => {
  it("brings scheduled replacement points, which train before joining their unit", () => {
    const weak: UnitSetup = { ...infantry("c1", "commonwealth", "C0909", 6) };
    const c = withScenario([infantry("a1", "axis", "C0101"), weak], {
      trainingHexes: { commonwealth: ["C0909"] },
      replacementArrivals: [{ turn: 1, stage: 2, side: "commonwealth", type: "rifles", toe: 2, hexes: ["C0909"] }],
    });
    let s = createGame(c, 1).state;
    // Knock the unit down so it has room.
    s = { ...s, units: { ...s.units, c1: { ...s.units["c1"]!, elements: [{ type: "rifles", toe: 3, max: 6 }] } } };
    s = passUntil(c, s, 1, 2);
    expect(s.replacements).toEqual([expect.objectContaining({ type: "rifles", toe: 2, unitId: "c1", trainingLeft: 2 })]);
    // Infantry trains two Stages in the demo rules; it joins at the next Organization Phase after that.
    s = passUntil(c, s, 2, 2);
    expect(s.units["c1"]!.elements[0]!.toe).toBe(5);
    expect(s.replacements).toEqual([]);
  });

  it("withdraws a unit that reaches its withdrawal hex in time, and loses one that does not", () => {
    const c = withScenario([infantry("a1", "axis", "C0101"), infantry("home", "commonwealth", "C0909"), infantry("away", "commonwealth", "C0505")], {
      withdrawalHexes: { commonwealth: ["C0909"] },
      withdrawals: [{ turn: 1, stage: 2, side: "commonwealth", units: ["home", "away"] }],
    });
    const s = passUntil(c, createGame(c, 1).state, 1, 2);
    expect(s.units["home"]).toBeUndefined();
    expect(s.units["away"]).toBeUndefined();
    expect(s.totals.commonwealth.unitsLost).toBe(1);
  });

  it("lets the owner pick who leaves where the schedule names a kind, and a stand-in for a unit that cannot (20.82, 20.85)", () => {
    const c = withScenario(["away", "b1", "b2", "b3"].map((id) => infantry(id, "commonwealth", id === "away" ? "C0505" : "C0909")).concat(infantry("a1", "axis", "C0101")), {
      withdrawalHexes: { commonwealth: ["C0909"] },
      withdrawals: [{ turn: 1, stage: 2, side: "commonwealth", units: ["away"], any: { size: "battalion", kind: "infantry", count: 1, prefer: ["b2"] } }],
    });
    const start = createGame(c, 1).state;
    expect(comingWithdrawals(c, start, "commonwealth", 3)).toMatchObject([{ turn: 1, stage: 2, units: [{ id: "away", there: false, strong: true }], any: { count: 1 } }]);
    // Left to the engine: the one named is lost, the preferred one leaves.
    expect(Object.keys(passUntil(c, start, 1, 2).units).sort()).toEqual(["a1", "b1", "b3"]);
    let s = ok(apply(c, start, { type: "SetAsks", side: "commonwealth", topics: ["withdrawals"] }));
    const questions: string[] = [];
    for (let i = 0; i < 60 && (s.clock.stage < 2 || s.pending.kind === "question"); i++) {
      const p = s.pending;
      if (p.kind === "question") {
        if (p.question.ask !== "withdraw") throw new Error(p.question.ask);
        questions.push(`${p.question.instead ?? ""}:${p.question.options.map((o) => o.id).join()}`);
        expect(apply(c, s, { type: "Answer", side: "commonwealth", answer: { ask: "withdraw", ids: ["b1", "b3"] } }).ok).toBe(false);
        s = ok(apply(c, s, { type: "Answer", side: "commonwealth", answer: { ask: "withdraw", ids: [p.question.instead ? "b1" : "b3"] } }));
        continue;
      }
      s = p.kind === "initiative" ? ok(apply(c, s, { type: "ChooseOrder", side: p.side, goFirst: true })) : ok(apply(c, s, p.kind === "combat" ? { type: "SubmitCombat", side: p.side, assaults: [], barrages: [] } : ({ type: "EndPhase", side: (p as { side: "axis" }).side } as Command)));
    }
    expect(questions).toEqual(["away:away,b1,b2,b3", ":b2,b3,away"]);
    expect(Object.keys(s.units).sort()).toEqual(["a1", "away", "b2"]);
    expect(s.totals.commonwealth.unitsLost).toBe(0);
  });

  it("sends transport along with withdrawn units, and back with them (4.43a)", () => {
    const home: UnitSetup = { ...infantry("home", "commonwealth", "C0909"), trucks: { light: 0, medium: 3, heavy: 0 } };
    const extra: Partial<Scenario> = {
      withdrawalHexes: { commonwealth: ["C0909"] },
      withdrawals: [{ turn: 1, stage: 2, side: "commonwealth", units: ["home"], transport: { value: 8, points: 5 } }],
      reinforcements: [{ turn: 2, stage: 1, unit: { ...home, id: "again", trucks: { light: 9, medium: 9, heavy: 9 } }, trucksFrom: ["1/2"] }],
      convoyTrucks: { axis: 100, commonwealth: 40 },
    };
    const c = withScenario([infantry("a1", "axis", "C0101"), infantry("c2", "commonwealth", "C0910"), home], extra);
    // Simple supply: motorization points, the unit's own first.
    const s = passUntil(c, createGame(c, 1).state, 1, 2);
    expect(s.takenAlong).toEqual({ "1/2": { light: 0, medium: 5, heavy: 0 } });
    expect(s.motorization?.commonwealth).toBe(38);
    expect(passUntil(c, s, 2, 1).units["again"]!.trucks).toEqual({ light: 0, medium: 5, heavy: 0 });
    // Logistics Game: truck value, made up from the convoys there.
    const full = { ammo: 500, fuel: 500, stores: 500, water: 500 };
    const l = withScenario([infantry("a1", "axis", "C0101"), infantry("c2", "commonwealth", "C0910"), home], {
      ...extra,
      logistics: { dumps: [{ side: "axis", hex: "C0101", ...full }, { side: "commonwealth", hex: "C0909", ...full }], convoys: [{ side: "commonwealth", hex: "C0909", trucks: { light: 4, medium: 2, heavy: 3 } }] },
    });
    const t = passUntil(l, createGame(l, 1, { logistics: true }).state, 1, 2);
    expect(t.takenAlong).toEqual({ "1/2": { light: 4, medium: 5, heavy: 1 } });
    expect(t.logistics!.convoys.find((x) => x.side === "commonwealth")!.trucks).toEqual({ light: 0, medium: 0, heavy: 2 });
  });
});
