/**
 * The rules engine's public surface: commands in, events out.
 *
 * Core principle: automate everything that is not a decision. After every
 * command the engine runs on by itself through every step where the side to
 * act has nothing to choose, and stops only at the next real decision.
 *
 * Sequence of one Operations Stage, as implemented:
 * - at the start of a Game-Turn: initiative, then new supply;
 * - the initiative holder chooses who acts first, then rolls the weather;
 * - each side in turn runs its movement and combat phase: movement
 *   segments and combat segments alternate until nothing can move;
 *   then its supply convoys and replacement points move, the Commonwealth
 *   railway runs, and its wrecks are towed and repaired;
 * - at the end of the Stage, units that did nothing recover cohesion.
 */
import { buildDummyDump, buildDump, dummyDumpError, dumpError } from "./fieldworks.js";
import { makeHistoricalShift } from "./organization.js";
import { rebuild, rememberLost } from "./rebuild.js";
import type { OptionalRules } from "./state.js";
import { addAntiTank } from "./antitank.js";
import { americanTanks, sendUpgrade } from "./upgrades.js";
import { advanceRefits, checkRefits, startRefit } from "./refits.js";
import type { Command, GameEvent } from "./commands.js";
import type { GameContent, Reinforcement, Side, StartingWorks, TruckType, UnitSetup } from "./content.js";
import { otherSide, SIDES } from "./content.js";
import type { Draft, Mut } from "./draft.js";
import type { DiceThrow } from "./dice.js";
import { one } from "./dice.js";
import { ask, Asked, TOPICS, answerError } from "./questions.js";
import { begin, die, keepRolls } from "./draft.js";
import { antiAirRemoved, removeAntiAir } from "./antiair.js";
import { placeStartForts, startFortsDecision } from "./startforts.js";
import { finishSetup, loadSetup, placeSetup, reorganizeSetup, resetSetup, setupDecision, setupPoints, shareSetup, trucksSetup } from "./setup.js";
import type { HexId } from "./hex.js";
import { neighbourIds, canonicalHexId, hexDistance, isMapHex } from "./hex.js";
import { mapIndex } from "./map-index.js";
import { canMove, cpBudget, endsOnRoad, enemyCombatHexes, fitsStack, legalDestinations, reachableHexes, pathTo, reactionCandidates, reactionHexes, retreatHexes, sharingMoveMaps, zocMap } from "./movement.js";
import { giveUp, sendCaptured } from "./captured.js";
import { captureConvoysAt, captureLoneConvoys, convoyOrderError, convoysReact, hasConvoys, moveConvoys, resetConvoys } from "./convoys.js";
import { blowDump, blowError, destroyPipelinesAt, poisonError, poisonWell, siphon, siphonError } from "./fieldworks.js";
import { groundUnitsReact, loadError, movePilot, movePilotError, raiseSquadron, raiseSquadronError, setLoad, takeOverPlanes } from "./squadrons.js";
import { emergencyFlight, moveSquadron, moveSquadronError, transferError, transferPlanes } from "./air.js";
import { assignStrategic, maltaLevels, maltaRaid, maltaRaidError, maltaRaidPossible, offMapRebuild, rebaseBombers, recoverStrategic, strategicCandidates, strategicError } from "./air.js";
import { airAvailable, airMissionError, airReinforcements, airWithdrawals, pilotArrivals, assignAirMissions, createAir, flyMissions, maintainAircraft, overrunSquadrons, portsRecover, sandstormOnBases, squadronsReady } from "./air.js";
import { airlift, airliftError, bringRollingStock, cancelTravel, carryOut, orderTravel, passRail, rollingStockError, travelError } from "./travel.js";
import { coasterError, orderCoaster, sailCoasters, coastalShipping, openBizerta, openLanes, initShipping, navalPlanError, navalStage, planNaval, railHaul, rearDeliveries, resetPorts, unloadShips } from "./shipping.js";
import {
  abstractTruckLosses,
  captureDumpsAt,
  clampCarried,
  sweepLoose,
  createLogistics,
  distributeStores,
  distributeSupplies,
  distributeWater,
  evaporate,
  keepsOutOfZoc,
  newUnitLogistics,
  payMoveFuel,
  rainRefillsWells,
  removeStarved,
  storeLanded,
  waterVehicles,
} from "./logistics.js";
import { seedRng } from "./rng.js";
import type { Answer, BrokenDown, CombatOrders, Decision, GameState, Unit, Works } from "./state.js";
import {
  caughtFallingBack,
  clearPins,
  fallBackHex,
  assaultError,
  owed,
  previewDifferential,
  combatTargets,
  removeDestroyed,
  resolveAssaults,
  assaulted,
  dryUnitsGiveUp,
  readyGuns,
  readyShips,
  shoreAlert,
  shoreUnits,
  resolveBarragePhase,
  retreatChoices,
  retreatOthers,
  surrender,
  validateOrders,
  zocObligations,
} from "./combat.js";
import { moveBreakdown } from "./breakdown.js";
import { assignNext, carrySupply, destroySupply, motorize, motorizeError, orderSupply, pool, setPool, shiftSupply, loadTrucks, supplyArrivals, supplyFlees, supplyStage } from "./depots.js";
import { parkTrucks, simpleAir } from "./airsupply.js";
import { captureSupplyAt, createSupplyUnits, draw, motorizationLosses, railMove, truckConvoys } from "./supply.js";
import { destroyFacility, destroyFacilityError, reopenFacilities } from "./sites.js";
import { siteTargets, worthAsking } from "./shelling.js";
import { captureHeadquarters } from "./headquarters.js";
import { carryReserve, noteOverwork, sendReserve, squadTowingError } from "./squads.js";
import { combatToe, fuelPerBlock, isCombatUnit, unitCpa } from "./units.js";
import { earlyVictory, holdsSuddenDeath, victoryResult } from "./victory.js";
import { determineWeather } from "./weather.js";
import { patrolOptions, resolvePatrols, validatePatrols } from "./patrol.js";
import { replacementArrivals, trainingStep, withdrawals } from "./training.js";
import { heldUnits, releaseError, releaseHeld } from "./holds.js";
import { returnWithdrawn, returnWithdrawnError, voluntaryWithdrawError, withdrawVoluntarily } from "./voluntary.js";
import { NO_SUPPLIES, TRUCK_TYPES } from "./logistics.js";
import { marshFate, recover, recoverError } from "./marsh.js";
import { divert, divertError, landsElsewhere } from "./divert.js";
import { planProduction, openingPlan, productionArrivals, productionDecision, productionError } from "./production.js";
import { layOutMalta, maltaAaDiversion, maltaRebuild } from "./malta.js";
import { marchOffMap, offMapMarches } from "./offmap.js";
import { shiftTrucks } from "./trucks.js";
import { defends, pointHexes, standDown, standUp } from "./recruits.js";
import { checkEscapes, formGuards, movePrisoners, orderPrisoners, returnGuards, recapture, returningPrisoners } from "./prisoners.js";
import { assignFleet, createShips, fleetArrivals, fleetDecision, fleetRaids, fleetStageEnd, hulkTarget, planChariots, planHarborAttack } from "./fleet.js";
import { initiativeRating, isRommel, raidRommel, rommelAfterMove, rommelEscapes, rommelGermanyCheck, rommelRaidError, rommelStageStart } from "./rommel.js";
import { afterRaiderMove, formRaider, formRaiderError, raid, raidError, searchForRaiders, thirstyRaiders } from "./raiders.js";
import { commandoStageEnd, embark, embarkError, escortFor, joinRaider, land, landError, leaveRaider, leaveRaiderError, planeRaidError, raidPlanes } from "./commandos.js";
import { constructionError, constructionStep, enterMinefields, liftRevealedDummies, startConstruction } from "./construction.js";
import { inPlay, unitChanges, announceChartPeriod, assign, attach, battleGroupError, chartPeriodChanges, defaultFormation, defaultNation, detach, formBattleGroup, initialMembers, partsNextTo, unassign } from "./organization.js";
import { absorbReplacements, captureWrecks, moveReplacements, orderReplacements, overrunReplacements, repairPhase, resetTowing, START_WRECK } from "./repair.js";

export interface GameOptions {
  /** Play the full Logistics Game (48-57) instead of abstract supply units. */
  readonly logistics?: boolean;
  /** Play the Air Game (33-46); it needs the Logistics Game. */
  readonly air?: boolean;
  /** Optional rules chosen at the start. */
  readonly optional?: OptionalRules;
  /** Sides that place their own forces where the scenario leaves it to them, in this order; the others start as it suggests. */
  readonly setup?: readonly Side[];
}

/** The optional rules chosen, with only those switched on kept; null if none. Aces and refits need the Air Game. */
function optionalRules(content: GameContent, options: GameOptions): OptionalRules | null {
  const o = options.optional ?? {};
  const kept: { -readonly [K in keyof OptionalRules]: OptionalRules[K] } = {};
  if (o.historicalShifts) kept.historicalShifts = true;
  if (o.refitPerPlane && options.air) kept.refitPerPlane = true;
  if (o.aces && options.air && !content.scenario.noAces) kept.aces = true;
  return Object.keys(kept).length > 0 ? kept : null;
}

/** Can this content be played with the full Logistics Game? */
export function logisticsAvailable(content: GameContent): boolean {
  return content.rules.logistics !== undefined && content.scenario.logistics !== undefined;
}

/** Roads and railroad that are finished, or destroyed, when the scenario begins. */
function startWorks(built: StartingWorks | undefined): Works | undefined {
  if (!built) return undefined;
  const list = (hexes: readonly HexId[] | undefined) => (hexes?.length ? hexes.map(canonicalHexId) : undefined);
  const [roads, rails, railsCut] = [list(built.roads), list(built.rails), list(built.railsCut)];
  if (!roads && !rails && !railsCut) return undefined;
  return { ...(roads ? { roads } : {}), ...(rails ? { rails } : {}), ...(railsCut ? { railsCut } : {}) };
}

function startPipelines(content: GameContent) {
  const list = content.scenario.start?.pipelines;
  return list?.length ? { pipelines: list.map((p) => ({ side: p.side, hex: canonicalHexId(p.hex) })) } : {};
}

