/**
 * How the players' browsers reach each other: directly, with no server that knows them both. The host makes an
 * invitation for each player, a code sent by any chat or mail; the player's browser makes a reply to it, which goes
 * back the same way. Each holds what the other browser needs to find it.
 */
import { packer, unpacker } from "./pack";

/** A two-way connection between the host and one player. Messages arrive whole and in order. */
export interface Pipe {
  send(message: unknown): void;
  close(): void;
  /** Set by whoever uses the pipe, before anything can arrive. */
  onMessage: (message: unknown) => void;
  onClose: () => void;
}

/**
 * Tells a browser its own address on the internet, asked from when a code is made. It learns
 * that address and nothing of the game. Without one only computers in the same local network find each other.
 */
const ADDRESS_SERVERS: readonly string[] = ["stun:stun.cloudflare.com:3478"];

/** Addresses that have not come in by then are left out. */
const GATHER_MS = 4_000;
/** How long the host waits for the connection once the reply is in. */
const CONNECT_MS = 45_000;
/** The most one message may hold: a player's orders are small, the host's news of the game is not. */
const FROM_PLAYER = 2_000_000;
const FROM_HOST = 60_000_000;

// ---------------------------------------------------------------- codes

type Kind = "invitation" | "reply";
const MARK: Readonly<Record<Kind, string>> = { invitation: "desert-invitation.", reply: "desert-reply." };

export interface Ticket {
  /** The table it is for, by which a player finds their old seat again. */
  readonly table: string;
  /** Which invitation it is, or is the reply to. */
  readonly id: string;
  readonly sdp: string;
}

async function through(data: Uint8Array<ArrayBuffer>, how: CompressionStream | DecompressionStream): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(how)).arrayBuffer());
}

