/**
 * Desert raiders: Sonderkommando Almasy and the Long Range Desert Group (27).
 *
 * A raider is formed in the Organization Phase from one TOE point of a
 * trained recce unit. It moves 50 CP a Stage as a vehicle, needs no fuel per
 * move and never breaks down, has no zone of control and need not stop in
 * the enemy's, but every enemy-controlled hex it enters risks it being
 * spotted, which destroys it; an enemy unit entering its hex may look for it
 * too. It cannot enter enemy-occupied hexes except to raid. It must draw a
 * little ammunition and fuel from friendly supply once a Game-Turn, or stay
 * put until supply reaches it, and water, or be lost. The enemy does not see
 * it until it raids. In the enemy's convoy phase it may fall on a convoy that
 * drives past, and it slips aside when a unit comes into its hex.
 *
 * Raids on supply (27.55, 27.91): an unguarded dump loses a tenth of its
 * stores on a good roll; a guarded one must first be got into past its
 * guards. In the Logistics and Air Games they may also blow up a pipeline,
 * cripple an airfield, burn planes on the ground or shoot up a truck convoy,
 * wherever no enemy combat unit stands (27.52-27.58).
 */
import type { HexId } from "./hex.js";
import { hexDistance, neighbourIds } from "./hex.js";
import type { GameContent, Side } from "./content.js";
import { otherSide } from "./content.js";
import type { Draft, Mut } from "./draft.js";
import type { DiceThrow } from "./dice.js";
import { added, one } from "./dice.js";
import { die, twoDice } from "./draft.js";
import { mapIndex } from "./map-index.js";
import type { Reach } from "./movement.js";
import { search, zocMap } from "./movement.js";
import type { Convoy, GameState, RaidTarget, Unit } from "./state.js";
import { availableAt, KINDS, loadFraction, limitedWell, takeAt, totalTrucks, TRUCK_TYPES, wellAt, wellFoundOut } from "./logistics.js";
import { escorted } from "./commandos.js";
import { ask } from "./questions.js";
import { loseRiders, menAboard } from "./ride.js";
import { combatToe, elementType, moverOf, unitCpa, unitStrength } from "./units.js";

type MUnit = Mut<Unit>;

/** Can this raider move this Game-Turn: supplied last Game-Turn or this one, or able to draw where it stands? */
function supplied(state: GameState, u: Unit): boolean {
  return u.raiderSupplyTurn >= state.clock.turn - 1;
}

function supplyHere(content: GameContent, state: GameState, side: Side, hex: HexId): boolean {
  const need = content.rules.raiders!.supply;
  if (state.logistics) return availableAt(content, state, side, hex, "ammo") >= need.ammo && availableAt(content, state, side, hex, "fuel") >= need.fuel;
  return Object.values(state.supply).some((s) => s.side === side && s.hex === hex && !s.dummy && s.ammo >= need.ammo && s.fuel >= need.fuel);
}

/** Can it take on water here: at a well, an oasis or in a town, or from friendly supply (27.35)? */
function waterHere(content: GameContent, state: GameState, side: Side, hex: HexId): boolean {
  // A town well or bir that is dry or poisoned gives nothing (52.14, 52.16).
  const bad = !!state.logistics && (state.logistics.depleted.includes(hex) || !!state.logistics.poisoned?.some((p) => p.hex === hex));
  if (wellAt(content, hex) !== null && !(bad && limitedWell(content, hex))) return true;
  if (state.logistics) return availableAt(content, state, side, hex, "water") > 0;
  return Object.values(state.supply).some((s) => s.side === side && s.hex === hex && !s.dummy);
}

/** Has a raider still to find water this Game-Turn? */
export function raiderThirsty(content: GameContent, state: GameState, u: Unit): boolean {
  return !!content.rules.raiders?.needsWater && u.raider && !u.escort && (u.raiderWaterTurn ?? u.raiderSupplyTurn) < state.clock.turn && !waterHere(content, state, u.side, u.hex);
}

