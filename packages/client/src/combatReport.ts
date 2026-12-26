/**
 * The after-combat report: what a battle came to, for whom, at what price
 * and why. It is worked out once, when the battle is over, from the player's
 * own view and the events the player saw, and kept in the war diary as plain
 * text and numbers, so opening it later shows the same report.
 *
 * Of the enemy it holds what the game reports anyway: which units took part,
 * which are gone or fell back, and the percentage or points lost. How those
 * fall on single units, and the enemy's cohesion, morale and ammunition, are
 * left out and named as unknown.
 */
import type { CombatOrders, DiceThrow, GameContent, GameEvent, GameState, HexId, Side, Unit } from "@desert/engine";
import { assaultGround, barrageTargets, combatToe, hexDistance, isCombatUnit, mapIndex, otherSide } from "@desert/engine";
import { describe, hexName, SIDE_NAMES } from "./describe";

export interface FightRecord {
  /** The player's view just before the battles. */
  readonly before: GameState;
  readonly orders: readonly CombatOrders[];
  readonly events: readonly GameEvent[];
}

export interface ReportRow {
  readonly name: string;
  /** Strength before and after in TOE points; the player's own units only. */
  readonly toe?: readonly [number, number];
  /** Before and after, or why it cannot be told here. */
  readonly cohesion?: readonly [number, number] | string;
  readonly ammo?: number;
  readonly fate: readonly string[];
}

/** One result the dice decided. `rolls` are the rolls behind it, for whatever shows them. */
export interface ReportResult {
  readonly text: string;
  readonly rolls: readonly { readonly side: Side; readonly roll: number }[];
  /** The full record of the throws, for the die marker. */
  readonly dice?: readonly DiceThrow[];
}

export interface CombatReport {
  readonly id: number;
  readonly turn: number;
  readonly stage: number;
  readonly hex: HexId;
  readonly attacker: Side;
  /** What the two sides did, where nobody attacked: first the one named attacker. */
  readonly roles?: readonly [string, string];
  readonly verdict: string;
  /** How it went for the player. */
  readonly tone: "good" | "bad" | "even";
  readonly reasons: readonly string[];
  readonly results: readonly ReportResult[];
  readonly rows: Readonly<Record<Side, readonly ReportRow[]>>;
  /** What is known of the enemy's losses in points. */
  readonly enemyLosses: string;
}

/** The hex an event belongs to; null for one that belongs to the battle before it. */
function battleHex(e: GameEvent): HexId | null {
  switch (e.type) {
    case "Barrage":
    case "AntiArmor":
    case "CloseAssault":
      return e.target;
    case "RetreatedBeforeAssault":
    case "Retreated":
    case "ZocFallback":
      return e.from;
    case "AmmoShort":
    case "AmmoSpent":
      return e.hex ?? null;
    default:
      return null;
  }
}

export interface Battle {
  readonly hex: HexId;
  readonly events: readonly GameEvent[];
}

/** Events in order, gathered by the hex fought over. */
export function battlesOf(events: readonly GameEvent[]): Battle[] {
  const out = new Map<HexId, GameEvent[]>();
  let last = events.map(battleHex).find((h) => h !== null) ?? "";
  for (const e of events) {
    last = battleHex(e) ?? last;
    out.set(last, [...(out.get(last) ?? []), e]);
  }
  return [...out].map(([hex, list]) => ({ hex, events: list }));
}

export const rollsOf = (e: GameEvent): { side: Side; roll: number }[] =>
  e.type === "Barrage" || e.type === "AntiArmor"
    ? [{ side: e.side, roll: e.roll }]
    : e.type === "CloseAssault" && e.attackerRoll > 0
      ? [{ side: e.attacker, roll: e.attackerRoll }, { side: otherSide(e.attacker), roll: e.defenderRoll }]
      : [];

export interface Cast {
  readonly attacker: Side;
  readonly attackers: readonly Unit[];
  readonly defenders: readonly Unit[];
  /** Names of ships that bombarded. */
  readonly ships: readonly string[];
  /** Nobody attacked: units next to an unattacked enemy had to give way. */
  readonly gaveWay: boolean;
}

