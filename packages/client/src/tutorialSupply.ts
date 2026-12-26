/** The tutorial on the Logistics Game: ships, dumps, trucks and everything they carry. */
import { colours } from "./map/palette";
import type { Scene, Step } from "./tutorial";
import { after, enemiesAt, GUNS, H, hexOf, INFANTRY, mine, near, over, ownAt, past, SIDE, TANKS, warned } from "./tutorial";

const PORT = H.port;
const VILLAGE = H.village;

const dump = (s: Scene, hex: string) => s.state.logistics?.dumps.find((d) => d.side === SIDE && d.hex === hex && !d.dummy);
const stock = (s: Scene, hex: string, kind: "ammo" | "fuel" | "stores" | "water") => String(Math.floor(dump(s, hex)?.[kind] ?? 0));
const shells = (s: Scene) => Math.floor(s.state.units[GUNS]?.log?.ammo ?? 0);
/** The road up to Ras Selim: next to it, where an attack starts. */
const upFront = (s: Scene) => [TANKS, INFANTRY, GUNS].every((id) => near(s, id, H.far));
const begun = (s: Scene) => s.state.pending.kind !== "navalConvoys";
/** The first Stage's fighting is over, with or without a fight. */
const fought = (s: Scene) => past(1)(s) || (s.state.clock.stage === 1 && mine(s, "convoys"));
/** Too late for a look round: the fight for the road has begun. */
const early = (s: Scene) => fought(s) || mine(s, "combat") || secondRound(s);
/** The convoys of a Stage have driven, or it is too late for them. */
const driven = (stage: number) => (s: Scene) => past(stage)(s) && !mine(s, "convoys");
const secondRound = (s: Scene) => s.state.clock.stage === 1 && s.state.clock.segment > 1;

