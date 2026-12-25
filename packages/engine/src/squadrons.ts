/**
 * What the owner does with squadrons on the ground (34.8, 35, 40.1): how the
 * planes are readied, which pilots fly where, new ground units, and what
 * becomes of ground units and planes when the enemy comes up to their base.
 */
import type { GameContent, Side } from "./content.js";
import type { Draft, Mut } from "./draft.js";
import type { HexId } from "./hex.js";
import { hexDistance, isMapHex } from "./hex.js";
import { facilityOf, onWater } from "./fields.js";
import { ask } from "./questions.js";
import type { GameState, Squadron } from "./state.js";
import { isCombatUnit, totalToe } from "./units.js";
import { addUnready, aircraft, baseType, groundReach, holdsFacility, sgsuCpa, squadronSize } from "./air.js";

/** Phases in which a side looks after its squadrons. */
function mayManage(state: GameState, side: Side): boolean {
  const p = state.pending;
  return (p.kind === "airMissions" || p.kind === "movement" || p.kind === "strategicAir" || p.kind === "setup") && p.side === side;
}

export function loadError(content: GameContent, state: GameState, side: Side, squadronId: string, type: string, as: string): string | null {
  const sq = state.air?.squadrons.find((s) => s.id === squadronId);
  if (!sq || sq.side !== side) return `No squadron ${squadronId} of yours`;
  if (!mayManage(state, side)) return "Give this order in your own air or movement phase";
  const t = content.rules.air!.aircraft[type];
  if (!t || t.base) return `Unknown aircraft ${type}`;
  return as === type || t.loads?.includes(as) ? null : `${t.name} cannot be readied like that (4.44)`;
}

/** How the squadron's planes of a type are to be readied from now on (4.44, 34.12). */
export function setLoad(d: Draft, squadronId: string, type: string, as: string) {
  const sq = d.s.air!.squadrons.find((s) => s.id === squadronId)!;
  const { [type]: _, ...rest } = sq.loads ?? {};
  sq.loads = as === type ? rest : { ...rest, [type]: as };
}

export function movePilotError(content: GameContent, state: GameState, side: Side, fromId: string, toId: string, rating: number): string | null {
  const a = state.air?.squadrons.find((s) => s.id === fromId);
  const b = state.air?.squadrons.find((s) => s.id === toId);
  if (!a || !b || a.side !== side || b.side !== side || a === b) return "Pick two of your squadrons";
  if (!mayManage(state, side)) return "Give this order in your own air or movement phase";
  if (!a.pilots.includes(rating)) return `${fromId} has no such pilot`;
  if (a.nation !== b.nation) return "Pilots stay with their own air force";
  if (!b.planes.some((p) => p.ready + p.unready > 0 && aircraft(content, p.type).fighter)) return `${toId} has no fighters`;
  return null;
}

/** A pilot changes squadrons (40.13): he misses this Stage, or three if he has to learn another plane (40.14). */
export function movePilot(d: Draft, fromId: string, toId: string, rating: number) {
  const { content } = d;
  const a = d.s.air!.squadrons.find((s) => s.id === fromId)!;
  const b = d.s.air!.squadrons.find((s) => s.id === toId)!;
  a.pilots.splice(a.pilots.indexOf(rating), 1);
  const types = (sq: Squadron) => new Set(sq.planes.map((p) => baseType(content, p.type)));
  const knows = [...types(a as Squadron)].some((t) => types(b as Squadron).has(t));
  if (d.s.pending.kind === "setup") {
    b.pilots.push(rating);
    b.pilots.sort((x, y) => y - x);
  } else b.returning.push({ rating, stages: knows ? 1 : 3 });
}

/** Ground units a side may have on the map for each so many planes there, and extra ones (34.82). */
const PLANES_PER_UNIT = { commonwealth: 12, axis: 10 } as const;
const EXTRA_UNITS = { commonwealth: 2, axis: 0 } as const;

/** New ground units the side (for the Axis, the nation) may still bring in (34.82), `coming`: counting the planes of a squadron on its way to the map. */
export function unitsToSpare(state: GameState, side: Side, nation: string, coming?: Squadron): number {
  const air = state.air!;
  const own = air.squadrons.filter((s) => s.side === side && s.nation === nation && isMapHex(s.hex));
  const planes = [...own, ...(coming ? [coming] : [])].reduce((n, s) => n + s.planes.reduce((m, p) => m + p.ready + p.unready, 0), 0);
  // One lost to the enemy is not replaced until a full Game-Turn has gone by.
  const lost = (air.lostUnits ?? []).filter((x) => x.side === side && x.nation === nation && x.turn >= state.clock.turn - 1).length;
  return Math.ceil(planes / PLANES_PER_UNIT[side]) + EXTRA_UNITS[side] - own.length - lost;
}

