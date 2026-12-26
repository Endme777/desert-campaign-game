/**
 * Commando raids from the sea (27.7): in the fleet phase a warship is sent to a stretch of coast next to an enemy
 * dump that stands unguarded; in the movement the commandos land on it or next to it, take it, blow it up and
 * go back aboard.
 */
import type { Command, GameContent, GameState, HexId, Ship, Side, Unit } from "@desert/engine";
import { apply, blowError, combatToe, embarkError, escortFor, hexDistance, inHomePort, landError, leaveRaiderError, planeRaidTargets, waitingShip } from "@desert/engine";

/** Supplies (all kinds together) a dump must hold to be worth a raid. */
const RAID_DUMP_MIN = 30;
/** No enemy combat unit may stand this close to the landing hex. */
const SAFE_RANGE = 2;

type Dump = NonNullable<GameState["logistics"]>["dumps"][number];
const worth = (x: Dump) => x.ammo + x.fuel + x.stores + x.water;

function raiders(content: GameContent, state: GameState, side: Side): Unit[] {
  const rules = content.rules.commandos?.units ?? {};
  return Object.values(state.units)
    .filter((u) => u.side === side && rules[u.id]?.reembark && !u.raider && !!u.hex)
    .sort((a, b) => a.id.localeCompare(b.id));
}

/** Enemy dumps worth taking, with nobody of the enemy in them. */
function targets(content: GameContent, state: GameState, side: Side): Dump[] {
  const held = new Set(Object.values(state.units).filter((u) => u.side !== side && combatToe(content, u) > 0).map((u) => u.hex));
  return (state.logistics?.dumps ?? []).filter((x) => x.side !== side && !x.dummy && worth(x) >= RAID_DUMP_MIN && !held.has(x.hex));
}

/** The best dump next to a landing hex that no enemy unit is near, or null. */
function targetFrom(content: GameContent, state: GameState, side: Side, hex: HexId, dumps: readonly Dump[]): Dump | null {
  if (Object.values(state.units).some((u) => u.side !== side && combatToe(content, u) > 0 && hexDistance(u.hex, hex) <= SAFE_RANGE)) return null;
  return dumps.filter((x) => hexDistance(x.hex, hex) <= 1).sort((a, b) => hexDistance(a.hex, hex) - hexDistance(b.hex, hex) || worth(b) - worth(a) || a.id.localeCompare(b.id))[0] ?? null;
}

/** For the fleet phase: a ship and a landing hex for each commando unit that can raid this Stage. */
export function commandoLandings(content: GameContent, state: GameState, side: Side, free: readonly Ship[], hexes: readonly HexId[]): { shipId: string; hex: HexId }[] {
  const dumps = targets(content, state, side);
  if (dumps.length === 0) return [];
  const spots = hexes
    .map((h) => ({ h, d: targetFrom(content, state, side, h, dumps) }))
    .filter((x): x is { h: HexId; d: Dump } => x.d !== null)
    .sort((a, b) => worth(b.d) - worth(a.d) || a.h.localeCompare(b.h));
  const ships = [...free].sort((a, b) => a.gun - b.gun || a.id.localeCompare(b.id));
  const out: { shipId: string; hex: HexId }[] = [];
  const used = new Set<HexId>();
  for (const c of raiders(content, state, side)) {
    found: for (const { h, d } of spots) {
      if (used.has(d.hex)) continue;
      for (const s of ships) {
        if (out.some((o) => o.shipId === s.id)) continue;
        const sent = { ...state, ships: state.ships.map((x) => (x.id === s.id ? { ...x, at: h, seaStages: 0, carried: undefined } : x)) } as GameState;
        if (landError(content, sent, side, c.id, s.id) !== null) continue;
        out.push({ shipId: s.id, hex: h });
        used.add(d.hex);
        break found;
      }
    }
  }
  return out;
}

