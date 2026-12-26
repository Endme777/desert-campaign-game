/** Plain-language lines for game events, used by the log and the reports. */
import type { AirMissionKind, ConvoyMakeUp, GameContent, GameEvent, GameState, ProjectKind, Side, Supplies, Unit, Weather } from "@desert/engine";
import type { AirTargetKind } from "@desert/engine";
import { hiddenRaider, isMapHex, mapIndex } from "@desert/engine";
import { plurals, things } from "./plurals";

/** The sizes of units, in words. */
export const SIZE_NAMES: Record<Unit["size"], string> = { division: "division", superBrigade: "large brigade", brigade: "brigade", battalion: "battalion", company: "company", hq: "headquarters" };

export const SIDE_NAMES: Record<Side, string> = { axis: "Axis", commonwealth: "Commonwealth" };

const BASE_NAMES: Readonly<Record<string, string>> = { airfield: "airfield", strip: "landing strip", basin: "flying boat basin", alighting: "alighting area" };

/** The Availability Levels of a raid on Malta, as the page writes them. */
export const RAID_LEVELS = ["none", "I", "II", "III", "IV"];

/** Squadrons by the names of the time; those raised during the game have only a number. */
export const squadronName = (id: string): string => id.replace(/^(?:ax|cw)-new-/, "New ").replace(/-/g, " ");

/** What a wreck was, trucks included. */
export const vehicleName = (content: GameContent, type: string): string => content.elementTypes[type]?.name ?? type.replace(/^truck\.(\w+)$/, "$1 truck");

export function hexName(content: GameContent, hex: string): string {
  const place = mapIndex(content).places.get(hex);
  if (place) return `${place.name} (${hex})`;
  // Off-map bases (Malta, Italy/Sicily, Crete) carry their names in the air set-up.
  // Ports and depots in the rear, off the map, are named in the supply set-up.
  const base = content.scenario.air?.facilities.find((f) => f.hex === hex);
  // On the map, a base is not the place it is named after: Sollum has its landing strip next to it.
  if (base && isMapHex(hex)) return `${base.name} ${BASE_NAMES[base.kind]} (${hex})`;
  return base?.name ?? content.scenario.logistics?.rear?.stations.find((s) => s.id === hex)?.name ?? hex;
}

/** Events about the enemy's log sheet or supply contents, which the player may not see. */
export function isPrivateToEnemy(e: GameEvent, state: GameState, human: Side): boolean {
  switch (e.type) {
    case "UnitMoved": {
      const u = state.units[e.unitId];
      return u !== undefined && hiddenRaider(u, human);
    }
    case "AmmoShort":
    case "AmmoSpent":
    case "BreakdownCheck":
    case "OnFoot":
    case "NoFuel":
    case "FuelDrawn":
    case "NoWater":
    case "NoStores":
    case "HalfRations":
    case "NoPasta":
    case "SupplyAttrition":
      return state.units[e.unitId]?.side !== human;
    case "Siphoned":
      return state.units[e.to]?.side !== human;
    case "AirRefit":
    case "PlanesInSandstorm":
    case "PlanesTransferred":
    case "SquadronRaised":
    case "CrashLanding":
    case "CapturedPlanesFly":
    case "MinesSwept":
      return e.side !== human;
    case "WellPoisoned":
      // An attempt is secret; a poisoned well found by the enemy is not.
      return e.roll !== undefined && e.side !== human;
    case "WellSweetened":
      return e.side !== human;
    case "RaiderSpotted":
      // A raider that slips by has not been noticed.
      return !e.eliminated && e.side !== human;
    case "WellDepleted":
      // Found dry by trying it, the well is known to both; drawn dry, it is the drawer's secret (52.14).
      return !e.found && e.side !== human;
    case "WellDrawn":
    case "PipelineDestroyed":
    case "DumpBlown":
    case "SupplyExhausted":
    case "FuelEvaporated":
    case "ConvoyMoved":
    case "ConvoyUnloaded":
    case "ReplacementsBrokeDown":
    case "ConvoyBrokeDown":
    case "TrucksLost":
    case "NavalTonnage":
    case "ShipUnloaded":
    case "RearDelivered":
    case "RailCarried":
    case "TravelOrdered":
    case "TravelFailed":
    case "Travelled":
    case "RailRested":
    case "RollingStockBrought":
    case "RollingStockLost":
    case "SupplyFlown":
    case "RepairAttempt":
    case "WreckTowed":
    case "UnitChanged":
      return e.side !== human;
    case "ReplacementsAbsorbed":
    case "ReserveSet":
    case "ReserveReleased":
    case "Detached":
    case "Trained":
    case "Assigned":
    case "Unassigned":
    case "MakeUpShrank":
    case "BattalionsLost":
    case "UnitRebuilt":
      return state.units[e.unitId]?.side !== human;
    case "BattleGroupFormed":
    case "BattleGroupDissolved":
      return e.side !== human;
    case "SupplyPlanned":
    case "SupplyConvoySailed":
    case "ReplacementsSunk":
    case "SupplyBlown":
    case "ReplacementsArrived":
    case "ReplacementsHeld":
    case "ProductionPlanned":
    case "ProductionRolled":
    case "ProductionUnshipped":
    case "TrucksArrived":
    case "ConstructionStarted":
    case "ConstructionHalted":
    case "ConstructionDone":
    case "RaiderFormed":
    case "RaidersEscort":
    case "RaiderSlipped":
    case "LeftMap":
    case "ReachedBox":
    case "VoluntarilyWithdrawn":
    case "WithdrawnReturned":
    case "UnitReleased":
    case "DummyDumpBuilt":
    case "AntiTankAdded":
    case "UpgradeSent":
    case "ReserveSent":
    case "UnitUpgraded":
    case "RefitStarted":
    case "RefitEnded":
      return e.side !== human;
    case "Attached":
      return state.units[e.to]?.side !== human;
    default:
      return false;
  }
}

export const MISSION_NAMES: Record<AirMissionKind, string> = {
  cap: "combat air patrol",
  capOffensive: "offensive combat air patrol",
  scramble: "scramble",
  suppress: "flak suppression",
  strafe: "strafing",
  bomb: "bombing",
  recon: "reconnaissance",
  transport: "transport",
  drop: "supply drop",
};

