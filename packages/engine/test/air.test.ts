import { describe, expect, it } from "vitest";
import type { AirSetup, GameContent, GameState, UnitSetup } from "../src/index.js";
import { airDistance, apply, bombed, createGame, moveSquadronError, squadronsReady, viewFor } from "../src/index.js";
import { maintainAircraft, offMapRebuild } from "../src/air.js";
import { captureDumpsAt, storeLanded } from "../src/logistics.js";
import { begin } from "../src/draft.js";
import { infantry, testContent } from "./fixture.js";

function ok(r: ReturnType<typeof apply>): GameState {
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

const full = { ammo: 500, fuel: 500, stores: 500, water: 500 };

function content(units: UnitSetup[], squadrons: AirSetup["squadrons"]): GameContent {
  const c = testContent(units);
  return {
    ...c,
    rules: { ...c.rules, weather: undefined },
    scenario: {
      ...c.scenario,
      lastTurn: 3,
      logistics: {
        dumps: [
          { side: "axis", hex: "C0101", ...full },
          { side: "commonwealth", hex: "C1010", ...full },
        ],
        convoys: [],
      },
      air: {
        facilities: [
          { hex: "C0101", kind: "airfield" },
          { hex: "C1010", kind: "airfield" },
        ],
        squadrons,
      },
    },
  };
}

const bombers: AirSetup["squadrons"][number] = { id: "ax-b", side: "axis", nation: "italian", hex: "C0101", planes: [{ type: "demo-bomber", count: 8, ready: 8 }] };
const fighters: AirSetup["squadrons"][number] = { id: "ax-f", side: "axis", nation: "italian", hex: "C0101", planes: [{ type: "demo-fighter", count: 8, ready: 8 }], pilots: [2, 1] };
const cwFighters: AirSetup["squadrons"][number] = { id: "cw-f", side: "commonwealth", nation: "commonwealth", hex: "C1010", planes: [{ type: "demo-interceptor", count: 6, ready: 6 }], pilots: [2] };

function start(c: GameContent, seed = 1): GameState {
  const s = createGame(c, seed, { logistics: true, air: true }).state;
  return ok(apply(c, s, { type: "ChooseOrder", side: "axis", goFirst: true }));
}

describe("the Air Game", () => {
  it("asks each side for missions in the Land Support Air Phase, and checks them (39, 37)", () => {
    const c = content([infantry("a1", "axis", "C0303"), infantry("c1", "commonwealth", "C0808")], [bombers, cwFighters]);
    const s = start(c);
    expect(s.pending).toEqual({ kind: "airMissions", side: "axis", squadrons: ["ax-b"] });
    // Fighter missions need fighter capability; planes cannot go past their range or send more than are ready.
    expect(apply(c, s, { type: "AssignAirMissions", side: "axis", missions: [{ squadronId: "ax-b", type: "demo-bomber", planes: 4, kind: "cap", target: "C0808" }] }).ok).toBe(false);
    expect(apply(c, s, { type: "AssignAirMissions", side: "axis", missions: [{ squadronId: "ax-b", type: "demo-bomber", planes: 9, kind: "bomb", target: "C0808", targetKind: "units" }] }).ok).toBe(false);
    const s2 = ok(apply(c, s, { type: "AssignAirMissions", side: "axis", missions: [{ squadronId: "ax-b", type: "demo-bomber", planes: 8, kind: "bomb", target: "C0808", targetKind: "units" }] }));
    expect(s2.pending.kind).toBe("airMissions");
    // The Commonwealth does not see what the Axis has sent, nor its planes.
    const seen = viewFor(s2, "commonwealth").state;
    expect(seen.air!.missions).toEqual([]);
    expect(seen.air!.squadrons.find((x) => x.id === "ax-b")!.planes).toEqual([]);
  });

  it("flies a bombing raid and returns the planes unready (41.3, 37.15)", () => {
    const c = content([infantry("a1", "axis", "C0303"), infantry("c1", "commonwealth", "C0808")], [bombers]);
    let s = start(c);
    const r = apply(c, s, { type: "AssignAirMissions", side: "axis", missions: [{ squadronId: "ax-b", type: "demo-bomber", planes: 8, kind: "bomb", target: "C0808", targetKind: "units" }] });
    s = ok(r);
    const strike = r.ok ? r.events.find((e) => e.type === "AirStrike") : undefined;
    if (!strike || strike.type !== "AirStrike") throw new Error("no strike");
    expect(strike.strength).toBe(64);
    expect(bombed(s.units["c1"]!)).toBe(strike.result > 0);
    // No maintenance in the scenario's first Stage (59.36): all eight are unready.
    expect(s.air!.squadrons[0]!.planes[0]).toEqual({ type: "demo-bomber", ready: 0, unready: 8 });
    // No patrols into a bombed hex this Stage (16.21).
    expect(s.stageCombat.barraged).toContain("C0808");
    expect(s.pending.kind).toBe("movement");
  });

  it("fights fighters over a hex, and both sides can lose planes (45)", () => {
    const c = content([infantry("a1", "axis", "C0303"), infantry("c1", "commonwealth", "C0808")], [fighters, cwFighters]);
    let lost = 0;
    for (const seed of [1, 2, 3, 4, 5]) {
      let s = start(c, seed);
      s = ok(apply(c, s, { type: "AssignAirMissions", side: "axis", missions: [{ squadronId: "ax-f", type: "demo-fighter", planes: 8, kind: "capOffensive", target: "C0808" }] }));
      const r = apply(c, s, { type: "AssignAirMissions", side: "commonwealth", missions: [{ squadronId: "cw-f", type: "demo-interceptor", planes: 6, kind: "cap", target: "C0808" }] });
      const combat = r.ok ? r.events.find((e) => e.type === "AirCombat") : undefined;
      if (!combat || combat.type !== "AirCombat") throw new Error("no combat");
      lost += combat.lost.axis + combat.lost.commonwealth;
      const after = ok(r);
      const planes = (side: string) => after.air!.squadrons.filter((x) => x.side === side).reduce((n, x) => n + x.planes.reduce((m, p) => m + p.ready + p.unready, 0), 0);
      expect(planes("axis")).toBe(8 - combat.lost.axis);
      expect(planes("commonwealth")).toBe(6 - combat.lost.commonwealth);
    }
    expect(lost).toBeGreaterThan(0);
  });

  it("refits planes in the Tactical Maintenance Segment from the base's supplies (38)", () => {
    const c = content([infantry("a1", "axis", "C0303"), infantry("c1", "commonwealth", "C0808")], [{ ...bombers, planes: [{ type: "demo-bomber", count: 8, ready: 0 }] }]);
    let s = createGame(c, 1, { logistics: true, air: true }).state;
    // Through the first Stage, which has no maintenance.
    for (let guard = 0; guard < 60 && !(s.clock.stage === 2 && s.pending.kind === "initiative"); guard++) {
      const p = s.pending;
      if (p.kind === "initiative") s = ok(apply(c, s, { type: "ChooseOrder", side: p.side, goFirst: true }));
      else if (p.kind === "movement") s = ok(apply(c, s, { type: "EndPhase", side: p.side }));
      else if (p.kind === "combat") s = ok(apply(c, s, { type: "SubmitCombat", side: p.side, assaults: [], barrages: [] }));
      else if (p.kind === "patrol") s = ok(apply(c, s, { type: "SubmitPatrols", side: p.side, patrols: [] }));
      else if (p.kind === "convoys") s = ok(apply(c, s, { type: "MoveConvoys", side: p.side, orders: [] }));
      else throw new Error(p.kind);
    }
    const r = apply(c, s, { type: "ChooseOrder", side: "axis", goFirst: true });
    const refit = r.ok ? r.events.find((e) => e.type === "AirRefit") : undefined;
    if (!refit || refit.type !== "AirRefit") throw new Error("no refit");
    expect(refit.refitted).toBe(Math.ceil((8 * [100, 75, 60, 50, 40, 30][Math.min(5, refit.roll)]!) / 100));
  });

  it("loses a squadron overrun at its base (35.12)", () => {
    const c = content([infantry("a1", "axis", "C0303"), { ...infantry("c1", "commonwealth", "C0102"), elements: [{ type: "light-tank", toe: 6 }] }], [bombers]);
    let s = createGame(c, 1, { logistics: true, air: true }).state;
    s = ok(apply(c, s, { type: "ChooseOrder", side: "axis", goFirst: false }));
    // With the enemy next to the base its planes stay on the ground (39.11).
    expect(s.pending.kind).toBe("movement");
    const r = apply(c, s, { type: "MoveUnit", side: "commonwealth", unitId: "c1", to: "C0101" });
    expect(ok(r).air!.squadrons).toEqual([]);
  });
});

describe("strategic missions against Axis convoys (41.6, 42.5)", () => {
  it("lets the Commonwealth commit planes before the convoys sail; scouts must find a convoy before bombers strike", async () => {
    const { createGame: create, apply: applyCmd } = await import("../src/index.js");
    const scouts: AirSetup["squadrons"][number] = { id: "cw-r", side: "commonwealth", nation: "commonwealth", hex: "C1010", planes: [{ type: "demo-scout", count: 5, ready: 5 }] };
    const raiders: AirSetup["squadrons"][number] = { id: "cw-b", side: "commonwealth", nation: "commonwealth", hex: "C1010", planes: [{ type: "demo-bomber", count: 8, ready: 8 }] };
    const base = content([infantry("a1", "axis", "C0303"), infantry("c1", "commonwealth", "C0808")], [scouts, raiders]);
    const c: GameContent = {
      ...base,
      rules: { ...base.rules, logistics: { ...base.rules.logistics!, naval: { levelByTurn: { "1": "X", "2": "X", "3": "X" }, capacity: { X: { fixed: 2000, perPip: 0 } }, roundTo: 1000 } } },
      scenario: {
        ...base.scenario,
        logistics: {
          ...base.scenario.logistics!,
          ports: [{ hex: "C0101", name: "Port", efficiency: 1, tons: 3000 }],
          lanes: [{ id: 1, name: "Lane", port: "C0101", bombing: [], rally: [{ name: "Port", hex: "C0101", extra: 0, distance: 10 }] }],
        },
      },
    };
    let found = 0;
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      let s = create(c, seed, { logistics: true, air: true }).state;
      expect(s.pending.kind).toBe("strategicAir");
      // Scouts and bombers go out; their squadrons do no land support this Game-Turn.
      s = ok(applyCmd(c, s, { type: "AssignStrategicAir", side: "commonwealth", missions: [{ squadronId: "cw-r", type: "demo-scout", planes: 5, lane: 1, role: "recon" }, { squadronId: "cw-b", type: "demo-bomber", planes: 8, lane: 1, role: "bomb" }] }));
      expect(s.pending.kind).toBe("navalConvoys");
      // Game-Turn 1's convoy sails as soon as it is planned.
      const r = applyCmd(c, s, { type: "PlanNavalConvoys", side: "axis", lanes: [{ lane: 1, cargo: { ammo: 0, fuel: 0, stores: 2000, water: 0 } }] });
      if (!r.ok) throw new Error(r.error);
      const recon = r.events.find((e) => e.type === "ConvoyRecon");
      if (!recon || recon.type !== "ConvoyRecon") throw new Error("no recon");
      const strike = r.events.find((e) => e.type === "ConvoyStrike");
      expect(!!strike).toBe(recon.located);
      if (recon.located) found++;
      expect(r.state.air!.strategic!.squadrons).toEqual(["cw-r", "cw-b"]);
    }
    expect(found).toBeGreaterThan(0);
  });
});