/** Who stands on which side of a battle. */
export function castOf(content: GameContent, { before, orders }: FightRecord, { hex, events }: Battle, human: Side): Cast {
  const struck = events.flatMap((e) => (e.type === "CloseAssault" ? [e.attacker] : e.type === "Barrage" ? [e.side] : []))[0];
  const yielding = events.flatMap((e) => (e.type === "ZocFallback" ? [before.units[e.unitId]?.side ?? human] : []))[0];
  const fought = events.some((e) => e.type === "Barrage" || e.type === "AntiArmor" || e.type === "CloseAssault" || e.type === "RetreatedBeforeAssault");
  const gaveWay = !fought && yielding !== undefined;
  const attacker = struck ?? (gaveWay ? otherSide(yielding!) : (orders[0]?.side ?? before.clock.activeSide));
  const all = Object.values(before.units).filter((u) => !u.raider);
  const ordered = new Set(orders.flatMap((o) => (o.side === attacker ? [...o.assaults, ...o.barrages].filter((a) => a.target === hex).flatMap((a) => a.units) : [])));
  const ships = [...new Set(events.flatMap((e) => (e.type === "Barrage" && e.ship ? [e.ship] : [])))];
  return {
    attacker,
    attackers: all.filter((u) => u.side === attacker && (ordered.size > 0 || ships.length > 0 ? ordered.has(u.id) : u.hex !== hex && isCombatUnit(content, u) && hexDistance(u.hex, hex) === 1)),
    defenders: all.filter((u) => u.hex === hex && u.side !== attacker),
    ships: ships.map((id) => before.ships.find((s) => s.id === id)?.name ?? id),
    gaveWay,
  };
}

