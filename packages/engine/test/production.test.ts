import { describe, expect, it } from "vitest";
import type { Command, GameContent, GameState, ProductionRules, UnitSetup } from "../src/index.js";
import { apply, createGame, fortnightOf, itemMax, monthOf, shipProduction, viewFor } from "../src/index.js";
import { begin } from "../src/draft.js";
import { testContent } from "./fixture.js";

function ok(r: ReturnType<typeof apply>): GameState {
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

/** Invented pools: an Axis rifle pool that also fills machine-gun battalions, and Commonwealth rifles by dice. */
const RULES: ProductionRules = {
  delay: { axis: 2, commonwealth: 4 },
  spreadStages: ["commonwealth"],
  items: [
    { id: "ax.rifles", side: "axis", label: "Rifles", type: "rifles", fits: ["mg"], total: 20, early: { until: 4, number: 6 }, bands: [{ from: 1, max: 4 }], tons: 30 },
    { id: "ax.guns", side: "axis", label: "Field guns", type: "field-gun", total: 9, bands: [{ from: 1, to: 6, max: 3, per: "month" }], tons: 12 },
    { id: "cw.guns", side: "commonwealth", label: "Field guns", type: "field-gun", total: 5, bands: [{ from: 2, max: 2 }] },
  ],
  rolled: {
    side: "commonwealth",
    infantry: { type: "rifles", columns: [{ from: 1, to: 50, results: [6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6] }] },
  },
};

const weak: UnitSetup = {
  id: "a1",
  name: "a1",
  side: "axis",
  size: "battalion",
  hex: "C0303",
  morale: 0,
  elements: [{ type: "rifles", toe: 6 }],
};
const cw: UnitSetup = { id: "c1", name: "c1", side: "commonwealth", size: "battalion", hex: "C0909", morale: 0, elements: [{ type: "rifles", toe: 6 }] };

/** The Axis battalion has lost men: rifles at 2 of 6, and an empty machine-gun company. */
function weakened(s: GameState): GameState {
  const a1 = s.units["a1"]!;
  return { ...s, units: { ...s.units, a1: { ...a1, elements: [{ type: "rifles", toe: 2, max: 6 }, { type: "mg", toe: 0, max: 2 }] } } };
}

function content(): GameContent {
  const c = testContent([weak, cw], {
    supply: [
      { side: "axis", hex: "C0101", ammo: 40, fuel: 50 },
      { side: "commonwealth", hex: "C1010", ammo: 40, fuel: 50 },
    ],
  });
  return {
    ...c,
    rules: { ...c.rules, production: RULES },
    scenario: { ...c.scenario, lastTurn: 8, productionHexes: { axis: ["C0203"], commonwealth: ["C1008"] }, trainingHexes: { axis: ["C0203"], commonwealth: ["C1008"] } },
  };
}

/** Pass every decision (planning nothing) until the given Game-Turn and Stage begin. */
function passUntil(c: GameContent, s: GameState, turn: number, stage: number, plan?: (p: GameState["pending"]) => Command | null): GameState {
  for (let i = 0; i < 800; i++) {
    if (s.clock.turn > turn || (s.clock.turn === turn && s.clock.stage >= stage) || s.pending.kind === "gameOver") return s;
    const p = s.pending;
    let cmd: Command | null = plan ? plan(p) : null;
    if (!cmd) {
      if (p.kind === "initiative") cmd = { type: "ChooseOrder", side: p.side, goFirst: true };
      else if (p.kind === "movement") cmd = { type: "EndPhase", side: p.side };
      else if (p.kind === "combat") cmd = { type: "SubmitCombat", side: p.side, assaults: [], barrages: [] };
      else if (p.kind === "patrol") cmd = { type: "SubmitPatrols", side: p.side, patrols: [] };
      else if (p.kind === "reserveRelease") cmd = { type: "ReleaseReserves", side: p.side, units: p.units };
      else if (p.kind === "production") cmd = { type: "PlanProduction", side: p.side, orders: [] };
      else cmd = { type: "RetreatBeforeAssault", side: p.side, units: [] };
    }
    s = ok(apply(c, s, cmd));
  }
  return s;
}

describe("production (20.6, 20.7)", () => {
  it("counts weeks into months and half months", () => {
    expect([1, 2, 3, 6, 7].map(monthOf)).toEqual([0, 0, 1, 1, 2]);
    expect([2, 3, 4, 5, 6, 7].map(fortnightOf)).toEqual([1, 2, 2, 3, 3, 4]);
  });

  it("limits an item by its total, its early total, and its band maximum per period", () => {
    const c = content();
    const s = createGame(c, 1).state;
    const [rifles, guns] = RULES.items;
    expect(itemMax(s, rifles!, 1)).toBe(4);
    const withLog = (log: { item: string; turn: number; points: number }[]): GameState => ({ ...s, production: { log, due: [], done: {} } });
    // Four planned by Game-Turn 4 leave two of the early six.
    expect(itemMax(withLog([{ item: "ax.rifles", turn: 3, points: 4 }]), rifles!, 4)).toBe(2);
    // After the early date only the total counts.
    expect(itemMax(withLog([{ item: "ax.rifles", turn: 3, points: 6 }]), rifles!, 5)).toBe(4);
    // Monthly: two in week I of a month leave one for week II, and a fresh three next month.
    expect(itemMax(withLog([{ item: "ax.guns", turn: 3, points: 2 }]), guns!, 4)).toBe(1);
    expect(itemMax(withLog([{ item: "ax.guns", turn: 3, points: 3 }]), guns!, 7)).toBe(0); // past the band's last Game-Turn
    expect(itemMax(withLog([{ item: "ax.guns", turn: 2, points: 3 }]), guns!, 3)).toBe(3);
  });

  it("lets the Axis plan points that arrive two Game-Turns later, train, and fill any type they fit", () => {
    const c = content();
    let s = weakened(createGame(c, 1).state);
    expect(s.pending.kind).toBe("production");
    if (s.pending.kind !== "production") return;
    expect(s.pending.side).toBe("axis");
    expect(s.pending.turn).toBe(3);
    expect(s.pending.options.map((o) => [o.item, o.max])).toEqual([
      ["ax.rifles", 4],
      ["ax.guns", 3],
    ]);
    expect(apply(c, s, { type: "PlanProduction", side: "axis", orders: [{ item: "ax.rifles", points: 5 }] }).ok).toBe(false);
    s = ok(apply(c, s, { type: "PlanProduction", side: "axis", orders: [{ item: "ax.rifles", points: 4 }] }));
    // The Commonwealth's dice come next; its chart item is not open until Game-Turn 2.
    expect(s.production!.due.filter((x) => x.side === "commonwealth").reduce((n, x) => n + x.points, 0)).toBe(6);
    expect(s.pending.kind).toBe("initiative");
    s = passUntil(c, s, 3, 1);
    const rp = s.replacements.find((r) => r.side === "axis")!;
    expect(rp).toMatchObject({ hex: "C0203", type: "rifles", fits: ["mg"], toe: 4, unitId: "a1" });
    // Trained, then moved and absorbed: the rifles fill up and the rest goes to the machine guns.
    s = passUntil(c, s, 5, 1);
    expect(s.units["a1"]!.elements.map((e) => e.toe)).toEqual([6, 0]);
    // The Commonwealth cannot see what the Axis plans.
    expect(viewFor(s, "commonwealth", c).state.production?.due.some((x) => x.side === "axis")).toBe(false);
  });

  it("spreads Commonwealth points evenly over the Stages of their Game-Turn", () => {
    const c = content();
    let s = createGame(c, 1).state;
    s = ok(apply(c, s, { type: "PlanProduction", side: "axis", orders: [] }));
    const due = s.production!.due.filter((x) => x.side === "commonwealth" && x.turn === 5);
    const byStage = [1, 2, 3].map((st) => due.filter((x) => x.stage === st).reduce((n, x) => n + x.points, 0));
    expect(byStage).toEqual([2, 2, 2]);
  });

  it("puts replacements on the ships first and sends back what finds no room", () => {
    const c = content();
    let s = createGame(c, 1).state;
    s = ok(apply(c, s, { type: "PlanProduction", side: "axis", orders: [{ item: "ax.rifles", points: 2 }, { item: "ax.guns", points: 3 }] }));
    const d = begin(c, s);
    // 60 tons of rifles and 36 of guns: 70 tons carry the rifles; the guns go back.
    expect(shipProduction(d, 3, 70)).toBe(10);
    expect(d.s.production!.due.filter((x) => x.side === "axis").map((x) => x.item)).toEqual(["ax.rifles"]);
    expect(d.s.production!.log.some((l) => l.item === "ax.guns")).toBe(false);
    expect(d.events.some((e) => e.type === "ProductionUnshipped")).toBe(true);
  });
});

describe("replacements planned before the first Game-Turn (62.47)", () => {
  it("lets the side plan for the coming Game-Turn first, then as usual", () => {
    const base = content();
    const c: GameContent = { ...base, scenario: { ...base.scenario, firstTurn: 3, openingPlans: { side: "axis", turns: [2] } } };
    let s = weakened(createGame(c, 1).state);
    expect(s.pending).toMatchObject({ kind: "production", side: "axis", turn: 4 });
    s = ok(apply(c, s, { type: "PlanProduction", side: "axis", orders: [{ item: "ax.rifles", points: 4 }] }));
    expect(s.pending).toMatchObject({ kind: "production", side: "axis", turn: 5 });
    s = ok(apply(c, s, { type: "PlanProduction", side: "axis", orders: [{ item: "ax.rifles", points: 1 }] }));
    expect(s.production!.due.filter((x) => x.side === "axis").map((x) => [x.turn, x.points])).toEqual([[4, 4], [5, 1]]);
  });

  it("holds points across the sea until the places named are held, then sends a share on (63.47)", () => {
    const base = content();
    const c: GameContent = {
      ...base,
      scenario: { ...base.scenario, control: { C0303: "axis" }, heldReplacements: { side: "axis", share: 0.5, ifHeld: ["C0303"], releases: [{ turn: 4, stage: 1 }], travelStages: 1 } },
    };
    let s = weakened(createGame(c, 1).state);
    s = ok(apply(c, s, { type: "PlanProduction", side: "axis", orders: [{ item: "ax.rifles", points: 4 }] }));
    s = passUntil(c, s, 3, 2);
    expect(s.replacements.filter((r) => r.side === "axis")).toEqual([]);
    expect(s.production!.held!.map((x) => x.points)).toEqual([4]);
    // The other side does not see them.
    expect(viewFor(s, "commonwealth", c).state.production?.held ?? []).toEqual([]);
    s = passUntil(c, s, 4, 2);
    expect(s.production!.held!.map((x) => x.points)).toEqual([2]);
    expect(s.replacements.filter((r) => r.side === "axis").reduce((n, r) => n + r.toe, 0)).toBe(2);
    // Lose the place, and nothing is sent.
    const lost: GameContent = { ...c, scenario: { ...c.scenario, control: { C0303: "commonwealth" } } };
    let l = weakened(createGame(lost, 1).state);
    l = ok(apply(lost, l, { type: "PlanProduction", side: "axis", orders: [{ item: "ax.rifles", points: 4 }] }));
    l = passUntil(lost, l, 4, 2);
    expect(l.production!.held!.map((x) => x.points)).toEqual([4]);
  });
});