export function raiseSquadronError(content: GameContent, state: GameState, side: Side, nation: string, hex: HexId): string | null {
  if (!state.air) return "Only in the Air Game";
  if (state.pending.kind !== "movement" || state.pending.side !== side) return "New ground units come in during your own movement";
  const nations = new Set((content.scenario.air?.squadrons ?? []).filter((s) => s.side === side).map((s) => s.nation as string));
  for (const r of content.scenario.air?.reinforcements ?? []) if (r.side === side && r.turn <= state.clock.turn) nations.add(r.nation);
  if (!nations.has(nation)) return "You have no such air force";
  if (!rearBases(content, state, side).includes(hex)) return "New ground units come in at a base in the rear (34.82)";
  if (unitsToSpare(state, side, nation) <= 0) return "You have as many ground units as your planes allow (34.82)";
  return null;
}

/** A new ground unit without planes: they are transferred to it (34.82, 35.22). */
export function raiseSquadron(d: Draft, side: Side, nation: string, hex: HexId) {
  const id = `${side === "axis" ? "ax" : "cw"}-new-${d.s.nextId++}`;
  d.s.air!.squadrons.push({ id, side, nation, hex, planes: [], pilots: [], returning: [] });
  d.events.push({ type: "SquadronRaised", side, squadronId: id, hex });
}

/** Bases where the side's reinforcements come in (34.81, 34.82). */
export function rearBases(content: GameContent, state: GameState, side: Side): HexId[] {
  const rear = new Set((content.scenario.air?.facilities ?? []).filter((f) => f.rear).map((f) => f.hex));
  return (state.air?.facilities ?? []).filter((f) => rear.has(f.hex) && holdsFacility(state, side, f)).map((f) => f.hex);
}

/**
 * An enemy combat unit has come next to a ground unit with no combat unit to
 * protect it: it drives off if it still can, or is lost (35.12). Planes that
 * did not get away in an emergency flight stay behind on the ground.
 */
export function groundUnitsReact(d: Draft, hex: HexId, by: Side) {
  const { content } = d;
  const air = d.s.air;
  if (!air) return;
  const state = d.s as GameState;
  for (const sq of [...air.squadrons]) {
    if (sq.side === by || !isMapHex(sq.hex) || hexDistance(sq.hex, hex) !== 1) continue;
    const units = Object.values(state.units);
    if (units.some((u) => u.side === sq.side && u.hex === sq.hex && isCombatUnit(content, u))) continue;
    const foes = units.filter((u) => u.side === by && !u.raider && totalToe(u) > 0).map((u) => u.hex);
    const near = (h: HexId) => Math.min(Infinity, ...foes.map((f) => hexDistance(f, h)));
    let options: HexId[] = [];
    if (!(air.moved ?? []).includes(sq.id)) {
      const reach = [...groundReach(content, state, sq.side, sq.hex, sgsuCpa(content))].filter((h) => h !== sq.hex && near(h) > 1);
      const room = (h: HexId) => {
        const f = facilityOf(content, air.facilities, { hex: h, planes: sq.planes })!;
        return f.level > air.squadrons.filter((s) => s.hex === h).length;
      };
      options = reach
        .filter((h) => air.facilities.some((f) => f.hex === h && f.level > 0) && !air.squadrons.some((s) => s.side === by && s.hex === h))
        .sort((a, b) => Number(near(b) > 3) - Number(near(a) > 3) || Number(room(b)) - Number(room(a)) || hexDistance(a, sq.hex) - hexDistance(b, sq.hex) || a.localeCompare(b));
      // With no other field in reach it only gets out of the way.
      const away = [...reach].sort((a, b) => near(b) - near(a) || a.localeCompare(b))[0];
      if (options.length === 0 && away) options = [away];
    }
    const to = options.length === 0 ? null : ask(d, sq.side, { ask: "groundUnit", squadronId: sq.id, hex: sq.hex, options, suggested: { ask: "groundUnit", to: options[0]! } }).to;
    if (to === null) {
      loseSquadron(d, sq, by);
      continue;
    }
    const from = sq.hex;
    for (const p of sq.planes) if (p.ready + p.unready > 0) (air.stranded ??= []).push({ side: sq.side, nation: sq.nation, hex: from, type: baseType(content, p.type), planes: p.ready + p.unready });
    sq.planes = [];
    sq.hex = to;
    (air.moved ??= []).push(sq.id);
    d.events.push({ type: "SquadronFled", side: sq.side, squadronId: sq.id, from, to });
  }
}

