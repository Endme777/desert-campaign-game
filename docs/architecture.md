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

## In-game guide

`packages/content/src/glossary.ts` holds rule-term definitions in our own
words. In the client, wrap any rule word in `<Term id="...">` to give it a
hover definition.
