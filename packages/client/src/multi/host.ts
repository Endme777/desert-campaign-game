/**
 * The host's side of a game for several players: it holds the one true state, takes orders from the players, lets the
 * computer play a side nobody sits on, and tells each side what it may know. It knows nothing of the network or the
 * screen: players come in over a Wire, the host's own player like any other.
 */
import type { Command, Decision, GameContent, GameEvent, GameState, Side } from "@desert/engine";
import { apply, createGame, setupAvailable, TOPICS, viewFor } from "@desert/engine";
import type { Ai, AiSettings } from "@desert/ai";
import { createAi, decideLegal } from "@desert/ai";
import { ordersOf } from "../combatOrders";
import { isPrivateToEnemy } from "../describe";
import type { ChatLine, PlayerInfo, RoomInfo, Step, TableSetup, ToGuest } from "./protocol";
import { MAX_CHAT, MAX_NAME, PROTOCOL, readToHost } from "./protocol";
import type { Role } from "./roles";
import { mayAct, roleNames, rolesFor } from "./roles";

/** The way to one player's browser. */
export interface Wire {
  send(message: ToGuest): void;
  close(): void;
}

/** What the host does with what comes back over it. */
export interface Line {
  receive(message: unknown): void;
  lost(): void;
}

interface Player {
  readonly id: string;
  readonly token: string;
  name: string;
  side: Side | null;
  roles: readonly Role[];
  busy: boolean;
  /** The side whose secrets this player has seen: they cannot change over to the other. */
  saw: Side | null;
  wire: Wire | null;
}

/** A game for several players as it is saved: everything another browser needs to go on as its host. */
export interface SavedTable {
  readonly setup: TableSetup;
  /** The token of the player who hosted it. */
  readonly owner: string;
  readonly players: readonly { readonly id: string; readonly token: string; readonly name: string; readonly side: Side | null; readonly roles: readonly Role[]; readonly saw: Side | null }[];
  readonly state: GameState;
  /** How many steps had been told: the next host counts on from beyond them. */
  readonly seq: number;
}

export interface HostOptions {
  readonly content: (setup: Pick<TableSetup, "contentId" | "source">) => GameContent | null;
  readonly ai: AiSettings;
  /** The token of the player at the host's own browser. */
  readonly owner: string;
  /** Runs something soon, after the browser has had time for the screen and the network. */
  readonly soon: (run: () => void) => void;
  /** Called after every change worth keeping. */
  readonly changed?: () => void;
  readonly seed?: () => number;
}

const SIDES: readonly Side[] = ["axis", "commonwealth"];
const MAX_PLAYERS = 16;
/** Events kept for players who lost their connection. */
const KEPT_EVENTS = 1500;
const KEPT_CHAT = 100;

/** Orders that settle a decision or end a phase. Given twice, or a moment too late, they would settle the next one. */
const SETTLES: ReadonlySet<Command["type"]> = new Set<Command["type"]>([
  "ChooseOrder", "EndMovement", "EndPhase", "SubmitCombat", "RetreatBeforeAssault", "Answer", "React", "AssignFleet", "ReleaseReserves", "SubmitPatrols",
  "AssignStrategicAir", "AssignAirMissions", "PlanMaltaRaid", "PlanProduction", "PlanNavalConvoys", "MoveConvoys", "PlaceStartForts", "FinishSetup",
]);

/** Orders that end what the whole side works on together. */
const ENDS: ReadonlySet<Command["type"]> = new Set<Command["type"]>(["EndMovement", "EndPhase", "FinishSetup"]);

const label = (d: Decision) => (d.kind === "gameOver" ? d.kind : `${d.kind}.${d.side}`);