/** In the movement: land, take the dump, blow it up, and go back aboard. One order at a time, null when none. */
export function planCommandos(content: GameContent, state: GameState, side: Side): Command | null {
  if (state.pending.kind !== "movement") return null;
  const dumps = targets(content, state, side);
  for (const c of raiders(content, state, side)) {
    const ship = waitingShip(content, state, c);
    if (!ship) {
      for (const s of state.ships) {
        if (s.at === "port" || s.at === "malta" || landError(content, state, side, c.id, s.id) !== null) continue;
        if (!targetFrom(content, state, side, s.at, dumps)) continue;
        return { type: "LandCommandos", side, unitId: c.id, shipId: s.id };
      }
      continue;
    }
    // Ashore, with the ship waiting.
    const taken = state.logistics?.dumps.find((x) => x.hex === c.hex && x.side === side && !x.dummy && x.captured !== undefined);
    if (taken) for (const extra of [2, 1, 0]) if (blowError(content, state, side, c.id, extra) === null) return { type: "BlowDump", side, unitId: c.id, extraThirds: extra };
    const threat = Object.values(state.units).some((u) => u.side !== side && combatToe(content, u) > 0 && hexDistance(u.hex, c.hex) <= 1);
    // A dump taken but not yet blown (no CP left after the landing) waits for the next Stage, unless the enemy comes.
    const tried = (state.logistics?.tried ?? []).includes(`dump:${c.hex}`);
    if (taken && !threat && !tried) continue;
    const next = dumps.filter((x) => hexDistance(x.hex, c.hex) === 1).sort((a, b) => worth(b) - worth(a) || a.id.localeCompare(b.id));
    for (const x of next) {
      const move: Command = { type: "MoveUnit", side, unitId: c.id, to: x.hex };
      if (apply(content, state, move).ok) return move;
    }
    if ((next.length === 0 || threat) && embarkError(content, state, side, c.id) === null) return { type: "EmbarkCommandos", side, unitId: c.id };
  }
  return null;
}

/** Commandos wait in the home port for a raid, or are ashore with their ship waiting: these orders, not the general plan, move them. */
export function onRaid(content: GameContent, state: GameState, u: Unit): boolean {
  if (!content.rules.commandos?.units[u.id]?.reembark || u.raider) return false;
  return inHomePort(content, u.hex) || waitingShip(content, state, u) !== null;
}

/**
 * The Special Air Service (27.8): it raids the planes on an unguarded enemy airfield in its reach; while there is
 * none it rides with a desert raider of its own in its hex (27.88), and gets off where one comes in reach.
 */
export function planSas(content: GameContent, state: GameState, side: Side): Command | null {
  const rules = content.rules.commandos?.units ?? {};
  const planesAt = (h: HexId) => (state.air?.squadrons ?? []).filter((s) => s.side !== side && s.hex === h).reduce((n, s) => n + s.planes.reduce((m, p) => m + p.ready + p.unready, 0), 0);
  const best = (hexes: HexId[]) => [...hexes].sort((a, b) => planesAt(b) - planesAt(a) || a.localeCompare(b))[0];
  for (const u of Object.values(state.units).filter((x) => x.side === side && x.hex && rules[x.id]?.raid).sort((a, b) => a.id.localeCompare(b.id))) {
    if (u.escort) {
      const off: GameState = { ...state, units: { ...state.units, [u.id]: { ...u, raider: false } } };
      if (planeRaidTargets(content, off, side, u.id).length > 0 && leaveRaiderError(content, state, side, u.id) === null) return { type: "LeaveRaider", side, unitId: u.id };
      continue;
    }
    const target = best(planeRaidTargets(content, state, side, u.id));
    if (target) return { type: "RaidPlanes", side, unitId: u.id, target };
    if (rules[u.id]?.escortCpa && escortFor(content, state, side, u.id)) return { type: "JoinRaider", side, unitId: u.id };
  }
  return null;
}
