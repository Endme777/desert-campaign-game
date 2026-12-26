/** The tutorial on the Air Game: scouting, bombing, escorts and what comes back. */
import type { Scene, Step } from "./tutorial";
import { after, enemiesAt, GUNS, H, hexOf, hold, INFANTRY, mine, near, over, ownAt, past, SIDE, TANKS, warned } from "./tutorial";

const VILLAGE = H.village;
const TROOPS = [TANKS, INFANTRY, GUNS];

const planes = (s: Scene, id: string) => {
  const all = s.state.air?.squadrons.find((q) => q.id === id)?.planes ?? [];
  return { ready: all.reduce((n, p) => n + p.ready, 0), all: all.reduce((n, p) => n + p.ready + p.unready, 0) };
};
const readiness = (s: Scene, id: string) => `${planes(s, id).ready} of ${planes(s, id).all}`;
/** The planes of a Stage have flown, or stayed at home. */
const flown = (stage: number) => (s: Scene) => after(stage)(s) || (s.state.clock.stage === stage && !s.busy && s.state.pending.kind !== "initiative" && s.state.pending.kind !== "airMissions");
const begun = (s: Scene) => s.state.pending.kind !== "initiative";
const seen = (s: Scene) => enemiesAt(s, VILLAGE).filter((u) => s.state.intel[SIDE]?.[u.id]).length;
const taken = (s: Scene) => enemiesAt(s, VILLAGE).length === 0;