export function createGame(content: GameContent, seed: number, options: GameOptions = {}): { state: GameState; events: GameEvent[] } {
  mapIndex(content); // validate the map once, up front
  const full = options.logistics === true;
  if (full && !logisticsAvailable(content)) throw new Error("This scenario cannot be played with the Logistics Game");
  if (options.air && !airAvailable(content, full)) throw new Error("The Air Game needs the scenario's air set-up");
  const units: Record<string, Unit> = {};
  for (const u of content.scenario.units) {
    if (units[u.id]) throw new Error(`Duplicate unit ${u.id}`);
    let unit = newUnit(content, u);
    if (content.scenario.holds?.some((g) => g.units.includes(u.id))) unit = { ...unit, held: true };
    // Vehicles broken down at the start leave the unit for a wreck in the same hex (61.38).
    for (const b of content.scenario.brokenDown ?? []) {
      if (b.unitId !== u.id) continue;
      let left = b.toe;
      unit = {
        ...unit,
        elements: unit.elements.map((e) => {
          if (e.type !== b.type || left <= 0) return e;
          const t = Math.min(e.toe, left);
          left -= t;
          return { ...e, toe: e.toe - t };
        }),
      };
    }
    // Raiders live on what they draw once a Game-Turn, not on a unit's own stores (27.35).
    units[u.id] = full && !unit.raider ? { ...unit, log: newUnitLogistics(content, unit, true) } : unit;
  }
  const startWrecks: BrokenDown[] = (content.scenario.brokenDown ?? []).map((b, i) => {
    const side = b.unitId ? units[b.unitId]?.side : b.side;
    if (!side || !content.elementTypes[b.type]) throw new Error(`Broken-down vehicles at ${b.hex}: name a unit in play or a side, and a known type`);
    return { id: `${START_WRECK}${i + 1}`, side, origin: side, hex: canonicalHexId(b.hex), unitId: b.unitId ?? "", type: b.type, toe: b.toe, destroyed: false, towed: false };
  });
  for (const r of content.scenario.reinforcements ?? []) {
    if (units[r.unit.id] || content.scenario.reinforcements!.filter((o) => o.unit.id === r.unit.id).length > 1) throw new Error(`Duplicate unit ${r.unit.id}`);
    newUnit(content, r.unit); // validated now, placed on arrival
  }
  const supply = full ? {} : createSupplyUnits(content, options.air === true);
  const logistics = full ? { ...createLogistics(content, options.air === true), ...initShipping(content), ...startPipelines(content) } : undefined;
  const control: Record<string, Side> = {};
  for (const [h, s] of Object.entries(content.scenario.control)) control[canonicalHexId(h)] = s;
  const first = content.scenario.fixedInitiative?.[content.scenario.firstTurn] ?? "axis";
  const built = content.scenario.start;
  const state: GameState = {
    scenarioId: content.scenario.id,
    lastTurn: content.scenario.lastTurn,
    clock: { turn: content.scenario.firstTurn, stage: content.scenario.firstStage ?? 1, activeSide: first, half: 0, segment: 1 },
    rng: seedRng(seed),
    units,
    supply,
    ...(logistics ? { logistics } : {}),
    // The trucks at the air facilities count among the motorization points (47.52).
    ...(!full && options.air && content.scenario.convoyTrucksAir ? { motorization: { ...content.scenario.convoyTrucksAir } } : {}),
    ...(options.air ? { air: createAir(content, options.optional?.aces === true) } : {}),
    ...(optionalRules(content, options) ? { optional: optionalRules(content, options)! } : {}),
    brokenDown: startWrecks,
    replacements: setupPoints(content),
    intel: { axis: {}, commonwealth: {} },
    stageCombat: { assaulted: [], barraged: [] },
    minefields: (built?.minefields ?? []).map((m, i) => ({ id: `mf-start-${i + 1}`, side: m.side, hex: canonicalHexId(m.hex), dummy: m.dummy ?? false, revealed: false })),
    dummyTanks: [],
    fortLevels: Object.fromEntries(Object.entries(built?.forts ?? {}).map(([h, level]) => [canonicalHexId(h), level])),
    ...(startWorks(built) ? { works: startWorks(built)! } : {}),
    projects: [],
    prisoners: (built?.prisoners ?? []).map((p, i) => {
      if (units[p.guard]?.hex !== canonicalHexId(p.hex)) throw new Error(`Prisoners at ${p.hex}: the guard ${p.guard} is not there`);
      return { id: `pow-start-${i + 1}`, captor: p.captor, side: otherSide(p.captor), hex: canonicalHexId(p.hex), points: p.points, guardId: p.guard };
    }),
    returning: [],
    raidersLost: [],
    ships: createShips(content, { turn: content.scenario.firstTurn, stage: content.scenario.firstStage ?? 1 }),
    rommelAway: false,
    control,
    initiative: first,
    order: [first, otherSide(first)],
    pendingCombat: null,
    totals: { axis: { toeLost: 0, prisoners: 0, unitsLost: 0 }, commonwealth: { toeLost: 0, prisoners: 0, unitsLost: 0 } },
    nextId: Object.keys(supply).length + (logistics ? logistics.dumps.length + logistics.convoys.length : 0) + 1,
    result: null,
    pending: { kind: "initiative", side: first },
  };
  const d = begin(content, state);
  removeAntiAir(d);
  // A scenario that opens after the first Stage rolls that Game-Turn's pilot arrivals now (61.42).
  if (d.s.air && (content.scenario.firstStage ?? 1) !== 1) pilotArrivals(d, true);
  const setup = setupDecision(content, d.s as GameState, options.setup ?? []);
  if (setup) return { state: { ...(d.s as GameState), pending: setup }, events: d.events };
  return { state: openPlay(d), events: d.events };
}

/** The set-up is done: the first Game-Turn begins. */
function openPlay(d: Draft): GameState {
  d.s.pending = { kind: "initiative", side: d.s.clock.activeSide };
  loadTrucks(d.content, d.s as GameState, d.s.units as Record<string, Unit>);
  startTurn(d, false);
  const settled = settle(d);
  // Starting fortifications are placed before anything else happens (61.6).
  return d.content.scenario.startForts ? { ...settled, pending: startFortsDecision(d.content, settled.pending) } : settled;
}

/** Organization Phase of the Logistics Game, after the weather: evaporation in the heat, rain on the wells, water, then supply distribution. */
function logisticsOrganization(d: Draft) {
  if (!d.s.logistics) return;
  const w = d.s.weather;
  if (w?.kind === "hot") evaporate(d, true);
  if (w?.kind === "rainstorm") rainRefillsWells(d, w.sections);
  // The scenario's first Stage counts as already watered: the set-up places troops, not their water.
  const opening = d.s.clock.turn === d.content.scenario.firstTurn && d.s.clock.stage === (d.content.scenario.firstStage ?? 1);
  if (opening) for (const u of Object.values(d.s.units)) if (u.log) u.log.vehiclesWatered = true;
  storeLanded(d);
  if (!opening) distributeWater(d);
  removeStarved(d);
  distributeSupplies(d);
}

export type ApplyResult =
  | { readonly ok: true; readonly state: GameState; readonly events: readonly GameEvent[] }
  | { readonly ok: false; readonly error: string };

/** Validate and apply one command. Never mutates `state`. */
export function apply(content: GameContent, state: GameState, cmd: Command): ApplyResult {
  // Whom to ask is each side's own setting, whoever's turn it is.
  if (cmd.type === "SetAsks") {
    if (!cmd.topics.every((t) => TOPICS.includes(t))) return fail("No such choice");
    const asks = { ...state.asks, [cmd.side]: TOPICS.filter((t) => cmd.topics.includes(t)) };
    // A command already waiting for an answer goes on as it began.
    return { ok: true, state: { ...state, asks }, events: [] };
  }
  if (cmd.type === "Answer") {
    const p = state.pending;
    const r = state.resume;
    if (p.kind !== "question" || !r) return fail("Nothing to answer");
    if (cmd.side !== p.side) return fail(`It is ${p.side}'s decision, not ${cmd.side}'s`);
    const err = answerError(p.question, cmd.answer);
    if (err) return fail(err);
    return run(content, r.start, r.cmd, [...r.answers, cmd.answer], r.told);
  }
  return run(content, state, cmd, [], 0);
}

/** Carry a command out from its start with the answers given so far; `told` of its events are known already. */
function run(content: GameContent, start: GameState, cmd: Command, answers: readonly Answer[], told: number): ApplyResult {
  const d: Draft = { ...begin(content, start), asking: { answers, next: 0 } };
  try {
    const r = execute(content, start, cmd, d);
    return r.ok && told > 0 ? { ...r, events: r.events.slice(told) } : r;
  } catch (e) {
    if (!(e instanceof Asked)) throw e;
    d.s.pending = { kind: "question", side: e.side, question: e.question } as never;
    d.s.resume = { start, cmd, answers, told: d.events.length } as never;
    return { ok: true, state: d.s as GameState, events: d.events.slice(told) };
  }
}

