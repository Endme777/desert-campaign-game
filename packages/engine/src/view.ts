/**
 * Per-side views. Clients and the AI only ever see their own side's view,
 * so nobody can cheat by accident.
 *
 * Hidden from the other side: log-sheet details (CP spent, cohesion, the
 * exact strength of each sub-unit), and what a supply unit carries, so
 * dummies cannot be told from real supply.
 */
import type { GameContent, Side } from "./content.js";
import type { HexId } from "./hex.js";
import type { GameState, IntelReport, SupplyUnit, Unit } from "./state.js";
import { hiddenRaider } from "./raiders.js";
import { knownDry } from "./logistics.js";
import { zocReach } from "./movement.js";
import { initialMembers } from "./organization.js";
import { armorOf, bareHeadquarters } from "./units.js";

export interface SideView {
  readonly side: Side;
  readonly state: GameState;
}

/**
 * The strength each battalion had when its formation entered play: one figure for each of its elements of a type, in
 * order. Keyed by the battalion's id, or by the unit's for what belongs to no battalion, so that a battalion is found
 * wherever it is attached later. This is the published order of battle, which both players can read.
 */
const nominalCache = new WeakMap<GameContent, Map<string, Map<string, number[]>>>();
function nominal(content: GameContent): Map<string, Map<string, number[]>> {
  let out = nominalCache.get(content);
  if (!out) {
    out = new Map();
    const setups = [...content.scenario.units, ...(content.scenario.reinforcements ?? []).map((r) => r.unit)];
    for (const u of setups) {
      const own = new Map<string, Map<string, number[]>>();
      for (const e of initialMembers(content, u).elements) {
        const key = e.group ?? u.id;
        const m = own.get(key) ?? new Map<string, number[]>();
        own.set(key, m);
        m.set(e.type, [...(m.get(e.type) ?? []), e.toe]);
      }
      for (const [key, m] of own) out.set(key, m);
    }
    nominalCache.set(content, out);
  }
  return out;
}

/**
 * An enemy unit as the viewer knows it. Players may know nothing of an enemy counter but what the rules give them
 * (3.61): the published order of battle, and what a patrol or air reconnaissance reported (16.51, 42.2). So each
 * battalion shows the strength it entered play with, or its full strength where the order of battle has none, and the
 * whole is scaled to the latest report. Losses, replacements and added guns stay unknown until then.
 */
function apparent(content: GameContent, state: GameState, side: Side, u: Unit): Unit["elements"] {
  // A headquarters without troops is plain to see: it stacks free and has no zone of control.
  if (bareHeadquarters(content, u)) return u.elements;
  const base = nominal(content);
  const seen = new Map<string, number>();
  // Where the guns stand is the owner's secret (12.12); who is pinned is not.
  const known = u.elements.filter((e) => !e.addOn).map(({ forward: _forward, ...e }) => e);
  let elements: Unit["elements"] = (known.length > 0 ? known : u.elements).map((e) => {
    const key = e.group ?? u.id;
    const nth = seen.get(`${key}|${e.type}`) ?? 0;
    seen.set(`${key}|${e.type}`, nth + 1);
    // Flak set aside for a game without the air rules is out of play for both sides, and both know it.
    if (e.max <= 0) return { ...e, toe: 0 };
    return { ...e, toe: base.get(key)?.get(e.type)?.[nth] ?? e.max };
  });
  // Battalions it lost are not known to be gone: they stay in the estimate.
  const main = u.lostToe ? elements.findIndex((e) => e.group !== undefined) : -1;
  if (main >= 0) elements = elements.map((e, i) => (i === main ? { ...e, toe: e.toe + u.lostToe! } : e));
  const seenOf = state.intel[side] ?? {};
  const whole = seenOf[u.id];
  if (whole) elements = scaled(content, elements, () => true, whole.toe);
  // What patrols told of single battalions in it, unless the whole was reported since (16.53).
  for (const m of u.members) {
    const r = seenOf[m.id];
    if (r && r.of === u.id && !(whole && later(whole, r))) elements = scaled(content, elements, (e) => e.group === m.id, r.toe);
  }
  return elements;
}

/** Would the side expect armor in the hex: from what it knows of the units there, or from a dummy it takes for tanks (14.23)? */
export function seemsArmored(content: GameContent, state: GameState, side: Side, hex: HexId): boolean {
  if (state.dummyTanks.some((t) => t.side !== side && t.hex === hex)) return true;
  return Object.values(state.units).some((u) => u.side !== side && u.hex === hex && !u.raider && apparent(content, state, side, u).some((e) => e.toe > 0 && armorOf(content, u, e) > 0));
}

const later = (a: IntelReport, b: IntelReport) => a.turn > b.turn || (a.turn === b.turn && a.stage > b.stage);

