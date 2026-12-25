import { describe, expect, it } from "vitest";
import { airAvailable, apply, createGame, hexDistance, logisticsAvailable, mapIndex, neighbourIds, setupHexes, setupProblems, setupUnits } from "@desert/engine";
import type { Command, GameContent, GameOptions } from "@desert/engine";
import { checkInvariants, createAi, decideLegal, DEFAULT_AI_SETTINGS, selfPlay } from "@desert/ai";
import { availableContent, demoContent } from "../src/index.js";

describe("demo content", () => {
  it("builds a valid map with every place, road and unit on land", () => {
    const idx = mapIndex(demoContent);
    for (const p of demoContent.map.places) expect(idx.hexes.get(p.hex)?.terrain.water).toBeFalsy();
    for (const [a, b] of demoContent.map.roads) {
      expect(idx.hexes.get(a)?.terrain.water).toBeFalsy();
      expect(idx.hexes.get(b)?.terrain.water).toBeFalsy();
    }
    const { state } = createGame(demoContent, 1);
    for (const u of Object.values(state.units)) expect(idx.hexes.get(u.hex)?.terrain.water).toBeFalsy();
  });
});

describe("every scenario", () => {
  for (const content of availableContent) {
    it(`puts every place and starting unit of ${content.scenario.name} on land`, () => {
      const idx = mapIndex(content);
      const wet = (hex: string) => idx.hexes.get(hex)?.terrain.water ?? false;
      expect(content.map.places.filter((p) => wet(p.hex)).map((p) => p.name)).toEqual([]);
      const { state } = createGame(content, 1);
      expect(Object.values(state.units).filter((u) => wet(u.hex)).map((u) => u.id)).toEqual([]);
    });
  }
});

describe("every map", () => {
  for (const content of availableContent) {
    it(`has no holes and only drawable terrain in ${content.scenario.name}`, () => {
      const hexes = content.map.hexes;
      // Every hex has a terrain the game knows, so the map can draw it.
      expect(Object.entries(hexes).filter(([, t]) => !content.terrain[t]).map(([h]) => h)).toEqual([]);
      // A hex missing from the map with five or six neighbours on it is a hole in the trace, drawn as a black gap.
      const holes = new Set<string>();
      for (const h of Object.keys(hexes))
        for (const n of neighbourIds(h))
          if (!(n in hexes) && neighbourIds(n).filter((m) => m in hexes).length >= 4) holes.add(n);
      expect([...holes].sort()).toEqual([]);
      // Roads, tracks and railroads join neighbouring hexes on the map.
      for (const [a, b] of [...content.map.roads, ...content.map.tracks, ...content.map.railroads]) {
        expect(a in hexes && b in hexes, `${a}-${b}`).toBe(true);
        expect(hexDistance(a, b), `${a}-${b}`).toBe(1);
      }
    });
  }
});

/** Long scenarios are played only this far here; the full length is left to the self-play report. */
const TEST_TURNS = 8;
/** The whole war begins like shorter scenarios, which are played here already: two weeks will do. */
const testTurns = (c: GameContent) => (c.id.startsWith("full-war") ? (c.scenario.firstTurn ?? 1) + 1 : TEST_TURNS);

describe("computer against computer", () => {
  for (const full of availableContent) {
    const content = full.scenario.lastTurn > testTurns(full) ? { ...full, scenario: { ...full.scenario, lastTurn: testTurns(full) } } : full;
    for (const seed of [1, 2]) {
      it(`plays ${content.scenario.name} to the end without breaking a rule (seed ${seed})`, () => {
        const r = selfPlay(content, seed);
        expect(r.problems).toEqual([]);
        expect(r.state.result).not.toBeNull();
      }, 600_000);
    }
    if (logisticsAvailable(content)) {
      it(`plays ${content.scenario.name} with the Logistics Game to the end without breaking a rule`, () => {
        const r = selfPlay(content, 1, {}, 20_000, { logistics: true });
        expect(r.problems).toEqual([]);
        expect(r.state.result).not.toBeNull();
      }, 600_000);
    }
    if (logisticsAvailable(content) && airAvailable(content)) {
      it(`plays ${content.scenario.name} with the Logistics and Air Games to the end without breaking a rule`, () => {
        const r = selfPlay(content, 2, {}, 20_000, { logistics: true, air: true });
        expect(r.problems).toEqual([]);
        expect(r.state.result).not.toBeNull();
      }, 600_000);
    }
  }
});