export const SUPPLY_STEPS: readonly Step[] = [
  // ---------------------------------------------------------------- Stage 1: shoot the shells away, and bring new ones
  {
    id: "welcome",
    title: "The long road",
    text: "Bir Nuri is yours, and **Ras Selim** at the end of the road comes next. But your supplies land at **Port Halim**, far behind you. In the [Logistics Game](logisticsGame) nothing reaches the front unless somebody drives it there. This lesson shows you how.",
    hexes: () => [PORT, VILLAGE, H.far],
    map: true,
    gone: begun,
  },
  {
    id: "kinds",
    title: "Four things an army needs",
    text: "**Ammunition** is used up by every barrage and assault, [fuel](fuelFull) by everything with an engine that moves. [Stores](stores) are food, eaten once a week. [Water](water) is drunk in every Stage, by men and by engines. Each is counted on its own, so you can have plenty of one and none of another.",
    map: true,
    gone: begun,
  },
  {
    id: "ships",
    title: "This week's ships",
    text: "First you say what the [supply ships](axisConvoyFull) bring. The table compares what is on board with what lies in your [dumps](supplyDumps) and what the army uses. Ships carry no water: that comes from wells and towns. The plan is good as it stands, so press **Accept the suggested plan**.",
    parts: ["shipsGo"],
    about: ["navalConvoys"],
    done: begun,
  },
  {
    id: "order",
    title: "Who goes first?",
    text: "A port unloads a part of its ships in every Stage, so the first supplies are ashore already. Now press **Go first**.",
    parts: ["goFirst"],
    about: ["initiative"],
    done: (s) => begun(s) && s.state.pending.kind !== "initiative",
  },
  {
    id: "port",
    title: "Plenty at the port",
    text: "Press **Show me** to bring Port Halim into view, and then click its hex, ringed on the map.",
    hexes: () => [PORT],
    about: ["movement"],
    done: (s) => s.selectedHex === PORT,
    gone: early,
  },
  {
    id: "portDump",
    title: "A dump and a convoy",
    text: (s) => `The box about the hex, at the right, shows two things. The [supply dump](supplyDumps) holds ${stock(s, PORT, "ammo")} ammunition and ${stock(s, PORT, "fuel")} fuel, but it cannot move. The [truck convoy](truckConvoy) can: 30 Truck Points that work for you and for no unit in particular.`,
    parts: ["hex"],
    hexes: () => [PORT],
    about: ["movement"],
    gone: early,
  },
  {
    id: "front",
    title: "Little at the front",
    text: "Now to the other end: press **Show me** again, and click Bir Nuri, where your troops stand.",
    hexes: () => [VILLAGE],
    about: ["movement"],
    done: (s) => s.selectedHex === VILLAGE,
    gone: early,
  },
  {
    id: "frontDump",
    title: "No shells in store",
    text: (s) => `This dump holds ${stock(s, VILLAGE, "ammo") === "0" ? "no" : stock(s, VILLAGE, "ammo")} ammunition and only ${stock(s, VILLAGE, "fuel")} fuel. Your troops still carry some of their own: enough ammunition for one fight, full fuel tanks, and a little on their own trucks. The button **Manage** beside a unit opens its sheet, which shows it all.`,
    parts: ["hex"],
    hexes: () => [VILLAGE],
    about: ["movement"],
    gone: early,
  },
  {
    id: "toCombat",
    title: "Clear the road",
    text: "An enemy roadblock stands right beside the village, on the road east. Your troops need not move to attack it. Press **Go to combat**.",
    hexes: (s) => (enemiesAt(s, H.block).length ? [H.block] : []),
    parts: ["fight"],
    about: ["movement"],
    done: (s) => mine(s, "combat"),
    gone: (s) => secondRound(s) || fought(s),
  },
  {
    id: "attack",
    title: "Attack the roadblock",
    text: (s) =>
      s.selectedHex === H.block
        ? "Start at the bottom: under **Barrage**, tick the artillery. Then, at the top under **Close assault**, tick the tanks and the lorried brigade. Every unit you tick uses ammunition. Then press **Keep these orders, back to the map**."
        : s.orders[H.block]?.barrage.length
          ? "The plan is ready. Press **Resolve combat** at the right."
          : s.orders[H.block]?.assault.length
            ? "The artillery has no part in the plan yet. Click the ringed hex again, and tick it under **Barrage**."
            : "Click the ringed hex to plan the battle.",
    hexes: (s) => (s.selectedHex === H.block ? [] : [H.block]),
    parts: ["keep", "resolve"],
    about: ["combat"],
    done: (s) => s.reading === "battle",
    gone: (s) => secondRound(s) || fought(s),
  },
  {
    id: "report",
    title: "The guns have fired",
    text: "Look through the report and close it. If the enemy slipped away before the assault, that is well too: the road is open. What matters now is the column **Ammunition used**: every barrage and every assault costs shells.",
    about: ["combat", "battle"],
    done: (s) => s.reading !== "battle" && (s.state.clock.segment > 1 || past(1)(s)),
    gone: fought,
  },
  {
    id: "empty",
    title: (s) => (shells(s) < 20 ? "Out of shells" : "One fight, and no more"),
    text: (s) => `${shells(s) < 20 ? `The artillery has ${shells(s) > 0 ? `only ${shells(s)}` : "no"} ammunition left, and nor has the dump beside it` : `The artillery still has its ${shells(s)} ammunition, but there is none in the dump for a second fight`}. In the row of buttons over the map, press **Supply**: the ${colours().words.supply} area is as far as a truck convoy can drive from your dumps in one Stage, and Bir Nuri lies well inside it.`,
    parts: ["view-supply"],
    about: ["movement"],
    done: (s) => s.view === "supply",
    gone: fought,
  },
  {
    id: "finish",
    title: "Let the trucks roll",
    text: "Truck convoys drive after your troops have moved and fought. Leave your troops in Bir Nuri, where the new supplies will arrive. Press **Normal** over the map to put the colours away, and then **Finish moving and fighting**.",
    parts: ["finish"],
    about: ["movement", "combat"],
    done: past(1),
    gone: (s) => mine(s, "convoys"),
  },
  {
    id: "convoy",
    title: "Send a convoy to Bir Nuri",
    text: "Your convoy stands at Port Halim. At **Load**, enter **80** for ammo. At **Drive to**, choose **Bir Nuri**. Then tick **unload everything there**, and press **Send convoys**. The fuel, stores and water it already carries go along. Loading and unloading cost [CP](cp) too, so a convoy cannot drive as far as an empty lorry could.",
    parts: ["convoysGo"],
    about: ["convoys"],
    done: driven(1),
  },
  {
    id: "enemy",
    title: "The enemy's turn",
    text: "Now the computer moves and fights, and its trucks drive as well.",
    about: ["computer"],
    done: (s) => after(1)(s) && !s.busy,
  },
  // ---------------------------------------------------------------- Stage 2: supplies reach the troops; on to Ras Selim
  {
    id: "stageReport",
    title: "A Stage has passed",
    text: "The report sums up what happened. The list of **Events** at the right has more: there you can read that your convoy arrived. Press **Continue**.",
    about: ["stage", "initiative"],
    done: (s) => s.reading !== "stage",
    gone: past(2),
  },
  {
    id: "order2",
    title: "Handing out",
    text: "When a new Stage begins, each unit fills up from the dump in **its own hex**, and only from there. A dump one hex away is of no use to it. Choose who goes first, and it will happen.",
    parts: ["goFirst"],
    about: ["initiative"],
    done: (s) => s.state.pending.kind !== "initiative" && !s.busy,
    gone: past(2),
  },
  {
    id: "refilled",
    title: (s) => (shells(s) >= 20 ? "The guns can fire again" : "The guns are still short"),
    text: (s) =>
      `${shells(s) >= 20 ? `The artillery has ${shells(s)} ammunition again` : `The artillery has only ${shells(s)} ammunition, because the dump had too little for it`}, and the dump in Bir Nuri now holds ${stock(s, VILLAGE, "ammo")} ammunition, ${stock(s, VILLAGE, "fuel")} fuel and ${stock(s, VILLAGE, "water")} water. Every Stage your men drink from it. Click the village to see it all in the box at the right.`,
    parts: ["hex"],
    hexes: () => [VILLAGE],
    about: ["movement"],
    gone: past(2),
  },
  {
    id: "advance",
    title: "On to Ras Selim",
    text: "Click Bir Nuri, press **Pick all**, and send your troops to the ringed hex just outside Ras Selim. Vehicles burn fuel on the way. As they start in the hex of a dump, they take it from there and arrive with full tanks. If you cannot see both hexes, turn the wheel over the map or pinch with two fingers to zoom out.",
    hexes: (s) => [...hexOf(s, INFANTRY), H.farGate],
    parts: ["join", "pickAll"],
    about: ["movement"],
    done: upFront,
    gone: past(2),
  },
  {
    id: "attack2",
    title: "One fight's worth",
    text: "You carry ammunition for one fight, and the next dump is eight hexes behind you. Use it now: units that end their move beside the enemy without fighting fall back and lose [cohesion](cohesion). Press **Go to combat** and click Ras Selim. Put the artillery under **Barrage** and the others under **Close assault**, keep the orders, and press **Resolve combat**.",
    hexes: () => [H.far],
    parts: ["fight", "keep", "resolve"],
    about: ["movement", "combat", "battle"],
    done: (s) => s.reading !== "battle" && s.state.clock.stage === 2 && s.state.clock.segment > 1,
    gone: (s) => past(2)(s) || (s.state.clock.stage === 2 && mine(s, "convoys")),
  },
  {
    id: "finish2",
    title: "Empty again",
    text: (s) =>
      `${ownAt(s, H.far).length > 0 ? "Ras Selim is yours, with whatever lies in its dump. " : enemiesAt(s, H.far).length === 0 ? "The enemy has left Ras Selim. Your units may still walk in, if they have [CP](cp) left. " : "The enemy still holds Ras Selim. "}The artillery has ${shells(s) > 0 ? `${shells(s)}` : "no"} ammunition left. So the convoy is needed again. Press **Finish moving and fighting**.${warned(s)}`,
    parts: ["finish"],
    about: ["movement", "combat", "battle"],
    done: past(2),
    gone: (s) => s.state.clock.stage === 2 && mine(s, "convoys"),
  },
  {
    id: "quartermaster",
    title: "The quartermaster",
    text: "You need not plan every lorry yourself. Press **Let the quartermaster drive**: he loads what is needed most, brings it to where your troops stand now, and lays a new pile there. You can also do it by hand, as before.",
    parts: ["quartermaster"],
    about: ["convoys"],
    done: driven(2),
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
  // ---------------------------------------------------------------- Stage 3: on one's own
  {
    id: "hunger",
    title: "Food, water and time",
    text: "Two things hardly matter in one week, but they do in a long game. Units that miss their weekly [stores](stores) lose [cohesion](cohesion), and later men. Without [water](water) nobody can attack and vehicles stand still. Fuel and water also leak away and dry up in the dumps week by week, so do not pile up more than you need.",
    about: ["initiative", "movement"],
    gone: past(3),
  },
  {
    id: "alone",
    title: "Take Ras Selim",
    text: (s) =>
      (ownAt(s, H.far).length > 0
        ? "Ras Selim is yours. Keep a unit there, and look what the enemy left behind in the dump: supplies change hands with the hex. Then press **Finish moving and fighting**."
        : "The last Stage is yours. Attack Ras Selim if the enemy is still there, and then move a unit **into** the town: winning the battle alone does not make it yours. When you have finished, press **Finish moving and fighting**.") + warned(s),
    hexes: () => [H.far],
    about: ["computer", "initiative", "movement", "combat", "battle", "convoys", "stage"],
    done: over,
  },
  {
    id: "end",
    title: "That was the long road",
    text: (s) =>
      `${s.state.result?.winner === SIDE ? "Well done, Ras Selim is yours. " : "Ras Selim held out this time, but you know now how supplies travel. "}The further you go, the more of your trucks are needed just to keep you where you are: that is what this campaign is about. To play with these rules, tick **Logistics Game** at any scenario on the start page. The **Rules guide** has a page on [dumps](supplyDumps), [ports](ports) and [trucks](trucks).`,
    about: ["battle", "stage"],
    done: () => false,
  },
];