/** Can a raider take on water in this hex? */
export function raiderWater(content: GameContent, state: GameState, side: Side, hex: HexId): boolean {
  return waterHere(content, state, side, hex);
}

/** End of a Game-Turn: raiders that found no water are lost (27.35). */
export function thirstyRaiders(d: Draft) {
  if (!d.content.rules.raiders?.needsWater) return;
  for (const u of Object.values(d.s.units) as MUnit[]) if (d.s.units[u.id] && raiderThirsty(d.content, d.s as GameState, u as Unit)) loseRaider(d, u, "no water in the desert");
}

/** CP a raider has left, or the commandos it has with it (27.88). */
function cpLeft(content: GameContent, state: GameState, u: Unit): number {
  const with_ = escorted(state, u.id);
  const own = unitCpa(content, u) - u.cpSpent;
  return Math.max(0, with_ ? Math.min(own, unitCpa(content, with_) - with_.cpSpent) : own);
}

/** The raider goes to a hex, and what it has with it. */
function goTo(d: Draft, u: MUnit, hex: HexId, cp: number) {
  const with_ = escorted(d.s as GameState, u.id);
  for (const x of [u, ...(with_ ? [d.s.units[with_.id]!] : [])]) {
    x.hex = hex;
    x.cpSpent += cp;
  }
}

/** Where a raider can go: 50 CP, not into enemy-occupied hexes, never stopping for zones of control. */
export function raiderReach(content: GameContent, state: GameState, u: Unit): Reach {
  const none = { cost: new Map([[u.hex, 0]]), prev: new Map<HexId, HexId>() };
  // Commandos go where their raiders take them (27.88).
  if (u.escort) return none;
  if (!supplied(state, u) && !supplyHere(content, state, u.side, u.hex)) return none;
  const occupied = new Set(Object.values(state.units).filter((o) => o.side !== u.side && !(o.raider && !o.revealed)).map((o) => o.hex));
  return search(content, u.hex, {
    cls: moverOf(content, u),
    budget: cpLeft(content, state, u),
    blocked: (h) => occupied.has(h),
    stopsIn: () => false,
    ground: state,
  });
}

/** After a raider moves: draw supplies on the way, and risk being spotted in each enemy-controlled hex (27.35, 27.41). */
export function afterRaiderMove(d: Draft, u: MUnit, path: readonly HexId[], cost = 0): boolean {
  const rules = d.content.rules.raiders!;
  const state = d.s as GameState;
  const with_ = escorted(state, u.id);
  if (with_) {
    const w = d.s.units[with_.id]!;
    w.cpSpent += cost;
    w.hex = u.hex;
    w.movedThisSegment = true;
    w.revealed = false;
  }
  if ((u.raiderWaterTurn ?? u.raiderSupplyTurn) < state.clock.turn) {
    // It tries every well on its way until one gives water, and so finds out the useless ones (52.14, 52.16).
    for (const h of path) {
      if (waterHere(d.content, state, u.side, h)) {
        u.raiderWaterTurn = state.clock.turn;
        break;
      }
      wellFoundOut(d, u.side, h);
    }
  }
  // Supplies first, from where it started or anywhere it passed.
  if (u.raiderSupplyTurn < state.clock.turn) {
    for (const h of path) {
      if (state.logistics) {
        if (!supplyHere(d.content, state, u.side, h)) continue;
        takeAt(d, u.side, h, "ammo", rules.supply.ammo);
        takeAt(d, u.side, h, "fuel", rules.supply.fuel);
        u.raiderSupplyTurn = state.clock.turn;
        break;
      }
      const s = Object.values(d.s.supply).find((x) => x.side === u.side && x.hex === h && !x.dummy && x.ammo >= rules.supply.ammo && x.fuel >= rules.supply.fuel);
      if (!s) continue;
      s.ammo -= rules.supply.ammo;
      s.fuel -= rules.supply.fuel;
      u.raiderSupplyTurn = state.clock.turn;
      break;
    }
  }
  const zoc = zocMap(d.content, state, otherSide(u.side));
  for (const h of path.slice(1)) {
    if (!zoc.has(h)) continue;
    if (spotRoll(d, u, h)) return false;
  }
  u.revealed = false;
  return true;
}

