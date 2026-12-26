/**
 * The first tutorial, and what all of them share: a practice battle played for real, with a coach who says what to do
 * next and why. The other lessons are in tutorialSupply.ts and tutorialAir.ts; lessons.ts lists them all.
 *
 * The coach never holds the player back. It looks at the game after every change: a step is over when the player has
 * done what it asks, or when the game has gone past it. So whatever the player does, the coach catches up.
 *
 * In the texts **bold** names something on the screen, and a link is a rule word with its hover bubble.
 */
import type { GameContent, GameState, HexId } from "@desert/engine";
import { hexDistance, zocObligations } from "@desert/engine";
import { TUTORIAL_HEXES } from "@desert/content";
import { colours } from "./map/palette";
import type { MapViewId } from "./map/views";
import type { OrdersDraft } from "./panels/DecisionPanel";

/** What the coach can see. The player always commands the Axis. */
export interface Scene {
  readonly content: GameContent;
  readonly state: GameState;
  /** The computer is playing. */
  readonly busy: boolean;
  readonly selected: string | null;
  readonly selectedHex: HexId | null;
  readonly orders: OrdersDraft;
  readonly view: MapViewId;
  /** A window that waits to be read: a battle and its report, or the report of a Stage. */
  readonly reading: "battle" | "stage" | null;
}

type Text = string | ((s: Scene) => string);

export interface Step {
  readonly id: string;
  readonly title: Text;
  readonly text: Text;
  /** Hexes ringed on the map. */
  readonly hexes?: (s: Scene) => readonly HexId[];
  /** Parts of the screen to ring, by their data-teach name; the first one there is ringed. */
  readonly parts?: readonly string[];
  /** A part the text is about, brought into view without a ring. */
  readonly look?: string;
  /** The map has to be in view, so a large window waits. */
  readonly map?: boolean;
  /** The player has done it. Without this, the step ends with the "Next" button. */
  readonly done?: (s: Scene) => boolean;
  /** The game has gone past it, or it does not apply. */
  readonly gone?: (s: Scene) => boolean;
  /** Decisions and windows this step speaks about; for others the coach has a word in between. */
  readonly about?: readonly string[];
}

export const H = TUTORIAL_HEXES;
export const SIDE = "axis";
export const TANKS = "tut-tanks";
export const INFANTRY = "tut-infantry";
export const GUNS = "tut-guns";

export const mine = (s: Scene, kind: string) => !s.busy && s.state.pending.kind === kind && "side" in s.state.pending && s.state.pending.side === SIDE;
export const over = (s: Scene) => s.state.pending.kind === "gameOver";
export const after = (stage: number) => (s: Scene) => over(s) || s.state.clock.stage > stage;
/** The player's own movement and combat of a Stage are over. */
export const turnOver = (s: Scene) => {
  const { pending, clock } = s.state;
  return pending.kind === "gameOver" || (pending.kind === "patrol" && pending.side === SIDE) || (clock.half === 1 && clock.activeSide !== SIDE);
};
export const past = (stage: number) => (s: Scene) => after(stage)(s) || (s.state.clock.stage === stage && turnOver(s));

export const enemiesAt = (s: Scene, hex: HexId) => Object.values(s.state.units).filter((u) => u.side !== SIDE && u.hex === hex);
export const ownAt = (s: Scene, hex: HexId) => Object.values(s.state.units).filter((u) => u.side === SIDE && u.hex === hex);
/** Enemy hexes that units who have just moved up must attack in this round, or they fall back. */
export const pressed = (s: Scene): HexId[] =>
  s.state.pending.kind !== "gameOver" && Object.values(s.state.units).some((u) => u.side === SIDE && u.movedThisSegment) ? zocObligations(s.content, s.state, SIDE).map((o) => o.hex) : [];
/** What to say about them at the end of a step on something else. */
export const warned = (s: Scene): string => (pressed(s).length ? " Mind that you have moved up beside an enemy: attack him with **Go to combat** first, or your units there fall back." : "");
/** The enemy stopped right beside the hex just won. */
export const hold = (stage: number): Step => ({
  id: "hold",
  title: "Do not stop here",
  text: "The enemy has stopped right beside you. A unit that moves up to an enemy has to attack him in the same round, or it falls back and leaves the village again. So press **Go to combat** once more, and attack the ringed hex with the units beside it. You may bring up the others first. If you want to save your strength, tick **Probe only**.",
  hexes: pressed,
  parts: ["fight", "keep", "resolve"],
  about: ["movement", "combat", "battle"],
  done: (s) => s.reading !== "battle" && pressed(s).length === 0,
  gone: past(stage),
});

