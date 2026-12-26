/**
 * The orders a player can give one unit outside moving and fighting: reserve, organization, engineers, supplies.
 * Every order carries the reason why it cannot be given now, from the same checks the engine makes, so the window
 * never offers what the rules forbid.
 */
import type { Command, GameContent, GameState, ProjectKind, Side, Unit } from "@desert/engine";
import {
  recoverable,
  recoverError,
  antiTankTargets,
  capturedTargets,
  isForeign,
  giveUpError,
  assignError,
  attachError,
  refitError,
  refitLeft,
  refitsFor,
  upgradeTargets,
  battleGroupError,
  blowCp,
  blowError,
  constructionError,
  destroyFacilityError,
  detachError,
  dummyDumpError,
  dumpError,
  realDumpAt,
  formRaiderError,
  fuelCapacity,
  hasEngineers,
  hexDistance,
  historicalShift,
  historicalShiftError,
  mustUnassign,
  poisonError,
  raidTargets,
  escortFor,
  landError,
  landingCp,
  leaveRaiderError,
  planeRaidTargets,
  totalTrucks,
  waitingShip,
  railroadOnly,
  releaseError,
  rommelRaidError,
  reserveError,
  siphonError,
  squadTowingError,
  tankSquad,
  unassignError,
  voluntaryWithdrawError,
} from "@desert/engine";
import { count } from "./plurals";

export type OrderGroup = "readiness" | "organization" | "replacements" | "engineers" | "supplies" | "special";

export interface UnitOrder {
  readonly id: string;
  readonly group: OrderGroup;
  readonly label: string;
  /** Guide page for the label. */
  readonly term?: string;
  readonly command: Command;
  /** Why it cannot be given now, or null. */
  readonly blocked: string | null;
  /** Asked before it is carried out, as it cannot be taken back. */
  readonly sure?: string;
  /** The battalion inside the unit, or the other formation, that it is about. */
  readonly about?: string;
}

const BUILD_LABELS: Partial<Record<ProjectKind, string>> = {
  minefield: "Lay a minefield",
  dummyMinefield: "Lay a dummy minefield",
  liftMines: "Take up our own minefield here",
  fortification: "Build a fortification level",
  dummyTanks: "Set up a dummy tank battalion",
  pipeline: "Lay a water pipeline",
  blockHarbor: "Block the harbor",
  clearHarbor: "Clear the harbor",
  sweepMines: "Clear mines from the harbor",
  airfield: "Build an airfield",
  strip: "Build an air landing strip",
  basin: "Build a flying boat basin",
  alighting: "Build a flying boat alighting area",
  airRepair: "Repair a level of the air facility",
  road: "Build or mend the road",
  railroad: "Extend the railroad",
  railRepair: "Mend destroyed track",
  railCut: "Destroy the railroad track",
  repairFacility: "Build a repair facility",
  dismantleFacility: "Take down the repair facility",
  rebuildFacility: "Rebuild the damaged repair facility",
};
const ALWAYS_LISTED = ["minefield", "dummyMinefield", "fortification", "dummyTanks"] as const;
const WHERE_POSSIBLE = ["pipeline", "blockHarbor", "clearHarbor", "sweepMines", "airfield", "strip", "basin", "alighting", "airRepair"] as const;
/** Work on roads, railroads and repair facilities, some of it for infantry as well (24.5, 24.6, 24.8). */
const SITES = ["road", "railroad", "railRepair", "railCut", "repairFacility", "dismantleFacility", "rebuildFacility"] as const;

/** Why nothing can be ordered in this step at all, or null in the side's own movement. */
export function notMyMovement(state: GameState, human: Side): string | null {
  return state.pending.kind === "movement" && state.pending.side === human ? null : "Orders like this are given in your own movement";
}

/** Why the steps before movement (reserves, construction, reorganization) are over, or null. */
export function tooLate(state: GameState, human: Side): string | null {
  const moved = state.clock.segment > 1 || Object.values(state.units).some((u) => u.side === human && u.movedThisSegment);
  return notMyMovement(state, human) ?? (moved ? "Only before any of your units has moved this phase" : null);
}

/** The engineers, plus (for a fortification) an infantry battalion in the hex if they have none of their own. */
function builders(content: GameContent, state: GameState, unit: Unit, kind: ProjectKind): string[] {
  const min = content.rules.construction?.fortInfantryMinToe ?? 0;
  const hasInfantry = (u: Unit) => u.elements.some((e) => content.elementTypes[e.type]?.kind === "infantry" && e.toe >= min);
  if (kind !== "fortification" || hasInfantry(unit)) return [unit.id];
  const partner = Object.values(state.units).find((u) => u.id !== unit.id && u.side === unit.side && u.hex === unit.hex && hasInfantry(u));
  return partner ? [unit.id, partner.id] : [unit.id];
}

