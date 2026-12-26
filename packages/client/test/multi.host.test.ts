import { describe, expect, test } from "vitest";
import type { Command, GameState, Side } from "@desert/engine";
import { airAvailable, createGame, logisticsAvailable, TOPICS } from "@desert/engine";
import { availableContent } from "@desert/content";
import { createAi, DEFAULT_AI_SETTINGS } from "@desert/ai";
import type { SavedTable } from "../src/multi/host";
import { Host, shownTo } from "../src/multi/host";
import type { ToGuest, ToHost, Step, RoomInfo, TableSetup } from "../src/multi/protocol";
import { PROTOCOL, readToHost } from "../src/multi/protocol";
import type { Role } from "../src/multi/roles";
import { mayAct, ORDER_TYPES, ROLES, rolesFor, whoseDecision } from "../src/multi/roles";

const content = availableContent.find((c) => c.id === "italian-advance-1940")!;
const setup: TableSetup = { contentId: content.id, source: content.source, logistics: false, air: false, optional: {}, setUp: false };
const token = (name: string) => name.padEnd(16, "-");

/** A table whose waiting work is done when the test says so. */
function table(from: TableSetup | SavedTable = setup) {
  const work: (() => void)[] = [];
  const host = new Host({ content: (s) => availableContent.find((c) => c.id === s.contentId) ?? null, ai: DEFAULT_AI_SETTINGS, owner: token("host"), soon: (f) => work.push(f), seed: () => 7 }, from);
  return { host, run: (most = Infinity) => { for (let i = 0; i < most && work.length > 0; i++) work.shift()!(); }, work };
}

function guest(host: Host, name: string, seq?: number) {
  const got: ToGuest[] = [];
  let closed = false;
  // What crosses the wire is JSON: anything that would not survive it shows here.
  const line = host.connect({ send: (m) => got.push(JSON.parse(JSON.stringify(m)) as ToGuest), close: () => (closed = true) });
  const send = (m: ToHost) => line.receive(JSON.parse(JSON.stringify(m)));
  send({ type: "hello", version: PROTOCOL, token: token(name), name, ...(seq === undefined ? {} : { seq }) });
  let n = 0;
  return {
    got,
    line,
    send,
    closed: () => closed,
    sit: (side: Side | null, ...roles: Role[]) => send({ type: "sit", side, roles }),
    step: () => (got.filter((m) => m.type === "step").at(-1) as { step: Step } | undefined)?.step,
    steps: () => got.flatMap((m) => (m.type === "step" ? [m.step] : [])),
    room: () => (got.filter((m) => m.type === "room").at(-1) as { room: RoomInfo }).room,
    me: () => (got.find((m) => m.type === "welcome") as { you: string }).you,
    /** Gives an order as this player's screen would, and returns why it was refused, or null. */
    order(cmd: Command, on?: number): string | null {
      send({ type: "order", n: ++n, on: on ?? this.step()!.on, cmd });
      return (got.at(-1) as { error: string | null }).error;
    },
  };
}
type Guest = ReturnType<typeof guest>;

/** The computer's judgement, on what this player sees. */
function player(g: Guest, side: Side) {
  const ai = createAi(side, DEFAULT_AI_SETTINGS, content);
  return () => {
    for (let i = 0; i < 12; i++) {
      const state = g.step()!.state;
      const cmd = ai.decide({ side, state });
      if (!cmd) throw new Error(`no answer to ${state.pending.kind}`);
      const err = g.order(cmd);
      if (err === null) return;
      ai.rejected?.(cmd, err);
    }
    if (g.order({ type: "EndMovement", side }) !== null) throw new Error("stuck");
  };
}

