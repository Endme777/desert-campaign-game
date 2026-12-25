/**
 * The dice in words: what was thrown, what was added, what it had to be and
 * what came of it. Throws of the enemy that would give away something the
 * player cannot know are only said to have been made.
 */
import type { DiceThrow, ModKind, Side, ThrowKind } from "@desert/engine";
import { throwTotal } from "@desert/engine";
import { SIDE_NAMES } from "./describe";

const MODS: Record<ModKind, string> = {
  rating: "initiative rating",
  recce: "patrol of reconnaissance troops only",
  effort: "extra effort",
  strongUnit: "strong division",
  weakUnit: "small unit",
  city: "major city",
  smallDump: "small dump",
  bigDump: "very large dump",
  justTaken: "dump just captured",
  noEnemyNear: "no enemy near",
  temporary: "makeshift workshop",
  squad: "tank squadron in the hex",
  nightFighter: "night fighters",
  night: "night raid",
  planes: "number of planes",
  nation: "air force's ground crews",
  menAboard: "men in the trucks",
  otherGroundUnit: "worked on by another squadron's ground unit",
  fewHands: "too few troops for the job",
  campaign: "campaign game",
};

const TITLES: Record<ThrowKind, string> = {
  initiative: "Initiative",
  germany: "Rommel called to Germany?",
  rommelRaid: "Raid on Rommel",
  weather: "Weather",
  stormSections: "Where the storm is",
  supplyArrivals: "New supply units",
  blowSupply: "Destroying a supply unit",
  bizerta: "May the convoys use Bizerta?",
  barrage: "Barrage",
  antiArmor: "Anti-armor fire",
  morale: "Morale",
  assaultAttacker: "Assault: the attacker",
  assaultDefender: "Assault: the defender",
  prisoners: "Prisoners among the losses",
  wreckGuns: "Destroying tanks and guns",
  wreckTrucks: "Destroying trucks",
  breakdown: "Breakdown",
  mines: "Mines",
  poison: "Poisoning the well",
  sweeten: "Cleaning the well",
  demolition: "Blowing up the dump",
  wellDraw: "Water from the well",
  wellDry: "Does the well run dry?",
  patrolSurvival: "Patrol: getting back",
  patrolRecon: "Patrol: what it finds",
  patrolObjective: "Patrol: harm to the enemy",
  infantry: "Infantry replacements",
  trucks: "New trucks",
  spot: "Spotting the raiders",
  raidGuards: "Past the guards",
  raidDump: "Attack on the supplies",
  raidTarget: "The raid",
  planeRaid: "Raid on the planes",
  repair: "Repair",
  repairDestroyed: "Rebuilding destroyed tanks",
  repairTrucks: "Truck repair in the field",
  tonnage: "Shipping for the week",
  laneBombing: "Bombs on the convoy",
  convoySearch: "Finding the convoy",
  convoyBombing: "Bombs on the convoy",
  nightSearch: "Finding the enemy at night",
  airFire: "Planes firing",
  pilot: "Fighters shot down",
  flakShot: "Flak: planes shot down",
  flakTurned: "Flak: planes turned back",
  airStrike: "Air attack",
  siteFire: "Fire at a target on the ground",
  planesHit: "Planes hit on the ground",
  strafedPlane: "Can the hit planes be mended?",
  airRecon: "Air reconnaissance",
  refit: "Getting planes ready",
  refitPlane: "Getting planes ready",
  scramble: "Scramble",
  escape: "Planes getting away",
  pilots: "New pilots",
  maltaRaid: "Planes for the raid on Malta",
  maltaRebuild: "Repairs at bases off the map",
  harborColumn: "Strength of the attack on the harbor",
  harborAttack: "Damage to the ships",
  shoreFire: "Guns ashore against ships",
  chariots: "The frogmen at Alexandria",
  chariotDamage: "Damage by the charges",
  harborMines: "Mines dropped in the harbor",
  sweepMines: "Clearing the mines",
  crashLanding: "Crash landing",
  tanksHit: "Armor pierced",
};

