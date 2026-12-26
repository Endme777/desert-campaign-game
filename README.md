# Desert Campaign

A free game of the desert war in North Africa, 1940 to 1943, in the browser.
You command the Axis or the Commonwealth, and the computer plays the other side
and does all the bookkeeping. Or play with others: one player for each side, or a
team that shares out the posts of its staff. One player's browser hosts the game,
and the others join with an invitation code sent by any chat or mail.

**[Play it in the browser](https://endme777.github.io/desert-campaign-game/)**

There are eight scenarios: the Italian advance into Egypt in September 1940, the
whole campaign up to February 1941, Rommel's race to Tobruk from March to June
1941, Crusader, the relief of Tobruk in the winter of 1941, the battle of El
Alamein in October 1942, the same battle with the long retreat after it, and the
whole war up to December 1942, from September 1940 or from March 1941.

New to it? **Start the tutorial** on the start page plays a small practice battle with
you, step by step. Two more teach supply (the Logistics Game) and the air war (the Air
Game).

The game can be played with the mouse, the keyboard or a touch screen. Press **?** in a
game for the keys. **Options**, under "Reading and handling", has larger text, colors
for the color-blind, less motion, and moves that take a second click.

## Run it yourself

Install [Node.js](https://nodejs.org) 22 or later, then run this in the project
folder:

```sh
corepack enable
pnpm install
pnpm dev
```

Open the address it prints. `pnpm test` runs the tests.

## Licence

The code is under the [GNU GPL v3 or later](LICENSE). The rules guide, map,
units and scenarios in `packages/content` are our own work under
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). The way the game
plays, with many of its numbers, follows an older tabletop wargame, and so does
the pace at which replacements reach each side; we claim no rights in those
numbers. Sources and credits are in
[docs/sources.md](docs/sources.md).