export async function writeCode(kind: Kind, t: Ticket): Promise<string> {
  const bytes = await through(new TextEncoder().encode(JSON.stringify([t.table, t.id, t.sdp])), new CompressionStream("deflate-raw"));
  return MARK[kind] + btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

/** Finds the code in what was pasted: chats break long lines, and people copy the words around it. */
export async function readCode(kind: Kind, pasted: string): Promise<Ticket> {
  const other: Kind = kind === "invitation" ? "reply" : "invitation";
  const text = pasted.slice(0, 20_000);
  const at = text.lastIndexOf(MARK[kind]);
  if (at < 0) {
    if (text.includes(MARK[other])) throw new Error(kind === "invitation" ? "This is a reply. It goes to the host; you need the invitation the host sent you." : "This is an invitation. Send it to the player, and paste here the reply you get back.");
    throw new Error(`There is no ${kind} in this text. Copy the whole code, from "${MARK[kind]}" to its end.`);
  }
  const rest = text.slice(at + MARK[kind].length);
  // A line break may stand inside the code, or between it and the next words: whichever reading makes sense counts.
  const pieces = rest.split(/\s+/);
  for (let n = 1; n <= pieces.length; n++) {
    const code = /^[A-Za-z0-9_-]*/.exec(pieces.slice(0, n).join(""))![0];
    try {
      const bytes = Uint8Array.from(atob(code.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));
      const [table, id, sdp] = JSON.parse(new TextDecoder().decode(await through(bytes, new DecompressionStream("deflate-raw")))) as unknown[];
      if (typeof table === "string" && /^[A-Z0-9]{1,12}$/.test(table) && typeof id === "string" && typeof sdp === "string") return { table, id, sdp };
    } catch {
      // Not whole yet, or damaged.
    }
  }
  throw new Error("This code is not complete. Copy it again, from its first letter to its last.");
}

/** Letters and digits nobody mixes up when reading them out. */
const LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** The name of a table. */
export function newCode(length = 6): string {
  return [...crypto.getRandomValues(new Uint8Array(length))].map((b) => LETTERS[b % LETTERS.length]).join("");
}

// ---------------------------------------------------------------- connections

function connection(): RTCPeerConnection {
  if (typeof RTCPeerConnection === "undefined") throw new Error("This browser cannot connect to other players directly. Try a current Firefox, Chrome, Edge or Safari.");
  return new RTCPeerConnection({ iceServers: [{ urls: [...ADDRESS_SERVERS] }] });
}

/** The connection's own description, once it knows the ways to this browser. */
function described(pc: RTCPeerConnection): Promise<string> {
  return new Promise((done) => {
    const ready = () => {
      window.clearTimeout(timer);
      pc.removeEventListener("icegatheringstatechange", check);
      // Ways over TCP lead nowhere between two browsers, and make the code longer.
      done(pc.localDescription!.sdp.split("\r\n").filter((l) => !/^a=candidate:\S+ \d+ tcp /i.test(l)).join("\r\n"));
    };
    const check = () => {
      if (pc.iceGatheringState === "complete") ready();
    };
    const timer = window.setTimeout(ready, GATHER_MS);
    pc.addEventListener("icegatheringstatechange", check);
    check();
  });
}

/** How often a player's browser is told the host's addresses again. Firefox gives up after five seconds without any. */
const KNOCK_MS = 4_000;
/** From the addresses set aside for examples: nobody is there. */
const NOBODY = "192.0.2.1";

/**
 * Keeps a player's browser trying to reach the host for as long as people need to pass the reply on. By itself a browser
 * stops after some seconds, because the host's cannot answer before it has the reply. So the host's addresses are held
 * back from the description and given again and again, each time as if they were new. The address of nobody among them
 * keeps the browser from giving up when it cannot make out the others yet. Its attempts also keep the way open through
 * the player's own router.
 */
function knock(pc: RTCPeerConnection, sdp: string): () => void {
  const ways = [...sdp.matchAll(/^a=(candidate:\S+ \d+ udp .*)$/gim)].map((m) => m[1]!.trim());
  let round = 0;
  const again = () => {
    round++;
    for (const way of [...ways, `candidate:0 1 udp 1000000 ${NOBODY} ${20_000 + (round % 40_000)} typ host`]) {
      const parts = way.split(" ");
      parts[0] = `candidate:${1_000 + round}`;
      parts[3] = String(Math.max(1, Number(parts[3]) - round));
      pc.addIceCandidate({ candidate: parts.join(" "), sdpMid: "0", sdpMLineIndex: 0 }).catch(() => {});
    }
  };
  again();
  const timer = window.setInterval(again, KNOCK_MS);
  return () => window.clearInterval(timer);
}

const withoutWays = (sdp: string) => sdp.split(/\r?\n/).filter((l) => !/^a=(candidate|end-of-candidates)/.test(l)).join("\r\n");

/** Messages over an open channel, until it closes or the connection fails. */
function pipeOver(pc: RTCPeerConnection, channel: RTCDataChannel, most: number): Pipe {
  let open = true;
  const end = (tell: boolean) => {
    if (!open) return;
    open = false;
    window.removeEventListener("pagehide", leave);
    // What was said last still gets out.
    window.setTimeout(() => pc.close(), 500);
    channel.close();
    if (tell) pipe.onClose();
  };
  const leave = () => {
    open = false;
    pc.close();
  };
  const pack = packer((chunk) => {
    if (channel.readyState === "open") channel.send(chunk);
  });
  const unpack = unpacker(most, (m) => {
    if (open) pipe.onMessage(m);
  }, () => end(true));
  const pipe: Pipe = {
    send: (m) => {
      if (open) pack(m);
    },
    close: () => {
      // Whatever is still being packed goes first.
      if (open) void pack.rest().then(() => end(false));
    },
    onMessage: () => {},
    onClose: () => {},
  };
  channel.onmessage = (e: MessageEvent<ArrayBuffer>) => unpack(e.data);
  channel.onclose = () => end(true);
  pc.onconnectionstatechange = () => {
    // "disconnected" often mends itself; "failed" does not.
    if (pc.connectionState === "failed" || pc.connectionState === "closed") end(true);
  };
  window.addEventListener("pagehide", leave);
  return pipe;
}

/** Waits until the channel is open. */
function opened(pc: RTCPeerConnection, channel: RTCDataChannel, ms: number | null): Promise<void> {
  return new Promise((done, fail) => {
    const timer = ms === null ? null : window.setTimeout(() => fail(new Error("no way")), ms);
    const clear = () => timer !== null && window.clearTimeout(timer);
    channel.onopen = () => {
      clear();
      done();
    };
    channel.onclose = () => {
      clear();
      fail(new Error("closed"));
    };
    if (channel.readyState === "open") channel.onopen(new Event("open"));
    void pc;
  });
}

export interface Invitation {
  readonly id: string;
  /** To be sent to the player. */
  readonly code: string;
  /** Takes the player's reply; the pipe is there once they are connected. */
  accept(reply: string): Promise<Pipe>;
  cancel(): void;
}

const NO_WAY = "The two browsers could not reach each other. Make a new invitation and try again. If it fails every time, one of your networks does not allow direct connections: try another one, or let somebody else host.";

export async function invite(table: string): Promise<Invitation> {
  const pc = connection();
  const channel = pc.createDataChannel("table");
  channel.binaryType = "arraybuffer";
  await pc.setLocalDescription();
  const id = newCode(8);
  const code = await writeCode("invitation", { table, id, sdp: await described(pc) });
  let used = false;
  return {
    id,
    code,
    accept: async (pasted) => {
      const reply = await readCode("reply", pasted);
      if (reply.id !== id) throw new Error("This reply belongs to another invitation.");
      if (used) throw new Error("This reply has been used already.");
      used = true;
      try {
        const there = opened(pc, channel, CONNECT_MS);
        there.catch(() => {});
        await pc.setRemoteDescription({ type: "answer", sdp: reply.sdp });
        await there;
      } catch {
        pc.close();
        throw new Error(NO_WAY);
      }
      return pipeOver(pc, channel, FROM_PLAYER);
    },
    cancel: () => {
      if (!used) pc.close();
    },
  };
}

export interface Reply {
  readonly table: string;
  /** To be sent back to the host. */
  readonly code: string;
  /** There once the host has taken the reply. Fails when the connection was given up. */
  readonly pipe: Promise<Pipe>;
  cancel(): void;
}

export async function answer(invitation: string): Promise<Reply> {
  const ticket = await readCode("invitation", invitation);
  const pc = connection();
  let still = () => {};
  const pipe = new Promise<Pipe>((done, fail) => {
    pc.ondatachannel = ({ channel }) => {
      still();
      channel.binaryType = "arraybuffer";
      // Messages may come with the opening itself, so the pipe has to be there before.
      const p = pipeOver(pc, channel, FROM_HOST);
      if (channel.readyState === "open") done(p);
      else channel.onopen = () => done(p);
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState !== "failed") return;
      still();
      fail(new Error(NO_WAY));
    };
  });
  pipe.catch(() => {});
  try {
    await pc.setRemoteDescription({ type: "offer", sdp: withoutWays(ticket.sdp) });
    await pc.setLocalDescription();
    still = knock(pc, ticket.sdp);
  } catch {
    pc.close();
    throw new Error("This invitation does not work in this browser. Ask the host for a new one.");
  }
  return { table: ticket.table, code: await writeCode("reply", { table: ticket.table, id: ticket.id, sdp: await described(pc) }), pipe, cancel: () => {
    still();
    pc.close();
  } };
}