export const AIR_STEPS: readonly Step[] = [
  // ---------------------------------------------------------------- Stage 1: scouting
  {
    id: "welcome",
    title: "Wings over the coast",
    text: "Bir Nuri again, but this time it is well defended, with anti-aircraft guns. Your troops wait on the road, and you have three [squadrons](aircraft): scouts, fighters and bombers. In the [Air Game](airGame) they fly at the start of every Stage, before anybody moves on the ground.",
    hexes: () => [H.field, VILLAGE],
    map: true,
    gone: begun,
  },
  {
    id: "order",
    title: "Who goes first?",
    text: "As always, you choose the order of the Stage first. Press **Go first**.",
    parts: ["goFirst"],
    about: ["initiative"],
    done: begun,
  },
  {
    id: "field",
    title: "Your airfield",
    text: "Your planes stand at the ringed hex. Click it.",
    hexes: () => [H.field],
    about: ["airMissions"],
    done: (s) => s.selectedHex === H.field,
    gone: flown(1),
  },
  {
    id: "squadrons",
    title: "Ready to fly",
    text: "The box about the hex lists the [airfield](airFacilities) and its squadrons, with how many planes are ready out of how many there are. Only ready planes fly. An airfield has levels, and bombs can knock them down: a damaged field can look after fewer squadrons.",
    parts: ["hex"],
    hexes: () => [H.field],
    about: ["airMissions"],
    gone: flown(1),
  },
  {
    id: "range",
    title: "How far they reach",
    text: "In the row of buttons over the map, press **Air range**.",
    parts: ["view-air"],
    about: ["airMissions"],
    done: (s) => s.view === "air",
    gone: flown(1),
  },
  {
    id: "rangeSeen",
    title: "No front in the air",
    text: "Your planes reach every corner of this small map. On a big one they do not, and fighters turn back long before bombers do. The mark near Ras Selim is an enemy air base. You cannot see how many planes are there. Press **Normal** to put the colours away.",
    parts: ["view-none"],
    hexes: () => [H.enemyField],
    about: ["airMissions"],
    done: (s) => s.view === "none",
    gone: flown(1),
  },
  {
    id: "recon",
    title: "Look before you strike",
    text: "At the right each squadron has a line. For your scouts, the Ro.37, choose **reconnaissance**. Then click Bir Nuri on the map: that puts its number in the line. Leave the others on the ground this time, and press **Fly the missions** below the list.",
    hexes: () => [VILLAGE],
    parts: ["airFly"],
    about: ["airMissions"],
    done: flown(1),
  },
  {
    id: "reconResult",
    title: (s) => (seen(s) > 0 ? "They have seen something" : "Nothing to be seen"),
    text: (s) =>
      `${seen(s) > 0 ? "Your scouts found out what stands in Bir Nuri. Click the village to read it in the box about the hex." : "This time your scouts brought nothing home. [Reconnaissance](airRecon) is a throw of the dice, and more planes make it likelier."} The list of **Events** tells what the enemy did about it: fighters may [scramble](cap) to meet you, and [anti-aircraft guns](flak) fire at everything that comes over them.`,
    hexes: () => [VILLAGE],
    about: ["movement"],
    gone: past(1),
  },
  {
    id: "unready",
    title: "Back to the workshop",
    text: (s) => `Planes that have flown must be made [ready](readying) again, with fuel and bombs from your supplies. From the second Stage on, a die is thrown for each squadron after the missions, for how many planes the ground crews manage. Your scouts have ${readiness(s, "1-Scouts")} ready now. So do not send everything at once if you will need it again soon.`,
    hexes: () => [H.field],
    about: ["movement"],
    gone: past(1),
  },
  {
    id: "wait",
    title: "Wait for the bombers",
    text: "You could storm the village now, but it is stronger than in the first lesson. Better to attack in the next Stage, straight after an air raid. Leave your troops where they are, and press **Finish moving and fighting**.",
    parts: ["finish"],
    about: ["movement", "combat"],
    done: past(1),
  },
  {
    id: "enemy",
    title: "The enemy's turn",
    text: "Now the computer has its turn on the ground.",
    about: ["computer"],
    done: (s) => after(1)(s) && !s.busy,
  },
  // ---------------------------------------------------------------- Stage 2: bombs, then the assault
  {
    id: "stageReport",
    title: "A Stage has passed",
    text: "Read the report and press **Continue**.",
    about: ["stage", "initiative"],
    done: (s) => s.reading !== "stage",
    gone: flown(2),
  },
  {
    id: "order2",
    title: "The day of the attack",
    text: "This time you want your planes over the village just before your troops arrive. So press **Go first** again.",
    parts: ["goFirst"],
    about: ["initiative"],
    done: (s) => after(2)(s) || (s.state.clock.stage === 2 && s.state.pending.kind !== "initiative" && !s.busy),
    gone: flown(2),
  },
  {
    id: "raid",
    title: "Send the bombers",
    text: "For your bombers, the S.M.79, choose **bomb**, and **troops** as the target. Then click Bir Nuri on the map, so that its number stands in the line. [Bombs](bombing) kill few men, but they [pin](pinned) them down: a pinned battalion cannot slip away before your assault, and in its own turn it can hardly do anything. Do not press **Fly the missions** yet. Press **Next** here first.",
    hexes: () => [VILLAGE],
    about: ["airMissions"],
    gone: flown(2),
  },
  {
    id: "escort",
    title: "Give them an escort",
    text: "Bombers alone are easy prey for enemy fighters. For your own fighters, the C.R.42, choose [CAP](cap), short for combat air patrol, and see that the same number stands in their line; if not, click Bir Nuri again. They fly along and fight whoever comes up. Now press **Fly the missions**.",
    hexes: () => [VILLAGE],
    parts: ["airFly"],
    about: ["airMissions"],
    done: flown(2),
  },
  {
    id: "raidResult",
    title: "How the raid went",
    text: (s) => `The **Events** at the right tell the story, with the newest line on top: air combat if the enemy came up, then the anti-aircraft fire, then the bombs. The result of the bombs is the number of battalions they [pinned](pinned). Of your bombers ${readiness(s, "3-Bombers")} are ready again, of your fighters ${readiness(s, "2-Fighters")}.`,
    about: ["movement"],
    gone: past(2),
  },
  {
    id: "moveUp",
    title: "Now the troops",
    text: "They are pinned only for this Stage, so be quick. Click the hex with your tanks, press **Pick all**, and send everybody to the ringed hex beside the village.",
    hexes: (s) => [...new Set(TROOPS.filter((id) => !near(s, id, VILLAGE)).flatMap((id) => hexOf(s, id))), H.gate],
    parts: ["join", "pickAll"],
    about: ["movement"],
    done: (s) => TROOPS.every((id) => near(s, id, VILLAGE)),
    gone: (s) => taken(s) || past(2)(s),
  },
  {
    id: "assault",
    title: "Attack",
    text: "Press **Go to combat** and click Bir Nuri. Put the artillery under **Barrage**, the tanks and the lorried brigade under **Close assault**, keep the orders and press **Resolve combat**. If the enemy still holds on, do it again.",
    hexes: () => [VILLAGE],
    parts: ["fight", "keep", "resolve"],
    about: ["movement", "combat", "battle"],
    done: (s) => taken(s) && s.reading !== "battle",
    gone: past(2),
  },
  {
    id: "enter",
    title: "Walk in",
    text: "The village is empty. Send a unit into it: until somebody has been there, it does not count as yours.",
    hexes: (s) => [...hexOf(s, INFANTRY), VILLAGE],
    about: ["movement"],
    done: (s) => ownAt(s, VILLAGE).length > 0,
    gone: past(2),
  },
  hold(2),
  {
    id: "finish",
    title: "Enough for this Stage",
    text: "When you have done what you wanted, press **Finish moving and fighting**. If Bir Nuri is not yours yet, you have one more Stage for it.",
    parts: ["finish"],
    about: ["movement", "combat"],
    done: past(2),
  },
  {
    id: "enemy2",
    title: "The enemy's turn again",
    text: "The computer plays its part of the Stage.",
    about: ["computer"],
    done: (s) => after(2)(s) && !s.busy,
  },
  {
    id: "stageReport2",
    title: "Two Stages have passed",
    text: "Read the report and press **Continue**.",
    about: ["stage", "initiative"],
    done: (s) => s.reading !== "stage",
    gone: over,
  },
  // ---------------------------------------------------------------- Stage 3: the computer as air staff
  {
    id: "order3",
    title: "The last Stage",
    text: "Choose once more who goes first.",
    parts: ["goFirst"],
    about: ["initiative"],
    done: (s) => over(s) || (s.state.clock.stage === 3 && s.state.pending.kind !== "initiative" && !s.busy),
  },
  {
    id: "staff",
    title: "An air staff of your own",
    text: "There are more [missions](airMissions): fighters can **stand by to scramble** and defend a hex, or [strafe](strafing) trucks and planes on the ground, and bombers can hit an airfield, a dump or a port. In a big game with dozens of squadrons you need not order each one. Press **Let the computer plan the air war**, and it does it for you.",
    parts: ["airStaff"],
    about: ["airMissions"],
    done: flown(3),
  },
  {
    id: "alone",
    title: "The rest is yours",
    text: (s) =>
      (ownAt(s, VILLAGE).length > 0
        ? "Leave a unit in Bir Nuri, so that the enemy cannot walk back in. When you are content, press **Finish moving and fighting**."
        : taken(s)
          ? "Nobody stands in Bir Nuri now. Send a unit in, so that the enemy cannot have it. Then press **Finish moving and fighting**."
          : "The enemy still has Bir Nuri. Attack once more, and walk in when it is empty. Then press **Finish moving and fighting**.") + warned(s),
    hexes: () => [VILLAGE],
    about: ["computer", "initiative", "movement", "combat", "battle", "stage"],
    done: over,
  },
  {
    id: "end",
    title: "That was the air war",
    text: (s) =>
      `${s.state.result?.winner === SIDE ? "Well done, Bir Nuri is yours. " : "Bir Nuri held out this time, but you know now what your planes can do. "}Scout first, bomb where you attack on the same day, give the bombers an escort, and count what is ready before you plan. To play with planes, tick **Air Game** at any scenario on the start page. The **Rules guide** has more on [air combat](airCombat), [airfields](airFacilities) and [pilots](pilots).`,
    about: ["battle", "stage"],
    done: () => false,
  },
];
