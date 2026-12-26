import { describe, expect, it } from "vitest";
import { begin } from "../src/draft.js";
import type { Draft } from "../src/draft.js";
import { assaultGround, barrageTargets, clearPins, fallBackHex, resolveAssaults, resolveBarragePhase, retreatChoices } from "../src/combat.js";
import type { CombatOrders, GameContent, GameEvent, GameState, UnitSetup } from "../src/index.js";
import { apply, assaultPoints, createGame, isShell, neighbourIds, previewDifferential, reachableHexes, retreatHexes, stackPoints } from "../src/index.js";
import { infantry, tanks, testContent } from "./fixture.js";

/** Another neighbour of C0505, apart from C0504 and C0506. */
const OTHER = neighbourIds("C0505").find((h) => h !== "C0504" && h !== "C0506" && !["C0404"].includes(h))!;

type Of<T extends GameEvent["type"]> = Extract<GameEvent, { type: T }>;

const SUPPLY = [{ side: "axis" as const, hex: "C0504", ammo: 900, fuel: 90 }, { side: "commonwealth" as const, hex: "C0507", ammo: 900, fuel: 90 }];

function setup(units: UnitSetup[], opts: Parameters<typeof testContent>[1] = {}, change: (c: GameContent) => GameContent = (c) => c): { c: GameContent; s: GameState } {
  const c = change(testContent(units, { supply: SUPPLY, ...opts }));
  return { c, s: createGame(c, 1).state };
}

const unit = (id: string, side: "axis" | "commonwealth", hex: string, elements: UnitSetup["elements"], size: UnitSetup["size"] = "battalion"): UnitSetup => ({ ...infantry(id, side, hex), size, elements });
const attack = (units: string[], extra: Partial<CombatOrders["assaults"][number]> = {}): CombatOrders => ({ side: "commonwealth", assaults: [{ target: "C0505", units, ...extra }], barrages: [] });

/** The same fight with many throws of the dice. */
function many(c: GameContent, s: GameState, run: (d: Draft) => void, times = 120): Draft[] {
  return Array.from({ length: times }, (_, i) => {
    const d = begin(c, { ...s, rng: { s: (i + 1) * 7919 } });
    run(d);
    return d;
  });
}
const eventsOf = <T extends GameEvent["type"]>(d: Draft, type: T) => d.events.filter((e): e is Of<T> => e.type === type);
const toe = (s: { units: GameState["units"] } | Draft["s"], id: string) => (s.units[id]?.elements ?? []).reduce((n, e) => n + e.toe, 0);

/** Every result of the close assault table the same, to see what one percentage does. */
const fixedLoss = (attacker: number, defender: number) => (c: GameContent): GameContent => ({
  ...c,
  rules: {
    ...c.rules,
    morale: { ...c.rules.morale, table: {} },
    closeAssault: c.rules.closeAssault.map((k) => ({
      ...k,
      attackerLoss: [{ upTo: 66, result: attacker }],
      defenderLoss: [{ upTo: 66, result: defender }],
      attackerCaptured: [],
      defenderCaptured: [],
      attackerEngaged: [],
      defenderRetreat: [],
    })),
  },
});
const pinning = (result: "pinned" | 1) => (c: GameContent): GameContent => ({
  ...c,
  rules: { ...c.rules, barrage: c.rules.barrage.map((k) => ({ ...k, results: { infantry: [{ upTo: 66, result }], armor: [{ upTo: 66, result }], gun: [{ upTo: 66, result: 1 }], truck: [{ upTo: 66, result: 1 }] } })) },
});

const guns = (id: string, side: "axis" | "commonwealth", hex: string, n = 4) => unit(id, side, hex, [{ type: "field-gun", toe: n }]);

