import { describe, expect, it } from "vitest";
import type { AircraftType, AirSetup, Answer, GameContent, GameEvent, GameState, Question, UnitSetup } from "../src/index.js";
import { airDistance, airMissionError, answerError, apply, assaultError, bombed, createGame, moveSquadronError, portCapacity, raiseSquadronError, TOPICS, viewFor } from "../src/index.js";
import { airReinforcements, joinsSquadron, maintainAircraft, planeClass } from "../src/air.js";
import { maltaRebuild } from "../src/malta.js";
import { takeOverPlanes } from "../src/squadrons.js";
import { finishWork } from "../src/fieldworks.js";
import { begin } from "../src/draft.js";
import { infantry, testContent } from "./fixture.js";

type Result = ReturnType<typeof apply>;
function ok(r: Result): GameState {
  if (!r.ok) throw new Error(r.error);
  return r.state;
}
const events = (r: Result): readonly GameEvent[] => (r.ok ? r.events : []);
const full = { ammo: 500, fuel: 500, stores: 500, water: 500 };
type Squad = AirSetup["squadrons"][number];
const squad = (id: string, side: "axis" | "commonwealth", hex: string, type: string, n = 8, extra: Partial<Squad> = {}): Squad => ({ id, side, nation: side === "axis" ? "italian" : "commonwealth", hex, planes: [{ type, count: n, ready: n }], ...extra });

/** The demo planes, and some with several rows. */
function content(units: UnitSetup[], squadrons: Squad[], air: Partial<AirSetup> = {}): GameContent {
  const c = testContent(units);
  const planes = c.rules.air!.aircraft;
  const f = planes["demo-fighter"]!;
  const more: Record<string, AircraftType> = {
    jabo: { ...f, id: "jabo", name: "Jabo", nation: "commonwealth", loads: ["jabo/bombs", "jabo/tanks"] },
    "jabo/bombs": { ...f, id: "jabo/bombs", name: "Jabo with bombs", nation: "commonwealth", base: "jabo", bomb: 4, range: 20, dual: true, scramble: false },
    "jabo/tanks": { ...f, id: "jabo/tanks", name: "Jabo with tanks", nation: "commonwealth", base: "jabo", maneuver: 20, range: 60, fuel: 2, scramble: false },
    lame: { ...f, id: "lame", name: "Lame fighter", maneuver: 5 },
    buster: { ...f, id: "buster", name: "Buster", armorPiercing: true },
    jumper: { ...planes["demo-bomber"]!, id: "jumper", name: "Jumper", bombing: false, bomb: 0, transport: { toe: 2, tons: 5, dropOnly: true } },
  };
  return {
    ...c,
    rules: { ...c.rules, weather: undefined, air: { ...c.rules.air!, aircraft: { ...planes, ...more }, mining: [{ upTo: 5, roll: 0 }, { upTo: 999, roll: 6 }] } },
    scenario: {
      ...c.scenario,
      lastTurn: 3,
      logistics: { dumps: [{ side: "axis", hex: "C0101", ...full }, { side: "commonwealth", hex: "C1010", ...full }], convoys: [], ports: [{ hex: "C0808", name: "Haven", efficiency: 4, tons: 400 }] },
      air: { facilities: [{ hex: "C0101", kind: "airfield" }, { hex: "C1010", kind: "airfield" }], squadrons, ...air },
    },
  } as GameContent;
}

const men = [infantry("a1", "axis", "C0303"), infantry("c1", "commonwealth", "C0808")];

function start(c: GameContent, seed = 1, asks = false): GameState {
  let s = createGame(c, seed, { logistics: true, air: true }).state;
  if (asks) s = { ...s, asks: { axis: ["air"], commonwealth: ["air"] } };
  return ok(apply(c, s, { type: "ChooseOrder", side: "axis", goFirst: true }));
}
type Missions = Extract<Parameters<typeof apply>[2], { type: "AssignAirMissions" }>["missions"];
/** Both sides' missions; questions are answered in turn. */
function fly(c: GameContent, s: GameState, axis: Missions, cw: Missions, answers: Partial<Record<string, (q: never) => Answer>> = {}): Result {
  let r: Result | undefined;
  for (let guard = 0; guard < 30; guard++) {
    const p = s.pending;
    if (p.kind === "airMissions") r = apply(c, s, { type: "AssignAirMissions", side: p.side, missions: p.side === "axis" ? axis : cw });
    else if (p.kind === "question") {
      const q = p.question;
      const make = answers[`${p.side}:${q.ask}`] as ((x: typeof q) => Answer) | undefined;
      r = apply(c, s, { type: "Answer", side: p.side, answer: make ? make(q) : q.suggested });
    } else break;
    s = ok(r);
  }
  return r!;
}
const count = (s: GameState, side: string) => s.air!.squadrons.filter((q) => q.side === side).reduce((n, q) => n + q.planes.reduce((m, p) => m + p.ready + p.unready, 0) + (q.repairing ?? []).reduce((m, p) => m + p.planes, 0), 0);

