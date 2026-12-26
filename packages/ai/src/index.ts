/**
 * Computer player. It sees only its own side's view and answers the
 * engine's pending decisions with ordinary commands, exactly as a remote
 * human would.
 *
 * A simple, readable AI: each movement segment it plans one destination per
 * unit by scoring the hexes the unit can reach (objectives, enemy contact,
 * staying near supply, not wearing the unit out), then issues the moves one
 * at a time. In combat it assaults where the expected odds clear a
 * threshold, barrages with every gun in range, and answers retreat-before-
 * assault prompts by the same odds. The settings change the thresholds and
 * weights. It plays either side, so the computer can play itself to test
 * the rules.
 */
import type { Command, GameContent, GameState, HexId, PatrolOrder, Reach, Side, SideView, Unit } from "@desert/engine";
import { planConvoys, planNavalConvoys, planProduction, stockedForOffensive } from "./quartermaster.js";
import { planAirMissions, planAirRepair, planSquadronMoves, planStrategicAir } from "./airplan.js";
import { cadreGoals, planAntiTankAddOn, planBattleGroups, planHistoricalShift, planRebuild, planReorganize, planUpgrade, shiftGoals, withdrawalGoals } from "./organizer.js";
import { commandoLandings, onRaid, planCommandos, planSas } from "./commandos.js";
import { answerFor } from "./answers.js";
import { planRefitTrucks, planRides } from "./refit.js";
import { planOffMap } from "./offmap.js";
import { planDummies, planDump, planExpedient, planFieldWorks, planSites, planWorks } from "./expedients.js";
import { planFormRaider, planRaid, raiderMoves } from "./raiders.js";
import { planCoasters, planDivert, planFlySupply, productionCity, planRollingStock, planSupplyOrders, planTravel } from "./journeys.js";
import { planDestroyFacility, planLoads, planReserves, planReturnWithdrawn, planSquadOrders, planTransferPlanes, releaseReserves, trainingPlan } from "./extras.js";
import {
  allBombed,
  ammoAvailable,
  ammoFor,
  apply,
  availableAt,
  bombardStrength,
  chariotRaid,
  shoreGuns,
  cannotAssault,
  vehiclesTooDry,
  tonsOf,
  combatToe,
  hexDistance,
  isCombatUnit,
  supplyInRange,
  legalDestinations,
  otherSide,
  previewDifferential,
  owed,
  isRommel,
  PROBE_COUNTS_FROM,
  clearsMines,
  holdingOff,
  wayBack,
  reactionHexes,
  unitCpa,
  strengthInHex,
  unitStrength,
  voluntaryWithdrawError,
  vehicleToe,
  totalTrucks,
  leastWellDraw,
  heldUnits,
  squadServes,
  nextRailHex,
  railroadOnly,
  tankSquad,
  releaseError,
  constructionError,
  hasEngineers,
  storesNeed,
  truckCapacity,
  outOfAmmo,
  ammoCapacity,
  zocMap,
  neighbourIds,
  freeWater,
  limitedWell,
  realDumpAt,
  totalToe,
} from "@desert/engine";

/** How the computer plays. Adjustable by the player before a game. */
export type AiDifficulty = "easy" | "normal" | "hard";

/** Posture: how closely the AI follows the historical commander's caution. */
export type AiPosture = "historical" | "aggressive";

export interface AiSettings {
  readonly difficulty: AiDifficulty;
  readonly posture: AiPosture;
}

export const DEFAULT_AI_SETTINGS: AiSettings = { difficulty: "normal", posture: "historical" };

export const AI_DIFFICULTIES: readonly { id: AiDifficulty; label: string; description: string }[] = [
  { id: "easy", label: "Easy", description: "Makes cautious, simple choices and misses opportunities." },
  { id: "normal", label: "Normal", description: "Plays a sound game without looking far ahead." },
  { id: "hard", label: "Hard", description: "Presses attacks with better odds judgement and keeps its units supplied." },
];

export const AI_POSTURES: readonly { id: AiPosture; label: string; description: string }[] = [
  { id: "historical", label: "Historical", description: "Plays like the real commander: the Axis presses on; the Commonwealth delays, keeps its supply line and strikes back once it is stronger." },
  { id: "aggressive", label: "Aggressive", description: "Plays to beat you, counterattacking whenever the odds allow." },
];

export interface Ai {
  readonly name: string;
  readonly settings: AiSettings;
  /** Pick a command for the pending decision, or null if it is not ours. */
  decide(view: SideView): Command | null;
  /**
   * The game refused a command this AI gave. Its view of the map can lack what the enemy hides (dummies, units out of
   * sight), so a move that looked open may not be; it is not offered again in the same segment.
   */
  rejected?(cmd: Command, error: string): void;
}

/** In the last Stage of a Game-Turn, ending on food is worth this many hexes of progress towards the goal. */
const FED_HEXES = 3;

/** Hexes from the enemy a unit reacting away from an attack (8.5) aims for; farther is not worth the cohesion. */
const REACTION_DISTANCE = 3;

/** Cohesion below which the computer weighs overspending CP heavily; units rest at -10, so this keeps them going. */
const COHESION_FLOOR = -5;
/** What a stop where the vehicles would have no water for their next move weighs against a hex. */
const DRY_STOP = 2;

/** Logistics Game: hexes a unit may stray from a real dump before it starts to weigh getting back. */
const LOGISTICS_LEASH = 6;
/** Share of the trucks' stores capacity the computer counts on for feeding units at the front; the rest carries water, ammunition and fuel, and the trips back. */
const FEED_SHARE = 0.5;

interface Profile {
  /** Assault when the expected differential is at least this. */
  readonly assaultAt: number;
  /** Fall back before an assault expected at this differential or more. */
  readonly retreatAt: number;
  /** Advance on enemy-held objectives (attacker) or hold and fall back (defender). */
  readonly advance: boolean;
  /** Keep a unit in the hexes the enemy needs for victory and in our supply sources. */
  readonly guard: boolean;
  readonly objectiveWeight: number;
  readonly safetyWeight: number;
  readonly supplyWeight: number;
  /** Enemy stacks a counter-attack makes for, instead of the far objectives. */
  readonly strike?: readonly HexId[];
  /** In an offensive: the one scoring place the whole advance makes for, instead of each unit picking its nearest. */
  readonly objective?: HexId;
}

/** A defender counter-attacks a stack when its nearby assault strength is this many times the stack's defence. */
const COUNTER_RATIO = 1.5;

/**
 * Enemy units we can tell are cut off from supply: no enemy supply counter, real or dummy, lies within their draw range.
 * Only for the abstract supply of the Land Game, where supply counters are seen on the map. Such units fight on what
 * they carry and surrender when assaulted without ammunition (15.88).
 */
export function knownCutOff(content: GameContent, state: GameState, u: Unit): boolean {
  if (state.logistics || !isCombatUnit(content, u)) return false;
  return supplyInRange(content, state, u).length === 0;
}

/** Hexes of our own units close enough to join an attack within a Stage or two. */
const STRIKE = 3;
/** Hexes from a weak point at which its attackers gather until enough of them can go in together. */
const GATHER_DISTANCE = 2;

/**
 * Enemy stacks near the front that our nearby units outmatch: their close-assault strength within a few hexes is at least
 * half again the stack's defence. The historical Commonwealth counter-attacks when it finds any, as it did against the
 * Italian camps in December 1940, while it still guards its key hexes.
 */
export function weakPoints(content: GameContent, state: GameState, side: Side): HexId[] {
  const fighting = (u: Unit) => isCombatUnit(content, u) && !u.garrison && combatToe(content, u) > 0;
  const own = Object.values(state.units).filter((u) => u.side === side && fighting(u));
  const byHex = new Map<HexId, Unit[]>();
  for (const e of enemyUnits(state, side)) if (combatToe(content, e) > 0) byHex.set(e.hex, [...(byHex.get(e.hex) ?? []), e]);
  const out: HexId[] = [];
  for (const [hex, stack] of byHex) {
    const near = own.filter((u) => hexDistance(u.hex, hex) <= STRIKE);
    if (near.length === 0) continue;
    const off = near.reduce((n, u) => n + unitStrength(content, u).assaultOffense, 0);
    const def = stack.reduce((n, u) => n + unitStrength(content, u).assaultDefense, 0);
    const cutOff = stack.every((u) => knownCutOff(content, state, u));
    if (off >= (cutOff ? 0.5 : COUNTER_RATIO) * Math.max(def, 1)) out.push(hex);
  }
  return out;
}

/** A side's fighting strength on the map as its own view shows it (assault offence, or defence). */
function strengthOf(content: GameContent, units: readonly Unit[], key: "assaultOffense" | "assaultDefense"): number {
  let n = 0;
  for (const u of units) if (isCombatUnit(content, u) && !u.garrison && combatToe(content, u) > 0) n += unitStrength(content, u)[key];
  return n;
}

/** A supply source the enemy is farther from than this is not guarded. */
const SOURCE_GUARD_RANGE = 12;

/** Our strength against the enemy's that we can see: an offensive starts when we are this much stronger overall. */
const OFFENSIVE_RATIO = 1.5;
/** Enemy units this close to a scoring place, or closer to it than our nearest unit, count as its defenders. */
const OBJECTIVE_RANGE = 3;

/**
 * Campaign planning: whether the side is stronger enough on the whole map to take the offensive outside the
 * scenario's historical windows. Weighs our assault strength against the enemy's assault defence.
 */
export function strongEnoughToAttack(content: GameContent, state: GameState, side: Side, ratio = OFFENSIVE_RATIO): boolean {
  const own = strengthOf(content, Object.values(state.units).filter((u) => u.side === side), "assaultOffense");
  const foe = strengthOf(content, enemyUnits(state, side), "assaultDefense");
  return foe > 0 && own >= ratio * foe;
}

/** The historical Axis attacks whenever it is at least as strong as the enemy it can see. */
const AXIS_ATTACK_RATIO = 1;

/**
 * Campaign planning: the one scoring place an offensive makes for next. Each place we do not stand in is worth its
 * points to us, plus the enemy's points for it when the enemy holds it, divided by how far it lies from our nearest
 * fighting unit, and scaled down where the enemy around it is too strong for our whole army to break at the
 * offensive's odds. An advance thus takes the places along its way in turn instead of scattering over every one at
 * once; when one falls, the next is picked.
 */
