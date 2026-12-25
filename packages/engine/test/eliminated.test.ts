import { describe, expect, it } from "vitest";
import type { Draft } from "../src/draft.js";
import { begin } from "../src/draft.js";
import { removeDestroyed } from "../src/combat.js";
import { removeStarved } from "../src/logistics.js";
import type { BrokenDown, GameContent, GameState, ReplacementPoints, Unit, UnitSetup } from "../src/index.js";
import { absorbReplacements } from "../src/repair.js";
import { apply, combatToe, createGame, fitsStack, headquartersInDanger, reachableHexes, stackPoints, unitCpa, viewFor } from "../src/index.js";
import { infantry, tanks, testContent } from "./fixture.js";

const HQ = "test-hq";

/** The test content with a headquarters type. */
function content(units: UnitSetup[]): GameContent {
  const c = testContent(units);
  const base = c.elementTypes["rifles"]!;
  return { ...c, elementTypes: { ...c.elementTypes, [HQ]: { ...base, id: HQ, kind: "hq" } } as GameContent["elementTypes"] };
}

/** A brigade of two battalions under a headquarters. */
function brigade(id: string, side: "axis" | "commonwealth", hex: string, toe = 3): UnitSetup {
  return { ...infantry(id, side, hex), size: "brigade", elements: [{ type: HQ, toe: 1 }, { type: "rifles", toe }, { type: "rifles", toe }] };
}

/** The state with every fighting element of the unit at nothing. */
function spent(c: GameContent, state: GameState, id: string): GameState {
  const u = state.units[id]!;
  return { ...state, units: { ...state.units, [id]: { ...u, elements: u.elements.map((e) => (c.elementTypes[e.type]!.kind === "hq" ? e : { ...e, toe: 0 })) } } };
}

function draft(c: GameContent, state: GameState): Draft {
  return begin(c, state);
}

const wreck = (w: Partial<BrokenDown>): BrokenDown => ({ id: "w1", side: "axis", origin: "axis", hex: "C0505", unitId: "a1", type: "medium-tank", toe: 2, destroyed: false, towed: false, ...w });