/** Roll to spot a raider; a spotted raider is destroyed (27.43). Returns true if it was. */
function spotRoll(d: Draft, u: MUnit, hex: HexId): boolean {
  const rules = d.content.rules.raiders!;
  const roll = die(d);
  const eliminated = rules.spotRolls.includes(roll);
  d.events.push({ type: "RaiderSpotted", unitId: u.id, side: u.side, hex, roll, eliminated, dice: [one("spot", roll, { side: otherSide(u.side), wins: rules.spotRolls, got: eliminated })] });
  if (eliminated) loseRaider(d, u);
  return eliminated;
}

function loseRaider(d: Draft, u: MUnit, reason = "raider lost") {
  // Commandos who travel with it share its fate (27.88).
  const with_ = escorted(d.s as GameState, u.id);
  d.s.raidersLost.push({ side: u.side, turn: d.s.clock.turn, stage: d.s.clock.stage });
  for (const x of [u, ...(with_ ? [with_] : [])]) {
    d.s.totals[x.side].unitsLost += 1;
    d.events.push({ type: "UnitEliminated", unitId: x.id, name: x.name, side: x.side, reason });
    delete d.s.units[x.id];
  }
}

/** A raider with CP to spare gets out of the way of a unit that comes into its hex (27.36). Returns true if it did. */
function slips(d: Draft, r: MUnit, mover: MUnit): boolean {
  const { content } = d;
  const state = d.s as GameState;
  const most = content.rules.raiders!.slipCp ?? 0;
  if (most <= 0) return false;
  const zoc = zocMap(content, state, mover.side);
  const foes = Object.values(state.units).filter((o) => o.side !== r.side && !o.raider).map((o) => o.hex);
  const near = (h: HexId) => foes.reduce((n, f) => Math.min(n, hexDistance(f, h)), 99);
  const ways = [...raiderReach(content, state, r as Unit).cost]
    .filter(([h, cp]) => h !== r.hex && cp <= most && !zoc.has(h))
    .sort((a, b) => near(b[0]) - near(a[0]) || a[1] - b[1] || a[0].localeCompare(b[0]))
    .slice(0, 8);
  if (ways.length === 0) return false;
  const { pick } = ask(d, r.side, { ask: "pick", about: "raiderSlips", hex: r.hex, options: [{ hex: r.hex }, ...ways.map(([hex]) => ({ hex }))], suggested: { ask: "pick", pick: 1 } });
  if (pick === 0) return false;
  const [to, cp] = ways[pick - 1]!;
  const from = r.hex;
  goTo(d, r, to, cp);
  d.events.push({ type: "RaiderSlipped", unitId: r.id, side: r.side, from, to });
  return true;
}

/** An enemy unit moved into hexes holding raiders: it spends a CP to look for each, once a Stage (27.44). */
export function searchForRaiders(d: Draft, mover: MUnit, path: readonly HexId[]) {
  const rules = d.content.rules.raiders;
  if (!rules || mover.raider || mover.raidedThisStage) return;
  for (const h of path.slice(1)) {
    const found = (Object.values(d.s.units) as MUnit[]).filter((r) => r.raider && !r.escort && r.side !== mover.side && r.hex === h && !slips(d, r, mover));
    if (found.length === 0) continue;
    // Its owner may leave them alone (27.44).
    const { pick } = ask(d, mover.side, { ask: "pick", about: "searchRaider", hex: h, options: [{ n: 0 }, { n: 1 }], suggested: { ask: "pick", pick: 1 } });
    if (pick === 0) continue;
    mover.raidedThisStage = true;
    mover.cpSpent += rules.spotCp;
    for (const r of found) spotRoll(d, r, h);
    return;
  }
}