/** What the side was told about an enemy unit: a report on the whole, or put together from those on its battalions; `partial` if some of them are missing. */
export function reportOf(state: Pick<GameState, "intel">, side: Side, u: Unit): (IntelReport & { readonly partial?: true }) | undefined {
  const known = state.intel[side] ?? {};
  const whole = known[u.id];
  const parts = u.members.flatMap((m) => (known[m.id]?.of === u.id ? [known[m.id]!] : []));
  if (whole || parts.length === 0) return whole;
  const newest = parts.reduce((a, b) => (later(b, a) ? b : a));
  const biggest = parts.reduce((a, b) => (b.toe > a.toe ? b : a));
  const { name: _name, of: _of, ...rest } = biggest;
  return { ...rest, turn: newest.turn, stage: newest.stage, toe: parts.reduce((n, r) => n + r.toe, 0), ...(parts.length < u.members.length ? { partial: true as const } : {}) };
}

/** The entries that belong to it, spread over a reported strength. */
function scaled(content: GameContent, elements: Unit["elements"], belongs: (e: Unit["elements"][number]) => boolean, reported: number): Unit["elements"] {
  // A report leaves headquarters out, so they are not part of what it is spread over.
  const troops = (e: Unit["elements"][number]) => belongs(e) && content.elementTypes[e.type]?.kind !== "hq";
  const total = elements.reduce((n, e) => n + (troops(e) ? e.toe : 0), 0);
  if (total <= 0) return elements;
  // Whole points, adding up to the report; a unit still on the map has something left, whatever a report said.
  const to = Math.max(1, reported);
  let sum = 0;
  let given = 0;
  return elements.map((e) => {
    if (!troops(e)) return e;
    sum += e.toe;
    const upTo = Math.round((sum * to) / total);
    const toe = upTo - given;
    given = upTo;
    return { ...e, toe };
  });
}