describe("Axis fighter cover over the convoys (40.24)", () => {
  it("lets fighters based off the map cover a lane; they meet the bombers that find the convoy", () => {
    const scouts: AirSetup["squadrons"][number] = { id: "cw-r", side: "commonwealth", nation: "commonwealth", hex: "C1010", planes: [{ type: "demo-scout", count: 5, ready: 5 }] };
    const raiders: AirSetup["squadrons"][number] = { id: "cw-b", side: "commonwealth", nation: "commonwealth", hex: "C1010", planes: [{ type: "demo-bomber", count: 8, ready: 8 }] };
    const cover: AirSetup["squadrons"][number] = { id: "ax-cap", side: "axis", nation: "italian", hex: "ITALY", planes: [{ type: "demo-fighter", count: 9, ready: 9 }] };
    const base = content([infantry("a1", "axis", "C0303"), infantry("c1", "commonwealth", "C0808")], [scouts, raiders, cover, { ...bombers, id: "ax-land", hex: "C0101" }]);
    const c: GameContent = {
      ...base,
      rules: { ...base.rules, logistics: { ...base.rules.logistics!, naval: { levelByTurn: { "1": "X", "2": "X", "3": "X" }, capacity: { X: { fixed: 2000, perPip: 0 } }, roundTo: 1000 } } },
      scenario: {
        ...base.scenario,
        logistics: {
          ...base.scenario.logistics!,
          ports: [{ hex: "C0101", name: "Port", efficiency: 1, tons: 3000 }],
          lanes: [{ id: 1, name: "Lane", port: "C0101", bombing: [], rally: [{ name: "Port", hex: "C0101", extra: 0, distance: 10 }], bases: { ITALY: 10 } }],
        },
        air: { ...base.scenario.air!, facilities: [...base.scenario.air!.facilities, { hex: "ITALY", kind: "airfield", level: 30, supplied: true, side: "axis" }] },
      },
    };
    // A lane to a port in enemy hands has no convoy to find or to cover, and is not offered.
    const both = (held: "axis" | "commonwealth") => {
      const logistics = { ...c.scenario.logistics!, lanes: [...c.scenario.logistics!.lanes!, { ...c.scenario.logistics!.lanes![0]!, id: 2, port: "C0909" }] };
      const { pending } = createGame({ ...c, scenario: { ...c.scenario, logistics, control: { ...c.scenario.control, C0909: held } } } as GameContent, 1, { logistics: true, air: true }).state;
      return pending.kind === "strategicAir" ? pending.lanes : [];
    };
    expect(both("axis")).toEqual([1, 2]);
    expect(both("commonwealth")).toEqual([1]);
    let met = 0;
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      let s = createGame(c, seed, { logistics: true, air: true }).state;
      s = ok(apply(c, s, { type: "AssignStrategicAir", side: "commonwealth", missions: [{ squadronId: "cw-r", type: "demo-scout", planes: 5, lane: 1, role: "recon" }, { squadronId: "cw-b", type: "demo-bomber", planes: 8, lane: 1, role: "bomb" }] }));
      expect(s.pending).toEqual({ kind: "strategicAir", side: "axis", squadrons: ["ax-cap"], lanes: [1] });
      // The Axis does not see the Commonwealth's strategic missions, and flies only cover.
      expect(viewFor(s, "axis").state.air!.strategic!.missions).toEqual([]);
      expect(apply(c, s, { type: "AssignStrategicAir", side: "axis", missions: [{ squadronId: "ax-land", type: "demo-bomber", planes: 4, lane: 1, role: "bomb" }] }).ok).toBe(false);
      s = ok(apply(c, s, { type: "AssignStrategicAir", side: "axis", missions: [{ squadronId: "ax-cap", type: "demo-fighter", planes: 6, lane: 1, role: "cap" }] }));
      const r = apply(c, s, { type: "PlanNavalConvoys", side: "axis", lanes: [{ lane: 1, cargo: { ammo: 0, fuel: 0, stores: 2000, water: 0 } }] });
      if (!r.ok) throw new Error(r.error);
      const recon = r.events.find((e) => e.type === "ConvoyRecon");
      const combat = r.events.some((e) => e.type === "AirCombat" && e.hex === "Lane");
      expect(combat).toBe(recon?.type === "ConvoyRecon" && recon.located);
      if (combat) met++;
    }
    expect(met).toBeGreaterThan(0);
  });
});

