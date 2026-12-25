import type { MaltaLayout } from "./malta.js";
import type { ConvoyMakeUp } from "./depots.js";
import type { DiceThrow } from "./dice.js";
import type { HexId } from "./hex.js";
import type { BarrageTarget, Side, Supplies, Trucks, SupplyKind } from "./content.js";
import type { ConvoyOrder } from "./convoys.js";
import type { Answer, Topic, StrategicMission, AirMission, AirMissionKind, AirTargetKind, AssaultOrder, BarrageOrder, Clock, IntelReport, PatrolOrder, ProjectKind, RaidTarget, ShipHitCause, SiteKind, VictoryResult, Weather, TravelOrder } from "./state.js";

export type Command =
  /** The initiative holder picks whether to act first this Stage. */
  | { readonly type: "ChooseOrder"; readonly side: Side; readonly goFirst: boolean }
  | {
      readonly type: "MoveUnit";
      readonly side: Side;
      readonly unitId: string;
      /** Destination; the engine finds the cheapest legal path. */
      readonly to: HexId;
    }
  /** Ends the movement segment. With no move made after the first segment, it ends the phase. */
  | { readonly type: "EndMovement"; readonly side: Side; /** Fight again although nothing moved this segment (8.25); without it the phase ends then. */ readonly fight?: true }
  /** Ends the whole movement and combat phase at once. */
  | { readonly type: "EndPhase"; readonly side: Side }
  | {
      readonly type: "SubmitCombat";
      readonly side: Side;
      readonly assaults: readonly AssaultOrder[];
      readonly barrages: readonly BarrageOrder[];
      /** Off-shore bombardment by warships at sea (30.2). */
      readonly ships?: readonly { readonly shipId: string; readonly target: HexId; readonly site?: SiteKind }[];
    }
  /** Units that fall back before the assault, and where to if not to the nearest safe hex; the rest stand (13.2). */
  | { readonly type: "RetreatBeforeAssault"; readonly side: Side; readonly units: readonly string[]; readonly to?: Readonly<Record<string, HexId>> }
  /** A choice in the middle of a command (see questions.ts). */
  | { readonly type: "Answer"; readonly side: Side; readonly answer: Answer }
  /** Which choices in the middle of combat the side makes itself; at any time, also in the other side's turn. */
  | { readonly type: "SetAsks"; readonly side: Side; readonly topics: readonly Topic[] }
  /** Reserve Designation: before any unit of the side has moved this phase (18.12). */
  | { readonly type: "SetReserve"; readonly side: Side; readonly unitId: string; readonly reserve: boolean }
  /** Reaction: the units that move away, and where to; the rest stay (8.5). */
  | { readonly type: "React"; readonly side: Side; /** `memberId`: this battalion leaves the unit to react (8.56). */ readonly moves: readonly { readonly unitId: string; readonly memberId?: string; readonly to: HexId }[] }
  /** Fleet Assignment Segment: each listed ship goes to that hex; the rest stay in port (30.15). */
  | { readonly type: "AssignFleet"; readonly side: Side; readonly assignments: readonly { readonly shipId: string; readonly hex: HexId }[] }
  /** Plan the chariot raid on the enemy's home port, or call it off (30.42). */
  | { readonly type: "PlanChariots"; readonly side: Side; readonly plan: boolean }
  /** Organization Phase: form a desert raider from a trained recce unit (27.13). */
  | { readonly type: "FormRaider"; readonly side: Side; readonly unitId: string }
  /** Let a held unit move again (61.38). */
  | { readonly type: "ReleaseHeld"; readonly side: Side; readonly unitId: string }
  /** Take a battalion out of the game from Cairo or Alexandria for points (64.75). */
  | { readonly type: "WithdrawVoluntarily"; readonly side: Side; readonly unitId: string }
  /** Bring a voluntarily withdrawn battalion back (64.75). */
  | { readonly type: "ReturnWithdrawn"; readonly side: Side; readonly unitId: string; readonly hex: HexId }
  /** A desert raider attacks the enemy supply in an adjacent hex or its own (27.55). */
  | { readonly type: "Raid"; readonly side: Side; readonly unitId: string; readonly target: HexId; readonly what?: RaidTarget }
  /** Whether a raider lies in wait for convoys that drive past (27.59). */
  | { readonly type: "SetAmbush"; readonly side: Side; readonly unitId: string; readonly on: boolean }
  /** Commandos: land where a warship lies, go back aboard (27.7), raid planes (27.8), travel with a raider or leave it (27.88). */
  | { readonly type: "LandCommandos"; readonly side: Side; readonly unitId: string; readonly shipId: string }
  | { readonly type: "EmbarkCommandos"; readonly side: Side; readonly unitId: string }
  | { readonly type: "RaidPlanes"; readonly side: Side; readonly unitId: string; readonly target: HexId }
  | { readonly type: "JoinRaider"; readonly side: Side; readonly unitId: string }
  | { readonly type: "LeaveRaider"; readonly side: Side; readonly unitId: string }
  /** Reorganization: form a battle group of units in one hex (19.7). */
  | { readonly type: "FormBattleGroup"; readonly side: Side; readonly unitIds: readonly string[] }
  /** Optional rule 19.24: a unit makes its historical change of assignment. */
  | { readonly type: "HistoricalShift"; readonly side: Side; readonly unitId: string }
  /** Send anti-tank replacement points to an HQ or infantry battalion as guns of its own (19.8, 19.9). */
  | { readonly type: "RebuildUnit"; readonly side: Side; readonly unitId: string; readonly replacementsId: string }
  | { readonly type: "DestroyFacility"; readonly side: Side; readonly unitId: string }
  | { readonly type: "SetSquadTowing"; readonly side: Side; readonly unitId: string; readonly tow: boolean }
  /** Captured weapons go to a unit of yours, or a battalion in it, that has lost points of their kind (15.86). */
  | { readonly type: "SendCaptured"; readonly side: Side; readonly replacementsId: string; readonly unitId: string; readonly memberId?: string }
  /** All your units in a hex give themselves up to the enemy next to them; `wreck`: they try to destroy their equipment first (17.5). */
  | { readonly type: "GiveUp"; readonly side: Side; readonly hex: HexId; readonly wreck: boolean }
  /** Prisoners (28.1, 28.2): more guards from a unit in the hex; unused guards back to the unit they came from; march, stay (null) or as the game sees fit (no `to`), on foot or in a convoy's trucks. */
  | { readonly type: "FormGuards"; readonly side: Side; readonly prisonersId: string; readonly unitId: string; readonly points: number }
  | { readonly type: "ReturnGuards"; readonly side: Side; readonly guardId: string; readonly unitId: string; readonly points: number }
  | { readonly type: "OrderPrisoners"; readonly side: Side; readonly prisonersId: string; readonly to?: HexId | null; readonly points?: number; readonly convoyId?: string }
  /** Where replacement points go in the convoy phase: a hex, nowhere (null), or to their unit (no `to`) (20.46). */
  | { readonly type: "OrderReplacements"; readonly side: Side; readonly replacementsId: string; readonly to?: HexId | null; /** In the trucks of this convoy (20.44). */ readonly convoyId?: string }
  /** Land Game supply units (32): where one goes (no `order`: as the game sees fit), or which are drawn on first and last. */
  | { readonly type: "OrderSupply"; readonly side: Side; readonly supplyId: string; readonly order?: { readonly to: HexId | null } | { readonly with: string }; readonly use?: "first" | "last" | null }
  /** Shift points between two of them in a hex (32.15); try to destroy those in a hex (32.17). */
  | { readonly type: "ShiftSupply"; readonly side: Side; readonly from: string; readonly to: string; readonly ammo: number; readonly fuel: number }
  | { readonly type: "DestroySupply"; readonly side: Side; readonly hex: HexId }
  /** Give a unit motorization points of the side's free ones, or take some from it (negative) (32.5). */
  /** Attach first line trucks to a unit, or let some go: between units and convoys in a hex (8.97, 53.11); no `to`: they form a convoy. */
  | { readonly type: "ShiftTrucks"; readonly side: Side; readonly from: string; readonly to: string | null; readonly trucks: Trucks }
  | { readonly type: "MotorizeUnit"; readonly side: Side; readonly unitId: string; readonly points: number }
  | { readonly type: "SendReserve"; readonly side: Side; readonly replacementsId: string; readonly unitId: string }
  | { readonly type: "SendUpgrade"; readonly side: Side; readonly replacementsId: string; readonly unitId: string; readonly memberId?: string }
  /** Begin to refit a regiment, a counter or part of one, with self-propelled guns. */
  | { readonly type: "StartRefit"; readonly side: Side; readonly ruleId: string; readonly regimentId: string }
  | { readonly type: "AddAntiTank"; readonly side: Side; readonly replacementsId: string; readonly unitId: string; readonly memberId?: string }
  /** Construction Segment: start a project in the units' hex (24.1). */
  | { readonly type: "StartConstruction"; readonly side: Side; readonly kind: ProjectKind; readonly units: readonly string[]; readonly squadronId?: string }
  /** Split a battalion or company out of its formation's counter (19.43, 19.44). */
  | { readonly type: "Detach"; readonly side: Side; readonly unitId: string; readonly memberId: string }
  /** Take a unit in the same hex into a formation's counter (19.41, 19.42). */
  | { readonly type: "Attach"; readonly side: Side; readonly unitId: string; readonly parentId: string }
  /** The Malta raid for this Game-Turn: an Availability Level, or 0 for none (44.24, 44.25). */
  | { readonly type: "LayOutMalta"; readonly side: Side; readonly to: MaltaLayout }
  | { readonly type: "PlanMaltaRaid"; readonly side: Side; readonly level: number }
  /** Before play: put something of the set-up in a hex (part of a convoy with `trucks`), or points with a unit (null: back to waiting). */
  | { readonly type: "PlaceSetup"; readonly side: Side; readonly pieceId: string; readonly hex?: HexId; readonly unitId?: string | null; readonly trucks?: Trucks }
  /** Before play: move supplies between two dumps of a group that may be shared out (61.36); what a convoy carries (59.45); trucks between units in a hex (59.42). */
  | { readonly type: "ShareSetup"; readonly side: Side; readonly from: string; readonly to: string; readonly supplies: Supplies }
  | { readonly type: "LoadSetup"; readonly side: Side; readonly pieceId: string; readonly cargo: Supplies }
  | { readonly type: "TrucksSetup"; readonly side: Side; readonly from: string; readonly to: string; readonly trucks: Trucks }
  /** Before play: everything back where the scenario suggests. */
  | { readonly type: "ResetSetup"; readonly side: Side }
  | { readonly type: "FinishSetup"; readonly side: Side }
  /** Before play: where the scenario's starting fortifications go (61.6). */
  | { readonly type: "PlaceStartForts"; readonly side: Side; readonly hexes: readonly HexId[] }
  /** Reorganization: make an attached independent unit part of the formation (19.2), in place of one of its battalions if given (19.26). */
  | { readonly type: "Assign"; readonly side: Side; readonly parentId: string; readonly memberId: string; readonly replaces?: string }
  /** Reorganization: a unit the formation gives up because its make-up shrank this Game-Turn (19.25). */
  | { readonly type: "Unassign"; readonly side: Side; readonly parentId: string; readonly unitId: string }
  /** Patrol Phase: the patrols to send, if any. */
  | { readonly type: "SubmitPatrols"; readonly side: Side; readonly patrols: readonly PatrolOrder[] }
  /** Reserve Release Segment: the reserves to release now. */
  | { readonly type: "ReleaseReserves"; readonly side: Side; readonly units: readonly string[] }
  /** Logistics Game, in your movement: poison (or sweeten) the well in the unit's hex (52.16, 52.17). */
  | { readonly type: "PoisonWell"; readonly side: Side; readonly unitId: string; readonly sweeten?: boolean }
  /** Logistics Game, in your movement: blow up your dump in the unit's hex, spending one to three thirds of its CPA (54.14). */
  | { readonly type: "BlowDump"; readonly side: Side; readonly unitId: string; readonly extraThirds: number }
  /** Logistics Game, in your movement: move fuel from one unit's tanks to another's in the same hex (49.17). */
  | { readonly type: "Siphon"; readonly side: Side; readonly from: string; readonly to: string; readonly fuel: number }
  /** Set up a dummy supply dump where the unit stands (24.9). */
  /** Build a supply dump in the unit's hex (24.9). */
  | { readonly type: "BuildDump"; readonly side: Side; readonly unitId: string }
  | { readonly type: "BuildDummyDump"; readonly side: Side; readonly unitId: string }
  /** A Commonwealth desert raider in Rommel's hex tries to kill or capture him (27.6). */
  | { readonly type: "RaidRommel"; readonly side: Side; readonly unitId: string }
  /** Air Game, in your movement: a squadron's ground unit drives to another air facility and its planes fly there (35.12, 42.1). */
  | { readonly type: "MoveSquadron"; readonly side: Side; readonly squadronId: string; readonly to: HexId }
  /** Air Game: how a squadron readies a type of plane from now on, as itself or as another row of the chart (4.44). */
  | { readonly type: "SetLoad"; readonly side: Side; readonly squadronId: string; readonly planeType: string; readonly as: string }
  /** Air Game: a pilot changes squadrons (40.13). */
  | { readonly type: "MovePilot"; readonly side: Side; readonly from: string; readonly to: string; readonly rating: number }
  /** Air Game, in your movement: a new ground support unit comes in at a base in the rear (34.82). */
  | { readonly type: "RaiseSquadron"; readonly side: Side; readonly nation: string; readonly hex: HexId }
  /** Air Game, in your movement: planes join an under-strength squadron (35.22). */
  | { readonly type: "TransferPlanes"; readonly side: Side; readonly from: string; readonly to: string; readonly planeType: string; readonly planes: number }
  /** Strategic Air Planning Stage (Air Game): planes sent against Axis convoy lanes this Game-Turn. */
  | { readonly type: "AssignStrategicAir"; readonly side: Side; readonly missions: readonly StrategicMission[] }
  /** Land Support Air Phase (Air Game): the side's missions this Stage. */
  | { readonly type: "AssignAirMissions"; readonly side: Side; readonly missions: readonly Omit<AirMission, "side">[] }
  /** Naval Convoy Schedule Phase (Logistics Game): supply points shipped on each lane. */
  | { readonly type: "PlanProduction"; readonly side: Side; readonly orders: readonly { readonly item: string; readonly points: number; /** The Stage they arrive in (Axis, 20.63). */ readonly stage?: number }[]; /** The city the points of that Game-Turn come to, and whether a quarter of the trucks go to the second one (Commonwealth, 20.76, 20.78). */ readonly city?: string; readonly trucksToSecond?: boolean }
  | { readonly type: "PlanNavalConvoys"; readonly side: Side; readonly lanes: readonly { readonly lane: number; readonly cargo: Supplies }[]; /** The lane of that Game-Turn's replacement points. */ readonly people?: number }
  /** In your movement: a journey by rail or sea for this Stage, and taking one back (by its place among your own). */
  | { readonly type: "OrderTravel"; readonly side: Side; readonly order: TravelOrder }
  /** Have a reinforcement land at the second port, or not after all (20.15). */
  | { readonly type: "Divert"; readonly side: Side; readonly unitId: string; readonly on: boolean }
  /** Engineers get vehicles or guns out of a salt marsh next to them (53.32). */
  | { readonly type: "RecoverVehicles"; readonly side: Side; readonly unitId: string; readonly wreckId: string }
  /** To a box west of the map, between boxes, or back ("map"); null: halt on the way (8.8). */
  | { readonly type: "MarchOffMap"; readonly side: Side; readonly unitId: string; readonly to: string | null }
  | { readonly type: "CancelTravel"; readonly side: Side; readonly index: number }
  /** Put rolling stock on enemy railroad you hold (54.43). */
  | { readonly type: "BringRollingStock"; readonly side: Side; readonly hex: HexId }
  /** Fly a supply unit (32.37). */
  | { readonly type: "FlySupply"; readonly side: Side; readonly supplyId: string; readonly to: HexId }
  /** Orders for a coastal ship, or `auto` to let it ply on its own (56.3). */
  | { readonly type: "OrderCoaster"; readonly side: Side; readonly shipId: string; readonly auto?: true; readonly to?: string; readonly load?: { readonly kind: SupplyKind; readonly amount: number } }
  /** The kind of supply the trucks of the rear load first; none: in proportion. */
  | { readonly type: "SetRearLoads"; readonly side: Side; readonly first?: SupplyKind }
  /** Truck Convoy Movement Phase (Logistics Game): what each convoy loads, where it drives, what it unloads. */
  | { readonly type: "MoveConvoys"; readonly side: Side; readonly orders: readonly ConvoyOrder[] };

