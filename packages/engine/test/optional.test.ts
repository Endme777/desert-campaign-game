import { describe, expect, it } from "vitest";
import type { AirSetup, GameContent, GameState, UnitSetup } from "../src/index.js";
import { apply, createGame, pilotRating } from "../src/index.js";
import { infantry, testContent } from "./fixture.js";

function ok(r: ReturnType<typeof apply>): GameState {
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

const full = { ammo: 500, fuel: 500, stores: 500, water: 500 };

function airContent(squadrons: AirSetup["squadrons"]): GameContent {
  const c = testContent([infantry("a1", "axis", "C0303"), infantry("c1", "commonwealth", "C0808")]);
  return {
    ...c,
    rules: { ...c.rules, weather: undefined },
    scenario: {
      ...c.scenario,
      lastTurn: 3,
      logistics: { dumps: [{ side: "axis", hex: "C0101", ...full }, { side: "commonwealth", hex: "C1010", ...full }], convoys: [] },
      air: { facilities: [{ hex: "C0101", kind: "airfield" }, { hex: "C1010", kind: "airfield" }], squadrons },
    },
  };
}

const fighters: AirSetup["squadrons"][number] = { id: "ax-f", side: "axis", nation: "italian", hex: "C0101", planes: [{ type: "demo-fighter", count: 8, ready: 8 }], pilots: [2, 1] };
const cwFighters: AirSetup["squadrons"][number] = { id: "cw-f", side: "commonwealth", nation: "commonwealth", hex: "C1010", planes: [{ type: "demo-interceptor", count: 6, ready: 6 }], pilots: [2] };

describe("optional rules", () => {
  it("makes aces: pilots start unrated with no reinforcements, and kills raise them (40.18)", () => {
    const base = airContent([fighters, cwFighters]);
    const c: GameContent = {
      ...base,
      scenario: { ...base.scenario, air: { ...base.scenario.air!, pilotArrivals: [{ side: "axis", nation: "italian", turns: [1], table: Array.from({ length: 11 }, () => [1, 1, 0, 0]) }] } },
    };
    const { state, events } = createGame(c, 1, { logistics: true, air: true, optional: { aces: true } });
    expect(state.optional).toEqual({ aces: true });
    expect(state.air!.squadrons.every((s) => s.pilots.length === 0)).toBe(true);
    expect(events.some((e) => e.type === "PilotsArrived")).toBe(false);
    expect(pilotRating(c, state, 4)).toBe(0);
    expect(pilotRating(c, state, 12)).toBe(2);
    expect(pilotRating(c, { optional: {} }, 3)).toBe(3);
    // Planes shot down in air combat become kills of the surviving fighter pilots who fired.
    let kills = 0;
    for (const seed of [1, 2, 3, 4, 5]) {
      let s = ok(apply(c, createGame(c, seed, { logistics: true, air: true, optional: { aces: true } }).state, { type: "ChooseOrder", side: "axis", goFirst: true }));
      s = ok(apply(c, s, { type: "AssignAirMissions", side: "axis", missions: [{ squadronId: "ax-f", type: "demo-fighter", planes: 8, kind: "capOffensive", target: "C0808" }] }));
      const after = ok(apply(c, s, { type: "AssignAirMissions", side: "commonwealth", missions: [{ squadronId: "cw-f", type: "demo-interceptor", planes: 6, kind: "cap", target: "C0808" }] }));
      for (const sq of after.air!.squadrons) kills += sq.pilots.reduce((n, p) => n + p, 0) + sq.returning.reduce((n, p) => n + p.rating, 0);
    }
    expect(kills).toBeGreaterThan(0);
  });

  it("keeps home-made aces out of the shorter scenarios (40.18)", () => {
    const c = airContent([fighters]);
    const short: GameContent = { ...c, scenario: { ...c.scenario, noAces: true } };
    expect(createGame(short, 1, { logistics: true, air: true, optional: { aces: true, refitPerPlane: true } }).state.optional).toEqual({ refitPerPlane: true });
  });

  it("leaves the optional air rules out without the Air Game", () => {
    const c = airContent([fighters]);
    expect(createGame(c, 1, { logistics: true, optional: { aces: true, refitPerPlane: true } }).state.optional).toBeUndefined();
  });

  it("refits plane by plane on two dice (38.39)", () => {
    const base = airContent([{ ...fighters, id: "ax-b", planes: [{ type: "demo-bomber", count: 8, ready: 0 }] }]);
    const refitted = (best: number) => {
      const c: GameContent = { ...base, rules: { ...base.rules, air: { ...base.rules.air!, refitPerPlane: { italian: best } } } };
      let s = createGame(c, 1, { logistics: true, air: true, optional: { refitPerPlane: true } }).state;
      for (let guard = 0; guard < 60 && !(s.clock.stage === 2 && s.pending.kind === "initiative"); guard++) {
        const p = s.pending;
        if (p.kind === "initiative") s = ok(apply(c, s, { type: "ChooseOrder", side: p.side, goFirst: true }));
        else if (p.kind === "movement") s = ok(apply(c, s, { type: "EndPhase", side: p.side }));
        else if (p.kind === "combat") s = ok(apply(c, s, { type: "SubmitCombat", side: p.side, assaults: [], barrages: [] }));
        else if (p.kind === "patrol") s = ok(apply(c, s, { type: "SubmitPatrols", side: p.side, patrols: [] }));
        else if (p.kind === "convoys") s = ok(apply(c, s, { type: "MoveConvoys", side: p.side, orders: [] }));
        else if (p.kind === "airMissions") s = ok(apply(c, s, { type: "AssignAirMissions", side: p.side, missions: [] }));
        else throw new Error(p.kind);
      }
      const r = apply(c, s, { type: "ChooseOrder", side: "axis", goFirst: true });
      const e = r.ok ? r.events.find((x) => x.type === "AirRefit") : undefined;
      return e && e.type === "AirRefit" ? e.refitted : -1;
    };
    expect(refitted(12)).toBe(8);
    expect(refitted(1)).toBe(0);
  });

  it("lets a unit join the formation it historically went to, only in that month and with the option on (19.24)", () => {
    const div: UnitSetup = { id: "div", name: "Test Division", side: "axis", size: "division", hex: "C0505", morale: 0, orgType: "test.div", elements: [{ type: "hq", toe: 1 }] };
    const old: UnitSetup = { ...div, id: "old", name: "Old Division", orgType: undefined };
    const rgt: UnitSetup = { id: "rgt", name: "Test Regiment", side: "axis", size: "battalion", hex: "C0505", morale: 0, assignedTo: "old", elements: [{ type: "rifles", toe: 6 }] };
    const base = testContent([div, old, rgt, infantry("c1", "commonwealth", "C1010")]);
    const c: GameContent = {
      ...base,
      rules: { ...base.rules, organization: { ...base.rules.organization!, chart: { "test.div": [{ places: [{ of: ["infantry"] }] }] } } },
      scenario: { ...base.scenario, historicalShifts: [{ unitId: "rgt", to: "div", fromTurn: 1, toTurn: 1 }] },
    };
    const go = (optional: boolean) => ok(apply(c, createGame(c, 1, { optional: { historicalShifts: optional } }).state, { type: "ChooseOrder", side: "axis", goFirst: true }));
    expect(apply(c, go(false), { type: "HistoricalShift", side: "axis", unitId: "rgt" }).ok).toBe(false);
    const s = ok(apply(c, go(true), { type: "HistoricalShift", side: "axis", unitId: "rgt" }));
    expect(s.units["rgt"]!.assignedTo).toBe("div");
    // It has to be with its new formation (19.21).
    const apart = go(true);
    const far = { ...apart, units: { ...apart.units, rgt: { ...apart.units["rgt"]!, hex: "C0506" } } };
    expect(apply(c, far, { type: "HistoricalShift", side: "axis", unitId: "rgt" }).ok).toBe(false);
    // Attached to it will do as well.
    const inside = ok(apply(c, go(true), { type: "Attach", side: "axis", unitId: "rgt", parentId: "div" }));
    const joined = ok(apply(c, inside, { type: "HistoricalShift", side: "axis", unitId: "rgt" }));
    expect(joined.units["div"]!.members.find((m) => m.id === "rgt")?.assignedTo).toBe("div");
    // Once it is there, nothing more to do; and outside its month it cannot go.
    expect(apply(c, s, { type: "HistoricalShift", side: "axis", unitId: "rgt" }).ok).toBe(false);
    const later = { ...go(true), clock: { ...go(true).clock, turn: 2 } };
    expect(apply(c, later, { type: "HistoricalShift", side: "axis", unitId: "rgt" }).ok).toBe(false);
  });
});