/** Why the unit cannot give up a point to form a raider, or null. */
export function formRaiderError(content: GameContent, state: GameState, side: Side, unitId: string): string | null {
  const rules = content.rules.raiders;
  if (!rules) return "No desert raiders in this scenario";
  const u = state.units[unitId];
  if (!u || u.side !== side) return "Choose one of your units";
  if (!rules.nations[side].includes(u.nation)) return "This nation cannot form desert raiders (27.2)";
  if (u.morale < u.trainedMorale) return "Only fully trained units may form raiders (27.12)";
  if (!u.elements.some((e) => e.toe > 0 && elementType(content, e).kind === "recce")) return "Raiders are formed from recce or armoured car points (27.13)";
  const active = Object.values(state.units).filter((o) => o.side === side && o.raider && !o.escort).length;
  // Its place is free again in the Stage after the one it was lost in, so many Game-Turns later (27.16).
  const stages = (turn: number, stage: number) => turn * content.rules.stagesPerTurn + stage;
  const waiting = state.raidersLost.filter((l) => l.side === side && stages(state.clock.turn, state.clock.stage) <= stages(l.turn + rules.reformTurns, l.stage ?? 0)).length;
  if (active + waiting >= rules.maxPerSide[side]) return "No more raiders can be formed now (27.11, 27.16)";
  return null;
}

export function formRaider(d: Draft, side: Side, unitId: string) {
  const rules = d.content.rules.raiders!;
  const src = d.s.units[unitId]!;
  const e = src.elements.filter((x) => x.toe > 0 && elementType(d.content, x).kind === "recce").sort((a, b) => b.toe - a.toe)[0]!;
  e.toe -= 1;
  const id = `raider-${d.s.nextId++}`;
  d.s.units[id] = {
    ...(JSON.parse(JSON.stringify(src)) as MUnit),
    id,
    name: side === "commonwealth" ? "Long Range Desert Group" : "Sonderkommando Almasy",
    short: side === "commonwealth" ? "LRDG" : "DSA",
    size: "company",
    homeHex: src.hex,
    elements: [{ type: rules.raiderType, toe: 1, max: 1 }],
    startToe: 1,
    trucks: { light: 0, medium: 0, heavy: 0 },
    garrison: false,
    holdUntilAssaulted: false,
    members: [],
    assignedTo: null,
    formation: "battalion",
    attachLimit: null,
    reserve: 0,
    releasedFrom: 0,
    raider: true,
    revealed: false,
    raiderSupplyTurn: d.s.clock.turn,
    raiderWaterTurn: d.s.clock.turn,
    raidedThisStage: false,
  };
  // Raiders live on what they draw once a Game-Turn, not on a unit's stores and tanks (27.35, 27.38).
  delete d.s.units[id]!.log;
  delete d.s.units[id]!.lostToe;
  d.events.push({ type: "RaiderFormed", unitId: id, side, hex: src.hex });
}

export const RAID_TARGETS: readonly RaidTarget[] = ["dump", "pipeline", "airfield", "planes", "convoy"];

function enemySupplyAt(state: GameState, enemy: Side, hex: HexId): boolean {
  if (state.logistics) return state.logistics.dumps.some((x) => x.side === enemy && x.hex === hex);
  return Object.values(state.supply).some((s) => s.side === enemy && s.hex === hex);
}

/** An airfield the enemy uses or holds. */
function enemyField(state: GameState, enemy: Side, hex: HexId) {
  const f = state.air?.facilities.find((x) => x.hex === hex && x.kind === "airfield" && x.level > 0);
  if (!f) return undefined;
  return f.side === enemy || state.control[hex] === enemy || state.air!.squadrons.some((s) => s.side === enemy && s.hex === hex) ? f : undefined;
}