/** The state as one side knows it, ready to leave the host's browser. */
export function shownTo(content: GameContent, state: GameState, side: Side): GameState {
  const view = viewFor(state, side, content).state;
  const p = view.pending;
  // What the enemy can choose from tells what he has.
  const pending: Decision =
    p.kind === "gameOver" || p.side === side
      ? p
      : p.kind === "movement"
        ? { ...p, movableUnits: [] }
        : p.kind === "patrol"
          ? { ...p, sources: [] }
          : p.kind === "production"
            ? { ...p, options: [] }
            : p.kind === "navalConvoys"
              ? { ...p, tons: 0, lanes: [] }
              : p.kind === "convoys"
                ? { ...p, convoys: [] }
                : p.kind === "reserveRelease"
                  ? { ...p, units: [] }
                  : p.kind === "startForts"
                    ? { ...p, next: { kind: "initiative", side: p.side } }
                    : p.kind === "airMissions" || p.kind === "strategicAir"
                      ? { ...p, squadrons: [] }
                      : p;
  // Only the Axis plans convoys over the sea; what they carry, and what lies in the rear off the map, is the owner's business.
  const l = view.logistics;
  const logistics = l && {
    ...l,
    ...(side === "axis" ? {} : { navalPlans: [], atSea: [] }),
    ...(l.rear && content.scenario.logistics?.rear?.side !== side ? { rear: Object.fromEntries(Object.keys(l.rear).map((id) => [id, { ammo: 0, fuel: 0, stores: 0, water: 0 }])) } : {}),
  };
  return { ...view, pending, ...(logistics ? { logistics } : {}), asks: { [side]: view.asks?.[side] }, seenBy: side };
}

/** The events of a command that the side may know of. `prev` and `next`: the whole state before and after it. */
export function eventsFor(events: readonly GameEvent[], prev: GameState, next: GameState, side: Side): GameEvent[] {
  return events.filter((e) => {
    const before = isPrivateToEnemy(e, prev, side);
    const after = isPrivateToEnemy(e, next, side);
    // A hidden raider's march stays secret if it was hidden at either end; a unit gone or new is found in one of the two.
    return e.type === "UnitMoved" ? !before && !after : !before || !after;
  });
}

export class Host {
  private players: Player[] = [];
  private setup: TableSetup;
  private content: GameContent | null = null;
  private state: GameState | null = null;
  private ais: Partial<Record<Side, Ai>> = {};
  private seq = 0;
  /** Where the count began in this browser: what a player saw before that came from another host, or from play that was lost. */
  private base = 0;
  private on = 0;
  private told: Record<Side, { seq: number; event: GameEvent }[]> = { axis: [], commonwealth: [] };
  private chat: (ChatLine & { side: Side | null })[] = [];
  private nextId = 1;
  private thinking = false;
  private closed = false;

  constructor(
    private readonly options: HostOptions,
    from: TableSetup | SavedTable,
  ) {
    if (!("state" in from)) {
      this.setup = from;
      return;
    }
    this.setup = from.setup;
    this.content = options.content(from.setup);
    if (!this.content) throw new Error("The scenario of this game is not in this build.");
    this.state = from.state;
    this.seq = this.base = this.on = from.seq + 1_000_000;
    // Whoever opens the game now hosts it, with a seat of their own if they had one.
    this.players = from.players.map((p) => ({ ...p, busy: false, wire: null }));
    this.nextId = 1 + Math.max(0, ...from.players.map((p) => Number(p.id.slice(1)) || 0));
    this.staff();
  }

  // ---------------------------------------------------------------- for the host's own screen

  get playing(): boolean {
    return this.state !== null;
  }

  /** Changes the game to be played; only before it begins. */
  choose(setup: TableSetup) {
    if (this.state) return;
    this.setup = setup;
    this.tellRoom();
  }