describe("moving squadrons and transferring planes (35.12, 35.22, 42.1)", () => {
  const withField = (c: GameContent): GameContent => ({
    ...c,
    scenario: { ...c.scenario, air: { ...c.scenario.air!, facilities: [...c.scenario.air!.facilities, { hex: "C0105", kind: "airfield" }] } },
  });
  it("drives the ground unit to another facility; the planes fly over and need refitting", () => {
    const c = withField(content([infantry("a1", "axis", "C0303"), infantry("c1", "commonwealth", "C0909")], [bombers]));
    let s = start(c);
    s = ok(apply(c, s, { type: "AssignAirMissions", side: "axis", missions: [] }));
    s = ok(apply(c, s, { type: "MoveSquadron", side: "axis", squadronId: "ax-b", to: "C0105" }));
    const sq = s.air!.squadrons.find((x) => x.id === "ax-b")!;
    expect(sq.hex).toBe("C0105");
    expect(sq.planes[0]).toEqual({ type: "demo-bomber", ready: 0, unready: 8 });
    // Once a Stage, and only to an air facility.
    expect(apply(c, s, { type: "MoveSquadron", side: "axis", squadronId: "ax-b", to: "C0101" }).ok).toBe(false);
  });

  it("sends planes only to a squadron below half its ready capacity", () => {
    const weak = { id: "ax-w", side: "axis" as const, nation: "italian" as const, hex: "C0101", planes: [{ type: "demo-bomber", count: 2, ready: 2 }] };
    const c = content([infantry("a1", "axis", "C0303"), infantry("c1", "commonwealth", "C0909")], [bombers, weak]);
    let s = start(c);
    s = ok(apply(c, s, { type: "AssignAirMissions", side: "axis", missions: [] }));
    expect(apply(c, s, { type: "TransferPlanes", side: "axis", from: "ax-w", to: "ax-b", planeType: "demo-bomber", planes: 1 }).ok).toBe(false);
    s = ok(apply(c, s, { type: "TransferPlanes", side: "axis", from: "ax-b", to: "ax-w", planeType: "demo-bomber", planes: 3 }));
    expect(s.air!.squadrons.find((x) => x.id === "ax-w")!.planes[0]).toEqual({ type: "demo-bomber", ready: 5, unready: 0 });
  });
});