function execute(content: GameContent, state: GameState, cmd: Command, d: Draft): ApplyResult {
  const p = state.pending;
  if (p.kind === "gameOver") return fail("The game is over");
  if (cmd.side !== p.side) return fail(`It is ${p.side}'s decision, not ${cmd.side}'s`);
  switch (cmd.type) {
    case "ChooseOrder": {
      if (p.kind !== "initiative") return fail("Not choosing the order now");
      const first = cmd.goFirst ? cmd.side : otherSide(cmd.side);
      d.s.order = [first, otherSide(first)];
      d.events.push({ type: "OrderChosen", first });
      assignNext(d);
      determineWeather(d);
      sandstormOnBases(d);
      logisticsOrganization(d);
      // Organization Phase: replacement points join their units. Commonwealth formations whose make-up shrinks have
      // to give up units in the coming Reorganization Segment (19.25).
      advanceRefits(d);
      absorbReplacements(d);
      announceChartPeriod(d);
      // Commonwealth Fleet Phase, when there are ships to send out.
      planHarborAttack(d);
      const fleet = fleetDecision(content, d.s as GameState);
      if (fleet) {
        d.s.pending = { kind: "fleet", side: "commonwealth", ships: fleet.ships, hexes: fleet.hexes, malta: fleet.malta };
        break;
      }
      beginOperations(d);
      break;
    }
    case "MoveUnit": {
      if (p.kind !== "movement") return fail("Not in a movement segment");
      if (cmd.side === "commonwealth") chartPeriodChanges(d);
      delete d.s.halted;
      const err = advance(d, state, cmd.unitId, canonicalHexId(cmd.to), cmd.side);
      if (err) return fail(err);
      break;
    }
    case "React": {
      if (p.kind !== "reaction") return fail("Nothing to react to");
      const before = enemyCombatHexes(content, state, d.s.clock.activeSide);
      for (const m of cmd.moves) {
        const { memberId } = m;
        if (memberId ? !p.parts?.some((x) => x.unitId === m.unitId && x.memberId === memberId) : !p.units.includes(m.unitId)) return fail(`${memberId ?? m.unitId} cannot react now`);
        if (memberId) {
          const no = detach(d, cmd.side, m.unitId, memberId, (u) => unitCpa(content, u), true);
          if (no) return fail(no);
        }
        const id = memberId ?? m.unitId;
        const err = moveUnit(d, id, canonicalHexId(m.to), cmd.side, true);
        if (err) return fail(err);
        // Reacting does not count as the unit's move in the enemy's segment.
        if (d.s.units[id]) d.s.units[id]!.movedThisSegment = false;
      }
      noteVacated(d, before, d.s.clock.activeSide);
      d.s.pending = { kind: "movement", side: d.s.clock.activeSide, movableUnits: [] };
      // The mover decides again whether and where to go on, but it cannot stay where there is no room for it.
      const { halted } = d.s;
      const mover = halted ? (d.s.units[halted.unitId] as Unit | undefined) : undefined;
      if (halted && mover && crammed(content, d.s as GameState, mover)) {
        delete d.s.halted;
        advance(d, snapshot(d), mover.id, halted.to, mover.side);
      }
      break;
    }
    case "EndMovement": {
      if (p.kind !== "movement") return fail("Not in a movement segment");
      if (cmd.side === "commonwealth") chartPeriodChanges(d);
      endMovement(d, cmd.fight === true);
      break;
    }
    case "EndPhase": {
      if (p.kind !== "movement" && p.kind !== "combat") return fail("Nothing to end now");
      if (cmd.side === "commonwealth") chartPeriodChanges(d);
      if (owed(content, state, { side: cmd.side, assaults: [], barrages: [] }).length > 0) return fail("You announced a close assault and have to make it");
      // Stopping before anything moves in a later round, there is no further Combat Segment: who attacked in the last one stays put.
      if (!(p.kind === "movement" && d.s.clock.segment > 1 && !Object.values(d.s.units).some((u) => u.side === cmd.side && u.movedThisSegment)))
        {
          const none: CombatOrders = { side: cmd.side, assaults: [], barrages: [] };
          // The guns on the coast and the wreck in the harbor do not wait for an order to fire at the ships (30.35, 30.39).
          if (shoreAlert(content, state, otherSide(cmd.side)) || hulkTarget(content, state, cmd.side)) {
            resolveBarragePhase(d, none);
            clearPins(d);
            removeDestroyed(d, "destroyed");
          }
          resolveAssaults(d, none);
        }
      endPhase(d);
      break;
    }
    case "SubmitCombat": {
      if (p.kind !== "combat") return fail("Not in a combat segment");
      const orders: CombatOrders = {
        side: cmd.side,
        assaults: cmd.assaults.map((a) => ({ ...a, target: canonicalHexId(a.target), ...(a.also ? { also: canonicalHexId(a.also) } : {}) })),
        barrages: cmd.barrages.map((b) => ({ ...b, target: canonicalHexId(b.target) })),
        ships: (cmd.ships ?? []).map((s) => ({ ...s, target: canonicalHexId(s.target) })),
      };
      const err = validateOrders(content, state, orders);
      if (err) return fail(err);
      const [due] = owed(content, state, orders);
      if (due) return fail(`${state.units[due.unitId]!.name} announced a close assault on ${due.hexes.join(" or ")} and has to make it`);
      const quiet = orders.assaults.length === 0 && orders.barrages.length === 0 && orders.ships!.length === 0;
      // The other side's guns may fire all the same, if it wants to lay them itself (12.0).
      const other = otherSide(cmd.side);
      if (quiet && !(state.asks?.[other]?.includes("barrage") && (readyGuns(content, state, other).length > 0 || readyShips(content, state, other).length > 0)) && !shoreAlert(content, state, other) && !hulkTarget(content, state, cmd.side)) {
        resolveAssaults(d, orders);
        afterCombat(d, false);
        break;
      }
      const before = enemyCombatHexes(content, state, cmd.side);
      const fired = resolveBarragePhase(d, orders);
      const choices = retreatChoices(content, d.s as GameState, fired);
      const others = fired.assaults.length > 0 ? retreatOthers(content, d.s as GameState, fired, choices) : [];
      // Units behind the front alone are asked only when they stand next to the attack.
      const near = new Set(fired.assaults.flatMap(assaulted).flatMap((h) => neighbourIds(h)));
      if (choices.length > 0 || others.some((id) => near.has(d.s.units[id]!.hex))) {
        d.s.pendingCombat = fired as never;
        d.s.pending = { kind: "retreatBeforeAssault", side: otherSide(cmd.side), choices, ...(others.length > 0 ? { others } : {}) } as never;
        noteVacated(d, before, cmd.side);
        return done(d);
      }
      resolveAssaults(d, fired);
      noteVacated(d, before, cmd.side);
      afterCombat(d, !quiet);
      break;
    }
    case "SetReserve": {
      if (p.kind !== "movement") return fail("Reserves are designated before movement");
      const u = d.s.units[cmd.unitId];
      if (!u || u.side !== cmd.side) return fail(`No unit ${cmd.unitId} of yours`);
      // Only in the Reserve Designation Phase: before the side has moved anything this phase (18.15).
      const moved = Object.values(d.s.units).some((o) => o.side === cmd.side && o.movedThisSegment);
      if (d.s.clock.segment > 1 || moved) return fail("Reserves can only be designated before any unit has moved this phase");
      u.reserve = cmd.reserve ? 1 : 0;
      d.events.push({ type: "ReserveSet", unitId: u.id, reserve: u.reserve });
      d.s.pending = { kind: "movement", side: cmd.side, movableUnits: [] };
      break;
    }
    case "ReleaseReserves": {
      if (p.kind !== "reserveRelease") return fail("Not a Reserve Release Segment");
      for (const id of cmd.units) if (!p.units.includes(id)) return fail(`${id} cannot be released now`);
      for (const id of cmd.units) {
        const u = d.s.units[id]!;
        const from = u.reserve as 1 | 2;
        u.releasedFrom = from;
        u.reserve = 0;
        // A released unit may move next segment even far from the enemy (18.25).
        u.frozen = false;
        d.events.push({ type: "ReserveReleased", unitId: id, from });
      }
      // In the first Reserve Release Segment, Reserve I units not released become Reserve II (18.13).
      if (p.first) for (const u of Object.values(d.s.units)) if (u.side === cmd.side && u.reserve === 1) u.reserve = 2;
      d.s.pending = { kind: "movement", side: cmd.side, movableUnits: [] };
      break;
    }
    case "AssignFleet": {
      if (p.kind !== "fleet") return fail("Not the Fleet Assignment Segment");
      const err = assignFleet(d, cmd.assignments.map((a) => ({ shipId: a.shipId, hex: a.hex === "port" || a.hex === "malta" ? a.hex : canonicalHexId(a.hex) })));
      if (err) return fail(err);
      beginOperations(d);
      break;
    }
    case "PlanChariots": {
      const err = planChariots(d, cmd.side, cmd.plan);
      if (err) return fail(err);
      break;
    }
    case "FormRaider": {
      // Organization Phase: before any of the side's units has moved this phase.
      if (p.kind !== "movement" || d.s.clock.segment > 1 || Object.values(d.s.units).some((u) => u.side === cmd.side && u.movedThisSegment)) {
        return fail("Raiders are formed before any of your units has moved this phase");
      }
      const err = formRaiderError(content, state, cmd.side, cmd.unitId);
      if (err) return fail(err);
      formRaider(d, cmd.side, cmd.unitId);
      d.s.pending = { kind: "movement", side: cmd.side, movableUnits: [] };
      break;
    }
    case "ReleaseHeld": {
      const err = releaseError(content, state, cmd.side, cmd.unitId);
      if (err) return fail(err);
      releaseHeld(d, cmd.side, cmd.unitId);
      d.s.pending = { kind: "movement", side: cmd.side, movableUnits: [] };
      break;
    }
    case "WithdrawVoluntarily": {
      const err = voluntaryWithdrawError(content, state, cmd.side, cmd.unitId);
      if (err) return fail(err);
      withdrawVoluntarily(d, cmd.side, cmd.unitId);
      d.s.pending = { kind: "movement", side: cmd.side, movableUnits: [] };
      break;
    }
    case "ReturnWithdrawn": {
      const err = returnWithdrawnError(content, state, cmd.side, cmd.unitId, cmd.hex);
      if (err) return fail(err);
      returnWithdrawn(d, cmd.side, cmd.unitId, cmd.hex);
      d.s.pending = { kind: "movement", side: cmd.side, movableUnits: [] };
      break;
    }
    case "Raid": {
      if (p.kind !== "movement") return fail("Raids are made during movement");
      const err = raidError(content, state, cmd.side, cmd.unitId, canonicalHexId(cmd.target), cmd.what);
      if (err) return fail(err);
      raid(d, cmd.side, cmd.unitId, canonicalHexId(cmd.target), cmd.what);
      d.s.pending = { kind: "movement", side: cmd.side, movableUnits: [] };
      break;
    }
    case "SetAmbush": {
      const u = d.s.units[cmd.unitId];
      if (!u || u.side !== cmd.side || !u.raider || u.escort) return fail("Only a desert raider lies in wait for convoys");
      if (cmd.on) delete u.letsPass;
      else u.letsPass = true;
      break;
    }
    case "LandCommandos":
    case "EmbarkCommandos":
    case "JoinRaider":
    case "LeaveRaider":
    case "RaidPlanes": {
      if (p.kind !== "movement") return fail("Commandos act in your own movement phase");
      const { side, unitId } = cmd;
      if (cmd.type === "LandCommandos") {
        const err = landError(content, state, side, unitId, cmd.shipId);
        if (err) return fail(err);
        const before = snapshot(d);
        land(d, unitId, cmd.shipId);
        arrive(d, unitId, side);
        d.s.pending = { kind: "movement", side, movableUnits: [] };
        if (d.s.units[unitId]) offerReaction(d, before, unitId);
        break;
      }
      if (cmd.type === "EmbarkCommandos") {
        const err = embarkError(content, state, side, unitId);
        if (err) return fail(err);
        embark(d, d.s.units[unitId]!);
      } else if (cmd.type === "JoinRaider") {
        const raider = escortFor(content, state, side, unitId);
        if (!raider) return fail("No desert raider of yours in the hex can take the unit along (27.88)");
        joinRaider(d, unitId, raider.id);
      } else if (cmd.type === "LeaveRaider") {
        const err = leaveRaiderError(content, state, side, unitId);
        if (err) return fail(err);
        leaveRaider(d, unitId);
      } else {
        const target = canonicalHexId(cmd.target);
        const err = planeRaidError(content, state, side, unitId, target);
        if (err) return fail(err);
        // On the way there its trucks need their water first; the well may prove useless, or take the CP for the raid (52.13, 52.14).
        const m = d.s.units[unitId]!;
        if (m.hex !== target && m.log) {
          const spent = m.cpSpent;
          const watered = waterVehicles(d, m);
          if (!watered) d.events.push({ type: "NoWater", unitId, stages: 0 });
          if (m.cpSpent > spent && (!watered || planeRaidError(content, d.s as GameState, side, unitId, target))) {
            d.s.pending = { kind: "movement", side, movableUnits: [] };
            break;
          }
          if (!watered) return fail(`${m.name} has no water for its vehicles`);
        }
        raidPlanes(d, side, unitId, target);
        if (d.s.units[unitId]!.hex !== target) {
          const failed = moveUnit(d, unitId, target, side);
          if (failed) return fail(failed);
        }
      }
      d.s.pending = { kind: "movement", side, movableUnits: [] };
      break;
    }
    case "StartConstruction": {
      // Construction Segment: before any of the side's units has moved this phase (24.11).
      if (p.kind !== "movement" || d.s.clock.segment > 1 || Object.values(d.s.units).some((u) => u.side === cmd.side && u.movedThisSegment)) {
        return fail("Construction starts before any of your units has moved this phase");
      }
      const err = constructionError(content, state, cmd.side, cmd.kind, cmd.units, cmd.squadronId);
      if (err) return fail(err);
      startConstruction(d, cmd.side, cmd.kind, cmd.units, cmd.squadronId);
      d.s.pending = { kind: "movement", side: cmd.side, movableUnits: [] };
      break;
    }
    case "FormBattleGroup": {
      if (p.kind !== "movement") return fail("Battle groups are formed in your own movement");
      const err = battleGroupError(content, state, cmd.side, cmd.unitIds);
      if (err) return fail(err);
      const err2 = formBattleGroup(d, cmd.side, cmd.unitIds, (u: Unit) => unitCpa(content, u));
      if (err2) return fail(err2);
      break;
    }
    case "HistoricalShift": {
      const err = makeHistoricalShift(d, cmd.side, cmd.unitId);
      if (err) return fail(err);
      break;
    }
    case "RebuildUnit": {
      const err = rebuild(d, cmd.side, cmd.unitId, cmd.replacementsId);
      if (err) return fail(err);
      break;
    }
    case "AddAntiTank": {
      if (p.kind !== "movement" || p.side !== cmd.side) return fail("Guns are sent to units in your own movement");
      const err = addAntiTank(d, cmd.side, cmd.replacementsId, cmd.unitId, cmd.memberId);
      if (err) return fail(err);
      d.s.pending = { kind: "movement", side: cmd.side, movableUnits: [] };
      break;
    }
    case "DestroyFacility": {
      const err = destroyFacilityError(content, state, cmd.side, cmd.unitId);
      if (err) return fail(err);
      destroyFacility(d, cmd.side, cmd.unitId);
      break;
    }
    case "SetSquadTowing": {
      const err = squadTowingError(content, state, cmd.side, cmd.unitId);
      if (err) return fail(err);
      if (cmd.tow) d.s.units[cmd.unitId]!.towing = true;
      else delete d.s.units[cmd.unitId]!.towing;
      break;
    }
    case "SendCaptured": {
      if (p.kind !== "movement" || p.side !== cmd.side) return fail("Points are sent to units in your own movement");
      const err = sendCaptured(d, cmd.side, cmd.replacementsId, cmd.unitId, cmd.memberId);
      if (err) return fail(err);
      break;
    }
    case "FormGuards":
    case "ReturnGuards":
    case "OrderPrisoners": {
      if (!content.rules.pows) return fail("There are no prisoners in this game");
      const err =
        cmd.type === "FormGuards" ? formGuards(d, cmd.side, cmd.prisonersId, cmd.unitId, cmd.points)
        : cmd.type === "ReturnGuards" ? returnGuards(d, cmd.side, cmd.guardId, cmd.unitId, cmd.points)
        : orderPrisoners(d, cmd.side, cmd.prisonersId, cmd.to ? canonicalHexId(cmd.to) : cmd.to, cmd.points, cmd.convoyId);
      if (err) return fail(err);
      break;
    }
    case "OrderReplacements": {
      const err = orderReplacements(d, cmd.side, cmd.replacementsId, cmd.to ? canonicalHexId(cmd.to) : cmd.to, cmd.convoyId);
      if (err) return fail(err);
      break;
    }
    case "OrderSupply":
    case "ShiftSupply":
    case "DestroySupply":
    case "MotorizeUnit":
    case "ShiftTrucks": {
      let err: string | null;
      if (cmd.type === "OrderSupply") err = orderSupply(d, cmd.side, cmd.supplyId, cmd.order && "to" in cmd.order && cmd.order.to ? { to: canonicalHexId(cmd.order.to) } : cmd.order, cmd.use);
      else if (cmd.type === "ShiftSupply") err = shiftSupply(d, cmd.side, cmd.from, cmd.to, cmd.ammo, cmd.fuel);
      else if (cmd.type === "ShiftTrucks") {
        err = shiftTrucks(d, cmd.side, cmd.from, cmd.to, cmd.trucks);
        if (!err) d.s.pending = { kind: "movement", side: cmd.side, movableUnits: [] };
      }
      else if (cmd.type === "DestroySupply") err = destroySupply(d, cmd.side, canonicalHexId(cmd.hex));
      else {
        err = motorizeError(content, state, cmd.side, cmd.unitId, cmd.points);
        if (!err) motorize(d, cmd.side, cmd.unitId, cmd.points);
      }
      if (err) return fail(err);
      break;
    }
    case "GiveUp": {
      // At any time but in the middle of a fight (17.52a).
      if ((p.kind !== "movement" && p.kind !== "reaction" && p.kind !== "combat") || p.side !== cmd.side) return fail("Units give themselves up in a movement, not in the middle of a fight");
      const err = giveUp(d, cmd.side, canonicalHexId(cmd.hex), cmd.wreck);
      if (err) return fail(err);
      if (p.kind === "movement") d.s.pending = { kind: "movement", side: cmd.side, movableUnits: [] };
      else if (p.kind === "reaction") {
        const units = p.units.filter((id) => d.s.units[id]);
        d.s.pending = (units.length > 0 ? { ...p, units } : { kind: "movement", side: otherSide(cmd.side), movableUnits: [] }) as never;
      } else {
        // Whoever is left looks at the front anew.
        d.s.pending = { ...p, targets: [], obligations: [] } as never;
      }
      break;
    }
    case "SendReserve": {
      if (p.kind !== "movement" || p.side !== cmd.side) return fail("Points are sent to units in your own movement");
      const err = sendReserve(d, cmd.side, cmd.replacementsId, cmd.unitId);
      if (err) return fail(err);
      break;
    }
    case "SendUpgrade": {
      if (p.kind !== "movement" || p.side !== cmd.side) return fail("Points are sent to units in your own movement");
      const err = sendUpgrade(d, cmd.side, cmd.replacementsId, cmd.unitId, cmd.memberId);
      if (err) return fail(err);
      d.s.pending = { kind: "movement", side: cmd.side, movableUnits: [] };
      break;
    }
    case "StartRefit": {
      if (p.kind !== "movement" || p.side !== cmd.side) return fail("A refit begins in your own movement");
      const err = startRefit(d, cmd.side, cmd.ruleId, cmd.regimentId);
      if (err) return fail(err);
      d.s.pending = { kind: "movement", side: cmd.side, movableUnits: [] };
      break;
    }
    case "PlaceSetup": {
      const err = placeSetup(d, cmd.side, cmd.pieceId, cmd);
      if (err) return fail(err);
      return { ok: true, state: d.s as GameState, events: d.events };
    }
    case "ShareSetup":
    case "LoadSetup":
    case "TrucksSetup": {
      const err = cmd.type === "ShareSetup" ? shareSetup(d, cmd.side, cmd.from, cmd.to, cmd.supplies) : cmd.type === "LoadSetup" ? loadSetup(d, cmd.side, cmd.pieceId, cmd.cargo) : trucksSetup(d, cmd.side, cmd.from, cmd.to, cmd.trucks);
      if (err) return fail(err);
      return { ok: true, state: d.s as GameState, events: d.events };
    }
    case "ResetSetup": {
      const err = resetSetup(d, cmd.side);
      if (err) return fail(err);
      return { ok: true, state: d.s as GameState, events: d.events };
    }
    case "FinishSetup": {
      const r = finishSetup(d, cmd.side);
      if ("error" in r) return fail(r.error);
      return { ok: true, state: r.open ? openPlay(d) : (d.s as GameState), events: d.events };
    }
    case "PlaceStartForts": {
      const err = placeStartForts(d, cmd.side, cmd.hexes);
      if (err) return fail(err);
      return { ok: true, state: d.s as GameState, events: d.events };
    }
    case "Assign": {
      const err = assign(d, cmd.side, cmd.parentId, cmd.memberId, cmd.replaces);
      if (err) return fail(err);
      break;
    }
    case "Unassign": {
      const err = unassign(d, cmd.side, cmd.parentId, cmd.unitId);
      if (err) return fail(err);
      break;
    }
    case "Detach":
    case "Attach": {
      if (p.kind === "setup") {
        const no = reorganizeSetup(d, cmd.side, cmd);
        return no ? fail(no) : { ok: true, state: d.s as GameState, events: d.events };
      }
      if (p.kind !== "movement") return fail("Units are reorganized in your own movement");
      const cpa = (u: Unit) => unitCpa(content, u);
      const err = cmd.type === "Detach" ? detach(d, cmd.side, cmd.unitId, cmd.memberId, cpa) : attach(d, cmd.side, cmd.unitId, cmd.parentId, cpa);
      if (err) return fail(err);
      d.s.pending = { kind: "movement", side: cmd.side, movableUnits: [] };
      break;
    }
    case "PlanNavalConvoys": {
      const err = navalPlanError(content, state, cmd.side, cmd.lanes);
      if (err) return fail(err);
      planNaval(d, cmd.lanes, cmd.people);
      const next = navalStage(d);
      // Convoys that sailed just now unload in this Stage's arrival phase.
      unloadShips(d);
      d.s.pending = next ? { kind: "navalConvoys", side: "axis", ...next } : (productionDecision(d) ?? { kind: "initiative", side: d.s.initiative });
      break;
    }
    case "PlanProduction": {
      const err = productionError(content, state, cmd.side, cmd.orders, cmd.city);
      if (err) return fail(err);
      planProduction(d, cmd.side, cmd.orders, (p as { turn: number }).turn, cmd.city, cmd.trucksToSecond);
      const early = openingPlan(d);
      // The convoys of the scenario's first Game-Turn waited for these plans.
      const next = early ? null : navalStage(d);
      if (next) unloadShips(d);
      d.s.pending = early ?? (next ? { kind: "navalConvoys", side: "axis", ...next } : (productionDecision(d) ?? { kind: "initiative", side: d.s.initiative }));
      break;
    }
    case "RaidRommel": {
      const err = rommelRaidError(content, state, cmd.side, cmd.unitId);
      if (err) return fail(err);
      raidRommel(d, cmd.unitId);
      d.s.pending = { kind: "movement", side: cmd.side, movableUnits: [] };
      break;
    }
    case "MoveSquadron": {
      // Off-map bases (Malta, Italy/Sicily, Crete) keep their own ids.
      const to = isMapHex(cmd.to) ? canonicalHexId(cmd.to) : cmd.to;
      const err = moveSquadronError(content, state, cmd.side, cmd.squadronId, to);
      if (err) return fail(err);
      moveSquadron(d, cmd.squadronId, to);
      d.s.pending = { kind: "movement", side: cmd.side, movableUnits: [] };
      break;
    }
    case "MarchOffMap": {
      const err = marchOffMap(d, cmd.side, cmd.unitId, cmd.to);
      if (err) return fail(err);
      break;
    }
    case "OrderTravel": {
      if (p.kind !== "movement") return fail("Only in your own movement");
      const order = { ...cmd.order, to: canonicalHexId(cmd.order.to), ...(cmd.order.from ? { from: canonicalHexId(cmd.order.from) } : {}) };
      const err = travelError(content, state, cmd.side, order);
      if (err) return fail(err);
      orderTravel(d, order);
      break;
    }
    case "Divert": {
      const err = divertError(content, state, cmd.side, cmd.unitId, cmd.on);
      if (err) return fail(err);
      divert(d, cmd.unitId, cmd.on);
      break;
    }
    case "RecoverVehicles": {
      const err = recoverError(content, state, cmd.side, cmd.unitId, cmd.wreckId);
      if (err) return fail(err);
      recover(d, cmd.unitId, cmd.wreckId);
      break;
    }
    case "CancelTravel": {
      if (p.kind !== "movement") return fail("Only in your own movement");
      const err = cancelTravel(d, cmd.side, cmd.index);
      if (err) return fail(err);
      break;
    }
    case "BringRollingStock": {
      const hex = canonicalHexId(cmd.hex);
      const err = rollingStockError(content, state, cmd.side, hex);
      if (err) return fail(err);
      bringRollingStock(d, cmd.side, hex);
      break;
    }
    case "FlySupply": {
      const to = canonicalHexId(cmd.to);
      const err = airliftError(content, state, cmd.side, cmd.supplyId, to);
      if (err) return fail(err);
      airlift(d, cmd.side, cmd.supplyId, to);
      break;
    }
    case "OrderCoaster": {
      const err = coasterError(content, state, cmd.side, cmd);
      if (err) return fail(err);
      orderCoaster(d, cmd);
      break;
    }
    case "SetRearLoads": {
      if (p.kind !== "movement" || content.scenario.logistics?.rear?.side !== cmd.side || !d.s.logistics) return fail("You have no rear off the map");
      if (cmd.first) d.s.logistics.rearFirst = cmd.first;
      else delete d.s.logistics.rearFirst;
      break;
    }
    case "TransferPlanes": {
      const err = transferError(content, state, cmd.side, cmd.from, cmd.to, cmd.planeType, cmd.planes);
      if (err) return fail(err);
      transferPlanes(d, cmd.from, cmd.to, cmd.planeType, cmd.planes);
      if (p.kind === "movement") d.s.pending = { kind: "movement", side: cmd.side, movableUnits: [] };
      break;
    }
    case "LayOutMalta": {
      const err = layOutMalta(d, cmd.side, cmd.to);
      if (err) return fail(err);
      break;
    }
    case "SetLoad": {
      const err = loadError(content, state, cmd.side, cmd.squadronId, cmd.planeType, cmd.as);
      if (err) return fail(err);
      setLoad(d, cmd.squadronId, cmd.planeType, cmd.as);
      break;
    }
    case "MovePilot": {
      const err = movePilotError(content, state, cmd.side, cmd.from, cmd.to, cmd.rating);
      if (err) return fail(err);
      movePilot(d, cmd.from, cmd.to, cmd.rating);
      break;
    }
    case "RaiseSquadron": {
      const hex = isMapHex(cmd.hex) ? canonicalHexId(cmd.hex) : cmd.hex;
      const err = raiseSquadronError(content, state, cmd.side, cmd.nation, hex);
      if (err) return fail(err);
      raiseSquadron(d, cmd.side, cmd.nation, hex);
      d.s.pending = { kind: "movement", side: cmd.side, movableUnits: [] };
      break;
    }
    case "AssignStrategicAir": {
      const err = strategicError(content, state, cmd.side, cmd.missions);
      if (err) return fail(err);
      assignStrategic(d, cmd.missions);
      if (cmd.side === "commonwealth") axisStrategic(d);
      else afterStrategic(d);
      break;
    }
    case "PlanMaltaRaid": {
      const err = maltaRaidError(content, state, cmd.side, cmd.level);
      if (err) return fail(err);
      maltaRaid(d, cmd.level);
      turnSupply(d);
      break;
    }
    case "AssignAirMissions": {
      const err = airMissionError(content, state, cmd.side, cmd.missions);
      if (err) return fail(err);
      assignAirMissions(d, cmd.side, cmd.missions);
      airPhase(d, cmd.side);
      break;
    }
    case "PoisonWell": {
      const err = poisonError(content, state, cmd.side, cmd.unitId, cmd.sweeten === true);
      if (err) return fail(err);
      poisonWell(d, cmd.unitId, cmd.sweeten === true);
      d.s.pending = { kind: "movement", side: cmd.side, movableUnits: [] };
      break;
    }
    case "BlowDump": {
      const err = blowError(content, state, cmd.side, cmd.unitId, cmd.extraThirds);
      if (err) return fail(err);
      blowDump(d, cmd.unitId, cmd.extraThirds);
      if (p.kind === "retreatBeforeAssault") d.s.pending = { ...p, mustGo: [...(p.mustGo ?? []), cmd.unitId] } as never;
      if (p.kind === "movement") d.s.pending = { kind: "movement", side: cmd.side, movableUnits: [] };
      break;
    }
    case "BuildDump": {
      const err = dumpError(content, state, cmd.side, cmd.unitId);
      if (err) return fail(err);
      buildDump(d, cmd.unitId);
      break;
    }
    case "BuildDummyDump": {
      const err = dummyDumpError(content, state, cmd.side, cmd.unitId);
      if (err) return fail(err);
      buildDummyDump(d, cmd.unitId);
      d.s.pending = { kind: "movement", side: cmd.side, movableUnits: [] };
      break;
    }
    case "Siphon": {
      const err = siphonError(content, state, cmd.side, cmd.from, cmd.to, cmd.fuel);
      if (err) return fail(err);
      siphon(d, cmd.from, cmd.to, cmd.fuel);
      d.s.pending = { kind: "movement", side: cmd.side, movableUnits: [] };
      break;
    }
    case "MoveConvoys": {
      if (p.kind !== "convoys") return fail("Not the Truck Convoy Movement Phase");
      const err = convoyOrderError(content, state, cmd.side, cmd.orders);
      if (err) return fail(err);
      moveConvoys(d, cmd.side, cmd.orders.map((o) => (o.to ? { ...o, to: canonicalHexId(o.to) } : o)));
      afterConvoys(d);
      break;
    }
    case "SubmitPatrols": {
      if (p.kind !== "patrol") return fail("Not the Patrol Phase");
      const err = validatePatrols(content, state, cmd.side, cmd.patrols);
      if (err) return fail(err);
      resolvePatrols(d, cmd.side, cmd.patrols);
      removeDestroyed(d, "lost to patrols");
      finishPhase(d);
      break;
    }
    case "RetreatBeforeAssault": {
      if (p.kind !== "retreatBeforeAssault") return fail("No assault to retreat from");
      const allowed = new Set([...p.choices.flatMap((c) => c.units), ...(p.others ?? [])]);
      const phasing = otherSide(cmd.side);
      const before = enemyCombatHexes(content, state, phasing);
      for (const id of cmd.units) if (!allowed.has(id)) return fail(`${id} cannot retreat now`);
      const stays = p.mustGo?.find((id) => !cmd.units.includes(id));
      if (stays) return fail(`${state.units[stays]!.name} blew up the dump and has to leave the hex (54.14)`);
      for (const id of cmd.units) {
        const from = d.s.units[id]!.hex;
        const to = cmd.to?.[id] ? canonicalHexId(cmd.to[id]) : fallBackHex(content, d.s as GameState, id);
        // One that went first may have taken the room or the fuel.
        if (!to) continue;
        // Into the ship that brought them (27.77).
        if (to === content.scenario.fleetPort && embark(d, d.s.units[id]!)) continue;
        const err = moveUnit(d, id, to, cmd.side, "retreat");
        if (err && cmd.to?.[id]) return fail(err);
        if (err || d.s.units[id]?.hex === from) continue;
        const moved = d.s.units[id];
        if (moved) moved.movedThisSegment = false;
        d.events.push({ type: "RetreatedBeforeAssault", unitId: id, from, to: moved?.hex ?? to });
      }
      const orders = state.pendingCombat!;
      d.s.pendingCombat = null;
      for (const id of cmd.units) markControl(d, d.s.units[id] as Unit | undefined);
      caughtFallingBack(d, orders, cmd.units);
      resolveAssaults(d, orders);
      noteVacated(d, before, phasing);
      afterCombat(d);
      break;
    }
  }
  return done(d);
}

