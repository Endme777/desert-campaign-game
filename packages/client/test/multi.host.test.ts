import { describe, expect, test } from "vitest";
import type { Command, GameState, Side } from "@desert/engine";
import { createGame, TOPICS } from "@desert/engine";
import { availableContent } from "@desert/content";
import type { SavedTable } from "../src/multi/host";
import { shownTo } from "../src/multi/host";
import { parseTableFile, tableFileText } from "../src/multi/keep";
import type { ToGuest } from "../src/multi/protocol";
import { PROTOCOL, readToHost } from "../src/multi/protocol";
import { mayAct, ORDER_TYPES, ROLES, rolesFor, whoseDecision } from "../src/multi/roles";
import { Table } from "../src/multi/table";
import type { Guest } from "./multi.helper";
import { guest, started, table, token, until } from "./multi.helper";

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
      Object.assign(secret.logistics, { navalPlans: [{ turn: 2, tons: 900, sailed: false }], atSea: [{ lane: 1, port: "tripoli", cargo: { ammo: 1, fuel: 1, stores: 1, water: 0 } }], rear: Object.fromEntries(Object.keys(state.logistics!.rear!).map((id) => [id, { ammo: 1, fuel: 2, stores: 3, water: 4 }])) });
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
    const file = tableFileText({ code: "ABCDEF", savedAt: "2026-12-26T00:00:00Z", scenarioName: "x", table: host.save()! });
    const save: SavedTable = parseTableFile(file).table;
    const next = table(save);
    const b2 = guest(next.host, "Ben", b.step()!.seq);
    expect(b2.me()).toBe(b.me());
    expect(b2.got.find((m) => m.type === "step")).toHaveProperty("fresh", true);
    expect(b2.step()!.state).toEqual(b.step()!.state);
    expect(b2.order({ type: "EndPhase", side: "commonwealth" })).toBeNull();
  }, 60_000);
});

describe("a player's own browser", () => {
  test("keeps the seat over a lost connection, and gives up orders under way", async () => {
    const { host, players } = started([["host", "axis", ...ROLES]]);
    const mine = new Table(token("Ben"), "Ben");
    const sit = () => {
      let there: ReturnType<Table["attach"]> | null = null;
      const early: ToGuest[] = [];
      const line = host.connect({ send: (m) => (there ? there.receive(m) : early.push(m)), close: () => there?.lost() });
      there = mine.attach((m) => line.receive(m));
      for (const m of early) there.receive(m);
      return { lost: () => { line.lost(); there!.lost(); } };
    };
    const first = sit();
    mine.sit("commonwealth", ROLES);
    const { game, you } = mine.now();
    expect(game!.start.state.seenBy).toBe("commonwealth");
    first.lost();
    expect(mine.now().status).toBe("lost");
    expect(await mine.order({ type: "EndPhase", side: "commonwealth" }, 0)).toMatch(/no connection/);
    const steps: number[] = [];
    mine.listen((s) => steps.push(s.seq));
    players[0]!.order({ type: "SetAsks", side: "axis", topics: [] });
    sit();
    expect(mine.now()).toMatchObject({ status: "joined", you });
    // The screen stays as it was and only hears the rest.
    expect(mine.now().game).toBe(game);
    expect(steps).toHaveLength(1);
    // Orders of no consequence for the state are answered all the same.
    expect(await mine.order({ type: "SetAsks", side: "commonwealth", topics: [] }, 0)).toBeNull();
  });

  test("a file of another kind is turned away with a reason", () => {
    expect(() => parseTableFile("{")).toThrow(/damaged/);
    expect(() => parseTableFile('{"kind":"desert-campaign-save"}')).toThrow(/several players/);
  });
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
