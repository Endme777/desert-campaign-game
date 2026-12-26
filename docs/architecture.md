# Architecture notes

What the code is built on.

## Engine rules (packages/engine)

- **Commands in, events out.** `apply(content, state, command)` validates a
  command against the pending decision and returns a new state plus events.
  It never mutates its input.
- **Only decisions stop play.** After each command the engine computes
  `state.pending`. Any phase in which the side to act has nothing to choose is
  skipped automatically (a `PhaseSkipped` event records it).
- **Deterministic.** Dice come from `rng.ts`, whose state lives in
  `GameState`. The engine never calls `Math.random` or reads the clock.
- **Per-side views.** `viewFor(state, side)` hides the enemy's log-sheet
  details and the dice state. The AI only ever sees its own view.
- **No browser code.** The engine's `tsconfig.json` has no DOM library and no
  ambient types, so importing browser or Node APIs fails the type check.

## Hex ids

Hex ids look like `C4022`: map section, then two digits that increase
northward, then two digits that increase eastward. Column 34 of one section
is column 01 of the next.

Odd rows lie half a hex further west. Our own grid is described in
`tools/scenarios/make_map.py`.

## The tutorials (packages/client/src/lessons.ts)

- There are three: first steps (`tutorial.ts`), supply (`tutorialSupply.ts`, the Logistics
  Game) and air (`tutorialAir.ts`, the Air Game). `LESSONS` gives each its battle, its rules,
  its dice and its steps. A copy without the rules for a lesson does not offer it.
- Each is a real battle on one small map (`packages/content/src/tutorial.ts`),
  with the rules and ratings of the first scenario and fixed dice.
- `tutorial.ts` also holds what all of them share. A list of steps is what the coach says. A step ends when its `done` holds, is passed over
  when its `gone` holds, and never stops the player from doing something else. When the
  game asks for something a step does not speak about, a word from `ASIDES` steps in.
- `parts` names buttons to ring: the ones with that name in `data-teach`. Keep those
  attributes when you rework a panel; `tutorial.test.ts` looks for them. `lessons.test.ts`
  plays the lessons on supply and the air as the coach says.

## Games with others (packages/client/src/multi)

- **One browser is the host.** `Host` holds the whole game, checks every order
  and lets the computer play a side without players. It knows neither network
  nor screen: players reach it over a `Wire`, its own player too.
- **Only a side's view leaves it.** `shownTo` and `eventsFor` decide what a side
  is told. A state with `seenBy` is such a view; `viewFor` hands it back as it is.
- **Every order has a post.** `roles.ts` lists the posts of each kind of command.
  A new command does not compile until it has one.
- **`Table` is a player's seat** in their own browser. It survives a lost
  connection; the host then sends what was missed.
- **Browsers meet by codes.** `network.ts` makes an invitation and a reply, which
  the players send each other themselves; no server introduces them. Each browser
  only asks a public address server (STUN) for its own address. While the
  reply is on its way, `knock` keeps the player's browser from giving up. After that
  `pack.ts` compresses the messages and cuts them into pieces.

## In-game guide

`packages/content/src/glossary.ts` holds rule-term definitions in our own
words. In the client, wrap any rule word in `<Term id="...">` to give it a
hover definition.