describe("planes with several rows on the chart (4.44)", () => {
  it("are readied as the row their owner named, and lose it when they have flown", () => {
    const c = content(men, [{ ...squad("cw-j", "commonwealth", "C1010", "jabo"), planes: [{ type: "jabo", count: 8, ready: 0 }] }, squad("cw-t", "commonwealth", "C1010", "jabo", 2)]);
    let s = start(c);
    expect(s.pending).toMatchObject({ kind: "airMissions", side: "commonwealth" });
    expect(apply(c, s, { type: "SetLoad", side: "commonwealth", squadronId: "cw-j", planeType: "jabo", as: "demo-bomber" }).ok).toBe(false);
    expect(apply(c, s, { type: "SetLoad", side: "axis", squadronId: "cw-j", planeType: "jabo", as: "jabo/bombs" }).ok).toBe(false);
    s = ok(apply(c, s, { type: "SetLoad", side: "commonwealth", squadronId: "cw-j", planeType: "jabo", as: "jabo/bombs" }));
    expect(viewFor(s, "axis").state.air!.squadrons.find((q) => q.id === "cw-j")!.loads).toBeUndefined();
    const d = begin(c, { ...s, clock: { ...s.clock, stage: 2 } });
    maintainAircraft(d);
    const sq = d.s.air!.squadrons.find((q) => q.id === "cw-j")!;
    const bombs = sq.planes.find((p) => p.type === "jabo/bombs")!.ready;
    expect(bombs).toBeGreaterThan(0);
    expect(sq.planes.find((p) => p.type === "jabo")!.unready).toBe(8 - bombs);
    s = { ...s, air: { ...s.air!, squadrons: s.air!.squadrons.map((q) => (q.id === "cw-j" ? { ...q, planes: [{ type: "jabo", ready: 0, unready: 2 }, { type: "jabo/bombs", ready: 6, unready: 0 }] } : q)) } };
    s = ok(fly(c, s, [], [{ squadronId: "cw-j", type: "jabo/bombs", planes: 6, kind: "bomb", target: "C0303", targetKind: "units" }]));
    const after = s.air!.squadrons.find((q) => q.id === "cw-j")!;
    expect(after.planes).toEqual([{ type: "jabo", ready: 0, unready: 8 }]);
  });

  it("drop bombs to fight as fighters, and tanks for their old maneuver", () => {
    const c = content(men, [squad("ax-f", "axis", "C0101", "demo-fighter"), squad("cw-j", "commonwealth", "C1010", "jabo/bombs", 6)]);
    const r = fly(c, start(c, 1, true), [{ squadronId: "ax-f", type: "demo-fighter", planes: 6, kind: "cap", target: "C0303" }], [{ squadronId: "cw-j", type: "jabo/bombs", planes: 6, kind: "bomb", target: "C0303", targetKind: "units" }], {
      "commonwealth:airBattle": (q: { rows: { canDrop: string | null }[] }) => {
        expect(q.rows[0]!.canDrop).toBe("bombs");
        return { ask: "airBattle", fight: true, abort: [0], drop: [true] };
      },
    });
    const last = ok(r);
    expect(events(r).some((e) => e.type === "AirCombat")).toBe(true);
    expect(events(r).some((e) => e.type === "AirStrike")).toBe(false);
    expect(last.air!.squadrons.find((q) => q.id === "cw-j")!.planes.every((p) => p.type === "jabo")).toBe(true);
  });
});