describe("a game over the wire", () => {
  test.each([[false], [true]])("two players, each seeing only their side's view, play a scenario to its end (all rules: %s)", (all) => {
    const { host } = table({ ...setup, logistics: all && logisticsAvailable(content), air: all && airAvailable(content, true) });
    const a = guest(host, "host");
    const b = guest(host, "Ben");
    a.sit("axis", ...ROLES);
    b.sit("commonwealth", ...ROLES);
    expect(host.start()).toBeNull();
    const play = { axis: player(a, "axis"), commonwealth: player(b, "commonwealth") };
    let commands = 0;
    const most = all ? 400 : 20_000;
    for (; commands < most; commands++) {
      const p = a.step()!.state.pending;
      expect(b.step()!.state.pending.kind).toBe(p.kind);
      if (p.kind === "gameOver") break;
      play[p.side]();
    }
    if (!all) expect(a.step()!.state.pending.kind).toBe("gameOver");
    expect(commands).toBeGreaterThan(100);
    for (const g of [a, b]) for (const s of g.steps()) expect(s.state.resume).toBeUndefined();
  }, 240_000);

  test("the computer plays the side nobody took, and hands it over to a player who joins", () => {
    const { host, run } = table();
    const a = guest(host, "host");
    a.sit("axis", ...ROLES);
    host.start();
    const play = player(a, "axis");
    for (let i = 0; i < 60 && a.steps().every((s) => s.side !== "commonwealth" || s.by !== null); i++) {
      run();
      play();
    }
    run();
    expect(a.steps().some((s) => s.side === "commonwealth" && s.by === null)).toBe(true);
    const b = guest(host, "Ben");
    expect(b.step()).toBeUndefined();
    b.sit("commonwealth", "chief");
    expect(b.step()!.state.seenBy).toBe("commonwealth");
    for (let i = 0; i < 300 && (a.step()!.state.pending as { side?: Side }).side !== "commonwealth"; i++) play();
    const before = a.steps().length;
    run();
    expect(a.steps().length).toBe(before);
  }, 60_000);
});

/** A game under way, the players seated as given; the first is the host. */
function started(seats: readonly (readonly [string, Side, ...Role[]])[]) {
  const t = table();
  const players = seats.map(([name, side, ...roles]) => {
    const g = guest(t.host, name);
    g.sit(side, ...roles);
    return g;
  });
  expect(t.host.start()).toBeNull();
  return { ...t, players };
}

/** Plays on with the computer's judgement until the side has this decision to take. */
function until(players: Partial<Record<Side, Guest>>, side: Side, kind: string) {
  const play = Object.fromEntries(Object.entries(players).map(([s, g]) => [s, player(g, s as Side)]));
  for (let i = 0; i < 2000; i++) {
    const p = Object.values(players)[0]!.step()!.state.pending;
    if (p.kind === "gameOver") break;
    if (p.kind === kind && p.side === side) return;
    play[p.side]!();
  }
  throw new Error(`never came to ${kind}`);
}