export function viewFor(state: GameState, side: Side, content?: GameContent): SideView {
  // Seen a second time, estimates of the enemy would come out different.
  if (state.seenBy === side) return { side, state };
  const units: Record<string, Unit> = {};
  for (const [id, u] of Object.entries(state.units)) {
    // Enemy desert raiders are not on the map until they show themselves (27.31).
    if (hiddenRaider(u, side)) continue;
    if (u.side === side) {
      units[id] = u;
      continue;
    }
    const { log: _log, lostToe: _lostToe, combatCp: _combatCp, guardsFrom: _guardsFrom, kit: _kit, ...rest } = u;
    units[id] = { ...rest, ...(content ? { elements: apparent(content, state, side, u) } : {}), cpSpent: 0, cohesion: 0, fuelPaidTo: 0, outOfAmmo: false, ammoShare: undefined };
  }
  // Enemy dumps and convoys are seen, not what they hold, nor which dumps are dummies (54.12).
  const logistics = state.logistics && {
    ...state.logistics,
    dumps: state.logistics.dumps.map((x) => (x.side === side ? x : { ...x, ammo: 0, fuel: 0, stores: 0, water: 0, dummy: false, loose: false })),
    convoys: state.logistics.convoys.map((c) => (c.side === side ? c : { ...c, cargo: { ammo: 0, fuel: 0, stores: 0, water: 0 }, cpSpent: 0, forTroops: undefined })),
    ...(state.logistics.landed ? { landed: state.logistics.landed.filter((x) => x.side === side) } : {}),
    // A poisoned well is the poisoner's secret until the enemy finds out (52.16).
    ...(state.logistics.coasters && side !== "axis" ? { coasters: undefined, rearFirst: undefined } : {}),
    ...(state.logistics.poisoned ? { poisoned: state.logistics.poisoned.filter((x) => x.side === side || x.revealed) } : {}),
    // So is a well drawn dry, until the enemy tries it (52.14).
    depleted: state.logistics.depleted.filter((h) => knownDry(state, side, h)),
    ...(state.logistics.depletedBy ? { depletedBy: state.logistics.depletedBy.filter((x) => x.side === side || x.revealed) } : {}),
  };
  // Enemy squadron bases are seen; what planes and pilots they hold, and the missions they were given, are not (34.72).
  const air = state.air && {
    ...state.air,
    squadrons: state.air.squadrons.map((s) => (s.side === side ? s : { ...s, planes: [], pilots: [], returning: [], loads: undefined, repairing: undefined, field: undefined })),
    // Where things stand on Malta is its owner's secret (44.15).
    ...(side === "axis" ? { maltaAaAt: undefined } : {}),
    missions: state.air.missions.filter((m) => m.side === side),
    ...(state.air.stranded ? { stranded: state.air.stranded.filter((x) => x.side === side) } : {}),
    ...(state.air.captured ? { captured: state.air.captured.filter((x) => x.side === side) } : {}),
    ...(state.air.strategic
      ? {
          strategic: {
            ...state.air.strategic,
            squadrons: state.air.strategic.squadrons.filter((id) => state.air!.squadrons.find((s) => s.id === id)?.side === side),
            missions: state.air.strategic.missions.filter((m) => state.air!.squadrons.find((s) => s.id === m.squadronId)?.side === side),
          },
        }
      : {}),
  };
  const supply: Record<string, SupplyUnit> = {};
  for (const [id, s] of Object.entries(state.supply)) {
    supply[id] = s.side === side ? s : { id: s.id, side: s.side, hex: s.hex, ammo: 0, fuel: 0, dummy: false, ...(s.parked ? { parked: 1 } : {}) };
  }
  // Each side sees only what its own patrols found.
  const intel = { axis: {}, commonwealth: {}, [side]: state.intel[side] } as GameState["intel"];
  // Enemy minefields look alike until entered; what the enemy is building is secret (3.62).
  const minefields = state.minefields.map((m) => (m.side === side || m.revealed ? m : { ...m, dummy: false }));
  const projects = state.projects.filter((p) => p.side === side);
  // The dice state is never shown: knowing it would reveal future rolls.
  // Dummy tank battalions exist only in their owner's notes (16.42).
  // Where the enemy means to take his prisoners is his own business.
  const prisoners = state.prisoners.map((g) => {
    if (g.captor === side || !g.order) return g;
    const { order: _order, ...seen } = g;
    return seen;
  });
  const replacements = state.replacements.map((r) => {
    if (r.side === side || (r.order === undefined && !r.ride)) return r;
    const { order: _order, ride: _ride, ...seen } = r;
    return seen;
  });
  const dummyTanks = state.dummyTanks.filter((t) => t.side === side);
  // What the Axis has planned against the fleet is known when it happens (30.42, 32.72).
  const fleetRaids = side === "axis" ? state.fleetRaids : state.fleetRaids?.raided ? { raided: true as const } : undefined;
  // Zones of control are found on the map, whatever the strengths behind them.
  const enemy = side === "axis" ? "commonwealth" : "axis";
  const zocSeen = content ? { [enemy]: Object.fromEntries([...zocReach(content, state, enemy)].sort((a, b) => a[0].localeCompare(b[0]))) } : undefined;
  // What is to go by rail or sea is known only when it goes.
  const travel = state.travel?.filter((o) => o.side === side);
  // Nor does anyone see into the boxes off the map.
  const offMap = state.offMap?.filter((o) => o.unit.side === side);
  // So are the ports its reinforcements will land at.
  const { divert, diverted: _diverted, ...rest } = state;
  const landings = divert && content?.scenario.diversion?.side === side ? { divert } : {};
  // The enemy's planned replacements are its own secret.
  const production = state.production && {
    ...state.production,
    due: state.production.due.filter((x) => x.side === side),
    ...(state.production.held ? { held: state.production.held.filter((x) => x.side === side) } : {}),
    log: state.production.log.filter((l) => content?.rules.production?.items.find((i) => i.id === l.item)?.side === side),
  };
  // Where the enemy might have put its forces, and which of its dumps are free to place, is its own business.
  // So is what it is asked in the middle of a command.
  const p = state.pending;
  const pending: GameState["pending"] =
    p.kind === "setup" && p.side !== side ? { kind: p.kind, side: p.side, pieces: [], then: p.then } : p.kind === "question" && p.side !== side ? { ...p, question: { ask: "barrage", guns: [], suggested: { ask: "barrage", barrages: [] } } } : p;
  // A command stopped at a choice is kept with the whole game as it was before it.
  const { resume: _resume, fleetRaids: _raids, halted, ...open } = rest;
  const mine = halted && state.units[halted.unitId]?.side === side ? { halted } : {};
  // How much the enemy's convoys can carry is not known.
  const { tonnage: _tonnage, ...openRolls } = state.rolls ?? {};
  const rolls = side === "axis" ? state.rolls : openRolls;
  // Which of its losses the enemy can make good is its own business.
  const lost = state.lost?.filter((x) => x.unit.side === side);
  // So are its refits.
  const refits = state.refits?.filter((x) => Object.values(state.units).some((u) => u.side === side && (u.id === x.regimentId || u.members.some((m) => m.id === x.regimentId))));
  const squadsLost = state.squadsLost?.filter((x) => x.side === side);
  return { side, state: { ...open, ...landings, ...mine, ...(fleetRaids ? { fleetRaids } : {}), ...(lost ? { lost } : {}), ...(refits ? { refits } : {}), ...(travel ? { travel } : {}), ...(offMap ? { offMap } : {}), ...(squadsLost ? { squadsLost } : {}), pending, units, supply, ...(state.rolls ? { rolls } : {}), ...(production ? { production } : {}), ...(zocSeen ? { zocSeen } : {}), ...(logistics ? { logistics } : {}), ...(air ? { air } : {}), intel, minefields, projects, prisoners, replacements, dummyTanks, rng: { s: 0 } } };
}
