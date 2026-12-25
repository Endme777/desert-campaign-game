import { describe, expect, it } from "vitest";
import type { Command, GameContent, GameEvent, GameState, Scenario, UnitSetup } from "../src/index.js";
import { apply, chariotRaid, createGame, viewFor } from "../src/index.js";
import { infantry, testContent } from "./fixture.js";

/** Bombs always do so much. */
const always = (result: number) => ({ columns: [1], rows: [[{ upTo: 66, result }]] });

type Ships = NonNullable<Scenario["ships"]>;
const BIG: Ships[number] = { id: "big", name: "Big Gun", kind: "BB", gun: 6, aa: 12, at: "port" };
const MID: Ships[number] = { id: "mid", name: "Mid Gun", kind: "CL", gun: 3, aa: 6, at: "port" };
const SMALL: Ships[number] = { id: "small", name: "Small Gun", kind: "DD", gun: 1, aa: 2, at: "port" };

/** Row 10 is sea; the home port is C0901. */
function content(ships: Ships, extra: Partial<Scenario> = {}, points = 2, units: UnitSetup[] = []): GameContent {
  const c = testContent([infantry("a1", "axis", "C0110"), infantry("c1", "commonwealth", "C0101"), ...units], { terrainAt: (id) => (id.slice(1, 3) === "10" ? "sea" : "clear"), supply: [{ side: "axis", hex: "C0905", ammo: 500, fuel: 50 }] });
  return {
    ...c,
    rules: {
      ...c.rules,
      weather: undefined,
      fleet: { ...c.rules.fleet!, maltaMax: 2, repairStages: 2, shoreVulnerability: 6, chariots: { planStages: 1, dice: [2, 2, 2, 2, 2, 2] } },
      air: { ...c.rules.air!, torpedoes: always(1), bombing: { ...c.rules.air!.bombing, units: always(points) } },
    },
    scenario: { ...c.scenario, lastTurn: 4, fixedInitiative: { 1: "axis", 2: "axis", 3: "axis", 4: "axis" }, fleetFromTurn: 1, fleetPort: "C0901", ships, ...extra },
  };
}

const ok = (r: ReturnType<typeof apply>) => {
  if (!r.ok) throw new Error(r.error);
  return r;
};

/** Everybody passes, with the fleet doing as told, until the condition holds. */
function run(c: GameContent, s: GameState, until: (s: GameState) => boolean, fleet: (s: GameState) => { shipId: string; hex: string }[] = () => []) {
  const events: GameEvent[] = [];
  for (let i = 0; i < 300 && !until(s) && s.pending.kind !== "gameOver"; i++) {
    const p = s.pending;
    const side = "side" in p ? p.side : "axis";
    const cmd: Command =
      p.kind === "initiative" ? { type: "ChooseOrder", side, goFirst: true }
      : p.kind === "fleet" ? { type: "AssignFleet", side, assignments: fleet(s) }
      : p.kind === "patrol" ? { type: "SubmitPatrols", side, patrols: [] }
      : p.kind === "question" ? { type: "Answer", side, answer: p.question.suggested }
      : p.kind === "retreatBeforeAssault" ? { type: "RetreatBeforeAssault", side, units: [] }
      : { type: "EndPhase", side };
    const r = ok(apply(c, s, cmd));
    s = r.state;
    events.push(...r.events);
  }
  return { s, events };
}
const ship = (s: GameState, id: string) => s.ships.find((x) => x.id === id);
const later = (turn: number, stage: number) => (s: GameState) => s.clock.turn > turn || (s.clock.turn === turn && s.clock.stage >= stage);