function done(d: Draft): ApplyResult {
  checkRefits(d);
  return { ok: true, state: settle(d), events: d.events };
}

function fail(error: string): ApplyResult {
  return { ok: false, error };
}

// ------------------------------------------------------------------ steps

function startTurn(d: Draft, arrivals: boolean) {
  const { scenario, rules } = d.content;
  const turn = d.s.clock.turn;
  rommelGermanyCheck(d);
  americanTanks(d);
  const fixed = scenario.fixedInitiative?.[turn];
  if (fixed) {
    d.s.initiative = fixed;
    if (d.s.rolls) delete d.s.rolls.initiative;
    d.events.push({ type: "InitiativeDecided", side: fixed });
  } else {
    const dice: DiceThrow[] = [];
    for (let guard = 0; guard < 100; guard++) {
      const total = (side: Side) => {
        const roll = die(d);
        const rating = initiativeRating(d.content, d.s as GameState, side);
        dice.push(one("initiative", roll, { side, mods: [{ why: "rating", by: rating }], got: roll + rating }));
        return roll + rating;
      };
      const a = total("axis");
      const c = total("commonwealth");
      if (a === c) continue;
      d.s.initiative = a > c ? "axis" : "commonwealth";
      d.events.push({ type: "InitiativeDecided", side: d.s.initiative, rolls: { axis: a, commonwealth: c }, dice });
      keepRolls(d, { initiative: dice });
      break;
    }
  }
  // Strategic Air: last Game-Turn's strategic planes come home (VIII); the Commonwealth may commit planes against the convoy lanes (II).
  if (d.s.air) {
    recoverStrategic(d);
    maltaRebuild(d);
    offMapRebuild(d);
    rebaseBombers(d);
    maltaAaDiversion(d);
    const lanes = openLanes(d.content, turn, d.s as GameState).map((l) => l.id);
    const squadrons = strategicCandidates(d.content, d.s as GameState, lanes);
    if (squadrons.length > 0 && lanes.length > 0) {
      d.s.pending = { kind: "strategicAir", side: "commonwealth", squadrons, lanes };
      return;
    }
  }
  axisStrategic(d);
}