export function campaignObjective(content: GameContent, state: GameState, side: Side): HexId | undefined {
  const enemy = otherSide(side);
  const own = Object.values(state.units).filter((u) => u.side === side && isCombatUnit(content, u) && !u.garrison && combatToe(content, u) > 0);
  if (own.length === 0) return undefined;
  const enemies = enemyUnits(state, side);
  const enemyAt = new Set(enemies.filter((u) => isCombatUnit(content, u)).map((u) => u.hex));
  const ownOffense = strengthOf(content, own, "assaultOffense");
  let best: HexId | undefined;
  let bestScore = 0;
  for (const loc of content.scenario.victoryPoints?.locations ?? []) {
    const hex = loc.hexes[0]!;
    if (loc.hexes.some((h) => own.some((u) => u.hex === h))) continue;
    const value = loc.points[side] + (loc.hexes.some((h) => enemyAt.has(h)) || state.control[hex] === enemy ? loc.points[enemy] : 0);
    if (value <= 0) continue;
    const d = Math.min(...own.map((u) => hexDistance(u.hex, hex)));
    // A place the enemy holds in strength, or covers with units nearer to it than ours (in the way, or close enough to
    // come back to it), is worth only the share of it our whole army can expect to break.
    const held = strengthOf(content, enemies.filter((e) => hexDistance(e.hex, hex) <= Math.max(OBJECTIVE_RANGE, d)), "assaultDefense");
    const feasible = held <= 0 ? 1 : Math.min(1, ownOffense / (OFFENSIVE_RATIO * held));
    const score = (value * feasible * feasible) / (d + 5);
    if (score > bestScore) {
      bestScore = score;
      best = hex;
    }
  }
  return best;
}

function profile(content: GameContent, state: GameState, side: Side, s: AiSettings): Profile {
  // The historical Axis attacks while it is at least as strong as the enemy it sees, and otherwise holds what scores,
  // counter-attacking where it can, like a defender. The historical Commonwealth delays, and counter-attacks once it
  // is clearly stronger at the front.
  const skill = s.difficulty === "easy" ? 2 : s.difficulty === "hard" ? -1 : 0;
  const supplyWeight = s.difficulty === "easy" ? 0 : 2;
  if (s.posture === "aggressive" || (side === "axis" && strongEnoughToAttack(content, state, side, AXIS_ATTACK_RATIO)))
    return { assaultAt: 1 + skill, retreatAt: 9, advance: true, guard: side !== "axis", objectiveWeight: 3, safetyWeight: 1, supplyWeight };
  const weak = weakPoints(content, state, side);
  // A historical offensive: everything not guarding goes forward, at the weak points near it and on to the scoring places.
  // A historical offensive goes in when history says. One of the Commonwealth's own choosing waits, in the Logistics
  // Game, until its forward dumps are stocked for it.
  if (historicalOffensive(content, state, side) || (side !== "axis" && strongEnoughToAttack(content, state, side) && stockedForOffensive(content, state, side)))
    return { assaultAt: 1 + skill, retreatAt: 10, advance: true, guard: true, objectiveWeight: 4, safetyWeight: 0.5, supplyWeight: supplyWeight / 4, strike: weak, objective: campaignObjective(content, state, side) };
  if (weak.length > 0)
    return { assaultAt: 2 + skill, retreatAt: 7, advance: true, guard: true, objectiveWeight: 2, safetyWeight: 2, supplyWeight: 2, strike: weak };
  return { assaultAt: 4 + skill, retreatAt: 5 - (skill > 0 ? 1 : 0), advance: false, guard: true, objectiveWeight: 1, safetyWeight: 4, supplyWeight: 2 };
}

/** Game-Turns before a historical offensive in which the Commonwealth's trucks start stocking its forward depot. */
const OFFENSIVE_PREP = 6;

/** A historical offensive window of the side's is open now, or opens within `ahead` Game-Turns. */
function historicalOffensive(content: GameContent, state: GameState, side: Side, ahead = 0): boolean {
  const turn = state.clock.turn;
  return !!content.scenario.offensives?.some((o) => o.side === side && o.fromTurn - ahead <= turn && turn <= o.toTurn);
}

/** The AI for one side, with the player's chosen settings. */
export function createAi(side: Side, settings: AiSettings = DEFAULT_AI_SETTINGS, content?: GameContent): Ai {
  let plan: { key: string; moves: { unitId: string; to: HexId }[] } | null = null;
  /** The segment in which the computer last found nothing more to reorganize, and no more dummies to set up. */
  const done: { reorganize?: string; dummies?: string } = {};
  /** Moves the game refused this segment, as "segment|unit|hex". */
  const refused = new Set<string>();
  /** The state of the last decision, to name what a refused reaction got wrong (the computer sees less than the game). */
  let seen: GameState | null = null;
  const stageKey = (st: GameState) => `${st.clock.turn}.${st.clock.stage}.${st.clock.half}`;
  /** Any other order the game refused, by the segment it was given in. */
  const orderKey = (st: GameState, cmd: Command) => `order|${stageKey(st)}.${st.clock.segment}|${JSON.stringify(cmd)}`;
  return {
    rejected(cmd: Command, error?: string) {
      if (refused.size > 500) refused.clear();
      if (seen) refused.add(orderKey(seen, cmd));
      if (cmd.type === "React" && seen) {
        const at = seen;
        const named = cmd.moves.filter((m) => error && at.units[m.unitId] && error.includes(at.units[m.unitId]!.name));
        for (const m of named.length > 0 ? named : cmd.moves) refused.add(`react|${stageKey(at)}|${m.unitId}|${m.to}`);
        return;
      }
      if (cmd.type !== "MoveUnit" || !plan) return;
      refused.add(`${plan.key}|${cmd.unitId}|${cmd.to}`);
    },
    name: `${settings.posture === "aggressive" ? "Aggressive" : "Historical"} ${settings.difficulty}`,
    settings,
    decide(view) {
      const state = view.state;
      const p = state.pending;
      if (p.kind === "gameOver" || p.side !== side) return null;
      seen = state;
      if (!content) {
        // Without content the AI can only pass.
        if (p.kind === "initiative") return { type: "ChooseOrder", side, goFirst: true };
        if (p.kind === "setup") return { type: "FinishSetup", side };
        if (p.kind === "movement") return { type: "EndPhase", side };
        if (p.kind === "combat") return { type: "SubmitCombat", side, assaults: [], barrages: [] };
        if (p.kind === "reserveRelease") return { type: "ReleaseReserves", side, units: p.units };
        if (p.kind === "patrol") return { type: "SubmitPatrols", side, patrols: [] };
        if (p.kind === "fleet") return { type: "AssignFleet", side, assignments: [] };
        if (p.kind === "reaction") return { type: "React", side, moves: [] };
        if (p.kind === "convoys") return { type: "MoveConvoys", side, orders: [] };
        if (p.kind === "navalConvoys") return { type: "PlanNavalConvoys", side, lanes: [] };
        if (p.kind === "production") return { type: "PlanProduction", side, orders: [] };
        if (p.kind === "airMissions") return { type: "AssignAirMissions", side, missions: [] };
        if (p.kind === "strategicAir") return { type: "AssignStrategicAir", side, missions: [] };
        return { type: "RetreatBeforeAssault", side, units: [] };
      }
      const prof = profile(content, state, side, settings);
      switch (p.kind) {
        case "initiative":
          return { type: "ChooseOrder", side, goFirst: prof.advance };
        // The computer's side starts as the scenario suggests.
        case "setup":
          return { type: "FinishSetup", side };
        case "startForts": {
          // Starting fortifications face the enemy: the allowed hexes nearest to enemy units.
          const foes = enemyUnits(state, side).map((u) => u.hex);
          const near = (h: HexId) => (foes.length ? Math.min(...foes.map((f) => hexDistance(h, f))) : 0);
          const hexes = [...p.hexes].sort((a, b) => near(a) - near(b) || a.localeCompare(b)).slice(0, p.count);
          return { type: "PlaceStartForts", side, hexes };
        }
        case "movement": {
          // Tried on what this side sees; dice and hidden enemies can still make the game refuse, and then not the same again.
          const goes = (cmd: Command) => !refused.has(orderKey(state, cmd)) && apply(content, state, cmd).ok;
          // Squadrons whose base the enemy is closing on fall back first.
          const repair = planAirRepair(content, state, side);
          if (repair && !refused.has(orderKey(state, repair))) return repair;
          const build = planFortification(content, state, side, prof);
          if (build && !refused.has(orderKey(state, build))) return build;
          const works = planWorks(content, state, side);
          if (works && !refused.has(orderKey(state, works))) return works;
          const fieldWorks = planFieldWorks(content, state, side);
          if (fieldWorks && goes(fieldWorks)) return fieldWorks;
          const site = planSites(content, state, side);
          if (site && goes(site)) return site;
          // The chariots go to Alexandria as soon as they can (30.4).
          if (side === "axis" && !state.fleetRaids?.raid && typeof chariotRaid(content, state, side) !== "string") return { type: "PlanChariots", side, plan: true };
          const raider = planFormRaider(content, state, side);
          if (raider && goes(raider)) return raider;
          const raid = planRaid(content, state, side);
          if (raid && goes(raid)) return raid;
          for (const extra of [
            planCommandos(content, state, side),
            planRides(content, state, side),
            planOffMap(content, state, side),
            planReserves(content, state, side, !prof.advance),
            planReturnWithdrawn(content, state, side),
            planDump(content, state, side),
            planDestroyFacility(content, state, side),
            planSquadOrders(content, state, side),
            planTransferPlanes(content, state, side),
            planLoads(content, state, side),
            planRollingStock(content, state, side),
            planFlySupply(content, state, side),
            planSupplyOrders(content, state, side),
            planDivert(content, state, side),
            planCoasters(content, state, side),
            planTravel(content, state, side),
          ])
            if (extra && goes(extra)) return extra;
          const evacuate = planSquadronMoves(content, state, side)[0];
          if (evacuate) return { type: "MoveSquadron", side, squadronId: evacuate.squadronId, to: evacuate.to };
          // Held units are released as soon as the schedule allows, in the order the scenario lists them (61.38).
          const release = heldUnits(state, side).find((u) => releaseError(content, state, side, u.id) === null);
          if (release) return { type: "ReleaseHeld", side, unitId: release.id };
          const back = planRebuild(content, state, side);
          if (back && goes(back)) return back;
          const shift = planHistoricalShift(content, state, side);
          if (shift && !refused.has(orderKey(state, shift))) return shift;
          // Reorganizing and dummies are looked for until there is nothing more to do in the segment.
          const seg = `${state.clock.turn}.${state.clock.stage}.${state.clock.half}.${state.clock.segment}`;
          if (done.reorganize !== seg) {
            const reorganize = planReorganize(content, state, side);
            if (reorganize && goes(reorganize)) return reorganize;
            done.reorganize = seg;
          }
          const group = planBattleGroups(content, state, side);
          if (group && goes(group)) return group;
          const refit = planRefitTrucks(content, state, side);
          if (refit && goes(refit)) return refit;
          const expedient = planExpedient(content, state, side);
          if (expedient && goes(expedient)) return expedient;
          if (done.dummies !== seg) {
            const dummy = planDummies(content, state, side);
            if (dummy && goes(dummy)) return dummy;
            done.dummies = seg;
          }
          const guns = planAntiTankAddOn(content, state, side);
          if (guns && goes(guns)) return guns;
          const upgrade = planUpgrade(content, state, side);
          if (upgrade && goes(upgrade)) return upgrade;
          const leave = planVoluntaryWithdrawal(content, state, side);
          if (leave) return { type: "WithdrawVoluntarily", side, unitId: leave };
          const sas = planSas(content, state, side);
          if (sas && goes(sas)) return sas;
          for (const m of raiderMoves(content, state, side)) {
            const move: Command = { type: "MoveUnit", side, unitId: m.unitId, to: m.to };
            if (!refused.has(`${seg}|${m.unitId}|${m.to}`) && goes(move)) return move;
          }
          const key = `${state.clock.turn}.${state.clock.stage}.${state.clock.half}.${state.clock.segment}`;
          if (!plan || plan.key !== key) plan = { key, moves: planMoves(content, state, side, prof) };
          // Stopped on its way while the enemy reacted: on to where it was going (8.51).
          const on = state.halted;
          if (on && !refused.has(`${key}|${on.unitId}|${on.to}`)) {
            const move: Command = { type: "MoveUnit", side, unitId: on.unitId, to: on.to };
            if (goes(move)) return move;
          }
          while (plan.moves.length > 0) {
            const m = plan.moves.shift()!;
            const u = state.units[m.unitId];
            if (!u || u.hex === m.to || u.movedThisSegment || refused.has(`${key}|${m.unitId}|${m.to}`)) continue;
            if (!legalDestinations(content, state, m.unitId).cost.has(m.to)) continue;
            // Vehicles need their water before they move (52.51). A town well may make up a shortfall, but its roll is
            // not known beforehand, so a unit that could only count on the well's best rolls stays where it is.
            if (!surelyWatered(content, state, u)) continue;
            const move: Command = { type: "MoveUnit", side, unitId: m.unitId, to: m.to };
            if (!goes(move)) continue;
            return move;
          }
          return { type: "EndMovement", side };
        }
        case "combat":
          return withShoreGuns(content, state, planCombat(content, state, side, prof, p.targets, p.obligations), p.shore ?? []);
        case "reserveRelease":
          // Reserves come in where the enemy has come close; in the second release all that are left come in.
          return { type: "ReleaseReserves", side, units: releaseReserves(content, state, side, p.units, p.first) };
        case "patrol":
          return { type: "SubmitPatrols", side, patrols: planPatrols(content, state, side, p.sources) };
        case "fleet":
          return { type: "AssignFleet", side, assignments: planFleet(content, state, side, p.ships, p.hexes) };
        case "reaction": {
          // Moves can get in each other's way (stacking, fuel from the same dump): keep those that still work in order.
          const kept: { unitId: string; to: HexId }[] = [];
          for (const m of planReaction(content, state, side, prof, p.units)) {
            if (refused.has(`react|${stageKey(state)}|${m.unitId}|${m.to}`)) continue;
            if (apply(content, state, { type: "React", side, moves: [...kept, m] }).ok) kept.push(m);
          }
          return { type: "React", side, moves: kept };
        }
        case "convoys": {
          // Building up for an offensive of the Commonwealth's own choosing: trucks stock the forward depot too.
          // Ahead of a historical offensive, and while it lasts, they stock it too, so the attack goes in fed.
          const stockpile =
            side !== "axis" &&
            !stockedForOffensive(content, state, side) &&
            (historicalOffensive(content, state, side, OFFENSIVE_PREP) || (settings.posture !== "aggressive" && strongEnoughToAttack(content, state, side)));
          return { type: "MoveConvoys", side, orders: planConvoys(content, state, side, stockpile) };
        }
        case "strategicAir":
          return { type: "AssignStrategicAir", side, missions: planStrategicAir(content, state, side, p.squadrons, p.lanes) };
        case "maltaRaid": {
          // Spend the limited Availability Levels at an even pace over the game, the strongest first; otherwise Level I.
          const m = content.scenario.air?.malta;
          const used = state.air?.maltaUses ?? [];
          const first = content.scenario.firstTurn ?? 1;
          const span = Math.max(1, content.scenario.lastTurn - first + 1);
          const done = (state.clock.turn - first + 1) / span;
          const level = [4, 3, 2].find((l) => {
            const total = m?.uses[l - 1];
            if (!p.levels.includes(l) || total === null || total === undefined) return false;
            return (used[l - 1] ?? 0) < total * done;
          });
          return { type: "PlanMaltaRaid", side, level: level ?? (p.levels.includes(1) ? 1 : 0) };
        }
        case "airMissions":
          return { type: "AssignAirMissions", side, missions: planAirMissions(content, state, side) };
        case "navalConvoys":
          return { type: "PlanNavalConvoys", side, lanes: planNavalConvoys(content, state, p.tons, p.lanes) };
        case "production":
          return { type: "PlanProduction", side, orders: planProduction(content, state, side, p.options), ...productionCity(content, state, side) };
        case "question":
          return { type: "Answer", side, answer: answerFor(content, state, side, p.question) };
        case "retreatBeforeAssault": {
          // Fall back from bad odds, and always when the hex has little or no ammunition to fight with. A unit short of
          // shells still fights with the part of it they supply, so only a small share calls for falling back.
          const noAmmo = (id: string) => {
            const u = state.units[id];
            if (u?.log) return u.log.ammo + availableAt(content, state, side, u.hex, "ammo") < LOW_AMMO_SHARE * ammoFor(content, u, "assault");
            return !!u && ammoAvailable(content, state, u) < LOW_AMMO_SHARE * content.rules.ammo.assaultDefend * u.elements.length;
          };
          // In the Logistics Game a hex whose defence would use up all the ammunition there is left too: with the
          // enemy still beside them, troops without any give up (50.12).
          const usedUp = (ids: readonly string[]) => {
            const here = ids.map((id) => state.units[id]).filter((u): u is Unit => !!u?.log);
            if (here.length === 0 || here.length < ids.length) return false;
            const hex = here[0]!.hex;
            const has = availableAt(content, state, side, hex, "ammo") + here.reduce((n, u) => n + u.log!.ammo, 0);
            return has <= here.reduce((n, u) => n + ammoFor(content, u, "assault"), 0) + 1e-6;
          };
          const units = p.choices.filter((c) => c.differential >= prof.retreatAt || c.units.some(noAmmo) || usedUp(c.units)).flatMap((c) => c.units);
          return { type: "RetreatBeforeAssault", side, units };
        }
      }
    },
  };
}

