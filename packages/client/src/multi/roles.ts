/**
 * The posts on a side, and which orders belong to which post.
 *
 * A side may be played by one person or shared out: each player holds one or more roles. Every order belongs to one
 * role or to a few that share it. The Commander-in-Chief may give any order, and so settles what the others cannot
 * agree on. Orders of roles nobody at the table holds fall to the Commander-in-Chief, or to everybody on the side
 * while there is none.
 */
import type { Command, Decision, GameState, Side, Topic } from "@desert/engine";
import { topicOf } from "@desert/engine";

export type Role = "chief" | "front" | "rear" | "logistics" | "air";

export const ROLES: readonly Role[] = ["chief", "front", "rear", "logistics", "air"];

export const ROLE_INFO: Readonly<Record<Role, { readonly name: string; readonly short: string; readonly job: string }>> = {
  chief: { name: "Commander-in-Chief", short: "Chief", job: "Sets the plan, keeps track of the enemy, runs raiders, commandos and the fleet. May step in for anyone." },
  front: { name: "Front-Line Commander", short: "Front", job: "Moves the fighting troops, attacks, defends and sends out patrols." },
  rear: { name: "Rear Area Commander", short: "Rear", job: "Brings up fresh troops and replacements, builds, repairs, and looks after reserves and prisoners." },
  logistics: { name: "Logistics Commander", short: "Logistics", job: "Ships supplies over the sea, fills the dumps and runs the truck convoys." },
  air: { name: "Air Commander", short: "Air", job: "Commands squadrons, pilots and airfields, and plans every air mission." },
};

const ALL = ROLES;
const TROOPS: readonly Role[] = ["front", "rear"];
const GROUND: readonly Role[] = ["front", "rear", "logistics"];
const REAR: readonly Role[] = ["rear"];
const FRONT: readonly Role[] = ["front"];
const SUPPLY: readonly Role[] = ["logistics"];
const REAR_SUPPLY: readonly Role[] = ["rear", "logistics"];
const AIR: readonly Role[] = ["air"];
const CHIEF: readonly Role[] = ["chief"];

/** Every kind of order has to be listed, so a new one cannot be forgotten. */
const ORDERS: Readonly<Record<Command["type"], readonly Role[]>> = {
  // The whole side
  ChooseOrder: CHIEF,
  SetAsks: CHIEF,
  PlaceSetup: ALL,
  ShareSetup: ALL,
  LoadSetup: ALL,
  TrucksSetup: ALL,
  ResetSetup: CHIEF,
  FinishSetup: CHIEF,
  PlaceStartForts: REAR,
  // Raiders, commandos and ships
  FormRaider: CHIEF,
  Raid: CHIEF,
  SetAmbush: CHIEF,
  LandCommandos: CHIEF,
  EmbarkCommandos: CHIEF,
  RaidPlanes: CHIEF,
  JoinRaider: CHIEF,
  LeaveRaider: CHIEF,
  RaidRommel: CHIEF,
  PlanChariots: CHIEF,
  AssignFleet: CHIEF,
  // Troops
  MoveUnit: TROOPS,
  EndMovement: FRONT,
  EndPhase: FRONT,
  SubmitCombat: FRONT,
  RetreatBeforeAssault: FRONT,
  React: FRONT,
  SubmitPatrols: FRONT,
  GiveUp: FRONT,
  // Reserves are the rear's business, and so is letting them go.
  SetReserve: TROOPS,
  ReleaseReserves: REAR,
  FormBattleGroup: TROOPS,
  Attach: TROOPS,
  Detach: TROOPS,
  SetSquadTowing: REAR,
  ReleaseHeld: TROOPS,
  Assign: REAR,
  Unassign: REAR,
  HistoricalShift: REAR,
  WithdrawVoluntarily: REAR,
  ReturnWithdrawn: REAR,
  MarchOffMap: TROOPS,
  Divert: REAR,
  // Replacements and new weapons
  RebuildUnit: REAR,
  SendCaptured: REAR,
  SendReserve: REAR,
  SendUpgrade: REAR,
  StartRefit: REAR,
  AddAntiTank: REAR,
  OrderReplacements: REAR,
  // Prisoners and building
  FormGuards: REAR,
  ReturnGuards: REAR,
  OrderPrisoners: REAR,
  StartConstruction: REAR,
  DestroyFacility: REAR,
  RecoverVehicles: REAR,
  // Supplies and trucks
  OrderSupply: REAR_SUPPLY,
  ShiftSupply: REAR_SUPPLY,
  DestroySupply: GROUND,
  ShiftTrucks: REAR_SUPPLY,
  MotorizeUnit: REAR_SUPPLY,
  PoisonWell: TROOPS,
  BlowDump: GROUND,
  Siphon: GROUND,
  BuildDump: REAR_SUPPLY,
  BuildDummyDump: REAR_SUPPLY,
  OrderTravel: REAR_SUPPLY,
  CancelTravel: REAR_SUPPLY,
  BringRollingStock: REAR_SUPPLY,
  PlanProduction: SUPPLY,
  PlanNavalConvoys: SUPPLY,
  OrderCoaster: SUPPLY,
  SetRearLoads: SUPPLY,
  MoveConvoys: SUPPLY,
  // Planes
  FlySupply: ["air", "logistics"],
  MoveSquadron: AIR,
  SetLoad: AIR,
  MovePilot: AIR,
  RaiseSquadron: AIR,
  TransferPlanes: AIR,
  AssignStrategicAir: AIR,
  AssignAirMissions: AIR,
  LayOutMalta: AIR,
  PlanMaltaRaid: AIR,
  // Goes by what is asked, see rolesFor.
  Answer: ALL,
};