/** Throws the other side makes out of the player's sight, and why the result is not shown. */
const SECRET: Partial<Record<ThrowKind, string>> = {
  morale: "it would show the state of their troops",
  patrolRecon: "you do not learn what they found out",
  pilot: "you do not learn what became of their pilots",
  strafedPlane: "it would show how many planes they have there",
  escape: "it would show how many planes they had there",
  mines: "it would show how many of their units drove in",
};

const s = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const signed = (n: number) => (n > 0 ? `+${n}` : `\u2212${-n}`);

const WORDS: Record<string, string> = { normal: "normal weather", hot: "hot weather", sandstorm: "a sandstorm", rainstorm: "a rainstorm" };

/** What came of a throw. */
function outcome(t: DiceThrow): string {
  const n = typeof t.got === "number" ? t.got : 0;
  const sum = t.dice.reduce((a, b) => a + b, 0);
  const yes = t.got === true;
  switch (t.kind) {
    case "initiative":
      return `a total of ${n}; the higher total takes the initiative, a tie is rolled again`;
    case "germany":
      return yes ? "he leaves Africa for this Game-Turn" : "he stays in Africa";
    case "rommelRaid":
      return t.got === "permRating" ? "Rommel is out of the war" : t.got === "tempRating" ? "Rommel is wounded" : t.got === "raiderLost" ? "Rommel escapes, and guards in the hex would catch the raiders" : "Rommel escapes";
    case "weather":
      return WORDS[String(t.got)] ?? String(t.got);
    case "stormSections":
      return t.got === "" ? "no map section" : `map section${String(t.got).includes(",") ? "s" : ""} ${t.got}`;
    case "blowSupply":
      return n > 0 ? "it is destroyed" : "it survives";
    case "bizerta":
      return "the port opens to the Axis";
    case "supplyArrivals":
      return n === 0 ? "none" : s(n, "supply unit");
    case "barrage":
      return t.got === "none" ? "no effect" : t.got === "pinned" ? "the target is pinned" : `${s(Number(t.got), "TOE point")} lost`;
    case "antiArmor":
      return n === 0 ? "no damage" : `${s(n, "point")} of damage to armor`;
    case "morale":
      return t.got === "S" ? "they break and give up" : n === 0 ? "morale stays as it is" : `morale ${signed(n)} for this assault`;
    case "assaultAttacker":
      return `loses ${n}%; the two dice added up (${sum}) say whether it is held in place and whether men are captured`;
    case "assaultDefender":
      return `loses ${n}%; the two dice added up (${sum}) say whether it must retreat and whether men are captured`;
    case "prisoners":
      return `${n}% of the losses are taken prisoner`;
    case "wreckGuns":
      return n === 0 ? "none destroyed" : `${s(n, "tank or gun point")} destroyed`;
    case "wreckTrucks":
      return n === 0 ? "none destroyed" : `${s(n, "Truck Point")} destroyed`;
    case "breakdown":
      return n === 0 ? "nothing breaks down" : `${n}% of the vehicles break down`;
    case "mines":
      return yes ? "a point is lost" : "safe";
    case "poison":
    case "sweeten":
      return yes ? "it works" : "it fails";
    case "demolition":
      return `${n}% of the dump destroyed`;
    case "wellDraw":
      return n === 0 ? "no water" : `${n} water`;
    case "wellDry":
      return yes ? "it is dry until the next rain" : "it still gives water";
    case "patrolSurvival":
      return n === 0 ? "all return" : `${s(n, "point")} lost`;
    case "patrolRecon":
      return t.got === "all" ? "every unit in the hex" : n === 0 ? "nothing" : `up to ${s(n, "unit")}`;
    case "patrolObjective":
      return n === 0 ? "none" : `${s(n, "TOE point")} lost`;
    case "infantry":
      return n === 0 ? "none" : s(n, "point");
    case "trucks":
      return n === 0 ? "none" : s(n, "Truck Point");
    case "spot":
      return yes ? "spotted and destroyed" : "not seen";
    case "raidGuards":
      return yes ? "they get through" : "the raiders are caught";
    case "planeRaid":
      return `${t.got}% of the planes are destroyed`;
    case "raidTarget":
      return yes ? "hit" : "no damage";
    case "raidDump":
      return yes ? "the supplies are hit" : "no damage";
    case "repair":
      return n === 0 ? "none repaired" : `${s(n, "point")} repaired`;
    case "repairTrucks":
      return n === 0 ? "none repaired" : `${s(n, "Truck Point")} repaired`;
    case "repairDestroyed":
      return t.got === "R" ? "repaired" : t.got === "J" ? "beyond repair, scrapped" : "no progress";
    case "tonnage":
      return `${n.toLocaleString("en-US")} tons`;
    case "laneBombing":
    case "convoyBombing":
      return n === 0 ? "no cargo lost" : `${n}% of the cargo lost`;
    case "convoySearch":
    case "nightSearch":
      return yes ? "found" : "not found";
    case "airFire":
      return yes ? "hit" : "missed";
    case "pilot":
      return t.got === "home" ? "the plane limps home" : t.got === "saved" ? "the pilot is saved" : "plane and pilot are lost";
    case "flakShot":
      return n === 0 ? "none" : `${s(n, "plane")} at most`;
    case "flakTurned":
      return n === 0 ? "none" : `${s(n, "plane")} at most`;
    case "airStrike":
    case "siteFire":
      return n === 0 ? "no effect" : `result ${n}`;
    case "planesHit":
      return `up to ${s(n, "plane")}`;
    case "strafedPlane":
      return yes ? "it can" : "it is destroyed";
    case "airRecon":
      return t.got === "all" ? "every unit in the hex" : n === 0 ? "nothing" : `up to ${s(n, "unit")}`;
    case "refit":
      return `${n}% of the waiting planes, if there is fuel and ammunition for them`;
    case "refitPlane":
      return yes ? "ready, if there is fuel and ammunition" : "not yet";
    case "scramble":
      return yes ? "they meet the enemy" : "they miss the enemy";
    case "escape":
      return yes ? "gets away" : "stays on the ground";
    case "pilots":
      return n === 0 ? "none" : s(n, "pilot");
    case "maltaRaid":
      return n === 0 ? "no planes, or none of those in play" : `${n}% of the planes in Italy and Sicily`;
    case "maltaRebuild":
      return n === 0 ? "nothing rebuilt" : `up to ${s(n, "level")} rebuilt`;
    case "harborMines":
      return yes ? "a mine in the way of the ships" : "of no use";
    case "sweepMines":
      return yes ? "cleared" : "still there";
    case "crashLanding":
      return yes ? "it can be mended" : "the plane is lost";
    case "tanksHit":
      return `${s(n, "armor point")} lost`;
    case "harborColumn":
      return `column ${n} of the table`;
    case "chariots":
      return n === 0 ? "nothing is hit" : `damage by ${s(n, "more die", "more dice")}`;
    case "harborAttack":
    case "shoreFire":
    case "chariotDamage":
      return n === 0 ? "no damage" : s(n, "damage point");
  }
}