/**
 * Voluntary withdrawals (64.75): the computer keeps every battalion in the
 * fight until the points can no longer be outlasted, then sends home the
 * full-strength battalions waiting in Cairo or Alexandria, which would earn
 * their whole allowance before the game ends.
 */
function planVoluntaryWithdrawal(content: GameContent, state: GameState, side: Side): string | null {
  const r = content.scenario.victoryPoints?.voluntaryWithdrawal;
  if (!r || r.side !== side || r.perTurn <= 0) return null;
  if (state.lastTurn - state.clock.turn >= r.maxPerUnit / r.perTurn) return null;
  const ids = Object.keys(state.units).sort();
  return ids.find((id) => state.units[id]!.side === side && !voluntaryWithdrawError(content, state, side, id)) ?? null;
}

/** The places a defender fortifies: those that score for either side, which its combat units hold. */
function fortifySites(content: GameContent, state: GameState, side: Side): HexId[] {
  const enemy = otherSide(side);
  const held = new Set(Object.values(state.units).filter((u) => u.side === side && isCombatUnit(content, u)).map((u) => u.hex));
  return (content.scenario.victoryPoints?.locations ?? [])
    .filter((l) => l.points[side] > 0 || l.points[enemy] > 0)
    .map((l) => l.hexes[0]!)
    .filter((h) => held.has(h) || state.control[h] === side);
}


/** Enemy this close may step beside a unit before its side moves again. */
const DRY_THREAT = 3;

/**
 * Units of the side that are out of ammunition, with none in their hex nor on a friend there, that the enemy is
 * within `range` hexes of: once his zone of control reaches them, they surrender when a Combat Segment starts (50.12).
 */
export function ammoDryNearEnemy(content: GameContent, state: GameState, side: Side, range = DRY_THREAT): Unit[] {
  if (!state.logistics) return [];
  const foes = Object.values(state.units).filter((o) => o.side !== side && isCombatUnit(content, o)).map((o) => o.hex);
  return Object.values(state.units).filter(
    (u) =>
      u.side === side &&
      outOfAmmo(content, state, u) &&
      !Object.values(state.units).some((o) => o.side === side && o.hex === u.hex && (o.log?.ammo ?? 0) > 0) &&
      foes.some((f) => hexDistance(f, u.hex) <= range),
  );
}

/** Would a unit without ammunition be in danger of giving up in this hex: the enemy near, and no ammunition there? */
export function dryAt(content: GameContent, state: GameState, side: Side, hex: HexId, foes: readonly HexId[]): boolean {
  if (!state.logistics || availableAt(content, state, side, hex, "ammo") > 0) return false;
  if (Object.values(state.units).some((o) => o.side === side && o.hex === hex && (o.log?.ammo ?? 0) > 0)) return false;
  return foes.some((f) => hexDistance(f, hex) <= DRY_THREAT);
}

/**
 * Where each unit that may give up for want of ammunition goes (50.12): to a hex with ammunition or friends who have
 * some, out of the enemy's zone of control, else as far from the enemy as it gets; if it cannot get out of his zone of
 * control, a friend with ammunition joins it.
 */
function ammoRescue(content: GameContent, state: GameState, side: Side, movers: readonly Unit[]): { unitId: string; to: HexId }[] {
  const dry = ammoDryNearEnemy(content, state, side);
  if (dry.length === 0) return [];
  const zoc = zocMap(content, state, otherSide(side));
  const foes = Object.values(state.units).filter((o) => o.side !== side && isCombatUnit(content, o)).map((o) => o.hex);
  const near = (h: HexId) => Math.min(...foes.map((f) => hexDistance(f, h)));
  const free = new Set(movers.map((u) => u.id));
  const armed = (h: HexId) => availableAt(content, state, side, h, "ammo") > 0 || Object.values(state.units).some((o) => o.side === side && o.hex === h && (o.log?.ammo ?? 0) > 0 && !dry.includes(o));
  const out: { unitId: string; to: HexId }[] = [];
  const helped = new Set<HexId>();
  for (const u of dry) {
    if (!free.has(u.id)) continue;
    const reach = legalDestinations(content, state, u.id);
    let best: HexId | null = null;
    let bs = armed(u.hex) ? 0 : zoc.has(u.hex) ? -Infinity : Math.min(near(u.hex), DRY_THREAT + 1) * 3;
    for (const [h, cost] of reach.cost) {
      if (h === u.hex || (zoc.has(h) && !armed(h))) continue;
      const sc = (armed(h) ? 20 : Math.min(near(h), DRY_THREAT + 1) * 3) - (zoc.has(h) ? 10 : 0) - cost / 10;
      if (sc > bs) [bs, best] = [sc, h];
    }
    if (best) {
      out.push({ unitId: u.id, to: best });
      continue;
    }
    // It cannot get away: the nearest friend with ammunition to spare that can reach it joins it.
    if (helped.has(u.hex) || !zoc.has(u.hex)) continue;
    const helper = movers
      .filter((o) => o.id !== u.id && !dry.includes(o) && (o.log?.ammo ?? 0) > 0 && !out.some((m) => m.unitId === o.id) && hexDistance(o.hex, u.hex) <= 6)
      .sort((a, b) => hexDistance(a.hex, u.hex) - hexDistance(b.hex, u.hex) || a.id.localeCompare(b.id))
      .find((o) => legalDestinations(content, state, o.id).cost.has(u.hex));
    if (helper) {
      helped.add(u.hex);
      out.push({ unitId: helper.id, to: u.hex });
    }
  }
  return out;
}