  /** Begins the game. Returns why it cannot, or null. */
  start(): string | null {
    if (this.state) return "The game has begun already";
    const content = this.options.content(this.setup);
    if (!content) return "This scenario is not in this build";
    if (!this.players.some((p) => p.side && p.wire)) return "Somebody has to take a side first";
    this.content = content;
    const { logistics, air, optional, setUp } = this.setup;
    const own = setUp ? SIDES.filter((s) => this.manned(s) && setupAvailable(content, s)) : [];
    const seed = this.options.seed?.() ?? Math.floor(Math.random() * 1e9);
    const game = createGame(content, seed, { logistics, air, optional, ...(own.length > 0 ? { setup: own } : {}) });
    this.state = game.state;
    this.staff();
    this.keep(game.events, game.state, game.state);
    this.tellRoom();
    for (const p of this.players) this.catchUp(p, undefined);
    this.options.changed?.();
    this.think();
    return null;
  }

  /** Takes a player from the table, so that others can have their roles. */
  remove(id: string) {
    const p = this.players.find((x) => x.id === id);
    if (!p || p.token === this.options.owner) return;
    p.wire?.send({ type: "refused", why: "The host has taken you from the table." });
    p.wire?.close();
    this.players = this.players.filter((x) => x !== p);
    this.staff();
    this.tellRoom();
    this.think();
  }

  save(): SavedTable | null {
    if (!this.state) return null;
    return { setup: this.setup, owner: this.options.owner, state: this.state, seq: this.seq, players: this.players.map(({ id, token, name, side, roles, saw }) => ({ id, token, name, side, roles, saw })) };
  }

  close() {
    this.closed = true;
    for (const p of this.players) {
      if (p.token !== this.options.owner) p.wire?.send({ type: "notice", text: "The host has closed the game." });
      p.wire?.close();
      p.wire = null;
    }
  }

  // ---------------------------------------------------------------- players

  /** A browser has come in; it says who it is with its first message. */
  connect(wire: Wire): Line {
    let player: Player | null = null;
    return {
      receive: (raw) => {
        if (this.closed) return;
        const m = readToHost(raw);
        if (!m) return;
        if (!player) {
          if (m.type !== "hello") return;
          if (m.version !== PROTOCOL) {
            wire.send({ type: "refused", why: "Your copy of the game and the host's are not the same version. Both of you: load the page again." });
            wire.close();
            return;
          }
          player = this.welcome(wire, m.token, m.name, m.seq);
          return;
        }
        // The same player has come in from another window since.
        if (player.wire !== wire) return;
        if (m.type === "sit") this.sit(player, m.side, m.roles);
        else if (m.type === "busy") {
          player.busy = m.busy;
          this.tellRoom();
        } else if (m.type === "chat") this.say(player, m.to, m.text);
        else if (m.type === "order") player.wire.send({ type: "answer", n: m.n, error: this.order(player, m.on, m.cmd) });
      },
      lost: () => {
        if (!player || player.wire !== wire) return;
        player.wire = null;
        player.busy = false;
        // Before the game somebody who goes has gone; during it their seat is kept for them.
        if (!this.state) this.players = this.players.filter((p) => p !== player);
        if (!this.closed) this.tellRoom();
      },
    };
  }

  private welcome(wire: Wire, token: string, name: string, seq: number | undefined): Player | null {
    let p = this.players.find((x) => x.token === token);
    if (p) {
      const old = p.wire;
      p.wire = wire;
      if (old) {
        old.send({ type: "refused", why: "You have joined this game from another window." });
        old.close();
      }
    } else {
      if (this.players.length >= MAX_PLAYERS) {
        wire.send({ type: "refused", why: "This table is full." });
        wire.close();
        return null;
      }
      p = { id: `p${this.nextId++}`, token, name: "", side: null, roles: [], busy: false, saw: null, wire };
      this.players.push(p);
    }
    p.name = this.nameFor(p, name);
    const side = p.side;
    wire.send({ type: "welcome", you: p.id, chat: this.chat.filter((c) => c.to === "all" || (side !== null && c.side === side)).map(({ side: _side, ...line }) => line) });
    this.tellRoom();
    this.catchUp(p, seq);
    return p;
  }

