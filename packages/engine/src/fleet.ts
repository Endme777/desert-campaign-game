/**
 * The Commonwealth Mediterranean Fleet (30). Warships are placed, not moved:
 * in the Fleet Assignment Segment of each Operations Stage the Commonwealth
 * sends ships to coastal hexes or keeps them in port. A ship at sea may
 * bombard its own hex, or (battleships and heavy cruisers) a neighbouring
 * one at half strength, once a Stage, using its gun rating as actual
 * barrage points and no ammunition. Ships must spend two Stages in port for
 * each Stage at sea, no more than three Stages at sea in a row, and two
 * Stages in port after bombarding. Up to five may lie at Malta, a Stage's
 * journey away; from there they only sail home.
 *
 * Damage is taken in points of the gun rating, by bombs and torpedoes, guns on
 * the coast, the chariot raid, and, without the Air Game, the few attacks on
 * the harbor the Axis may make. Six Stages in a row in the home port repair a
 * point; a ship below half its rating stays in port; one with none left is
 * sunk (30.3, 30.4, 32.7).
 */
import type { HexId } from "./hex.js";
import { hexDistance, neighbourIds } from "./hex.js";
import type { GameContent, Side } from "./content.js";
import type { Draft } from "./draft.js";
import { mapIndex } from "./map-index.js";
import type { GameState, Ship, ShipHitCause, Unit } from "./state.js";
import type { DiceThrow } from "./dice.js";
import { one, tens } from "./dice.js";
import { die, twoDice } from "./draft.js";
import { tableResult } from "./air.js";
import { ask } from "./questions.js";
import { elementType } from "./units.js";

const cache = new WeakMap<GameContent, HexId[]>();

/** Land hexes on the sea, where ships can be placed. */
export function coastalHexes(content: GameContent): HexId[] {
  let out = cache.get(content);
  if (!out) {
    const idx = mapIndex(content);
    out = [...idx.hexes.values()].filter((h) => !h.terrain.water && neighbourIds(h.id).some((n) => idx.hexes.get(n)?.terrain.water)).map((h) => h.id).sort();
    cache.set(content, out);
  }
  return out;
}

/** Sea hexes beside the land: heavy ships can fire ashore from there (30.14, 30.21). */
const seaCache = new WeakMap<GameContent, HexId[]>();
function inshore(content: GameContent): HexId[] {
  let out = seaCache.get(content);
  if (!out) {
    const idx = mapIndex(content);
    out = [...new Set(coastalHexes(content).flatMap((h) => neighbourIds(h).filter((n) => idx.hexes.get(n)?.terrain.water)))].sort();
    seaCache.set(content, out);
  }
  return out;
}

export function createShips(content: GameContent, now: { readonly turn: number; readonly stage: number }): Ship[] {
  return (content.scenario.ships ?? []).filter((s) => !s.arrives || s.arrives.turn < now.turn || (s.arrives.turn === now.turn && s.arrives.stage <= now.stage)).map((s) => ({ id: s.id, name: s.name, kind: s.kind, gun: s.gun, faceGun: s.gun, aa: s.aa, at: s.at, seaStages: 0, portStages: 0, fired: false }));
}

/** May this ship be sent out now? From port when rested and not badly damaged; at sea until its run is up (30.16, 30.36). */
function canSail(content: GameContent, s: Ship): boolean {
  const rules = content.rules.fleet!;
  if (s.gun <= 0) return false;
  const fit = !s.crippled && s.gun * 2 >= s.faceGun;
  if (s.at === "malta") return fit;
  if (s.at === "port") return s.portStages === 0 && fit;
  return s.seaStages < rules.maxSeaStages && !s.fired;
}

/** Coastal hexes ships may be sent to: those within their range of the home port (30.15). */
export function fleetHexes(content: GameContent): HexId[] {
  const west = content.rules.fleet?.west;
  const coast = [...coastalHexes(content), ...inshore(content)];
  return west ? coast.filter((h) => h[0]! > west.section || (h[0] === west.section && Number(h.slice(3)) >= west.column)) : coast;
}