/**
 * Construction (24.4): in the Construction Segment, before anything moves, a side that guards its scoring places has
 * the engineers and infantry standing in one of them start a fortification there, if the rules allow one.
 */
function planFortification(content: GameContent, state: GameState, side: Side, prof: Profile): Command | null {
  if (!prof.guard || !content.rules.construction || state.clock.segment > 1) return null;
  if (Object.values(state.units).some((u) => u.side === side && u.movedThisSegment)) return null;
  for (const hex of fortifySites(content, state, side)) {
    if (state.projects.some((p) => p.hex === hex)) continue;
    const here = Object.values(state.units).filter((u) => u.side === side && u.hex === hex && (isCombatUnit(content, u) || hasEngineers(content, u)) && !state.projects.some((p) => p.units.includes(u.id)));
    const builders = here.filter((u) => hasEngineers(content, u));
    if (builders.length === 0) continue;
    // As few builders as will do: the engineers alone, or with one other unit (the rest stay free to fight).
    const eng = builders.map((u) => u.id).sort();
    const tries = [eng, ...here.filter((u) => !eng.includes(u.id)).map((u) => [...eng, u.id])];
    const ids = tries.find((x) => constructionError(content, state, side, "fortification", x) === null);
    if (ids) return { type: "StartConstruction", side, kind: "fortification", units: ids };
  }
  return null;
}

/** Whether the unit's vehicles will have their water for a move whatever a town well's roll gives (52.51, 52.13). */
function surelyWatered(content: GameContent, state: GameState, u: Unit): boolean {
  const r = content.rules.logistics;
  if (!u.log || u.log.vehiclesWatered || !r) return true;
  const hot = state.weather?.kind === "hot" ? r.water.hotFactor : 1;
  const need = (vehicleToe(content, u) + totalTrucks(u.trucks)) * r.water.vehicleToe * hot;
  if (need <= 0) return true;
  const here = availableAt(content, state, u.side, u.hex, "water");
  const well = !state.logistics?.depleted.includes(u.hex) ? leastWellDraw(content, u.hex) : 0;
  return here + well >= need;
}

/** Kept for older callers: an AI that never moves. */
export function holdPositionAi(side: Side, settings: AiSettings = DEFAULT_AI_SETTINGS): Ai {
  return createAi(side, settings);
}

// ---------------------------------------------------------------- movement

function enemyUnits(state: GameState, side: Side): Unit[] {
  return Object.values(state.units).filter((u) => u.side !== side);
}

function nearest(hex: HexId, hexes: readonly HexId[]): number {
  let best = Infinity;
  for (const h of hexes) best = Math.min(best, hexDistance(hex, h));
  return best;
}

/** Within this many hexes of the enemy, defenders stay in the victory hexes they hold. */
const HOLD_DISTANCE = 6;
/** A unit goes to build a dump at an airfield no farther than this, where the enemy is farther than the next. */
const AIRFIELD_KEEPER_RANGE = 12;
const AIRFIELD_SAFE = 4;
/** Enemy units this close to a scoring place guard it against a task force. */
const TASK_GUARD_RANGE = 3;
/** Our units this close to a weakly held scoring place may be sent to take it. */
const TASK_RANGE = 35;
/** Tank squadrons work only where the nearest enemy is at least this far: caught alone in a zone of control they are lost. */
const SQUAD_SAFE = 3;
/** A stack assaulted with less than this share of the ammunition it needs to defend falls back if it can. */
const LOW_AMMO_SHARE = 0.25;
/** Places worth at least this many points to the enemy are held as strongpoints. */
const STRONGPOINT = 50;
/** Enemy units this close to a strongpoint count as its threat; our units twice as far may come to hold it. */
const STRONGPOINT_RANGE = 4;