describe("harm to warships (30.3)", () => {
  it("lets coastal guns fire at ships in their hex, and the Axis spread the damage", () => {
    const guns: UnitSetup = { ...infantry("coast", "axis", "C0905"), elements: [{ type: "fort-gun", toe: 4 }] };
    const c = content([BIG, SMALL], {}, 4, [guns]);
    let { s } = run(c, createGame(c, 1).state, (x) => x.pending.kind === "movement" && x.pending.side === "axis", () => [{ shipId: "big", hex: "C0905" }, { shipId: "small", hex: "C0905" }]);
    s = ok(apply(c, s, { type: "SetAsks", side: "axis", topics: ["fleet"] })).state;
    s = ok(apply(c, s, { type: "EndMovement", side: "axis", fight: true })).state;
    expect(s.pending).toMatchObject({ kind: "combat", shore: ["coast"] });
    const order = { target: "C0905", units: ["coast"], atShips: true as const };
    // Only at their own hex.
    expect(apply(c, s, { type: "SubmitCombat", side: "axis", assaults: [], barrages: [{ ...order, target: "C0904" }] }).ok).toBe(false);
    const q = ok(apply(c, s, { type: "SubmitCombat", side: "axis", assaults: [], barrages: [order] })).state;
    expect(q.pending).toMatchObject({ kind: "question", question: { ask: "shipDamage", points: 4 } });
    // The whole damage, and no more on a ship than it has.
    expect(apply(c, q, { type: "Answer", side: "axis", answer: { ask: "shipDamage", take: [2, 2] } }).ok).toBe(false);
    const r = ok(apply(c, q, { type: "Answer", side: "axis", answer: { ask: "shipDamage", take: [3, 1] } }));
    expect(ship(r.state, "big")).toMatchObject({ gun: 3, faceGun: 6, aa: 6 });
    expect(ship(r.state, "small")).toBeUndefined();
    expect(r.events.find((e) => e.type === "ShipsHit")).toMatchObject({ cause: "shore", hits: [{ shipId: "big", points: 3, sunk: false }, { shipId: "small", points: 1, sunk: true }] });
  });

  it("repairs a point after so many Stages in the home port, and keeps badly damaged ships there", () => {
    const c = content([BIG]);
    const s0 = createGame(c, 1).state;
    const s1: GameState = { ...s0, ships: s0.ships.map((x) => ({ ...x, gun: 2, aa: 4, faceAa: 12, crippled: true as const })) };
    const { s, events } = run(c, s1, later(1, 3));
    expect(ship(s, "big")!.gun).toBe(3);
    expect(events.filter((e) => e.type === "ShipRepaired")).toHaveLength(1);
    // Having fallen below half its guns it has to get past the half before it is offered again (30.36).
    const next = run(c, s, (x) => x.pending.kind === "fleet");
    expect(next.s.pending).toMatchObject({ kind: "fleet", ships: ["big"] });
    expect(ship(next.s, "big")!.gun).toBe(4);
  });

  it("limits the ships at Malta, a Stage's journey away (30.18)", () => {
    const c = content([BIG, MID, SMALL]);
    const { s } = run(c, createGame(c, 1).state, (x) => x.pending.kind === "fleet");
    const send = (...ids: string[]) => apply(c, s, { type: "AssignFleet", side: "commonwealth", assignments: ids.map((shipId) => ({ shipId, hex: "malta" })) });
    expect(send("big", "mid", "small").ok).toBe(false);
    const t = ok(send("mid", "small")).state;
    expect(ship(t, "mid")).toMatchObject({ at: "malta", sailing: true });
    const u = run(c, t, (x) => x.clock.stage === 2 && x.pending.kind === "fleet").s;
    expect(ship(u, "mid")!.sailing).toBeUndefined();
    expect(apply(c, u, { type: "AssignFleet", side: "commonwealth", assignments: [{ shipId: "mid", hex: "C0905" }] }).ok).toBe(false);
    expect(apply(c, u, { type: "AssignFleet", side: "commonwealth", assignments: [{ shipId: "mid", hex: "port" }] }).ok).toBe(true);
  });

  it("brings ships in on the schedule, and lets some start at Malta (30.6)", () => {
    const c = content([MID, SMALL, { ...BIG, arrives: { turn: 2, stage: 1 } }], { fleetFromTurn: 2, maltaStart: [{ ships: ["mid", "small"], count: 1 }] });
    const { s } = run(c, createGame(c, 1).state, (x) => x.pending.kind === "fleet");
    expect(s.pending).toMatchObject({ ships: ["mid", "small"], hexes: [] });
    expect(apply(c, s, { type: "AssignFleet", side: "commonwealth", assignments: [{ shipId: "mid", hex: "malta" }, { shipId: "small", hex: "malta" }] }).ok).toBe(false);
    const t = ok(apply(c, s, { type: "AssignFleet", side: "commonwealth", assignments: [{ shipId: "mid", hex: "malta" }] })).state;
    expect(ship(t, "mid")!.sailing).toBeUndefined();
    const u = run(c, t, later(2, 1));
    expect(ship(u.s, "big")).toBeDefined();
    expect(u.events.some((e) => e.type === "ShipArrived")).toBe(true);
  });
});

describe("the wreck in the harbor (30.17)", () => {
  const hulk = { name: "Old Hulk", side: "axis" as const, hex: "C0905", gun: 2, aa: 6 };
  it("fires at ships in reach by itself", () => {
    const c = content([BIG], { hulk }, 1);
    const { events } = run(c, createGame(c, 1).state, later(1, 2), () => [{ shipId: "big", hex: "C0905" }]);
    expect(events.find((e) => e.type === "ShipsHit")).toMatchObject({ cause: "shore", by: "Old Hulk" });
  });
  it("is silent in enemy hands and is destroyed by their engineers", () => {
    const sappers: UnitSetup = { ...infantry("sap", "commonwealth", "C0905"), elements: [{ type: "sappers", toe: 3 }] };
    const c0 = content([BIG], { hulk }, 1);
    const type = Object.values(c0.elementTypes).find((t) => t.kind === "engineer")!.id;
    const c = content([BIG], { hulk }, 1, [{ ...sappers, elements: [{ type, toe: 3 }] }]);
    const { s, events } = run(c, createGame(c, 1).state, later(1, 2), () => [{ shipId: "big", hex: "C0905" }]);
    expect(events.some((e) => e.type === "ShipsHit")).toBe(false);
    expect(s.hulkGone).toBe(true);
  });
});