const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`).replace("-", "\u2212");
const listed = (names: readonly string[]) => (names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

/**
 * Reports on every battle of one combat segment. `after` is the player's view
 * right after it, or null when more than the combat happened in between, so
 * that cohesion cannot be put down to it. `calledOff`: hexes whose assault did
 * not take place after all.
 */
export function reportsOf(content: GameContent, record: FightRecord, after: GameState | null, human: Side, calledOff: readonly HexId[], firstId: number): CombatReport[] {
  const { before } = record;
  const battles = battlesOf(record.events);
  for (const hex of calledOff) if (!battles.some((b) => b.hex === hex)) battles.push({ hex, events: [] });
  // Cohesion is compared over the whole segment, so a unit in two battles shows it once:
  // in the last it assaulted or was assaulted in, otherwise in the last. Fire alone hardly ever changes it.
  const lastBattle = new Map<string, number>();
  const cohesionIn = new Map<string, number>();
  // A unit lost in one battle is not there for the next.
  const dead = new Set<string>();
  const casts = battles.map((b) => {
    const cast = castOf(content, record, b, human);
    const there = (u: Unit) => !dead.has(u.id);
    const now = { ...cast, attackers: cast.attackers.filter(there), defenders: cast.defenders.filter(there) };
    for (const e of b.events) if (e.type === "UnitEliminated") dead.add(e.unitId);
    return now;
  });
  casts.forEach((c, i) => {
    const assault = battles[i]!.events.some((e) => e.type === "CloseAssault");
    for (const u of [...c.attackers, ...c.defenders]) {
      lastBattle.set(u.id, i);
      const shown = cohesionIn.get(u.id);
      if (assault || shown === undefined || !battles[shown]!.events.some((e) => e.type === "CloseAssault")) cohesionIn.set(u.id, i);
    }
  });
  // Losses in one battle leave less for the next.
  const strength = new Map<string, number>();
  const names = { ...before, units: { ...(after?.units ?? {}), ...before.units } };

  // The pin itself is lifted when the combat ends; the unit keeps a note of it for the Stage.
  const wasPinned = (u: Unit) =>
    !!after?.units[u.id]?.pinnedThisStage && (!u.pinnedThisStage || record.events.some((e) => e.type === "Barrage" && !!e.pinned?.includes(u.id)));

  /** Each barrage pins one battalion at most, so a formation is often pinned only in part. Guns never are. */
  const pinText = (u: Unit) => {
    const hits = record.events.filter((e) => e.type === "Barrage" && !!e.pinned?.includes(u.id)).length;
    const at = barrageTargets(content, { ...before, units: { [u.id]: u } }, u.hex, otherSide(u.side));
    const can = at.infantry + at.armor;
    return hits > 0 && hits < can ? `${hits} of its battalions pinned`.replace("1 of its battalions", "one of its battalions") : "pinned";
  };
  /** A camp of new prisoners takes a guard from the infantry that made them. */
  const guardsFrom = (u: Unit) => Object.values(after?.units ?? {}).some((g) => !before.units[g.id] && g.side === u.side && g.name === `Prisoner guards (${u.short})`);

  return battles.map((battle, index) => {
    const { hex, events } = battle;
    const cast = casts[index]!;
    const { attacker } = cast;
    const defender = otherSide(attacker);
    const enemy = otherSide(human);
    const off = calledOff.includes(hex);
    const assault = events.flatMap((e) => (e.type === "CloseAssault" ? [e] : [])).at(-1);
    const place = hexName(content, hex);

    const lost = new Map<string, number>();
    const ammo = new Map<string, number>();
    const fate = new Map<string, string[]>();
    const gone = new Set<string>();
    const left = new Set<string>();
    const say = (id: string, text: string) => {
      if (!fate.get(id)?.includes(text)) fate.set(id, [...(fate.get(id) ?? []), text]);
    };
    const surrendered = new Set(events.flatMap((e) => (e.type === "CloseAssault" ? e.surrendered : [])));
    for (const e of events) {
      const losses = e.type === "Barrage" || e.type === "AntiArmor" ? e.losses : e.type === "CloseAssault" ? [...e.attackerLosses, ...e.defenderLosses] : [];
      for (const l of losses) lost.set(l.unitId, (lost.get(l.unitId) ?? 0) + l.toe);
      if (e.type === "AmmoSpent") ammo.set(e.unitId, (ammo.get(e.unitId) ?? 0) + e.ammo);
      if (e.type === "AmmoShort") say(e.unitId, e.share ? "short of ammunition" : "out of ammunition");
      if (e.type === "UnitEliminated") {
        gone.add(e.unitId);
        say(e.unitId, surrendered.has(e.unitId) || e.reason.startsWith("surrendered") ? "surrendered" : "destroyed");
      }
      if (e.type === "HeadquartersLeft") say(e.unitId, "lost all its troops, only the headquarters is left");
      // The enemy keeps its lost battalions to itself (3.61).
      if (e.type === "BattalionsLost" && e.side === human) say(e.unitId, e.names.length === 1 ? "lost one of its units for good" : `lost ${e.names.length} of its units for good`);
      if (e.type === "RetreatedBeforeAssault") say(e.unitId, `fell back to ${hexName(content, e.to)} before the assault`);
      if (e.type === "Retreated") say(e.unitId, e.to === e.from ? `had no hex to retreat to${e.extraLossPct ? `, losing ${e.extraLossPct}% more` : ""}` : `retreated to ${hexName(content, e.to)}${e.extraLossPct ? `, losing ${e.extraLossPct}% more` : ""}`);
      if (e.type === "ZocFallback") say(e.unitId, e.to === e.from ? "had to give way, but had nowhere to go" : `gave way to ${hexName(content, e.to)}`);
      if ((e.type === "RetreatedBeforeAssault" || e.type === "Retreated" || e.type === "ZocFallback") && e.to !== e.from) left.add(e.unitId);
    }

    // All who could still fight retreat together: one that is only left in the hex does not hold it.
    const retreated = new Set(events.flatMap((e) => (e.type === "Retreated" ? [e.unitId] : [])));
    const behind = new Set(retreated.size > 0 ? cast.defenders.filter((u) => !retreated.has(u.id) && !gone.has(u.id) && !left.has(u.id)).map((u) => u.id) : []);
    for (const id of behind) say(id, "left behind, unable to fight");

    const row = (u: Unit): ReportRow => {
      const said = fate.get(u.id) ?? [];
      if (u.side !== human) return { name: u.name, fate: said };
      const had = strength.get(u.id) ?? combatToe(content, u);
      const now = after?.units[u.id];
      // The unit itself knows best: a retreat can cost more, or break down vehicles.
      const has = gone.has(u.id) ? 0 : now && lastBattle.get(u.id) === index ? combatToe(content, now) : Math.max(0, had - (lost.get(u.id) ?? 0));
      strength.set(u.id, has);
      if (wasPinned(u)) said.push(pinText(u));
      if (has > 0 && has < had - (lost.get(u.id) ?? 0) && guardsFrom(u)) said.push("left a guard with the prisoners");
      if (has === 0 && had > 0 && !gone.has(u.id)) said.push("nothing left to fight with");
      return {
        name: u.name,
        toe: [had, has],
        ...(gone.has(u.id) ? {} : { cohesion: !after ? "the Stage ended" : cohesionIn.get(u.id) !== index || !now ? "see its other battle" : ([u.cohesion, now.cohesion] as const) }),
        ...(ammo.has(u.id) ? { ammo: ammo.get(u.id)! } : {}),
        fate: said,
      };
    };
    const attackers = [...cast.attackers.map(row), ...cast.ships.map((name) => ({ name, fate: ["bombarded from the sea"] }))];
    const defenders = cast.defenders.map(row);
    const rows = { [attacker]: attackers, [defender]: defenders } as Record<Side, ReportRow[]>;

    // ------------------------------------------------ who came out on top
    const standing = cast.defenders.some((u) => !gone.has(u.id) && !left.has(u.id) && !behind.has(u.id));
    const beaten = cast.attackers.length > 0 && cast.attackers.every((u) => gone.has(u.id));
    // Guns of the side whose turn it is not have fired at the troops about to attack them.
    const answering = !assault && !off && !cast.gaveWay && attacker !== before.clock.activeSide;
    const yielded = answering && !standing && events.some((e) => e.type === "ZocFallback" && e.to !== e.from);
    let verdict: string;
    let winner: Side | null = null;
    if (yielded) {
      verdict = `${SIDE_NAMES[defender]} troops at ${place} had to fall back after their turn to fight`;
      winner = attacker;
    } else if (answering) verdict = `${SIDE_NAMES[attacker]} guns answered at ${place}`;
    else if (cast.gaveWay) {
      verdict = `${SIDE_NAMES[defender]} troops gave way at ${place}`;
      winner = attacker;
    } else if (assault && !standing) {
      const all = cast.defenders.length > 0 && cast.defenders.every((u) => gone.has(u.id));
      verdict = `${SIDE_NAMES[attacker]} victory: the defenders of ${place} ${all ? "are gone" : "were driven out"}`;
      winner = attacker;
    } else if (assault) {
      verdict = beaten ? `${SIDE_NAMES[defender]} victory: ${place} held, the attackers are gone` : `${SIDE_NAMES[defender]} troops hold ${place}`;
      winner = defender;
    } else if (off) verdict = `The assault on ${place} did not take place`;
    else if (!standing && cast.defenders.length > 0) {
      verdict = `${SIDE_NAMES[defender]} troops left ${place} without a fight`;
      winner = attacker;
    } else verdict = `Barrage on ${place}, no assault`;

    // -------------------------------------------------------------- why
    const reasons: string[] = [];
    const own = [...cast.attackers, ...cast.defenders].filter((u) => u.side === human);
    if (yielded) reasons.push("They stood next to an enemy they had not attacked in earnest, so they had to give way and lost cohesion.");
    if (cast.gaveWay) reasons.push(`They stood next to an enemy that was not attacked, so they had to fall back and lose cohesion.`);
    if (assault && assault.attackerRoll > 0) {
      const taking = cast.attackers.filter((u) => hexDistance(u.hex, hex) === 1);
      const ground = assaultGround(content, before, taking.map((u) => u.hex), hex);
      const terrain = mapIndex(content).hexes.get(hex)?.terrain.name ?? "Terrain";
      reasons.push(`Differential ${signed(assault.differential)}: the higher it is, the better for the ${SIDE_NAMES[attacker]} attack.`);
      if (ground.terrain) reasons.push(`${terrain}: ${signed(ground.terrain)}.`);
      if (ground.works) reasons.push(`Fortification: ${signed(ground.works)}.`);
      if (ground.hexside) reasons.push(`Attacking across the hexside: ${signed(ground.hexside)}.`);
      const rest = assault.differential - ground.terrain - ground.works - ground.hexside;
      const parts = "The parts would give away the enemy's strength.";
      if (rest === assault.differential) reasons.push(`It comes from strength, unit size, morale and the like. ${parts}`);
      else reasons.push(`Strength, unit size, morale and everything else together: ${signed(rest)}. ${parts}`);
    }
    if (assault?.undefended) reasons.push("The barrage had pinned every defender, so nobody was left to hold the hex: they fell back in disorder.");
    if (assault?.probe) reasons.push("It was only a probe, with half the assault strength.");
    if (assault && assault.attackerRoll === 0 && assault.surrendered.length === 0 && assault.engaged) reasons.push("Morale broke on both sides, so there was no assault.");
    // Units that gave up: of the player's own it is known why, of the enemy's only the two things it can be.
    const gaveUp = new Map<string, string[]>();
    for (const e of events) {
      if (e.type !== "UnitEliminated" || !e.reason.startsWith("surrendered")) continue;
      const why =
        e.reason !== "surrendered when assaulted" ? "Morale broke, and these units surrendered"
        : e.side !== human ? "Surrendered when assaulted, for lack of ammunition or because they were worn out"
        : fate.get(e.unitId)?.includes("out of ammunition") ? "Surrendered when assaulted, for lack of ammunition"
        : "Surrendered when assaulted, because they were worn out";
      gaveUp.set(why, [...(gaveUp.get(why) ?? []), e.name]);
    }
    for (const [why, who] of gaveUp) reasons.push(`${why}: ${listed(who)}.`);
    const dry = own.filter((u) => u.side === attacker && (fate.get(u.id) ?? []).includes("out of ammunition")).map((u) => u.name);
    if (dry.length > 0) reasons.push(`${listed(dry)} had too little ammunition for everything ordered.`);
    const pinned = own.filter((u) => u.side === attacker && !assault && !answering && wasPinned(u)).map((u) => u.name);
    if (pinned.length > 0) reasons.push(`${listed(pinned)} ${pinned.length === 1 ? "was" : "were"} pinned by fire, in whole or in part, and no assault followed.`);
    if (off && dry.length + pinned.length === 0) reasons.push("The attackers were pinned or had no ammunition.");
    if (assault?.engaged) reasons.push("Both sides are now engaged: locked together in the fight.");

    // --------------------------------------------------- the enemy's price
    const points = events.reduce((n, e) => n + (e.type === "Barrage" && e.side === human && /^\d+$/.test(e.result) ? Number(e.result) : 0), 0);
    const percent = assault && assault.attackerRoll > 0 ? (attacker === human ? assault.defenderLossPct : assault.attackerLossPct) : null;
    const known = [
      ...(points > 0 ? [`${points} TOE from the barrage`] : []),
      ...(percent !== null ? [`${percent}% in the assault`] : []),
    ];

    return {
      id: firstId + index,
      turn: before.clock.turn,
      stage: before.clock.stage,
      hex,
      attacker,
      ...(cast.gaveWay ? { roles: ["next to them", "giving way"] as const } : answering ? { roles: ["firing", "under fire"] as const } : {}),
      verdict,
      tone: winner === null ? "even" : winner === human ? "good" : "bad",
      reasons,
      results: events.flatMap((e) => {
        const rolls = rollsOf(e);
        // An assault that morale ended before it began has dice too, though no assault rolls.
        const text = rolls.length > 0 || e.dice?.length ? describe(e, names, content, human) : null;
        return text ? [{ text, rolls, ...(e.dice?.length ? { dice: e.dice } : {}) }] : [];
      }),
      rows,
      enemyLosses: rows[enemy].length === 0 ? "" : `${known.length > 0 ? `Reported losses: ${known.join(", ")}. ` : ""}Strength, cohesion and ammunition of enemy units are not known.`,
    };
  });
}

/** Which report tells of an event, for as long as the page is open. */
const byEvent = new WeakMap<GameEvent, number>();

/** Remembers the report under the event of its battle that says most. */
export function linkReports(reports: readonly CombatReport[], events: readonly GameEvent[]) {
  for (const b of battlesOf(events)) {
    const r = reports.find((x) => x.hex === b.hex);
    const main = b.events.find((e) => e.type === "CloseAssault") ?? b.events.find((e) => e.type === "Barrage" || e.type === "RetreatedBeforeAssault" || e.type === "ZocFallback");
    if (r && main) byEvent.set(main, r.id);
  }
}

export const reportIdOf = (e: GameEvent): number | undefined => byEvent.get(e);
