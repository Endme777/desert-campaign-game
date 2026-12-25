import { describe, expect, it } from "vitest";
import type { AirSetup, Command, GameContent, GameState } from "../src/index.js";
import { aaPlaces, apply, createGame, maltaLayoutError, moveSquadronError, placesAt, viewFor } from "../src/index.js";
import { rebaseBombers } from "../src/air.js";
import { begin } from "../src/draft.js";
import { maltaRebuild } from "../src/malta.js";
import { infantry, testContent } from "./fixture.js";

function ok(r: ReturnType<typeof apply>) {
  if (!r.ok) throw new Error(r.error);
  return r;
}
const full = { ammo: 500, fuel: 500, stores: 500, water: 500 };
const FIELDS = [
  { id: "a", name: "First Field", kind: "airfield" as const, level: 3 },
  { id: "b", name: "Second Field", kind: "airfield" as const, level: 2 },
  { id: "w", name: "Seaplane Basin", kind: "basin" as const, level: 0 },
];
const bombers = (id: string, hex: string, count = 8, nation: "italian" | "german" = "italian"): AirSetup["squadrons"][number] => ({ id, side: "axis", nation, hex, planes: [{ type: "demo-bomber", count, ready: count }] });
const fighters = (id: string, count = 6): AirSetup["squadrons"][number] => ({ id, side: "commonwealth", nation: "commonwealth", hex: "ISLAND", planes: [{ type: "demo-interceptor", count, ready: count }], pilots: [2] });

function content(squadrons: AirSetup["squadrons"], extra: Partial<AirSetup> = {}): GameContent {
  const c = testContent([infantry("a1", "axis", "C0303"), infantry("c1", "commonwealth", "C0808")]);
  const cell = { actual: 100, strategic: 100 };
  return {
    ...c,
    rules: { ...c.rules, weather: undefined },
    scenario: {
      ...c.scenario,
      lastTurn: 3,
      logistics: { dumps: [{ side: "axis", hex: "C0101", ...full }, { side: "commonwealth", hex: "C1010", ...full }], convoys: [] },
      air: {
        facilities: [
          { hex: "C0101", kind: "airfield" },
          { hex: "C1010", kind: "airfield" },
          { hex: "BOX", kind: "airfield", level: 30, supplied: true, side: "axis" },
          { hex: "CRETE", kind: "airfield", level: 30, supplied: true, side: "axis" },
          { hex: "ISLAND", kind: "airfield", level: 5, supplied: true, side: "commonwealth", fields: FIELDS },
        ],
        squadrons,
        offMapDistances: { ISLAND: [{ hex: "C0101", distance: 1 }], BOX: [{ hex: "C0101", distance: 1 }] },
        malta: { malta: "ISLAND", from: ["BOX"], aa: 10, harbor: "w", buildFrom: 2, uses: [null, 1, 0, 0], construction: [1, 1, 1, 1, 1, 1], table: Array.from({ length: 11 }, () => [cell, cell, null, null]) },
        ...extra,
      },
    },
  };
}
const game = (c: GameContent, seed = 3, asks = false): GameState => {
  const s = createGame(c, seed, { logistics: true, air: true }).state;
  return asks ? { ...s, asks: { axis: ["air"], commonwealth: ["air"] } } : s;
};
const base = (s: GameState) => s.air!.facilities.find((f) => f.hex === "ISLAND")!;

describe("Malta's air facilities (44.1)", () => {
  it("each have their own capacity; squadrons go where there is room, or where they are put", () => {
    const c = content(["m1", "m2", "m3"].map((id) => fighters(id, 1)));
    const s = game(c);
    expect(base(s)).toMatchObject({ level: 5, max: base(s).fields!.reduce((n, f) => n + f.max, 0) });
    const at = placesAt(c, base(s), s.air!.squadrons);
    expect([...at.values()].sort()).toEqual(["a", "a", "b"]);
    expect([...placesAt(c, base(s), s.air!.squadrons.map((x) => (x.id === "m1" ? { ...x, field: "b" } : x)))].find(([id]) => id === "m1")![1]).toBe("b");
  });

  it("spreads the guns by capacity, and keeps the owner's own spread; the other side sees neither", () => {
    const c = content([fighters("m1")]);
    const s = game(c);
    expect(aaPlaces(s, base(s))).toEqual({ a: 6, b: 4, w: 0 });
    const p = { ...s, pending: { kind: "movement", side: "commonwealth" } } as GameState;
    const cmd: Command = { type: "LayOutMalta", side: "commonwealth", to: { aa: { a: 1, b: 7, w: 2 }, squadrons: { m1: "b" }, levels: { a: 1, b: 4, w: 0 } } };
    const r = ok(apply(c, p, cmd)).state;
    expect(aaPlaces(r, base(r))).toEqual({ a: 1, b: 7, w: 2 });
    expect(base(r).fields!.map((f) => f.level)).toEqual([1, 4, 0]);
    expect(viewFor(r, "axis").state.air!.maltaAaAt).toBeUndefined();
    expect(viewFor(r, "axis").state.air!.squadrons.find((x) => x.id === "m1")!.field).toBeUndefined();
    expect(maltaLayoutError(c, p, "commonwealth", { aa: { a: 1 } })).toMatch(/10/);
    expect(maltaLayoutError(c, p, "commonwealth", { squadrons: { m1: "w" } })).toMatch(/34\.4/);
    expect(maltaLayoutError(c, p, "commonwealth", { levels: { a: 1 } })).toMatch(/5/);
    expect(maltaLayoutError(c, p, "axis", {})).not.toBeNull();
    // Once play has moved on the capacity stays as it is.
    expect(maltaLayoutError(c, { ...p, clock: { ...p.clock, turn: 2 } }, "commonwealth", { levels: { a: 1, b: 4 } })).not.toBeNull();
  });

  it("are built up with a die each, and not before the date the scenario gives", () => {
    const run = (turn: number) => {
      const c = content([]);
      const s = game(c);
      const d = begin(c, { ...s, clock: { ...s.clock, turn } });
      maltaRebuild(d);
      return { n: d.events.filter((e) => e.type === "MaltaRebuilt").length, level: base(d.s as GameState).level };
    };
    expect(run(2)).toEqual({ n: 3, level: 8 });
    expect(run(1)).toEqual({ n: 0, level: 5 });
  });
});