/** What the result of an attack from the air means for its target. */
export function strikeResult(target: AirTargetKind, mission: "bomb" | "strafe", n: number): string {
  if (n <= 0) return "no effect";
  const dice = `${n} ${n === 1 ? "die" : "dice"}`;
  switch (target) {
    case "units":
      return mission === "bomb" ? `pins up to ${n} ${n === 1 ? "battalion" : "battalions"} (tanks and guns count double)` : `up to ${n} TOE of infantry lost`;
    case "convoy":
    case "trucks":
      return `up to ${n} Truck ${n === 1 ? "Point" : "Points"} lost`;
    case "dump":
      return `${mission === "strafe" ? n * 10 : n}% destroyed`;
    case "facility":
      return `down ${n} ${n === 1 ? "level" : "levels"}`;
    case "port":
      return `works ${n} ${n === 1 ? "level" : "levels"} worse for now`;
    case "planes":
      return `${dice} of planes hit`;
    case "tanks":
      return `${dice} of armor points lost`;
    case "flak":
      return `up to ${n} ${n === 1 ? "point" : "points"} lost`;
    case "fortification":
      return "hit";
    case "pipeline":
      return n >= 2 ? "cut" : "no effect";
    case "road":
    case "railroad":
      return "cut";
    default:
      return `result ${n}`;
  }
}

/** What air missions are flown against, in words. */
export const AIR_TARGETS: Readonly<Record<AirTargetKind, string>> = {
  units: "troops",
  convoy: "truck convoys",
  dump: "supply dumps",
  facility: "the air facility",
  port: "the port",
  fortification: "fortifications",
  planes: "planes on the ground",
  pipeline: "the pipeline",
  ships: "ships",
  flak: "anti-aircraft guns",
  mines: "the harbor, with mines",
  tanks: "tanks",
  trucks: "the trucks of a unit",
  road: "the road",
  railroad: "the railroad",
};
const PROJECT_NAMES: Record<ProjectKind, string> = { minefield: "minefield", dummyMinefield: "dummy minefield", liftMines: "lifting of your mines", fortification: "fortification", dummyTanks: "dummy tank battalion", pipeline: "water pipeline", blockHarbor: "harbor blocking", clearHarbor: "harbor clearing", sweepMines: "mine clearing in the harbor", airfield: "airfield", strip: "air landing strip", basin: "flying boat basin", alighting: "flying boat alighting area", airRepair: "air facility repair", road: "stretch of road", railroad: "stretch of railroad", railRepair: "track repair", railCut: "track demolition", repairFacility: "repair facility", dismantleFacility: "removal of the repair facility", rebuildFacility: "repair facility rebuilding" };

const WEATHER_NAMES: Record<Weather["kind"], string> = { normal: "Normal", hot: "Hot", sandstorm: "Sandstorm", rainstorm: "Rainstorm" };

/** "12 ammo, 300 fuel": the kinds that are not zero. */
export function supplyText(s: Supplies): string {
  const parts = (["ammo", "fuel", "stores", "water"] as const).filter((k) => s[k] > 0).map((k) => `${s[k] === Infinity ? "unlimited" : Math.round(s[k] * 10) / 10} ${k}`);
  return parts.length > 0 ? parts.join(", ") : "nothing";
}

/** What reconnaissance finds aboard a convoy (47.63). */
function aboardText(a: ConvoyMakeUp): string {
  const people = { tanks: "tank", infantry: "infantry", guns: "gun", cars: "armored car" } as const;
  const parts = [
    a.units ? `${a.units} supply unit(s)` : "",
    a.depots ? `${a.depots} depot(s)` : "",
    a.points ? `${a.points} motorization point(s)` : "",
    ...(["tanks", "infantry", "guns", "cars"] as const).map((k) => (a.people[k] ? `${a.people[k]} ${people[k]} replacement point(s)` : "")),
  ].filter(Boolean);
  return parts.join(", ") || "empty";
}

/** "Sandstorm on map sections C, D (fall)" */
export function weatherText(w: Weather): string {
  const where = w.sections.length > 0 ? ` on map sections ${w.sections.join(", ")}` : "";
  return `${WEATHER_NAMES[w.kind]}${where} (${w.season})`;
}

/** Truck convoys have numbers for names, and may be gone by the time the diary is read. */
export const isConvoyId = (id: string): boolean => /^cv\d+$/.test(id);

/** How a game ended: the winner is named once, whether or not the scenario's own words do it already. */
export const resultText = (r: { readonly winner: Side | null; readonly level: string }): string => (r.winner && !r.level.includes(SIDE_NAMES[r.winner]) ? `${SIDE_NAMES[r.winner]}, ${r.level}` : r.level);

/** One line of the event log. Null: nothing the log has to tell. */
export function describe(e: GameEvent, state: GameState, content: GameContent, human: Side = "axis"): string | null {
  const text = wording(e, state, content, human);
  return text === null ? null : plurals(text.charAt(0).toUpperCase() + text.slice(1));
}