/** The ground unit is gone and its planes on the ground are the enemy's (35.12, 35.27). */
export function loseSquadron(d: Draft, sq: Mut<Squadron>, by: Side) {
  const air = d.s.air!;
  const planes = [...sq.planes.map((p) => ({ type: baseType(d.content, p.type), planes: p.ready + p.unready })), ...(sq.repairing ?? []).map((r) => ({ type: r.type, planes: r.planes }))];
  d.events.push({ type: "SquadronLost", side: sq.side, squadronId: sq.id, hex: sq.hex, planes: planes.reduce((n, p) => n + p.planes, 0) });
  for (const p of planes) capture(d, by, sq.nation, p.type, p.planes);
  (air.lostUnits ??= []).push({ side: sq.side, nation: sq.nation, turn: d.s.clock.turn });
  air.squadrons = air.squadrons.filter((s) => s !== sq);
}

function capture(d: Draft, by: Side, nation: string, type: string, planes: number) {
  if (planes <= 0) return;
  const list = (d.s.air!.captured ??= []);
  const turn = d.s.clock.turn + 1;
  const same = list.find((c) => c.side === by && c.type === type && c.turn === turn);
  if (same) same.planes += planes;
  else list.push({ side: by, nation, type, planes, turn });
}

/** A combat unit enters a hex with planes left on the ground: they are captured. */
export function captureStranded(d: Draft, hex: HexId, by: Side) {
  const air = d.s.air;
  if (!air?.stranded) return;
  for (const s of air.stranded) if (s.hex === hex && s.side !== by) capture(d, by, s.nation, s.type, s.planes);
  air.stranded = air.stranded.filter((s) => s.hex !== hex || s.side === by);
}

/** Planes left behind join a squadron of their side that comes to their field; captured planes, after a Game-Turn, one that flies such planes (35.22, 35.27). */
export function takeOverPlanes(d: Draft) {
  const { content } = d;
  const air = d.s.air;
  if (!air) return;
  const room = (sq: Mut<Squadron>) => squadronSize(content, sq.nation, d.s.clock.turn) - sq.planes.reduce((n, p) => n + p.ready + p.unready, 0);
  const fits = (sq: Mut<Squadron>, type: string) => {
    const t = aircraft(content, type);
    return room(sq) > 0 && air.facilities.some((f) => f.hex === sq.hex && onWater(f) === !!t.flyingBoat) && (sq.planes.length === 0 || sq.planes.some((p) => aircraft(content, p.type).fighter === t.fighter));
  };
  for (const s of air.stranded ?? []) {
    for (const sq of air.squadrons.filter((x) => x.side === s.side && x.hex === s.hex && (x.nation === s.nation || (x.nation === "italian" && s.nation === "german")))) {
      if (!fits(sq, s.type)) continue;
      const n = Math.min(room(sq), s.planes);
      addUnready(content, sq, s.type, n);
      s.planes -= n;
    }
  }
  if (air.stranded) air.stranded = air.stranded.filter((s) => s.planes > 0);
  for (const c of air.captured ?? []) {
    if (c.turn > d.s.clock.turn) continue;
    const own = air.squadrons
      .filter((sq) => sq.side === c.side && isMapHex(sq.hex) && fits(sq, c.type))
      .sort((a, b) => Number(b.planes.some((p) => p.type === c.type)) - Number(a.planes.some((p) => p.type === c.type)) || room(b) - room(a) || a.id.localeCompare(b.id));
    for (const sq of own) {
      const n = Math.min(room(sq), c.planes);
      if (n <= 0) continue;
      addUnready(content, sq, c.type, n);
      c.planes -= n;
      d.events.push({ type: "CapturedPlanesFly", side: c.side, squadronId: sq.id, planeType: c.type, planes: n });
    }
  }
  if (air.captured) air.captured = air.captured.filter((c) => c.planes > 0);
}