describe("barrage (12)", () => {
  const order = (units: string[], aim?: "infantry" | "armor" | "gun"): CombatOrders => ({ side: "commonwealth", assaults: [], barrages: [{ target: "C0505", units, ...(aim ? { aim } : {}) }] });

  it("hits one battalion, not the whole hex (12.23, 12.44)", () => {
    const { c, s } = setup([infantry("a1", "axis", "C0505"), infantry("a2", "axis", "C0505"), guns("g", "commonwealth", "C0506")], {}, pinning("pinned"));
    for (const d of many(c, s, (x) => resolveBarragePhase(x, order(["g"])), 20)) {
      expect(Object.values(d.s.units).filter((u) => u.pinned)).toHaveLength(1);
      expect(eventsOf(d, "Barrage")).toHaveLength(1);
    }
  });

  it("gives each gun battalion a target of its own, unless told to fire together at one class", () => {
    const { c, s } = setup([infantry("a1", "axis", "C0505"), infantry("a2", "axis", "C0505"), guns("g", "commonwealth", "C0506"), guns("h", "commonwealth", "C0506")], {}, pinning("pinned"));
    for (const d of many(c, s, (x) => resolveBarragePhase(x, order(["g", "h"])), 20)) {
      expect(d.s.units["a1"]!.pinned && d.s.units["a2"]!.pinned).toBe(true);
      expect(d.s.units["g"]!.elements[0]!.forward).toBeUndefined();
    }
    const d = many(c, s, (x) => resolveBarragePhase(x, order(["g", "h"], "infantry")), 1)[0]!;
    expect(eventsOf(d, "Barrage").map((e) => e.strength)).toEqual([6]);
    expect(d.s.units["g"]!.elements[0]!.forward).toBe(true);
  });

  it("fires at the class it is told to, and tells how many battalions of each there are (12.23)", () => {
    const { c, s } = setup([infantry("a1", "axis", "C0505"), tanks("a2", "axis", "C0505"), guns("a3", "axis", "C0505"), guns("g", "commonwealth", "C0506")], {}, pinning(1));
    expect(barrageTargets(c, s, "C0505", "commonwealth")).toEqual({ infantry: 1, armor: 1, gun: 1 });
    for (const [aim, id] of [["infantry", "a1"], ["armor", "a2"], ["gun", "a3"]] as const) {
      const d = many(c, s, (x) => resolveBarragePhase(x, order(["g"], aim)), 1)[0]!;
      expect(eventsOf(d, "Barrage")[0]).toMatchObject({ aimedAt: aim, losses: [{ unitId: id, toe: 1 }] });
      // Guns are never pinned (12.44).
      expect(d.s.units[id]!.pinned).toBe(aim !== "gun");
    }
  });

  it("costs trucks as well: those hit, and those of the infantry lost in them (12.46)", () => {
    const { c, s } = setup([{ ...infantry("a1", "axis", "C0505"), trucks: { light: 0, medium: 6, heavy: 0 } }, guns("g", "commonwealth", "C0506")], {}, pinning(1));
    const d = many(c, s, (x) => resolveBarragePhase(x, order(["g"])), 1)[0]!;
    expect(d.s.units["a1"]!.trucks.medium).toBe(4);
    expect(eventsOf(d, "Barrage")[0]!.trucks).toBe(1);
  });

  it("costs everybody in the firing hex and in the hex fired at, once a segment (11.21-11.25)", () => {
    const { c, s } = setup([infantry("a1", "axis", "C0505"), infantry("a2", "axis", "C0505"), guns("g", "commonwealth", "C0506"), infantry("c1", "commonwealth", "C0506")]);
    const { assault, defend } = { ...c.rules.combatCp };
    const d = many(c, s, (x) => {
      resolveBarragePhase(x, { ...order(["g"]), assaults: [{ target: "C0505", units: ["c1"] }] });
      expect([x.s.units["g"]!.cpSpent, x.s.units["c1"]!.cpSpent, x.s.units["a1"]!.cpSpent, x.s.units["a2"]!.cpSpent]).toEqual([assault, assault, defend, defend]);
      resolveAssaults(x, attack(["c1"]));
    }, 10);
    for (const x of d) if (x.s.units["c1"]) expect(x.s.units["c1"]!.cpSpent).toBe(assault);
  });
});