/** The Axis may send fighters from Italy, Sicily and Crete to cover its convoys (40.24). */
function axisStrategic(d: Draft) {
  if (d.s.air) {
    const lanes = openLanes(d.content, d.s.clock.turn, d.s as GameState).map((l) => l.id);
    const squadrons = strategicCandidates(d.content, d.s as GameState, lanes, "axis");
    if (squadrons.length > 0 && lanes.length > 0) {
      d.s.pending = { kind: "strategicAir", side: "axis", squadrons, lanes };
      return;
    }
  }
  afterStrategic(d);
}

/** The Axis raid on Malta closes the Strategic Air Phase (44.24). */
function afterStrategic(d: Draft) {
  const state = d.s as GameState;
  if (state.air && maltaRaidPossible(d.content, state)) {
    d.s.pending = { kind: "maltaRaid", side: "axis", levels: maltaLevels(d.content, state) };
    return;
  }
  turnSupply(d);
}

/** The rest of the start of a Game-Turn: naval convoys, evaporation and stores, then the first Stage. */
function turnSupply(d: Draft) {
  const arrivals = d.s.clock.turn !== d.content.scenario.firstTurn;
  // Replacements the set-up lets a side plan beforehand go into the first convoys, so they are planned first (62.47).
  const early = openingPlan(d);
  let naval: ReturnType<typeof navalStage> = null;
  openBizerta(d);
  if (d.s.logistics) {
    // Not in the scenario's first Game-Turn: its set-up is the supply situation at the start, stores issued.
    if (arrivals) {
      // Naval Convoy Stage under abstract air rules: last month's truck losses (58.42).
      if (!d.s.air) abstractTruckLosses(d);
    }
    // This Game-Turn's Axis convoys sail; the next Game-Turn's are planned (56.2).
    if (!early) naval = navalStage(d);
    if (arrivals) {
      // Stores Expenditure Stage: spillage and evaporation, then stores (49.3, 51).
      evaporate(d, false);
      distributeStores(d);
      removeStarved(d);
    }
  } else if (arrivals) {
    // With the Air Game trucks are lost to planes, not to the monthly chart (47.51).
    if (!d.s.air) motorizationLosses(d);
    supplyArrivals(d);
  } else supplyArrivals(d);
  startStage(d);
  // Naval Convoy Schedule Phase: convoys, then replacements from the pools and production (20.63, 20.72).
  if (early) d.s.pending = early;
  else if (naval) d.s.pending = { kind: "navalConvoys", side: "axis", ...naval };
  else {
    const production = productionDecision(d);
    if (production) d.s.pending = production;
  }
}

function newUnit(content: GameContent, u: UnitSetup, at?: HexId): Unit {
  const hex = canonicalHexId(at ?? u.hex);
  if (!mapIndex(content).hexes.has(hex)) throw new Error(`Unit ${u.id}: hex ${hex} is not on the map`);
  for (const e of u.elements) if (!content.elementTypes[e.type]) throw new Error(`Unit ${u.id}: unknown element ${e.type}`);
  const org = initialMembers(content, u);
  const own = org.members.filter((m) => m.assignedTo === u.id).length;
  return {
    id: u.id,
    name: u.name,
    short: u.short ?? u.name,
    side: u.side,
    size: u.size,
    hex,
    homeHex: hex,
    morale: u.morale,
    elements: org.elements,
    startToe: u.elements.reduce((n, e) => n + (e.addOn ? 0 : e.toe), 0),
    trucks: u.trucks ?? { light: 0, medium: 0, heavy: 0 },
    garrison: u.garrison ?? false,
    holdUntilAssaulted: u.holdUntilAssaulted ?? false,
    ...(u.airborne ? { airborne: true } : {}),
    cohesion: 0,
    cpSpent: 0,
    fuelPaidTo: 0,
    dismounted: false,
    movedThisSegment: false,
    frozen: false,
    pinned: false,
    engaged: false,
    outOfAmmo: false,
    breakdownPoints: 0,
    breakdownColumn: -1,
    sandstormCp: 0,
    reserve: 0,
    releasedFrom: 0,
    stageAssaults: 0,
    reserveDisorganized: false,
    members: org.members,
    assignedTo: u.assignedTo ?? null,
    ...(own > 0 ? { assignSlots: own } : {}),
    ...(u.orgType ? { orgType: u.orgType } : {}),
    ...(u.orgCategory ? { orgCategory: u.orgCategory } : {}),
    ...(u.assignedAbroad ? { abroad: true } : {}),
    formation: defaultFormation(content, u),
    nation: defaultNation(content, u),
    attachLimit: u.attachLimit ?? null,
    trainedMorale: Math.max(u.morale, u.trainedMorale ?? u.morale),
    ...(u.trainsInto ? { trainsInto: u.trainsInto } : {}),
    trainingStages: 0,
    raider: u.raider ?? false,
    revealed: false,
    raiderSupplyTurn: u.raider ? content.scenario.firstTurn : 0,
    raidedThisStage: false,
    cpaBonus: 0,
  };
}