describe("setting up yourself", () => {
  for (const content of availableContent) {
    if (!content.scenario.setup) continue;
    for (const [mode, options] of [["Land Game", {}], ["Logistics Game", { logistics: true }], ["Air Game", { logistics: true, air: true }]] as const) {
      it(`has a legal suggestion and room to choose in ${content.scenario.name}, ${mode}`, () => {
        if ("logistics" in options && !logisticsAvailable(content)) return;
        if ("air" in options && !airAvailable(content)) return;
        let { state } = createGame(content, 1, { ...options, setup: ["axis", "commonwealth"] });
        const usual = createGame(content, 1, options).state;
        for (const side of ["axis", "commonwealth"] as const) {
          const p = state.pending;
          if (p.kind !== "setup") break;
          expect(p.side).toBe(side);
          expect(setupProblems(content, state)).toEqual([]);
          for (const g of new Set(p.pieces.map((x) => x.group))) {
            const free = (x: (typeof p.pieces)[number]) => (x.what === "points" ? setupUnits(state, x.id).length : setupHexes(content, state, x.id).size) > 0;
            expect(p.pieces.some((x) => x.group === g && free(x)), g).toBe(true);
          }
          const r = apply(content, state, { type: "FinishSetup", side });
          if (!r.ok) throw new Error(r.error);
          state = r.state;
        }
        expect(state).toEqual(usual);
      });
    }
  }

  // The player's own choices must hold up in play: everything moved somewhere else first, then the first Stage.
  const italian = availableContent.find((c) => c.id === "italian-campaign-1940");
  if (italian) {
    const setUp = (options: GameOptions) => {
      let { state } = createGame(italian, 3, { ...options, setup: ["axis", "commonwealth"] });
      const go = (cmd: Command) => {
        const r = apply(italian, state, cmd);
        if (!r.ok) throw new Error(`${cmd.type}: ${r.error}`);
        state = r.state;
      };
      let moved = 0;
      while (state.pending.kind === "setup") {
        const { side, pieces } = state.pending;
        // Trucks last, so that they are not left without the unit or dump they started with.
        for (const x of [...pieces].sort((a, b) => Number(a.what === "convoy") - Number(b.what === "convoy"))) {
          if (x.what === "points") {
            go({ type: "PlaceSetup", side, pieceId: x.id, unitId: setupUnits(state, x.id)[0]!.id });
            continue;
          }
          const hexes = [...setupHexes(italian, state, x.id)].sort();
          const hex = hexes[Math.floor(hexes.length / 3)];
          if (!hex) continue;
          const convoy = state.logistics?.convoys.find((c) => c.id === x.id);
          go({ type: "PlaceSetup", side, pieceId: x.id, hex, ...(convoy ? { trucks: { ...convoy.trucks, medium: 10 } } : {}) });
          moved++;
        }
        go({ type: "FinishSetup", side });
      }
      expect(moved).toBeGreaterThan(20);
      expect(checkInvariants(italian, state)).toEqual([]);
      return state;
    };
    for (const [mode, options] of [["Land Game", {}], ["Logistics and Air Games", { logistics: true, air: true }]] as const) {
      it(`plays on from a changed set-up, ${mode}`, () => {
        let state = setUp(options);
        const ais = { axis: createAi("axis", DEFAULT_AI_SETTINGS, italian), commonwealth: createAi("commonwealth", DEFAULT_AI_SETTINGS, italian) };
        for (let n = 0; n < 4000 && state.pending.kind !== "gameOver" && state.clock.stage < 2; n++) {
          const { result: r } = decideLegal(italian, state, ais[state.pending.side]);
          if (!r?.ok) throw new Error(r ? r.error : `no answer to ${state.pending.kind}`);
          state = r.state;
        }
        expect(state.clock.stage).toBe(2);
        expect(checkInvariants(italian, state)).toEqual([]);
      }, 120_000);
    }
  }
});