const taken = (s: Scene) => enemiesAt(s, H.village).length === 0;
export const near = (s: Scene, id: string, hex: HexId) => {
  const u = s.state.units[id];
  return !u || hexDistance(u.hex, hex) <= 1;
};
export const hexOf = (s: Scene, id: string): HexId[] => (s.state.units[id] ? [s.state.units[id]!.hex] : []);
/** The own supply unit furthest forward. */
const supplyHex = (s: Scene): HexId | null =>
  Object.values(s.state.supply)
    .filter((x) => x.side === SIDE && !x.dummy)
    .sort((a, b) => hexDistance(a.hex, H.village) - hexDistance(b.hex, H.village))[0]?.hex ?? null;
const cars = (s: Scene) => Object.values(s.state.units).filter((u) => u.id === "tut-cars").map((u) => u.hex);
const num = (n: number) => String(Math.round(n * 10) / 10);
const spent = (s: Scene, id: string) => num(s.state.units[id]?.cpSpent ?? 0);

export const STEPS: readonly Step[] = [
  // ---------------------------------------------------------------- Stage 1: move and fight
  {
    id: "welcome",
    title: "Welcome to the desert",
    text: "You command a small Axis force, and the computer has the Commonwealth. Your first goal is the village of **Bir Nuri**, ringed on the map. Look around first: drag the map to move it, and turn the wheel or pinch with two fingers to zoom.",
    hexes: () => [H.village],
    map: true,
    gone: (s) => s.state.pending.kind !== "initiative",
  },
  {
    id: "words",
    title: "Help is never far",
    text: () => `The ${colours().words.axis} counters are yours, the ${colours().words.commonwealth} ones the enemy's. The ${colours().words.front} line between them is the front, and the thin ${colours().words.supply} line is as far as your supply reaches. Any word with a dotted line explains itself when you point at it. Try this one: [Operations Stage](stage). The **Rules guide** at the top has a page on everything.`,
    hexes: (s) => [...new Set(Object.values(s.state.units).filter((u) => u.side === SIDE).map((u) => u.hex))],
    parts: ["guide"],
    map: true,
    gone: (s) => s.state.pending.kind !== "initiative",
  },
  {
    id: "order",
    title: "Who goes first?",
    text: "A [Game-Turn](gameTurn) is one week, in three [Stages](stage). In each Stage both sides move and fight, one after the other. You have the [initiative](initiative) this week, so you choose the order. Press **Go first**.",
    parts: ["goFirst"],
    about: ["initiative"],
    done: (s) => s.state.pending.kind !== "initiative",
  },
  {
    id: "select",
    title: "Pick a unit",
    text: "Now it is your turn to move. Click your tanks, ringed on the map.",
    hexes: (s) => hexOf(s, TANKS),
    about: ["movement"],
    done: (s) => mine(s, "movement") && s.selected === TANKS,
    gone: (s) => (s.state.units[TANKS]?.cpSpent ?? 1) > 0 || past(1)(s),
  },
  {
    id: "cp",
    title: "One budget for everything",
    text: "The light hexes are where the tanks can go. Moving, fighting and nearly everything else costs [Capability Points](cp), CP for short. These tanks may spend 20 in a Stage, their [allowance](cpa). Point at a hex, without clicking, to see what the way there costs (on a touch screen, tap it once). Roads are cheap, open desert is not.",
    hexes: (s) => hexOf(s, TANKS),
    about: ["movement"],
    gone: (s) => (s.state.units[TANKS]?.cpSpent ?? 1) > 0 || past(1)(s),
  },
  {
    id: "move",
    title: "Move up to the village",
    text: (s) => `${s.selected === TANKS ? "Click" : "Click the tanks, and then"} the ringed hex just outside Bir Nuri. You cannot enter a hex the enemy holds: you stop beside it and attack from there.`,
    hexes: (s) => (s.selected === TANKS ? [H.gate] : [...hexOf(s, TANKS), H.gate]),
    about: ["movement"],
    done: (s) => near(s, TANKS, H.village),
    gone: past(1),
  },
  {
    id: "bringUp",
    title: "Bring up infantry and guns",
    text: (s) => {
      const left = [INFANTRY, GUNS].filter((id) => !near(s, id, H.village));
      const who = left.length === 2 ? "The lorried brigade and the artillery share a hex. Click it, then press **Pick all** in the box at the bottom left of the map" : `Now the ${left[0] === GUNS ? "artillery" : "lorried brigade"} is still behind. Click it`;
      return `${who}. Then click the ringed hex beside the village. Your tanks already stand there, so the game asks first: press the **Move** button in the same box.`;
    },
    hexes: (s) => [...new Set([INFANTRY, GUNS].filter((id) => !near(s, id, H.village)).flatMap((id) => hexOf(s, id))), H.gate],
    parts: ["join", "pickAll"],
    about: ["movement"],
    done: (s) => near(s, INFANTRY, H.village) && near(s, GUNS, H.village),
    gone: past(1),
  },
  {
    id: "toCombat",
    title: "Time to attack",
    text: (s) =>
      `Tanks, infantry and guns stand ready. ${s.state.units["tut-foot"]?.cpSpent === 0 ? "Your infantry on foot is still at the start. If you want it nearer, send it along the road now: after a battle, units far from the enemy cannot move again in this Stage. Then press" : "Moving and fighting take turns within your Stage, so press"} **Go to combat** at the right.`,
    parts: ["fight"],
    about: ["movement"],
    done: (s) => mine(s, "combat"),
    gone: (s) => taken(s) || past(1)(s),
  },
  {
    id: "target",
    title: "Choose the target",
    text: "Enemy hexes you can attack have a red outline. Click Bir Nuri.",
    hexes: () => [H.village],
    about: ["combat"],
    done: (s) => mine(s, "combat") && s.selectedHex === H.village,
    gone: (s) => taken(s) || past(1)(s) || (s.state.clock.stage === 1 && s.state.clock.segment > 1),
  },
  {
    id: "plan",
    title: "Plan the battle",
    text: (s) =>
      s.selectedHex === H.village
        ? "Start at the bottom of the list: under **Barrage**, tick the artillery. Its guns fire first and may [pin](pinned) the defenders. Then, at the top under **Close assault**, tick the tanks and the lorried brigade. The [assault](closeAssault) is what takes ground, and infantry and tanks do better together than alone."
        : "The plan is not finished yet. Click Bir Nuri again to go on with it: the artillery goes under **Barrage**, the tanks and the lorried brigade under **Close assault**.",
    hexes: (s) => (s.selectedHex === H.village ? [] : [H.village]),
    about: ["combat"],
    done: (s) => (s.orders[H.village]?.assault.length ?? 0) >= 2 && (s.orders[H.village]?.barrage.length ?? 0) >= 1,
    gone: (s) => taken(s) || past(1)(s) || (s.state.clock.stage === 1 && s.state.clock.segment > 1),
  },
  {
    id: "resolve",
    title: "Give the order",
    text: (s) =>
      s.selectedHex === H.village
        ? "You cannot see the odds, because nobody has scouted the village. That is normal in this game. Press **Keep these orders, back to the map**."
        : "The plan is ready. Press **Resolve combat** at the right.",
    parts: ["keep", "resolve"],
    about: ["combat"],
    done: (s) => s.reading === "battle",
    gone: (s) => taken(s) || past(1)(s) || (s.state.clock.stage === 1 && s.state.clock.segment > 1),
  },
  {
    id: "report",
    title: "How it went",
    text: "First you see the battle step by step, then the report. The guns fire first, and defenders they [pin](pinned) cannot hold their ground against an assault. Otherwise both sides roll dice for their own losses. The attacker's advantage in strength decides which column of the table counts, so being strong matters more than being lucky. Close the report when you have read it.",
    about: ["combat", "battle"],
    done: (s) => s.reading !== "battle" && s.state.clock.segment > 1,
    gone: past(1),
  },
  {
    id: "again",
    title: "They still hold on",
    text: "Bir Nuri is still in enemy hands. Your units have CP left, so you may attack again in the same Stage: **Go to combat**, click the village, tick your units and press **Resolve combat**. You need not destroy them. It is enough that they leave the village.",
    hexes: () => [H.village],
    parts: ["fight", "keep", "resolve"],
    about: ["movement", "combat", "battle"],
    done: taken,
    gone: past(1),
  },
  {
    id: "enter",
    title: "Walk in",
    text: "The village is empty, but winning a battle does not move anybody. You are in a new round of moving, so click a unit of yours and send it into Bir Nuri. In a stack, each click picks the next unit.",
    hexes: (s) => [...hexOf(s, INFANTRY), H.village],
    about: ["movement"],
    done: (s) => ownAt(s, H.village).length > 0,
    gone: past(1),
  },
  hold(1),
  {
    id: "cohesion",
    title: "Bir Nuri is yours",
    text: (s) =>
      `Rounds of moving and fighting go on for as long as you like. What stops you is the budget: the tanks have now spent ${spent(s, TANKS)} of 20 CP. You may go over it, but every point too many costs the unit [cohesion](cohesion), and a worn-out unit fights badly. Rest brings cohesion back.`,
    about: ["movement"],
    gone: past(1),
  },
  {
    id: "finish",
    title: "End your part of the Stage",
    text: "You may still move the units that were near the battle. Those far from the enemy stay where they are until the next Stage. When you are content, press **Finish moving and fighting**.",
    parts: ["finish"],
    about: ["movement"],
    done: past(1),
  },
  {
    id: "enemy",
    title: "The enemy's turn",
    text: "Now the computer moves and fights. When the Stage is over you get a report.",
    about: ["computer"],
    done: (s) => after(1)(s) && !s.busy,
  },
  // ---------------------------------------------------------------- Stage 2: supply and scouting
  {
    id: "stageReport",
    title: "A Stage has passed",
    text: "The computer has had its turn, by the same rules as yours. You see its counters move, but not how strong they are. This report sums up what happened. Press **Continue** when you have read it.",
    about: ["stage", "initiative"],
    done: (s) => s.reading !== "stage",
    gone: past(2),
  },
  {
    id: "order2",
    title: "Stage 2 of 3",
    text: "Every unit has its full allowance of CP again. You still hold the initiative, so choose once more. Either answer is fine this time. A side that goes second in one Stage and first in the next has two turns in a row, which can surprise the other.",
    parts: ["goFirst"],
    about: ["initiative"],
    done: (s) => s.state.pending.kind !== "initiative" && !s.busy,
    gone: past(2),
  },
  {
    id: "supplyView",
    title: "Supply: the real enemy",
    text: "Guns without shells do not fire, and tanks without fuel do not drive. In the row of buttons over the map, press **Supply**.",
    parts: ["view-supply"],
    about: ["movement"],
    done: (s) => s.view === "supply",
    gone: past(2),
  },
  {
    id: "supplyUnits",
    title: "Where supply reaches",
    text: "In the coloured area your units can draw on a [supply unit](supplyUnit). Units on foot need one closer than units on wheels. Click the ringed hex, where one of yours stands.",
    parts: ["hex"],
    hexes: (s) => (supplyHex(s) ? [supplyHex(s)!] : []),
    about: ["movement"],
    done: (s) => s.selectedHex !== null && s.selectedHex === supplyHex(s),
    gone: past(2),
  },
  {
    id: "supplyMoves",
    title: "Supply drives by itself",
    text: "The box about the hex, at the right, now shows the stock. Supply units drive to where they are needed without being told, as long as you have the [lorries](motorizationPoints) for it. There you can also tell one to stay, or where to go. Keep them behind your troops: whoever drives into their hex takes everything, as you did in Bir Nuri. Press **Normal** over the map to put the colours away, or **Skip** to keep them.",
    parts: ["view-none"],
    look: "hex",
    about: ["movement"],
    done: (s) => s.view === "none",
    gone: past(2),
  },
  {
    id: "noAttack",
    title: "What are they up to?",
    text: "You know where the enemy's units stand, but not what is in them. A side that makes no assault in a Stage may send [patrols](patrol) at its end. So move whatever you like, or nothing, but attack nobody this time. Then press **Finish moving and fighting**.",
    hexes: cars,
    parts: ["finish"],
    about: ["movement", "combat"],
    done: (s) => past(2)(s),
  },
  {
    id: "patrol",
    title: "Send a patrol",
    text: "In the list that says \"no patrol\", choose an enemy hex instead. Then press **Send patrols**. A patrol may lose a point or two, and it may come back with a report on who is there. Then you will see the odds before you attack.",
    parts: ["patrols"],
    about: ["patrol"],
    done: (s) => !mine(s, "patrol"),
  },
  {
    id: "enemy2",
    title: "The enemy's turn again",
    text: "Now it is the computer's turn once more.",
    about: ["computer"],
    done: (s) => after(2)(s) && !s.busy,
  },
  {
    id: "stageReport2",
    title: "Two Stages have passed",
    text: "If you sent a patrol, press **Show full report** to read what it found, or look in the list of **Events** at the right later. It stays marked on the enemy's counter, but it is only a report: it gets old, and the enemy moves on.",
    about: ["stage", "initiative"],
    done: (s) => s.reading !== "stage",
    gone: over,
  },
  // ---------------------------------------------------------------- Stage 3: on one's own
  {
    id: "alone",
    title: "The last Stage is yours",
    text: (s) =>
      `Now do it without me. If you want more than Bir Nuri, go for **Ras Selim**, at the eastern end of the road. Move, **Go to combat**, click the target, tick your units, **Resolve combat**, and on to the next round. Do not leave Bir Nuri empty if the enemy is near. When you have done enough, press **Finish moving and fighting**.${warned(s)}`,
    hexes: () => [H.far],
    about: ["computer", "initiative", "movement", "combat", "battle", "stage"],
    done: over,
  },
  {
    id: "end",
    title: "That was the tutorial",
    text: (s) =>
      `${s.state.result?.winner === SIDE ? "Well done. " : "The enemy has Bir Nuri at the end, but you know how it works now. "}${s.state.result?.winner === SIDE ? `${s.state.result.level}. ` : ""}Good to play next is **The Italian Advance into Egypt**, with the button **Beginner**: the same rules, with whole divisions. The [Logistics Game](logisticsGame) and the [Air Game](airGame) can wait until you want more to look after, and each has a tutorial of its own on the start page.`,
    about: ["battle", "stage"],
    done: () => false,
  },
];