export interface LossRecord {
  readonly unitId: string;
  readonly toe: number;
}

/** What happened, with the dice that decided it, if any did. */
export type GameEvent = EventBody & { readonly dice?: readonly DiceThrow[] };

type EventBody =
  | { readonly type: "StageStarted"; readonly clock: Clock }
  | { readonly type: "InitiativeDecided"; readonly side: Side; readonly rolls?: Readonly<Record<Side, number>> }
  | { readonly type: "OrderChosen"; readonly first: Side }
  | { readonly type: "WeatherDetermined"; readonly weather: Weather; readonly roll: number; readonly locationRoll?: number }
  | { readonly type: "FuelEvaporated"; readonly side: Side; readonly fuel: number }
  | { readonly type: "PhaseStarted"; readonly side: Side }
  | { readonly type: "PhaseEnded"; readonly side: Side }
  | { readonly type: "UnitMoved"; readonly unitId: string; readonly path: readonly HexId[]; readonly cpCost: number; readonly cohesionLoss: number }
  | { readonly type: "FuelDrawn"; readonly unitId: string; readonly fuel: number }
  | { readonly type: "NoFuel"; readonly unitId: string }
  /** A unit without the ammunition to fight, and the hex of the battle it was wanted for. */
  /** `share`: it has ammunition for that part of its TOE points; without it for none. */
  | { readonly type: "AmmoShort"; readonly unitId: string; readonly hex: HexId; readonly share?: number }
  | { readonly type: "AmmoSpent"; readonly unitId: string; readonly hex: HexId; readonly ammo: number }
  | { readonly type: "SupplyCaptured"; readonly supplyId: string; readonly by: Side; readonly hex: HexId }
  | { readonly type: "SupplyArrived"; readonly side: Side; readonly hex: HexId; readonly count: number; readonly depot?: boolean }
  /** The arrival roll brought nothing, or `count` supply units had no source to land at. */
  /** Supply units due in a Game-Turn to come (32.43). */
  | { readonly type: "SupplyPlanned"; readonly side: Side; readonly turn: number; readonly count: number; readonly depots?: number; readonly dice?: readonly DiceThrow[] }
  | { readonly type: "SupplyConvoySailed"; readonly side: Side; readonly lane: number; readonly units: number; readonly points: number; readonly unitsLost: number; readonly pointsLost: number; readonly depots?: number; readonly depotsLost?: number; readonly lostPercent: number; readonly bombPoints: string | null; readonly dice?: readonly DiceThrow[] }
  | { readonly type: "ReplacementsSunk"; readonly side: Side; readonly lane: number; readonly label: string; readonly points: number }
  | { readonly type: "SupplyBlown"; readonly side: Side; readonly hex: HexId; readonly destroyed: boolean; readonly dice?: readonly DiceThrow[] }
  | { readonly type: "BizertaOpened"; readonly side: Side; readonly dice?: readonly DiceThrow[] }
  | { readonly type: "NoSupplyArrived"; readonly side: Side; readonly count: number }
  | { readonly type: "SupplyMoved"; readonly supplyId: string; readonly side: Side; readonly from: HexId; readonly to: HexId; readonly byRail: boolean }
  | { readonly type: "SupplyExhausted"; readonly supplyId: string; readonly side: Side; readonly hex: HexId }
  | { readonly type: "DumpCaptured"; readonly dumpId: string; readonly by: Side; readonly hex: HexId }
  | { readonly type: "PipelineDestroyed"; readonly hex: HexId; readonly side: Side }
  | { readonly type: "RommelRaid"; readonly roll: number; readonly result: "none" | "raiderLost" | "tempRating" | "permRating"; readonly raiderLost: boolean }
  | { readonly type: "AirMissionFlown"; readonly side: Side; readonly kind: AirMissionKind; readonly target: HexId; readonly planes: number; readonly targetKind?: AirTargetKind; /** Set for planes flying from an off-map base. */ readonly from?: HexId }
  | { readonly type: "Scramble"; readonly side: Side; readonly squadronId: string; readonly target: HexId | null; readonly roll: number; readonly success: boolean }
  /** At night fighters have to find the enemy before they can fight. */
  /** Planes turned back, dropped mines, met on the way, crashed; over a hex nobody sought battle. */
  | { readonly type: "MissionsAborted"; readonly side: Side; readonly hex: HexId; readonly planes: number }
  | { readonly type: "BattleDeclined"; readonly hex: HexId }
  | { readonly type: "SquadronRaised"; readonly side: Side; readonly squadronId: string; readonly hex: HexId }
  | { readonly type: "SquadronFled"; readonly side: Side; readonly squadronId: string; readonly from: HexId; readonly to: HexId }
  | { readonly type: "CapturedPlanesFly"; readonly side: Side; readonly squadronId: string; readonly planeType: string; readonly planes: number }
  | { readonly type: "MinesSwept"; readonly side: Side; readonly hex: HexId; readonly swept: number; readonly left: number }
  | { readonly type: "Intercepted"; readonly side: Side; readonly hex: HexId; readonly target: HexId }
  | { readonly type: "HarborMined"; readonly side: Side; readonly hex: HexId; readonly planes: number; readonly laid: number }
  | { readonly type: "CrashLanding"; readonly side: Side; readonly squadronId: string; readonly planes: number; readonly saved: number }
  | { readonly type: "NightSearch"; readonly hex: HexId; readonly side: Side; readonly squadronId: string; readonly found: boolean }
  | { readonly type: "AirCombat"; readonly hex: HexId; readonly lost: Readonly<Record<Side, number>>; readonly pilotsLost: Readonly<Record<Side, number>> }
  | { readonly type: "Flak"; readonly hex: HexId; readonly side: Side; readonly points: number; readonly destroyed: number; readonly aborted: number }
  | { readonly type: "AirStrike"; readonly hex: HexId; readonly side: Side; readonly targetKind: AirTargetKind; readonly strength: number; readonly roll: number; readonly result: number; readonly mission: "bomb" | "strafe" }
  | { readonly type: "AirRecon"; readonly hex: HexId; readonly side: Side; readonly roll: number; readonly revealed: number }
  | { readonly type: "PlanesInSandstorm"; readonly side: Side; readonly hex: HexId; readonly planes: number }
  | { readonly type: "AirRefit"; readonly side: Side; readonly squadronId: string; readonly roll: number; readonly refitted: number; readonly short?: string }
  | { readonly type: "ConvoyRecon"; readonly lane: number; readonly planes: number; readonly roll: number; readonly located: boolean; readonly aboard?: ConvoyMakeUp }
  | { readonly type: "ConvoyStrike"; readonly lane: number; readonly bombers: number; readonly flakDestroyed: number; readonly bombPoints: number; readonly roll: number; readonly lostPercent: number }
  | { readonly type: "SquadronMoved"; readonly side: Side; readonly squadronId: string; readonly from: HexId; readonly to: HexId }
  | { readonly type: "PlanesTransferred"; readonly side: Side; readonly from: string; readonly to: string; readonly planes: number }
  | { readonly type: "AirLift"; readonly side: Side; readonly target: HexId; readonly unitId?: string; readonly supplyId?: string; readonly supplies?: Supplies; readonly share: number }
  | { readonly type: "EmergencyFlight"; readonly side: Side; readonly squadronId: string; readonly escaped: number }
  | { readonly type: "AirReinforcements"; readonly side: Side; readonly type_: string; readonly count: number }
  | { readonly type: "SquadronWithdrawn"; readonly side: Side; readonly squadronId: string; readonly kind: string; readonly planes: number; readonly pilots: number }
  | { readonly type: "MaltaRaid"; readonly level: number; /** Called off after the throw (44.29). */ readonly cancelled?: true; /** The facilities raided. */ readonly at?: readonly string[]; readonly roll: number; readonly bombers: number; readonly fighters: number; readonly actualShare: number; readonly lost: number; readonly lostInPlay: number; readonly levelsLost: number }
  | { readonly type: "MaltaAaDiverted"; readonly elementType: string; readonly points: number; readonly total: number }
  | { readonly type: "MaltaAaLost"; readonly points: number; readonly total: number }
  | { readonly type: "MaltaRebuilt"; readonly roll: number; readonly levels: number; readonly field?: string }
  | { readonly type: "OffMapBasesRebuilt"; readonly roll: number; readonly levels: number }
  | { readonly type: "PilotsArrived"; readonly side: Side; readonly nation: string; readonly roll: number; readonly ratings: readonly number[] }
  | { readonly type: "SquadronLost"; readonly side: Side; readonly squadronId: string; readonly hex: HexId; readonly planes: number }
  | { readonly type: "WellPoisoned"; readonly hex: HexId; readonly side: Side; readonly success: boolean; readonly roll?: number }
  | { readonly type: "WellSweetened"; readonly hex: HexId; readonly side: Side; readonly success: boolean; readonly roll: number }
  | { readonly type: "DumpBlown"; readonly hex: HexId; readonly side: Side; readonly roll: number; readonly modified: number; readonly percent: number }
  | { readonly type: "Siphoned"; readonly from: string; readonly to: string; readonly fuel: number }
  | { readonly type: "DumpBuilt"; readonly side: Side; readonly hex: HexId; readonly unitId: string }
  | { readonly type: "DummyDumpBuilt"; readonly side: Side; readonly hex: HexId; readonly unitId: string }
  | { readonly type: "ConvoyMoved"; readonly convoyId: string; readonly side: Side; readonly path: readonly HexId[]; readonly cpCost: number }
  | { readonly type: "ConvoyUnloaded"; readonly convoyId: string; readonly side: Side; readonly hex: HexId; readonly supplies: Supplies }
  | { readonly type: "ConvoyBrokeDown"; readonly convoyId: string; readonly side: Side; readonly hex: HexId; readonly trucks: number }
  | { readonly type: "ConvoyCaptured"; readonly convoyId: string; readonly by: Side; readonly hex: HexId }
  | { readonly type: "TrucksLost"; readonly side: Side; readonly trucks: number; readonly percent: number }
  | { readonly type: "NavalTonnage"; readonly side: Side; readonly turn: number; readonly level: string; readonly roll: number; readonly tons: number }
  | { readonly type: "NavalConvoySailed"; readonly side: Side; readonly lane: number; readonly tons: number; readonly bombPoints: string | null; readonly roll: number | null; readonly lostPercent: number }
  | { readonly type: "ProductionPlanned"; readonly side: Side; readonly turn: number; readonly points: number; readonly tons: number }
  | { readonly type: "ProductionRolled"; readonly side: Side; readonly turn: number; readonly infantry: number; readonly trucks: Trucks | null }
  /** Points landed that have to stay where they are for now (63.47). */
  | { readonly type: "ReplacementsHeld"; readonly side: Side; readonly label: string; readonly toe: number }
  | { readonly type: "ProductionUnshipped"; readonly side: Side; readonly turn: number; readonly label: string; readonly points: number }
  | { readonly type: "TrucksArrived"; readonly side: Side; readonly hex: HexId; readonly trucks: Trucks }
  | { readonly type: "NavalConvoyCancelled"; readonly side: Side; readonly lane: number }
  | { readonly type: "ShipUnloaded"; readonly side: Side; readonly port: string; readonly supplies: Supplies; readonly fuelLost: number }
  | { readonly type: "RearDelivered"; readonly side: Side; readonly hex: HexId; readonly supplies: Supplies }
  | { readonly type: "RailCarried"; readonly side: Side; readonly from: HexId; readonly to: HexId; readonly supplies: Supplies }
  | { readonly type: "TravelOrdered"; readonly side: Side; readonly by: "rail" | "sea"; readonly from: HexId; readonly to: HexId }
  | { readonly type: "TravelFailed"; readonly side: Side; readonly by: "rail" | "sea"; readonly to: HexId; readonly reason: string }
  /** `others`: replacement points, squadrons, trucks and supply units carried. */
  | { readonly type: "Travelled"; readonly side: Side; readonly by: "rail" | "sea"; readonly from: HexId; readonly to: HexId; readonly units?: readonly string[]; readonly supplies?: Supplies; readonly others: number }
  | { readonly type: "RailRested"; readonly side: Side }
  | { readonly type: "RollingStockBrought"; readonly side: Side; readonly hex: HexId; readonly tons: number }
  | { readonly type: "RollingStockLost"; readonly side: Side; readonly tons: number }
  | { readonly type: "SupplyFlown"; readonly side: Side; readonly from: HexId; readonly to: HexId }
  | { readonly type: "WellDrawn"; readonly unitId: string; readonly side: Side; readonly hex: HexId; readonly water: number }
  | { readonly type: "WellDepleted"; readonly hex: HexId; readonly side: Side; readonly found?: boolean }
  | { readonly type: "NoWater"; readonly unitId: string; readonly stages: number }
  | { readonly type: "NoStores"; readonly unitId: string; readonly turns: number }
  | { readonly type: "HalfRations"; readonly unitId: string }
  | { readonly type: "NoPasta"; readonly unitId: string }
  | { readonly type: "SupplyAttrition"; readonly unitId: string; readonly toe: number; readonly cause: "water" | "stores" }
  | { readonly type: "Frozen"; readonly side: Side; readonly units: readonly string[] }
  | {
      readonly type: "Patrol";
      readonly side: Side;
      readonly target: HexId;
      readonly points: number;
      readonly survivalRoll: number | null;
      readonly killed: number;
      readonly captured: number;
      readonly reconRoll: number | null;
      readonly revealed: readonly { readonly unitId: string; readonly report: IntelReport }[];
      readonly objectiveRoll: number;
      readonly enemyKilled: number;
      readonly enemyCaptured: number;
      /** Truck Points lost in a hex without combat units (16.34). */
      readonly trucks?: number;
    }
  | { readonly type: "RommelAway"; readonly roll: number; readonly away: boolean }
  | { readonly type: "RommelEscaped"; readonly from: HexId; readonly to: HexId | null }
  | { readonly type: "ShipArrived"; readonly shipId: string; readonly name: string }
  /** Damage points on ships at a hex or in the home port, `by` a wreck's guns if they were not a unit's; what each ship took (30.34). */
  | { readonly type: "ShipsHit"; readonly cause: ShipHitCause; readonly hex: HexId; readonly by?: string; /** Bomb points behind it. */ readonly strength?: number; readonly points: number; readonly hits: readonly { readonly shipId: string; readonly name: string; readonly points: number; readonly sunk: boolean }[] }
  | { readonly type: "CommandosLanded"; readonly unitId: string; readonly shipId: string; readonly name: string; readonly from: HexId; readonly to: HexId; readonly cp: number }
  | { readonly type: "CommandosEmbarked"; readonly unitId: string; readonly shipId: string; readonly name: string; readonly from: HexId; readonly to: HexId }
  | { readonly type: "RaidersEscort"; readonly unitId: string; readonly raiderId: string; readonly side: Side; readonly hex: HexId; readonly on: boolean }
  | { readonly type: "RaiderSlipped"; readonly unitId: string; readonly side: Side; readonly from: HexId; readonly to: HexId }
  | { readonly type: "ShipRepaired"; readonly shipId: string; readonly name: string; readonly gun: number }
  | { readonly type: "HulkDestroyed"; readonly name: string; readonly hex: HexId }
  | { readonly type: "FleetAssigned"; readonly at: readonly { readonly shipId: string; readonly hex: HexId }[] }
  | { readonly type: "RaiderFormed"; readonly unitId: string; readonly side: Side; readonly hex: HexId }
  | { readonly type: "UnitReleased"; readonly unitId: string; readonly name: string; readonly side: Side }
  | { readonly type: "LeftMap"; readonly unitId: string; readonly name: string; readonly side: Side; readonly to: string }
  | { readonly type: "ReachedBox"; readonly unitId: string; readonly name: string; readonly side: Side; readonly at: string }
  | { readonly type: "VoluntarilyWithdrawn"; readonly unitId: string; readonly name: string; readonly side: Side }
  | { readonly type: "WithdrawnReturned"; readonly unitId: string; readonly name: string; readonly side: Side; readonly hex: HexId }
  | { readonly type: "RaiderSpotted"; readonly unitId: string; readonly side: Side; readonly hex: HexId; readonly roll: number; readonly eliminated: boolean }
  | {
      readonly type: "RaidResolved";
      readonly unitId: string;
      readonly side: Side;
      readonly target: HexId;
      /** What was raided if not a supply dump, and how much of it was destroyed: planes, levels, Truck Points. */
      readonly what?: RaidTarget;
      readonly destroyed?: number;
      /** Share of the planes a commando raid destroyed (27.93). */
      readonly percent?: number;
      /** A convoy caught on the road (27.59). */
      readonly ambush?: true;
      readonly guardRoll: number | null;
      readonly roll: number | null;
      readonly ammoLost: number;
      readonly fuelLost: number;
      readonly dummiesExposed: number;
      readonly raiderLost: boolean;
    }
  | { readonly type: "PrisonersTaken"; readonly captor: Side; readonly hex: HexId; readonly points: number }
  | { readonly type: "PrisonersMoved"; readonly captor: Side; readonly from: HexId; readonly to: HexId; readonly points: number }
  | { readonly type: "PrisonersDeparted"; readonly captor: Side; readonly hex: HexId; readonly points: number }
  | { readonly type: "PrisonersEscaped"; readonly side: Side; readonly hex: HexId; readonly points: number }
  /** Escapees who found no water (28.24). */
  | { readonly type: "EscapeesDied"; readonly side: Side; readonly hex: HexId; readonly points: number }
  | { readonly type: "EscapeesHome"; readonly side: Side; readonly hex: HexId; readonly points: number }
  | { readonly type: "BattleGroupFormed"; readonly side: Side; readonly unitId: string; readonly name: string; readonly hex: HexId; readonly members: readonly string[] }
  | { readonly type: "BattleGroupDissolved"; readonly side: Side; readonly unitId: string; readonly name: string }
  | { readonly type: "ConstructionStarted"; readonly side: Side; readonly hex: HexId; readonly kind: ProjectKind; readonly units: readonly string[] }
  | { readonly type: "ConstructionHalted"; readonly side: Side; readonly hex: HexId; readonly kind: ProjectKind; readonly abandoned: boolean }
  | { readonly type: "ConstructionDone"; readonly side: Side; readonly hex: HexId; readonly kind: ProjectKind; readonly level?: number; readonly hexes?: readonly HexId[] }
  | { readonly type: "FacilityClosed"; readonly hex: HexId; readonly side: Side | null }
  | { readonly type: "FacilityDestroyed"; readonly hex: HexId; readonly side: Side }
  | { readonly type: "TrucksInMinefield"; readonly side: Side; readonly what: string; readonly hex: HexId; readonly dummy: boolean; readonly lost: boolean }
  | { readonly type: "MinefieldEntered"; readonly unitId: string; readonly hex: HexId; readonly dummy: boolean; readonly losses: number }
  | { readonly type: "MinefieldCleared"; readonly hex: HexId; readonly side: Side; readonly by: Side }
  | { readonly type: "Trained"; readonly unitId: string; readonly morale: number }
  | { readonly type: "ReplacementsArrived"; readonly id: string; readonly side: Side; readonly hex: HexId; readonly elementType: string; readonly toe: number }
  /** Transport that went with withdrawn units: trucks, or motorization points as medium ones; `short` if there was not enough. */
  | { readonly type: "TransportLeft"; readonly side: Side; readonly trucks: Trucks; readonly short: number }
  | { readonly type: "Withdrawn"; readonly unitId: string; readonly name: string; readonly side: Side; readonly eliminated: boolean }
  | { readonly type: "UnitChanged"; readonly side: Side; readonly unitId: string; readonly was: string; readonly name: string; readonly disbanded: boolean }
  | { readonly type: "Detached"; readonly unitId: string; readonly from: string; readonly cp: number }
  | { readonly type: "Attached"; readonly unitId: string; readonly to: string; readonly cp: number }
  | { readonly type: "SetupDone"; readonly side: Side }
  | { readonly type: "StartFortsPlaced"; readonly side: Side; readonly hexes: readonly HexId[]; readonly level: number }
  | { readonly type: "Assigned"; readonly unitId: string; readonly name: string; readonly to: string; readonly from: string | null }
  | { readonly type: "MakeUpShrank"; readonly unitId: string; readonly excess: number }
  | { readonly type: "Unassigned"; readonly unitId: string; readonly name: string; readonly from: string }
  | { readonly type: "ReserveSet"; readonly unitId: string; readonly reserve: 0 | 1 | 2 }
  | { readonly type: "ReserveReleased"; readonly unitId: string; readonly from: 1 | 2 }
  | {
      readonly type: "Barrage";
      readonly side: Side;
      readonly target: HexId;
      readonly strength: number;
      readonly roll: number;
      readonly result: string;
      readonly losses: readonly LossRecord[];
      /** The class of the battalion fired at (12.24). */
      readonly aimedAt?: BarrageTarget;
      /** The unit it belongs to, if it was pinned (12.44). */
      readonly pinned?: readonly string[];
      /** Truck points the unit lost (12.46). */
      readonly trucks?: number;
      /** Fired by this warship (30.2). */
      readonly ship?: string;
    }
  /** Guns or a warship fired at a place (12.5). */
  | { readonly type: "SiteShelled"; readonly side: Side; readonly hex: HexId; readonly site: SiteKind; readonly strength: number; readonly roll: number; readonly result: number; readonly ship?: string }
  | { readonly type: "RetreatedBeforeAssault"; readonly unitId: string; readonly from: HexId; readonly to: HexId }
  | {
      readonly type: "AntiArmor";
      readonly side: Side;
      readonly target: HexId;
      readonly strength: number;
      readonly roll: number;
      readonly damage: number;
      readonly losses: readonly LossRecord[];
    }
  | {
      readonly type: "CloseAssault";
      readonly attacker: Side;
      readonly target: HexId;
      /** A second hex attacked at the same time (15.24). */
      readonly also?: HexId;
      readonly differential: number;
      readonly column: number;
      readonly probe: boolean;
      readonly attackerRoll: number;
      readonly defenderRoll: number;
      readonly attackerLossPct: number;
      readonly defenderLossPct: number;
      readonly attackerLosses: readonly LossRecord[];
      readonly defenderLosses: readonly LossRecord[];
      readonly prisoners: Readonly<Record<Side, number>>;
      readonly retreat: number;
      readonly engaged: boolean;
      /** All defenders were pinned, and the hex was given up without a fight (15.29). */
      readonly undefended?: boolean;
      readonly surrendered: readonly string[];
    }
  | { readonly type: "Retreated"; readonly unitId: string; readonly from: HexId; readonly to: HexId; readonly extraLossPct: number }
  | { readonly type: "ZocFallback"; readonly unitId: string; readonly from: HexId; readonly to: HexId }
  | { readonly type: "UnitEliminated"; readonly unitId: string; readonly name: string; readonly side: Side; readonly reason: string }
  | { readonly type: "BattalionsLost"; readonly unitId: string; readonly side: Side; readonly hex: HexId; readonly names: readonly string[]; readonly reason: string }
  | { readonly type: "UnitRebuilt"; readonly unitId: string; readonly name: string; readonly side: Side; readonly hex: HexId; readonly toe: number }
  | { readonly type: "HeadquartersLeft"; readonly unitId: string; readonly name: string; readonly side: Side; readonly hex: HexId; readonly reason: string }
  /** Vehicles on their way to a unit as replacement points. */
  | { readonly type: "ReplacementsBrokeDown"; readonly id: string; readonly side: Side; readonly hex: HexId; readonly elementType: string; readonly toe: number }
  | { readonly type: "BreakdownCheck"; readonly unitId: string; readonly points: number; readonly shift: number; readonly roll: number; readonly percent: number; readonly toeLost: number; /** The unit's own Truck Points. */ readonly trucks?: true }
  | { readonly type: "OnFoot"; readonly unitId: string; readonly side: Side; readonly hex: HexId }
  | { readonly type: "VehiclesAbandoned"; readonly side: Side; readonly unitId: string; readonly hex: HexId; readonly toe: number; readonly trucks: number }
  | { readonly type: "VehiclesRecovered"; readonly side: Side; readonly unitId: string; readonly hex: HexId; readonly toe: number; readonly elementType: string }
  | { readonly type: "WreckCaptured"; readonly wreckId: string; readonly by: Side; readonly from: HexId; readonly to: HexId; readonly toe: number; readonly destroyed: boolean }
  | { readonly type: "WreckTowed"; readonly wreckId: string; readonly side: Side; readonly from: HexId; readonly to: HexId; readonly toe: number }
  | {
      readonly type: "RepairAttempt";
      readonly side: Side;
      readonly hex: HexId;
      readonly elementType: string;
      readonly where: "field" | "temporary" | "major";
      readonly destroyed: boolean;
      readonly roll: number;
      readonly attempted: number;
      readonly repaired: number;
      readonly junked: number;
    }
  | { readonly type: "WeaponsCaptured"; readonly side: Side; readonly hex: HexId; readonly items: readonly { readonly type: string; readonly toe: number }[] }
  /** First line trucks attached or detached; null: a convoy. */
  | { readonly type: "TrucksShifted"; readonly side: Side; readonly hex: HexId; readonly trucks: Trucks; readonly from: string | null; readonly to: string | null }
  | { readonly type: "TrucksCaptured"; readonly side: Side; readonly hex: HexId; readonly trucks: number }
  /** Units about to give themselves up destroyed some of their weapons and trucks (17.56). */
  | { readonly type: "EquipmentWrecked"; readonly side: Side; readonly hex: HexId; readonly weapons: number; readonly trucks: number }
  /** Captured vehicles were destroyed on the spot (14.52). */
  | { readonly type: "WreckDestroyed"; readonly by: Side; readonly hex: HexId; readonly elementType: string; readonly toe: number }
  | { readonly type: "ReserveSent"; readonly side: Side; readonly unitId: string; readonly elementType: string; readonly toe: number }
  | { readonly type: "UpgradeSent"; readonly side: Side; readonly unitId: string; readonly memberId: string | null; readonly elementType: string; readonly toe: number }
  | { readonly type: "UnitUpgraded"; readonly side: Side; readonly unitId: string; readonly memberId: string | null; readonly elementType: string; readonly toe: number }
  | { readonly type: "RefitStarted"; readonly side: Side; readonly unitId: string; readonly memberId: string | null; readonly elementType: string; readonly toe: number }
  /** `toe` is 0 when it was broken off. */
  | { readonly type: "RefitEnded"; readonly side: Side; readonly unitId: string; readonly memberId: string | null; readonly elementType: string; readonly toe: number }
  | { readonly type: "AntiTankAdded"; readonly side: Side; readonly unitId: string; readonly memberId: string | null; readonly elementType: string; readonly toe: number }
  | { readonly type: "ReplacementsMoved"; readonly id: string; readonly side: Side; readonly from: HexId; readonly to: HexId }
  | { readonly type: "ReplacementsAbsorbed"; readonly id: string; readonly unitId: string; readonly elementType: string; readonly toe: number }
  | { readonly type: "ReplacementsLost"; readonly id: string; readonly side: Side; readonly hex: HexId; readonly toe: number }
  | { readonly type: "UnitArrived"; readonly unitId: string; readonly name: string; readonly side: Side; readonly hex: HexId }
  | { readonly type: "ControlChanged"; readonly hex: HexId; readonly side: Side }
  | { readonly type: "GameEnded"; readonly result: VictoryResult };