/** Reinforcements due this Stage enter in their hex, or the first alternative with room and no enemy. */
function placeReinforcements(d: Draft, elsewhere: readonly Reinforcement[]) {
  const { turn, stage } = d.s.clock;
  const { scenario } = d.content;
  // Lost tank squadrons come back where they first arrived (22.63).
  const back = (d.s.squadsLost ?? []).filter((x) => x.turn === turn && x.stage === stage).map((x) => x.id);
  const backAgain = new Set(back);
  if (back.length > 0) d.s.squadsLost = d.s.squadsLost!.filter((x) => !back.includes(x.id));
  const again = back.flatMap((id) => {
    const r = scenario.reinforcements?.find((x) => x.unit.id === id);
    const unit = r?.unit ?? scenario.units.find((x) => x.id === id);
    return unit ? [{ alternatives: [], ...r, unit, turn, stage }] : [];
  });
  for (const r of elsewhere) {
    if (antiAirRemoved(d.content, d.s as GameState, r.unit.id)) continue;
    const { hex, trucks: most } = scenario.diversion!;
    // So many trucks come along; the others go to Tripoli and drive (20.15).
    const took: Record<TruckType, number> = { light: 0, medium: 0, heavy: 0 };
    const rest: Record<TruckType, number> = { light: 0, medium: 0, heavy: 0 };
    let room = most;
    for (const t of TRUCK_TYPES) {
      const n = r.unit.trucks?.[t] ?? 0;
      took[t] = Math.min(room, n);
      rest[t] = n - took[t];
      room -= took[t];
    }
    const unit = newUnit(d.content, r.unit.trucks ? { ...r.unit, trucks: took } : r.unit, hex);
    d.s.units[unit.id] = (d.s.logistics ? { ...unit, log: newUnitLogistics(d.content, unit, false) } : unit) as Mut<Unit>;
    d.events.push({ type: "UnitArrived", unitId: unit.id, name: unit.name, side: unit.side, hex });
    const left = rest.light + rest.medium + rest.heavy;
    if (left === 0) continue;
    if (d.s.logistics) d.s.logistics.convoys.push({ id: `cv${d.s.nextId++}`, side: unit.side, hex: canonicalHexId(r.unit.hex), trucks: rest, cargo: { ...NO_SUPPLIES }, cpSpent: 0 });
    else setPool(d, unit.side, pool(d.content, d.s as GameState, unit.side) + left);
  }
  for (const r of [...(scenario.reinforcements ?? []), ...again]) {
    if (d.s.diverted?.includes(r.unit.id) && !backAgain.has(r.unit.id)) continue;
    if (r.turn !== turn || r.stage !== stage || d.s.units[r.unit.id]) continue;
    if (antiAirRemoved(d.content, d.s as GameState, r.unit.id)) continue;
    const state = d.s as GameState;
    const probe = newUnit(d.content, r.unit);
    const hexes = [r.unit.hex, ...(r.alternatives ?? [])].map(canonicalHexId);
    const free = (h: HexId) => !Object.values(state.units).some((o) => o.hex === h && o.side !== probe.side);
    const hex = hexes.find((h) => free(h) && fitsStack(d.content, state, { ...probe, hex: h }, h)) ?? hexes.find(free);
    if (!hex) continue; // every entry hex is in enemy hands: the unit cannot arrive
    const went = (r as { trucksFrom?: readonly string[] }).trucksFrom?.map((k) => state.takenAlong?.[k]);
    const back = went && went.every((t) => !!t) ? went.reduce<{ light: number; medium: number; heavy: number }>((n, t) => ({ light: n.light + t!.light, medium: n.medium + t!.medium, heavy: n.heavy + t!.heavy }), { light: 0, medium: 0, heavy: 0 }) : null;
    const unit = newUnit(d.content, back ? { ...r.unit, trucks: back } : r.unit, hex);
    d.s.units[probe.id] = (d.s.logistics ? { ...unit, log: newUnitLogistics(d.content, unit, false) } : unit) as Mut<Unit>;
    d.events.push({ type: "UnitArrived", unitId: probe.id, name: probe.name, side: probe.side, hex });
  }
}

function startStage(d: Draft) {
  clearPins(d);
  for (const s of Object.values(d.s.supply)) if (s.flown) delete s.flown;
  if (simpleAir(d.s)) parkTrucks(d);
  supplyStage(d);
  for (const u of Object.values(d.s.units)) {
    noteOverwork(d.content, u);
    u.cpSpent = 0;
    // A unit whose formation is gone is independent (19.22).
    if (!inPlay(d.s as GameState, u.assignedTo)) u.assignedTo = null;
    u.fuelPaidTo = 0;
    u.dismounted = false;
    u.frozen = false;
    u.pinnedThisStage = false;
    // Engaged markers come off at the end of the Operations Stage (15.81).
    u.engaged = false;
    u.movedThisSegment = false;
    u.breakdownPoints = 0;
    u.breakdownColumn = -1;
    u.sandstormCp = 0;
    delete u.groundCp;
    // Reserve status lasts until the end of the Operations Stage (18.14).
    u.reserve = 0;
    u.releasedFrom = 0;
    u.stageAssaults = 0;
    u.outOfAmmo = false;
    u.reserveDisorganized = false;
    u.raidedThisStage = false;
    delete u.lastRaid;
    for (const e of u.elements) delete e.airPinned;
  }
  resetTowing(d);
  reopenFacilities(d);
  resetConvoys(d);
  resetPorts(d);
  if (d.s.air) portsRecover(d);
  if (d.s.logistics) d.s.logistics.tried = [];
  if (d.s.air) {
    d.s.air.moved = [];
    d.s.air.emergency = [];
  }
  rommelStageStart(d);
  d.s.stageCombat = { assaulted: [], barraged: [] };
  d.events.push({ type: "StageStarted", clock: { ...d.s.clock } });
  // Naval Convoy Arrival Phase: ships at sea unload what their ports can take.
  const elsewhere = landsElsewhere(d, (r) => newUnit(d.content, r.unit));
  unloadShips(d);
  placeReinforcements(d, elsewhere);
  airWithdrawals(d);
  airReinforcements(d);
  takeOverPlanes(d);
  pilotArrivals(d);
  replacementArrivals(d);
  removeAntiAir(d);
  productionArrivals(d);
  returningPrisoners(d);
  unitChanges(d);
  withdrawals(d);
  fleetArrivals(d);
  d.s.pending = { kind: "initiative", side: d.s.initiative };
}

/**
 * After the fleet: the Land Support Air Phase when the Air Game is played
 * (48 V.F), then the first side's movement and combat phase.
 */
function beginOperations(d: Draft) {
  if (!d.s.air) {
    fleetRaids(d);
    startPhase(d, d.s.order[0]!, 0);
    return;
  }
  airPhase(d, null);
}

/** Mission Assignment for each side in turn; then the missions are flown and the planes maintained. */
function airPhase(d: Draft, assigned: Side | null) {
  const { content } = d;
  const order = d.s.order;
  const next = assigned === null ? order[0]! : assigned === order[0] ? order[1]! : null;
  for (const side of next === null ? [] : next === order[0] ? order : [next]) {
    const squadrons = squadronsReady(content, d.s as GameState, side);
    if (squadrons.length > 0) {
      d.s.pending = { kind: "airMissions", side, squadrons };
      return;
    }
  }
  flyMissions(d);
  fleetRaids(d);
  // No maintenance in the scenario's first Operations Stage (59.36).
  const opening = d.s.clock.turn === content.scenario.firstTurn && d.s.clock.stage === (content.scenario.firstStage ?? 1);
  if (!opening) maintainAircraft(d);
  removeDestroyed(d, "lost to air attack");
  startPhase(d, order[0]!, 0);
}

function startPhase(d: Draft, side: Side, half: 0 | 1) {
  d.s.clock = { ...d.s.clock, activeSide: side, half, segment: 1 };
  d.s.quietRound = false;
  delete d.s.vacated;
  for (const u of Object.values(d.s.units)) {
    if (u.side !== side) continue;
    u.movedThisSegment = false;
    u.frozen = false;
  }
  d.events.push({ type: "PhaseStarted", side });
  d.s.pending = { kind: "movement", side, movableUnits: [] };
}

/** Remember which hexes the enemy of `side` has just left: it may step into them next round (10.24). */
function noteVacated(d: Draft, before: ReadonlySet<string>, side: Side) {
  const now = enemyCombatHexes(d.content, d.s as GameState, side);
  const { segment } = d.s.clock;
  const left = [...before].filter((h) => !now.has(h)).map((hex) => ({ hex, segment }));
  if (left.length > 0) d.s.vacated = [...(d.s.vacated ?? []).filter((v) => v.segment === segment || v.segment === segment - 1), ...left];
}

/** Enemy units beyond disorganized give up to any combat unit that comes next to them, whatever its size (6.26). */
function collectBroken(d: Draft, mover: Unit, path: readonly string[]) {
  if (!isCombatUnit(d.content, mover)) return;
  const near = new Set(path.slice(1).flatMap((h) => [h, ...neighbourIds(h)]));
  const broken = Object.values(d.s.units).filter((u) => u.side !== mover.side && !u.raider && near.has(u.hex) && u.cohesion <= d.content.rules.cohesion.cannotAct && !isRommel(d.content, u as Unit));
  if (broken.length > 0) surrender(d, broken, mover.side, "surrendered: beyond disorganized, with the enemy next to it", mover.hex);
}

function markControl(d: Draft, u: Unit | undefined) {
  if (!u || !isCombatUnit(d.content, u)) return;
  passRail(d, u.side, [u.hex]);
  if (d.s.control[u.hex] !== undefined && d.s.control[u.hex] !== u.side) {
    d.s.control[u.hex] = u.side;
    d.events.push({ type: "ControlChanged", hex: u.hex, side: u.side });
  }
}