describe("night missions (39.4, 41.4)", () => {
  it("halves the bomb load and keeps night raiders out of day air combat", () => {
    const c = content([infantry("a1", "axis", "C0303"), infantry("c1", "commonwealth", "C0808")], [bombers, cwFighters]);
    let s = start(c);
    s = ok(apply(c, s, { type: "AssignAirMissions", side: "axis", missions: [{ squadronId: "ax-b", type: "demo-bomber", planes: 8, kind: "bomb", target: "C0808", targetKind: "port", night: true }] }));
    const r = apply(c, s, { type: "AssignAirMissions", side: "commonwealth", missions: [{ squadronId: "cw-f", type: "demo-interceptor", planes: 6, kind: "cap", target: "C0808" }] });
    if (!r.ok) throw new Error(r.error);
    expect(r.events.some((e) => e.type === "AirCombat")).toBe(false);
    const strike = r.events.find((e) => e.type === "AirStrike");
    if (!strike || strike.type !== "AirStrike") throw new Error("no strike");
    expect(strike.strength).toBe(32);
    // Planes without night capability cannot fly at night.
    const s2 = start(c);
    expect(apply(c, s2, { type: "AssignAirMissions", side: "axis", missions: [{ squadronId: "ax-b", type: "demo-bomber", planes: 2, kind: "recon", target: "C0808", night: true }] }).ok).toBe(false);
  });
});

describe("air transport and emergency flight (42.3, 42.4, 37.3)", () => {
  const transports: AirSetup["squadrons"][number] = { id: "cw-t", side: "commonwealth", nation: "commonwealth", hex: "C1010", planes: [{ type: "demo-scout", count: 4, ready: 4 }] };
  it("flies supplies from the base's dump to a friendly facility", () => {
    const c = content([infantry("a1", "axis", "C0303"), infantry("c1", "commonwealth", "C0808")], [transports]);
    let s2 = createGame(c, 1, { logistics: true, air: true }).state;
    s2 = ok(apply(c, s2, { type: "ChooseOrder", side: "axis", goFirst: false }));
    // Too much for four planes of eight tons each.
    expect(apply(c, s2, { type: "AssignAirMissions", side: "commonwealth", missions: [{ squadronId: "cw-t", type: "demo-scout", planes: 4, kind: "drop", target: "C0808", cargo: { ammo: 0, fuel: 0, stores: 40, water: 0 } }] }).ok).toBe(false);
    const r = apply(c, s2, { type: "AssignAirMissions", side: "commonwealth", missions: [{ squadronId: "cw-t", type: "demo-scout", planes: 4, kind: "drop", target: "C0808", cargo: { ammo: 0, fuel: 0, stores: 30, water: 0 } }] });
    const after = ok(r);
    expect(after.logistics!.dumps.find((x) => x.hex === "C0808" && x.side === "commonwealth")!.stores).toBe(30);
  });

  it("lets transports stay where they land, twice as far away (42.32)", () => {
    const base = content([infantry("a1", "axis", "C0303"), infantry("c1", "commonwealth", "C0808")], [transports]);
    const scout = base.rules.air!.aircraft["demo-scout"]!;
    const far = airDistance(base, "C1010", "C0505")!;
    const c: GameContent = {
      ...base,
      rules: { ...base.rules, air: { ...base.rules.air!, aircraft: { ...base.rules.air!.aircraft, "demo-scout": { ...scout, range: far - 1 } } } },
      scenario: { ...base.scenario, air: { ...base.scenario.air!, facilities: [...base.scenario.air!.facilities, { hex: "C0505", kind: "airfield" }] } },
    };
    let s = createGame(c, 1, { logistics: true, air: true }).state;
    s = ok(apply(c, s, { type: "ChooseOrder", side: "axis", goFirst: false }));
    const mission = { squadronId: "cw-t", type: "demo-scout", planes: 4, kind: "transport" as const, target: "C0505", cargo: { ammo: 0, fuel: 0, stores: 30, water: 0 } };
    expect(apply(c, s, { type: "AssignAirMissions", side: "commonwealth", missions: [mission] }).ok).toBe(false);
    expect(apply(c, s, { type: "AssignAirMissions", side: "commonwealth", missions: [{ ...mission, kind: "drop", stay: true }] }).ok).toBe(false);
    s = ok(apply(c, s, { type: "AssignAirMissions", side: "commonwealth", missions: [{ ...mission, stay: true }] }));
    expect(s.air!.stranded).toEqual([{ side: "commonwealth", nation: "commonwealth", hex: "C0505", type: "demo-scout", planes: 4 }]);
    // What they bring is handed out in the next Organization Phase, or falls to an enemy who comes first (42.35).
    expect(s.logistics!.landed).toMatchObject([{ side: "commonwealth", hex: "C0505", stores: 30 }]);
    expect(viewFor(s, "axis", c).state.logistics!.landed).toEqual([]);
    const d = begin(c, s);
    storeLanded(d);
    expect(d.s.logistics!.landed).toBeUndefined();
    expect(d.s.logistics!.dumps.find((x) => x.hex === "C0505" && x.side === "commonwealth")!.stores).toBe(30);
    const taken = begin(c, s);
    captureDumpsAt(taken, "C0505", "axis");
    expect(taken.s.logistics!.dumps.find((x) => x.hex === "C0505")).toMatchObject({ side: "axis", stores: 15 });
  });

  it("lets ready planes escape when the enemy comes next to their base", () => {
    const refuge: AirSetup["squadrons"][number] = { id: "ax-r", side: "axis", nation: "italian", hex: "C0105", planes: [{ type: "demo-bomber", count: 1, ready: 0 }] };
    const base = content([infantry("a1", "axis", "C0303"), { ...infantry("c1", "commonwealth", "C0104"), elements: [{ type: "light-tank", toe: 6 }] }], [bombers, refuge]);
    const c: GameContent = { ...base, scenario: { ...base.scenario, air: { ...base.scenario.air!, facilities: [...base.scenario.air!.facilities, { hex: "C0105", kind: "airfield" }] } } };
    let s = createGame(c, 4, { logistics: true, air: true }).state;
    s = ok(apply(c, s, { type: "ChooseOrder", side: "axis", goFirst: false }));
    s = ok(apply(c, s, { type: "AssignAirMissions", side: "axis", missions: [] }));
    const r = apply(c, s, { type: "MoveUnit", side: "commonwealth", unitId: "c1", to: "C0102" });
    const after = ok(r);
    const ev = r.ok ? r.events.find((e) => e.type === "EmergencyFlight") : undefined;
    if (!ev || ev.type !== "EmergencyFlight") throw new Error("no emergency flight");
    const atRefuge = after.air!.squadrons.find((x) => x.id === "ax-r")!.planes[0]!;
    expect(ev.escaped).toBeGreaterThan(0);
    expect(atRefuge.unready).toBe(1 + ev.escaped);
  });
});