describe("roles", () => {
  test("orders go to the role they belong to; the chief may give any", () => {
    const { players } = started([["host", "axis", "chief"], ["Fay", "axis", "front"], ["Ari", "axis", "air", "logistics"], ["Ben", "commonwealth", ...ROLES]]);
    const [chief, front, air, ben] = players as [Guest, Guest, Guest, Guest];
    until({ axis: chief, commonwealth: ben }, "axis", "movement");
    const unit = Object.values(front.step()!.state.units).find((u) => u.side === "axis")!;
    expect(air.order({ type: "SetReserve", side: "axis", unitId: unit.id, reserve: true })).toMatch(/Front-Line Commander or the Rear Area Commander/);
    expect(front.order({ type: "SetReserve", side: "axis", unitId: unit.id, reserve: true }) ?? "").not.toMatch(/to order/);
    // Nobody is the Rear Area Commander: that falls to the chief, not to the others.
    expect(front.order({ type: "OrderPrisoners", side: "axis", prisonersId: "none" })).toMatch(/Rear Area Commander/);
    expect(chief.order({ type: "OrderPrisoners", side: "axis", prisonersId: "none" }) ?? "").not.toMatch(/to order/);
    expect(ben.order({ type: "EndMovement", side: "axis" })).toBe("That is not your side");
  }, 60_000);

  test("nobody but the chief ends a phase while a teammate is still busy", () => {
    const { players } = started([["host", "axis", "chief"], ["Fay", "axis", "front"], ["Rea", "axis", "rear"], ["Ben", "commonwealth", ...ROLES]]);
    const [chief, front, rear, ben] = players as [Guest, Guest, Guest, Guest];
    until({ axis: chief, commonwealth: ben }, "axis", "movement");
    rear.send({ type: "busy", busy: true });
    expect(front.order({ type: "EndMovement", side: "axis" })).toMatch(/Rea is still busy/);
    expect(chief.order({ type: "EndMovement", side: "axis" })).toBeNull();
    expect(chief.room().players.every((p) => !p.busy)).toBe(true);
  }, 60_000);

  test("an order that settles a decision counts only for the one on the screen", () => {
    const { players } = started([["host", "axis", ...ROLES], ["Ben", "commonwealth", ...ROLES]]);
    const [a, b] = players as [Guest, Guest];
    until({ axis: a, commonwealth: b }, "axis", "movement");
    const { on } = a.step()!;
    expect(a.order({ type: "EndPhase", side: "axis" })).toBeNull();
    expect(a.order({ type: "EndPhase", side: "axis" }, on)).toMatch(/moved on/);
  }, 60_000);

  test("a missing player does not hold the side up", () => {
    const seats = [{ id: "1", side: "axis" as const, roles: ["front"] as const, here: true }, { id: "2", side: "axis" as const, roles: ["air"] as const, here: false }];
    expect(mayAct(seats, "1", ["air"])).toBe(true);
    expect(mayAct(seats.map((s) => ({ ...s, here: true })), "1", ["air"])).toBe(false);
    expect(whoseDecision(seats, "axis", { kind: "airMissions", side: "axis", squadrons: [] })).toEqual(["1"]);
  });

  test("raiders on the march belong to the chief", () => {
    const units = { r: { raider: true }, u: { raider: false } } as unknown as GameState["units"];
    const pending = { kind: "movement", side: "axis", movableUnits: [] } as const;
    expect(rolesFor({ type: "MoveUnit", side: "axis", unitId: "r", to: "C0101" }, { units, pending })).toEqual(["chief"]);
    expect(rolesFor({ type: "MoveUnit", side: "axis", unitId: "u", to: "C0101" }, { units, pending })).toEqual(["front", "rear"]);
  });

  test("two players cannot hold the same role, and nobody changes sides once the game runs", () => {
    const { players } = started([["host", "axis", ...ROLES], ["Ben", "commonwealth", "chief"], ["Cat", "commonwealth", "chief", "air"]]);
    const [, ben, cat] = players as [Guest, Guest, Guest];
    expect(cat.room().players.find((p) => p.name === "Cat")!.roles).toEqual(["air"]);
    cat.sit("axis", "air");
    expect(cat.room().players.find((p) => p.name === "Cat")!.side).toBe("commonwealth");
    ben.line.lost();
    cat.sit("commonwealth", "air", "chief");
    expect(cat.room().players.map((p) => p.roles.length)).toEqual([5, 0, 2]);
  });
});

describe("secrets", () => {
  test("what the enemy keeps to himself never leaves the host", () => {
    for (const c of availableContent.filter((x) => ["italian-campaign-1940", "el-alamein-1942"].includes(x.id))) {
      const { state } = createGame(c, 3, { logistics: true, air: true });
      const secret = structuredClone(state) as unknown as {
        units: Record<string, { side: Side; cohesion: number; cpSpent: number; log?: unknown }>;
        logistics: { dumps: { side: Side; ammo: number }[]; convoys: { side: Side; cargo: { fuel: number } }[] };
        air: { squadrons: { side: Side; planes: unknown[]; pilots: unknown[] }[] };
        asks: unknown;
        rng: { s: number };
      };
      for (const u of Object.values(secret.units)) if (u.side === "axis") Object.assign(u, { cohesion: -7, cpSpent: 3, log: { changed: true } });
      for (const d of secret.logistics.dumps) if (d.side === "axis") d.ammo += 1000;
      for (const v of secret.logistics.convoys) if (v.side === "axis") v.cargo.fuel += 5;
      for (const s of secret.air.squadrons) if (s.side === "axis") Object.assign(s, { planes: [], pilots: [] });
      Object.assign(secret.logistics, { navalPlans: [{ turn: 2, tons: 900, sailed: false }], atSea: [{ lane: 1, port: "tripoli", cargo: { ammo: 1, fuel: 1, stores: 1, water: 0 } }], rear: { tripoli: { ammo: 1, fuel: 2, stores: 3, water: 4 } } });
      secret.asks = { axis: TOPICS };
      secret.rng.s = 99;
      expect(shownTo(c, secret as unknown as GameState, "commonwealth")).toEqual(shownTo(c, state, "commonwealth"));
      expect(JSON.stringify(shownTo(c, secret as unknown as GameState, "axis"))).not.toBe(JSON.stringify(shownTo(c, state, "axis")));
    }
  }, 60_000);

  test("team talk stays in the team, also for those who come later", () => {
    const { host, players } = started([["host", "axis", "chief"], ["Fay", "axis", "front"], ["Ben", "commonwealth", ...ROLES]]);
    const [a, fay, ben] = players as [Guest, Guest, Guest];
    a.send({ type: "chat", to: "side", text: "Attack at dawn" });
    a.send({ type: "chat", to: "all", text: "Hello" });
    const heard = (g: Guest) => g.got.flatMap((m) => (m.type === "chat" ? [m.line.text] : []));
    expect(heard(fay)).toEqual(["Attack at dawn", "Hello"]);
    expect(heard(ben)).toEqual(["Hello"]);
    const late = guest(host, "Late");
    expect((late.got[0] as { chat: { text: string }[] }).chat.map((c) => c.text)).toEqual(["Hello"]);
  });
});