/** The Fleet Assignment decision, if the Commonwealth has any ship it may send out. */
export function fleetDecision(content: GameContent, state: GameState): { ships: string[]; hexes: HexId[]; malta: boolean } | null {
  if (!content.rules.fleet || state.ships.length === 0) return null;
  // Before the first Game-Turn some ships may be put at Malta (30.6).
  if (atStart(content, state)) {
    const some = state.ships.filter((s) => s.at === "port" && content.scenario.maltaStart!.some((g) => g.ships.includes(s.id))).map((s) => s.id);
    return some.length > 0 ? { ships: some, hexes: [], malta: true } : null;
  }
  if (state.clock.turn < (content.scenario.fleetFromTurn ?? 0)) return null;
  const ships = state.ships.filter((s) => canSail(content, s)).map((s) => s.id);
  if (ships.length === 0) return null;
  return { ships, hexes: fleetHexes(content), malta: (content.rules.fleet.maltaMax ?? 0) > 0 };
}

/** The first Stage of a scenario that lets ships start at Malta, before the fleet may sail. */
function atStart(content: GameContent, state: GameState): boolean {
  const s = content.scenario;
  return !!s.maltaStart && state.clock.turn === s.firstTurn && state.clock.stage === (s.firstStage ?? 1) && s.firstTurn < (s.fleetFromTurn ?? 0);
}

/** Apply the assignment: listed ships go to their hexes or to Malta (from Malta only home); the rest are in port, or stay at Malta. */
export function assignFleet(d: Draft, assignments: readonly { shipId: string; hex: HexId }[]): string | null {
  const { content } = d;
  const start = atStart(content, d.s as GameState);
  const coast = new Set(start ? [] : fleetHexes(content));
  const bound = (id: string) => assignments.find((a) => a.shipId === id)?.hex;
  const max = content.rules.fleet?.maltaMax ?? 0;
  const there = d.s.ships.filter((s) => (s.at === "malta" ? bound(s.id) !== "port" : bound(s.id) === "malta")).length;
  if (there > max && assignments.some((a) => a.hex === "malta")) return max > 0 ? `No more than ${max} ships at Malta (30.18)` : "Ships do not go to Malta here";
  if (start) for (const g of content.scenario.maltaStart!) if (assignments.filter((a) => g.ships.includes(a.shipId)).length > g.count) return `Only ${g.count} of ${g.ships.length} such ships can start at Malta (30.6)`;
  for (const a of assignments) {
    const s = d.s.ships.find((x) => x.id === a.shipId);
    if (!s) return `No ship ${a.shipId}`;
    if (s.at === "malta") {
      if (a.hex !== "port") return `${s.name} can only sail from Malta to the home port`;
      if (!canSail(content, s as Ship)) return `${s.name} is too badly damaged to leave port`;
      continue;
    }
    if (a.hex === "malta") {
      if (s.at !== "port") return `${s.name} has to be in the home port to go to Malta`;
      if (start ? !content.scenario.maltaStart!.some((g) => g.ships.includes(s.id)) : !canSail(content, s as Ship)) return `${s.name} must stay in port`;
      continue;
    }
    if (a.hex !== "port" && !coast.has(a.hex)) return `${a.hex} is not a coastal hex within the fleet's range`;
    if (a.hex !== "port" && !canSail(content, s as Ship)) return `${s.name} must stay in port`;
  }
  for (const s of d.s.ships) {
    const a = assignments.find((x) => x.shipId === s.id);
    if (s.at === "malta") {
      if (a) {
        s.at = "port";
        s.sailing = true;
      }
      continue;
    }
    if (a?.hex === "malta") {
      s.at = "malta";
      if (!start) s.sailing = true;
      continue;
    }
    s.at = a && a.hex !== "port" ? a.hex : "port";
  }
  d.events.push({ type: "FleetAssigned", at: d.s.ships.filter((s) => s.at !== "port" && s.at !== "malta").map((s) => ({ shipId: s.id, hex: s.at })) });
  return null;
}

/** Strength a ship bombards the target with, or 0 if it cannot (30.21, 30.22). */
export function bombardStrength(content: GameContent, s: Ship, target: HexId): number {
  const rules = content.rules.fleet;
  if (!rules || s.at === "port" || s.at === "malta" || s.fired || s.gun <= 0) return 0;
  if (target === s.at) return s.gun;
  if (s.gun >= rules.reachGun && hexDistance(s.at, target) === 1) return Math.floor(s.gun * rules.reachShare);
  return 0;
}