export function unitOrders(content: GameContent, state: GameState, human: Side, unitId: string): UnitOrder[] {
  const unit = state.units[unitId];
  if (!unit || unit.side !== human) return [];
  const out: UnitOrder[] = [];
  const closed = notMyMovement(state, human);
  const late = tooLate(state, human);
  const side = human;
  const add = (o: UnitOrder) => void out.push(o);
  const sameHex = Object.values(state.units).filter((u) => u.id !== unit.id && u.side === human && u.hex === unit.hex);

  // Readiness
  if (unit.reserve < 2) {
    const on = unit.reserve === 0;
    add({ id: "reserve", group: "readiness", term: "reserve", label: on ? "Place in reserve" : "Take out of reserve", command: { type: "SetReserve", side, unitId, reserve: on }, blocked: late });
  }
  if (unit.held) add({ id: "release", group: "readiness", term: "heldUnits", label: "Release this unit", command: { type: "ReleaseHeld", side, unitId }, blocked: releaseError(content, state, human, unitId) });

  // Organization
  if (content.rules.organization) {
    const over = mustUnassign(content, state, unit);
    for (const c of over?.candidates ?? []) {
      add({ id: `unassign:${c.id}`, group: "organization", term: "orgChart", label: `Make ${c.name} independent`, command: { type: "Unassign", side, parentId: unitId, unitId: c.id }, blocked: unassignError(content, state, human, unitId, c.id), about: c.id });
    }
    for (const m of unit.members) {
      add({ id: `detach:${m.id}`, group: "organization", label: "Detach", command: { type: "Detach", side, unitId, memberId: m.id }, blocked: detachError(content, state, human, unitId, m.id), about: m.id });
      if (m.assignedTo !== unitId) {
        const why = assignError(content, state, human, unitId, m.id);
        const swaps = why
          ? [...unit.members, ...Object.values(state.units)].filter((x) => x.assignedTo === unitId && !assignError(content, state, human, unitId, m.id, x.id))
          : [];
        if (swaps.length === 0) add({ id: `assign:${m.id}`, group: "organization", label: `Make it part of ${unit.short}`, command: { type: "Assign", side, parentId: unitId, memberId: m.id }, blocked: why, about: m.id });
        for (const x of swaps) {
          add({ id: `assign:${m.id}:${x.id}`, group: "organization", label: `Make it part of ${unit.short} in place of ${x.name}`, command: { type: "Assign", side, parentId: unitId, memberId: m.id, replaces: x.id }, blocked: null, about: m.id });
        }
      }
      if (historicalShift(content, state, m.id)?.to === unitId) {
        add({ id: `shift:${m.id}`, group: "organization", term: "historicalShifts", label: `Join ${unit.short} for good (historical change)`, command: { type: "HistoricalShift", side, unitId: m.id }, blocked: historicalShiftError(content, state, human, m.id), about: m.id });
      }
    }
    if (!unit.garrison) {
      for (const p of sameHex) {
        if (p.size === "company" || p.garrison) continue;
        const own = unit.assignedTo === p.id;
        add({ id: `attach:${p.id}`, group: "organization", term: "parentFormation", label: `Attach to ${p.name}${own ? " (its own formation)" : ""}`, command: { type: "Attach", side, unitId, parentId: p.id }, blocked: attachError(content, state, human, unitId, p.id) });
      }
    }
    const shift = historicalShift(content, state, unitId);
    if (shift) {
      add({ id: "shift", group: "organization", term: "historicalShifts", label: `Join ${state.units[shift.to]?.name ?? "its new formation"}`, command: { type: "HistoricalShift", side, unitId }, blocked: historicalShiftError(content, state, human, unitId) });
    }
  }

  // Replacements: anti-tank points that may become guns of this unit's own
  const near = [...state.replacements].sort((a, b) => hexDistance(a.hex, unit.hex) - hexDistance(b.hex, unit.hex));
  for (const r of near) {
    if (r.side !== human || r.addOn || content.elementTypes[r.type]?.kind !== "antitank") continue;
    for (const t of antiTankTargets(content, state, human, r.id)) {
      if (t.unitId !== unitId) continue;
      const who = t.memberId ? (unit.members.find((m) => m.id === t.memberId)?.name ?? t.memberId) : unit.name;
      add({ id: `guns:${r.id}:${t.memberId ?? ""}`, group: "replacements", term: "antiTankAddOn", label: `Send up to ${t.room} anti-tank points from ${r.hex} to ${who}`, command: { type: "AddAntiTank", side, replacementsId: r.id, unitId, ...(t.memberId ? { memberId: t.memberId } : {}) }, blocked: closed });
    }
  }

  for (const r of near) {
    if (r.side !== human) continue;
    for (const t of upgradeTargets(content, state, human, r.id)) {
      if (t.unitId !== unitId) continue;
      const who = t.memberId ? (unit.members.find((m) => m.id === t.memberId)?.name ?? t.memberId) : unit.name;
      add({ id: `upgrade:${r.id}:${t.memberId ?? ""}`, group: "replacements", term: "replacements", label: `Upgrade ${who} with up to ${Math.min(t.room, r.toe)} ${content.elementTypes[r.type]?.name ?? r.type} points from ${r.hex}`, command: { type: "SendUpgrade", side, replacementsId: r.id, unitId, ...(t.memberId ? { memberId: t.memberId } : {}) }, blocked: closed });
    }
  }

  // Refits with self-propelled guns
  for (const { rule, regimentId, name } of refitsFor(content, state, unit)) {
    const going = state.refits?.find((x) => x.regimentId === regimentId);
    const guns = content.elementTypes[rule.to]?.name ?? rule.to;
    add({
      id: `refit:${rule.id}:${regimentId}`,
      group: "replacements",
      term: "refit",
      label: going ? `${name} is being refitted: ${count(refitLeft(content, state, going), "Operations Stage")} to go` : `Refit ${name} with ${guns} points`,
      command: { type: "StartRefit", side, ruleId: rule.id, regimentId },
      blocked: refitError(content, state, human, rule.id, regimentId) ?? closed,
    });
  }

  // Captured tanks and guns, and one's own of another model, stand in for lost points of the same kind
  let ownOffers = 0;
  for (const r of near) {
    if (r.side !== human) continue;
    const foreign = isForeign(content, human, r.type);
    if (!foreign && ownOffers >= 4) continue;
    for (const t of capturedTargets(content, state, human, r.id)) {
      if (t.unitId !== unitId) continue;
      const who = t.memberId ? (unit.members.find((m) => m.id === t.memberId)?.name ?? t.memberId) : unit.name;
      add({ id: `captured:${r.id}:${t.memberId ?? ""}`, group: "replacements", term: foreign ? "prisoners" : "replacements", label: `Give ${who} up to ${Math.min(t.room, r.toe)} ${foreign ? "captured " : ""}${content.elementTypes[r.type]?.name ?? r.type} points from ${r.hex}`, command: { type: "SendCaptured", side, replacementsId: r.id, unitId, ...(t.memberId ? { memberId: t.memberId } : {}) }, blocked: closed });
      if (!foreign) ownOffers++;
    }
  }

  // Tank delivery and repair squadrons: reserves and towing (22.64, 22.65)
  for (const r of near) {
    if (r.side !== human) continue;
    const t = reserveError(content, state, human, r.id, unitId);
    if ("error" in t) continue;
    add({ id: `reserve:${r.id}`, group: "replacements", term: "replacements", label: `${tankSquad(content, unit) ? "Hold in reserve" : "Send from the reserve"}: up to ${Math.min(t.room, r.toe)} ${content.elementTypes[r.type]?.name ?? r.type} points from ${r.hex}`, command: { type: "SendReserve", side, replacementsId: r.id, unitId }, blocked: closed });
  }
  if (tankSquad(content, unit)) {
    const on = !unit.towing;
    add({ id: "tow", group: "special", term: "repair", label: on ? "Tow wrecked tanks instead of repairing" : "Repair instead of towing", command: { type: "SetSquadTowing", side, unitId, tow: on }, blocked: squadTowingError(content, state, human, unitId) });
  }

  for (const w of recoverable(state, unit))
    add({ id: `recover:${w.id}`, group: "engineers", term: "terrain.saltmarsh", label: `Get ${w.toe} ${content.elementTypes[w.type]?.name ?? "truck"} points out of the salt marsh at ${w.hex}`, command: { type: "RecoverVehicles", side, unitId, wreckId: w.id }, blocked: recoverError(content, state, human, unitId, w.id) });

  // Engineers
  if (content.rules.construction && hasEngineers(content, unit)) {
    for (const kind of ALWAYS_LISTED) {
      const units = builders(content, state, unit, kind);
      add({ id: `build:${kind}`, group: "engineers", label: BUILD_LABELS[kind]!, command: { type: "StartConstruction", side, kind, units }, blocked: late ?? constructionError(content, state, human, kind, units) });
    }
    if (!constructionError(content, state, human, "liftMines", [unitId]))
      add({ id: "build:liftMines", group: "engineers", label: BUILD_LABELS["liftMines"]!, command: { type: "StartConstruction", side, kind: "liftMines", units: [unitId] }, blocked: late });
    if (state.logistics) {
      for (const kind of WHERE_POSSIBLE) {
        if (constructionError(content, state, human, kind, [unitId])) continue;
        add({ id: `build:${kind}`, group: "engineers", label: BUILD_LABELS[kind]!, command: { type: "StartConstruction", side, kind, units: [unitId] }, blocked: late });
      }
    }
  }

  if (content.rules.construction?.sites) {
    for (const kind of SITES) {
      // Two railroad companies, or engineers and infantry, do more together.
      const mates = kind === "railroad" ? sameHex.filter((u) => railroadOnly(content, u)) : kind === "road" ? sameHex.filter((u) => hasEngineers(content, u) !== hasEngineers(content, unit)).slice(0, 1) : [];
      const teams = [...(mates.length > 0 ? [[unitId, ...mates.map((u) => u.id)]] : []), [unitId]];
      const units = teams.find((t) => !constructionError(content, state, human, kind, t));
      if (!units) continue;
      add({ id: `build:${kind}`, group: "engineers", term: "construction", label: `${BUILD_LABELS[kind]!}${units.length > 1 ? ` with ${mates.map((u) => u.name).join(" and ")}` : ""}`, command: { type: "StartConstruction", side, kind, units }, blocked: late });
    }
  }
  if (!destroyFacilityError(content, state, human, unitId)) {
    add({ id: "destroyFacility", group: "special", term: "repair", label: "Destroy the enemy's repair facility", command: { type: "DestroyFacility", side, unitId }, blocked: null });
  }

  // Supplies and special actions depend on the place, so only those possible here are listed.
  if (!closed && state.logistics) {
    for (const sweeten of [false, true]) {
      if (poisonError(content, state, human, unitId, sweeten)) continue;
      add({ id: sweeten ? "sweeten" : "poison", group: "supplies", term: "water", label: sweeten ? "Sweeten the well" : "Poison the well", command: { type: "PoisonWell", side, unitId, ...(sweeten ? { sweeten } : {}) }, blocked: null });
    }
    if (content.rules.construction?.dump && !realDumpAt(content, state, human, unit.hex)) {
      const rule = content.rules.construction.dump;
      add({ id: "dump", group: "supplies", term: "supplyDumps", label: `Build a supply dump (${rule.cp} CP, ${rule.stores} stores)`, command: { type: "BuildDump", side, unitId }, blocked: dumpError(content, state, human, unitId) });
    }
    if (!dummyDumpError(content, state, human, unitId)) {
      add({ id: "dummyDump", group: "supplies", term: "supplyDumps", label: `Set up a dummy dump (${content.rules.construction!.dummyDumpCp} CP)`, command: { type: "BuildDummyDump", side, unitId }, blocked: null });
    }
    for (const x of [0, 1, 2]) {
      if (blowError(content, state, human, unitId, x)) continue;
      add({ id: `blow:${x}`, group: "supplies", term: "supplyDumps", label: `Blow the dump (${blowCp(content, unit, x)} CP${["", ", more effort", ", utmost effort"][x]})`, command: { type: "BlowDump", side, unitId, extraThirds: x }, blocked: null });
    }
    for (const o of sameHex) {
      if (!o.log || !unit.log) continue;
      const fuel = Math.floor(Math.min(o.log.fuel, fuelCapacity(content, unit) - unit.log.fuel));
      if (fuel <= 0 || siphonError(content, state, human, o.id, unitId, fuel)) continue;
      add({ id: `siphon:${o.id}`, group: "supplies", term: "fuelFull", label: `Siphon ${fuel} fuel from ${o.short}`, command: { type: "Siphon", side, from: o.id, to: unitId, fuel }, blocked: null });
    }
    for (const w of state.brokenDown) {
      if (w.hex !== unit.hex || !w.fuel || !unit.log) continue;
      const fuel = Math.floor(Math.min(w.fuel, fuelCapacity(content, unit) - unit.log.fuel));
      if (fuel <= 0 || siphonError(content, state, human, w.id, unitId, fuel)) continue;
      add({ id: `siphon:${w.id}`, group: "supplies", term: "fuelFull", label: `Siphon ${fuel} fuel from ${w.origin === human ? "your" : "the enemy's"} vehicles left here`, command: { type: "Siphon", side, from: w.id, to: unitId, fuel }, blocked: null });
    }
  }
  if (!closed) {
    if (!late && !unit.raider && !formRaiderError(content, state, human, unitId)) {
      add({ id: "raider", group: "special", term: "desertRaiders", label: "Form a desert raider from one recce point", command: { type: "FormRaider", side, unitId }, blocked: null });
    }
    if (!rommelRaidError(content, state, human, unitId)) add({ id: "raidRommel", group: "special", term: "desertRaiders", label: "Raid on Rommel", command: { type: "RaidRommel", side, unitId }, blocked: null });
    for (const ship of state.ships) {
      if (landError(content, state, human, unitId, ship.id)) continue;
      add({ id: `land:${ship.id}`, group: "special", term: "commandos", label: `Land at ${ship.at} from ${ship.name} (${landingCp(content, state, unit, ship.at)} CP)`, command: { type: "LandCommandos", side, unitId, shipId: ship.id }, blocked: null, ...(totalTrucks(unit.trucks) > 0 ? { sure: "Its trucks stay behind in Alexandria." } : {}) });
    }
    const ship = waitingShip(content, state, unit);
    if (ship) add({ id: "embark", group: "special", term: "commandos", label: `Go back aboard ${ship.name} and home`, command: { type: "EmbarkCommandos", side, unitId }, blocked: null });
    for (const target of planeRaidTargets(content, state, human, unitId)) add({ id: `planes:${target}`, group: "special", term: "commandos", label: `Raid the planes at ${target}`, command: { type: "RaidPlanes", side, unitId, target }, blocked: null });
    if (escortFor(content, state, human, unitId)) add({ id: "joinRaider", group: "special", term: "commandos", label: "Travel with the desert raiders here", command: { type: "JoinRaider", side, unitId }, blocked: null });
    if (unit.escort) add({ id: "leaveRaider", group: "special", term: "commandos", label: "Leave the desert raiders here", command: { type: "LeaveRaider", side, unitId }, blocked: leaveRaiderError(content, state, human, unitId) });
    if (unit.raider && !unit.escort) {
      if (content.rules.raiders?.ambush && state.logistics) add({ id: "ambush", group: "special", term: "desertRaiders", label: unit.letsPass ? "Stop convoys that drive past" : "Let convoys pass", command: { type: "SetAmbush", side, unitId, on: !!unit.letsPass }, blocked: null });
      const names = { dump: "supply", pipeline: "water pipeline", airfield: "airfield", planes: "planes on the ground", convoy: "truck convoy" };
      for (const { target, what } of raidTargets(content, state, human, unitId)) {
        add({
          id: `raid:${what}:${target}`,
          group: "special",
          term: "desertRaiders",
          label: `Raid the enemy ${names[what]} at ${target}`,
          command: { type: "Raid", side, unitId, target, ...(what === "dump" ? {} : { what }) },
          blocked: null,
        });
      }
    }
  }
  // Giving up is possible in the player's own movement and combat, before a fight, and when reacting (17.5).
  const { pending } = state;
  if ((pending.kind === "movement" || pending.kind === "reaction" || pending.kind === "combat") && pending.side === human && !giveUpError(content, state, human, unit.hex)) {
    const others = sameHex.length > 0 ? `${unit.name} and everything else in the hex` : unit.name;
    add({ id: "giveUp", group: "special", term: "voluntarySurrender", label: "Give up to the enemy", command: { type: "GiveUp", side, hex: unit.hex, wreck: true }, blocked: null, sure: `${others} will be lost. They try to destroy tanks, guns and trucks first.` });
  }
  if (!voluntaryWithdrawError(content, state, human, unitId)) {
    add({ id: "withdraw", group: "special", term: "voluntaryWithdrawal", label: "Withdraw from the theatre for points", command: { type: "WithdrawVoluntarily", side, unitId }, blocked: null });
  }
  return out;
}

/** Units in the hex that could form a battle group with this one, taken two at a time (19.7). */
export function battleGroupMates(content: GameContent, state: GameState, human: Side, unitId: string): Unit[] {
  const unit = state.units[unitId];
  if (!unit || !content.rules.organization?.battleGroups?.some((b) => b.nation === unit.nation)) return [];
  return Object.values(state.units).filter((o) => o.id !== unitId && o.side === human && o.hex === unit.hex && !battleGroupError(content, state, human, [unitId, o.id]));
}

/** The counter that now stands for a unit: itself, or the formation that took it in. */
export function counterFor(state: GameState, id: string): Unit | undefined {
  return state.units[id] ?? Object.values(state.units).find((u) => u.members.some((m) => m.id === id));
}