describe("before the shooting (39.3, 45.14)", () => {
  const cap = [{ squadronId: "ax-f", type: "demo-fighter", planes: 6, kind: "cap" as const, target: "C0808" }];
  const cw = [{ squadronId: "cw-f", type: "demo-interceptor", planes: 6, kind: "cap" as const, target: "C0808" }];
  const c = content(men, [squad("ax-f", "axis", "C0101", "demo-fighter"), squad("cw-f", "commonwealth", "C1010", "demo-interceptor")]);
  const quiet = () => ({ ask: "airBattle", fight: false, abort: [0], drop: [false] }) as Answer;

  it("lets both sides decline; then every plane goes home", () => {
    const r = fly(c, start(c, 1, true), cap, cw, { "axis:airBattle": quiet, "commonwealth:airBattle": quiet });
    const s = ok(r);
    expect(events(r).some((e) => e.type === "BattleDeclined")).toBe(true);
    expect(events(r).some((e) => e.type === "AirCombat")).toBe(false);
    expect([count(s, "axis"), count(s, "commonwealth")]).toEqual([8, 8]);
  });

  it("fights when one side wants to, and offensive patrols always do", () => {
    expect(events(fly(c, start(c, 1, true), cap, cw, { "axis:airBattle": quiet })).some((e) => e.type === "AirCombat")).toBe(true);
    const s = ok(apply(c, start(c, 1, true), { type: "AssignAirMissions", side: "axis", missions: [{ ...cap[0]!, kind: "capOffensive" }] }));
    const q = ok(apply(c, s, { type: "AssignAirMissions", side: "commonwealth", missions: cw }));
    expect(q.pending).toMatchObject({ kind: "question", side: "axis", question: { ask: "airBattle", must: true } });
    expect(apply(c, q, { type: "Answer", side: "axis", answer: quiet() }).ok).toBe(false);
  });

  it("lets planes turn back unless the enemy's patrol is much nimbler", () => {
    const slow = content(men, [squad("ax-l", "axis", "C0101", "lame"), squad("cw-f", "commonwealth", "C1010", "demo-interceptor")]);
    const s = ok(apply(slow, ok(apply(slow, start(slow, 1, true), { type: "AssignAirMissions", side: "axis", missions: [{ squadronId: "ax-l", type: "lame", planes: 6, kind: "cap", target: "C0808" }] })), { type: "AssignAirMissions", side: "commonwealth", missions: cw }));
    expect(s.pending).toMatchObject({ kind: "question", side: "axis", question: { rows: [{ mayAbort: false }] } });
    const r = fly(c, start(c, 1, true), cap, cw, { "axis:airBattle": () => ({ ask: "airBattle", fight: true, abort: [6], drop: [false] }) as Answer });
    expect(events(r).some((e) => e.type === "MissionsAborted")).toBe(true);
    expect(count(ok(r), "axis")).toBe(8);
  });
});

describe("who fights whom (45.23)", () => {
  it("is the attacker's choice, but every defender is covered first", () => {
    const c = content(men, [squad("ax-f", "axis", "C0101", "demo-fighter"), squad("cw-f", "commonwealth", "C1010", "demo-interceptor")]);
    let s = ok(apply(c, start(c, 1, true), { type: "AssignAirMissions", side: "axis", missions: [{ squadronId: "ax-f", type: "demo-fighter", planes: 4, kind: "cap", target: "C0808" }] }));
    s = ok(apply(c, s, { type: "AssignAirMissions", side: "commonwealth", missions: [{ squadronId: "cw-f", type: "demo-interceptor", planes: 2, kind: "cap", target: "C0808" }] }));
    while (s.pending.kind === "question" && s.pending.question.ask === "airBattle") s = ok(apply(c, s, { type: "Answer", side: s.pending.side, answer: s.pending.question.suggested }));
    expect(s.pending).toMatchObject({ kind: "question", side: "axis", question: { ask: "matchUp", defenders: ["demo-interceptor", "demo-interceptor"] } });
    expect(apply(c, s, { type: "Answer", side: "axis", answer: { ask: "matchUp", foe: [0, 0, 0, 0] } }).ok).toBe(false);
    expect(events(apply(c, s, { type: "Answer", side: "axis", answer: { ask: "matchUp", foe: [0, 0, 0, 1] } })).some((e) => e.type === "AirCombat")).toBe(true);
  });
});