/** What the dice had to show, where the player may know it. */
function needed(t: DiceThrow, human: Side): string | null {
  // How good the planes and pilots are is known of one side only, and the number would give the other away.
  if (t.kind === "airFire") return null;
  // The same for the strength of the guards at an enemy dump.
  if (t.kind === "raidGuards" && t.side === human) return null;
  if (t.wins) {
    if (t.wins.length === 0) return null;
    const w = [...t.wins].sort((a, b) => a - b);
    return `needed ${w.length === 1 ? w[0] : `${w.slice(0, -1).join(", ")} or ${w.at(-1)}`}`;
  }
  if (t.atMost !== undefined) return `needed ${t.atMost} or less`;
  if (t.atLeast !== undefined) return `needed ${t.atLeast} or more`;
  return null;
}

/** "5 and 3, read as 53", "4 + 1 (night fighters) = 5" */
export function reading(t: DiceThrow): string {
  const mods = t.mods ?? [];
  const base = t.tens ? `${t.dice.join(" and ")}, read as ${t.dice.join("")}` : t.dice.join(" + ");
  const plus = mods.map((m) => ` ${m.by < 0 ? "\u2212" : "+"} ${Math.abs(m.by)} (${MODS[m.why]})`).join("");
  return `${base}${plus}${mods.length > 0 || (!t.tens && t.dice.length > 1) ? ` = ${throwTotal(t)}` : ""}`;
}

