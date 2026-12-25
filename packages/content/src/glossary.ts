/*
 * Glossary for the in-game guide: hovering a rule term in the UI shows its
 * entry. Definitions are written in our own words; `rule` points owners of
 * the original rules to the matching case number so they can cross-check.
 */
export interface GlossaryEntry {
  readonly term: string;
  readonly definition: string;
  readonly rule?: string;
}

export const glossary: Readonly<Record<string, GlossaryEntry>> = {
  historicalShifts: {
    term: "Historical changes of assignment (optional)",
    definition:
      "With this optional rule, units the arrival sheets say changed formation may join the new one, in the Reorganization Segment of a Game-Turn of the month given, if they stand with it and it has a free place for them; otherwise not at all.",
  },
  refitPerPlane: {
    term: "Refit plane by plane (optional)",
    definition:
      "With this optional rule each unready plane is refitted on its own roll of two dice: Commonwealth planes on 8 or less, German on 7 or less, Italian on 6 or less. The supplies used are the same.",
  },
  aces: {
    term: "Make your own aces (optional)",
    definition:
      "With this optional rule all pilots start unrated and no pilot reinforcements arrive. A fighter pilot who shoots down an enemy plane in air combat scores a kill; every five kills raise his rating by one. Only for the full campaign, not the shorter scenarios.",
  },
  antiTankAddOn: {
    term: "Added anti-tank guns",
    definition:
      "Anti-tank replacement points sent to a unit as guns of its own. The Axis may give an infantry regiment or brigade HQ (or a battle group) a battery of up to 6 points, the first batch at least 3, once its anti-tank units are at 67% of their strength or more; the HQ then moves at the guns' CPA. From Game-Turn 75 the Commonwealth may give infantry battalions 1 point (2 if motorized), unless an anti-tank regiment of their formation is under strength; the guns move with the infantry and do not count for shells.",
  },
  refit: {
    term: "Refit with self-propelled guns",
    definition:
      "Some Commonwealth gun regiments may trade their towed guns for self-propelled ones in Cairo, once these have reached Egypt. The regiment has to stay there until it is done; leaving breaks the refit off. The unit says which guns, how many Stages it takes and whether the new guns have to wait there with it.",
  },
  orgChart: {
    term: "Formation Organization Chart",
    definition:
      "The make-up of each kind of division, brigade and regiment: one place for each unit it may have assigned. An independent unit attached to a formation may be made part of it only into a free place of its own kind; lost units free their places. A Commonwealth brigade may also swap one of its battalions for another. Commonwealth armored formations change their make-up over the war; when one shrinks, its player picks the units that leave before moving anything that Game-Turn, or the weakest go.",
  },
  cp: {
    term: "Capability Points (CP)",
    definition:
      "The currency of action. Moving, fighting and most other activities cost CP. The computer tracks every point spent, so you only decide what to do.",
  },
  cpa: {
    term: "Capability Point Allowance (CPA)",
    definition:
      "How many CP a unit can spend in one Operations Stage without penalty. Spending more is possible in the full rules but wears the unit down.",
  },
  stage: {
    term: "Operations Stage",
    definition: "Each weekly Game-Turn is split into three Operations Stages of two to three days. Units get a fresh CPA at the start of each Stage.",
  },
  gameTurn: {
    term: "Game-Turn",
    definition: "One week of the campaign. A Game-Turn holds three Operations Stages.",
  },
  zoc: {
    term: "Zone of control",
    definition:
      "The hexes next to an enemy unit. In this prototype a unit that enters one must stop; the full rules are more detailed and will replace this.",
  },
  "terrain.desert": {
    term: "Open desert",
    definition: "Flat, firm ground. Easy going for every kind of unit, but there is no cover.",
  },
  "terrain.rough": {
    term: "Rough ground",
    definition: "Broken, rocky or soft ground. It costs more CP to cross, and more still for wheeled vehicles.",
  },
  "terrain.escarpment": {
    term: "Escarpment",
    definition: "A steep desert ridge. Expensive to cross except where a road climbs it, as on the coast road in the demo map.",
  },
  "terrain.town": {
    term: "Town",
    definition: "A settlement, port or fort. In this prototype it moves like open desert.",
  },
  voluntaryWithdrawal: {
    term: "Voluntary withdrawal",
    definition:
      "In the campaign the Commonwealth may send home a combat battalion that starts the Stage in Cairo or Alexandria near full strength. It scores half a victory point each Game-Turn it is away, at most three; bringing it back costs two points and it must then stay about six months.",
  },
  heldUnits: {
    term: "Held units",
    definition:
      "Units still refitting or recalled in a hurry when a scenario opens. They stay where they are until released; the scenario says how many battalions may be released each Stage and from when, and broken-down tank battalions first need most of their tanks repaired.",
  },
  "terrain.sea": {
    term: "Sea",
    definition: "Land units cannot enter sea hexes.",
  },
};