describe("offensive patrols and scrambles", () => {
  it("catch a mission flying past, once, and go home (40.27)", () => {
    const c = content(men, [squad("ax-f", "axis", "C0101", "demo-fighter"), squad("cw-b", "commonwealth", "C1010", "demo-bomber")]);
    const r = fly(c, start(c), [{ squadronId: "ax-f", type: "demo-fighter", planes: 6, kind: "capOffensive", target: "C0606" }], [{ squadronId: "cw-b", type: "demo-bomber", planes: 6, kind: "bomb", target: "C0303", targetKind: "units" }]);
    expect(events(r).find((e) => e.type === "Intercepted")).toMatchObject({ hex: "C0606", target: "C0303" });
  });

  it("may stay on the ground and be ready again (40.32)", () => {
    const c = content(men, [squad("ax-f", "axis", "C0101", "demo-fighter"), squad("cw-b", "commonwealth", "C1010", "demo-bomber")]);
    const s = ok(
      fly(c, start(c, 1, true), [{ squadronId: "ax-f", type: "demo-fighter", planes: 6, kind: "scramble", target: "C0101" }], [{ squadronId: "cw-b", type: "demo-bomber", planes: 6, kind: "bomb", target: "C0303", targetKind: "units" }], {
        "axis:scramble": () => ({ ask: "scramble", pick: null }),
      }),
    );
    expect(s.air!.squadrons.find((q) => q.id === "ax-f")!.planes).toEqual([{ type: "demo-fighter", ready: 8, unready: 0 }]);
  });
});

describe("new targets", () => {
  it("mines close a harbor level by level until engineers clear them (41.39, 55.27)", () => {
    const c = content(men, [squad("ax-b", "axis", "C0101", "demo-bomber")]);
    const s = start(c);
    const five = [{ squadronId: "ax-b", type: "demo-bomber", planes: 5, kind: "bomb" as const, target: "C0808", targetKind: "mines" as const }];
    expect(airMissionError(c, s, "axis", five)).toMatch(/six/);
    const before = portCapacity(c, s, "C0808");
    const after = ok(fly(c, s, [{ ...five[0]!, planes: 6 }], []));
    expect(after.logistics!.ports!["C0808"]!.mined).toBe(1);
    expect(portCapacity(c, after, "C0808")).toBeLessThan(before);
    let cleared = false;
    for (let seed = 1; seed < 9 && !cleared; seed++) {
      const d = begin(c, { ...after, rng: { ...(after.rng as object), seed } as never });
      for (let i = 0; i < 6; i++) finishWork(d, "commonwealth", "sweepMines", "C0808");
      cleared = d.s.logistics!.ports!["C0808"]!.mined === 0;
    }
    expect(cleared).toBe(true);
  });

  it("only guns that pierce armor go after tanks, and ports are strafed with a raid (40.65, 40.66)", () => {
    const tanks = { ...infantry("c1", "commonwealth", "C0808"), elements: [{ type: "light-tank", toe: 6 }] };
    const c = content([men[0]!, tanks], [squad("ax-f", "axis", "C0101", "demo-fighter"), squad("ax-x", "axis", "C0101", "buster"), squad("ax-b", "axis", "C0101", "demo-bomber")]);
    const s = start(c);
    const strafe = (squadronId: string, type: string, targetKind: "tanks" | "port") => ({ squadronId, type, planes: 8, kind: "strafe" as const, target: "C0808", targetKind });
    expect(airMissionError(c, s, "axis", [strafe("ax-f", "demo-fighter", "tanks")])).toMatch(/armor/);
    expect(airMissionError(c, s, "axis", [strafe("ax-f", "demo-fighter", "port")])).toMatch(/raid/);
    const raid = { squadronId: "ax-b", type: "demo-bomber", planes: 8, kind: "bomb" as const, target: "C0808", targetKind: "port" as const };
    const r = fly(c, s, [raid, strafe("ax-f", "demo-fighter", "port")], []);
    // 8 bombers with 8 each, and half of 8 times 3 for the fighters.
    expect(events(r).find((e) => e.type === "AirStrike")).toMatchObject({ strength: 76 });
    const hit = [1, 2, 3, 4, 5, 6].some((seed) => ok(fly(c, start(c, seed), [strafe("ax-x", "buster", "tanks")], [])).units["c1"]?.elements[0]!.toe !== 6);
    expect(hit).toBe(true);
  });
});

