import { describe, expect, it } from "vitest";
import type { Command, GameContent, GameState } from "../src/index.js";
import { apply, createGame, reachableHexes, stepCost, viewFor } from "../src/index.js";
import { infantry, tanks, testContent } from "./fixture.js";

function ok(r: ReturnType<typeof apply>): GameState {
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

/** Create a game and let the Axis act first. */
function start(content: GameContent, seed = 1): GameState {
  const { state } = createGame(content, seed);
  expect(state.pending).toEqual({ kind: "initiative", side: "axis" });
  return ok(apply(content, state, { type: "ChooseOrder", side: "axis", goFirst: true }));
}

describe("movement", () => {
  it("prices terrain, roads and hexsides", () => {
    const content = testContent([], {
      hexsides: [["C0505", "C0506", "escarpment", "C0505"]],
    });
    expect(stepCost(content, "foot", "C0504", "C0505")).toBe(2);
    expect(stepCost(content, "foot", "C0501", "C0502")).toBe(1);
    expect(stepCost(content, "vehicle", "C0501", "C0502")).toBe(0.5);
    // Climbing the escarpment: on foot it costs extra; vehicles cannot.
    expect(stepCost(content, "foot", "C0505", "C0506")).toBe(7);
    expect(stepCost(content, "vehicle", "C0505", "C0506")).toBeNull();
    // Coming down without a track is closed to vehicles too.
    expect(stepCost(content, "vehicle", "C0506", "C0505")).toBeNull();
  });

  it("stops in an enemy zone of control and never enters an enemy hex", () => {
    const content = testContent([infantry("a1", "axis", "C0505"), infantry("c1", "commonwealth", "C0508")]);
    const state = start(content);
    const reach = reachableHexes(content, state, "a1");
    expect(reach.cost.get("C0506")).toBe(2);
    expect(reach.cost.has("C0507")).toBe(true); // next to the enemy: enter and stop
    expect(reach.cost.has("C0508")).toBe(false);
  });

  it("applies a move, spends CP and leaves the old state alone", () => {
    const content = testContent([infantry("a1", "axis", "C0501"), infantry("c1", "commonwealth", "C1010")]);
    const state = start(content);
    const next = ok(apply(content, state, { type: "MoveUnit", side: "axis", unitId: "a1", to: "C0504" }));
    expect(next.units["a1"]!.hex).toBe("C0504");
    expect(next.units["a1"]!.cpSpent).toBe(3);
    expect(state.units["a1"]!.hex).toBe("C0501");
  });

  it("draws fuel from supply when vehicles first move", () => {
    const content = testContent([tanks("a1", "axis", "C0203"), infantry("c1", "commonwealth", "C1010")]);
    const state = start(content);
    const fuelBefore = Object.values(state.supply).find((s) => s.side === "axis")!.fuel;
    const r = apply(content, state, { type: "MoveUnit", side: "axis", unitId: "a1", to: "C0205" });
    const next = ok(r);
    const fuelAfter = Object.values(next.supply).find((s) => s.side === "axis")!.fuel;
    expect(fuelAfter).toBeLessThan(fuelBefore);
    expect(r.ok && r.events.some((e) => e.type === "FuelDrawn")).toBe(true);
  });

  it("rejects illegal commands", () => {
    const content = testContent([infantry("a1", "axis", "C0505"), infantry("c1", "commonwealth", "C1010")]);
    const state = start(content);
    expect(apply(content, state, { type: "MoveUnit", side: "axis", unitId: "a1", to: "C1010" }).ok).toBe(false);
    expect(apply(content, state, { type: "MoveUnit", side: "axis", unitId: "c1", to: "C0909" }).ok).toBe(false);
    expect(apply(content, state, { type: "EndMovement", side: "commonwealth" }).ok).toBe(false);
  });
});

describe("combat", () => {
  function assaultGame(seed: number) {
    const content = testContent([
      infantry("a1", "axis", "C0505", 10),
      tanks("a2", "axis", "C0505", 8),
      infantry("c1", "commonwealth", "C0506", 4),
    ]);
    let state = start(content, seed);
    state = ok(apply(content, state, { type: "EndMovement", side: "axis" }));
    expect(state.pending.kind).toBe("combat");
    const r = apply(content, state, { type: "SubmitCombat", side: "axis", assaults: [{ target: "C0506", units: ["a1", "a2"] }], barrages: [] });
    return { content, r };
  }

  it("resolves an assault and reports it", () => {
    const { r } = assaultGame(7);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    // The defender may first be asked whether to fall back.
    const events = [...r.events];
    let state = r.state;
    if (state.pending.kind === "retreatBeforeAssault") {
      const next = apply(assaultGame(7).content, state, { type: "RetreatBeforeAssault", side: "commonwealth", units: [] });
      expect(next.ok).toBe(true);
      if (!next.ok) return;
      events.push(...next.events);
      state = next.state;
    }
    expect(events.some((e) => e.type === "CloseAssault")).toBe(true);
  });

  it("is reproducible from the seed", () => {
    const a = assaultGame(3).r;
    const b = assaultGame(3).r;
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it("refuses an assault from a hex that is not adjacent", () => {
    const content = testContent([infantry("a1", "axis", "C0503"), infantry("c1", "commonwealth", "C0506")]);
    let state = start(content);
    // Out of reach for close assault; no guns, so there is no combat segment at all.
    state = ok(apply(content, state, { type: "EndMovement", side: "axis" }));
    expect(state.pending.kind).not.toBe("combat");
  });
});

describe("rounds of movement and combat", () => {
  // A garrison has no duty to attack, so nothing but the round itself can change anything.
  const content = testContent([{ ...infantry("a1", "axis", "C0505"), garrison: true }, infantry("a2", "axis", "C0101"), infantry("c1", "commonwealth", "C0506")]);
  const nothing: Command = { type: "SubmitCombat", side: "axis", assaults: [], barrages: [] };

  it("change nothing when nothing is ordered, however often, and say so", () => {
    let state = ok(apply(content, start(content), { type: "EndMovement", side: "axis" }));
    // The far unit is done for the phase (8.23), although it never moved.
    expect(state.units["a2"]!.frozen).toBe(true);
    state = ok(apply(content, state, nothing));
    expect(state.quietRound).toBe(true);
    const first = state;
    for (let round = 2; round < 6; round++) {
      expect(state.pending.kind).toBe("movement");
      expect(state.clock.segment).toBe(round);
      state = ok(apply(content, state, { type: "EndMovement", side: "axis", fight: true }));
      expect(state.pending.kind).toBe("combat");
      state = ok(apply(content, state, nothing));
      // Units, supplies and the dice stand where they stood.
      expect({ ...state, clock: null }).toEqual({ ...first, clock: null });
    }
    // The player ends it from either segment.
    expect(ok(apply(content, state, { type: "EndPhase", side: "axis" })).clock.half).toBe(1);
    const fighting = ok(apply(content, state, { type: "EndMovement", side: "axis", fight: true }));
    expect(ok(apply(content, fighting, { type: "EndPhase", side: "axis" })).clock.half).toBe(1);
  });

  it("end without driving back units that attacked in the last Combat Segment", () => {
    // Enough steps on both sides to stay face to face whatever the dice say.
    const c = testContent([infantry("a1", "axis", "C0505", 60), infantry("c1", "commonwealth", "C0506", 60)], { supply: [{ side: "axis", hex: "C0505", ammo: 40, fuel: 50 }, { side: "commonwealth", hex: "C0506", ammo: 40, fuel: 50 }] });
    for (let seed = 1; seed < 40; seed++) {
      let state = ok(apply(c, start(c, seed), { type: "EndMovement", side: "axis" }));
      state = ok(apply(c, state, { ...nothing, assaults: [{ target: "C0506", units: ["a1"] }] } as Command));
      if (state.pending.kind === "retreatBeforeAssault") state = ok(apply(c, state, { type: "RetreatBeforeAssault", side: "commonwealth", units: [] }));
      const a1 = state.units["a1"];
      if (state.pending.kind !== "movement" || a1?.hex !== "C0505" || state.units["c1"]?.hex !== "C0506") continue;
      const r = apply(c, state, { type: "EndPhase", side: "axis" });
      expect(r.ok && r.events.some((e) => e.type === "ZocFallback")).toBe(false);
      expect(ok(r).units["a1"]!.hex).toBe("C0505");
      return;
    }
    throw new Error("No seed left the two face to face");
  });

  it("are not quiet after a move or an attack", () => {
    let state = ok(apply(content, start(content), { type: "MoveUnit", side: "axis", unitId: "a2", to: "C0102" }));
    state = ok(apply(content, state, { type: "EndMovement", side: "axis" }));
    state = ok(apply(content, state, nothing));
    expect(state.quietRound).toBe(false);
    state = ok(apply(content, state, { type: "EndMovement", side: "axis", fight: true }));
    state = ok(apply(content, state, { ...nothing, assaults: [{ target: "C0506", units: ["a1"] }] } as Command));
    if (state.pending.kind === "retreatBeforeAssault") state = ok(apply(content, state, { type: "RetreatBeforeAssault", side: "commonwealth", units: [] }));
    expect(state.quietRound).toBe(false);
  });
});

describe("game flow", () => {
  it("runs to the end when both sides pass", () => {
    const content = testContent([infantry("a1", "axis", "C0101"), infantry("c1", "commonwealth", "C1010")]);
    let state = createGame(content, 5).state;
    for (let i = 0; i < 100 && state.pending.kind !== "gameOver"; i++) {
      const p = state.pending;
      let cmd: Command;
      if (p.kind === "initiative") cmd = { type: "ChooseOrder", side: p.side, goFirst: true };
      else if (p.kind === "movement") cmd = { type: "EndPhase", side: p.side };
      else if (p.kind === "combat") cmd = { type: "SubmitCombat", side: p.side, assaults: [], barrages: [] };
      else if (p.kind === "retreatBeforeAssault") cmd = { type: "RetreatBeforeAssault", side: p.side, units: [] };
      else break;
      state = ok(apply(content, state, cmd));
    }
    expect(state.pending.kind).toBe("gameOver");
    expect(state.result).toEqual({ winner: null, level: "Draw" });
  });

  it("hides enemy log sheets and supply contents", () => {
    const content = testContent([infantry("a1", "axis", "C0505"), infantry("c1", "commonwealth", "C1010")]);
    const state = start(content);
    const view = viewFor(state, "axis").state;
    const cwSupply = Object.values(view.supply).find((s) => s.side === "commonwealth")!;
    expect(cwSupply.ammo).toBe(0);
    expect(view.rng.s).toBe(0);
  });
});