/** The first step from `from` on that is neither done nor out of date. Steps with a "Next" button wait for it. */
export function advance(steps: readonly Step[], from: number, s: Scene): number {
  let i = from;
  while (i < steps.length - 1 && (steps[i]!.done?.(s) || steps[i]!.gone?.(s))) i++;
  return i;
}

export interface Word {
  readonly title: string;
  readonly text: string;
}

/** Decisions that can come up at any time, and are not what the lesson is about just then. */
const ASIDES: Readonly<Record<string, Word>> = {
  computer: { title: "The enemy moves", text: "The computer is playing. Watch its counters, or wait until it is your turn." },
  battle: { title: "A battle", text: "Here is how a battle went, step by step and then as a report. Close it to go on." },
  stage: { title: "A Stage has passed", text: "This report tells you what happened since you last had a say. Close it to go on." },
  initiative: { title: "Who goes first?", text: "A new Stage begins, and you choose again whether to move first or second." },
  reaction: { title: "The enemy comes close", text: "An enemy unit has moved up to yours. In [reaction](reaction) your units may step back before it goes on. To stay where you are, simply confirm." },
  retreatBeforeAssault: { title: "You are being attacked", text: "The enemy is about to assault. You may [fall back](retreatBeforeAssault) and give up the ground, or stand and fight. To stand, tick nobody and press **Confirm**." },
  reserveRelease: { title: "Units in reserve", text: "Units you placed in [reserve](reserve) may be released now, to move and fight late in the Stage." },
  question: { title: "A choice of yours", text: "The rules leave this choice to you. The window tells you what it is about." },
  navalConvoys: { title: "Ships for the army", text: "You decide what the [supply ships](axisConvoyFull) of the week carry. A good plan is filled in, so you may simply accept it." },
  convoys: { title: "Truck convoys", text: "Your [truck convoys](truckConvoy) may load, drive and unload now. If you are not sure, press **Let the quartermaster drive**." },
  airMissions: { title: "The planes", text: "Your planes may fly now, before the troops move. If you are not sure, press **Let the computer plan the air war**." },
  patrol: { title: "Patrols", text: "You made no assault in this Stage, so you may send [patrols](patrol) to find out what stands near you. Or press **No patrols**." },
  combat: { title: "Combat", text: "You are in the combat part of this round. Click an enemy hex with a red outline to attack it, or go on with the button at the right." },
};

/** What the coach says now: the step's own words, or a word in between when the game asks for something else. */
export function wordOf(step: Step, s: Scene): Word & { readonly aside: boolean } {
  const p = s.state.pending;
  const now = s.reading ?? (p.kind === "gameOver" ? null : s.busy || p.side !== SIDE ? "computer" : p.kind);
  const aside = now && step.about && !step.about.includes(now) ? ASIDES[now] : undefined;
  if (aside) return { ...aside, aside: true };
  const said = (t: Text) => (typeof t === "string" ? t : t(s));
  return { title: said(step.title), text: said(step.text), aside: false };
}