/** End of an Operations Stage: count time at sea and in port; ships that fired go home (30.16, 30.25). */
export function fleetStageEnd(d: Draft) {
  const rules = d.content.rules.fleet;
  if (!rules) return;
  for (const s of d.s.ships) {
    // A Stage on the way between the ports is spent neither at sea nor at rest (30.18).
    if (s.sailing) {
      delete s.sailing;
      delete s.repair;
      continue;
    }
    if (s.at !== "port") delete s.repair;
    if (s.at === "port" || s.at === "malta") {
      s.seaStages = 0;
      s.portStages = Math.max(0, s.portStages - 1);
      if (s.at === "port" && s.gun < s.faceGun && rules.repairStages) {
        s.repair = (s.repair ?? 0) + 1;
        if (s.repair >= rules.repairStages) {
          delete s.repair;
          setGun(s, s.gun + 1);
          d.events.push({ type: "ShipRepaired", shipId: s.id, name: s.name, gun: s.gun });
        }
      }
    } else {
      s.seaStages += 1;
      s.portStages += rules.portPerSeaStage;
      if (s.fired) {
        s.portStages = Math.max(s.portStages, rules.portAfterBombard);
        s.at = "port";
      }
    }
    s.fired = false;
  }
  for (const u of Object.values(d.s.units)) for (const e of u.elements) if (e.firedAt) delete e.firedAt;
  delete d.s.fleetRaids?.attack;
  // Enemy engineers in the harbor make an end of the wreck there (30.17).
  const hulk = d.content.scenario.hulk;
  if (hulk && !d.s.hulkGone && Object.values(d.s.units).some((u) => u.side !== hulk.side && u.hex === hulk.hex && u.elements.some((e) => e.toe > 0 && engineers(d.content, e)))) {
    d.s.hulkGone = true;
    d.events.push({ type: "HulkDestroyed", name: hulk.name, hex: hulk.hex });
  }
}

const engineers = (content: GameContent, e: Unit["elements"][number]) => elementType(content, e).kind === "engineer" || !!elementType(content, e).engineering;

/** The gun rating after damage or repair; the AA rating goes with it (30.13). */
function setGun(s: Draft["s"]["ships"][number], gun: number) {
  s.faceAa ??= s.aa;
  s.gun = gun;
  if (gun * 2 < s.faceGun) s.crippled = true;
  else if (gun * 2 > s.faceGun) delete s.crippled;
  s.aa = gun <= 0 ? 0 : Math.max(1, Math.round((s.faceAa * gun) / s.faceGun));
}

// ---------------------------------------------------------------- damage

/** Warships an enemy of theirs finds in a hex: at sea there, or in the port that lies in it. */
export function shipsAt(state: GameState, hex: HexId, enemy: Side, content?: GameContent): Ship[] {
  if (enemy !== "axis") return [];
  const port = content?.scenario.fleetPort;
  const malta = content?.scenario.air?.malta?.malta;
  return (state.ships ?? []).filter((s) => !s.sailing && (s.at === hex || (s.at === "port" && hex === port) || (s.at === "malta" && hex === malta)));
}

/** Damage points on the ships in a hex, spread as the attacker likes (30.34, 32.74). */
export function hitShips(d: Draft, cause: ShipHitCause, hex: HexId, points: number, by?: string) {
  const ships = shipsAt(d.s as GameState, hex, "axis", d.content);
  if (ships.length === 0 || points <= 0) return;
  const dice: DiceThrow[] = [];
  let damage = points;
  // Guns count as bombs on the Air Bombardment Table (30.35).
  if (cause === "shore") {
    const table = d.content.rules.air?.bombing.units;
    if (!table) return;
    const thrown = twoDice(d);
    damage = tableResult(table, points, thrown.twoDigit) ?? 0;
    dice.push(tens("shoreFire", thrown, { side: "axis", got: damage }));
  }
  damageShips(d, cause, hex, ships, damage, { strength: points, dice, ...(by ? { by } : {}) });
}

/** Spread damage points over ships and take them off. */
export function damageShips(d: Draft, cause: ShipHitCause, hex: HexId, ships: readonly Ship[], damage: number, how: { readonly strength?: number; readonly by?: string; readonly dice?: readonly DiceThrow[] } = {}) {
  const points = Math.min(damage, ships.reduce((n, s) => n + s.gun, 0));
  let take: readonly number[] = ships.map(() => 0);
  if (points > 0) {
    // The heaviest guns first.
    const order = ships.map((s, i) => ({ gun: s.gun, i })).sort((a, b) => b.gun - a.gun || a.i - b.i);
    const suggested = ships.map(() => 0);
    let left = points;
    for (const o of order) {
      suggested[o.i] = Math.min(o.gun, left);
      left -= suggested[o.i]!;
    }
    take = ships.length === 1 ? suggested : ask(d, "axis", { ask: "shipDamage", cause, points, ships: ships.map((s) => ({ id: s.id, gun: s.gun })), suggested: { ask: "shipDamage", take: suggested } }).take;
  }
  const hits: { shipId: string; name: string; points: number; sunk: boolean }[] = [];
  ships.forEach((ship, i) => {
    const s = d.s.ships.find((x) => x.id === ship.id);
    if (!s || !take[i]) return;
    setGun(s, s.gun - take[i]!);
    hits.push({ shipId: s.id, name: s.name, points: take[i]!, sunk: s.gun <= 0 });
  });
  d.s.ships = d.s.ships.filter((s) => s.gun > 0);
  d.events.push({ type: "ShipsHit", cause, hex, ...(how.strength !== undefined ? { strength: how.strength } : {}), ...(how.by ? { by: how.by } : {}), points: damage, hits, ...(how.dice && how.dice.length > 0 ? { dice: how.dice } : {}) });
}