  private nameFor(p: Player, wanted: string): string {
    const base = wanted.replace(/\s+/g, " ").trim().slice(0, MAX_NAME) || "Player";
    const taken = (n: string) => this.players.some((x) => x !== p && x.name === n);
    let name = base;
    for (let i = 2; taken(name); i++) name = `${base} ${i}`;
    return name;
  }

  private sit(p: Player, side: Side | null, wanted: readonly Role[]) {
    if (this.state && p.saw && side !== p.saw) {
      p.wire?.send({ type: "notice", text: "You know your side's secrets, so you cannot change over to the other one." });
      return;
    }
    const others = this.players.filter((x) => x !== p && x.side === side);
    const free = side === null ? [] : [...new Set(wanted)].filter((r) => !others.some((x) => x.wire && x.roles.includes(r)));
    // The role of somebody who has lost the connection may pass to another.
    for (const x of others) x.roles = x.roles.filter((r) => !free.includes(r));
    const moved = p.side !== side;
    p.side = side;
    p.roles = free;
    p.busy = false;
    this.staff();
    this.tellRoom();
    if (moved) this.catchUp(p, undefined);
    this.think();
  }

  private say(p: Player, to: "all" | "side", raw: string) {
    const text = raw.trim().slice(0, MAX_CHAT);
    if (!text) return;
    if (to === "side" && !p.side) return;
    const line: ChatLine = { from: p.id, name: p.name, to, text };
    this.chat = [...this.chat, { ...line, side: p.side }].slice(-KEPT_CHAT);
    for (const x of this.players) if (to === "all" || x.side === p.side) x.wire?.send({ type: "chat", line });
  }

  private manned = (side: Side) => this.players.some((p) => p.side === side);

  /** The computer takes over a side nobody sits on, and gives it back. */
  private staff() {
    if (!this.state || !this.content) return;
    for (const side of SIDES) {
      const human = this.manned(side);
      if (human) delete this.ais[side];
      else this.ais[side] ??= createAi(side, this.options.ai, this.content);
      // The players make the choices in the middle of a battle themselves; for the computer the game makes them.
      if ((this.state.asks?.[side] === undefined) === human) {
        const { [side]: _old, ...rest } = this.state.asks ?? {};
        this.state = { ...this.state, asks: human ? { ...rest, [side]: TOPICS } : rest };
      }
    }
  }

  // ---------------------------------------------------------------- play

  private order(p: Player, on: number, cmd: Command): string | null {
    const { state, content } = this;
    if (!state || !content) return "The game has not begun";
    if (!p.side || cmd.side !== p.side) return "That is not your side";
    const seats = this.players.map((x) => ({ id: x.id, side: x.side, roles: x.roles, here: x.wire !== null }));
    const roles = rolesFor(cmd, state);
    if (!mayAct(seats, p.id, roles)) return `That is for ${roleNames(roles)} to order`;
    if (SETTLES.has(cmd.type) && on !== this.on) return "The game has moved on since: look again before you decide";
    if (ENDS.has(cmd.type) && !p.roles.includes("chief")) {
      const busy = this.players.filter((x) => x !== p && x.side === p.side && x.wire && x.busy);
      if (busy.length > 0) return `${busy.map((x) => x.name).join(" and ")} ${busy.length === 1 ? "is" : "are"} still busy. The Commander-in-Chief may end it all the same.`;
    }
    let r: ReturnType<typeof apply>;
    try {
      r = apply(content, state, cmd);
    } catch (e) {
      return `The game could not carry this out: ${e instanceof Error ? e.message : String(e)}`;
    }
    if (!r.ok) return r.error;
    this.done(state, r.state, r.events, cmd, p.id);
    this.think();
    return null;
  }