function wording(e: GameEvent, state: GameState, content: GameContent, human: Side): string | null {
  // A unit lost since then is no longer in the state; its name is still in the scenario.
  const name = (id: string) => state.units[id]?.name ?? content.scenario.units.find((u) => u.id === id)?.name ?? content.scenario.reinforcements?.find((r) => r.unit.id === id)?.unit.name ?? (id.startsWith("points-") ? "replacements" : id);
  const part = (id: string, memberId: string | null) => (memberId && state.units[id]?.members.find((m) => m.id === memberId)?.name) || name(id);
  const at = (hex: string) => hexName(content, hex);
  switch (e.type) {
    case "StageStarted":
      return `Game-Turn ${e.clock.turn}, Stage ${e.clock.stage} begins.`;
    case "InitiativeDecided":
      return `${SIDE_NAMES[e.side]} holds the initiative${e.rolls ? ` (Axis ${e.rolls.axis}, Commonwealth ${e.rolls.commonwealth})` : ""}.`;
    case "OrderChosen":
      return `${SIDE_NAMES[e.first]} moves first this Stage.`;
    case "WeatherDetermined":
      return `Weather: ${weatherText(e.weather)} (roll ${e.roll}${e.locationRoll !== undefined ? `, location roll ${e.locationRoll}` : ""}).`;
    case "FuelEvaporated":
      return `${SIDE_NAMES[e.side]} supply lost ${e.fuel} fuel to evaporation.`;
    case "PhaseStarted":
      return `${SIDE_NAMES[e.side]} movement and combat phase.`;
    case "PhaseEnded":
      return `${SIDE_NAMES[e.side]} phase ends.`;
    case "UnitMoved":
      return `${name(e.unitId)} moved ${at(e.path[0]!)} to ${at(e.path[e.path.length - 1]!)}${state.units[e.unitId] && state.units[e.unitId]!.side !== human ? "" : ` (${e.cpCost} CP${e.cohesionLoss ? `, cohesion −${e.cohesionLoss}` : ""})`}.`;
    case "FuelDrawn":
      return `${name(e.unitId)} drew ${e.fuel} fuel.`;
    case "NoFuel":
      return `${name(e.unitId)} has no fuel in reach.`;
    case "AmmoShort":
      return e.share ? `${name(e.unitId)} has ammunition for only ${Math.max(1, Math.round(e.share * 100))}% of its strength.` : `${name(e.unitId)} is out of ammunition.`;
    case "AmmoSpent":
      return null; // told in the after-combat report
    case "SupplyCaptured":
      return `${SIDE_NAMES[e.by]} captured a supply unit at ${at(e.hex)}.`;
    case "SupplyArrived":
      return e.depot ? `A ${SIDE_NAMES[e.side]} depot for the air force arrived at ${at(e.hex)}.` : `${e.count} ${SIDE_NAMES[e.side]} supply unit(s) arrived at ${at(e.hex)}.`;
    case "SupplyPlanned":
      return `${SIDE_NAMES[e.side]} supply for Game-Turn ${e.turn}: ${e.count} supply unit(s)${e.depots ? ` and ${e.depots} depot(s)` : ""}.`;
    case "SupplyConvoySailed": {
      const lane = content.scenario.logistics?.lanes?.find((l) => l.id === e.lane)?.name ?? `lane ${e.lane}`;
      const load = [e.units > 0 ? `${e.units} supply unit(s)` : "", e.depots ? `${e.depots} depot(s)` : "", e.points > 0 ? `${e.points} motorization point(s)` : ""].filter(Boolean).join(" and ") || "replacements";
      const lost = [e.unitsLost > 0 ? `${e.unitsLost} supply unit(s)` : "", e.depotsLost ? `${e.depotsLost} depot(s)` : "", e.pointsLost > 0 ? `${e.pointsLost} motorization point(s)` : ""].filter(Boolean).join(" and ");
      return `The Axis convoy ${lane} sailed with ${load}${lost ? `; ${lost} were sunk` : e.lostPercent > 0 ? "; it was hit but lost none of these" : ""}.`;
    }
    case "ReplacementsSunk":
      return `${e.points} point(s) of ${e.label} were lost at sea.`;
    case "SupplyBlown":
      return e.destroyed ? `${SIDE_NAMES[e.side]} troops destroyed their own supply unit at ${at(e.hex)}.` : `${SIDE_NAMES[e.side]} troops failed to destroy a supply unit at ${at(e.hex)}.`;
    case "BizertaOpened":
      return "Axis convoys may use the port of Bizerta from now on.";
    case "NoSupplyArrived":
      return e.count > 0 ? `${e.count} ${SIDE_NAMES[e.side]} supply unit(s) could not land: the enemy holds every port they could use.` : `No new ${SIDE_NAMES[e.side]} supply units arrived.`;
    case "SupplyMoved":
      return `${SIDE_NAMES[e.side]} supply moved ${e.byRail ? "by rail " : ""}from ${at(e.from)} to ${at(e.to)}.`;
    case "SupplyExhausted":
      return `${SIDE_NAMES[e.side]} supply at ${at(e.hex)} is used up.`;
    case "DumpCaptured":
      return `${SIDE_NAMES[e.by]} captured a supply dump at ${at(e.hex)}.`;
    case "PipelineDestroyed":
      return `The ${SIDE_NAMES[e.side]} water pipeline at ${at(e.hex)} was destroyed.`;
    case "ConvoyRecon":
      return `Commonwealth reconnaissance over convoy lane ${e.lane} (${e.planes} plane(s), roll ${e.roll}) ${e.located ? `found a convoy${e.aboard ? `: ${aboardText(e.aboard)}` : ""}` : "found nothing"}.`;
    case "ConvoyStrike":
      return `Commonwealth bombers struck the convoy on lane ${e.lane}: ${e.flakDestroyed} of ${e.bombers} shot down, ${e.bombPoints} bomb point(s) (roll ${e.roll}), ${e.lostPercent}% of the cargo lost.`;
    case "SquadronMoved":
      return `${SIDE_NAMES[e.side]} squadron ${squadronName(e.squadronId)} moved from ${at(e.from)} to ${at(e.to)}.`;
    case "PlanesTransferred":
      return `${e.planes} plane(s) went from squadron ${squadronName(e.from)} to ${squadronName(e.to)}.`;
    case "AirLift":
      if (e.supplyId) return e.share > 0 ? `${SIDE_NAMES[e.side]} planes brought a supply unit to ${at(e.target)}${e.share < 1 ? `; ${Math.round((1 - e.share) * 100)}% of them did not get through` : ""}.` : `${SIDE_NAMES[e.side]} planes with a supply unit for ${at(e.target)} did not get through.`;
      return e.unitId
        ? `${name(e.unitId)} was flown to ${at(e.target)}${e.share < 1 ? ` (${Math.round((1 - e.share) * 100)}% lost on the way)` : ""}.`
        : `${SIDE_NAMES[e.side]} planes brought ${supplyText(e.supplies ?? { ammo: 0, fuel: 0, stores: 0, water: 0 })} to ${at(e.target)}.`;
    case "EmergencyFlight":
      return `${SIDE_NAMES[e.side]} squadron ${squadronName(e.squadronId)}: ${e.escaped} plane(s) escaped by emergency flight.`;
    case "MaltaRaid":
      if (e.cancelled) return `The Axis called off its raid on Malta (Availability Level ${RAID_LEVELS[e.level] ?? e.level}, roll ${e.roll}).`;
      if (e.bombers + e.fighters === 0) return `Axis raid on Malta (Availability Level ${RAID_LEVELS[e.level] ?? e.level}, roll ${e.roll}): no planes available.`;
      return `Axis raid on ${e.at && e.at.length > 0 && e.at[0] !== "Malta" ? `${e.at.join(", ")} on Malta` : "Malta"} (Availability Level ${RAID_LEVELS[e.level] ?? e.level}, roll ${e.roll}): ${e.bombers} bombers and ${e.fighters} fighters, ${e.actualShare}% of them from the planes in play; ${e.lost} shot down (${e.lostInPlay} of those in play), ${e.levelsLost} air facility level(s) knocked out.`;
    case "MaltaAaDiverted":
      return `One ${vehicleName(content, e.elementType)} replacement point diverted to Malta: ${e.points} AA Point(s), ${e.total} on the island.`;
    case "MaltaAaLost":
      return `Bombs destroyed ${e.points} AA Point(s) on Malta; ${e.total} are left.`;
    case "MaltaRebuilt":
      if (e.field) return e.levels ? `${e.field} on Malta gains ${e.levels} level(s) (roll ${e.roll}).` : `No progress at ${e.field} on Malta (roll ${e.roll}).`;
      return e.levels ? `Malta's air facilities rebuild ${e.levels} level(s) (roll ${e.roll}).` : `Malta's air facilities rebuild nothing (roll ${e.roll}).`;
    case "OffMapBasesRebuilt":
      return e.levels ? `The Commonwealth's air bases east and south of the map rebuild ${e.levels} level(s) (roll ${e.roll}).` : `The Commonwealth's air bases east and south of the map rebuild nothing (roll ${e.roll}).`;
    case "SquadronWithdrawn":
      return `${SIDE_NAMES[e.side]} squadron ${squadronName(e.squadronId)} (${e.planes} planes, ${e.pilots} pilots) is withdrawn from the theatre.`;
    case "PilotsArrived":
      {
      const nation = e.nation.charAt(0).toUpperCase() + e.nation.slice(1);
      return e.ratings.length ? `${nation} pilots arrive, rated ${e.ratings.join(", ")}.` : `No new ${nation} pilots this month (roll ${e.roll}).`;
    }
    case "AirReinforcements":
      return `${e.count} ${SIDE_NAMES[e.side]} ${content.rules.air?.aircraft[e.type_]?.name ?? e.type_} arrived.`;
    case "RommelRaid":
      return `Raid on Rommel (roll ${e.roll}): ${
        e.result === "permRating" ? "Rommel is gone for good" : e.result === "tempRating" ? "Rommel is wounded; the Axis initiative suffers for two Game-Turns" : "Rommel escapes"
      }${e.raiderLost ? "; the raider is lost" : ""}.`;
    case "AirMissionFlown":
      return `${SIDE_NAMES[e.side]}: ${e.planes} plane(s) on ${MISSION_NAMES[e.kind]}${e.targetKind ? ` (${AIR_TARGETS[e.targetKind]})` : ""} over ${at(e.target)}${e.from ? ` from ${hexName(content, e.from)}` : ""}.`;
    case "Scramble":
      return `${SIDE_NAMES[e.side]} squadron ${squadronName(e.squadronId)} ${e.target ? `scrambled for ${at(e.target)}` : "had no target to scramble for"}${e.target ? (e.success ? " and made contact" : " and missed (roll " + e.roll + ")") : ""}.`;
    case "MissionsAborted":
      return `${e.planes} ${SIDE_NAMES[e.side]} ${e.planes === 1 ? "plane" : "planes"} turned back before the fight over ${at(e.hex)}.`;
    case "BattleDeclined":
      return `Neither side sought a fight over ${at(e.hex)}; all planes went home.`;
    case "Intercepted":
      return `The ${SIDE_NAMES[e.side]} patrol over ${at(e.hex)} caught planes on their way to ${at(e.target)}.`;
    case "HarborMined":
      return `${e.planes} ${SIDE_NAMES[e.side]} planes dropped mines in the harbor of ${at(e.hex)}: ${e.laid === 0 ? "none was well placed" : `${e.laid} in the way of the ships`}.`;
    case "MinesSwept":
      return `Engineers at ${at(e.hex)} cleared ${e.swept} ${e.swept === 1 ? "mine" : "mines"} from the harbor; ${e.left} left.`;
    case "CrashLanding":
      return `${SIDE_NAMES[e.side]} squadron ${squadronName(e.squadronId)} found no field to land on: ${e.saved} of ${e.planes} planes can be mended.`;
    case "SquadronRaised":
      return `A new ${SIDE_NAMES[e.side]} ground unit, ${squadronName(e.squadronId)}, came in at ${at(e.hex)}.`;
    case "SquadronFled":
      return `The ground unit of ${SIDE_NAMES[e.side]} squadron ${squadronName(e.squadronId)} left ${at(e.from)} for ${at(e.to)} as the enemy came up.`;
    case "CapturedPlanesFly":
      return `${e.planes} captured ${content.rules.air?.aircraft[e.planeType]?.name ?? e.planeType} joined ${SIDE_NAMES[e.side]} squadron ${squadronName(e.squadronId)}.`;
    case "NightSearch":
      return `${SIDE_NAMES[e.side]} squadron ${squadronName(e.squadronId)} ${e.found ? "found the enemy in the dark" : "did not find the enemy in the dark and went home"} over ${at(e.hex)}.`;
    case "AirCombat":
      return `Air combat over ${at(e.hex)}: Axis lost ${e.lost.axis} plane(s), Commonwealth ${e.lost.commonwealth}.`;
    case "Flak":
      return `${SIDE_NAMES[e.side]} flak at ${at(e.hex)} (${e.points} point(s)): ${e.destroyed} plane(s) shot down, ${e.aborted} turned back.`;
    case "AirStrike":
      return `${SIDE_NAMES[e.side]} ${e.mission === "bomb" ? "bombed" : "strafed"} ${AIR_TARGETS[e.targetKind]} at ${at(e.hex)} (${e.strength} ${e.mission === "bomb" ? "bomb" : "TacAir"} point(s), roll ${e.roll}): ${strikeResult(e.targetKind, e.mission, e.result)}.`;
    case "SiteShelled":
      return `${e.ship ? (state.ships.find((s) => s.id === e.ship)?.name ?? e.ship) : `${SIDE_NAMES[e.side]} guns`} fired at ${AIR_TARGETS[e.site]} at ${at(e.hex)} (${e.strength} point(s), roll ${e.roll}): ${e.result <= 0 ? "no effect" : e.site === "dump" ? `${e.result}% destroyed` : e.site === "facility" ? `down ${e.result} ${e.result === 1 ? "level" : "levels"}` : e.site === "fortification" ? "hit" : "destroyed"}.`;
    case "AirRecon":
      return `${SIDE_NAMES[e.side]} air reconnaissance over ${at(e.hex)} found ${e.revealed} unit(s).`;
    case "AirRefit":
      return `Squadron ${squadronName(e.squadronId)} refitted ${e.refitted} plane(s)${e.short ? ` (${e.short})` : ` (roll ${e.roll})`}.`;
    case "PlanesInSandstorm":
      return `The sandstorm over ${at(e.hex)} put ${e.planes} ${e.planes === 1 ? "plane" : "planes"} out of order until refitted.`;
    case "SquadronLost":
      return `${SIDE_NAMES[e.side]} squadron ${squadronName(e.squadronId)} at ${at(e.hex)} was overrun with ${e.planes} plane(s).`;
    case "WellPoisoned":
      return e.roll === undefined ? `The well at ${at(e.hex)} turns out to be poisoned.` : `${SIDE_NAMES[e.side]} ${e.success ? "poisoned" : "failed to poison"} the well at ${at(e.hex)} (roll ${e.roll}).`;
    case "WellSweetened":
      return `${SIDE_NAMES[e.side]} ${e.success ? "sweetened" : "failed to sweeten"} the well at ${at(e.hex)} (roll ${e.roll}).`;
    case "DumpBlown":
      return `${SIDE_NAMES[e.side]} blew up the dump at ${at(e.hex)}: ${e.percent}% destroyed (roll ${e.roll}, modified ${e.modified}).`;
    case "Siphoned":
      return `${name(e.to)} siphoned ${e.fuel} fuel from ${state.units[e.from] ? name(e.from) : "vehicles left behind"}.`;
    case "ConvoyMoved":
      return `${SIDE_NAMES[e.side]} truck convoy drove from ${at(e.path[0]!)} to ${at(e.path[e.path.length - 1]!)} (${e.cpCost} CP).`;
    case "ConvoyUnloaded":
      return `${SIDE_NAMES[e.side]} convoy unloaded at ${at(e.hex)}: ${supplyText(e.supplies)}.`;
    case "ConvoyBrokeDown":
      return e.trucks > 0 ? `${SIDE_NAMES[e.side]} convoy at ${at(e.hex)} lost ${e.trucks} Truck Point(s) to breakdown.` : `${SIDE_NAMES[e.side]} convoy reached ${at(e.hex)} without a breakdown.`;
    case "ConvoyCaptured":
      return `${SIDE_NAMES[e.by]} captured a truck convoy at ${at(e.hex)}.`;
    case "TrucksLost":
      return `Enemy aircraft destroyed ${e.trucks} ${SIDE_NAMES[e.side]} Truck Points (${e.percent}%).`;
    case "NavalTonnage":
      return `Axis naval convoys for Game-Turn ${e.turn}: level ${e.level}, roll ${e.roll}, ${e.tons.toLocaleString("en-US")} tons.`;
    case "NavalConvoySailed":
      return `Axis convoy on lane ${e.lane} sailed with ${e.tons.toLocaleString("en-US")} tons${e.bombPoints ? `; bombed (${e.bombPoints}, roll ${e.roll}): ${e.lostPercent}% lost` : ""}.`;
    case "NavalConvoyCancelled":
      return `The Axis convoy on lane ${e.lane} did not sail: its port is in enemy hands.`;
    case "ShipUnloaded":
      return `${SIDE_NAMES[e.side]} ships unloaded at ${at(e.port)}: ${supplyText(e.supplies)}${e.fuelLost > 0 ? ` (${e.fuelLost} fuel went to the air force)` : ""}.`;
    case "RearDelivered":
      return `Supplies from the rear reached ${at(e.hex)}: ${supplyText(e.supplies)}.`;
    case "RailCarried":
      return `The railroad carried ${supplyText(e.supplies)} to ${at(e.to)}.`;
    case "TravelOrdered":
      return `Ordered ${e.by === "rail" ? "by rail" : "by sea"} from ${at(e.from)} to ${at(e.to)} this Stage.`;
    case "TravelFailed":
      return `The journey by ${e.by === "rail" ? "rail" : "sea"} to ${at(e.to)} did not take place: ${e.reason}.`;
    case "Travelled": {
      const load = [...(e.units ?? []).map(name), ...(e.supplies ? [supplyText(e.supplies)] : []), ...(e.others > 0 ? [`${e.others} other load(s)`] : [])].join(", ");
      return `${load} went by ${e.by === "rail" ? "rail" : "sea"} from ${at(e.from)} to ${at(e.to)}.`;
    }
    case "RailRested":
      return "The railroad hauled its own water this Stage, as it must once a month.";
    case "RollingStockBrought":
      return `Rolling stock is on the line at ${at(e.hex)}: trains now carry ${e.tons} tons a Stage.`;
    case "RollingStockLost":
      return "Too little of the railroad is left in our hands: the rolling stock is lost.";
    case "SupplyFlown":
      return `A supply unit was flown from ${at(e.from)} to ${at(e.to)}.`;
    case "WellDrawn":
      if (isConvoyId(e.unitId))
        return e.water > 0 ? `A truck convoy drew ${e.water} water from the well at ${at(e.hex)}.` : `A truck convoy got no water from the well at ${at(e.hex)}.`;
      return e.water > 0 ? `${name(e.unitId)} drew ${e.water} water from the well at ${at(e.hex)}.` : `${name(e.unitId)} got no water from the well at ${at(e.hex)}.`;
    case "WellDepleted":
      return e.found ? `${SIDE_NAMES[e.side]} found the well at ${at(e.hex)} dry.` : `The well at ${at(e.hex)} has run dry.`;
    case "NoWater":
      return e.stages === 0 ? `${name(e.unitId)} has no water for its vehicles.` : `${name(e.unitId)} has had no water (${e.stages} Stage${e.stages === 1 ? "" : "s"} running).`;
    case "NoStores":
      return `${name(e.unitId)} has had no stores (${e.turns} Game-Turn${e.turns === 1 ? "" : "s"} running).`;
    case "HalfRations":
      return `${name(e.unitId)} is on half rations.`;
    case "NoPasta":
      return `${name(e.unitId)} did not get its water for pasta.`;
    case "SupplyAttrition":
      return `${name(e.unitId)} lost ${e.toe} TOE point(s) for lack of ${e.cause}.`;
    case "Patrol": {
      const own = e.side === human;
      const lost = e.killed + e.captured;
      const found = own ? (e.revealed.length > 0 ? `, found ${e.revealed.map((r) => `${r.report.name ?? (r.unitId.startsWith("dummy:") ? "a tank battalion" : name(r.unitId))} (${r.report.kind}, ~${r.report.toe} TOE)`).join("; ")}` : ", found nothing new") : "";
      const hurt = e.enemyKilled + e.enemyCaptured;
      return `${SIDE_NAMES[e.side]} patrol (${e.points} point${e.points === 1 ? "" : "s"}) scouted ${at(e.target)}: patrol lost ${lost}${found}${hurt ? `, the hex lost ${hurt} TOE point(s)` : ""}${e.trucks ? `, the hex lost ${e.trucks} Truck Point(s)` : ""}.`;
    }
    case "RommelAway":
      return e.away ? `Rommel has been called to Germany for this Game-Turn (roll ${e.roll}).` : `Rommel is not called to Germany this Game-Turn (roll ${e.roll}).`;
    case "RommelEscaped":
      return e.to ? `Rommel slipped away from ${at(e.from)} to ${at(e.to)}.` : `Rommel was captured at ${at(e.from)}!`;
    case "FleetAssigned":
      return e.at.length > 0
        ? `The Commonwealth fleet sails: ${e.at.map((a) => `${state.ships.find((s) => s.id === a.shipId)?.name ?? a.shipId} off ${at(a.hex)}`).join(", ")}.`
        : null;
    case "ShipArrived":
      return `${e.name} has joined the Commonwealth fleet at Alexandria.`;
    case "CommandosLanded":
      return `${name(e.unitId)} landed at ${at(e.to)} from ${e.name}.`;
    case "CommandosEmbarked":
      return `${name(e.unitId)} went back aboard ${e.name} at ${at(e.from)} and sailed for Alexandria.`;
    case "RaidersEscort":
      return e.on ? `${name(e.unitId)} travels with ${name(e.raiderId)} from ${at(e.hex)}.` : `${name(e.unitId)} left the raiders at ${at(e.hex)}.`;
    case "RaiderSlipped":
      return `${name(e.unitId)} slipped away from ${at(e.from)} to ${at(e.to)} as the enemy came.`;
    case "ShipRepaired":
      return `${e.name} has been repaired by a point: its guns count ${e.gun} again.`;
    case "HulkDestroyed":
      return `Engineers have finished off the wreck of the ${e.name} at ${at(e.hex)}.`;
    case "TransportLeft": {
      const n = e.trucks;
      const list = [n.light ? `${n.light} light` : "", n.medium ? `${n.medium} medium` : "", n.heavy ? `${n.heavy} heavy` : ""].filter(Boolean).join(", ");
      return `The withdrawn units took transport with them: ${list || "none"}${e.short > 0 ? `, ${e.short} short of what was asked` : ""}.`;
    }
    case "ShipsHit": {
      const how = {
        bombs: `Bombs on the fleet at ${at(e.hex)}`,
        torpedoes: `Torpedoes against the fleet at ${at(e.hex)}`,
        shore: `${e.by ? `The ${e.by}` : "Guns ashore"} fired at the ships off ${at(e.hex)}`,
        chariots: `Italian frogmen raided the harbor of ${at(e.hex)}`,
        harborAttack: `Axis planes attacked the harbor of ${at(e.hex)}`,
      }[e.cause];
      return `${how}: ${e.hits.length > 0 ? e.hits.map((h) => (h.sunk ? `${h.name} is sunk` : `${h.name} loses ${h.points}`)).join(", ") : "no damage"}.`;
    }
    case "RaiderFormed":
      return `${SIDE_NAMES[e.side]} formed a desert raider unit at ${at(e.hex)}.`;
    case "RaiderSpotted":
      return e.eliminated ? `A ${SIDE_NAMES[e.side]} desert raider was spotted and destroyed at ${at(e.hex)}.` : `${name(e.unitId)} slipped past the enemy at ${at(e.hex)} unseen.`;
    case "RaidResolved": {
      if (e.what && e.what !== "dump") {
        const target = { pipeline: "the water pipeline", airfield: "the airfield", planes: "the planes on the ground", convoy: "a truck convoy" }[e.what];
        const n = e.destroyed ?? 0;
        if (e.percent !== undefined) return `${name(e.unitId)} raided the planes at ${at(e.target)}: ${n === 0 ? "no damage" : `${n} destroyed, ${e.percent}% of each type`}.`;
        if (e.ambush) return `${SIDE_NAMES[e.side]} desert raiders stopped a truck convoy on the road at ${at(e.target)}: ${n === 0 ? "no damage" : `${n} Truck Point(s) and the load destroyed`}${e.raiderLost ? "; the raiders were lost" : ""}.`;
        const done = n === 0 ? "did no damage" : e.what === "pipeline" ? "blew it up" : e.what === "airfield" ? "cost it a level" : e.what === "planes" ? `destroyed ${n} plane(s)` : `destroyed ${n} Truck Point(s) and the load`;
        return `${SIDE_NAMES[e.side]} desert raiders raided ${target} at ${at(e.target)}: ${done}${e.raiderLost ? "; the raiders were lost" : ""}.`;
      }
      const what = e.ammoLost + e.fuelLost > 0 ? `destroyed ${Math.round(e.ammoLost * 10) / 10} ammo and ${Math.round(e.fuelLost * 10) / 10} fuel` : "did no damage";
      return `${SIDE_NAMES[e.side]} desert raiders raided the supply at ${at(e.target)}: ${what}${e.dummiesExposed ? `, exposed ${e.dummiesExposed} dummy dump(s)` : ""}${e.raiderLost ? "; the raiders were lost" : ""}.`;
    }
    case "PrisonersTaken":
      return `${SIDE_NAMES[e.captor]} took ${e.points} prisoner point(s) at ${at(e.hex)}.`;
    case "PrisonersMoved":
      return null;
    case "PrisonersDeparted":
      return `${e.points} prisoner point(s) held by the ${SIDE_NAMES[e.captor]} left the theatre from ${at(e.hex)}.`;
    case "EscapeesDied":
      return `${e.points} escaped ${SIDE_NAMES[e.side]} prisoner point(s) died of thirst at ${at(e.hex)}.`;
    case "PrisonersEscaped":
      return `${e.points} ${SIDE_NAMES[e.side]} prisoner point(s) escaped at ${at(e.hex)}.`;
    case "EscapeesHome":
      return `${e.points} escaped ${SIDE_NAMES[e.side]} prisoner point(s) reached friendly lines near ${at(e.hex)}.`;
    case "ConstructionStarted":
      return `${SIDE_NAMES[e.side]} starts work on a ${PROJECT_NAMES[e.kind]} at ${at(e.hex)}.`;
    case "ConstructionHalted":
      return e.abandoned
        ? `${SIDE_NAMES[e.side]} abandoned the ${PROJECT_NAMES[e.kind]} at ${at(e.hex)}.`
        : `Work on the ${PROJECT_NAMES[e.kind]} at ${at(e.hex)} did not count this Stage.`;
    case "ConstructionDone":
      return `${SIDE_NAMES[e.side]} finished a ${PROJECT_NAMES[e.kind]} at ${at(e.hex)}${e.level ? ` (now level ${e.level})` : ""}.`;
    case "FacilityClosed":
      return `The repair facility at ${at(e.hex)} was bombed and is out of action this Stage.`;
    case "FacilityDestroyed":
      return `The ${SIDE_NAMES[e.side]} repair facility at ${at(e.hex)} was destroyed.`;
    case "TrucksInMinefield":
      return `${SIDE_NAMES[e.side]} ${e.what} drove into ${e.dummy ? "a dummy" : "a"} minefield at ${at(e.hex)}${e.lost ? " and lost a point to mines" : ""}.`;
    case "MinefieldEntered":
      return `${name(e.unitId)} entered ${e.dummy ? "a dummy" : "a"} minefield at ${at(e.hex)}${e.losses ? ` and lost ${e.losses} TOE point(s) to mines` : ""}.`;
    case "MinefieldCleared":
      return `${SIDE_NAMES[e.by]} engineers cleared a ${SIDE_NAMES[e.side]} minefield at ${at(e.hex)}.`;
    case "Trained":
      return `${name(e.unitId)} has trained up to morale ${e.morale >= 0 ? "+" : ""}${e.morale}.`;
    case "ProductionPlanned":
      return `${SIDE_NAMES[e.side]} planned ${e.points} replacement point(s) for Game-Turn ${e.turn}${e.tons > 0 ? ` (${e.tons.toLocaleString("en-US")} tons of shipping)` : ""}.`;
    case "ProductionRolled":
      return `${SIDE_NAMES[e.side]} production for Game-Turn ${e.turn}: ${e.infantry} infantry point(s)${e.trucks ? `, trucks ${e.trucks.light} light, ${e.trucks.medium} medium, ${e.trucks.heavy} heavy` : ""}.`;
    case "ProductionUnshipped":
      return `No shipping for ${e.points} point(s) of ${e.label} in Game-Turn ${e.turn}: they go back to the pool.`;
    case "ReplacementsHeld":
      return `${e.toe} point(s) of ${e.label} landed at Tripoli and are held there.`;
    case "TrucksArrived":
      return `New ${SIDE_NAMES[e.side]} trucks arrived at ${at(e.hex)}: ${e.trucks.light} light, ${e.trucks.medium} medium, ${e.trucks.heavy} heavy.`;
    case "ReplacementsArrived":
      return `${e.toe} ${SIDE_NAMES[e.side]} replacement point(s) of ${content.elementTypes[e.elementType]?.name ?? e.elementType} arrived at ${at(e.hex)}.`;
    case "LeftMap":
      return `${e.name} leaves the map for ${e.to}.`;
    case "ReachedBox":
      return `${e.name} has reached ${e.at}.`;
    case "VoluntarilyWithdrawn":
      return `${e.name} (${SIDE_NAMES[e.side]}) left the theatre of its own accord, for withdrawal points.`;
    case "WithdrawnReturned":
      return `${e.name} (${SIDE_NAMES[e.side]}) came back to ${at(e.hex)}.`;
    case "UnitReleased":
      return `${e.name} (${SIDE_NAMES[e.side]}) was released and may move.`;
    case "Withdrawn":
      return e.eliminated
        ? `${e.name} (${SIDE_NAMES[e.side]}) could not be withdrawn in time and is lost.`
        : `${e.name} (${SIDE_NAMES[e.side]}) was withdrawn from the theatre.`;
    case "UnitChanged":
      return e.disbanded ? `${e.was} (${SIDE_NAMES[e.side]}) was disbanded; its units are on their own.` : e.was === e.name ? `${e.name} (${SIDE_NAMES[e.side]}) is free to move.` : `${e.was} (${SIDE_NAMES[e.side]}) is now the ${e.name}.`;
    case "Detached":
      return `${name(e.unitId)} was detached from ${name(e.from)} (${e.cp} CP).`;
    case "BattleGroupFormed":
      return `${e.name} was formed in ${at(e.hex)} from ${e.members.map((id) => state.units[e.unitId]?.members.find((m) => m.id === id)?.name ?? name(id)).join(", ")}.`;
    case "BattleGroupDissolved":
      return `${e.name} broke up.`;
    case "SetupDone":
      return `${SIDE_NAMES[e.side]} forces are set up.`;
    case "StartFortsPlaced":
      return `${SIDE_NAMES[e.side]} fortifications (level ${e.level}) at ${e.hexes.map(at).join(", ")}.`;
    case "Assigned":
      return `${e.name} now belongs to ${name(e.to)}${e.from ? `, no longer to ${name(e.from)}` : ""}.`;
    case "DumpBuilt":
      return `${name(e.unitId)} built a supply dump at ${at(e.hex)}.`;
    case "DummyDumpBuilt":
      return `A dummy supply dump was set up in ${at(e.hex)}.`;
    case "AntiTankAdded":
      return `${e.toe} ${vehicleName(content, e.elementType)} point(s) go to ${part(e.unitId, e.memberId ?? null)} as anti-tank guns of its own.`;
    case "WeaponsCaptured":
      return `${SIDE_NAMES[e.side]} captured ${e.items.map((x) => things(x.toe, vehicleName(content, x.type))).join(", ")} at ${at(e.hex)}.`;
    case "TrucksShifted":
      return `${e.trucks.light + e.trucks.medium + e.trucks.heavy} truck point(s) at ${at(e.hex)} went from ${e.from ? name(e.from) : "a convoy"} to ${e.to ? name(e.to) : "a convoy"}.`;
    case "TrucksCaptured":
      return `${SIDE_NAMES[e.side]} captured ${e.trucks} Truck Point(s) at ${at(e.hex)}.`;
    case "EquipmentWrecked":
      return `Before giving themselves up at ${at(e.hex)}, ${SIDE_NAMES[e.side]} troops destroyed ${e.weapons} tank and gun point(s) and ${e.trucks} Truck Point(s).`;
    case "WreckDestroyed":
      return `${SIDE_NAMES[e.by]} destroyed ${e.toe} captured ${content.elementTypes[e.elementType]?.name ?? "vehicle"} point(s) at ${at(e.hex)}.`;
    case "ReserveSent":
      return `${e.toe} ${content.elementTypes[e.elementType]?.name ?? "tank"} point(s) go to ${name(e.unitId)}.`;
    case "UpgradeSent":
      return `${e.toe} replacement point(s) are on their way to upgrade ${part(e.unitId, e.memberId)}.`;
    case "UnitUpgraded":
      return `${part(e.unitId, e.memberId)}: ${e.toe} TOE point(s) upgraded.`;
    case "RefitStarted":
      return `${part(e.unitId, e.memberId)} begins to refit with ${e.toe} ${content.elementTypes[e.elementType]?.name ?? "gun"} point(s).`;
    case "RefitEnded":
      return e.toe > 0 ? `${part(e.unitId, e.memberId)} has its ${e.toe} new ${content.elementTypes[e.elementType]?.name ?? "gun"} point(s).` : `The refit of ${part(e.unitId, e.memberId)} is broken off.`;
    case "MakeUpShrank":
      return `The make-up of ${name(e.unitId)} has changed: it gives up ${e.excess} unit${e.excess === 1 ? "" : "s"} before the Commonwealth moves.`;
    case "Unassigned":
      return `${e.name} no longer fits the make-up of ${name(e.from)} and is now independent.`;
    case "Attached":
      // Its own counter is gone: the name is found in the formation that took it in.
      return `${state.units[e.to]?.members.find((m) => m.id === e.unitId)?.name ?? e.unitId} was attached to ${name(e.to)} (${e.cp} CP).`;
    case "ReserveSet":
      return `${name(e.unitId)} ${e.reserve ? "is placed in reserve" : "leaves reserve"}.`;
    case "ReserveReleased":
      return `${name(e.unitId)} is released from Reserve ${e.from === 1 ? "I" : "II"}.`;
    case "Frozen":
      return `${e.units.length} ${SIDE_NAMES[e.side]} unit(s) are frozen in place for this phase.`;
    case "Barrage":
      return `${e.ship ? `${state.ships.find((s) => s.id === e.ship)?.name ?? e.ship} bombards` : `${SIDE_NAMES[e.side]} barrage on`} ${at(e.target)}${e.aimedAt ? `, at ${{ infantry: "an infantry", armor: "an armored", gun: "a gun" }[e.aimedAt]} battalion` : ""}: strength ${e.strength}, roll ${e.roll}, ${e.result === "none" ? "no effect" : /^\d+$/.test(e.result) ? `${e.result} TOE point(s) lost` : e.result}${e.trucks ? `, ${e.trucks} truck point(s) lost` : ""}.`;
    case "RetreatedBeforeAssault":
      return `${name(e.unitId)} fell back from ${at(e.from)} to ${at(e.to)} before the assault.`;
    case "AntiArmor":
      return `${SIDE_NAMES[e.side]} anti-armor fire at ${at(e.target)}: roll ${e.roll}, ${e.damage} damage.`;
    case "CloseAssault":
      if (e.undefended) return `${e.probe ? "Probe" : "Close assault"} by the ${SIDE_NAMES[e.attacker]} on ${at(e.target)}: every defender was pinned, so the hex was given up without a fight.`;
      return `${e.probe ? "Probe" : "Close assault"} by the ${SIDE_NAMES[e.attacker]} on ${at(e.target)}: differential ${e.differential > 0 ? "+" : ""}${String(e.differential).replace("-", "−")}; attacker lost ${e.attackerLossPct}%, defender ${e.defenderLossPct}%${e.retreat ? `, defender retreats ${e.retreat}` : ""}${e.surrendered.length ? `, ${e.surrendered.length} unit(s) surrendered` : ""}.`;
    case "Retreated":
      if (e.to === e.from) return `${name(e.unitId)} had no hex to retreat to and stays in ${at(e.from)}${e.extraLossPct ? ` (extra loss ${e.extraLossPct}%)` : ""}.`;
      return `${name(e.unitId)} retreated from ${at(e.from)} to ${at(e.to)}${e.extraLossPct ? ` (extra loss ${e.extraLossPct}%)` : ""}.`;
    case "ZocFallback":
      return e.from === e.to
        ? `${name(e.unitId)} did not attack the enemy next to it and had to fall back, but had no hex to fall back to; it stays in ${at(e.from)} and loses cohesion.`
        : `${name(e.unitId)} fell back from ${at(e.from)} to ${at(e.to)} (did not attack the enemy next to it).`;
    case "UnitEliminated":
      return `${e.name} (${SIDE_NAMES[e.side]}) eliminated: ${e.reason}.`;
    case "UnitRebuilt":
      return `${e.name} was rebuilt at ${at(e.hex)} with ${e.toe} replacement point(s).`;
    case "BattalionsLost":
      return `${name(e.unitId)} has lost ${e.names.length === 1 ? "a unit" : `${e.names.length} units`} for good at ${at(e.hex)} (${e.reason}): ${e.names.join(", ")}.`;
    case "HeadquartersLeft":
      return `${e.name} (${SIDE_NAMES[e.side]}) has lost all its troops at ${at(e.hex)} (${e.reason}); only its headquarters is left.`;
    case "OnFoot":
      return `${name(e.unitId)} has lost trucks it needs and goes on on foot.`;
    case "BreakdownCheck":
      if (e.trucks) return e.toeLost > 0 ? `${name(e.unitId)}: ${e.toeLost} of its own truck point(s) broke down (${e.points} breakdown point(s), roll ${e.roll}).` : `The trucks of ${name(e.unitId)} drove on without a breakdown (${e.points} breakdown point(s), roll ${e.roll}).`;
      return e.toeLost > 0 ? `${name(e.unitId)}: ${e.toeLost} vehicle TOE point(s) broke down (${e.points} breakdown point(s), roll ${e.roll}).` : `${name(e.unitId)} drove on without a breakdown (${e.points} breakdown point(s), roll ${e.roll}).`;
    case "VehiclesAbandoned":
      return `${name(e.unitId)} left ${e.toe} vehicle and gun point(s)${e.trucks ? ` and ${e.trucks} truck point(s)` : ""} in the salt marsh at ${at(e.hex)} and went on on foot.`;
    case "VehiclesRecovered":
      return `${name(e.unitId)} got ${e.toe} ${content.elementTypes[e.elementType]?.name ?? "truck"} point(s) out of the salt marsh at ${at(e.hex)}.`;
    case "WreckCaptured":
      return `${SIDE_NAMES[e.by]} captured ${e.toe} ${e.destroyed ? "destroyed tank" : "broken-down vehicle"} point(s) at ${at(e.from)}${e.to !== e.from ? ` and dragged them to ${at(e.to)}` : ""}.`;
    case "WreckTowed":
      return `${SIDE_NAMES[e.side]} towed ${e.toe} wrecked vehicle point(s) from ${at(e.from)} to ${at(e.to)}.`;
    case "RepairAttempt": {
      const what = things(e.attempted, `${e.destroyed ? "destroyed" : "broken-down"} ${vehicleName(content, e.elementType)}`);
      const where = e.where === "field" ? "in the field" : `at the ${e.where} repair facility`;
      return `${SIDE_NAMES[e.side]} repairs ${what} ${where} at ${at(e.hex)} (roll ${e.roll}): ${e.repaired} repaired${e.junked ? `, ${e.junked} junked` : ""}.`;
    }
    case "ReplacementsMoved":
      return null;
    case "ReplacementsBrokeDown":
      return e.toe > 0 ? `${e.toe} ${content.elementTypes[e.elementType]?.name ?? e.elementType} replacement point(s) broke down at ${at(e.hex)}.` : null;
    case "ReplacementsAbsorbed":
      return `${name(e.unitId)} took back ${e.toe} repaired ${content.elementTypes[e.elementType]?.name ?? e.elementType} point(s).`;
    case "ReplacementsLost":
      return `${SIDE_NAMES[e.side]} replacement points (${e.toe}) at ${at(e.hex)} were overrun.`;
    case "UnitArrived":
      return `${e.name} (${SIDE_NAMES[e.side]}) arrived at ${at(e.hex)}.`;
    case "ControlChanged":
      return `${SIDE_NAMES[e.side]} now controls ${at(e.hex)}.`;
    case "GameEnded":
      return `The scenario has ended: ${resultText(e.result)}.`;
  }
}