describe("pinned defenders (15.12, 15.29)", () => {
  const pin = (s: GameState, ...ids: string[]): GameState => ({
    ...s,
    units: Object.fromEntries(Object.entries(s.units).map(([id, u]) => [id, ids.includes(id) ? { ...u, pinned: true, elements: u.elements.map((e) => ({ ...e, pinned: true })) } : u])),
  });

  it("add nothing to the defence but share its losses", () => {
    const { c, s } = setup([infantry("a1", "axis", "C0505"), infantry("a2", "axis", "C0505"), infantry("c1", "commonwealth", "C0506", 10)], {}, fixedLoss(0, 50));
    const p = pin(s, "a2");
    const alone = { ...s, units: { a1: s.units["a1"]!, c1: s.units["c1"]! } };
    const odds = (x: GameState) => previewDifferential(c, x, [x.units["c1"]!], "C0505");
    expect(odds(p)).toBe(odds(alone));
    expect(odds(p)).toBeGreaterThan(odds(s));
    const d = many(c, p, (x) => resolveAssaults(x, attack(["c1"])), 1)[0]!;
    // Half of all 24 raw points of both battalions, two to a point of rifles.
    expect(toe(d.s, "a1") + toe(d.s, "a2")).toBe(6);
  });

  it("leave the road they stood on when they are driven back across country (9.33)", () => {
    const { c, s } = setup([infantry("a1", "axis", "C0505"), infantry("c1", "commonwealth", "C0506")]);
    const bare: GameContent = { ...c, map: { ...c.map, roads: [] } };
    const on = pin({ ...s, units: { ...s.units, a1: { ...s.units["a1"]!, onRoad: true } } }, "a1");
    const d = many(bare, on, (x) => resolveAssaults(x, attack(["c1"])), 1)[0]!;
    expect(d.s.units["a1"]!.hex).not.toBe("C0505");
    expect(d.s.units["a1"]!.onRoad).toBeUndefined();
  });

  it("give the hex up when there is nobody else", () => {
    const { c, s } = setup([infantry("a1", "axis", "C0505"), infantry("c1", "commonwealth", "C0506")]);
    const d = many(c, pin(s, "a1"), (x) => resolveAssaults(x, attack(["c1"])), 1)[0]!;
    expect(eventsOf(d, "CloseAssault")[0]).toMatchObject({ undefended: true, retreat: 3, defenderLosses: [], attackerLosses: [] });
    expect(eventsOf(d, "Retreated")).toHaveLength(1);
    expect(d.s.units["a1"]!.hex).not.toBe("C0505");
    expect(d.s.units["a1"]!.cohesion).toBeLessThanOrEqual(-3);
  });

  it("cannot fall back before the assault, nor can the formation around them (13.1)", () => {
    const { c, s } = setup([infantry("a1", "axis", "C0505"), infantry("c1", "commonwealth", "C0506")]);
    expect(retreatChoices(c, s, attack(["c1"]))).toHaveLength(1);
    expect(retreatChoices(c, pin(s, "a1"), attack(["c1"]))).toEqual([]);
  });

  it("are free again when the Combat Segment is over", () => {
    const { c, s } = setup([infantry("a1", "axis", "C0505"), infantry("c1", "commonwealth", "C0506")]);
    const d = begin(c, pin(s, "a1"));
    clearPins(d);
    expect(d.s.units["a1"]).toEqual(s.units["a1"]);
  });
});