describe("raids on the home port (30.4, 32.7)", () => {
  it("sends the chariots once, planned ahead and in secret", () => {
    const c = content([BIG, MID], { chariotsFromTurn: 2 });
    let { s } = run(c, createGame(c, 1).state, (x) => x.pending.kind === "movement" && x.pending.side === "axis");
    // The plan comes a full Stage ahead, so the raid would be in Stage 3 of the first Game-Turn: too early.
    expect(typeof chariotRaid(c, s, "axis")).toBe("string");
    expect(apply(c, s, { type: "PlanChariots", side: "axis", plan: true }).ok).toBe(false);
    s = run(c, s, (x) => x.clock.stage === 2 && x.pending.kind === "movement" && x.pending.side === "axis").s;
    s = ok(apply(c, s, { type: "PlanChariots", side: "axis", plan: true })).state;
    expect(s.fleetRaids?.raid).toEqual({ turn: 2, stage: 1 });
    expect(viewFor(s, "commonwealth").state.fleetRaids?.raid).toBeUndefined();
    expect(viewFor(s, "axis").state.fleetRaids?.raid).toBeDefined();
    const r = run(c, s, later(2, 2));
    const hit = r.events.find((e) => e.type === "ShipsHit");
    expect(hit).toMatchObject({ cause: "chariots", hex: "C0901" });
    expect(r.s.fleetRaids?.raided).toBe(true);
    expect(typeof chariotRaid(c, r.s, "axis")).toBe("string");
  });

  it("rolls secretly for a few attacks on the harbor when there is no Air Game, one a Stage", () => {
    const c = content([BIG, BIG, BIG].map((b, i) => ({ ...b, id: `b${i}` })), { harborAttackBonus: 2 }, 1);
    const { s, events } = run(c, createGame(c, 1).state, later(1, 3));
    expect(events.filter((e) => e.type === "ShipsHit" && e.cause === "harborAttack")).toHaveLength(2);
    expect(s.fleetRaids!.attacks).toBeGreaterThanOrEqual(1);
    expect(viewFor(s, "commonwealth").state.fleetRaids?.attacks).toBeUndefined();
    // Never without the scenario's word.
    const none = content([BIG], {}, 1);
    expect(run(none, createGame(none, 1).state, later(1, 3)).events.some((e) => e.type === "ShipsHit")).toBe(false);
  });
});

describe("planes against ships (41.7)", () => {
  const full = { ammo: 500, fuel: 500, stores: 500, water: 500 };
  const airContent = (torpedo?: number): GameContent => {
    const c = content([BIG]);
    const bomber = { ...c.rules.air!.aircraft["demo-bomber"]!, ...(torpedo ? { torpedo } : {}) };
    return {
      ...c,
      rules: { ...c.rules, air: { ...c.rules.air!, aircraft: { ...c.rules.air!.aircraft, "demo-bomber": bomber } } },
      scenario: {
        ...c.scenario,
        logistics: { dumps: [{ side: "axis", hex: "C0909", ...full }, { side: "commonwealth", hex: "C0101", ...full }], convoys: [] },
        air: { facilities: [{ hex: "C0909", kind: "airfield" }], squadrons: [{ id: "ax-b", side: "axis", nation: "italian", hex: "C0909", planes: [{ type: "demo-bomber", count: 8, ready: 8 }] }] },
      },
    };
  };
  const mission = (extra: object) => ({ squadronId: "ax-b", type: "demo-bomber", planes: 8, kind: "bomb" as const, target: "C0905", targetKind: "ships" as const, ...extra });
  const atMissions = (c: GameContent) => run(c, createGame(c, 1, { logistics: true, air: true }).state, (x) => x.pending.kind === "airMissions", () => [{ shipId: "big", hex: "C0905" }]).s;

  it("bombs them at sea, or drops torpedoes if the plane has them", () => {
    const plain = airContent();
    const s = atMissions(plain);
    expect(apply(plain, s, { type: "AssignAirMissions", side: "axis", missions: [mission({ torpedoes: true })] }).ok).toBe(false);
    const bombs = ok(apply(plain, s, { type: "AssignAirMissions", side: "axis", missions: [mission({})] }));
    expect(bombs.events.find((e) => e.type === "ShipsHit")).toMatchObject({ cause: "bombs", points: 2 });
    const c = airContent(6);
    const t = atMissions(c);
    const torpedoes = ok(apply(c, t, { type: "AssignAirMissions", side: "axis", missions: [mission({ torpedoes: true })] }));
    expect(torpedoes.events.find((e) => e.type === "ShipsHit")).toMatchObject({ cause: "torpedoes", points: 1 });
  });
});