describe("the boxes off the map (41.8, 36.5)", () => {
  const boxes: Partial<AirSetup> = {
    facilities: [
      { hex: "C0101", kind: "airfield" },
      { hex: "C1010", kind: "airfield" },
      { hex: "FARPORT", kind: "airfield", level: 99, supplied: true, side: "axis", aa: 1, port: "farport", rear: true },
      { hex: "CANAL", kind: "airfield", level: 3, supplied: true, side: "commonwealth", rear: true },
    ],
    offMapDistances: { FARPORT: [{ hex: "C0101", distance: 5 }, { hex: "CANAL", distance: 50 }], CANAL: [{ hex: "C1010", distance: 4 }] },
    reinforcements: [{ turn: 2, side: "axis", nation: "italian", type: "demo-fighter", count: 12 }],
  };
  const c = content(men, [squad("cw-b", "commonwealth", "C1010", "demo-bomber"), squad("ax-f", "axis", "FARPORT", "demo-fighter")], boxes);

  it("have their own distances, and only the port and the planes there are bombed", () => {
    expect(airDistance(c, "FARPORT", "CANAL")).toBe(50);
    expect(airDistance(c, "CANAL", "C1010")).toBe(4);
    const first = start(c);
    const s = first.pending.kind === "airMissions" && first.pending.side === "axis" ? ok(apply(c, first, { type: "AssignAirMissions", side: "axis", missions: [] })) : first;
    const bomb = (targetKind: "port" | "facility" | "units", night = false) => [{ squadronId: "cw-b", type: "demo-bomber", planes: 8, kind: "bomb" as const, target: "FARPORT", targetKind, ...(night ? { night } : {}) }];
    expect(airMissionError(c, s, "commonwealth", bomb("units"))).toMatch(/41.81/);
    expect(airMissionError(c, s, "commonwealth", bomb("facility", true))).toMatch(/41.86/);
    expect(airMissionError(c, s, "commonwealth", bomb("port", true))).toBeNull();
    const after = ok(fly(c, s, [], bomb("facility")));
    expect(after.air!.facilities.find((f) => f.hex === "FARPORT")!.level).toBe(99);
  });

  it("take in new planes, which need a ground unit to come to the map (34.81, 34.82)", () => {
    let s = start(c);
    s = { ...s, clock: { ...s.clock, turn: 2 } };
    const d = begin(c, s);
    airReinforcements(d);
    const late = d.s.air!.squadrons.filter((q) => q.side === "axis");
    expect(late.every((q) => q.hex === "FARPORT")).toBe(true);
    expect(count(d.s as GameState, "axis")).toBe(20);
    const moving = { ...(d.s as GameState), pending: { kind: "movement", side: "axis", movableUnits: [] } } as GameState;
    expect(moveSquadronError(c, moving, "axis", "ax-f", "C0101")).toBeNull();
    const crowded = { ...moving, air: { ...moving.air!, squadrons: [...moving.air!.squadrons, { id: "ax-e", side: "axis", nation: "italian", hex: "C0101", planes: [], pilots: [], returning: [] }] } } as GameState;
    expect(moveSquadronError(c, crowded, "axis", "ax-f", "C0101")).toMatch(/34.82/);
    expect(raiseSquadronError(c, moving, "axis", "italian", "C0101")).toMatch(/rear/);
  });

  it("take no more new Commonwealth planes than they have room for (34.81)", () => {
    const full = content(men, [squad("cw-n", "commonwealth", "CANAL", "demo-interceptor")], {
      ...boxes,
      facilities: boxes.facilities!.map((f) => (f.hex === "CANAL" ? { ...f, level: 1 } : f)),
      reinforcements: [{ turn: 2, side: "commonwealth", nation: "commonwealth", type: "demo-interceptor", count: 12 }],
    });
    const asked = (c2: GameContent) => {
      const s = start(c2, 1, true);
      const d = { ...begin(c2, { ...s, clock: { ...s.clock, turn: 2 } }), asking: { answers: [], next: 0 } };
      try {
        airReinforcements(d);
      } catch (e) {
        return (e as { question?: Question }).question;
      }
      return undefined;
    };
    // One squadron of thirteen fits there, and eight planes are there already.
    const q = asked(full);
    expect(q).toMatchObject({ ask: "newPlanes", limit: { CANAL: 5 } });
    expect(answerError(q!, { ask: "newPlanes", to: ["CANAL"] })).toMatch(/5/);
    expect(asked({ ...full, scenario: { ...full.scenario, air: { ...full.scenario.air!, facilities: boxes.facilities! } } })).toMatchObject({ limit: {} });
  });
});