describe("coming back", () => {
  test("a player who was away hears what happened meanwhile, once", () => {
    const { host, players } = started([["host", "axis", ...ROLES], ["Ben", "commonwealth", ...ROLES]]);
    const [a, b] = players as [Guest, Guest];
    until({ axis: a, commonwealth: b }, "axis", "movement");
    const seen = b.step()!.seq;
    b.line.lost();
    expect(a.room().players.find((p) => p.name === "Ben")!.here).toBe(false);
    a.order({ type: "EndMovement", side: "axis" });
    const back = guest(host, "Ben", seen);
    expect(back.me()).toBe(b.me());
    expect(back.steps()).toHaveLength(1);
    expect(back.got.find((m) => m.type === "step")).not.toHaveProperty("fresh");
    expect(back.step()!.events.length).toBeGreaterThan(0);
    expect(back.step()!.events).toEqual(back.step()!.events.filter((e) => !b.steps().some((s) => s.events.includes(e))));
  }, 60_000);

  test("a saved game goes on with another host, everybody in their seats", () => {
    const { host, players } = started([["host", "axis", ...ROLES], ["Ben", "commonwealth", ...ROLES]]);
    const [a, b] = players as [Guest, Guest];
    until({ axis: a, commonwealth: b }, "commonwealth", "movement");
    const save = JSON.parse(JSON.stringify(host.save())) as SavedTable;
    const next = table(save);
    const b2 = guest(next.host, "Ben", b.step()!.seq);
    expect(b2.me()).toBe(b.me());
    expect(b2.got.find((m) => m.type === "step")).toHaveProperty("fresh", true);
    expect(b2.step()!.state).toEqual(b.step()!.state);
    expect(b2.order({ type: "EndPhase", side: "commonwealth" })).toBeNull();
  }, 60_000);
});

describe("messages from elsewhere", () => {
  test("nonsense is dropped, and an order that breaks the engine is refused", () => {
    for (const bad of [null, 3, "x", [], {}, { type: "order" }, { type: "order", n: 1, on: 0, cmd: { type: "Cheat", side: "axis" } }, { type: "sit", side: "both", roles: [] }, { type: "sit", side: "axis", roles: ["king"] }, { type: "hello", version: 1, token: "short", name: "x" }]) expect(readToHost(bad)).toBeNull();
    let deep: unknown = 1;
    for (let i = 0; i < 12; i++) deep = [deep];
    expect(readToHost({ type: "order", n: 1, on: 0, cmd: { type: "MoveUnit", side: "axis", unitId: deep } })).toBeNull();
    const { host, players } = started([["host", "axis", ...ROLES], ["Ben", "commonwealth", ...ROLES]]);
    const [a, b] = players as [Guest, Guest];
    until({ axis: a, commonwealth: b }, "axis", "movement");
    const before = host.save()!.state;
    for (const type of ORDER_TYPES.filter((t) => !["EndMovement", "EndPhase", "SetAsks"].includes(t))) expect(a.order({ type, side: "axis" } as unknown as Command), type).not.toBeNull();
    expect(host.save()!.state).toBe(before);
  }, 60_000);

  test("an old copy of the game is told to load the page again", () => {
    const { host } = table();
    const got: ToGuest[] = [];
    host.connect({ send: (m) => got.push(m), close: () => {} }).receive({ type: "hello", version: PROTOCOL + 1, token: token("x"), name: "x" });
    expect(got).toEqual([expect.objectContaining({ type: "refused" })]);
  });
});