describe("units with no strength left (19.62)", () => {
  it("removes a battalion of a single element, and counts it as lost", () => {
    const c = content([infantry("a1", "axis", "C0505"), infantry("a2", "axis", "C0506"), infantry("c1", "commonwealth", "C0909")]);
    const d = draft(c, spent(c, createGame(c, 1).state, "a1"));
    removeDestroyed(d, "test");
    expect(d.s.units["a1"]).toBeUndefined();
    expect(d.s.units["a2"]).toBeDefined();
    expect(d.s.totals.axis.unitsLost).toBe(1);
    expect(d.events).toEqual([expect.objectContaining({ type: "UnitEliminated", unitId: "a1" })]);
  });

  it("removes it in the course of play, at the end of the Combat Segment", () => {
    const c = content([infantry("a1", "axis", "C0505"), infantry("a2", "axis", "C0506"), infantry("c1", "commonwealth", "C0909")]);
    let state = spent(c, createGame(c, 1).state, "a1");
    for (const command of [{ type: "ChooseOrder", side: "axis", goFirst: true }, { type: "EndMovement", side: "axis" }, { type: "EndPhase", side: "axis" }] as const) {
      if (!state.units["a1"]) break;
      const r = apply(c, state, command);
      if (!r.ok) throw new Error(r.error);
      state = r.state;
    }
    expect(state.units["a1"]).toBeUndefined();
    expect(state.units["a2"]).toBeDefined();
  });

  it("loses a crew waiting for its vehicles once enemy vehicles repaired in the same hex are fit to fight", () => {
    const c = content([infantry("a1", "axis", "C0505"), infantry("a2", "axis", "C0507"), infantry("c1", "commonwealth", "C0909"), infantry("c2", "commonwealth", "C0506")]);
    const start = spent(c, createGame(c, 1).state, "a1");
    const points: ReplacementPoints = { id: "r1", side: "commonwealth", hex: "C0505", type: "medium-tank", toe: 2, unitId: null, trainingLeft: 0 };
    let state: GameState = { ...start, brokenDown: [wreck({ hex: "C0301" })] };
    const play = (s: GameState) => {
      while (s.pending.kind !== "combat") {
        const side = (s.pending as { side: "axis" | "commonwealth" }).side;
        const r = apply(c, s, s.pending.kind === "movement" ? { type: "EndMovement", side, fight: true } : { type: "ChooseOrder", side, goFirst: true });
        if (!r.ok) throw new Error(r.error);
        s = r.state;
      }
      return s;
    };
    expect(play(state).units["a1"]).toBeDefined();
    state = play({ ...state, replacements: [points] });
    expect(state.units["a1"]).toBeUndefined();
    expect(Object.values(state.units).filter((u) => u.hex === "C0505" && u.side === "axis")).toEqual([]);
  });

  it("keeps headquarters, whether they stood alone or have just lost their troops (3.34, 19.62)", () => {
    const c = content([
      { ...infantry("a1", "axis", "C0505"), size: "hq", elements: [{ type: HQ, toe: 1 }] },
      brigade("a2", "axis", "C0506"),
    ]);
    const d = draft(c, spent(c, createGame(c, 1).state, "a2"));
    removeDestroyed(d, "test");
    removeDestroyed(d, "test");
    expect(Object.keys(d.s.units)).toEqual(["a1", "a2"]);
    expect(d.events).toEqual([expect.objectContaining({ type: "HeadquartersLeft", unitId: "a2" })]);
    const hq = d.s.units["a2"]! as Unit;
    // The battalions are gone for good, not waiting for replacements.
    expect(hq.elements.map((e) => e.type)).toEqual([HQ]);
    expect(hq.members).toEqual([]);
    // Still measured against its full make-up until others take their places.
    expect([hq.startToe, hq.lostToe]).toEqual([7, 6]);
    expect(stackPoints(c, hq)).toBe(0);
    // It can move away, also with the headquarters of its brigades still in it.
    expect(unitCpa(c, hq)).toBeGreaterThan(0);
    expect(unitCpa(c, { ...hq, elements: [...hq.elements, ...hq.elements] })).toBe(unitCpa(c, hq));
  });

  it("keeps a unit whose vehicles have only broken down, until they are lost too", () => {
    const c = content([tanks("a1", "axis", "C0505"), infantry("c1", "commonwealth", "C0909")]);
    const state = spent(c, createGame(c, 1).state, "a1");
    const after = (patch: Partial<GameState>, starved = false) => {
      const d = draft(c, { ...state, ...patch });
      if (starved) {
        d.s.units["a1"]!.log = {} as never;
        removeStarved(d);
      } else removeDestroyed(d, "test");
      return !!d.s.units["a1"];
    };
    const back: ReplacementPoints = { id: "rp1", side: "axis", hex: "C0505", type: "medium-tank", toe: 2, unitId: "a1", trainingLeft: 0, repaired: true };
    for (const starved of [false, true]) {
      expect(after({ brokenDown: [wreck({})] }, starved)).toBe(true);
      expect(after({ replacements: [back] }, starved)).toBe(true);
      expect(after({ brokenDown: [wreck({ destroyed: true })] }, starved)).toBe(false);
      expect(after({ brokenDown: [wreck({ side: "commonwealth" })] }, starved)).toBe(false);
      expect(after({ replacements: [{ ...back, repaired: undefined }] }, starved)).toBe(false);
      expect(after({}, starved)).toBe(false);
    }
  });
});

describe("battalions inside a formation (19.62, 19.66)", () => {
  const hit = () => {
    const c = content([brigade("a1", "axis", "C0505"), infantry("a2", "axis", "C0505", 3), infantry("c1", "commonwealth", "C0909")]);
    const s = createGame(c, 1).state;
    const u = s.units["a1"]!;
    return { c, s: { ...s, units: { ...s.units, a1: { ...u, elements: u.elements.map((e, i) => (i === 1 ? { ...e, toe: 0 } : i === 2 ? { ...e, toe: 1 } : e)) } } } as GameState };
  };

  it("are gone when nothing is left of them, and take no replacements", () => {
    const { c, s } = hit();
    const d = draft(c, { ...s, replacements: [{ id: "rp1", side: "axis", hex: "C0505", type: "rifles", toe: 5, unitId: "a1", trainingLeft: 0 }] });
    removeDestroyed(d, "test");
    removeDestroyed(d, "test");
    expect(d.events).toEqual([expect.objectContaining({ type: "BattalionsLost", unitId: "a1", names: [expect.any(String)] })]);
    expect(d.s.units["a1"]!.members.map((m) => m.id)).toEqual(["a1.2"]);
    absorbReplacements(d);
    // The battalion that is left is filled up; the other does not come back.
    expect(d.s.units["a1"]!.elements.map((e) => e.toe)).toEqual([1, 3]);
  });

  it("stay while they have only broken down", () => {
    const { c, s } = hit();
    const d = draft(c, { ...s, brokenDown: [wreck({ type: "rifles" })] });
    removeDestroyed(d, "test");
    expect(d.s.units["a1"]!.members).toHaveLength(2);
  });

  it("are not reported lost when the scenario's options set them aside", () => {
    const { c, s } = hit();
    const u = s.units["a1"]!;
    const d = draft(c, { ...s, units: { ...s.units, a1: { ...u, elements: u.elements.map((e) => (e.toe === 0 ? { ...e, max: 0 } : e)) } } });
    removeDestroyed(d, "test");
    expect(d.events).toEqual([]);
  });

  it("are not known to the enemy to be gone", () => {
    const { c, s } = hit();
    const d = draft(c, s);
    removeDestroyed(d, "test");
    const seen = viewFor(d.s as GameState, "commonwealth", c).state.units["a1"]!;
    expect(combatToe(c, seen)).toBe(6);
    expect(seen.lostToe).toBeUndefined();
  });
});