describe("the enemy at the airfield (35.12, 35.27)", () => {
  const column = { ...infantry("c1", "commonwealth", "C0103"), elements: [{ type: "light-tank", toe: 6 }] };
  const c = content([infantry("a1", "axis", "C0909"), column], [{ ...squad("ax-b", "axis", "C0101", "demo-bomber"), planes: [{ type: "demo-bomber", count: 8, ready: 0 }] }, squad("cw-e", "commonwealth", "C1010", "demo-bomber", 2)], {
    facilities: [{ hex: "C0101", kind: "airfield" }, { hex: "C0501", kind: "strip" }, { hex: "C1010", kind: "airfield" }],
  });
  const drive = (s: GameState, to: string) => apply(c, s, { type: "MoveUnit", side: "commonwealth", unitId: "c1", to });

  it("the ground crews drive off, the planes left behind are captured and fly a Game-Turn later", () => {
    let s = createGame(c, 1, { logistics: true, air: true }).state;
    s = ok(apply(c, s, { type: "ChooseOrder", side: "axis", goFirst: false }));
    while (s.pending.kind === "airMissions") s = ok(apply(c, s, { type: "AssignAirMissions", side: s.pending.side, missions: [] }));
    s = ok(drive(s, "C0102"));
    expect(s.air!.squadrons.find((q) => q.id === "ax-b")!.hex).toBe("C0501");
    expect(s.air!.stranded).toEqual([{ side: "axis", nation: "italian", hex: "C0101", type: "demo-bomber", planes: 8 }]);
    s = ok(drive(s, "C0101"));
    expect(s.air!.stranded).toEqual([]);
    expect(s.air!.captured).toMatchObject([{ side: "commonwealth", planes: 8, turn: 2 }]);
    const d = begin(c, s);
    takeOverPlanes(d);
    expect(count(d.s as GameState, "commonwealth")).toBe(2);
    d.s.clock.turn = 2;
    takeOverPlanes(d);
    expect(count(d.s as GameState, "commonwealth")).toBe(10);
  });
});

describe("parachute troops (42.4)", () => {
  it("jump into open ground near a landmark, keep to their CPA, and not again for twelve Stages", () => {
    const para = { ...infantry("a1", "axis", "C0101"), airborne: true };
    const c = content([para, men[1]!, infantry("a2", "axis", "C0101")], [squad("ax-j", "axis", "C0101", "jumper")], { facilities: [{ hex: "C0101", kind: "airfield" }, { hex: "C0505", kind: "strip" }, { hex: "C1010", kind: "airfield" }] });
    const s = start(c);
    const jump = (unitId: string, target: string, kind: "drop" | "transport" = "drop") => [{ squadronId: "ax-j", type: "jumper", planes: 8, kind, target, unitId }];
    expect(airMissionError(c, s, "axis", jump("a2", "C0504"))).toMatch(/parachute/);
    expect(airMissionError(c, s, "axis", jump("a1", "C0807"))).not.toBeNull();
    expect(airMissionError(c, s, "axis", jump("a1", "C0109"))).toMatch(/42.44/);
    expect(airMissionError(c, s, "axis", jump("a1", "C0505", "transport"))).toMatch(/only to drop/);
    const after = ok(fly(c, s, jump("a1", "C0504"), []));
    expect(after.units["a1"]!.hex).toBe("C0504");
    expect(bombed(after.units["a1"]!)).toBeFalsy();
    const again = { ...after, pending: s.pending, air: { ...after.air!, squadrons: s.air!.squadrons } } as GameState;
    expect(airMissionError(c, { ...again, units: { ...again.units, a1: { ...again.units["a1"]!, hex: "C0101" } } }, "axis", jump("a1", "C0504"))).toMatch(/42.48/);
  });
});

describe("damaged planes and pilots", () => {
  it("wait out their repair, then need refitting (45.62)", () => {
    const c = content(men, [squad("cw-f", "commonwealth", "C1010", "demo-interceptor")]);
    const s = start(c);
    const d = begin(c, { ...s, air: { ...s.air!, squadrons: s.air!.squadrons.map((q) => ({ ...q, planes: [], repairing: [{ type: "demo-interceptor", planes: 2, stages: 2 }] })) } });
    d.s.clock.stage = 2;
    maintainAircraft(d);
    expect(d.s.air!.squadrons[0]!.planes).toEqual([]);
    maintainAircraft(d);
    expect(count(d.s as GameState, "commonwealth")).toBe(2);
    expect(d.s.air!.squadrons[0]!.repairing).toEqual([]);
  });

  it("a pilot who changes squadrons misses a Stage, or three for another type of plane (40.13)", () => {
    const c = content(men, [squad("cw-a", "commonwealth", "C1010", "demo-interceptor", 8, { pilots: [3, 2] }), squad("cw-b", "commonwealth", "C1010", "demo-interceptor"), squad("cw-c", "commonwealth", "C1010", "jabo")]);
    let s = start(c);
    s = ok(apply(c, s, { type: "MovePilot", side: "commonwealth", from: "cw-a", to: "cw-b", rating: 3 }));
    s = ok(apply(c, s, { type: "MovePilot", side: "commonwealth", from: "cw-a", to: "cw-c", rating: 2 }));
    expect(s.air!.squadrons.map((q) => q.returning)).toEqual([[], [{ rating: 3, stages: 1 }], [{ rating: 2, stages: 3 }]]);
    expect(apply(c, s, { type: "MovePilot", side: "commonwealth", from: "cw-a", to: "cw-b", rating: 3 }).ok).toBe(false);
  });
});

