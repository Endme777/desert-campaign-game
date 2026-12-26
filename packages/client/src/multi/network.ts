/**
 * How the players' browsers reach each other. The table does not care: it gets a pipe to every player and sends
 * messages down it.
 */

/** A two-way connection between the host and one player. Messages arrive whole and in order. */
export interface Pipe {
  send(message: unknown): void;
  close(): void;
  /** Set by whoever uses the pipe, before anything can arrive. */
  onMessage: (message: unknown) => void;
  onClose: () => void;
}

export interface Network {
  /** Opens a table under the code; every player who comes in gets a pipe. */
  host(code: string, onPlayer: (pipe: Pipe) => void): Promise<{ close(): void }>;
  /** Fails with a sentence for the player when there is no way there. */
  join(code: string): Promise<Pipe>;
}

/** Letters and digits nobody mixes up when reading them out. */
const LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const CODE_LENGTH = 6;

export function newCode(): string {
  return [...crypto.getRandomValues(new Uint8Array(CODE_LENGTH))].map((b) => LETTERS[b % LETTERS.length]).join("");
}

/** The code as typed, without what people put around it. */
export const cleanCode = (typed: string): string => typed.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, CODE_LENGTH);

interface Note {
  readonly to: string;
  readonly from: string;
  readonly what: "open" | "opened" | "data" | "alive" | "close";
  readonly data?: unknown;
}

const ALIVE_MS = 2_000;
const LOST_MS = 15_000;

/** Windows of one browser on one computer: nothing leaves it. */
export function sameBrowser(): Network {
  const pipe = (channel: BroadcastChannel, me: string, them: string, done: () => void) => {
    let open = true;
    let heard = Date.now();
    const post = (what: Note["what"], data?: unknown) => channel.postMessage({ to: them, from: me, what, data } satisfies Note);
    const end = (tell: boolean) => {
      if (!open) return;
      open = false;
      window.clearInterval(timer);
      window.removeEventListener("pagehide", leave);
      if (tell) post("close");
      done();
    };
    const leave = () => end(true);
    const p: Pipe = {
      send: (m) => {
        if (open) post("data", m);
      },
      close: () => end(true),
      onMessage: () => {},
      onClose: () => {},
    };
    const timer = window.setInterval(() => {
      post("alive");
      if (Date.now() - heard < LOST_MS) return;
      end(false);
      p.onClose();
    }, ALIVE_MS);
    window.addEventListener("pagehide", leave);
    const hear = (n: Note) => {
      heard = Date.now();
      if (!open) return;
      if (n.what === "data") p.onMessage(n.data);
      if (n.what === "close") {
        end(false);
        p.onClose();
      }
    };
    return { pipe: p, hear };
  };
  const name = (code: string) => `desert-table-${code}`;
  return {
    host: async (code, onPlayer) => {
      const channel = new BroadcastChannel(name(code));
      const players = new Map<string, ReturnType<typeof pipe>>();
      channel.onmessage = ({ data: n }: MessageEvent<Note>) => {
        if (n.to !== "host") return;
        if (n.what === "open") {
          const p = pipe(channel, "host", n.from, () => players.delete(n.from));
          players.set(n.from, p);
          channel.postMessage({ to: n.from, from: "host", what: "opened" } satisfies Note);
          onPlayer(p.pipe);
        } else players.get(n.from)?.hear(n);
      };
      return {
        close: () => {
          for (const p of [...players.values()]) p.pipe.close();
          channel.close();
        },
      };
    },
    join: (code) =>
      new Promise((done, fail) => {
        const channel = new BroadcastChannel(name(code));
        const me = crypto.randomUUID();
        let mine: ReturnType<typeof pipe> | null = null;
        const timeout = window.setTimeout(() => {
          channel.close();
          fail(new Error("No game with this code is open."));
        }, 2_500);
        channel.onmessage = ({ data: n }: MessageEvent<Note>) => {
          if (n.to !== me) return;
          if (n.what === "opened" && !mine) {
            window.clearTimeout(timeout);
            // The channel stays open for the goodbye.
            mine = pipe(channel, me, "host", () => window.setTimeout(() => channel.close(), 100));
            done(mine.pipe);
          } else mine?.hear(n);
        };
        channel.postMessage({ to: "host", from: me, what: "open" } satisfies Note);
      }),
  };
}