/** Move a unit; `reacting` uses the reaction rules (8.5) instead of ordinary movement. */
function moveUnit(d: Draft, unitId: string, to: string, side: Side, reacting: boolean | "retreat" = false, way?: readonly HexId[]): string | null {
  const { content } = d;
  const state = d.s as GameState;
  const unit = state.units[unitId];
  if (!unit) return `No unit ${unitId}`;
  if (unit.side !== side) return `${unit.name} is not yours`;
  if (to === unit.hex) return `${unit.name} is already in ${to}`;
  if (unit.frozen && !reacting) return `${unit.name} is too far from the enemy to move again this phase`;
  const reach = reacting === "retreat" ? retreatHexes(content, state, unitId) : reacting ? reactionHexes(content, state, unitId) : way ? reachableHexes(content, state, unitId) : legalDestinations(content, state, unitId);
  // Halted on its way, it has come along the way it was going.
  const path = way && way.includes(to) ? way.slice(0, way.indexOf(to) + 1) : pathTo(reach, to);
  if (!path) return `${unit.name} cannot reach ${to}`;
  const cost = reach.cost.get(to)!;
  const m = d.s.units[unitId]!;
  const cpa = unitCpa(content, unit);
  const perBlock = d.s.logistics ? 0 : fuelPerBlock(content, unit);
  if (m.log) {
    // Logistics Game: units on half rations keep out of enemy zones of control (51.23);
    // vehicles need their water before they move (52.51), then fuel for the CP they spend (49.16).
    if (keepsOutOfZoc(unit) && path.slice(1).some((h) => zocMap(content, state, otherSide(side)).has(h))) return `${unit.name} is on half rations and may not enter an enemy zone of control`;
    const spent = m.cpSpent;
    if (!waterVehicles(d, m)) {
      d.events.push({ type: "NoWater", unitId, stages: 0 });
      // It tried the well, which costs its CP: the order counts, but the unit stays where it is (52.14, 52.16).
      return m.cpSpent > spent ? null : `${unit.name} has no water for its vehicles`;
    }
    // A poor well took more draws than one, and the way is now too far.
    if (m.cpSpent > spent && !unit.raider && cost > cpBudget(content, d.s as GameState, m as Unit)) return null;
    // Halted on its way, it still fills up for all of it where it starts.
    if (!payMoveFuel(d, m, cost, way ? reach.cost.get(way[way.length - 1]!)! - cost : 0)) {
      d.events.push({ type: "NoFuel", unitId });
      return `${unit.name} has no fuel for that move`;
    }
  }
  // Fuel for each new CPA's worth of movement.
  if (perBlock > 0) {
    while (m.fuelPaidTo < m.cpSpent + cost) {
      if (!draw(d, m as Unit, "fuel", perBlock)) {
        d.events.push({ type: "NoFuel", unitId });
        return `${unit.name} has no fuel in reach`;
      }
      d.events.push({ type: "FuelDrawn", unitId, fuel: perBlock });
      m.fuelPaidTo += cpa;
    }
  }
  const overBefore = Math.max(0, m.cpSpent - cpa);
  m.cpSpent += cost;
  const overAfter = Math.max(0, m.cpSpent - cpa);
  const cohesionLoss = overAfter - overBefore;
  m.cohesion -= cohesionLoss;
  m.hex = to;
  m.movedThisSegment = true;
  m.engaged = false;
  if (endsOnRoad(content, state, unit, path[path.length - 2]!, to)) m.onRoad = true;
  else delete m.onRoad;
  d.events.push({ type: "UnitMoved", unitId, path, cpCost: cost, cohesionLoss });
  if (unit.raider) {
    afterRaiderMove(d, m, path, cost);
    return null;
  }
  carryReserve(d, m as Unit, path[0]!, to);
  carrySupply(d, m as Unit, path);
  supplyFlees(d, m as Unit);
  moveBreakdown(d, m, path);
  enterMinefields(d, m, path);
  searchForRaiders(d, m, path);
  rommelAfterMove(d);
  collectBroken(d, m as Unit, path);
  takeGround(d, m as Unit, path, side);
  return null;
}

/** Commandos put ashore take what lies in their hex like troops that marched in. */
function arrive(d: Draft, unitId: string, side: Side) {
  const u = d.s.units[unitId] as Unit;
  const path = ["", u.hex];
  searchForRaiders(d, d.s.units[unitId]!, path);
  takeGround(d, u, path, side);
}

/** Troops of `side` have the hex: enemies there with no fighting strength are lost. */
function overrunStrengthless(d: Draft, hex: HexId, side: Side) {
  for (const o of Object.values(d.s.units)) {
    if (o.hex !== hex || o.side === side || o.raider || isCombatUnit(d.content, o as Unit)) continue;
    if (isRommel(d.content, o as Unit) && rommelEscapes(d, o)) continue;
    d.s.totals[o.side].unitsLost += 1;
    d.events.push({ type: "UnitEliminated", unitId: o.id, name: o.name, side: o.side, reason: "overrun" });
    rememberLost(d, o as Unit);
    delete d.s.units[o.id];
  }
}

/** What a unit takes, overruns and drives off along its way. */
function takeGround(d: Draft, unit: Unit, path: readonly HexId[], side: Side) {
  const { content } = d;
  if (isCombatUnit(content, unit)) {
    captureWrecks(d, unit, path);
    for (const h of path.slice(1)) {
      captureSupplyAt(d, h, side);
      captureDumpsAt(d, h, side);
      captureConvoysAt(d, h, side);
      overrunReplacements(d, h, side);
      recapture(d, h, side);
      // Headquarters and other units with no fighting strength are overrun; raiders slip away unless spotted.
      overrunStrengthless(d, h, side);
    }
  }
  if (isCombatUnit(content, unit)) passRail(d, side, path);
  for (const h of path.slice(1)) destroyPipelinesAt(d, h, side);
  if (isCombatUnit(content, unit))
    for (const h of path.slice(1)) {
      emergencyFlight(d, h, side);
      groundUnitsReact(d, h, side);
      convoysReact(d, h, side);
      overrunSquadrons(d, h, side);
      // Dummy tanks are found out by whoever drives up to them (16.45).
      if (d.s.dummyTanks.some((t) => t.hex === h && t.side !== side)) d.s.dummyTanks = d.s.dummyTanks.filter((t) => t.hex !== h || t.side === side);
    }
  for (const h of path.slice(1)) {
    if (d.s.control[h] !== undefined && d.s.control[h] !== side && isCombatUnit(content, unit)) {
      d.s.control[h] = side;
      d.events.push({ type: "ControlChanged", hex: h, side });
    }
  }
}

const snapshot = (d: Draft) => JSON.parse(JSON.stringify(d.s)) as GameState;

/** Does the unit stand in a hex on its way that has no room for it to stay? */
function crammed(content: GameContent, state: GameState, unit: Unit): boolean {
  return !fitsStack(content, state, { ...unit, hex: "" }, unit.hex);
}

/**
 * A move of the phasing side, hex by hex as far as the enemy is concerned: units may react as soon as the mover comes
 * next to them (8.51). It halts there, they decide, and then its owner decides whether it goes on.
 */
function advance(d: Draft, before: GameState, unitId: string, to: HexId, side: Side): string | null {
  const { content } = d;
  const unit = before.units[unitId];
  const path = unit && unit.side === side && unit.hex !== to && !unit.frozen && isCombatUnit(content, unit) && !unit.raider ? pathTo(legalDestinations(content, before, unitId), to) : null;
  const foes = new Set(Object.values(before.units).filter((u) => u.side !== side).map((u) => u.hex));
  let stop = to;
  for (const at of path?.slice(1, -1) ?? []) {
    if (!neighbourIds(at).some((h) => foes.has(h))) continue;
    const there: GameState = { ...before, units: { ...before.units, [unitId]: { ...unit!, hex: at, movedThisSegment: true } } };
    const inside = partsNextTo(content, there, otherSide(side), (h) => hexDistance(h, at) === 1);
    const r = reactionCandidates(content, before, there, unitId, at, inside.map((x) => x.unit));
    if (r.units.length + r.slow.length === 0) continue;
    stop = at;
    break;
  }
  const err = moveUnit(d, unitId, stop, side, false, path ?? undefined);
  if (err || !d.s.units[unitId]) return err;
  // It found the well useless, or poor, and has not moved.
  if (d.s.units[unitId]!.hex === unit?.hex) return null;
  if (stop !== to) d.s.halted = { unitId, to };
  offerReaction(d, before, unitId);
  // Nobody can react after all, or the assault is announced: there is nothing to wait for.
  if (stop !== to && d.s.pending.kind !== "reaction") {
    delete d.s.halted;
    if (!d.s.announced?.some((a) => a.unitId === unitId)) return advance(d, snapshot(d), unitId, to, side);
  }
  return null;
}

/**
 * The enemy may react to a unit that has come next to its own (8.51), unless the mover announces a close assault on
 * units too slow for it (8.53b). Battalions may leave their formations to do so (8.56).
 */
function offerReaction(d: Draft, before: GameState, unitId: string) {
  const { content } = d;
  const state = d.s as GameState;
  const mover = state.units[unitId]!;
  const side = otherSide(mover.side);
  const at = mover.hex;
  if (!Object.values(state.units).some((u) => u.side === side && hexDistance(u.hex, at) === 1)) return;
  const inside = partsNextTo(content, state, side, (h) => hexDistance(h, at) === 1);
  const r = reactionCandidates(content, before, state, unitId, at, inside.map((x) => x.unit));
  const partOf = (id: string) => inside.find((x) => x.unit.id === id)?.parent;
  const against = [...new Set(r.slow.map((id) => partOf(id)?.id ?? id))];
  let free = [...r.units, ...r.slow];
  // A unit with no room to stay cannot promise to fight from here.
  if (r.slow.length > 0 && !assaultError(content, mover, state) && !crammed(content, state, mover)) {
    // By itself a unit announces what it could well carry out, unless it is bound elsewhere.
    const targets = [...new Set(against.map((id) => state.units[id]!.hex))];
    const good = !d.s.halted && targets.some((h) => previewDifferential(content, state, [mover], h) >= 0);
    if (ask(d, mover.side, { ask: "announce", unitId, against, suggested: { ask: "announce", assault: good } }).assault) {
      d.s.announced = [...(d.s.announced ?? []), { unitId, against }];
      free = [...r.units];
      // It stays to make it.
      delete d.s.halted;
    }
  }
  if (free.length === 0) return;
  const units = free.filter((id) => !partOf(id)).sort();
  const parts = free.flatMap((id) => (partOf(id) ? [{ unitId: partOf(id)!.id, memberId: id }] : [])).sort((a, b) => a.memberId.localeCompare(b.memberId));
  d.s.pending = { kind: "reaction", side, units, trigger: at, ...(parts.length > 0 ? { parts } : {}) };
}

/** Distance to the nearest enemy combat unit (8.23). */
function nearestEnemy(content: GameContent, state: GameState, unit: Unit): number {
  let best = Infinity;
  for (const u of Object.values(state.units)) if (u.side !== unit.side && isCombatUnit(content, u)) best = Math.min(best, hexDistance(u.hex, unit.hex));
  return best;
}

/** Units too far from the enemy to move again this phase once the movement segment ends (8.23). */
export function unitsToFreeze(content: GameContent, state: GameState, side: Side): string[] {
  // Raiders roam freely (27.32).
  return Object.values(state.units)
    .filter((u) => u.side === side && !u.frozen && !u.raider && nearestEnemy(content, state, u) > content.rules.freezeDistance)
    .map((u) => u.id);
}

function canAssaultAgain(content: GameContent, state: GameState, side: Side): boolean {
  const able = Object.values(state.units).filter((u) => u.side === side && assaultError(content, u, state) === null);
  return able.length > 0 && combatTargets(content, state, side).some((h) => able.some((u) => hexDistance(u.hex, h) === 1));
}

function endMovement(d: Draft, fight = false) {
  delete d.s.halted;
  const side = d.s.clock.activeSide;
  const moved = Object.values(d.s.units).some((u) => u.side === side && u.movedThisSegment);
  if (d.s.clock.segment > 1 && !moved && !fight) {
    endPhase(d);
    return;
  }
  const frozen = unitsToFreeze(d.content, d.s as GameState, side);
  for (const id of frozen) d.s.units[id]!.frozen = true;
  if (frozen.length > 0) d.events.push({ type: "Frozen", side, units: frozen });
  // A crew waiting for its vehicles does not outlast enemy ones repaired in the same hex.
  for (const by of ["axis", "commonwealth"] as const) for (const h of pointHexes(d.content, d.s as GameState, by)) overrunStrengthless(d, h, by);
  standUp(d, side);
  dryUnitsGiveUp(d);
  d.s.pending = { kind: "combat", side, targets: [], obligations: [], ...(fight ? { asked: true as const } : {}) };
}

