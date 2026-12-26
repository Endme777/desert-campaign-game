/** A table without a network or a screen: what crosses the wire goes through JSON, as it would between browsers. */
import { expect } from "vitest";
import type { Command, Side } from "@desert/engine";
import { airAvailable, logisticsAvailable } from "@desert/engine";
import { availableContent } from "@desert/content";
import { createAi, DEFAULT_AI_SETTINGS } from "@desert/ai";
import type { SavedTable } from "../src/multi/host";
import { Host } from "../src/multi/host";
import type { RoomInfo, Step, TableSetup, ToGuest, ToHost } from "../src/multi/protocol";
import { PROTOCOL } from "../src/multi/protocol";
import type { Role } from "../src/multi/roles";
import { ROLES } from "../src/multi/roles";

export const content = availableContent.find((c) => c.id === "italian-advance-1940")!;
export const setup: TableSetup = { contentId: content.id, source: content.source, logistics: false, air: false, optional: {}, setUp: false };
export const token = (name: string) => name.padEnd(16, "-");

/** A table whose waiting work is done when the test says so. */
export function table(from: TableSetup | SavedTable = setup) {
  const work: (() => void)[] = [];
  const host = new Host({ content: (s) => availableContent.find((c) => c.id === s.contentId) ?? null, ai: DEFAULT_AI_SETTINGS, owner: token("host"), soon: (f) => work.push(f), seed: () => 7 }, from);
  return { host, run: (most = Infinity) => { for (let i = 0; i < most && work.length > 0; i++) work.shift()!(); }, work };
}

export function guest(host: Host, name: string, seq?: number) {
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
export type Guest = ReturnType<typeof guest>;

/** The computer's judgement, on what this player sees. */
export function player(g: Guest, side: Side) {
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

/** A game under way, the players seated as given; the first is the host. */
export function started(seats: readonly (readonly [string, Side, ...Role[]])[]) {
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
export function until(players: Partial<Record<Side, Guest>>, side: Side, kind: string) {
  const play = Object.fromEntries(Object.entries(players).map(([s, g]) => [s, player(g, s as Side)]));
  for (let i = 0; i < 2000; i++) {
    const p = Object.values(players)[0]!.step()!.state.pending;
    if (p.kind === "gameOver") break;
    if (p.kind === kind && p.side === side) return;
    play[p.side]!();
  }
  throw new Error(`never came to ${kind}`);
}

/** Two players on what each may see of a scenario, until it ends or so many commands have been given. */
export function playedByTwo(all: boolean, most: number) {
  const { host } = table({ ...setup, logistics: all && logisticsAvailable(content), air: all && airAvailable(content, true) });
  const a = guest(host, "host");
  const b = guest(host, "Ben");
  a.sit("axis", ...ROLES);
  b.sit("commonwealth", ...ROLES);
  expect(host.start()).toBeNull();
  const play = { axis: player(a, "axis"), commonwealth: player(b, "commonwealth") };
  let commands = 0;
  for (; commands < most; commands++) {
    const p = a.step()!.state.pending;
    expect(b.step()!.state.pending.kind).toBe(p.kind);
    if (p.kind === "gameOver") break;
    play[p.side]();
  }
  for (const g of [a, b]) for (const s of g.steps()) expect(s.state.resume).toBeUndefined();
  return { commands, end: a.step()!.state.pending.kind };
}