/** Places in the unit's list of guns that can still fire inland this Stage. */
export function landGuns(content: GameContent, u: Unit): number[] {
  return u.elements.flatMap((e, i) => (e.toe > 0 && !e.airPinned && e.firedAt !== "ships" && elementType(content, e).barrage > 0 ? [i] : []));
}

/** Places in the unit's list of guns that can fire at ships in their hex: emplaced ones, and heavy artillery (30.35). */
export function shoreGuns(content: GameContent, u: Unit): number[] {
  const least = content.rules.fleet?.shoreVulnerability;
  if (least === undefined) return [];
  return u.elements.flatMap((e, i) => {
    if (e.toe <= 0 || e.airPinned || e.firedAt === "land") return [];
    const t = elementType(content, e);
    return (t.seaBarrage ?? 0) > 0 || (t.barrage > 0 && (t.immobile || (t.kind === "gun" && t.vulnerability >= least))) ? [i] : [];
  });
}

/** Bomb points of guns that fire at ships: their raw barrage points, halved unless they are emplaced (30.35). */
export function seaPoints(content: GameContent, u: Unit, armed = 1): number {
  return u.elements.reduce((n, e) => {
    const t = elementType(content, e);
    return n + e.toe * armed * (t.seaBarrage ?? t.barrage) * (t.immobile ? 1 : 0.5);
  }, 0);
}

/** The hex with enemy ships the side's wreck fires into: its own, or one across the water (30.17, 30.39); null if it has none in reach or is silent. */
export function hulkTarget(content: GameContent, state: GameState, side: Side): HexId | null {
  const hulk = content.scenario.hulk;
  if (!hulk || hulk.side !== side || state.hulkGone || hulk.gun <= 0) return null;
  // In enemy hands it does not fire.
  if (Object.values(state.units).some((u) => u.side !== side && u.hex === hulk.hex)) return null;
  const { hexes } = mapIndex(content);
  const water = (h: HexId) => !!hexes.get(h)?.terrain.water;
  const near = neighbourIds(hulk.hex).filter((h) => water(h) || neighbourIds(h).some((n) => water(n) && hexDistance(n, hulk.hex) === 1));
  return [hulk.hex, ...near].map((h) => ({ h, guns: shipsAt(state, h, side, content).reduce((n, s) => n + s.gun, 0) })).filter((x) => x.guns > 0).sort((a, b) => b.guns - a.guns)[0]?.h ?? null;
}

// ---------------------------------------------------------------- raids on the home port

/** Ships that join the fleet this Stage (30.6). */
export function fleetArrivals(d: Draft) {
  const { turn, stage } = d.s.clock;
  for (const s of d.content.scenario.ships ?? []) {
    if (s.arrives?.turn !== turn || s.arrives.stage !== stage || d.s.ships.some((x) => x.id === s.id)) continue;
    d.s.ships.push({ id: s.id, name: s.name, kind: s.kind, gun: s.gun, faceGun: s.gun, aa: s.aa, at: "port", seaStages: 0, portStages: 0, fired: false });
    d.events.push({ type: "ShipArrived", shipId: s.id, name: s.name });
  }
}

const stageNumber = (content: GameContent, at: { readonly turn: number; readonly stage: number }) => (at.turn - 1) * content.rules.stagesPerTurn + at.stage - 1;
const stageAt = (content: GameContent, n: number) => ({ turn: Math.floor(n / content.rules.stagesPerTurn) + 1, stage: (n % content.rules.stagesPerTurn) + 1 });