function grounded(state: GameState, enemy: Side, hex: HexId): number {
  return (state.air?.squadrons ?? []).filter((s) => s.side === enemy && s.hex === hex).reduce((n, s) => n + s.planes.reduce((m, p) => m + p.ready + p.unready, 0), 0);
}

/** Why there is nothing of that kind to raid in the hex, or null. */
function targetError(content: GameContent, state: GameState, side: Side, target: HexId, what: RaidTarget): string | null {
  const rules = content.rules.raiders!;
  const enemy = otherSide(side);
  const city = mapIndex(content).hexes.get(target)?.place?.majorCity;
  if (what === "dump") {
    if (city) return "Dumps in major cities cannot be raided (27.55)";
    return enemySupplyAt(state, enemy, target) ? null : "There is no enemy supply there";
  }
  if (Object.values(state.units).some((u) => u.side === enemy && u.hex === target && combatToe(content, u) > 0)) return "Enemy combat units guard it";
  switch (what) {
    case "pipeline":
      return rules.pipelineHits && state.logistics?.pipelines?.some((x) => x.side === enemy && x.hex === target) ? null : "There is no enemy pipeline there";
    case "airfield":
      if (city) return "Airfields in major cities cannot be raided (27.53)";
      if (!rules.airfieldHits || !enemyField(state, enemy, target)) return "There is no enemy airfield there";
      return state.air!.raided?.includes(`${state.clock.turn}:${target}`) ? "An airfield can be raided once a Game-Turn (27.53)" : null;
    case "planes": {
      if (city) return "Planes in major cities cannot be raided (27.54)";
      const kind = state.air?.facilities.find((x) => x.hex === target && (x.kind === "airfield" || x.kind === "strip"))?.kind;
      if (!rules.planeHits || (kind !== "airfield" && kind !== "strip")) return "There are no enemy planes to raid there";
      // A squadron's planes are its owner's secret (34.72): that it is based there is enough to go by.
      return state.air!.squadrons.some((s) => s.side === enemy && s.hex === target) ? null : "There are no enemy planes there";
    }
    case "convoy":
      return rules.convoyHits && state.logistics?.convoys.some((c) => c.side === enemy && c.hex === target && totalTrucks(c.trucks) > 0) ? null : "There is no enemy truck convoy there";
  }
}

/** Everything the raider could raid now, where it stands and next to it. */
export function raidTargets(content: GameContent, state: GameState, side: Side, unitId: string): { target: HexId; what: RaidTarget }[] {
  const u = state.units[unitId];
  if (!u) return [];
  return [u.hex, ...neighbourIds(u.hex)].flatMap((target) => RAID_TARGETS.filter((what) => raidError(content, state, side, unitId, target, what) === null).map((what) => ({ target, what })));
}

/** Why the raider cannot raid that hex now, or null. */
export function raidError(content: GameContent, state: GameState, side: Side, unitId: string, target: HexId, what: RaidTarget = "dump"): string | null {
  const rules = content.rules.raiders;
  const u = state.units[unitId];
  if (!rules || !u || u.side !== side || !u.raider) return "Only a desert raider can raid";
  if (u.escort) return "The raiders it travels with do that";
  // One raid a Stage, but planes and their airfield may be gone for together (27.54).
  const pair = (a: RaidTarget, b: RaidTarget) => (a === "airfield" && b === "planes") || (a === "planes" && b === "airfield");
  if (u.raidedThisStage && !(u.lastRaid && u.lastRaid.hex === target && pair(u.lastRaid.what, what))) return "A raider may raid once a Stage";
  if (target !== u.hex && !neighbourIds(u.hex).includes(target)) return "The target must be next to the raider";
  const none = targetError(content, state, side, target, what);
  if (none) return none;
  if (rules.raidCp > cpLeft(content, state, u)) return "Not enough CP left for a raid";
  return null;
}

