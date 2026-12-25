# For developers

```sh
pnpm dev                 # run the game at http://localhost:5173
pnpm test                # all tests
pnpm typecheck           # TypeScript strict checks for every package, and the scenario files against the types
pnpm build               # static build in packages/client/dist
node tools/guard.mjs     # looks for material that must stay out
```

One package's tests: `node_modules/.bin/vitest run packages/engine`.

## Where things are

```
packages/
  engine/      Rules engine: plain TypeScript, no DOM, seeded dice
  ai/          Computer players; depends only on the engine
  client/      The game in the browser: PixiJS hex map, React panels
  content/
    data/      Map and scenarios, written by tools/scenarios
    guide/     In-game rules guide
    src/       Loader, glossary and the invented demo
tools/
  scenarios/   Scripts that write the map and the scenarios
  runner/      Long test games in the background (docs/test-runner.md)
  geography/   Cuts the coastlines from Natural Earth
  guard.mjs    Keeps material of the tabletop original out
```

More in [architecture.md](architecture.md), [test-runner.md](test-runner.md)
and [open-items.md](open-items.md).

Core principle: automate everything that is not a player decision.

## Changing the map or a scenario

The files in `packages/content/data` are written by scripts and not edited by hand:

```sh
python tools/scenarios/make_crusader_1941.py    # all scenarios, the map files and the wells
python tools/scenarios/make_map.py <heights.nc> tools/scenarios/map.json    # only when the map itself changes
```

`map.json` is the whole map. `numbers.json` holds the numbers of the rules under
our own names for troops and weapons, `formations.py` which units belong to each
kind of formation, and `pilots.py` when new pilots come. Say in the script where a unit, date or
figure comes from, mark estimates "est.", and list new sources in
[sources.md](sources.md).

## What must stay out

The numbers of the rules follow an older tabletop wargame. Its rules text, map,
unit lists, set-ups, artwork and chart layouts must not come in, in files or in
commit messages: write everything in your own words, take units and positions
from history books, and the map from open geographic data. Never have the
original open while writing them.

Switch the guard on in every clone:

```sh
git config core.hooksPath tools/hooks
```

If you own the original's data, `tools/guard.mjs` says how to have it compared
as well.