function planMoves(content: GameContent, state: GameState, side: Side, prof: Profile): { unitId: string; to: HexId }[] {
  const enemy = otherSide(side);
  const enemies = enemyUnits(state, side).filter((u) => combatToe(content, u) > 0);
  const enemyHexes = [...new Set(enemies.map((u) => u.hex))];
  const objectives = Object.entries(state.control)
    .filter(([, s]) => s === enemy)
    .map(([h]) => h);
  // Scoring places (60.82) we do not stand in yet: where an advance is aimed before plain enemy ground.
  const occupied = new Set(Object.values(state.units).filter((u) => u.side === side && isCombatUnit(content, u)).map((u) => u.hex));
  const scoringTargets = (content.scenario.victoryPoints?.locations ?? [])
    .filter((loc) => loc.points[side] > 0 && !loc.hexes.some((h) => occupied.has(h)))
    .map((loc) => loc.hexes[0]!);
  const ownObjectives = Object.entries(state.control)
    .filter(([, s]) => s === side)
    .map(([h]) => h);
  // In the Logistics Game the dumps worth the name (and unlimited bases) play the part of supply units.
  const dumpTons = (x: { ammo: number; fuel: number; stores: number; water: number }) => tonsOf(content, x);
  const supplyHexes = state.logistics
    ? [
        ...new Set([
          ...state.logistics.dumps.filter((x) => x.side === side && !x.dummy && dumpTons(x) >= 30).map((x) => x.hex),
          ...(content.scenario.logistics?.unlimited?.[side] ?? []),
        ]),
      ]
    : Object.values(state.supply)
        .filter((s) => s.side === side)
        .map((s) => s.hex);
  // Where each kind of supply can be had: a hungry unit marching to a dump of shells would still go hungry.
  const unlimitedHexes = content.scenario.logistics?.unlimited?.[side] ?? [];
  const holding = (k: "ammo" | "stores" | "water", least: number) =>
    state.logistics ? [...new Set([...state.logistics.dumps.filter((x) => x.side === side && !x.dummy && x[k] >= least).map((x) => x.hex), ...unlimitedHexes])] : supplyHexes;
  const storesHexes = holding("stores", 5);
  // Dumps that can feed this unit for a couple of Game-Turns, else the biggest there are.
  const storesFor = (u: Unit): HexId[] => {
    if (!state.logistics) return storesHexes;
    const need = storesNeed(content, u) * 2;
    const enough = holding("stores", need);
    if (enough.length > unlimitedHexes.length) return enough;
    const most = Math.max(0, ...state.logistics.dumps.filter((x) => x.side === side && !x.dummy).map((x) => x.stores));
    return most > 0 ? holding("stores", most) : storesHexes;
  };
  const waterHexes = holding("water", 20);
  // Wells our troops may drink from: the unlimited ones and the town wells and birs not known to be dry (52.1).
  const wellHexes = state.logistics
    ? Object.keys(content.map.hexes).filter((h) => (freeWater(content, side, h, state) || (limitedWell(content, h) && !state.logistics!.depleted.includes(h))) && !enemyHexes.includes(h))
    : [];
  const wellSet = new Set(wellHexes);
  const hot = state.weather?.kind === "hot" ? content.rules.logistics?.water.hotFactor ?? 1 : 1;
  /** Water the unit's vehicles need the next time they move (52.42, 52.51). */
  const vehicleWater = (u: Unit) => (vehicleToe(content, u) + totalTrucks(u.trucks)) * (content.rules.logistics?.water.vehicleToe ?? 0) * hot;
  /** Water at hand in a hex for the unit: its own trucks', a dump's, or a well's. */
  const waterAt = (u: Unit, h: HexId) => wellSet.has(h) || (u.log?.cargo.water ?? 0) + availableAt(content, state, side, h, "water") >= vehicleWater(u);
  const ammoHexes = holding("ammo", 2);
  const bases = content.scenario.supplyBases[side];
  // Enemy strength around each hex, for safety.
  const threat = (hex: HexId): number => {
    let t = 0;
    for (const e of enemies) {
      const d = hexDistance(hex, e.hex);
      if (d <= 3) t += unitStrength(content, e).assaultOffense / (d + 1);
    }
    return t;
  };
  const moves: { unitId: string; to: HexId; score: number }[] = [];
  // Prisoner guards stay with their camps: if they leave, the prisoners escape.
  const guardType = content.rules.pows?.guardType;
  const units = Object.values(state.units)
    .filter((u) => u.side === side && !u.raider && isCombatUnit(content, u) && !u.garrison && !u.holdUntilAssaulted && !u.frozen)
    .filter((u) => !guardType || !u.elements.some((e) => e.type === guardType))
    // Units ordered to travel by rail or sea do nothing else this Stage (8.7).
    .filter((u) => !(state.travel ?? []).some((o) => o.side === side && (o.units ?? []).includes(u.id)))
    // Units building a fortification stay at work (24.15).
    .filter((u) => !state.projects.some((p) => p.units.includes(u.id) && p.kind === "fortification"))
    .sort((a, b) => a.id.localeCompare(b.id));
  const claimed = new Map<HexId, number>();
  // Units due to go home (20.8) make for a withdrawal hex in time and wait there; nothing else claims them.
  const leaving = withdrawalGoals(content, state, side);
  // CP beyond the CPA in a Stage cost a cohesion point each (section 6). A move that would leave the unit below the
  // floor is not made: it would arrive unable to fight, and spend Stages resting.
  const overspend = (u: Unit, cost: number) => {
    const cpa = Math.max(1, unitCpa(content, u));
    return Math.max(0, u.cpSpent + cost - cpa) - Math.max(0, u.cpSpent - cpa);
  };
  const affordable = (u: Unit, h: HexId) => {
    const cost = legalDestinations(content, state, u.id).cost.get(h);
    return cost !== undefined && u.cohesion - overspend(u, cost) >= COHESION_FLOOR;
  };
  // Hexes the enemy needs for a victory, and our own supply sources: a defender keeps one
  // fighting unit in each, sending the nearest unit that can get there.
  // A level that asks for some of many places (61.8) names none of them in particular.
  const guards = new Set<HexId>();
  const victoryHexes = new Set<HexId>();
  if (prof.guard) {
    for (const v of content.scenario.victory)
      if (v.side === enemy) for (const c of v.all) if ("hexes" in c && !("atLeast" in c && c.atLeast !== undefined)) for (const h of c.hexes) victoryHexes.add(h);
    const sudden = content.scenario.victoryPoints?.suddenDeath;
    if (sudden?.side === enemy) for (const h of sudden.hexes) victoryHexes.add(h);
    // Places that score points (60.82): hold those the enemy would score for, and stand in our own scoring places.
    for (const loc of content.scenario.victoryPoints?.locations ?? [])
      if (loc.points[enemy] > 0 || loc.points[side] > 0) victoryHexes.add(loc.hexes[0]!);
    for (const h of victoryHexes) guards.add(h);
    // A supply source well behind the front needs no one standing in it.
    for (const h of content.scenario.supplySources[side]) if (victoryHexes.has(h) || nearest(h, enemyHexes) <= SOURCE_GUARD_RANGE) guards.add(h);
  }
  const guarded = new Set<string>();
  // Troops without ammunition give up in an enemy zone of control (50.12): before anything else they leave it, or
  // their hex gets a unit that has some.
  for (const m of ammoRescue(content, state, side, units)) {
    guarded.add(m.unitId);
    moves.push({ unitId: m.unitId, to: m.to, score: 0 });
  }
  // Hexes already in contact are left to the ordinary hold-or-fall-back logic: sending a
  // lone unit forward into them only gets it cut off.
  // A guard far from any supply would only run dry and surrender, so those are skipped.
  // A guard already in place stays even in contact.
  // The weakest unit there is the guard: a division waiting in a rear hex is not kept from the fighting.
  for (const g of guards) {
    const there = units
      .filter((u) => u.hex === g && !guarded.has(u.id))
      .sort((a, b) => unitStrength(content, a).assaultOffense - unitStrength(content, b).assaultOffense || a.id.localeCompare(b.id))[0];
    if (there) guarded.add(there.id);
  }
  // A hex the enemy needs for victory is guarded even far from supply: an empty one is simply lost.
  const guardOrder = [...guards]
    .filter((g) => nearest(g, enemyHexes) >= 3 && (victoryHexes.has(g) || nearest(g, supplyHexes) <= 3))
    .sort((a, b) => nearest(a, enemyHexes) - nearest(b, enemyHexes));
  for (const g of guardOrder) {
    if (units.some((u) => u.hex === g && guarded.has(u.id))) continue;
    if (Object.values(state.units).some((u) => u.side === side && u.hex === g && (u.garrison || u.holdUntilAssaulted))) continue;
    let pick: Unit | null = null;
    let pd = Infinity;
    for (const u of units) {
      if (guarded.has(u.id) || leaving.has(u.id) || onRaid(content, state, u) || u.cohesion <= -10) continue;
      // Never strip one threatened victory hex to fill a quiet one.
      if (guards.has(u.hex) && nearest(u.hex, enemyHexes) <= HOLD_DISTANCE) continue;
      const d = hexDistance(u.hex, g);
      if (d < pd && affordable(u, g)) {
        pd = d;
        pick = u;
      }
    }
    if (pick) {
      guarded.add(pick.id);
      claimed.set(g, (claimed.get(g) ?? 0) + 1);
      moves.push({ unitId: pick.id, to: g, score: 0 });
    }
  }
  // Strongpoints: a place the enemy would score heavily for is held in strength once the enemy comes near. More units
  // join its guard, nearest first, until the stack's defence matches the assault strength of the enemy around it.
  if (prof.guard) {
    for (const loc of content.scenario.victoryPoints?.locations ?? []) {
      if (loc.points[enemy] < STRONGPOINT) continue;
      const g = loc.hexes[0]!;
      if (!units.some((u) => u.hex === g) && !moves.some((m) => m.to === g)) continue;
      const threatOff = enemies.filter((e) => hexDistance(e.hex, g) <= STRONGPOINT_RANGE).reduce((n, e) => n + unitStrength(content, e).assaultOffense, 0);
      if (threatOff <= 0) continue;
      const inHex = (u: Unit) => u.hex === g || moves.some((m) => m.unitId === u.id && m.to === g);
      let def = Object.values(state.units).filter((u) => u.side === side && inHex(u)).reduce((n, u) => n + unitStrength(content, u).assaultDefense, 0);
      const free = units
        .filter((u) => !guarded.has(u.id) && !leaving.has(u.id) && u.cohesion > -10 && !(guards.has(u.hex) && nearest(u.hex, enemyHexes) <= HOLD_DISTANCE))
        .sort((a, b) => hexDistance(a.hex, g) - hexDistance(b.hex, g) || a.id.localeCompare(b.id));
      for (const u of free) {
        if (def >= threatOff) break;
        if (hexDistance(u.hex, g) > STRONGPOINT_RANGE * 2 || !affordable(u, g)) continue;
        guarded.add(u.id);
        claimed.set(g, (claimed.get(g) ?? 0) + 1);
        moves.push({ unitId: u.id, to: g, score: 0 });
        def += unitStrength(content, u).assaultDefense;
      }
    }
  }
  // Task forces: a scoring place the enemy holds weakly, or not at all, is taken by a detachment of the nearest free
  // units strong enough to break what guards it and whatever enemy stands nearer to it than they do, whatever the
  // army as a whole is doing.
  const taskGoal = new Map<string, HexId>();

  if (prof.guard) {
    const busy = (u: Unit) => guarded.has(u.id) || leaving.has(u.id) || onRaid(content, state, u) || taskGoal.has(u.id) || u.cohesion <= -10 || (guards.has(u.hex) && nearest(u.hex, enemyHexes) <= HOLD_DISTANCE);
    for (const loc of content.scenario.victoryPoints?.locations ?? []) {
      const g = loc.hexes[0]!;
      if (loc.points[side] <= 0 || loc.hexes.some((h) => occupied.has(h))) continue;
      const free = units.filter((u) => !busy(u) && hexDistance(u.hex, g) <= TASK_RANGE).sort((a, b) => hexDistance(a.hex, g) - hexDistance(b.hex, g) || a.id.localeCompare(b.id));
      if (free.length === 0) continue;
      // Enemy units nearer to the place than our nearest free unit stand in the way, or can come back to hold it.
      const reach = Math.max(TASK_GUARD_RANGE, hexDistance(free[0]!.hex, g));
      const held = enemies.filter((e) => hexDistance(e.hex, g) <= reach).reduce((n, e) => n + unitStrength(content, e).assaultDefense, 0);
      const need = Math.max(1, held * OFFENSIVE_RATIO);
      if (free.reduce((n, u) => n + unitStrength(content, u).assaultOffense, 0) < need) continue;
      let have = 0;
      for (const u of free) {
        if (have >= need) break;
        if (unitStrength(content, u).assaultOffense <= 0) continue;
        taskGoal.set(u.id, g);
        have += unitStrength(content, u).assaultOffense;
      }
    }
  }
  // Units due a historical change of assignment go to their new formation.
  for (const [id, hex] of shiftGoals(content, state, side)) if (!taskGoal.has(id)) taskGoal.set(id, hex);
  for (const [id, hex] of leaving) if (hex) taskGoal.set(id, hex);
  // Untrained units go to train behind the front, and trained battalions go to teach them (17.3).
  const training = trainingPlan(content, state, side);
  for (const [id, hex] of training.goals) if (!taskGoal.has(id)) taskGoal.set(id, hex);
  // In the Logistics Game an airfield of ours with squadrons and no dump gets a small unit from near it, to build one:
  // the planes are readied only from supplies in their own hex (38.3), and only a dump keeps what trucks bring (24.9).
  if (state.logistics && state.air && content.rules.construction?.dump) {
    for (const h of [...new Set(state.air.squadrons.filter((s) => s.side === side && content.map.hexes[s.hex] && !state.air!.facilities.some((f) => f.hex === s.hex && f.supplied)).map((s) => s.hex))].sort()) {
      if (realDumpAt(content, state, side, h) || nearest(h, enemyHexes) <= AIRFIELD_SAFE || units.some((u) => u.hex === h)) continue;
      const keeper = units
        .filter((u) => !guarded.has(u.id) && !leaving.has(u.id) && !taskGoal.has(u.id) && !onRaid(content, state, u) && totalToe(u) >= 1 && hexDistance(u.hex, h) <= AIRFIELD_KEEPER_RANGE && nearest(u.hex, enemyHexes) > AIRFIELD_SAFE)
        .sort((a, b) => unitStrength(content, a).assaultOffense - unitStrength(content, b).assaultOffense || hexDistance(a.hex, h) - hexDistance(b.hex, h) || a.id.localeCompare(b.id))[0];
      if (keeper) taskGoal.set(keeper.id, h);
    }
  }
  // Headquarters and other non-fighting units keep well clear of the enemy.
  const meet = cadreGoals(content, state, side);
  // Tank delivery and repair squadrons (22.6, 22.7) go to their own broken-down tanks where the enemy is not close,
  // else stay with the nearest unit that has tanks: they repair only in the hex.
  const tanksAt = [...new Set(Object.values(state.units).filter((u) => u.side === side && u.elements.some((e) => e.toe > 0 && content.elementTypes[e.type]?.kind === "tank")).map((u) => u.hex))];
  for (const u of Object.values(state.units)) {
    if (u.side !== side || u.frozen || !tankSquad(content, u)) continue;
    const wrecks = state.brokenDown.filter((w) => w.side === side && squadServes(content, u, w) && nearest(w.hex, enemyHexes) >= SQUAD_SAFE).map((w) => w.hex);
    const goals = wrecks.length > 0 ? wrecks : tanksAt.filter((h) => nearest(h, enemyHexes) >= SQUAD_SAFE);
    if (goals.length === 0) continue;
    meet.set(u.id, [...goals].sort((a, b) => hexDistance(u.hex, a) - hexDistance(u.hex, b) || a.localeCompare(b))[0]!);
  }
  // Engineers are no combat units (23.11): on their own they go where they have a task, else stay with troops a little
  // behind the front.
  const troopsAt = [...new Set(Object.values(state.units).filter((u) => u.side === side && !u.raider && isCombatUnit(content, u)).map((u) => u.hex))].filter((h) => nearest(h, enemyHexes) >= SQUAD_SAFE);
  for (const u of Object.values(state.units)) {
    if (u.side !== side || u.frozen || isCombatUnit(content, u) || !clearsMines(content, u) || railroadOnly(content, u) || meet.has(u.id)) continue;
    if (state.projects.some((p) => p.units.includes(u.id))) continue;
    const goal = taskGoal.get(u.id) ?? (troopsAt.includes(u.hex) ? undefined : [...troopsAt].sort((a, b) => hexDistance(u.hex, a) - hexDistance(u.hex, b) || a.localeCompare(b))[0]);
    if (goal && goal !== u.hex) meet.set(u.id, goal);
  }
  // The railroad companies make for the next hex of new track while the ground there is quiet (24.6).
  const railHead = nextRailHex(content, state.works);
  if (railHead && nearest(railHead, enemyHexes) > 5)
    for (const u of Object.values(state.units)) if (u.side === side && !u.frozen && railroadOnly(content, u) && !meet.has(u.id) && u.hex !== railHead) (isCombatUnit(content, u) ? taskGoal : meet).set(u.id, railHead);
  for (const u of Object.values(state.units)) {
    if (u.side !== side || u.raider || isCombatUnit(content, u) || u.frozen) continue;
    if (nearest(u.hex, enemyHexes) > 5) {
      // Out of danger, a headquarters that lost its troops looks for new ones.
      const goal = meet.get(u.id);
      if (goal === undefined) continue;
      let to = u.hex;
      for (const [h, cost] of legalDestinations(content, state, u.id).cost)
        if (overspend(u, cost) <= 0 && nearest(h, enemyHexes) > 5 && hexDistance(h, goal) < hexDistance(to, goal)) to = h;
      if (to !== u.hex) moves.push({ unitId: u.id, to, score: 0 });
      continue;
    }
    const reach = legalDestinations(content, state, u.id);
    let best = u.hex;
    let bestScore = nearest(u.hex, enemyHexes) * 2 - nearest(u.hex, [...bases]);
    for (const [h, cost] of reach.cost) {
      const over = overspend(u, cost);
      if (over > 0 && u.cohesion - over < COHESION_FLOOR) continue;
      const sc = nearest(h, enemyHexes) * 2 - nearest(h, [...bases]) - over * 0.5;
      if (sc > bestScore) {
        bestScore = sc;
        best = h;
      }
    }
    if (best !== u.hex) moves.push({ unitId: u.id, to: best, score: 0 });
  }
  // Logistics Game: only as much of the army goes forward as the trucks can feed. The strongest units make up the
  // striking force; the rest wait on dumps that hold stores, where they eat without needing a truck (52.2).
  const fed = new Set<string>();
  let feedLimited = false;
  if (state.logistics && prof.advance && storesHexes.length > 0) {
    let capacity = 0;
    for (const c of state.logistics.convoys) if (c.side === side) capacity += truckCapacity(content, c.trucks, "stores");
    capacity *= FEED_SHARE;
    const byStrength = [...units].sort((a, b) => unitStrength(content, b).assaultOffense - unitStrength(content, a).assaultOffense || a.id.localeCompare(b.id));
    for (const u of byStrength) {
      const need = storesNeed(content, u);
      if (need > capacity) {
        feedLimited = true;
        continue;
      }
      capacity -= need;
      fed.add(u.id);
    }
  }
  // Units eat at the start of the Game-Turn from what lies in their own hex (51.2): in the last Stage a unit ends its
  // move where there is food for it, else the stores the trucks brought it are left behind and it goes hungry.
  const lastStage = !!state.logistics && state.clock.stage === content.rules.stagesPerTurn;
  const movers = new Set(units.map((u) => u.id));
  const storesLeft = new Map<HexId, number>();
  const foodAt = (h: HexId): number => {
    let left = storesLeft.get(h);
    if (left === undefined) {
      left = availableAt(content, state, side, h, "stores");
      for (const o of Object.values(state.units)) if (o.side === side && o.hex === h && o.log && !movers.has(o.id)) left -= storesNeed(content, o);
      storesLeft.set(h, left);
    }
    return left;
  };
  const eatAt = (u: Unit, h: HexId) => {
    if (lastStage && u.log) storesLeft.set(h, foodAt(h) - storesNeed(content, u));
  };
  // Concentration: the units bound for a weak point go in together. Where those that could stand next to it this
  // Stage are not enough to assault it at the side's odds, they gather two hexes off and wait for the rest.
  const reaches = new Map<string, Reach>();
  const reachOf = (u: Unit): Reach => {
    let r = reaches.get(u.id);
    if (!r) reaches.set(u.id, (r = legalDestinations(content, state, u.id)));
    return r;
  };
  const gather = new Set<HexId>();
  for (const g of prof.strike ?? []) {
    const able = units.filter(
      (u) =>
        !guarded.has(u.id) && !taskGoal.has(u.id) && u.cohesion > -10 && unitStrength(content, u).assaultOffense > 0 && hexDistance(u.hex, g) <= STRIKE + 3 &&
        (hexDistance(u.hex, g) === 1 || [...reachOf(u).cost.keys()].some((h) => hexDistance(h, g) === 1)),
    );
    if (able.length === 0 || previewDifferential(content, state, able, g) < prof.assaultAt) gather.add(g);
  }
  for (const u of units) {
    // Training stops when the unit spends CP (17.33): trainees and their instructors stay unless short of stores or water.
    if (training.stay.has(u.id) && !(u.log && (u.log.hungryTurns > 0 || u.log.dryStages > 0))) {
      eatAt(u, u.hex);
      continue;
    }
    if (guarded.has(u.id) || u.cohesion <= -10 || leaving.get(u.id) === null) eatAt(u, u.hex);
    if (guarded.has(u.id) || leaving.get(u.id) === null || onRaid(content, state, u)) continue;
    if (u.cohesion <= -10) continue; // rest to recover
    const reach: Reach = reachOf(u);
    if (reach.cost.size <= 1) {
      eatAt(u, u.hex);
      continue;
    }
    const cpa = Math.max(1, unitCpa(content, u));
    const need = lastStage && u.log && !taskGoal.has(u.id) ? storesNeed(content, u) : 0;
    const own = unitStrength(content, u);
    const mobile = cpa >= 25;
    // Attackers head for the nearest objective the enemy holds. Defenders hold the
    // objectives they stand on, and otherwise make for the nearest own objective the
    // enemy has not yet reached.
    // A unit with no ammunition in reach surrenders if assaulted (15.88): a defender in
    // that state falls back on its supply instead of holding.
    // In the Logistics Game a unit going hungry, thirsty or out of ammunition falls back on a dump, attacker or not.
    const dry =
      supplyHexes.length > 0 &&
      (u.log
        ? u.log.hungryTurns > 0 || u.log.dryStages > 0 || u.log.ammo + availableAt(content, state, side, u.hex, "ammo") <= 0
        : !prof.advance && ammoAvailable(content, state, u) === 0);
    const task = taskGoal.get(u.id);
    const unfed = feedLimited && !fed.has(u.id) && !task;
    // A task force advances like an attacker whatever the army's posture.
    const advance = (prof.advance && !unfed) || !!task;
    // A unit due to go home leaves whatever else it lacks: it is lost if it is not there in time.
    const going = leaving.get(u.id);
    if (!going && !advance && !mobile && !dry && ownObjectives.includes(u.hex)) continue;
    // A hex the enemy needs for victory is never left empty with the enemy close, even without ammunition. One guard
    // holds it: where another unit there is the guard already, this one is free to go.
    const guardHere = units.some((x) => x.hex === u.hex && x.id !== u.id && guarded.has(x.id));
    if (!going && prof.guard && guards.has(u.hex) && nearest(u.hex, enemyHexes) <= HOLD_DISTANCE && !guardHere) continue;
    let goalList: HexId[];
    if (going) goalList = [going];
    else if (dry && u.log) {
      const lacking = [
        ...(u.log.hungryTurns > 0 ? storesFor(u) : []),
        ...(u.log.dryStages > 0 ? waterHexes : []),
        ...(u.log.ammo + availableAt(content, state, side, u.hex, "ammo") <= 0 ? ammoHexes : []),
      ];
      goalList = lacking.length > 0 ? lacking : supplyHexes;
    } else if (dry) goalList = supplyHexes;
    else if (task) goalList = [task];
    else if (unfed) {
      const feeding = storesFor(u);
      const safe = feeding.filter((h) => nearest(h, enemyHexes) >= 3);
      goalList = safe.length > 0 ? safe : feeding;
    }
    else if (prof.strike && prof.strike.some((h) => hexDistance(u.hex, h) <= STRIKE + 3)) goalList = [...prof.strike];
    else if (prof.objective) goalList = [prof.objective];
    else if (advance) goalList = scoringTargets.length > 0 ? scoringTargets : objectives.length > 0 ? objectives : enemyHexes;
    else {
      const safe = ownObjectives.filter((h) => nearest(h, enemyHexes) >= 3);
      goalList = safe.length > 0 ? safe : ownObjectives.length > 0 ? ownObjectives : [...bases];
    }
    let goal: HexId | null = null;
    let gd = Infinity;
    for (const g of goalList) {
      const dd = hexDistance(u.hex, g) + (claimed.get(g) ?? 0) * 3;
      if (dd < gd) {
        gd = dd;
        goal = g;
      }
    }
    let best = u.hex;
    let bestScore = -Infinity;
    // With no ammunition on it, whatever lies in its hex, it does not go where it would have to be brought back from
    // at once (50.12).
    const empty = !!u.log && u.log.ammo <= 0 && ammoCapacity(content, u) > 0;
    for (const [h, cost] of reach.cost) {
      if (empty && h !== u.hex && dryAt(content, state, side, h, enemyHexes)) continue;
      let score = 0;
      const waiting = !!goal && !task && gather.has(goal);
      if (goal) score -= (task ? Math.max(prof.objectiveWeight, 3) : prof.objectiveWeight) * (waiting ? Math.abs(hexDistance(h, goal) - GATHER_DISTANCE) : hexDistance(h, goal));
      if (waiting && hexDistance(h, goal!) <= 1) score -= prof.objectiveWeight * 2;
      // Vehicles that would stand without water could not move on from there (52.51).
      if (state.logistics && h !== u.hex && vehicleWater(u) > 0 && !waterAt(u, h)) score -= DRY_STOP;
      const ed = nearest(h, enemyHexes);
      const danger = threat(h);
      if (advance) {
        // Close with the enemy where we are stronger; avoid stacks we cannot beat.
        if (ed === 1) score += own.assaultOffense >= danger * 0.8 ? 2 : -prof.safetyWeight * 2;
      } else {
        if (mobile) score -= Math.abs(ed - 3) * prof.safetyWeight * 0.5; // screen at a distance
        else score -= (danger / 10) * prof.safetyWeight;
        // Standing next to the enemy is only worth it inside an objective.
        if (ed <= 1 && !ownObjectives.includes(h)) score -= prof.safetyWeight * 2;
        if (ownObjectives.includes(h) && !mobile) score += 3;
      }
      // Stay within reach of supply. In the Logistics Game supply comes only as far as the trucks can bring it,
      // so the leash is a fixed number of hexes from a real dump and pulls twice as hard.
      if (supplyHexes.length > 0 && prof.supplyWeight > 0) {
        const sd = nearest(h, supplyHexes);
        const free = state.logistics ? LOGISTICS_LEASH : cpa / 4;
        const weight = state.logistics ? prof.supplyWeight * 2 : prof.supplyWeight;
        if (sd > free) score -= weight * (sd - free);
      }
      // Each CP spent beyond the CPA in a Stage costs a cohesion point (section 6): counted against what the unit has
      // already spent this Stage, and weighed heavily once the unit would fall low enough to need rest.
      // Next to the enemy the Stage's fighting is to be paid for too: an assault, and defending against theirs (11.2).
      const fight = ed <= 1 ? content.rules.combatCp.assault + content.rules.combatCp.defend : 0;
      const over = Math.max(0, u.cpSpent + cost + fight - cpa) - Math.max(0, u.cpSpent - cpa);
      if (over > 0) score -= over * 0.5 + Math.max(0, COHESION_FLOOR - (u.cohesion - over)) * 6;
      score -= (claimed.get(h) ?? 0) * 1.5;
      if (need > 0 && foodAt(h) >= need) score += prof.objectiveWeight * FED_HEXES;
      if (h === u.hex) score += 0.5; // a small preference for not wasting CP
      if (score > bestScore) {
        bestScore = score;
        best = h;
      }
    }
    eatAt(u, best);
    if (best !== u.hex) {
      claimed.set(best, (claimed.get(best) ?? 0) + 1);
      moves.push({ unitId: u.id, to: best, score: bestScore });
    }
  }
  return moves.map(({ unitId, to }) => ({ unitId, to }));
}