/** The Stage a chariot raid planned now takes place, or why none can be planned (30.41, 30.42, 30.45). */
export function chariotRaid(content: GameContent, state: GameState, side: Side): { readonly turn: number; readonly stage: number } | string {
  const rules = content.rules.fleet?.chariots;
  const from = content.scenario.chariotsFromTurn;
  if (!rules || from === undefined || side !== "axis") return "There is no chariot raid in this game";
  if (state.fleetRaids?.raided) return "The chariots have made their raid";
  const at = stageAt(content, stageNumber(content, state.clock) + rules.planStages + 1);
  if (at.turn < from) return `The raid cannot take place before Game-Turn ${from}`;
  return at;
}

export function planChariots(d: Draft, side: Side, plan: boolean): string | null {
  if (d.s.pending.kind !== "movement" || d.s.pending.side !== side) return "The raid is planned in your own movement phase";
  if (!plan) {
    if (!d.s.fleetRaids?.raid) return "No raid is planned";
    delete d.s.fleetRaids.raid;
    return null;
  }
  if (d.s.fleetRaids?.raid) return "The raid is planned already";
  const at = chariotRaid(d.content, d.s as GameState, side);
  if (typeof at === "string") return at;
  d.s.fleetRaids = { ...d.s.fleetRaids, raid: { ...at } };
  return null;
}

/** Fleet Assignment Segment, without the Air Game: the Axis orders one of its few attacks on the harbor, or saves it (32.72, 32.73). */
export function planHarborAttack(d: Draft) {
  const bonus = d.content.scenario.harborAttackBonus;
  const { fleetPort } = d.content.scenario;
  if (d.s.air || bonus === undefined || !fleetPort || !d.content.rules.fleet || !d.content.rules.air) return;
  const raids = (d.s.fleetRaids ??= {});
  // The number of attacks is rolled secretly, once.
  raids.attacks ??= die(d) + bonus;
  if (raids.attacks <= 0 || !d.s.ships.some((s) => s.at === "port") || stormOver(d, fleetPort)) return;
  const worthIt = d.s.ships.some((s) => s.at === "port" && s.gun >= 3);
  const { pick } = ask(d, "axis", { ask: "pick", about: "harborAttack", hex: fleetPort, options: [{ n: 0 }, { n: raids.attacks }], suggested: { ask: "pick", pick: worthIt ? 1 : 0 } });
  if (pick === 1) raids.attack = true;
}

/** No attack while a storm lies over the map section of the home port (32.75). */
function stormOver(d: Draft, port: HexId): boolean {
  const w = d.s.weather;
  return (w?.kind === "sandstorm" || w?.kind === "rainstorm") && w.sections.includes(port[0]!);
}

/** Tactical Naval Movement and Air Mission Completion Segments: what the Axis has planned against the ships in the home port, now that the others are at sea (30.43, 32.73). */
export function fleetRaids(d: Draft) {
  const raids = d.s.fleetRaids;
  const port = d.content.scenario.fleetPort;
  if (!raids || !port) return;
  if (raids.attack) {
    delete raids.attack;
    const table = d.content.rules.air?.bombing.units;
    raids.attacks = Math.max(0, (raids.attacks ?? 1) - 1);
    if (table) {
      const bonus = d.content.scenario.harborAttackBonus ?? 0;
      const first = die(d);
      const column = Math.min(first + bonus, table.columns.length);
      const thrown = twoDice(d);
      const points = tableResult(table, table.columns[column - 1]!, thrown.twoDigit) ?? 0;
      damageShips(d, "harborAttack", port, shipsAt(d.s as GameState, port, "axis", d.content), points, {
        dice: [one("harborColumn", first, { side: "axis", mods: [{ why: "campaign", by: bonus }], got: column }), tens("harborAttack", thrown, { side: "axis", got: points })],
      });
    }
  }
  const { raid } = raids;
  if (raid && raid.turn === d.s.clock.turn && raid.stage === d.s.clock.stage) {
    delete raids.raid;
    raids.raided = true;
    const first = die(d);
    const n = d.content.rules.fleet?.chariots?.dice[first - 1] ?? 0;
    const thrown = Array.from({ length: n }, () => die(d));
    const points = thrown.reduce((x, y) => x + y, 0);
    damageShips(d, "chariots", port, shipsAt(d.s as GameState, port, "axis", d.content), points, {
      dice: [one("chariots", first, { side: "axis", got: n }), ...(n > 0 ? [{ kind: "chariotDamage" as const, side: "axis" as const, dice: thrown, got: points }] : [])],
    });
  }
}