/** A raider that can fall on a convoy as it drives into this hex (27.59), and what the way there costs it. */
export function ambusher(d: Draft, side: Side, hex: HexId): { readonly raider: Unit; readonly way: number } | null {
  const { content } = d;
  const rules = content.rules.raiders;
  if (!rules?.ambush || !rules.convoyHits) return null;
  const state = d.s as GameState;
  let best: { raider: Unit; way: number } | null = null;
  for (const u of Object.values(state.units)) {
    if (!u.raider || u.escort || u.side === side || u.letsPass || u.raidedThisStage || hexDistance(u.hex, hex) > rules.ambush.reach) continue;
    if (cpLeft(content, state, u) < rules.ambush.cp || Object.values(state.units).some((o) => o.side === side && o.hex === hex && combatToe(content, o) > 0)) continue;
    const way = raiderReach(content, state, u).cost.get(hex);
    if (way === undefined || way > rules.ambush.reach || way + rules.ambush.cp > cpLeft(content, state, u)) continue;
    if (!best || way < best.way || (way === best.way && u.id < best.raider.id)) best = { raider: u, way };
  }
  return best;
}

/** It stops the convoy, raids it, and gets away if it has the CP for it. Returns whether the convoy still has trucks. */
export function ambush(d: Draft, a: { readonly raider: Unit; readonly way: number }, convoyId: string, hex: HexId): boolean {
  const { content } = d;
  const rules = content.rules.raiders!;
  const u = d.s.units[a.raider.id]!;
  const from = u.hex;
  goTo(d, u, hex, a.way + rules.ambush!.cp);
  u.raidedThisStage = true;
  u.revealed = true;
  lightRaid(d, u.side, u, hex, "convoy", convoyId);
  if (d.s.units[u.id] && from !== hex) {
    const back = raiderReach(content, d.s as GameState, u as Unit).cost.get(from);
    if (back !== undefined && back <= rules.ambush!.awayCp) goTo(d, u, from, back);
  }
  return d.s.logistics!.convoys.some((c) => c.id === convoyId);
}