export const ORDER_TYPES = Object.keys(ORDERS) as readonly Command["type"][];

const TOPIC_ROLES: Readonly<Record<Topic, readonly Role[]>> = {
  losses: FRONT,
  retreat: FRONT,
  assignment: FRONT,
  barrage: FRONT,
  announce: FRONT,
  patrol: CHIEF,
  captures: REAR,
  repair: REAR,
  replacements: REAR,
  withdrawals: REAR,
  supply: SUPPLY,
  fleet: CHIEF,
  air: AIR,
};

/** Which roles the decision play is waiting for belongs to. In the movement phase several work side by side; the Front-Line Commander ends it. */
export function rolesOfDecision(d: Decision): readonly Role[] {
  switch (d.kind) {
    case "initiative":
    case "fleet":
      return CHIEF;
    case "setup":
    case "movement":
      return ALL;
    case "startForts":
    case "reserveRelease":
      return REAR;
    case "combat":
    case "retreatBeforeAssault":
    case "reaction":
    case "patrol":
      return FRONT;
    case "strategicAir":
    case "maltaRaid":
    case "airMissions":
      return AIR;
    case "navalConvoys":
    case "production":
    case "convoys":
      return SUPPLY;
    case "question":
      return TOPIC_ROLES[topicOf(d.question)];
    case "gameOver":
      return [];
  }
}

/** The roles an order belongs to, as the game stands. */
export function rolesFor(cmd: Command, state: Pick<GameState, "pending" | "units">): readonly Role[] {
  if (cmd.type === "Answer") return rolesOfDecision(state.pending);
  // Raiders and commandos on the march take their orders from the top.
  if (cmd.type === "MoveUnit" && state.units[cmd.unitId]?.raider) return CHIEF;
  return ORDERS[cmd.type];
}

/** What there is to know about a player to say what they may order. */
export interface Seat {
  readonly id: string;
  readonly side: Side | null;
  readonly roles: readonly Role[];
  readonly here: boolean;
}

/** Those of the roles somebody at the table holds. */
const held = (seats: readonly Seat[], side: Side, roles: readonly Role[]) => roles.filter((r) => seats.some((s) => s.side === side && s.here && s.roles.includes(r)));

/** May this player act for one of these roles? Somebody who has left the table does not hold the others up. */
export function mayAct(seats: readonly Seat[], id: string, roles: readonly Role[]): boolean {
  const me = seats.find((s) => s.id === id);
  if (!me?.side || roles.length === 0) return false;
  if (me.roles.includes("chief") || me.roles.some((r) => roles.includes(r))) return true;
  return held(seats, me.side, [...roles, "chief"]).length === 0;
}

/** Whom to wait for: the players a decision belongs to, those who stand in if nobody holds the role. */
export function whoseDecision(seats: readonly Seat[], side: Side, d: Decision): readonly string[] {
  const roles = rolesOfDecision(d);
  const mine = seats.filter((s) => s.side === side && s.here);
  const holders = mine.filter((s) => s.roles.some((r) => roles.includes(r)));
  if (holders.length > 0) return holders.map((s) => s.id);
  const chiefs = mine.filter((s) => s.roles.includes("chief"));
  return (chiefs.length > 0 ? chiefs : mine).map((s) => s.id);
}

/** "the Air Commander", "the Front-Line Commander or the Rear Area Commander". */
export const roleNames = (roles: readonly Role[]): string => roles.map((r) => `the ${ROLE_INFO[r].name}`).join(" or ");