// ----------------------------------------------------------------- patrols

/** In the Logistics Game, patrols go only against enemy hexes this close to our fighting units... */
const PATROL_FRONT = 2;
/** ...with at most this many points each: a point lost on the target is a chance, the ammunition and fuel are certain. */
const PATROL_POINTS = 2;

/**
 * Patrols cost nothing under abstract logistics and can wound the enemy, so every hex that can patrol sends what it
 * may to the nearest enemy hex it reaches, up to the limit per target. In the Logistics Game each point costs
 * ammunition and fuel from the hex it leaves (16.16): patrols then go only against enemy stacks at the front, with a
 * couple of points, and only from hexes whose ammunition still covers an assault by the units there afterwards.
 */
function planPatrols(content: GameContent, state: GameState, side: Side, sources: readonly { hex: HexId; points: number; targets: readonly HexId[] }[]): PatrolOrder[] {
  const cap = content.rules.patrol?.maxPointsPerTarget ?? 0;
  const costly = !!state.logistics;
  const fighting = Object.values(state.units).filter((u) => u.side === side && isCombatUnit(content, u) && combatToe(content, u) > 0);
  const atFront = (t: HexId) => fighting.some((u) => hexDistance(u.hex, t) <= PATROL_FRONT);
  // What a source hex can spare: its ammunition beyond what its own units need for an assault.
  const spare = (hex: HexId): number => {
    if (!costly) return Infinity;
    const need = fighting.filter((u) => u.hex === hex).reduce((n, u) => n + ammoFor(content, u, "assault"), 0);
    const have = availableAt(content, state, side, hex, "ammo") + fighting.filter((u) => u.hex === hex).reduce((n, u) => n + (u.log?.ammo ?? 0), 0);
    return Math.max(0, Math.floor(have - need));
  };
  const byTarget = new Map<HexId, { hex: HexId; points: number }[]>();
  for (const s of sources) {
    const targets = costly ? s.targets.filter(atFront) : s.targets;
    const target = [...targets].sort((a, b) => hexDistance(s.hex, a) - hexDistance(s.hex, b) || a.localeCompare(b))[0];
    if (!target) continue;
    const list = byTarget.get(target) ?? [];
    const room = (costly ? Math.min(cap, PATROL_POINTS) : cap) - list.reduce((n, f) => n + f.points, 0);
    const points = Math.min(room, s.points, spare(s.hex));
    if (points <= 0) continue;
    list.push({ hex: s.hex, points });
    byTarget.set(target, list);
  }
  return [...byTarget].map(([target, from]) => ({ target, from }));
}