  private done(prev: GameState, next: GameState, events: readonly GameEvent[], cmd: Command, by: string | null) {
    const content = this.content!;
    this.state = next;
    this.seq++;
    const settled = SETTLES.has(cmd.type) || label(prev.pending) !== label(next.pending);
    if (settled) this.on++;
    this.keep(events, prev, next);
    const { given, announced } = ordersOf(prev, cmd);
    for (const side of SIDES) {
      const to = this.players.filter((p) => p.side === side && p.wire);
      if (to.length === 0) continue;
      const seen = eventsFor(events, prev, next, side);
      // Orders that were neither announced nor carried out in the enemy's sight stay his secret.
      const known = given && (announced || given.side === side || seen.some((e) => e.type === "Barrage" || e.type === "AntiArmor" || e.type === "CloseAssault"));
      const step: Step = { seq: this.seq, on: this.on, side: cmd.side, by, state: shownTo(content, next, side), events: seen, ...(known ? { given } : {}), ...(known && announced ? { announced: true } : {}) };
      for (const p of to) p.wire!.send({ type: "step", step });
    }
    // Everybody starts the next phase afresh.
    if (settled && this.players.some((p) => p.busy)) {
      const over = ENDS.has(cmd.type) ? cmd.side : null;
      for (const p of this.players) if (p.side === over) p.busy = false;
      this.tellRoom();
    }
    this.options.changed?.();
  }

  /** Remembers what each side saw, for players who come back. */
  private keep(events: readonly GameEvent[], prev: GameState, next: GameState) {
    for (const side of SIDES) this.told[side] = [...this.told[side], ...eventsFor(events, prev, next, side).map((event) => ({ seq: this.seq, event }))].slice(-KEPT_EVENTS);
  }

  /** Brings a player's screen up to date: with all since the step they saw last, or from the start. */
  private catchUp(p: Player, seen: number | undefined) {
    if (!this.state || !this.content || !p.side || !p.wire) return;
    p.saw = p.side;
    const back = seen !== undefined && seen <= this.seq && seen >= this.base;
    if (back && seen === this.seq) return;
    const kept = this.told[p.side];
    const events = (back ? kept.filter((x) => x.seq > seen) : kept).map((x) => x.event);
    const pending = this.state.pending;
    const step: Step = { seq: this.seq, on: this.on, side: pending.kind === "gameOver" ? p.side : pending.side, by: null, state: shownTo(this.content, this.state, p.side), events };
    p.wire.send(back ? { type: "step", step } : { type: "step", step, fresh: true });
  }

  /** Lets the computer take its next decision, if it is its turn, a command at a time. */
  private think() {
    if (this.thinking || this.closed || !this.state) return;
    const p = this.state.pending;
    if (p.kind === "gameOver" || !this.ais[p.side]) return;
    this.thinking = true;
    this.options.soon(() => {
      this.thinking = false;
      const state = this.state!;
      const now = state.pending;
      const ai = now.kind === "gameOver" ? undefined : this.ais[now.side];
      if (this.closed || !ai) return;
      try {
        const { cmd, result } = decideLegal(this.content!, state, ai);
        if (!cmd || !result) throw new Error(`The computer did not answer a ${now.kind} decision`);
        if (!result.ok) throw new Error(`The computer sent an illegal command: ${result.error}`);
        this.done(state, result.state, result.events, cmd, null);
      } catch (e) {
        for (const x of this.players) x.wire?.send({ type: "notice", text: `${e instanceof Error ? e.message : String(e)}. Please report this bug.` });
        return;
      }
      this.think();
    });
  }

  // ---------------------------------------------------------------- the table

  room(): RoomInfo {
    const players: PlayerInfo[] = this.players.map((p) => ({ id: p.id, name: p.name, side: p.side, roles: p.roles, here: p.wire !== null, host: p.token === this.options.owner, busy: p.busy }));
    return { phase: this.state ? "playing" : "lobby", setup: this.setup, players };
  }

  private tellRoom() {
    const room = this.room();
    for (const p of this.players) p.wire?.send({ type: "room", room });
  }
}