describe("raids on Malta planned by the Axis (44.24-44.29)", () => {
  const plan = (c: GameContent, s: GameState) => ok(apply(c, s, { type: "PlanMaltaRaid", side: "axis", level: 2 })).state;
  const question = (s: GameState) => {
    const q = s.pending.kind === "question" ? s.pending.question : null;
    if (q?.ask !== "maltaRaid") throw new Error(`no raid question: ${s.pending.kind}`);
    return q;
  };

  it("offers the planes in Italy, those outside play and those in Africa within reach, with its limits", () => {
    const c = content([bombers("it", "BOX", 4), bombers("af", "C0101", 8), fighters("m1", 1)]);
    const s = plan(c, game(c, 3, true));
    const q = question(s);
    expect(q.rows.map((r) => [r.from, r.max])).toEqual([["base", 4], ["outside", 4], ["af", 8]]);
    expect(q.limits["demo-bomber"]).toBe(8);
    expect(q.suggested.groups.every((g) => q.rows[g.row]!.from !== "af")).toBe(true);
    const send = (groups: { row: number; planes: number; role: "bomb" | "flak" | "strafe" | "escort"; field: string }[]) => apply(c, s, { type: "Answer", side: "axis", answer: { ask: "maltaRaid", groups } });
    expect(send([{ row: 0, planes: 5, role: "bomb", field: "a" }]).ok).toBe(false);
    expect(send([{ row: 0, planes: 4, role: "escort", field: "a" }]).ok).toBe(false);
    expect(send([{ row: 0, planes: 4, role: "bomb", field: "nowhere" }]).ok).toBe(false);
    // Called off: the level is used up all the same.
    const off = ok(send([]));
    expect(off.state.air!.maltaUses).toEqual([0, 1, 0, 0]);
  });

  it("hits only the facility it goes for, and the planes on it", () => {
    for (let seed = 1; seed < 40; seed++) {
      const c = content([bombers("it", "BOX", 40), fighters("m1", 0)]);
      const s = plan(c, game(c, seed, true));
      let r = ok(apply(c, s, { type: "Answer", side: "axis", answer: { ask: "maltaRaid", groups: [{ row: 0, planes: 40, role: "bomb", field: "b" }] } }));
      for (let p = r.state.pending; p.kind === "question"; p = r.state.pending) r = ok(apply(c, r.state, { type: "Answer", side: p.side, answer: p.question.suggested }));
      const e = r.events.find((x) => x.type === "MaltaRaid");
      if (e?.type !== "MaltaRaid" || e.levelsLost === 0) continue;
      const f = base(r.state).fields!;
      expect(f[0]!.level).toBe(3);
      expect(f[1]!.level).toBe(2 - e.levelsLost);
      expect(base(r.state).level).toBe(5 - e.levelsLost);
      expect(e.at).toEqual(["Second Field"]);
      // Only the guns at that field fire.
      expect(r.events.find((x) => x.type === "Flak")).toMatchObject({ points: 4 });
      return;
    }
    throw new Error("never hit");
  });

  it("asks the defender how many fighters go up", () => {
    const c = content([bombers("it", "BOX", 8), fighters("m1", 4)]);
    const s = plan(c, game(c, 3, true));
    const r = ok(apply(c, s, { type: "Answer", side: "axis", answer: question(s).suggested })).state;
    const q = r.pending.kind === "question" ? r.pending.question : null;
    expect(q).toMatchObject({ ask: "pick", about: "maltaDefence" });
    const none = q!.ask === "pick" ? q!.options.findIndex((o) => o.n === 0) : -1;
    const t = ok(apply(c, r, { type: "Answer", side: "commonwealth", answer: { ask: "pick", pick: none } }));
    expect(t.events.some((e) => e.type === "AirCombat")).toBe(false);
  });
});

describe("German bombers that stay in the Mediterranean (43.11-43.13)", () => {
  const basing: AirSetup["basing"] = [{ nation: "german", types: ["demo-bomber"], share: 0.75, bases: ["BOX", "CRETE"], name: "the boxes" }];
  const four = ["g1", "g2", "g3", "g4"].map((id) => bombers(id, "BOX", 4, "german"));
  it("lets no more than the share leave", () => {
    const c = content(four, { basing });
    const s = { ...game(c), pending: { kind: "movement", side: "axis" } } as GameState;
    expect(moveSquadronError(c, s, "axis", "g1", "C0101")).toBeNull();
    const gone = ok(apply(c, s, { type: "MoveSquadron", side: "axis", squadronId: "g1", to: "C0101" })).state;
    expect(moveSquadronError(c, gone, "axis", "g2", "C0101")).toMatch(/75%/);
  });
  it("sends whole squadrons to the base that must have them", () => {
    const c = content(four, { basing: [{ nation: "german", share: 0.5, bases: ["CRETE"], name: "Crete", sends: true }] });
    const d = begin(c, game(c));
    rebaseBombers(d);
    expect(d.s.air!.squadrons.filter((x) => x.hex === "CRETE").map((x) => x.id)).toEqual(["g1", "g2"]);
  });
});