/** Raids on what no combat unit guards: one die (27.52-27.54, 27.57, 27.58). */
function lightRaid(d: Draft, side: Side, u: MUnit, target: HexId, what: Exclude<RaidTarget, "dump">, convoyId?: string) {
  const rules = d.content.rules.raiders!;
  const enemy = otherSide(side);
  const roll = die(d);
  const wins = { pipeline: rules.pipelineHits, airfield: rules.airfieldHits, planes: rules.planeHits, convoy: rules.convoyHits }[what] ?? [];
  const prey = what === "convoy" ? d.s.logistics!.convoys.find((x) => x.side === enemy && x.hex === target && totalTrucks(x.trucks) > 0 && (!convoyId || x.id === convoyId)) : undefined;
  // Men in the trucks shoot back: one more on the die, and a trap if they sit in every truck (27.58).
  const { men, full } = prey ? menAboard(d.content, d.s as GameState, prey as Convoy) : { men: 0, full: false };
  const got = men > 0 ? roll + 1 : roll;
  const hit = !full && wins.includes(got);
  const raiderLost = full || (men > 0 && got >= 6) || (what === "planes" && (rules.planeRaiderLost ?? []).includes(roll));
  let destroyed = 0;
  if (what === "airfield") (d.s.air!.raided ??= []).push(`${d.s.clock.turn}:${target}`);
  if (hit) {
    switch (what) {
      case "pipeline":
        d.s.logistics!.pipelines = d.s.logistics!.pipelines!.filter((x) => !(x.hex === target && x.side === enemy));
        destroyed = 1;
        break;
      case "airfield":
        d.s.air!.facilities.find((f) => f.hex === target && f.kind === "airfield")!.level -= 1;
        destroyed = 1;
        break;
      case "planes": {
        // At least a tenth (27.54), of the types the raiders pick; by themselves the most numerous.
        let left = Math.ceil((grounded(d.s as GameState, enemy, target) * (rules.planeLossPercent ?? 0)) / 100);
        destroyed = left;
        const parked = d.s.air!.squadrons.filter((s) => s.side === enemy && s.hex === target).flatMap((s) => s.planes);
        const count = (type: string) => parked.reduce((n, p) => n + (p.type === type ? p.ready + p.unready : 0), 0);
        while (left > 0) {
          const types = [...new Set(parked.map((p) => p.type))].filter((t) => count(t) > 0).sort((a, b) => count(b) - count(a) || a.localeCompare(b));
          if (types.length === 0) break;
          const { pick } = types.length < 2 ? { pick: 0 } : ask(d, side, { ask: "pick", about: "raidedPlanes", hex: target, options: types.map((type) => ({ type, n: Math.min(left, count(type)) })), suggested: { ask: "pick", pick: 0 } });
          for (const p of parked) {
            if (p.type !== types[pick]) continue;
            const ready = Math.min(left, p.ready);
            p.ready -= ready;
            const unready = Math.min(left - ready, p.unready);
            p.unready -= unready;
            left -= ready + unready;
          }
        }
        break;
      }
      case "convoy": {
        // The owner says which kind of truck is lost, then the raider what was on it (27.58).
        const c = prey!;
        const kinds = TRUCK_TYPES.map((t, i) => ({ t, n: i })).filter((x) => c.trucks[x.t] > 0);
        const truck = kinds.length < 2 ? 0 : ask(d, enemy, { ask: "pick", about: "raidedTruck", hex: target, options: kinds.map((x) => ({ n: x.n })), suggested: { ask: "pick", pick: 0 } }).pick;
        const type = kinds[truck]!.t;
        // The truck is as full as the convoy is on the whole, of the raider's kind as far as that goes.
        const fill = Math.min(1, loadFraction(d.content, c.trucks, c.cargo));
        const holds = d.content.rules.logistics!.trucks[type].capacity;
        const aboard = KINDS.map((k, i) => ({ k, n: i })).filter((x) => c.cargo[x.k] > 0).sort((a, b) => c.cargo[b.k] / holds[b.k] - c.cargo[a.k] / holds[a.k]);
        // Men can only be named where the convoy carries nothing else (27.58).
        const loads = aboard.length > 0 ? aboard.map((x) => x.n) : men > 0 ? [KINDS.length] : [];
        c.trucks[type] -= 1;
        if (loads.length > 0) {
          const cargo = loads.length < 2 ? 0 : ask(d, side, { ask: "pick", about: "raidedCargo", hex: target, options: loads.map((n) => ({ n })), suggested: { ask: "pick", pick: 0 } }).pick;
          const k = KINDS[loads[cargo]!];
          if (!k) loseRiders(d, c, Math.min(men, Math.max(1, Math.floor(d.content.rules.logistics!.trucks[type].infantry))));
          else {
            // Where there is less of that kind than the truck carried, the others make up the rest of its load, each by its share.
            const rest = Math.max(0, fill - c.cargo[k] / holds[k]);
            c.cargo[k] = Math.max(0, Math.floor((c.cargo[k] - fill * holds[k]) * 100) / 100);
            const others = KINDS.filter((x) => x !== k && c.cargo[x] > 0);
            const all = others.reduce((n, x) => n + c.cargo[x] / holds[x], 0);
            if (rest > 0 && all > 0) for (const x of others) c.cargo[x] = Math.floor(c.cargo[x] * Math.max(0, 1 - rest / all) * 100) / 100;
          }
          // What the trucks that are left cannot hold went with it too.
          const load = totalTrucks(c.trucks) > 0 ? loadFraction(d.content, c.trucks, c.cargo) : 0;
          if (load > 1) for (const x of KINDS) c.cargo[x] = Math.floor((c.cargo[x] / load) * 100) / 100;
        }
        d.s.replacements = d.s.replacements.filter((r) => r.toe > 0);
        d.s.logistics!.convoys = d.s.logistics!.convoys.filter((x) => totalTrucks(x.trucks) > 0);
        destroyed = 1;
        break;
      }
    }
  }
  const dice = [one("raidTarget", roll, { side, wins, got: hit, ...(men > 0 ? { mods: [{ why: "menAboard" as const, by: 1 }] } : {}) })];
  d.events.push({ type: "RaidResolved", unitId: u.id, side, target, what, destroyed, guardRoll: null, roll, ammoLost: 0, fuelLost: 0, dummiesExposed: 0, raiderLost, ...(convoyId ? { ambush: true as const } : {}), dice });
  if (raiderLost) loseRaider(d, u);
}