describe("a headquarters without troops", () => {
  const strong = (id: string, side: "axis" | "commonwealth", hex: string) => [infantry(id, side, hex, 12), infantry(`${id}b`, side, hex, 12)];
  const go = (c: GameContent, s: GameState, cmd: Parameters<typeof apply>[2]) => {
    const r = apply(c, s, cmd);
    if (!r.ok) throw new Error(r.error);
    return r;
  };
  const opened = (c: GameContent, patch: (s: GameState) => GameState) => go(c, patch(createGame(c, 1).state), { type: "ChooseOrder", side: "axis", goFirst: true });
  const lone = { ...infantry("hq", "commonwealth", "C0506"), size: "hq" as const, elements: [{ type: HQ, toe: 1 }] };
  const plain = (units: UnitSetup[], values = {}) => {
    const c = content(units);
    const none = { assaultOffense: 0, assaultDefense: 0, barrage: 0, antiArmor: 0 };
    return { ...c, elementTypes: { ...c.elementTypes, [HQ]: { ...c.elementTypes[HQ]!, ...none, ...values } } } as GameContent;
  };

  it("finds room in a full hex, as it stacks free (9.12)", () => {
    const c = content([brigade("a1", "axis", "C0505"), infantry("c1", "commonwealth", "C0909")]);
    const s = spent(c, createGame(c, 1).state, "a1");
    const full = { ...c, rules: { ...c.rules, cityStackLimit: 0 }, terrain: Object.fromEntries(Object.entries(c.terrain).map(([k, t]) => [k, { ...t, stackLimit: 0 }])) } as GameContent;
    expect(fitsStack(full, s, s.units["a1"]!, "C0506")).toBe(true);
    expect(fitsStack(full, createGame(c, 1).state, createGame(c, 1).state.units["a1"]!, "C0506")).toBe(false);
  });

  it("is captured alone in an enemy zone of control, as one prisoner (3.36, 10.29)", () => {
    const c = plain([...strong("a1", "axis", "C0505"), lone, infantry("c9", "commonwealth", "C0909")]);
    expect(headquartersInDanger(c, createGame(c, 1).state, createGame(c, 1).state.units["hq"]!)).toBe(true);
    const r = opened(c, (s) => s);
    expect(r.state.units["hq"]).toBeUndefined();
    expect(r.state.totals.commonwealth).toMatchObject({ unitsLost: 1, prisoners: 1 });
  });

  it("is safe with troops beside it, away from the enemy, or with a combat value of its own", () => {
    const guarded = plain([...strong("a1", "axis", "C0505"), lone, infantry("c1", "commonwealth", "C0506")]);
    expect(opened(guarded, (s) => s).state.units["hq"]).toBeDefined();
    const far = plain([...strong("a1", "axis", "C0502"), lone]);
    expect(opened(far, (s) => s).state.units["hq"]).toBeDefined();
    const armed = plain([...strong("a1", "axis", "C0505"), lone], { assaultDefense: 1 });
    expect(opened(armed, (s) => s).state.units["hq"]).toBeDefined();
  });

  it("does not go next to the enemy on its own (10.29)", () => {
    const own = { ...lone, id: "own", side: "axis" as const, hex: "C0502" };
    const c = plain([own, ...strong("c1", "commonwealth", "C0506")]);
    const s = opened(c, (x) => x).state;
    expect(reachableHexes(c, s, "own").cost.has("C0504")).toBe(true);
    expect(reachableHexes(c, s, "own").cost.has("C0505")).toBe(false);
  });

  it("does not move into a hex with an enemy headquarters, which it could not overrun", () => {
    const own = { ...lone, id: "own", side: "axis" as const, hex: "C0502" };
    const other = { ...lone, hex: "C0504" };
    const bare = plain([own, other]);
    expect(reachableHexes(bare, opened(bare, (x) => x).state, "own").cost.has("C0503")).toBe(true);
    expect(reachableHexes(bare, opened(bare, (x) => x).state, "own").cost.has("C0504")).toBe(false);
    const troops = plain([infantry("own", "axis", "C0502"), other]);
    expect(reachableHexes(troops, opened(troops, (x) => x).state, "own").cost.has("C0504")).toBe(true);
  });

  it("is seen for what it is by the enemy, whatever its size", () => {
    const c = plain([infantry("a1", "axis", "C0101"), brigade("c1", "commonwealth", "C0808")]);
    const d = draft(c, spent(c, createGame(c, 1).state, "c1"));
    removeDestroyed(d, "test");
    expect(viewFor(d.s as GameState, "axis", c).state.units["c1"]!.elements).toEqual([expect.objectContaining({ type: HQ, toe: 1 })]);
  });

  it("goes back with the troops it stands with (15.82), or is taken when they are destroyed", () => {
    const fates = new Set<string>();
    for (let seed = 1; seed <= 60; seed++) {
      const base = plain([infantry("a1", "axis", "C0505", 60), infantry("a1b", "axis", "C0505", 60), lone, infantry("c1", "commonwealth", "C0506", seed % 2 ? 1 : 12)]);
      const supply = [{ side: "axis" as const, hex: "C0505", ammo: 40, fuel: 50 }, { side: "commonwealth" as const, hex: "C0506", ammo: 40, fuel: 50 }];
      const c: GameContent = { ...base, scenario: { ...base.scenario, supply } };
      let s = go(c, createGame(c, seed).state, { type: "ChooseOrder", side: "axis", goFirst: true }).state;
      s = go(c, s, { type: "EndMovement", side: "axis" }).state;
      s = go(c, s, { type: "SubmitCombat", side: "axis", assaults: [{ target: "C0506", units: ["a1", "a1b"] }], barrages: [] }).state;
      if (s.pending.kind === "retreatBeforeAssault") s = go(c, s, { type: "RetreatBeforeAssault", side: "commonwealth", units: [] }).state;
      const [troops, hq] = [s.units["c1"], s.units["hq"]];
      if (troops && troops.hex !== "C0506") {
        expect(hq?.hex).not.toBe("C0506");
        fates.add("retreated");
      }
      if (!troops && !hq) fates.add("taken");
      if (troops?.hex === "C0506") expect(hq?.hex).toBe("C0506");
    }
    expect([...fates].sort()).toEqual(["retreated", "taken"]);
  });
});