// ---------------------------------------------------------------- reaction

/**
 * React only when the enemy next door could assault the unit at odds it
 * would fall back from anyway; then pull back to the reachable hex farthest
 * from the enemy. Units holding an objective stay.
 */
function planReaction(content: GameContent, state: GameState, side: Side, prof: Profile, units: readonly string[]): { unitId: string; to: HexId }[] {
  const enemies = enemyUnits(state, side).filter((u) => combatToe(content, u) > 0);
  const objectives = new Set(Object.entries(state.control).filter(([, s]) => s === side).map(([h]) => h));
  const out: { unitId: string; to: HexId }[] = [];
  for (const id of units) {
    const u = state.units[id];
    // Rommel slips away by himself when the enemy reaches him.
    if (!u || objectives.has(u.hex) || isRommel(content, u)) continue;
    const adjacent = enemies.filter((e) => hexDistance(e.hex, u.hex) === 1);
    if (adjacent.length === 0 || previewDifferential(content, state, adjacent, u.hex) < prof.retreatAt) continue;
    // Out of reach of the attack, a few hexes off, at the least cost in cohesion: every CP beyond the CPA costs a
    // point (section 6), and a unit that runs as far as it can arrives too disorganized to fight or move on.
    const reach = reactionHexes(content, state, id);
    const cpa = Math.max(1, unitCpa(content, u));
    const foes = enemies.map((e) => e.hex);
    let best = u.hex;
    let bestScore = -Infinity;
    for (const [h, cost] of reach.cost) {
      const dist = nearest(h, foes);
      if (dist < 2) continue;
      const over = Math.max(0, u.cpSpent + cost - cpa) - Math.max(0, u.cpSpent - cpa);
      const after = u.cohesion - over;
      const score = Math.min(dist, REACTION_DISTANCE) * 4 - over - Math.max(0, COHESION_FLOOR - after) * 3 - cost * 0.01;
      if (score > bestScore) [best, bestScore] = [h, score];
    }
    // Running only to arrive broken is no better than standing.
    if (best !== u.hex && u.cohesion - (Math.max(0, u.cpSpent + (reach.cost.get(best) ?? 0) - cpa) - Math.max(0, u.cpSpent - cpa)) > content.rules.cohesion.surrenderWhenAssaulted)
      out.push({ unitId: id, to: best });
  }
  return out;
}

// ------------------------------------------------------------------- fleet

/**
 * Send the heaviest ships that may sail to the coastal hexes holding the
 * most enemy strength; ships at Malta come home.
 */
function planFleet(content: GameContent, state: GameState, side: Side, ships: readonly string[], hexes: readonly HexId[]): { shipId: string; hex: HexId }[] {
  // Not under the guns of the coast or of the wreck at Tobruk (30.35, 30.39).
  const hulk = state.hulkGone ? undefined : content.scenario.hulk;
  const guarded = (h: HexId) => (!!hulk && hexDistance(h, hulk.hex) <= 1) || Object.values(state.units).some((u) => u.side !== side && u.hex === h && shoreGuns(content, u).some((i) => content.elementTypes[u.elements[i]!.type]?.immobile));
  const coast = new Set(hexes.filter((h) => !guarded(h)));
  const enemy = Object.values(state.units).filter((u) => u.side !== side && combatToe(content, u) > 0 && coast.has(u.hex));
  const weight = new Map<HexId, number>();
  for (const u of enemy) weight.set(u.hex, (weight.get(u.hex) ?? 0) + unitStrength(content, u).assaultDefense);
  const targets = [...weight].sort((a, b) => b[1] - a[1]).map(([h]) => h);
  const out: { shipId: string; hex: HexId }[] = [];
  const pool = ships.map((id) => state.ships.find((s) => s.id === id)!).sort((a, b) => b.gun - a.gun);
  let i = 0;
  for (const s of pool) {
    // A ship waiting off the coast for commandos ashore stays for them (27.77).
    if (s.carried !== undefined && s.at !== "port" && s.at !== "malta" && hexes.includes(s.at) && state.units[s.carried]?.hex === s.at) {
      out.push({ shipId: s.id, hex: s.at });
      continue;
    }
    if (s.at === "malta") {
      out.push({ shipId: s.id, hex: "port" });
      continue;
    }
    if (targets.length === 0 || s.gun < 2) continue;
    out.push({ shipId: s.id, hex: targets[i % targets.length]! });
    i++;
  }
  const free = pool.filter((s) => !out.some((o) => o.shipId === s.id));
  return [...out, ...commandoLandings(content, state, side, free, [...coast])];
}

// ------------------------------------------------------------------ combat

/** Emplaced guns with nothing else to do fire at the ships off their coast (30.35). */
function withShoreGuns(content: GameContent, state: GameState, cmd: Command, shore: readonly string[]): Command {
  if (cmd.type !== "SubmitCombat" || shore.length === 0) return cmd;
  const busy = new Set(cmd.barrages.flatMap((b) => b.units));
  const more = shore.flatMap((id) => {
    const u = state.units[id]!;
    const guns = shoreGuns(content, u).filter((i) => {
      const t = content.elementTypes[u.elements[i]!.type]!;
      return (t.seaBarrage ?? 0) > 0 || (t.immobile === true && !busy.has(id));
    });
    return guns.length > 0 ? [{ target: u.hex, units: [id], guns: { [id]: guns }, atShips: true as const }] : [];
  });
  return more.length > 0 ? { ...cmd, barrages: [...cmd.barrages, ...more] } : cmd;
}

/** A stretch of our own ground this small, closed in by the enemy and its zones of control, is cut off. */
const POCKET_SIZE = 40;
/** Fights a cut-off position keeps ammunition for: what it has beyond that it may spend attacking. */
const POCKET_RESERVE = 6;
/** How much better than the usual odds an attack from a pocket has to be, to be worth its ammunition. */
const POCKET_ODDS = 2;

/**
 * Ammunition our units in each pocket may still spend, beyond a reserve for defending themselves: by unit. Units not
 * cut off are not listed. Without the Logistics Game there is no ammunition to keep.
 */
function pocketSpare(content: GameContent, state: GameState, side: Side): Map<string, { left: number }> {
  const out = new Map<string, { left: number }>();
  if (!state.logistics) return out;
  const zoc = zocMap(content, state, otherSide(side));
  const enemy = new Set(Object.values(state.units).filter((u) => u.side !== side && isCombatUnit(content, u)).map((u) => u.hex));
  const own = Object.values(state.units).filter((u) => u.side === side && u.log && isCombatUnit(content, u));
  const ownHexes = new Set(own.map((u) => u.hex));
  const land = (h: HexId) => {
    const t = content.map.hexes[h];
    return t !== undefined && !content.terrain[t]?.water;
  };
  const seen = new Set<HexId>();
  for (const start of [...ownHexes].sort()) {
    if (seen.has(start)) continue;
    const region = new Set<HexId>([start]);
    const queue = [start];
    let open = false;
    while (queue.length > 0 && !open) {
      const h = queue.shift()!;
      // Through the enemy's zone of control nothing passes, except where our own troops stand.
      if (zoc.has(h) && !ownHexes.has(h)) continue;
      for (const n of neighbourIds(h)) {
        if (region.has(n) || !land(n) || enemy.has(n)) continue;
        region.add(n);
        queue.push(n);
        if (region.size > POCKET_SIZE) open = true;
      }
    }
    for (const h of region) if (ownHexes.has(h)) seen.add(h);
    if (open) continue;
    const units = own.filter((u) => region.has(u.hex));
    const stock = state.logistics.dumps.filter((x) => x.side === side && !x.dummy && region.has(x.hex)).reduce((n, x) => n + x.ammo, 0) + units.reduce((n, u) => n + u.log!.ammo, 0);
    const keep = units.reduce((n, u) => n + ammoFor(content, u, "assault") * POCKET_RESERVE, 0);
    const pocket = { left: stock - keep };
    for (const u of units) out.set(u.id, pocket);
  }
  return out;
}