it("every topic the air war asks about is known", () => {
  expect(TOPICS).toContain("air");
  expect(typeof maltaRebuild).toBe("function");
});

describe("flak, bombs and reconnaissance as the owner likes", () => {
  const always = (n: number) => ({ columns: [1], rows: [[{ upTo: 66, result: n }]] });
  const withBombs = (c: GameContent, n: number): GameContent => ({ ...c, rules: { ...c.rules, air: { ...c.rules.air!, bombing: { ...c.rules.air!.bombing, units: always(n) } } } });
  const raid = { squadronId: "ax-b", type: "demo-bomber", planes: 8, kind: "bomb" as const, target: "C0808", targetKind: "units" as const };

  it("lets the attacker pin the units he likes, as many as the bombs reach (41.31)", () => {
    const three = ["c1", "c2", "c3"].map((id) => infantry(id, "commonwealth", "C0808"));
    const c = withBombs(content([infantry("a1", "axis", "C0303"), ...three], [squad("ax-b", "axis", "C0101", "demo-bomber")]), 1);
    let asked = 0;
    const pinned = (picks: number[]) => {
      const s = ok(
        fly(c, start(c, 1, true), [raid], [], {
          "axis:choose": (q: { about: string; items: readonly unknown[] }) => {
            expect(q.about).toBe("pins");
            expect(q.items.length).toBe(3);
            asked++;
            return { ask: "choose", picks };
          },
        } as never),
      );
      return Object.values(s.units).filter(bombed).map((u) => u.id);
    };
    expect(pinned([2])).toEqual(["c3"]);
    expect(pinned([])).toEqual([]);
    expect(asked).toBeGreaterThan(1);
    expect(() => pinned([0, 1, 2])).toThrow(/pin/);
  });

  it("pins single battalions of a formation, a tank battalion for two, and never more than the bombs reach (41.31, 41.91)", () => {
    const e = (type: string, group: string) => ({ type, toe: 6, max: 6, group });
    const member = (id: string) => ({ id, name: id, short: id, size: "battalion" as const, assignedTo: null });
    const div: UnitSetup = { ...infantry("c1", "commonwealth", "C0808"), size: "division" };
    const one = withBombs(content([infantry("a1", "axis", "C0303"), div], [squad("ax-b", "axis", "C0101", "demo-bomber")]), 1);
    const c: GameContent = { ...one, elementTypes: { ...one.elementTypes, panzer: { ...one.elementTypes["rifles"]!, id: "panzer", name: "Panzer", kind: "tank" as const, armor: 3 } } };
    const formed = (s: GameState): GameState => ({ ...s, units: { ...s.units, c1: { ...s.units["c1"]!, members: ["m1", "m2", "m3"].map(member), elements: [e("rifles", "m1"), e("rifles", "m2"), e("panzer", "m3")] } } });
    const run = (n: number, picks?: number[]) => {
      let worths: number[] = [];
      const s = ok(
        fly(withBombs(c, n), formed(start(c, 1, true)), [raid], [], {
          "axis:choose": (q: { items: readonly { worth: number }[]; suggested: Answer }) => {
            worths = q.items.map((x) => x.worth);
            return picks ? { ask: "choose", picks } : q.suggested;
          },
        } as never),
      );
      return { worths, u: s.units["c1"]!, pinned: s.units["c1"]!.elements.map((x) => !!x.airPinned) };
    };
    const r = run(1);
    expect(r.worths).toEqual([2, 1, 1]);
    expect(r.pinned).toEqual([true, false, false]);
    // The others still fight; the formation as a whole goes no faster than the pinned battalion.
    expect(assaultError(c, r.u)).toBeNull();
    expect(bombed(r.u)).toBe(true);
    expect(() => run(1, [0])).toThrow(/pin/);
    expect(run(2, [0]).pinned).toEqual([false, false, true]);
    expect(assaultError(c, run(4).u)).toContain("41.91");
  });

  it("lets the owner of the guns hold his fire and save the ammunition (46.27)", () => {
    const guns: UnitSetup = { id: "c1", name: "c1", side: "commonwealth", size: "battalion", hex: "C0808", morale: 1, elements: [{ type: "flak", toe: 6 }] };
    const bare = content([infantry("a1", "axis", "C0303"), guns], [squad("ax-b", "axis", "C0101", "demo-bomber")]);
    const c: GameContent = { ...bare, elementTypes: { ...bare.elementTypes, flak: { ...bare.elementTypes["rifles"]!, id: "flak", name: "Flak", kind: "antiaircraft" as const, aa: 2 } }, scenario: { ...bare.scenario, logistics: { ...bare.scenario.logistics!, dumps: [...bare.scenario.logistics!.dumps, { side: "commonwealth" as const, hex: "C0808", ...full }] } } };
    const shots = (picks: number[]) => {
      const s = start(c, 1, true);
      let fired = 0;
      let state = s;
      for (let guard = 0; guard < 20; guard++) {
        const p = state.pending;
        let r: Result;
        if (p.kind === "airMissions") r = apply(c, state, { type: "AssignAirMissions", side: p.side, missions: p.side === "axis" ? [raid] : [] });
        else if (p.kind === "question") r = apply(c, state, { type: "Answer", side: p.side, answer: p.question.ask === "choose" && p.question.about === "flak" ? { ask: "choose", picks } : p.question.suggested });
        else break;
        fired += events(r).filter((e) => e.type === "Flak").length;
        state = ok(r);
      }
      return fired;
    };
    expect(shots([0])).toBe(1);
    expect(shots([])).toBe(0);
  });
});