function afterCombat(d: Draft, fought = true) {
  delete d.s.announced;
  delete d.s.halted;
  const side = d.s.clock.activeSide;
  d.s.quietRound = !fought && !Object.values(d.s.units).some((u) => u.side === side && u.movedThisSegment);
  // Barrage pins last only to the end of the Combat Segment (12.44).
  clearPins(d);
  removeDestroyed(d, "destroyed");
  standDown(d);
  checkEscapes(d);
  for (const u of Object.values(d.s.units)) {
    if (u.side === side) u.movedThisSegment = false;
    markControl(d, u as Unit);
  }
  const finished = d.s.clock.segment;
  d.s.clock = { ...d.s.clock, segment: finished + 1 };
  // Reserve Release Segment, when the side holds anything in reserve.
  const reserves = Object.values(d.s.units).filter((u) => u.side === side && u.reserve > 0);
  const first = finished === 1;
  const releasable = reserves.filter((u) => (first ? u.reserve === 1 : u.reserve === 2)).map((u) => u.id);
  if (releasable.length > 0) {
    d.s.pending = { kind: "reserveRelease", side, units: releasable, first };
    return;
  }
  if (first) for (const u of reserves) if (u.reserve === 1) u.reserve = 2;
  d.s.pending = { kind: "movement", side, movableUnits: [] };
}

function endPhase(d: Draft) {
  standDown(d);
  marshFate(d, (units, to, hex) => void surrender(d, units, to, "stuck in a salt marsh without vehicles", hex));
  const side = d.s.clock.activeSide;
  if (!d.s.logistics) truckConvoys(d, side);
  else if (hasConvoys(d.s as GameState, side)) {
    // Truck Convoy Movement Phase: the player orders the convoys.
    const convoys = d.s.logistics.convoys.filter((c) => c.side === side).map((c) => c.id);
    d.s.pending = { kind: "convoys", side, convoys };
    return;
  }
  afterConvoys(d);
}

/**
 * Troops brought by train or ship, or marching with prisoners, take the enemy replacement points in their hex that
 * cannot defend themselves, as troops that marched in would (20.42). Points that can defend keep such journeys out.
 */
function takeLonePoints(d: Draft, side: Side) {
  const { content } = d;
  const state = d.s as GameState;
  const hexes = new Set(Object.values(state.units).filter((u) => u.side === side && !u.raider && isCombatUnit(content, u as Unit)).map((u) => u.hex));
  for (const h of hexes) {
    const there = state.replacements.filter((r) => r.side !== side && r.hex === h);
    if (there.length > 0 && !there.some((r) => defends(content, state, r))) overrunReplacements(d, h, side);
  }
}

/** The rest of the phase after the truck convoys: replacements, prisoners, the railway, repair, patrols. */
function afterConvoys(d: Draft) {
  const side = d.s.clock.activeSide;
  moveReplacements(d, side);
  movePrisoners(d, side);
  // Journeys ordered by rail and sea; what is left of the railroad and the ports runs by itself.
  const used = carryOut(d, side);
  takeLonePoints(d, side);
  offMapMarches(d, side);
  if (!d.s.logistics) {
    if (!used.has("west")) railMove(d, side);
  } else {
    // The rear's trucks and ships, coastal shipping, and the railroad (54.3, 56.3, 48 V.C.7).
    rearDeliveries(d, side);
    sailCoasters(d, side);
    coastalShipping(d, side);
    if (!used.has("west")) railHaul(d, side);
  }
  repairPhase(d, side);
  // Patrol Phase, if the side has anyone who can scout an enemy hex.
  const sources = patrolOptions(d.content, d.s as GameState, side);
  if (sources.length > 0) {
    d.s.pending = { kind: "patrol", side, sources };
    return;
  }
  finishPhase(d);
}

function finishPhase(d: Draft) {
  const side = d.s.clock.activeSide;
  liftRevealedDummies(d);
  d.events.push({ type: "PhaseEnded", side });
  if (d.s.clock.half === 0) {
    startPhase(d, d.s.order[1]!, 1);
    return;
  }
  endStage(d);
}

function endStage(d: Draft) {
  const { rules } = d.content;
  constructionStep(d);
  const training = trainingStep(d);
  fleetStageEnd(d);
  commandoStageEnd(d);
  for (const u of Object.values(d.s.units)) {
    // Training and teaching are no rest (6.24).
    if (u.cpSpent === 0 && !training.has(u.id) && u.cohesion < rules.cohesion.restCap) u.cohesion = Math.min(rules.cohesion.restCap, u.cohesion + rules.cohesion.restGain);
    if (u.cohesion > rules.cohesion.max) u.cohesion = rules.cohesion.max;
  }
  let { turn, stage } = d.s.clock;
  stage += 1;
  let newTurn = false;
  if (stage > rules.stagesPerTurn) {
    stage = 1;
    turn += 1;
    newTurn = true;
    thirstyRaiders(d);
  }
  if (newTurn) {
    const vp = d.content.scenario.victoryPoints;
    if (vp?.suddenDeath) d.s.suddenDeathHeld = holdsSuddenDeath(d.content, d.s as GameState, vp) ? (d.s.suddenDeathHeld ?? 0) + 1 : 0;
    const early = earlyVictory(d.content, d.s as GameState);
    if (early) {
      d.s.result = early;
      d.events.push({ type: "GameEnded", result: early });
      d.s.pending = { kind: "gameOver" };
      return;
    }
  }
  const { lastStage } = d.content.scenario;
  if (turn > d.s.lastTurn || (lastStage !== undefined && turn === d.s.lastTurn && stage > lastStage)) {
    const result = victoryResult(d.content, d.s as GameState);
    d.s.result = result;
    d.events.push({ type: "GameEnded", result });
    d.s.pending = { kind: "gameOver" };
    return;
  }
  d.s.clock = { ...d.s.clock, turn, stage, half: 0, segment: 1 };
  if (newTurn) startTurn(d, true);
  else startStage(d);
}

/**
 * Work out the next pending decision, running on past every step in which
 * the side to act has nothing to choose.
 */
function settle(d: Draft): GameState {
  for (let guard = 0; guard < 100_000; guard++) {
    const p = d.s.pending;
    const state = d.s as GameState;
    if (
      p.kind === "gameOver" ||
      p.kind === "initiative" ||
      p.kind === "retreatBeforeAssault" ||
      p.kind === "reserveRelease" ||
      p.kind === "patrol" ||
      p.kind === "question" ||
      p.kind === "fleet" ||
      p.kind === "reaction" ||
      p.kind === "convoys" ||
      p.kind === "navalConvoys" ||
      p.kind === "production" ||
      p.kind === "airMissions" ||
      p.kind === "strategicAir" ||
      p.kind === "maltaRaid"
    )
      break;
    const side = p.side;
    if (p.kind === "movement") {
      captureHeadquarters(d, side);
      captureLoneConvoys(d, side);
      const movable = sharingMoveMaps(() => Object.values(state.units)
        .filter((u) => u.side === side && !u.frozen && canMove(d.content, state, u.id))
        .map((u) => u.id));
      // A held unit that may be released keeps the segment open (61.38).
      const releasable = d.s.clock.segment === 1 && heldUnits(state, side).some((u) => releaseError(d.content, state, side, u.id) === null);
      // Units next to the enemy may attack again even when nothing can move (8.25).
      const again = d.s.clock.segment > 1 && movable.length === 0 && canAssaultAgain(d.content, state, side);
      if (movable.length > 0 || releasable || again) {
        d.s.pending = { kind: "movement", side, movableUnits: movable };
        break;
      }
      if (d.s.clock.segment > 1) {
        endPhase(d);
        continue;
      }
      endMovement(d);
      continue;
    }
    // Combat segment.
    const targets = combatTargets(d.content, state, side);
    const shore = shoreUnits(d.content, state, side);
    const sites = siteTargets(d.content, state, side);
    if (targets.length > 0 || shore.length > 0 || worthAsking(sites) || (p.kind === "combat" && p.asked && sites.length > 0)) {
      d.s.pending = { kind: "combat", side, targets, ...(sites.length > 0 ? { sites } : {}), obligations: zocObligations(d.content, state, side), ...(shore.length > 0 ? { shore } : {}) } as never;
      break;
    }
    resolveAssaults(d, { side, assaults: [], barrages: [] });
    afterCombat(d, false);
  }
  if (d.s.logistics) {
    clampCarried(d);
    sweepLoose(d);
  }
  return { ...(d.s as GameState) };
}

/** Fill in what states saved by older versions lack, so old saves still load. */
export function upgradeState(state: GameState): GameState {
  const units: Record<string, Unit> = {};
  for (const [id, old] of Object.entries(state.units)) {
    // Saves from before 41.31 was read element by element pinned a bombed unit as a whole: all of it stays pinned.
    const { airPinned: wholePinned, ...u } = old as Unit & { airPinned?: boolean };
    units[id] = {
      ...u,
      sandstormCp: u.sandstormCp ?? 0,
      reserve: u.reserve ?? 0,
      releasedFrom: u.releasedFrom ?? 0,
      stageAssaults: u.stageAssaults ?? 0,
      reserveDisorganized: u.reserveDisorganized ?? false,
      members: u.members ?? [],
      assignedTo: u.assignedTo ?? null,
      formation: u.formation ?? (u.size === "division" ? "infantryDivision" : u.size === "battalion" || u.size === "company" ? "battalion" : "brigade"),
      nation: u.nation ?? (u.side === "commonwealth" ? "commonwealth" : "italian"),
      attachLimit: u.attachLimit ?? null,
      trainedMorale: u.trainedMorale ?? u.morale,
      trainingStages: u.trainingStages ?? 0,
      raider: u.raider ?? false,
      revealed: u.revealed ?? false,
      raiderSupplyTurn: u.raiderSupplyTurn ?? 0,
      raidedThisStage: u.raidedThisStage ?? false,
      cpaBonus: u.cpaBonus ?? 0,
      elements: u.elements.map((e) => ({ ...e, max: e.max ?? e.toe, ...(wholePinned && e.toe > 0 ? { airPinned: true } : {}) })),
    };
  }
  return {
    ...state,
    units,
    replacements: (state.replacements ?? []).map((r) => ({ ...r, trainingLeft: r.trainingLeft ?? 0 })),
    intel: state.intel ?? { axis: {}, commonwealth: {} },
    stageCombat: state.stageCombat ?? { assaulted: [], barraged: [] },
    minefields: state.minefields ?? [],
    dummyTanks: state.dummyTanks ?? [],
    fortLevels: state.fortLevels ?? {},
    projects: state.projects ?? [],
    prisoners: state.prisoners ?? [],
    raidersLost: state.raidersLost ?? [],
    ships: state.ships ?? [],
    rommelAway: state.rommelAway ?? false,
    returning: state.returning ?? [],
    brokenDown: state.brokenDown.map((b) => ({ ...b, origin: b.origin ?? b.side, destroyed: b.destroyed ?? false, towed: b.towed ?? false })),
  };
}

/** Convenience for clients: the CP a unit may still spend this phase. */
export function unitCpRemaining(content: GameContent, state: GameState, unitId: string): number {
  const u = state.units[unitId];
  if (!u) return 0;
  // Raiders pay no fuel by the CP: they move on what they draw once a Game-Turn (27.35).
  return u.raider ? Math.max(0, unitCpa(content, u) - u.cpSpent) : cpBudget(content, state, u);
}

export { combatToe };
export type { Decision };