describe("building and repairing air facilities (24.7)", () => {
  const sappers = (id: string, hex: string): UnitSetup => ({ id, name: id, side: "axis", size: "company", hex, morale: 0, elements: [{ type: "sappers", toe: 3 }] });
  function endStage(c: GameContent, s: GameState): GameState {
    const stage = s.clock.stage;
    for (let guard = 0; guard < 50 && s.clock.stage === stage; guard++) {
      const p = s.pending;
      if (p.kind === "movement") s = ok(apply(c, s, { type: "EndPhase", side: p.side }));
      else if (p.kind === "combat") s = ok(apply(c, s, { type: "SubmitCombat", side: p.side, assaults: [], barrages: [] }));
      else if (p.kind === "patrol") s = ok(apply(c, s, { type: "SubmitPatrols", side: p.side, patrols: [] }));
      else if (p.kind === "convoys") s = ok(apply(c, s, { type: "MoveConvoys", side: p.side, orders: [] }));
      else if (p.kind === "airMissions") s = ok(apply(c, s, { type: "AssignAirMissions", side: p.side, missions: [] }));
      else break;
    }
    return s;
  }
  function toMovement(c: GameContent, s: GameState): GameState {
    while (s.pending.kind === "airMissions") s = ok(apply(c, s, { type: "AssignAirMissions", side: s.pending.side, missions: [] }));
    return s;
  }

  it("engineers build a landing strip for fuel and stores; a company cannot build an airfield", () => {
    const base = content([sappers("e1", "C0303"), infantry("c1", "commonwealth", "C0909")], [bombers]);
    const c: GameContent = { ...base, scenario: { ...base.scenario, logistics: { ...base.scenario.logistics!, dumps: [...base.scenario.logistics!.dumps, { side: "axis", hex: "C0303", fuel: 30, stores: 30 }] } } };
    let s = toMovement(c, start(c));
    expect(apply(c, s, { type: "StartConstruction", side: "axis", kind: "airfield", units: ["e1"] }).ok).toBe(false);
    s = ok(apply(c, s, { type: "StartConstruction", side: "axis", kind: "strip", units: ["e1"] }));
    const dump = s.logistics!.dumps.find((x) => x.hex === "C0303")!;
    expect([dump.fuel, dump.stores]).toEqual([22, 14]);
    s = endStage(c, s);
    expect(s.air!.facilities.find((f) => f.hex === "C0303")).toMatchObject({ kind: "strip" });
  });

  it("a squadron's ground support unit rebuilds a bombed level of its base", () => {
    const c = content([infantry("a1", "axis", "C0303"), infantry("c1", "commonwealth", "C0909")], [bombers]);
    let s = toMovement(c, start(c));
    const f = s.air!.facilities.find((x) => x.hex === "C0101")!;
    s = { ...s, air: { ...s.air!, facilities: s.air!.facilities.map((x) => (x.hex === "C0101" ? { ...x, level: x.max - 2 } : x)) } };
    s = ok(apply(c, s, { type: "StartConstruction", side: "axis", kind: "airRepair", units: [], squadronId: "ax-b" }));
    s = endStage(c, s);
    expect(s.air!.facilities.find((x) => x.hex === "C0101")!.level).toBe(f.max - 1);
  });
});