describe("close assault losses (15.83-15.87)", () => {
  it("are one percentage of all raw points, rounded once, in the attacker's favour and against the defender", () => {
    const five = ["c1", "c2", "c3", "c4", "c5"].map((id) => infantry(id, "commonwealth", "C0506", 4));
    const { c, s } = setup([infantry("a1", "axis", "C0505", 3), infantry("a2", "axis", "C0505", 3), infantry("a3", "axis", "C0505", 3), ...five], {}, fixedLoss(5, 25));
    const d = many(c, s, (x) => resolveAssaults(x, attack(five.map((u) => u.id))), 1)[0]!;
    // 5% of 20 raw points is one; 25% of 18 is four, and two rifle points absorb it.
    expect(eventsOf(d, "CloseAssault")[0]!.attackerLosses.reduce((n, l) => n + l.toe, 0)).toBe(1);
    expect(eventsOf(d, "CloseAssault")[0]!.defenderLosses.reduce((n, l) => n + l.toe, 0)).toBe(2);
  });

  it("fall on each attacking hex in proportion to what it put in", () => {
    const { c, s } = setup([infantry("a1", "axis", "C0505"), infantry("c1", "commonwealth", "C0506", 12), infantry("c2", "commonwealth", OTHER, 4)], {}, fixedLoss(25, 0));
    const d = many(c, s, (x) => resolveAssaults(x, attack(["c1", "c2"])), 1)[0]!;
    expect([toe(d.s, "c1"), toe(d.s, "c2")]).toEqual([9, 3]);
  });

  it("are half as heavy in a probe, which commits half the strength", () => {
    const { c, s } = setup([infantry("a1", "axis", "C0505"), infantry("c1", "commonwealth", "C0506", 12)], {}, fixedLoss(50, 0));
    const lost = (probe: boolean) => 12 - toe(many(c, s, (x) => resolveAssaults(x, attack(["c1"], { probe })), 1)[0]!.s, "c1");
    expect([lost(false), lost(true)]).toEqual([6, 3]);
  });

  it("cost Forward guns half as many vulnerability points, and spare those that stay Back (15.84)", () => {
    const { c, s } = setup([infantry("a1", "axis", "C0505", 10), guns("g", "axis", "C0505", 5), infantry("c1", "commonwealth", "C0506", 10)], {}, fixedLoss(0, 50));
    const run = (state: GameState) => toe(many(c, state, (x) => resolveAssaults(x, attack(["c1"])), 1)[0]!.s, "g");
    expect(run(s)).toBe(5);
    const g = s.units["g"]!;
    // Ten raw points lost: five vulnerability points, of guns worth four each.
    expect(run({ ...s, units: { ...s.units, g: { ...g, elements: g.elements.map((e) => ({ ...e, forward: true })) } } })).toBe(3);
  });

  it("disorganize a side that lost 30 percent of its points in the fight (15.87)", () => {
    const { c, s } = setup([infantry("a1", "axis", "C0505", 10), infantry("c1", "commonwealth", "C0506", 10)], {}, fixedLoss(30, 20));
    const d = many(c, s, (x) => resolveAssaults(x, attack(["c1"])), 1)[0]!;
    expect(d.s.units["c1"]!.cohesion).toBe(-c.rules.cohesion.heavyLossPoints);
    expect(d.s.units["a1"]!.cohesion).toBe(0);
  });

  it("do not touch the attackers of guns that have no defence at all, who go three columns better (15.54)", () => {
    const { c, s } = setup([unit("g", "axis", "C0505", [{ type: "heavy", toe: 3 }]), infantry("c1", "commonwealth", "C0506", 10)], {}, (x) =>
      fixedLoss(50, 50)({ ...x, elementTypes: { ...x.elementTypes, heavy: { ...x.elementTypes["field-gun"]!, id: "heavy", assaultDefense: 0 } } }));
    expect(previewDifferential(c, s, [s.units["c1"]!], "C0505")).toBe(1 + 3);
    expect(toe(many(c, s, (x) => resolveAssaults(x, attack(["c1"])), 1)[0]!.s, "c1")).toBe(10);
  });
});

describe("anti-armor fire (14)", () => {
  const damage = (n: number) => (c: GameContent): GameContent => ({ ...c, rules: { ...c.rules, antiArmor: { ...c.rules.antiArmor, damage: c.rules.antiArmor.damage.map((r) => r.map(() => n)) } } });
  const at = (id: string, side: "axis" | "commonwealth", hex: string) => unit(id, side, hex, [{ type: "at-gun", toe: 4 }]);

  it("destroys enough tanks to absorb all the damage (14.43)", () => {
    const { c, s } = setup([tanks("a1", "axis", "C0505"), infantry("c1", "commonwealth", "C0506"), at("c2", "commonwealth", "C0506")], {}, damage(5));
    const shot = many(c, s, (x) => resolveAssaults(x, attack(["c1", "c2"])), 1)[0]!.events.find((e): e is Of<"AntiArmor"> => e.type === "AntiArmor" && e.side === "commonwealth")!;
    // Armor 2: five points of damage take three.
    expect(shot.losses).toEqual([{ unitId: "a1", toe: 3 }]);
  });

  it("neither passes a ridge without a road or track, nor comes back across it (14.34)", () => {
    const ridge = { hexsides: [["C0505", "C0506", "ridge"]] as const };
    const { c, s } = setup([tanks("a1", "axis", "C0505"), tanks("c1", "commonwealth", "C0506")], ridge, damage(5));
    expect(eventsOf(many(c, s, (x) => resolveAssaults(x, attack(["c1"])), 1)[0]!, "AntiArmor")).toEqual([]);
    const track = { ...c, map: { ...c.map, tracks: [["C0505", "C0506"]] as const } };
    expect(eventsOf(many(track, s, (x) => resolveAssaults(x, attack(["c1"])), 1)[0]!, "AntiArmor")).toHaveLength(2);
  });

  it("does not hit pinned tanks", () => {
    const { c, s } = setup([tanks("a1", "axis", "C0505"), infantry("a2", "axis", "C0505"), at("c2", "commonwealth", "C0506"), infantry("c1", "commonwealth", "C0506")], {}, damage(5));
    const a1 = s.units["a1"]!;
    const p = { ...s, units: { ...s.units, a1: { ...a1, pinned: true, elements: a1.elements.map((e) => ({ ...e, pinned: true })) } } };
    expect(eventsOf(many(c, p, (x) => resolveAssaults(x, attack(["c1", "c2"])), 1)[0]!, "AntiArmor")).toEqual([]);
  });
});

