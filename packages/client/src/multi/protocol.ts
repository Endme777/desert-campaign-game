/**
 * What the players' browsers say to each other. One of them is the host: it runs the game, and the others only ever
 * hear what their side may know. Everything here is plain JSON.
 */
import type { CombatOrders, Command, GameContent, GameEvent, GameState, OptionalRules, Side } from "@desert/engine";
import type { Role } from "./roles";
import { ORDER_TYPES, ROLES } from "./roles";

/** Goes up whenever browsers with different copies of the game could no longer understand each other. */
export const PROTOCOL = 1;

export const MAX_NAME = 24;
export const MAX_CHAT = 500;

/** The game as set up in the lobby. */
export interface TableSetup {
  readonly contentId: string;
  readonly source: GameContent["source"];
  readonly logistics: boolean;
  readonly air: boolean;
  readonly optional: OptionalRules;
  /** The players place their own forces, where the scenario lets them. */
  readonly setUp: boolean;
}

export interface PlayerInfo {
  readonly id: string;
  readonly name: string;
  readonly side: Side | null;
  readonly roles: readonly Role[];
  /** Connected at the moment. */
  readonly here: boolean;
  readonly host: boolean;
  /** Still busy with this phase: their side should not end it yet. */
  readonly busy: boolean;
}

export interface RoomInfo {
  readonly phase: "lobby" | "playing";
  readonly setup: TableSetup;
  readonly players: readonly PlayerInfo[];
}

export interface ChatLine {
  readonly from: string;
  readonly name: string;
  readonly to: "all" | "side";
  readonly text: string;
}

/** What one command did, as one side sees it. */
export interface Step {
  readonly seq: number;
  /** The number of the decision now open: orders that settle it have to name it, so that none settles the next one by mistake. */
  readonly on: number;
  /** The side that gave the command, and the player who did, unless it was the computer or the browser missed several. */
  readonly side: Side;
  readonly by: string | null;
  readonly state: GameState;
  readonly events: readonly GameEvent[];
  /** The combat orders these events belong to, and whether they had been announced before. */
  readonly given?: CombatOrders;
  readonly announced?: true;
}

export type ToHost =
  | { readonly type: "hello"; readonly version: number; /** Known to this browser and the host only: whoever has it is this player. */ readonly token: string; readonly name: string; /** The last step seen, when coming back. */ readonly seq?: number }
  | { readonly type: "sit"; readonly side: Side | null; readonly roles: readonly Role[] }
  | { readonly type: "order"; readonly n: number; readonly on: number; readonly cmd: Command }
  | { readonly type: "busy"; readonly busy: boolean }
  | { readonly type: "chat"; readonly to: "all" | "side"; readonly text: string };

export type ToGuest =
  | { readonly type: "welcome"; readonly you: string; readonly chat: readonly ChatLine[] }
  | { readonly type: "refused"; readonly why: string }
  | { readonly type: "room"; readonly room: RoomInfo }
  /** `fresh`: the game from here on, whatever was shown before. */
  | { readonly type: "step"; readonly step: Step; readonly fresh?: true }
  | { readonly type: "answer"; readonly n: number; readonly error: string | null }
  | { readonly type: "notice"; readonly text: string }
  | { readonly type: "chat"; readonly line: ChatLine };

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isText = (x: unknown, max: number): x is string => typeof x === "string" && x.length <= max;
const isWhole = (x: unknown): x is number => Number.isSafeInteger(x);

/** Plain data of a reasonable size: the engine checks what an order means, this only that it can be one. */
function plain(x: unknown, room: { left: number }, depth = 0): boolean {
  if (--room.left < 0 || depth > 8) return false;
  if (x === null || x === undefined || typeof x === "boolean") return true;
  if (typeof x === "number") return Number.isFinite(x);
  if (typeof x === "string") return x.length <= 200;
  if (Array.isArray(x)) return x.every((y) => plain(y, room, depth + 1));
  return isRecord(x) && Object.entries(x).every(([k, y]) => k !== "__proto__" && k.length <= 200 && plain(y, room, depth + 1));
}

/** A message from another browser, or null if it is none: nothing a guest sends is taken on trust. */
export function readToHost(x: unknown): ToHost | null {
  if (!isRecord(x)) return null;
  switch (x["type"]) {
    case "hello":
      return isWhole(x["version"]) && isText(x["token"], 80) && x["token"].length >= 16 && isText(x["name"], 200) && (x["seq"] === undefined || isWhole(x["seq"])) ? (x as unknown as ToHost) : null;
    case "sit": {
      const roles = x["roles"];
      const side = x["side"];
      return (side === null || side === "axis" || side === "commonwealth") && Array.isArray(roles) && roles.length <= ROLES.length && roles.every((r) => ROLES.includes(r as Role)) ? (x as unknown as ToHost) : null;
    }
    case "order": {
      const cmd = x["cmd"];
      return isWhole(x["n"]) && isWhole(x["on"]) && isRecord(cmd) && ORDER_TYPES.includes(cmd["type"] as Command["type"]) && plain(cmd, { left: 20_000 }) ? (x as unknown as ToHost) : null;
    }
    case "busy":
      return typeof x["busy"] === "boolean" ? (x as unknown as ToHost) : null;
    case "chat":
      return (x["to"] === "all" || x["to"] === "side") && isText(x["text"], MAX_CHAT * 4) ? (x as unknown as ToHost) : null;
    default:
      return null;
  }
}

/** A secret no one can guess. */
export function newToken(): string {
  return [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
}