export function raid(d: Draft, side: Side, unitId: string, target: HexId, what: RaidTarget = "dump") {
  const { content } = d;
  const rules = content.rules.raiders!;
  const u = d.s.units[unitId]!;
  goTo(d, u, target, rules.raidCp);
  if (u.raidedThisStage) delete u.lastRaid;
  else u.lastRaid = { hex: target, what };
  u.raidedThisStage = true;
  u.revealed = true;
  if (what !== "dump") {
    lightRaid(d, side, u, target, what);
    return;
  }
  const enemy = otherSide(side);
  const guards = Object.values(d.s.units).filter((o) => o.side === enemy && o.hex === target && combatToe(content, o as Unit) > 0);
  const dice: DiceThrow[] = [];
  let guardRoll: number | null = null;
  let roll: number | null = null;
  let raiderLost = false;
  let ammoLost = 0;
  let fuelLost = 0;
  if (guards.length > 0) {
    // Past the guards first: two dice against their raw close-assault defence.
    const thrown = twoDice(d);
    guardRoll = thrown.sum;
    const defence = guards.reduce((n, g) => n + unitStrength(content, g as Unit).assaultDefense, 0);
    if (guardRoll <= defence) raiderLost = true;
    dice.push(added("raidGuards", thrown, { side, atLeast: Math.floor(defence) + 1, got: !raiderLost }));
  }
  let dummiesExposed = 0;
  if (!raiderLost) {
    roll = die(d);
    if (guards.length > 0 && rules.guardedDumpRaiderLost.includes(roll)) raiderLost = true;
    dice.push(one("raidDump", roll, { side, wins: rules.dumpHits, got: rules.dumpHits.includes(roll) }));
    // A dummy is found out whatever happens (27.56).
    for (const s of Object.values(d.s.supply)) {
      if (s.side !== enemy || s.hex !== target || !s.dummy) continue;
      delete d.s.supply[s.id];
      dummiesExposed++;
    }
    const logi = d.s.logistics;
    if (logi) {
      const real = logi.dumps.filter((x) => !(x.side === enemy && x.hex === target && x.dummy));
      dummiesExposed += logi.dumps.length - real.length;
      logi.dumps = real;
    }
    if (rules.dumpHits.includes(roll)) {
      for (const s of Object.values(d.s.supply)) {
        if (s.side !== enemy || s.hex !== target) continue;
        const a = Math.round((s.ammo * rules.dumpLossPercent) / 10) / 10;
        const f = Math.round((s.fuel * rules.dumpLossPercent) / 10) / 10;
        s.ammo -= a;
        s.fuel -= f;
        ammoLost += a;
        fuelLost += f;
      }
      for (const x of logi?.dumps ?? []) {
        if (x.side !== enemy || x.hex !== target) continue;
        for (const k of KINDS) {
          const n = Math.round(x[k] * rules.dumpLossPercent) / 100;
          x[k] = Math.round((x[k] - n) * 100) / 100;
          if (k === "ammo") ammoLost += n;
          if (k === "fuel") fuelLost += n;
        }
      }
    }
  }
  d.events.push({ type: "RaidResolved", unitId, side, target, guardRoll, roll, ammoLost, fuelLost, dummiesExposed, raiderLost, dice });
  if (raiderLost) loseRaider(d, u);
}

/** Hide the enemy's unrevealed raiders from a side's view. */
export function hiddenRaider(u: Unit, side: Side): boolean {
  return u.raider && u.side !== side && !u.revealed;
}