describe("one class of planes to a squadron (35.21, 35.28)", () => {
  const c = content(men, [squad("ax-f", "axis", "C0101", "demo-fighter")]);
  const sq = (nation: string, ...types: string[]) => ({ nation, planes: types.map((type) => ({ type, ready: 1, unready: 0 })) });

  it("tells fighters, bombers and transports apart; fighter-bombers belong to none", () => {
    expect(planeClass(c, "demo-fighter")).toBe("fighter");
    expect(planeClass(c, "demo-bomber")).toBe("bomber");
    expect(planeClass(c, "jumper")).toBe("transport");
    expect(planeClass(c, "jabo")).toBeNull();
    expect(planeClass(c, "jabo/bombs")).toBeNull();
  });

  it("lets no transports in with bombers, nor bombers in with fighters, but fighter-bombers anywhere", () => {
    expect(joinsSquadron(c, sq("italian", "demo-bomber"), "jumper")).toBe(false);
    expect(joinsSquadron(c, sq("italian", "jumper"), "demo-bomber")).toBe(false);
    expect(joinsSquadron(c, sq("italian", "demo-fighter"), "demo-bomber")).toBe(false);
    expect(joinsSquadron(c, sq("italian", "demo-fighter"), "jabo")).toBe(true);
    expect(joinsSquadron(c, sq("italian", "jabo"), "demo-bomber")).toBe(true);
    expect(joinsSquadron(c, sq("italian"), "jumper")).toBe(true);
  });

  it("never mixes Italian and German planes: an Italian squadron may fly German ones, but then only those (35.28)", () => {
    const c2 = {
      ...c,
      rules: { ...c.rules, air: { ...c.rules.air!, aircraft: { ...c.rules.air!.aircraft, "it-b": { ...c.rules.air!.aircraft["demo-bomber"]!, id: "it-b", nation: "italian" }, "de-b": { ...c.rules.air!.aircraft["demo-bomber"]!, id: "de-b", nation: "german" }, "cw-b": { ...c.rules.air!.aircraft["demo-bomber"]!, id: "cw-b", nation: "commonwealth" } } } },
    } as GameContent;
    expect(joinsSquadron(c2, sq("italian"), "de-b")).toBe(true);
    expect(joinsSquadron(c2, sq("italian", "de-b"), "de-b")).toBe(true);
    expect(joinsSquadron(c2, sq("italian", "it-b"), "de-b")).toBe(false);
    expect(joinsSquadron(c2, sq("italian", "de-b"), "it-b")).toBe(false);
    expect(joinsSquadron(c2, sq("german"), "it-b")).toBe(false);
    expect(joinsSquadron(c2, sq("german", "de-b"), "de-b")).toBe(true);
    // An entry with nothing left in it does not count.
    expect(joinsSquadron(c2, { nation: "italian", planes: [{ type: "it-b", ready: 0, unready: 0 }] }, "de-b")).toBe(true);
    // Captured Commonwealth planes may join either.
    expect(joinsSquadron(c2, sq("german", "de-b"), "cw-b")).toBe(true);
    expect(joinsSquadron(c2, sq("italian", "it-b"), "cw-b")).toBe(true);
  });
});