export interface ThrowRow {
  readonly dice: readonly number[];
  /** What it was for, where a list holds several. */
  readonly what: string | null;
  readonly reading: string;
  readonly outcome: string;
  /** For throws that simply succeed or fail. */
  readonly won: boolean | null;
}

export interface ThrowGroup {
  readonly title: string;
  readonly side: Side | null;
  /** The number needed, or another remark on every throw of the group. */
  readonly note: string | null;
  readonly rows: readonly ThrowRow[];
  /** Why the results are kept from the player; then there are no rows. */
  readonly secret: string | null;
}

export const isSecret = (t: DiceThrow, human: Side): boolean => t.side !== undefined && t.side !== human && SECRET[t.kind] !== undefined;

const NOTES: Partial<Record<ThrowKind, string>> = {
  airFire: "The better plane and pilot hit more easily; how much better they are is not shown, as it would tell you about the enemy's.",
  patrolRecon: "The strengths reported may be a little off. That is rolled too, but stays hidden, or you would know the true ones.",
  airRecon: "The strengths reported may be a little off. That is rolled too, but stays hidden, or you would know the true ones.",
  raidGuards: "The dice must beat the guards' strength.",
};

/** The throws sorted by what they were for, as far as the player may see them. */
export function tellDice(throws: readonly DiceThrow[], human: Side): ThrowGroup[] {
  const groups = new Map<string, DiceThrow[]>();
  for (const t of throws) {
    const key = `${t.kind}.${t.side}.${isSecret(t, human) ? "" : (needed(t, human) ?? "")}`;
    groups.set(key, [...(groups.get(key) ?? []), t]);
  }
  return [...groups.values()].map((list) => {
    const t = list[0]!;
    const secret = isSecret(t, human) ? SECRET[t.kind]! : null;
    const note = [needed(t, human), t.kind === "raidGuards" && t.side !== human ? null : (NOTES[t.kind] ?? null)].filter((x) => x !== null);
    return {
      title: TITLES[t.kind],
      side: t.side ?? null,
      note: secret || note.length === 0 ? null : note.join(". ").replace(/^./, (c) => c.toUpperCase()),
      secret,
      rows: secret
        ? []
        : list.map((x) => ({ dice: x.dice, what: x.what ?? null, reading: reading(x), outcome: outcome(x), won: typeof x.got === "boolean" ? x.got : null })),
    };
  });
}

/** One line for screen readers and as a short summary. */
export function diceSummary(throws: readonly DiceThrow[], human: Side): string {
  const groups = tellDice(throws, human);
  const g = groups[0];
  if (!g) return "";
  if (g.secret && groups.every((x) => x.secret)) return `Decided by dice the ${g.side ? SIDE_NAMES[g.side] : "enemy"} keeps hidden`;
  if (throws.length === 1) return `Decided by dice. ${g.title}: ${g.rows[0]!.reading}, ${g.rows[0]!.outcome}`;
  return `Decided by ${throws.length} throws of the dice`;
}
