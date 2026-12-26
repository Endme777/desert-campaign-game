/**
 * A player's seat at a game for several players, as their own browser keeps it: what the host has told, and the way
 * back to the host. The connection may come and go; the seat stays.
 */
import type { Command, Side } from "@desert/engine";
import type { ChatLine, PlayerInfo, RoomInfo, Step, ToGuest, ToHost } from "./protocol";
import { PROTOCOL } from "./protocol";
import type { Role } from "./roles";

/** What a game on the screen needs from the table. */
export interface Link {
  /** Takes the steps as they come, those that came before first. Returns how to stop. */
  listen(take: (step: Step) => void): () => void;
  /** Gives an order; the answer is why it was refused, or null. */
  order(cmd: Command, on: number): Promise<string | null>;
}

export interface TableView {
  readonly status: "connecting" | "joined" | "lost" | "refused";
  /** Why the host does not want this player, or why there is no way to him. */
  readonly why: string | null;
  readonly you: string | null;
  readonly room: RoomInfo | null;
  readonly chat: readonly ChatLine[];
  readonly notice: string | null;
  /** The game from a certain step on; the key changes when it starts afresh. */
  readonly game: { readonly key: number; readonly start: Step } | null;
}

export const meAt = (t: TableView): PlayerInfo | null => t.room?.players.find((p) => p.id === t.you) ?? null;

const KEPT_CHAT = 200;

export class Table implements Link {
  private view: TableView = { status: "connecting", why: null, you: null, room: null, chat: [], notice: null, game: null };
  private readonly watchers = new Set<() => void>();
  private sendNow: ((m: ToHost) => void) | null = null;
  private seq: number | undefined;
  private last: Step | null = null;
  private take: ((step: Step) => void) | null = null;
  /** Steps that came while no screen was listening. */
  private waiting: Step[] = [];
  private asked = new Map<number, (error: string | null) => void>();
  private n = 0;

  constructor(
    private readonly token: string,
    private readonly name: string,
  ) {}

  readonly watch = (f: () => void) => {
    this.watchers.add(f);
    return () => void this.watchers.delete(f);
  };
  readonly now = (): TableView => this.view;

  private set(change: Partial<TableView>) {
    this.view = { ...this.view, ...change };
    for (const f of this.watchers) f();
  }

  /** There is a way to the host: says who we are, and since when we have heard nothing. */
  attach(send: (m: ToHost) => void): { receive(m: ToGuest): void; lost(): void } {
    this.sendNow = send;
    const mine = () => this.sendNow === send;
    send({ type: "hello", version: PROTOCOL, token: this.token, name: this.name, ...(this.seq === undefined ? {} : { seq: this.seq }) });
    return {
      receive: (m) => {
        if (mine()) this.receive(m);
      },
      lost: () => {
        if (!mine()) return;
        this.sendNow = null;
        this.giveUp("The connection to the host was lost. Give the order again once it is back.");
        if (this.view.status !== "refused") this.set({ status: "lost" });
      },
    };
  }

  /** There is no way to the host. */
  failed(why: string) {
    if (this.view.status !== "refused") this.set({ status: "lost", why });
  }

  private giveUp(why: string) {
    const all = [...this.asked.values()];
    this.asked.clear();
    for (const f of all) f(why);
  }

  private receive(m: ToGuest) {
    switch (m.type) {
      case "welcome":
        this.set({ status: "joined", why: null, you: m.you, chat: m.chat });
        return;
      case "refused":
        this.set({ status: "refused", why: m.why });
        return;
      case "room":
        // Off the table's side there is no game to show.
        this.set({ room: m.room, ...(m.room.players.find((p) => p.id === this.view.you)?.side ? {} : { game: null }) });
        return;
      case "notice":
        this.set({ notice: m.text });
        return;
      case "chat":
        this.set({ chat: [...this.view.chat, m.line].slice(-KEPT_CHAT) });
        return;
      case "answer": {
        const f = this.asked.get(m.n);
        this.asked.delete(m.n);
        f?.(m.error);
        return;
      }
      case "step":
        this.seq = m.step.seq;
        this.last = m.step;
        if (m.fresh || !this.view.game) this.begin(m.step);
        else if (this.take) this.take(m.step);
        else this.waiting.push(m.step);
    }
  }

  private begin(start: Step) {
    this.take = null;
    this.waiting = [];
    this.set({ game: { key: (this.view.game?.key ?? 0) + 1, start } });
  }

  /** Opens the screen anew from where the game stands, after an error on it. */
  reopen() {
    if (this.last) this.begin({ ...this.last, events: [], given: undefined });
  }

  listen(take: (step: Step) => void) {
    this.take = take;
    for (const s of this.waiting.splice(0)) take(s);
    return () => {
      if (this.take === take) this.take = null;
    };
  }

  order(cmd: Command, on: number): Promise<string | null> {
    if (!this.sendNow) return Promise.resolve("There is no connection to the host at the moment.");
    const n = ++this.n;
    const send = this.sendNow;
    return new Promise((done) => {
      this.asked.set(n, done);
      send({ type: "order", n, on, cmd });
    });
  }

  sit = (side: Side | null, roles: readonly Role[]) => this.sendNow?.({ type: "sit", side, roles });
  setBusy = (busy: boolean) => this.sendNow?.({ type: "busy", busy });
  say = (to: "all" | "side", text: string) => this.sendNow?.({ type: "chat", to, text });
  dismissNotice = () => this.set({ notice: null });
}