function planCombat(
  content: GameContent,
  state: GameState,
  side: Side,
  prof: Profile,
  targets: readonly HexId[],
  obligations: readonly { hex: HexId; units: readonly string[]; holdOff: number }[],
): Command {
  const own = Object.values(state.units).filter((u) => u.side === side && combatToe(content, u) > 0 && !u.pinned && !allBombed(u) && !u.reserve && u.cohesion > content.rules.cohesion.cannotAct);
  const used = new Set<string>();
  const assaults: { target: HexId; units: string[]; probe?: boolean }[] = [];
  // Units without water may barrage and defend but not assault (52.52).
  // An assault costs CP, and defending later in the Stage more: past the CPA each is a cohesion point (11.2, section 6).
  const worn = (u: Unit) => {
    const cpa = Math.max(1, unitCpa(content, u));
    const spent = u.cpSpent - (u.combatCp ?? 0);
    const over = Math.max(0, spent + content.rules.combatCp.assault + content.rules.combatCp.defend - cpa) - Math.max(0, u.cpSpent - cpa);
    return u.cohesion - over < COHESION_FLOOR;
  };
  const ableToAssault = (u: Unit) => strengthInHex(content, state, u).assaultOffense > 0 && !cannotAssault(u) && !vehiclesTooDry(content, state, u);
  // Obligations are met all the same: probes go by ableToAssault.
  const canAssault = (u: Unit) => ableToAssault(u) && !worn(u);
  const scored = targets
    .map((t) => {
      const attackers = own.filter((u) => hexDistance(u.hex, t) === 1 && canAssault(u));
      const cut = Object.values(state.units).filter((u) => u.side !== side && u.hex === t).every((u) => knownCutOff(content, state, u));
      return { t, attackers, cut, diff: attackers.length > 0 ? previewDifferential(content, state, attackers, t) : -99 };
    })
    .sort((a, b) => b.diff - a.diff);
  // A cut-off position keeps what it needs to hold out: it attacks only at better odds, and with what it can spare.
  const spare = pocketSpare(content, state, side);
  const cost = (us: readonly Unit[], use: "barrage" | "assault") => us.reduce((n, u) => n + ammoFor(content, u, use), 0);
  const affords = (us: readonly Unit[], use: "barrage" | "assault") => {
    const by = new Map<{ left: number }, number>();
    for (const u of us) {
      const p = spare.get(u.id);
      if (p) by.set(p, (by.get(p) ?? 0) + cost([u], use));
    }
    for (const [p, n] of by) if (p.left < n) return false;
    for (const [p, n] of by) p.left -= n;
    return true;
  };
  // Troops beside the enemy with no dump of theirs in the hex keep back enough to defend once: what they fire now is
  // gone until the lorries come, and empty beside the enemy they give up (50.12).
  const keep = new Map<string, number>();
  if (state.logistics) {
    const foes = Object.values(state.units).filter((u) => u.side !== side && isCombatUnit(content, u)).map((u) => u.hex);
    for (const u of own) {
      if (!u.log || spare.has(u.id) || availableAt(content, state, side, u.hex, "ammo") > 0 || !foes.some((h) => hexDistance(h, u.hex) <= 1)) continue;
      keep.set(u.id, u.log.ammo - ammoFor(content, u, "assault"));
    }
  }
  const keeps = (u: Unit, use: "barrage" | "assault") => {
    const left = keep.get(u.id);
    if (left === undefined) return true;
    if (left < cost([u], use)) return false;
    keep.set(u.id, left - cost([u], use));
    return true;
  };
  for (const s of scored) {
    let attackers = s.attackers.filter((u) => !used.has(u.id) && (!keep.has(u.id) || keep.get(u.id)! >= cost([u], "assault")));
    if (attackers.length === 0) continue;
    let diff = previewDifferential(content, state, attackers, s.t);
    const need = s.cut ? Math.min(prof.assaultAt, -3) : prof.assaultAt;
    if (attackers.some((u) => spare.has(u.id)) && (diff < need + POCKET_ODDS || !affords(attackers, "assault"))) {
      attackers = attackers.filter((u) => !spare.has(u.id));
      if (attackers.length === 0) continue;
      diff = previewDifferential(content, state, attackers, s.t);
    }
    // Defenders cut off from supply may have no ammunition left and give up when assaulted: worth a poorer attack.
    if (diff < need) continue;
    for (const u of attackers) {
      used.add(u.id);
      keeps(u, "assault");
    }
    assaults.push({ target: s.t, units: attackers.map((u) => u.id) });
  }
  // Hexes we must attack but will not assault in force: guns hold them off (below), or a probe.
  // Guns support the assaults; otherwise they hold off hexes we are obliged to attack.
  const barrages = new Map<HexId, string[]>();
  const firing = new Set<string>();
  for (const o of obligations) {
    if (assaults.some((a) => a.target === o.hex)) continue;
    // Only enough guns for all its battalions hold a hex off (10.34).
    const guns: string[] = [];
    for (const u of own
      .filter((u) => !firing.has(u.id) && unitStrength(content, u).barrage > 0 && hexDistance(u.hex, o.hex) <= content.rules.barrageRange)
      .sort((a, b) => unitStrength(content, b).barrage - unitStrength(content, a).barrage)) {
      if (guns.length > 0 && holdingOff(content, state, guns) >= o.holdOff) break;
      guns.push(u.id);
    }
    // Holding the enemy off is cheaper than the probe it saves, so a pocket's guns still do it, out of its reserve.
    if (guns.length > 0 && holdingOff(content, state, guns) >= o.holdOff) {
      affords(guns.map((id) => state.units[id]!), "barrage");
      for (const id of guns) firing.add(id);
      barrages.set(o.hex, guns);
      continue;
    }
    let probers = own.filter((u) => !used.has(u.id) && hexDistance(u.hex, o.hex) === 1 && ableToAssault(u));
    // With no way back a stack that leaves a hex alone gives itself up (10.36): the weakest of the larger assaults goes there instead.
    if (probers.length === 0 && o.units.some((id) => state.units[id] && wayBack(content, state, state.units[id]!, o.hex) === null)) {
      const spare = assaults
        .filter((a) => a.units.length > 1)
        .flatMap((a) => a.units.map((id) => ({ a, u: state.units[id]! })))
        .filter(({ u }) => o.units.includes(u.id) && ableToAssault(u))
        .sort((x, y) => unitStrength(content, x.u).assaultOffense - unitStrength(content, y.u).assaultOffense || x.u.id.localeCompare(y.u.id))[0];
      if (spare) {
        spare.a.units = spare.a.units.filter((id) => id !== spare.u.id);
        probers = [spare.u];
      }
    }
    if (probers.length === 0) continue;
    // A probe needs only enough units to count (10.31): the strongest go, as few as will do, and the rest stay out of it.
    const few: Unit[] = [];
    for (const u of [...probers].sort((a, b) => unitStrength(content, b).assaultOffense - unitStrength(content, a).assaultOffense || a.id.localeCompare(b.id))) {
      few.push(u);
      if (previewDifferential(content, state, few, o.hex, true) >= PROBE_COUNTS_FROM) {
        probers = few;
        break;
      }
    }
    // A probe at too poor odds does not count (10.31): then fall back, or, with no way back, fight in earnest.
    const counts = previewDifferential(content, state, probers, o.hex, true) >= PROBE_COUNTS_FROM;
    if (!counts && o.units.every((id) => !state.units[id] || wayBack(content, state, state.units[id]!, o.hex) !== null)) continue;
    for (const u of probers) used.add(u.id);
    assaults.push({ target: o.hex, units: probers.map((u) => u.id), ...(counts ? { probe: true } : {}) });
  }
  // A headquarters that defends itself is no target for guns (12.22).
  const troopsAt = new Set(enemyUnits(state, side).filter((u) => combatToe(content, u) > 0).map((u) => u.hex));
  const wanted = [...assaults.map((a) => a.target), ...obligations.filter((o) => !assaults.some((a) => a.target === o.hex)).map((o) => o.hex)].filter((h) => troopsAt.has(h));
  for (const u of own) {
    if (unitStrength(content, u).barrage <= 0 || firing.has(u.id)) continue;
    // From a pocket, guns fire only to help an assault in.
    const t = wanted.find((h) => hexDistance(u.hex, h) <= content.rules.barrageRange && (!spare.has(u.id) || assaults.some((a) => a.target === h && !a.probe)));
    if (!t || (spare.has(u.id) && !affords([u], "barrage")) || !keeps(u, "barrage")) continue;
    barrages.set(t, [...(barrages.get(t) ?? []), u.id]);
  }
  // Warships at sea bombard whatever enemy hex they can reach, the strongest first.
  const ships: { shipId: string; target: HexId }[] = [];
  for (const s of side === "commonwealth" ? (state.ships ?? []) : []) {
    const reachable = targets.filter((t) => troopsAt.has(t) && bombardStrength(content, s, t) > 0);
    if (reachable.length === 0) continue;
    const strength = (h: HexId) => Object.values(state.units).filter((u) => u.hex === h && u.side !== side).reduce((n, u) => n + unitStrength(content, u).assaultDefense, 0);
    reachable.sort((a, b) => strength(b) - strength(a) || a.localeCompare(b));
    ships.push({ shipId: s.id, target: reachable[0]! });
  }
  // An assault announced to keep slower units from reacting has to be made (8.53b).
  const guns = [...barrages].map(([target, units]) => ({ target, units }));
  for (const due of owed(content, state, { side, assaults, barrages: guns })) {
    for (const a of assaults) a.units = a.units.filter((id) => id !== due.unitId);
    const there = assaults.find((a) => due.hexes.includes(a.target));
    if (there) there.units.push(due.unitId);
    else assaults.push({ target: due.hexes[0]!, units: [due.unitId] });
  }
  return { type: "SubmitCombat", side, assaults: assaults.filter((a) => a.units.length > 0), barrages: guns, ships };
}
export * from "./selfplay.js";
export { planOffMap } from "./offmap.js";
export { airfieldNeeds, navalMix, offensiveStock, planConvoys, planNavalConvoys, planProduction, stockedForOffensive } from "./quartermaster.js";
export { planAirMissions, planSquadronMoves, planStrategicAir } from "./airplan.js";
export { planAntiTankAddOn, planHistoricalShift, planReorganize, planUpgrade, shiftGoals, cadreGoals, withdrawalGoals } from "./organizer.js";
export { aboutToFall, planDummies, planDump, planExpedient, planSites, planWorks } from "./expedients.js";
export { planFormRaider, planRaid, raiderMoves } from "./raiders.js";
export { planSas } from "./commandos.js";
export { planRides } from "./refit.js";
export { planCoasters, planDivert, planFlySupply, productionCity, planRollingStock, planSupplyOrders, planTravel } from "./journeys.js";
export { planDestroyFacility, planLoads, planReserves, planReturnWithdrawn, planSquadOrders, planTransferPlanes, releaseReserves, trainingPlan } from "./extras.js";