describe("the differential (15.3-15.5)", () => {
  it("costs tanks one point for every three without infantry from their own hex, up to four (15.4)", () => {
    const odds = (...helpers: UnitSetup[]) => {
      const { c, s } = setup([infantry("a1", "axis", "C0505"), tanks("c1", "commonwealth", "C0506", 9), ...helpers]);
      return previewDifferential(c, s, ["c1", ...helpers.map((h) => h.id)].map((id) => s.units[id]!), "C0505");
    };
    // Rifles worth nothing in the attack show the support alone.
    const none = odds();
    expect(odds(infantry("c2", "commonwealth", "C0506", 3))).toBe(none + 1);
    expect(odds(infantry("c2", "commonwealth", OTHER, 3))).toBe(none);
  });

  it("lets one attacker across a bad hexside spoil it for all, and slopes up and down offset each other (15.33, 15.36)", () => {
    const { c, s } = setup([infantry("a1", "axis", "C0505")], { hexsides: [["C0505", "C0506", "slope", "C0505"], ["C0505", "C0504", "wadi"]] }, (x) => ({
      ...x, hexsideTypes: { ...x.hexsideTypes, slope: { ...x.hexsideTypes["slope"]!, down: { ...x.hexsideTypes["slope"]!.down, closeAssaultShift: 1 } } } }));
    expect(assaultGround(c, s, ["C0506"], "C0505").hexside).toBe(1);
    expect(assaultGround(c, s, ["C0504", OTHER], "C0505").hexside).toBe(-1);
    expect(assaultGround(c, s, ["C0504", "C0506"], "C0505").hexside).toBe(0);
  });

  it("counts a shell, and a probing formation, one size smaller (9.26-9.28, 15.53)", () => {
    const brigade = (toes: number[]) => unit("c1", "commonwealth", "C0506", toes.map((t) => ({ type: "rifles", toe: t, max: 6 })), "brigade");
    const { c, s } = setup([infantry("a1", "axis", "C0505"), brigade([6, 6, 6])]);
    const u = s.units["c1"]!;
    const left = (toes: number[]) => ({ ...u, elements: u.elements.map((e, i) => ({ ...e, toe: toes[i]! })) });
    expect([isShell(c, u), isShell(c, left([3, 3, 3])), isShell(c, left([6, 6, 0])), isShell(c, left([6, 6, 2])), isShell(c, left([6, 2, 2]))]).toEqual([false, false, false, false, true]);
    expect([stackPoints(c, u), stackPoints(c, left([6, 2, 2]))]).toEqual([2, 1]);
    const shift = c.rules.sizeShifts["brigade>battalion"]!;
    // 18 raw points, or half of that, against 12.
    expect(previewDifferential(c, s, [u], "C0505")).toBe(2 - 1 + shift);
    expect(previewDifferential(c, s, [u], "C0505", true)).toBe(1 - 1);
  });

  it("keeps vehicles from assaulting up an escarpment (15.34)", () => {
    const { c, s } = setup([infantry("a1", "axis", "C0505"), tanks("c1", "commonwealth", "C0506"), infantry("c2", "commonwealth", "C0506", 5)], { hexsides: [["C0505", "C0506", "escarpment", "C0506"]] });
    expect(assaultPoints(c, s, [s.units["c1"]!, s.units["c2"]!], "C0505")).toBe(5);
  });
});

