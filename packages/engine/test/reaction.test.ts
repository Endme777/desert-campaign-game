import { describe, expect, it } from "vitest";
import type { GameContent, GameState, UnitSetup } from "../src/index.js";
import { apply, createGame, hexDistance, legalDestinations, viewFor, zocMap } from "../src/index.js";
import { infantry, tanks, testContent } from "./fixture.js";

function ok(r: ReturnType<typeof apply>): GameState {
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

const cars = (id: string, side: "axis" | "commonwealth", hex: string): UnitSetup => ({ id, name: id, side, size: "battalion", hex, morale: 0, elements: [{ type: "armoured-car", toe: 4 }] });

function content(units: UnitSetup[]): GameContent {
  return testContent(units, {
    supply: [
      { side: "axis", hex: "C0502", ammo: 40, fuel: 50 },
      { side: "commonwealth", hex: "C0508", ammo: 40, fuel: 50 },
    ],
  });
}

function axisFirst(c: GameContent): GameState {
  return ok(apply(c, createGame(c, 3).state, { type: "ChooseOrder", side: "axis", goFirst: true }));
}

describe("reaction", () => {
  it("lets a motorized unit pull back when the enemy moves next to it", () => {
    const c = content([tanks("a1", "axis", "C0503"), tanks("c1", "commonwealth", "C0507")]);
    let s = axisFirst(c);
    s = ok(apply(c, s, { type: "MoveUnit", side: "axis", unitId: "a1", to: "C0506" }));
    expect(s.pending).toEqual({ kind: "reaction", side: "commonwealth", units: ["c1"], trigger: "C0506" });
    s = { ...s, units: { ...s.units, c1: { ...s.units["c1"]!, onRoad: true } } };
    s = ok(apply(c, s, { type: "React", side: "commonwealth", moves: [{ unitId: "c1", to: "C0509" }] }));
    expect(s.units["c1"]!.hex).toBe("C0509");
    // There is no road that way, so it no longer stands on one (9.33).
    expect(s.units["c1"]!.onRoad).toBeUndefined();
    expect(s.pending).toEqual(expect.objectContaining({ kind: "movement", side: "axis" }));
  });

  it("is not open to units on foot", () => {
    const c = content([tanks("a1", "axis", "C0503"), infantry("c1", "commonwealth", "C0507")]);
    const s = ok(apply(c, axisFirst(c), { type: "MoveUnit", side: "axis", unitId: "a1", to: "C0506" }));
    expect(s.pending.kind).not.toBe("reaction");
  });

  it("is denied to a unit when a much faster enemy closes in", () => {
    // Armoured cars are far faster than the tanks they run up against.
    const c = content([cars("a1", "axis", "C0503"), tanks("c1", "commonwealth", "C0507")]);
    const s = ok(apply(c, axisFirst(c), { type: "MoveUnit", side: "axis", unitId: "a1", to: "C0506" }));
    expect(s.pending.kind).not.toBe("reaction");
  });

  it("is denied only if the faster unit announces an assault, which it then has to make", () => {
    const c = content([cars("a1", "axis", "C0503"), tanks("c1", "commonwealth", "C0507")]);
    let s = ok(apply(c, axisFirst(c), { type: "SetAsks", side: "axis", topics: ["announce"] }));
    s = ok(apply(c, s, { type: "MoveUnit", side: "axis", unitId: "a1", to: "C0506" }));
    expect(s.pending).toMatchObject({ kind: "question", side: "axis", question: { ask: "announce", against: ["c1"] } });
    const quiet = ok(apply(c, s, { type: "Answer", side: "axis", answer: { ask: "announce", assault: false } }));
    expect(quiet.pending).toMatchObject({ kind: "reaction", units: ["c1"] });
    let loud = ok(apply(c, s, { type: "Answer", side: "axis", answer: { ask: "announce", assault: true } }));
    expect(apply(c, loud, { type: "EndPhase", side: "axis" }).ok).toBe(false);
    if (loud.pending.kind === "movement") loud = ok(apply(c, loud, { type: "EndMovement", side: "axis", fight: true }));
    expect(apply(c, loud, { type: "SubmitCombat", side: "axis", assaults: [], barrages: [] }).ok).toBe(false);
    expect(apply(c, loud, { type: "SubmitCombat", side: "axis", assaults: [{ target: "C0507", units: ["a1"] }], barrages: [] }).ok).toBe(true);
  });

  it("lets a battalion leave its formation to get away", () => {
    const slow: UnitSetup = { id: "bde", name: "bde", side: "commonwealth", size: "brigade", hex: "C0507", morale: 0, elements: [{ type: "rifles", toe: 6 }, { type: "rifles", toe: 6 }, { ...tanks("x", "commonwealth", "C0507").elements[0]!, toe: 6 }] };
    const c = content([tanks("a1", "axis", "C0503"), slow]);
    let s = ok(apply(c, axisFirst(c), { type: "MoveUnit", side: "axis", unitId: "a1", to: "C0506" }));
    expect(s.pending.kind).toBe("reaction");
    const parts = s.pending.kind === "reaction" ? s.pending.parts : undefined;
    expect(parts).toHaveLength(1);
    s = ok(apply(c, s, { type: "React", side: "commonwealth", moves: [{ ...parts![0]!, to: "C0508" }] }));
    expect(s.units[parts![0]!.memberId]!.hex).toBe("C0508");
    expect(s.units.bde!.members).toHaveLength(2);
  });

  it("stops the mover on its way as soon as it comes next to a unit that can react, and lets it decide again", () => {
    // A company has no zone of control: the tanks may drive past it.
    const company: UnitSetup = { ...tanks("c1", "commonwealth", "C0607"), size: "company", elements: [{ ...tanks("c1", "commonwealth", "C0607").elements[0]!, toe: 1 }] };
    const c = testContent([tanks("a1", "axis", "C0503"), company], {
      supply: [
        { side: "axis", hex: "C0502", ammo: 40, fuel: 50 },
        { side: "commonwealth", hex: "C0708", ammo: 40, fuel: 50 },
      ],
    });
    let s = axisFirst(c);
    expect([...zocMap(c, s, "commonwealth").keys()]).toEqual([]);
    s = ok(apply(c, s, { type: "MoveUnit", side: "axis", unitId: "a1", to: "C0509" }));
    expect(s.pending).toMatchObject({ kind: "reaction", side: "commonwealth", units: ["c1"] });
    const stop = s.units.a1!.hex;
    expect(stop).not.toBe("C0509");
    expect(hexDistance(stop, "C0607")).toBe(1);
    expect(s.halted).toEqual({ unitId: "a1", to: "C0509" });
    expect(viewFor(s, "commonwealth", c).state.halted).toBeUndefined();
    const spent = s.units.a1!.cpSpent;
    s = ok(apply(c, s, { type: "React", side: "commonwealth", moves: [{ unitId: "c1", to: "C0808" }] }));
    expect(s.pending).toMatchObject({ kind: "movement", side: "axis" });
    s = ok(apply(c, s, { type: "MoveUnit", side: "axis", unitId: "a1", to: "C0509" }));
    expect(s.units.a1!.hex).toBe("C0509");
    // The whole way costs what it would have cost in one go.
    const whole = legalDestinations(c, axisFirst(c), "a1").cost.get("C0509")!;
    expect(s.units.a1!.cpSpent).toBe(whole);
    expect(spent).toBeLessThan(whole);
    expect(s.halted).toBeUndefined();
  });
});