describe("Malta and torpedoes (44.1, 41.73)", () => {
  it("torpedo planes on an off-map island base strike convoys with a quarter more weight, and fly no land support", () => {
    const scouts: AirSetup["squadrons"][number] = { id: "cw-r", side: "commonwealth", nation: "commonwealth", hex: "C1010", planes: [{ type: "demo-scout", count: 5, ready: 5 }] };
    const torps: AirSetup["squadrons"][number] = { id: "cw-t", side: "commonwealth", nation: "commonwealth", hex: "ISLAND", planes: [{ type: "demo-torpedo", count: 6, ready: 6 }] };
    const base = content([infantry("a1", "axis", "C0303"), infantry("c1", "commonwealth", "C0808")], [scouts, torps]);
    const air = base.rules.air!;
    const c: GameContent = {
      ...base,
      rules: {
        ...base.rules,
        air: {
          ...air,
          convoyStrike: { ...air.convoyStrike!, tonsPerFlak: 1e9 },
          aircraft: { ...air.aircraft, "demo-torpedo": { id: "demo-torpedo", name: "Demo torpedo plane", nation: "commonwealth", fighter: false, range: 40, tacair: 1, maneuver: 7, bomb: 0, fuel: 1, bombing: true, torpedo: 3 } },
        },
        logistics: { ...base.rules.logistics!, naval: { levelByTurn: { "1": "X", "2": "X", "3": "X" }, capacity: { X: { fixed: 2000, perPip: 0 } }, roundTo: 1000 } },
      },
      scenario: {
        ...base.scenario,
        air: { ...base.scenario.air!, facilities: [...base.scenario.air!.facilities, { hex: "ISLAND", kind: "airfield", level: 2, supplied: true }] },
        logistics: {
          ...base.scenario.logistics!,
          ports: [{ hex: "C0101", name: "Port", efficiency: 1, tons: 3000 }],
          lanes: [{ id: 1, name: "Lane", port: "C0101", bombing: [], rally: [{ name: "Port", hex: "C0101", extra: 0, distance: 10 }], bases: { ISLAND: 30 } }],
        },
      },
    };
    let struck = 0;
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      let s = createGame(c, seed, { logistics: true, air: true }).state;
      s = ok(apply(c, s, { type: "AssignStrategicAir", side: "commonwealth", missions: [{ squadronId: "cw-r", type: "demo-scout", planes: 5, lane: 1, role: "recon" }, { squadronId: "cw-t", type: "demo-torpedo", planes: 6, lane: 1, role: "bomb" }] }));
      const r = apply(c, s, { type: "PlanNavalConvoys", side: "axis", lanes: [{ lane: 1, cargo: { ammo: 0, fuel: 0, stores: 2000, water: 0 } }] });
      const strike = r.ok ? r.events.find((e) => e.type === "ConvoyStrike") : undefined;
      if (strike && strike.type === "ConvoyStrike") {
        expect(strike.bombPoints).toBe(Math.ceil(6 * 3 * 1.25));
        struck++;
      }
    }
    expect(struck).toBeGreaterThan(0);
    // The island is out of range of the map: no land support from it.
    const s = createGame(c, 1, { logistics: true, air: true }).state;
    expect(squadronsReady(c, s, "commonwealth")).toEqual(["cw-r"]);
  });

  it("withdraws qualifying squadrons and brings monthly pilots to the fighter squadron most short of them (34.83, 34.85)", () => {
    const base = content([infantry("a1", "axis", "C0303"), infantry("c1", "commonwealth", "C0808")], [
      fighters,
      { ...fighters, id: "ax-f2", pilots: [] },
      { ...cwFighters, id: "cw-small", planes: [{ type: "demo-interceptor", count: 6, ready: 6 }] },
      { ...cwFighters, id: "cw-big", planes: [{ type: "demo-interceptor", count: 12, ready: 3 }] },
      { ...cwFighters, id: "cw-big2", planes: [{ type: "demo-interceptor", count: 12, ready: 9 }] },
    ]);
    const table = Array.from({ length: 11 }, () => [1, 1, 0, 0]);
    const c: GameContent = {
      ...base,
      scenario: {
        ...base.scenario,
        air: {
          ...base.scenario.air!,
          withdrawals: [{ turn: 1, side: "commonwealth", kind: "fighter", count: 1, minPlanes: 12 }],
          pilotArrivals: [{ side: "axis", nation: "italian", turns: [1], table, fixed: [{ turn: 1, rating: 6 }] }],
        },
      },
    };
    const { state, events } = createGame(c, 1, { logistics: true, air: true });
    const ids = state.air!.squadrons.map((s) => s.id);
    // Of the two big enough, the one with fewer ready planes goes; the small one stays.
    expect(ids).not.toContain("cw-big");
    expect(ids).toContain("cw-big2");
    expect(ids).toContain("cw-small");
    const arrived = events.find((e) => e.type === "PilotsArrived");
    expect(arrived && arrived.type === "PilotsArrived" && [...arrived.ratings]).toEqual([6, 2, 1]);
    // The squadron without pilots gets the best one first.
    expect(state.air!.squadrons.find((s) => s.id === "ax-f2")!.pilots).toContain(6);
  });

  it("raids Malta from Italy with planes in play and from the strategic forces; those in play take only their share of losses (44.2)", () => {
    const base = content([infantry("a1", "axis", "C0303"), infantry("c1", "commonwealth", "C0808")], [
      { ...bombers, id: "ax-it", hex: "ITALY" },
      { ...cwFighters, id: "cw-malta", hex: "MALTA" },
    ]);
    const cell = { actual: 100, strategic: 100 };
    const c: GameContent = {
      ...base,
      scenario: {
        ...base.scenario,
        air: {
          ...base.scenario.air!,
          facilities: [...base.scenario.air!.facilities, { hex: "ITALY", kind: "airfield", level: 30, supplied: true }, { hex: "MALTA", kind: "airfield", level: 5, supplied: true }],
          malta: { malta: "MALTA", from: ["ITALY"], aa: 20, uses: [null, 1, 0, 0], construction: [1, 1, 1, 1, 1, 1], table: Array.from({ length: 11 }, () => [cell, cell, null, null]) },
        },
      },
    };
    const s0 = createGame(c, 3, { logistics: true, air: true }).state;
    expect(s0.pending.kind).toBe("maltaRaid");
    expect(s0.pending.kind === "maltaRaid" && s0.pending.levels).toEqual([1, 2]);
    expect(apply(c, s0, { type: "PlanMaltaRaid", side: "axis", level: 3 }).ok).toBe(false);
    const r = apply(c, s0, { type: "PlanMaltaRaid", side: "axis", level: 2 });
    if (!r.ok) throw new Error(r.error);
    const raid = r.events.find((e) => e.type === "MaltaRaid");
    if (!raid || raid.type !== "MaltaRaid") throw new Error("no raid");
    expect(raid.bombers).toBe(16);
    expect(raid.actualShare).toBe(50);
    expect(raid.lostInPlay).toBe(Math.ceil(raid.lost / 2));
    const left = r.state.air!.squadrons.find((s) => s.id === "ax-it")!.planes.reduce((n, p) => n + p.ready + p.unready, 0);
    expect(left).toBe(8 - raid.lostInPlay);
    expect(r.state.air!.maltaUses).toEqual([0, 1, 0, 0]);
    // Malta's AA Points fire at the raiders, needing no ammunition from dumps (44.18).
    expect(r.events.some((e) => e.type === "Flak" && e.hex === "MALTA" && e.side === "commonwealth" && e.points === 20)).toBe(true);
  });

  it("flies from off-map bases by the distance chart: via the listed point nearest the target, not where the chart forbids it (37.4, 43.23)", () => {
    const base = content([infantry("a1", "axis", "C0303"), infantry("c1", "commonwealth", "C0808"), infantry("c2", "commonwealth", "C0503")], [{ ...bombers, id: "ax-it", hex: "ITALY" }]);
    const make = (idle: number): GameContent => ({
      ...base,
      scenario: {
        ...base.scenario,
        air: {
          ...base.scenario.air!,
          facilities: [...base.scenario.air!.facilities, { hex: "ITALY", kind: "airfield", level: 30, supplied: true }],
          offMapDistances: { ITALY: [{ hex: "C0505", distance: 50 }, { hex: "C0909", distance: null }] },
          idleStages: { ITALY: idle },
        },
      },
    });
    const c = make(0);
    expect(airDistance(c, "ITALY", "C0503")).toBe(52);
    expect(airDistance(c, "C0808", "ITALY")).toBeNull();
    expect(airDistance(c, "ITALY", "MALTA")).toBeNull();
    const s = start(c);
    expect(s.pending.kind === "airMissions" && s.pending.squadrons).toEqual(["ax-it"]);
    const bomb = (target: string) => apply(c, s, { type: "AssignAirMissions", side: "axis", missions: [{ squadronId: "ax-it", type: "demo-bomber", planes: 8, kind: "bomb", target, targetKind: "units" }] });
    expect(bomb("C0808").ok).toBe(false);
    expect(bomb("C0503").ok).toBe(true);
    // Bombers busy elsewhere at the start of the month do not fly.
    const busy = start(make(12));
    expect(busy.pending.kind === "airMissions" ? busy.pending.squadrons : []).not.toContain("ax-it");
  });

  it("moves whole squadrons on and off the map within twice their range, to bases of their side, keeping the Mediterranean bombers there (43.1, 44.17)", () => {
    const base = content([infantry("a1", "axis", "C0303"), infantry("c1", "commonwealth", "C0808")], [
      { ...bombers, id: "it-box", hex: "ITALY" },
      { ...bombers, id: "ge-box", nation: "german", hex: "ITALY", planes: [{ type: "demo-bomber", count: 4, ready: 4 }] },
    ]);
    const c: GameContent = {
      ...base,
      scenario: {
        ...base.scenario,
        air: {
          ...base.scenario.air!,
          facilities: [
            ...base.scenario.air!.facilities,
            { hex: "ITALY", kind: "airfield", level: 30, supplied: true, side: "axis", keeps: ["demo-bomber"] },
            { hex: "CRETE", kind: "airfield", level: 30, supplied: true, side: "axis", fromTurn: 35 },
            { hex: "MALTA", kind: "airfield", level: 5, supplied: true, side: "commonwealth" },
          ],
          offMapDistances: { ITALY: [{ hex: "C0505", distance: 50 }] },
        },
      },
    };
    let s = start(c);
    for (let guard = 0; guard < 20 && s.pending.kind !== "movement"; guard++) {
      const p = s.pending;
      if (p.kind === "airMissions") s = ok(apply(c, s, { type: "AssignAirMissions", side: p.side, missions: [] }));
      else throw new Error(`Unexpected ${p.kind}`);
    }
    expect(s.pending.kind === "movement" && s.pending.side).toBe("axis");
    const move = (id: string, to: string) => apply(c, s, { type: "MoveSquadron", side: "axis", squadronId: id, to });
    expect(move("it-box", "MALTA").ok).toBe(false);
    expect(move("it-box", "CRETE").ok).toBe(false);
    expect(move("ge-box", "C0101").ok).toBe(false);
    const r = move("it-box", "C0101");
    if (!r.ok) throw new Error(r.error);
    expect(r.state.air!.squadrons.find((x) => x.id === "it-box")!.hex).toBe("C0101");
  });

  it("bases beside the map hold what is printed, can be bombed but come back, and lie as far away as the way over the map (36.5)", () => {
    const base = content([infantry("a1", "axis", "C0303"), infantry("c1", "commonwealth", "C0808")], [{ ...bombers, id: "ax-b", hex: "C0101" }]);
    const c: GameContent = {
      ...base,
      scenario: {
        ...base.scenario,
        air: {
          ...base.scenario.air!,
          facilities: [
            ...base.scenario.air!.facilities,
            { hex: "EAST", kind: "airfield", room: 9, level: 1, supplied: true, side: "commonwealth" },
            { hex: "SOUTH", kind: "airfield", room: 9, supplied: true, side: "commonwealth" },
            { hex: "ISLAND", kind: "airfield", level: 5, supplied: true, side: "commonwealth" },
          ],
          offMapDistances: { EAST: [{ hex: "C0505", distance: 1 }], SOUTH: [{ hex: "C0507", distance: 3 }], ISLAND: [{ hex: "C0505", distance: null }] },
          malta: { malta: "ISLAND", from: [], uses: [0, 0, 0, 0], construction: [2, 2, 2, 2, 2, 2], table: [] },
        },
      },
    };
    expect(airDistance(c, "EAST", "SOUTH")).toBe(6);
    expect(airDistance(c, "EAST", "ISLAND")).toBeNull();
    const s = start(c);
    const at = (st: typeof s, hex: string) => st.air!.facilities.find((f) => f.hex === hex)!;
    expect([at(s, "EAST").max, at(s, "SOUTH").level]).toEqual([9, 9]);
    const send = (target: string, targetKind: "facility" | "units") => apply(c, s, { type: "AssignAirMissions", side: "axis", missions: [{ squadronId: "ax-b", type: "demo-bomber", planes: 8, kind: "bomb", target, targetKind }] });
    expect(send("ISLAND", "facility").ok).toBe(false);
    expect(send("EAST", "units").ok).toBe(false);
    const r = send("EAST", "facility");
    if (!r.ok) throw new Error(r.error);
    const d = begin(c, s);
    const before = at(s, "EAST").level;
    offMapRebuild(d);
    expect(d.s.air!.facilities.find((f) => f.hex === "EAST")!.level).toBe(before + 2);
    expect(d.s.air!.facilities.find((f) => f.hex === "SOUTH")!.level).toBe(9);
  });

  it("meets bombers from a base without cover on their own before the covered raid (43.24)", () => {
    const base = content([infantry("a1", "axis", "C0303"), infantry("c1", "commonwealth", "C0808")], [
      { ...bombers, id: "ax-crete", hex: "CRETE" },
      { id: "ax-f", side: "axis", nation: "italian", hex: "C0101", planes: [{ type: "demo-interceptor", count: 6, ready: 6 }], pilots: [2] },
      cwFighters,
    ]);
    const c: GameContent = {
      ...base,
      scenario: {
        ...base.scenario,
        air: {
          ...base.scenario.air!,
          facilities: [...base.scenario.air!.facilities, { hex: "CRETE", kind: "airfield", level: 30, supplied: true, side: "axis", noCover: true }],
          offMapDistances: { CRETE: [{ hex: "C0505", distance: 40 }] },
        },
      },
    };
    let s = start(c);
    s = ok(
      apply(c, s, {
        type: "AssignAirMissions",
        side: "axis",
        missions: [
          { squadronId: "ax-crete", type: "demo-bomber", planes: 8, kind: "bomb", target: "C0808", targetKind: "units" },
          { squadronId: "ax-f", type: "demo-interceptor", planes: 6, kind: "cap", target: "C0808" },
        ],
      }),
    );
    const r = apply(c, s, { type: "AssignAirMissions", side: "commonwealth", missions: [{ squadronId: "cw-f", type: "demo-interceptor", planes: 6, kind: "cap", target: "C0808" }] });
    if (!r.ok) throw new Error(r.error);
    expect(r.events.filter((e) => e.type === "AirCombat" && e.hex === "C0808").length).toBe(2);
  });

  it("keeps a side from basing more than its share of planes at a base (63.46)", () => {
    const base = content([infantry("a1", "axis", "C0303"), infantry("c1", "commonwealth", "C0808")], [bombers, fighters]);
    const at = (share: number): string | null => {
      const c: GameContent = {
        ...base,
        scenario: { ...base.scenario, air: { ...base.scenario.air!, facilities: [...base.scenario.air!.facilities, { hex: "ITALY", kind: "airfield", level: 30, supplied: true, side: "axis", share }], offMapDistances: { ITALY: [{ hex: "C0101", distance: 1 }] } } },
      };
      const s = createGame(c, 1, { logistics: true, air: true }).state;
      return moveSquadronError(c, { ...s, pending: { kind: "movement", side: "axis" } as GameState["pending"] }, "axis", "ax-f", "ITALY");
    };
    expect(at(0.5)).toBeNull();
    expect(at(0.1)).toMatch(/10%/);
  });

  it("does not refit a side's planes before the Stage the scenario names (63.43)", () => {
    const base = content([infantry("a1", "axis", "C0303"), infantry("c1", "commonwealth", "C0808")], [{ ...bombers, planes: [{ type: "demo-bomber", count: 8, ready: 0 }] }]);
    const refits = (refitFrom?: { side: "axis"; turn: number; stage: number }): number => {
      const c: GameContent = { ...base, scenario: { ...base.scenario, air: { ...base.scenario.air!, ...(refitFrom ? { refitFrom } : {}) } } };
      const s = createGame(c, 1, { logistics: true, air: true }).state;
      const d = begin(c, s);
      maintainAircraft(d);
      return d.events.filter((e) => e.type === "AirRefit").length;
    };
    expect(refits()).toBe(1);
    expect(refits({ side: "axis", turn: 1, stage: 2 })).toBe(0);
  });

  it("lets another squadron's ground unit at the field see to planes whose own cannot work (35.17, 38.33)", () => {
    const base = content([infantry("a1", "axis", "C0303"), infantry("c1", "commonwealth", "C0808")], [
      { ...bombers, id: "ax-1", planes: [{ type: "demo-bomber", count: 2, ready: 2 }] },
      { ...bombers, id: "ax-2", planes: [{ type: "demo-bomber", count: 4, ready: 0 }] },
    ]);
    const refit = (level: number) => {
      const c: GameContent = { ...base, scenario: { ...base.scenario, air: { ...base.scenario.air!, facilities: [{ hex: "C0101", kind: "airfield", level }, { hex: "C1010", kind: "airfield" }] } } };
      const s = createGame(c, 1, { logistics: true, air: true }).state;
      const d = begin(c, s);
      maintainAircraft(d);
      return d.events.flatMap((e) => (e.type === "AirRefit" ? [[e.squadronId, e.dice?.[0]?.mods?.some((m) => m.why === "otherGroundUnit") ?? false]] : []));
    };
    expect(refit(2)).toEqual([["ax-2", false]]);
    expect(refit(1)).toEqual([["ax-2", true]]);
    expect(refit(0)).toEqual([]);
  });
});