describe("retreats and breaking off (8.6, 13.2, 15.81, 15.82)", () => {
  it("cost CP", () => {
    const { c, s } = setup([infantry("a1", "axis", "C0505"), infantry("c1", "commonwealth", "C0506", 12)], {}, (x) => {
      const y = fixedLoss(0, 0)(x);
      return { ...y, rules: { ...y.rules, closeAssault: y.rules.closeAssault.map((k) => ({ ...k, defenderRetreat: [[2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]] })) } };
    });
    const d = many(c, s, (x) => resolveAssaults(x, attack(["c1"])), 1)[0]!;
    expect(d.s.units["a1"]!.hex).not.toBe("C0505");
    expect(d.s.units["a1"]!.cpSpent).toBeGreaterThan(c.rules.combatCp.defend);
    // Driving them out reorganizes the attackers (6.24).
    expect(d.s.units["c1"]!.cohesion).toBe(c.rules.cohesion.vacateGain);
  });

  it("do not end in a hex held by enemy replacements (20.42)", () => {
    const { c, s } = setup([infantry("a1", "axis", "C0505"), infantry("c1", "commonwealth", "C0506", 12)], {}, (x) => {
      const y = fixedLoss(0, 0)(x);
      return { ...y, rules: { ...y.rules, closeAssault: y.rules.closeAssault.map((k) => ({ ...k, defenderRetreat: [[2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]] })) } };
    });
    const taken = many(c, s, (x) => resolveAssaults(x, attack(["c1"])), 1)[0]!.s.units["a1"]!.hex;
    const type = s.units["c1"]!.elements[0]!.type;
    const held: GameState = { ...s, replacements: [{ id: "r1", side: "commonwealth", hex: taken, type, toe: 4, unitId: null, trainingLeft: 0 }] };
    const after = many(c, held, (x) => resolveAssaults(x, attack(["c1"])), 1)[0]!.s.units["a1"]!.hex;
    expect(after).not.toBe(taken);
    expect(after).not.toBe("C0505");
  });

  it("before the assault pay for breaking off, go where the player says, and earn the attacker nothing", () => {
    const { c, s } = setup([infantry("a1", "axis", "C0505"), infantry("c1", "commonwealth", "C0506", 12)]);
    const ready: GameState = { ...s, clock: { ...s.clock, activeSide: "commonwealth" }, pending: { kind: "combat", side: "commonwealth", targets: ["C0505"], obligations: [] } };
    const r = apply(c, ready, { type: "SubmitCombat", side: "commonwealth", assaults: [{ target: "C0505", units: ["c1"] }], barrages: [] });
    if (!r.ok) throw new Error(r.error);
    expect(r.state.pending.kind).toBe("retreatBeforeAssault");
    const reach = retreatHexes(c, r.state, "a1");
    const near = fallBackHex(c, r.state, "a1")!;
    expect(reach.cost.get(near)).toBe(c.rules.zoc.leaveContactCp + 2);
    const far = [...reach.cost].filter(([, x]) => x > reach.cost.get(near)!).at(-1)![0];
    for (const [to, hex] of [[undefined, near], [{ a1: far }, far]] as const) {
      const x = apply(c, r.state, { type: "RetreatBeforeAssault", side: "axis", units: ["a1"], ...(to ? { to } : {}) });
      if (!x.ok) throw new Error(x.error);
      expect(x.state.units["a1"]!.hex).toBe(hex);
      expect(x.events.some((e) => e.type === "RetreatedBeforeAssault" && e.to === hex)).toBe(true);
      expect(x.state.units["c1"]!.cohesion).toBe(0);
    }
    // Going back across country it leaves the road it stood on (9.33).
    const on: GameState = { ...r.state, units: { ...r.state.units, a1: { ...r.state.units["a1"]!, onRoad: true } } };
    const x = apply({ ...c, map: { ...c.map, roads: [] } }, on, { type: "RetreatBeforeAssault", side: "axis", units: ["a1"] });
    if (!x.ok) throw new Error(x.error);
    expect(x.state.units["a1"]!.hex).not.toBe("C0505");
    expect(x.state.units["a1"]!.onRoad).toBeUndefined();
  });

  it("cost an engaged unit 4 CP even with no enemy left beside it", () => {
    const { c, s } = setup([infantry("a1", "axis", "C0505"), infantry("c1", "commonwealth", "C0909")]);
    const free = reachableHexes(c, s, "a1").cost.get("C0404")!;
    const engaged = { ...s, units: { ...s.units, a1: { ...s.units["a1"]!, engaged: true } } };
    expect(reachableHexes(c, engaged, "a1").cost.get("C0404")).toBe(free + c.rules.zoc.leaveEngagedCp);
  });
});