describe("defenders without ammunition under abstract supply (15.15)", () => {
  const fight = (shares: number) => {
    const base = testContent([infantry("a1", "axis", "C0505", 6), infantry("c1", "commonwealth", "C0506", 6), infantry("c2", "commonwealth", "C0506", 6)]);
    const ammo = shares * base.rules.ammo.assaultDefend;
    const supply = [{ side: "axis" as const, hex: "C0505", ammo: 40, fuel: 50 }, { side: "commonwealth" as const, hex: "C0506", ammo, fuel: 50 }];
    const c: GameContent = { ...base, scenario: { ...base.scenario, supply } };
    let s = createGame(c, 1).state;
    for (const cmd of [
      { type: "ChooseOrder", side: "axis", goFirst: true },
      { type: "EndMovement", side: "axis" },
      { type: "SubmitCombat", side: "axis", assaults: [{ target: "C0506", units: ["a1"], probe: true }], barrages: [] },
      { type: "RetreatBeforeAssault", side: "commonwealth", units: [] },
    ] as const) {
      const r = apply(c, s, cmd);
      if (!r.ok) throw new Error(`${cmd.type}: ${r.error}`);
      s = r.state;
    }
    return Object.values(s.units).filter((u) => u.side === "commonwealth");
  };

  it("do not surrender while others in the hex can still fire", () => {
    const left = fight(1);
    expect(left).toHaveLength(2);
    expect(left.filter((u) => u.outOfAmmo)).toHaveLength(1);
  });

  it("all surrender when none can", () => {
    expect(fight(0)).toEqual([]);
  });
});
