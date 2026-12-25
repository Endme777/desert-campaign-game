import { describe, expect, it } from "vitest";
import type { GameContent, GameState, UnitSetup } from "../src/index.js";
import { apply, createGame, reachableHexes } from "../src/index.js";
import { infantry, tanks, testContent } from "./fixture.js";

function ok(r: ReturnType<typeof apply>): GameState {
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

/** An Italian brigade of two rifle battalions and a gun battalion, with its HQ. */
const brigade: UnitSetup = {
  id: "bde",
  name: "Test Brigade",
  short: "Bde",
  side: "axis",
  size: "brigade",
  hex: "C0505",
  morale: 0,
  elements: [
    { type: "hq", toe: 1 },
    { type: "rifles", toe: 6 },
    { type: "rifles", toe: 6 },
    { type: "field-gun", toe: 4 },
  ],
};

function setup(extra: UnitSetup[] = []): { content: GameContent; state: GameState } {
  const content = testContent([brigade, ...extra, infantry("c1", "commonwealth", "C1010")], {
    supply: [
      { side: "axis", hex: "C0505", ammo: 40, fuel: 50 },
      { side: "commonwealth", hex: "C1009", ammo: 40, fuel: 50 },
    ],
  });
  const { state } = createGame(content, 4);
  return { content, state: ok(apply(content, state, { type: "ChooseOrder", side: "axis", goFirst: true })) };
}

describe("organization", () => {
  it("knows the battalions inside a formation", () => {
    const { state } = setup();
    const bde = state.units["bde"]!;
    expect(bde.members.map((m) => m.id)).toEqual(["bde.1", "bde.2", "bde.3"]);
    expect(bde.members.every((m) => m.assignedTo === "bde")).toBe(true);
  });

  it("keeps a battalion with two types of weapon together", () => {
    const mixed: UnitSetup = { ...brigade, id: "mix", elements: [{ type: "hq", toe: 1 }, { type: "rifles", toe: 6 }, { type: "field-gun", toe: 2, joined: true }, { type: "rifles", toe: 6 }] };
    const bn: UnitSetup = { ...brigade, id: "bn", size: "battalion", elements: [{ type: "rifles", toe: 6 }, { type: "field-gun", toe: 1 }] };
    const { content, state: s0 } = setup([mixed, bn]);
    expect(s0.units["mix"]!.members.map((m) => m.id)).toEqual(["mix.1", "mix.3"]);
    expect(s0.units["bn"]!.members).toEqual([]);
    const s = ok(apply(content, s0, { type: "Detach", side: "axis", unitId: "mix", memberId: "mix.1" }));
    expect(s.units["mix.1"]!.elements.map((e) => e.type)).toEqual(["rifles", "field-gun"]);
  });

  it("does not call a tank battalion of several types after the first of them", () => {
    const armour: UnitSetup = { ...brigade, id: "arm", elements: [{ type: "hq", toe: 1 }, { type: "medium-tank", toe: 3 }, { type: "at-gun", toe: 2, joined: true }, { type: "medium-tank", toe: 3 }, { type: "at-gun", toe: 2, joined: true }, { type: "medium-tank", toe: 4 }] };
    const { state } = setup([armour]);
    expect(state.units["arm"]!.members.map((m) => m.name.replace(/^.*: /, ""))).toEqual(["tank battalion 1", "tank battalion 2", "Medium tank"]);
  });

  it("puts guns added to a battalion inside it, and those of a headquarters with the headquarters (63.31, 63.48)", () => {
    const gun = { type: "field-gun", toe: 1, addOn: true };
    const armed: UnitSetup = { ...brigade, id: "arm", elements: [{ type: "hq", toe: 1 }, gun, { type: "rifles", toe: 6 }, gun, { type: "rifles", toe: 6 }, gun] };
    const { content, state: s0 } = setup([armed]);
    const arm = s0.units["arm"]!;
    expect(arm.members).toHaveLength(2);
    expect(arm.elements.filter((e) => e.type === "field-gun").map((e) => e.group)).toEqual([undefined, ...arm.members.map((m) => m.id)]);
    const s = ok(apply(content, s0, { type: "Detach", side: "axis", unitId: "arm", memberId: arm.members[0]!.id }));
    expect(s.units[arm.members[0]!.id]!.elements.map((e) => e.type)).toEqual(["rifles", "field-gun"]);
  });

  it("detaches a battalion as its own counter, at a CP cost to both, and it can move off", () => {
    const { content, state: s0 } = setup();
    const s = ok(apply(content, s0, { type: "Detach", side: "axis", unitId: "bde", memberId: "bde.2" }));
    const bn = s.units["bde.2"]!;
    expect(bn.elements).toEqual([{ type: "rifles", toe: 6, max: 6 }]);
    expect(bn.assignedTo).toBe("bde");
    expect(bn.size).toBe("battalion");
    expect(bn.cpSpent).toBe(1);
    expect(s.units["bde"]!.cpSpent).toBe(1);
    expect(s.units["bde"]!.elements.some((e) => e.group === "bde.2")).toBe(false);
    expect(s.units["bde"]!.startToe).toBe(1 + 6 + 4);
    expect(reachableHexes(content, s, "bde.2").cost.size).toBeGreaterThan(1);
  });

  it("takes its own battalion back at any time of its movement, but others only before anything moves", () => {
    const { content, state: s0 } = setup([infantry("x1", "axis", "C0505")]);
    let s = ok(apply(content, s0, { type: "Detach", side: "axis", unitId: "bde", memberId: "bde.2" }));
    s = ok(apply(content, s, { type: "MoveUnit", side: "axis", unitId: "bde.2", to: "C0506" }));
    s = ok(apply(content, s, { type: "MoveUnit", side: "axis", unitId: "bde", to: "C0506" }));
    // Something has moved: an outside unit can no longer be taken in...
    expect(apply(content, s, { type: "Attach", side: "axis", unitId: "x1", parentId: "bde" }).ok).toBe(false);
    // ...but the brigade's own battalion can.
    s = ok(apply(content, s, { type: "Attach", side: "axis", unitId: "bde.2", parentId: "bde" }));
    expect(s.units["bde.2"]).toBeUndefined();
    expect(s.units["bde"]!.members.some((m) => m.id === "bde.2")).toBe(true);
  });

  it("holds outside attachments to the Maximum Attachment Chart", () => {
    const { content, state: s0 } = setup([infantry("x1", "axis", "C0505"), infantry("x2", "axis", "C0505")]);
    // The demo chart lets an Italian brigade take in one unit.
    const s = ok(apply(content, s0, { type: "Attach", side: "axis", unitId: "x1", parentId: "bde" }));
    expect(s.units["bde"]!.members.find((m) => m.id === "x1")?.assignedTo).toBe(null);
    expect(s.units["bde"]!.cpSpent).toBe(3);
    expect(apply(content, s, { type: "Attach", side: "axis", unitId: "x2", parentId: "bde" }).ok).toBe(false);
  });
});

describe("unit assignments (19.2)", () => {
  it("lets an attached independent unit fill the place of a lost battalion, but not go past the formation's make-up", () => {
    const { content, state: s0 } = setup([infantry("x1", "axis", "C0505")]);
    let s = ok(apply(content, s0, { type: "Attach", side: "axis", unitId: "x1", parentId: "bde" }));
    // Every place is taken by the brigade's own battalions.
    expect(apply(content, s, { type: "Assign", side: "axis", parentId: "bde", memberId: "x1" }).ok).toBe(false);
    // One of them is lost: its place is free (19.23).
    s = ok(apply(content, s, { type: "Detach", side: "axis", unitId: "bde", memberId: "bde.2" }));
    const { ["bde.2"]: _lost, ...rest } = s.units;
    s = { ...s, units: rest };
    s = ok(apply(content, s, { type: "Assign", side: "axis", parentId: "bde", memberId: "x1" }));
    expect(s.units["bde"]!.members.find((m) => m.id === "x1")?.assignedTo).toBe("bde");
  });
});

describe("the Formation Organization Chart (19.3)", () => {
  /** A made-up chart: a brigade holds two rifle battalions and one gun unit, or up to three anti-tank companies. */
  const chartContent = (units: UnitSetup[], chart: NonNullable<NonNullable<GameContent["rules"]["organization"]>["chart"]>) => {
    const base = testContent([...units, infantry("c1", "commonwealth", "C1010")], {
      supply: [
        { side: "axis", hex: "C0505", ammo: 40, fuel: 50 },
        { side: "commonwealth", hex: "C1009", ammo: 40, fuel: 50 },
      ],
    });
    return { ...base, rules: { ...base.rules, organization: { ...base.rules.organization!, chart } } };
  };
  const start = (content: GameContent) => ok(apply(content, createGame(content, 4).state, { type: "ChooseOrder", side: "axis", goFirst: true }));
  const bde = (extra: Partial<UnitSetup> = {}): UnitSetup => ({
    ...brigade,
    orgType: "test.bde",
    elements: [
      { type: "hq", toe: 1 },
      { type: "rifles", toe: 6 },
    ],
    ...extra,
  });
  const chart = { "test.bde": [{ places: [{ of: ["infantry"] }, { of: ["infantry"] }, { of: ["artillery", "antitank"], upTo: 3, small: "company" as const }] }] };

  it("takes an independent unit only into a free place of its own kind (19.21)", () => {
    const content = chartContent([bde(), infantry("x1", "axis", "C0505"), tanks("t1", "axis", "C0505")], chart);
    let s = start(content);
    s = ok(apply(content, s, { type: "Attach", side: "axis", unitId: "t1", parentId: "bde" }));
    // No place for tanks in this brigade.
    const r = apply(content, s, { type: "Assign", side: "axis", parentId: "bde", memberId: "t1" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/no free place/);
    const content2 = chartContent([bde(), infantry("x1", "axis", "C0505")], chart);
    s = ok(apply(content2, start(content2), { type: "Attach", side: "axis", unitId: "x1", parentId: "bde" }));
    s = ok(apply(content2, s, { type: "Assign", side: "axis", parentId: "bde", memberId: "x1" }));
    expect(s.units["bde"]!.members.find((m) => m.id === "x1")?.assignedTo).toBe("bde");
  });

  it("lets a unit stand in for a missing battalion beside the units it may take in anyway (19.45)", () => {
    const content = chartContent([bde(), ...["x1", "x2", "x3", "x4"].map((id) => infantry(id, "axis", "C0505"))], chart);
    let s = start(content);
    // The counter has no battalion of its own, so both infantry places are empty: x1 and x2 stand in there, x3 is the
    // one outside unit allowed, and x4 is too many.
    for (const id of ["x1", "x2", "x3"]) s = ok(apply(content, s, { type: "Attach", side: "axis", unitId: id, parentId: "bde" }));
    const member = (id: string) => s.units["bde"]!.members.find((m) => m.id === id)!;
    expect(member("x1")).toMatchObject({ assignedTo: null, substitute: true });
    expect(member("x2").substitute).toBe(true);
    expect(member("x3").substitute).toBeUndefined();
    expect(apply(content, s, { type: "Attach", side: "axis", unitId: "x4", parentId: "bde" }).ok).toBe(false);
  });

  it("lets three companies share one place, but no fourth", () => {
    const company = (id: string): UnitSetup => ({ id, name: id, side: "axis", size: "company", hex: "C0505", morale: 0, elements: [{ type: "at-gun", toe: 2 }] });
    const content = chartContent([bde({ elements: [{ type: "hq", toe: 1 }, { type: "rifles", toe: 6 }, { type: "rifles", toe: 6 }] }), ...["k1", "k2", "k3", "k4"].map(company)], {
      ...chart,
    });
    const limits = content.rules.organization!.limits.map((l) => ({ ...l, limit: { ...l.limit, units: 9 } }));
    const roomy = { ...content, rules: { ...content.rules, organization: { ...content.rules.organization!, limits } } };
    let s = start(roomy);
    for (const k of ["k1", "k2", "k3", "k4"]) s = ok(apply(roomy, s, { type: "Attach", side: "axis", unitId: k, parentId: "bde" }));
    for (const k of ["k1", "k2", "k3"]) s = ok(apply(roomy, s, { type: "Assign", side: "axis", parentId: "bde", memberId: k }));
    expect(apply(roomy, s, { type: "Assign", side: "axis", parentId: "bde", memberId: "k4" }).ok).toBe(false);
  });

  it("opens up the place of a formation carried inside a bigger one", () => {
    // A division whose regiment is not a counter of its own: the regiment's places stand in for it.
    const div: UnitSetup = { ...bde(), id: "div", size: "division", orgType: "test.div", elements: [{ type: "hq", toe: 1 }, { type: "rifles", toe: 6 }] };
    const content = chartContent([div, infantry("x1", "axis", "C0505")], { ...chart, "test.div": [{ places: [{ of: ["test.bde"] }] }] });
    let s = start(content);
    s = ok(apply(content, s, { type: "Attach", side: "axis", unitId: "x1", parentId: "div" }));
    s = ok(apply(content, s, { type: "Assign", side: "axis", parentId: "div", memberId: "x1" }));
    expect(s.units["div"]!.members.find((m) => m.id === "x1")?.assignedTo).toBe("div");
  });

  it("starts units assigned as the Order of Arrival has them, and keeps abroad units out (19.27)", () => {
    const content = chartContent([bde(), { ...infantry("x1", "axis", "C0505"), assignedAbroad: true }, { ...infantry("x2", "axis", "C0606"), assignedTo: "bde" }], chart);
    let s = start(content);
    expect(s.units["x2"]!.assignedTo).toBe("bde");
    s = ok(apply(content, s, { type: "Attach", side: "axis", unitId: "x1", parentId: "bde" }));
    const r = apply(content, s, { type: "Assign", side: "axis", parentId: "bde", memberId: "x1" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/never came to Africa/);
  });

  it("holds a formation and the formations assigned to it to a cap on some kinds of unit", () => {
    const capped = { ...chart, "test.top": [{ places: [{ of: ["test.bde"] }, { of: ["test.bde"] }], most: { of: ["infantry"], count: 1 } }] };
    const content = chartContent(
      [
        { ...brigade, id: "top", size: "division", orgType: "test.top", elements: [{ type: "hq", toe: 1 }] },
        bde({ assignedTo: "top" }),
        infantry("x1", "axis", "C0505"),
      ],
      capped,
    );
    let s = start(content);
    s = ok(apply(content, s, { type: "Attach", side: "axis", unitId: "x1", parentId: "bde" }));
    // The brigade has room, but the division above it already holds as many infantry battalions as it may.
    const s2 = { ...s, units: { ...s.units, x2: { ...s.units["bde"]!, id: "x2", members: [], elements: [{ type: "rifles", toe: 6, max: 6 }], size: "battalion" as const, orgType: undefined, assignedTo: "top" } } };
    const r = apply(content, s2, { type: "Assign", side: "axis", parentId: "bde", memberId: "x1" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/no more than 1/);
    expect(apply(content, s, { type: "Assign", side: "axis", parentId: "bde", memberId: "x1" }).ok).toBe(true);
  });

  it("exchanges battalions between full Commonwealth brigades, letting none simply go (19.26)", () => {
    const cw = { side: "commonwealth" as const, elements: [{ type: "hq", toe: 1 }, { type: "rifles", toe: 6 }, { type: "rifles", toe: 6 }] };
    const content = chartContent([bde(cw), bde({ ...cw, id: "b2", name: "Second Brigade" }), infantry("x1", "axis", "C0808")], chart);
    const s0 = ok(apply(content, createGame(content, 4).state, { type: "ChooseOrder", side: "axis", goFirst: false }));
    // A battalion of the second brigade is attached to the first; `own` is the brigade it belongs to.
    const attached = (own: string | null): GameState => {
      const b = s0.units["bde"]!;
      const b2 = s0.units["b2"]!;
      const m = b2.members[0]!;
      return {
        ...s0,
        units: {
          ...s0.units,
          bde: { ...b, elements: [...b.elements, ...b2.elements.filter((e) => e.group === m.id)], members: [...b.members, { ...m, assignedTo: own }] },
          b2: { ...b2, elements: b2.elements.filter((e) => e.group !== m.id), members: b2.members.slice(1) },
        },
      };
    };
    const [out, incoming] = [s0.units["bde"]!.members[0]!.id, s0.units["b2"]!.members[0]!.id];
    const assign = (s: GameState, replaces?: string) => apply(content, s, { type: "Assign", side: "commonwealth", parentId: "bde", memberId: incoming, ...(replaces ? { replaces } : {}) });
    const owner = (s: GameState, id: string) => Object.values(s.units).flatMap((u) => u.members).find((m) => m.id === id)?.assignedTo;
    // The brigade is full: only in exchange for one of its own, which then belongs to the other brigade.
    expect(assign(attached("b2")).ok).toBe(false);
    const swapped = ok(assign(attached("b2"), out));
    expect([owner(swapped, incoming), owner(swapped, out)]).toEqual(["bde", "b2"]);
    // A battalion from the unassigned ones: the one it replaces becomes independent.
    const taken = ok(assign(attached(null), out));
    expect([owner(taken, incoming), owner(taken, out)]).toEqual(["bde", null]);
    expect(assign(attached("b2"), "nobody").ok).toBe(false);
  });

  it("gives up units that no longer fit when the make-up changes (19.25)", () => {
    const changing = {
      "test.bde": [
        { toTurn: 1, places: [{ of: ["infantry"] }, { of: ["infantry"] }] },
        { fromTurn: 2, places: [{ of: ["infantry"] }] },
      ],
    };
    // A Commonwealth rule: other formations keep what they have.
    const content = chartContent(
      [
        bde({ side: "commonwealth", elements: [{ type: "hq", toe: 1 }, { type: "rifles", toe: 6 }, { type: "rifles", toe: 6 }] }),
        bde({ id: "ax", elements: [{ type: "hq", toe: 1 }, { type: "rifles", toe: 6 }, { type: "rifles", toe: 6 }] }),
      ],
      changing,
    );
    const s0 = createGame(content, 4).state;
    const s = { ...s0, clock: { ...s0.clock, turn: 2 } };
    const r = apply(content, s, { type: "ChooseOrder", side: "axis", goFirst: true });
    ok(r);
    if (!r.ok) return;
    expect(r.events).toContainEqual({ type: "MakeUpShrank", unitId: "bde", excess: 1 });
    const own = (st: GameState, id: string) => st.units[id]!.members.filter((m) => m.assignedTo === id).map((m) => m.id);
    // The Commonwealth has its Reorganization Segment first here; until it ends, nothing has left.
    const open = ok(apply(content, s, { type: "ChooseOrder", side: "axis", goFirst: false }));
    expect(own(open, "bde")).toEqual(["bde.1", "bde.2"]);
    // The player picks which one goes, and only as many as have to.
    for (const [gone, stays] of [["bde.1", "bde.2"], ["bde.2", "bde.1"]] as const) {
      const picked = ok(apply(content, open, { type: "Unassign", side: "commonwealth", parentId: "bde", unitId: gone }));
      expect(own(picked, "bde")).toEqual([stays]);
      expect(apply(content, picked, { type: "Unassign", side: "commonwealth", parentId: "bde", unitId: stays }).ok).toBe(false);
    }
    // Without a choice the weaker one goes when the segment ends.
    const b = open.units["bde"]!;
    const weak: GameState = { ...open, units: { ...open.units, bde: { ...b, elements: b.elements.map((e) => (e.group === "bde.1" ? { ...e, toe: 2 } : e)) } } };
    const after = ok(apply(content, weak, { type: "EndPhase", side: "commonwealth" }));
    expect(own(after, "bde")).toEqual(["bde.2"]);
    expect(own(after, "ax")).toHaveLength(2);
  });
});

describe("battle groups (19.7)", () => {
  const company = (id: string): UnitSetup => ({ ...infantry(id, "axis", "C0606", 2), size: "company" });
  it("forms a group of units in one hex within its limits, and breaks it up when the last unit leaves", () => {
    const { content, state } = setup([infantry("a1", "axis", "C0606"), infantry("a2", "axis", "C0606"), infantry("a3", "axis", "C0606"), company("k1")]);
    expect(state.units["a1"]!.nation).toBe("italian");
    // Two battalions and one company at most in the demo rules.
    expect(apply(content, state, { type: "FormBattleGroup", side: "axis", unitIds: ["a1", "a2", "a3"] }).ok).toBe(false);
    const r = apply(content, state, { type: "FormBattleGroup", side: "axis", unitIds: ["a1", "a2", "k1"] });
    let s = ok(r);
    const group = Object.values(s.units).find((u) => u.formation === "battleGroup")!;
    expect(group.members.map((m) => m.id)).toEqual(["a1", "a2", "k1"]);
    expect(group.elements.reduce((n, e) => n + e.toe, 0)).toBe(14);
    expect(s.units["a1"]).toBeUndefined();
    // Only one at a time here.
    expect(apply(content, s, { type: "FormBattleGroup", side: "axis", unitIds: ["a3", "bde"] }).ok).toBe(false);
    for (const m of ["a1", "a2", "k1"]) s = ok(apply(content, s, { type: "Detach", side: "axis", unitId: group.id, memberId: m }));
    expect(s.units[group.id]).toBeUndefined();
    expect(s.units["a1"]!.assignedTo).toBe(null);
  });
});

describe("battle groups that take in an ally's units (19.72)", () => {
  /** German units of invented types beside Italian ones; German groups take two guests in all and one artillery unit. */
  const allies = () => {
    const { content: base } = setup();
    const { rifles, "field-gun": gun } = base.elementTypes as Record<string, NonNullable<(typeof base.elementTypes)[string]>>;
    const german = (id: string, type = "g-rifles"): UnitSetup => ({ ...infantry(id, "axis", "C0606"), nation: "german", elements: [{ type, toe: 4 }] });
    const ally = (id: string): UnitSetup => ({ ...infantry(id, "axis", "C0606", 2), size: "company" });
    const units = [german("g1"), german("g2"), german("q1", "g-gun"), german("q2", "g-gun"), ally("i1"), ally("i2"), ally("i3")];
    const content: GameContent = {
      ...base,
      elementTypes: { ...base.elementTypes, "g-rifles": { ...rifles!, id: "g-rifles", nation: "german" }, "g-gun": { ...gun!, id: "g-gun", nation: "german" }, rifles: { ...rifles!, nation: "italian" } },
      rules: {
        ...base.rules,
        organization: {
          ...base.rules.organization!,
          battleGroups: [{ nation: "german", size: "brigade", alone: true, guests: { nation: "italian", max: 2 }, limit: { units: 4, maxArtillery: 1, extraCompanies: 2 } }],
        },
      },
      scenario: { ...base.scenario, units: [...base.scenario.units, ...units] },
    };
    return { content, state: ok(apply(content, createGame(content, 4).state, { type: "ChooseOrder", side: "axis", goFirst: true })) };
  };
  const form = (content: GameContent, s: GameState, ...unitIds: string[]) => apply(content, s, { type: "FormBattleGroup", side: "axis", unitIds });
  const groups = (s: GameState) => Object.values(s.units).filter((u) => u.formation === "battleGroup");

  it("needs a unit of its own nation, one of which is enough", () => {
    const { content, state } = allies();
    expect(form(content, state, "i1", "i2").ok).toBe(false);
    expect(groups(ok(form(content, state, "g1")))).toHaveLength(1);
    // Whichever unit is named first, the group is German.
    expect(groups(ok(form(content, state, "i1", "g1")))[0]!.nation).toBe("german");
  });

  it("limits artillery units, and guests over all groups together", () => {
    const { content, state } = allies();
    expect(form(content, state, "g1", "q1", "q2").ok).toBe(false);
    expect(form(content, state, "g1", "i1", "i2", "i3").ok).toBe(false);
    const one = ok(form(content, state, "g1", "i1", "i2"));
    expect(form(content, one, "g2", "i3").ok).toBe(false);
    const two = ok(form(content, one, "g2"));
    const second = groups(two).find((g) => g.members.some((m) => m.id === "g2"))!;
    expect(apply(content, two, { type: "Attach", side: "axis", unitId: "i3", parentId: second.id }).ok).toBe(false);
  });

  it("breaks up when its last German unit leaves: guests go free, added guns become replacement points", () => {
    const { content, state } = allies();
    const s0 = ok(form(content, state, "g1", "i1", "i2"));
    const g = groups(s0)[0]!;
    const s1: GameState = { ...s0, units: { ...s0.units, [g.id]: { ...g, trucks: { light: 3, medium: 0, heavy: 0 }, elements: [...g.elements, { type: "field-gun", toe: 3, max: 6, addOn: true }] } } };
    const trucks = (s: GameState) => Object.values(s.units).filter((u) => u.hex === "C0606").reduce((n, u) => n + u.trucks.light, 0);
    const guestGone = ok(apply(content, s1, { type: "Detach", side: "axis", unitId: g.id, memberId: "i1" }));
    expect(groups(guestGone)).toHaveLength(1);
    const s2 = ok(apply(content, s1, { type: "Detach", side: "axis", unitId: g.id, memberId: "g1" }));
    expect(groups(s2)).toHaveLength(0);
    for (const id of ["g1", "i1", "i2"]) expect(s2.units[id]!.hex).toBe("C0606");
    expect(s2.replacements).toContainEqual(expect.objectContaining({ side: "axis", hex: "C0606", type: "field-gun", toe: 3, unitId: null }));
    expect(trucks(s2)).toBe(trucks(s1));
  });
});
