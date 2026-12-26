/**
 * The game session as the browser sees it: the human plays one side, the
 * computer the other. The session applies the human's commands, then lets
 * the computer answer every decision that is its own, so play only ever
 * stops for the human. With animation on, the computer's commands are
 * applied one at a time with a short pause, so its moves can be watched;
 * with it off, play jumps straight to the next report.
 *
 * Saving: the session keeps a snapshot of the state at the start of each
 * Game-Turn, and only that snapshot can be saved, so a saved game always
 * starts a fresh turn. There is no undo.
 *
 * In a game for several players the host runs the game (see multi/): the session then sends the orders there and
 * shows the steps that come back, each with the state as the player's side sees it.
 */
import { edition } from "@desert/content";
import { useCallback, useEffect, useRef, useState } from "react";
import type { CombatOrders, Command, GameContent, GameEvent, GameOptions, GameState, HexId, Side, Topic } from "@desert/engine";
import { apply, createGame, hiddenRaider, upgradeState, viewFor } from "@desert/engine";
import type { Ai } from "@desert/ai";
import { decideLegal } from "@desert/ai";
import type { Chronicle } from "./chronicle";
import { addBattles, addFrame, addPage, EMPTY, writePage } from "./chronicle";
import { isPrivateToEnemy } from "./describe";
import type { CombatReport, FightRecord } from "./combatReport";
import { linkReports, reportsOf } from "./combatReport";
import type { OrdersGiven } from "./combatOrders";
import { ordersOf } from "./combatOrders";
import type { Step } from "./multi/protocol";
import type { Link } from "./multi/table";

export interface LogEntry {
  readonly n: number;
  readonly event: GameEvent;
}

/** What happened in one or more Operations Stages, shown when play returns to the human. */
export interface StageReport {
  readonly title: string;
  readonly events: readonly GameEvent[];
  readonly state: GameState;
  readonly final: boolean;
}

export interface TurnSnapshot {
  readonly turn: number;
  readonly state: GameState;
  readonly chronicle: Chronicle;
}

export interface Session {
  readonly state: GameState;
  readonly log: readonly LogEntry[];
  readonly error: string | null;
  /** True while the computer is still playing (animated). */
  readonly busy: boolean;
  /** An order is on its way to the host and not yet answered. */
  readonly sending: boolean;
  /** The number of the open decision in a game for several players; 0 otherwise. */
  readonly on: number;
  /** The last unit move, for the map to highlight. */
  readonly lastMove: readonly HexId[] | null;
  readonly report: StageReport | null;
  readonly turnStart: TurnSnapshot | null;
  /** Combat events since the player last closed the results window, in order. */
  readonly fight: readonly GameEvent[];
  /** The after-combat reports on those battles, ready when they are over. */
  readonly fightReports: readonly CombatReport[];
  /** True when those battles are over and their results wait to be seen; the computer pauses meanwhile. */
  readonly fightDone: boolean;
  /** The same battles, one record for each combat segment, with the position and orders it began with. */
  readonly fightRecords: readonly FightRecord[];
  /** The war diary and the positions for the replay. */
  readonly chronicle: Chronicle;
  dispatch(cmd: Command): void;
  dismissReport(): void;
  dismissFight(): void;
}

const MAX_LOG = 800;

const FIGHT_EVENTS = new Set<GameEvent["type"]>(["Barrage", "RetreatedBeforeAssault", "AntiArmor", "CloseAssault", "Retreated", "ZocFallback", "UnitEliminated", "HeadquartersLeft", "BattalionsLost", "PrisonersTaken", "AmmoShort", "AmmoSpent"]);

/**
 * The combat events of one command: none if it held no combat, and nothing from the phases that follow it.
 * `midway`: the command is part of a combat that stops for somebody's choice, so whatever it tells belongs to that.
 */
export function fightEvents(events: readonly GameEvent[], midway = false): GameEvent[] {
  const end = events.findIndex((e) => e.type === "PhaseEnded" || e.type === "StageStarted");
  const own = (end < 0 ? events : events.slice(0, end)).filter((e) => FIGHT_EVENTS.has(e.type));
  return midway || own.some((e) => e.type !== "UnitEliminated" && e.type !== "HeadquartersLeft" && e.type !== "BattalionsLost" && e.type !== "PrisonersTaken" && e.type !== "AmmoSpent") ? own : [];
}

/**
 * Assaults ordered that never took place, though the enemy still holds the hex. `events` has to be the whole combat:
 * one that stops for somebody's choice comes in several parts, and the assault may be in any of them.
 */
export function calledOff(orders: CombatOrders, events: readonly GameEvent[], after: GameState): HexId[] {
  return orders.assaults
    .map((a) => a.target)
    .filter((h) => !events.some((e) => e.type === "CloseAssault" && e.target === h) && Object.values(after.units).some((u) => u.hex === h && u.side !== orders.side));
}

interface Init {
  readonly state: GameState;
  readonly events: readonly GameEvent[];
  readonly chronicle?: Chronicle;
  /** The start of the Game-Turn, when play goes on from the middle of one. */
  readonly turnStart?: TurnSnapshot | null;
}

export function newGame(content: GameContent, seed: number, options: GameOptions = {}): Init {
  return createGame(content, seed, options);
}

export function useSession(content: GameContent, start: Init, human: Side, ai: Ai, animate: boolean, delayMs: number, asks: readonly Topic[] = [], link?: Link, firstOn = 0): Session {
  const [state, setState] = useState<GameState>(start.state);
  const [log, setLog] = useState<LogEntry[]>(() => toLog([], start.events));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [lastMove, setLastMove] = useState<readonly HexId[] | null>(null);
  const [report, setReport] = useState<StageReport | null>(null);
  const chronicle = useRef<Chronicle | null>(null);
  chronicle.current ??= start.chronicle ?? addFrame(EMPTY, content, start.state, human);
  /** Events of the Game-Turn now running, for its page in the war diary. */
  const thisTurn = useRef<GameEvent[]>([...start.events]);
  const [turnStart, setTurnStart] = useState<TurnSnapshot | null>(() => start.turnStart ?? ({ turn: start.state.clock.turn, state: start.state, chronicle: chronicle.current! }));
  const [fightRecords, setFightRecords] = useState<readonly FightRecord[]>([]);
  /** The combat now being fought, until its report is written. */
  const fighting = useRef<FightRecord | null>(null);
  const [fightReports, setFightReports] = useState<readonly CombatReport[]>([]);
  const [fight, setFight] = useState<readonly GameEvent[]>([]);
  const fightDone = fight.length + fightReports.length > 0 && !midFight(state);
  const held = useRef(false);
  held.current = fightDone;
  // Events since the last report the human saw.
  const unseen = useRef<GameEvent[]>([]);
  const stagesSeen = useRef(0);
  const timer = useRef<number | null>(null);
  /** The state after the last command, which may be newer than the one on the screen. */
  const latest = useRef(start.state);
  const [sending, setSending] = useState(false);
  /** The same, known at once: a second click may come before the screen is redrawn. */
  const underway = useRef(false);
  const on = useRef(firstOn);
  const live = useRef({ ai, animate, delayMs, human, asks });
  live.current = { ai, animate, delayMs, human, asks };
  /** The state with the choices the player wants to make in it; a command waiting for an answer keeps its own. */
  const asking = (s: GameState): GameState => (s.resume ? s : { ...s, asks: { ...s.asks, [live.current.human]: live.current.asks } });

  const stop = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => stop, []);

  /** Record the result of one command. */
  const record = useCallback((prev: GameState, next: GameState, events: readonly GameEvent[], { given, announced: known }: OrdersGiven) => {
    const me = live.current.human;
    latest.current = next;
    setState(next);
    setLog((old) => toLog(old, events));
    for (const e of events) {
      const mover = e.type === "UnitMoved" ? next.units[e.unitId] : undefined;
      if (e.type === "UnitMoved" && !(mover && hiddenRaider(mover, live.current.human))) setLastMove(e.path);
      if (e.type === "StageStarted") {
        stagesSeen.current++;
        if (e.clock.stage === 1) {
          const past = e.clock.turn - 1;
          const told = thisTurn.current.splice(0);
          // Nothing to tell before the first Game-Turn, and a game loaded before this Stage has its page already.
          if (past >= content.scenario.firstTurn && chronicle.current!.pages.at(-1)?.turn !== past) chronicle.current = addPage(chronicle.current!, writePage(content, prev, me, past, told));
        }
        chronicle.current = addFrame(chronicle.current!, content, next, me);
        const now = { turn: e.clock.turn, state: next, chronicle: chronicle.current };
        if (e.clock.stage === 1) setTurnStart((old) => (old?.turn === now.turn ? old : now));
      }
      thisTurn.current.push(e);
      if (e.type === "GameEnded") {
        chronicle.current = addPage(addFrame(chronicle.current!, content, next, me), writePage(content, prev, me, prev.clock.turn, thisTurn.current.splice(0)));
      }
    }
    if (prev.pending.kind === "setup") {
      // Saving keeps the set-up as it stands; the replay begins with the forces where they were put.
      chronicle.current = addFrame(EMPTY, content, next, me);
      setTurnStart({ turn: next.clock.turn, state: next, chronicle: chronicle.current });
    } else if (next.clock.turn > prev.clock.turn && !events.some((e) => e.type === "StageStarted")) {
      // With the Air or Logistics Game a Game-Turn opens with decisions before its first Stage: the save holds those too.
      const page = writePage(content, prev, me, prev.clock.turn, [...thisTurn.current]);
      setTurnStart({ turn: next.clock.turn, state: next, chronicle: addPage(chronicle.current!, page) });
    }
    unseen.current.push(...events);
    // Units destroyed are gone from the new state, so the owner is looked up in the old one.
    const fought = fightEvents(events.filter((e) => !isPrivateToEnemy(e, prev, me)), !!given && (!!fighting.current || midFight(prev) || midFight(next)));
    if (fought.length > 0) {
      setFight((old) => [...old, ...fought]);
      const old = fighting.current;
      const now: FightRecord = old
        ? { ...old, orders: given && !old.orders.includes(given) ? [...old.orders, given] : old.orders, events: [...old.events, ...fought] }
        : { before: viewFor(prev, me, content).state, orders: given ? [given] : [], events: fought };
      fighting.current = now;
      setFightRecords((all) => (old ? [...all.slice(0, -1), now] : [...all, now]));
    }
    if (midFight(next) || (!given && !fighting.current)) return;
    // The player's own assaults, and those of the enemy that were announced, which came to nothing.
    const announced = given && (known || given.side === me) ? given : null;
    const done = fighting.current ?? { before: viewFor(prev, me, content).state, orders: given ? [given] : [], events: [] };
    const off = announced ? calledOff(announced, [...done.events, ...events], next) : [];
    fighting.current = null;
    if (done.events.length + off.length === 0) return;
    // When the Stage ended with the same command, cohesion has changed for other reasons too.
    const clean = !events.some((e) => e.type === "StageStarted" || e.type === "GameEnded");
    const reports = reportsOf(content, done, clean ? viewFor(next, me, content).state : null, me, off, (chronicle.current!.battles?.at(-1)?.id ?? 0) + 1);
    linkReports(reports, done.events);
    chronicle.current = addBattles(chronicle.current!, reports);
    setFightReports((old) => [...old, ...reports]);
  }, [content]);

  /** Show what happened since the last report, if a Stage has finished since. */
  const maybeReport = useCallback((now: GameState) => {
    const events = unseen.current;
    const ended = now.pending.kind === "gameOver";
    const finishedStages = events.filter((e) => e.type === "StageStarted").length;
    if (!ended && finishedStages === 0) return;
    // Keep the events of the Stage now running for the next report.
    let cut = events.length;
    if (!ended) {
      for (let i = events.length - 1; i >= 0; i--) {
        if (events[i]!.type === "StageStarted") {
          cut = i;
          break;
        }
      }
    }
    const done = events.slice(0, cut);
    unseen.current = events.slice(cut);
    if (done.length === 0 && !ended) return;
    // Nothing has been played yet before the first Stage.
    const first = start.state.clock;
    if (!ended && now.clock.turn === first.turn && now.clock.stage === first.stage) return;
    const c = now.clock;
    const title = ended ? "The scenario is over" : `Report before Game-Turn ${c.turn}, Stage ${c.stage}`;
    setReport({ title, events: done, state: now, final: ended });
  }, [start.state]);

  /** Let the computer play until the human must decide. */
  const runComputer = useCallback(
    (from: GameState) => {
      stop();
      const { ai: comp, animate: anim, delayMs: delay, human: me } = live.current;
      const step = (s: GameState): GameState | null => {
        const p = s.pending;
        if (p.kind === "gameOver" || p.side === me) return null;
        const { cmd, result: r } = decideLegal(content, asking(s), comp);
        if (!cmd || !r) throw new Error(`The computer did not answer a ${p.kind} decision`);
        if (!r.ok) throw new Error(`The computer sent an illegal command: ${r.error}`);
        record(s, r.state, r.events, ordersOf(s, cmd));
        return r.state;
      };
      if (!anim) {
        let s = from;
        for (let guard = 0; guard < 5000; guard++) {
          const next = step(s);
          if (!next) break;
          s = next;
        }
        maybeReport(s);
        setBusy(false);
        return;
      }
      setBusy(true);
      const tick = (s: GameState) => {
        if (held.current) {
          timer.current = window.setTimeout(() => tick(s), 100);
          return;
        }
        let next: GameState | null;
        try {
          next = step(s);
        } catch (e) {
          // Say so instead of waiting forever; a bug report can still be written.
          setError(`${e instanceof Error ? e.message : String(e)}. Please report this bug.`);
          setBusy(false);
          return;
        }
        if (!next) {
          setBusy(false);
          maybeReport(s);
          return;
        }
        // Moves are worth watching; other steps go by quickly.
        const p = s.pending;
        const wait = p.kind === "movement" ? delay : delay / 3;
        timer.current = window.setTimeout(() => tick(next), wait);
      };
      tick(from);
    },
    [content, record, maybeReport],
  );

  // The computer may have the first decision.
  const started = useRef(false);
  useEffect(() => {
    if (started.current || link) return;
    started.current = true;
    runComputer(start.state);
  }, [runComputer, start.state, link]);

  // The host's steps, shown one after the other: the other side's at the pace of the computer's moves, one's own at once.
  useEffect(() => {
    if (!link) return;
    const steps: Step[] = [];
    let timer: number | null = null;
    const wait = (ms: number) => {
      setBusy(true);
      timer = window.setTimeout(() => {
        timer = null;
        show();
      }, ms);
    };
    const show = () => {
      while (steps.length > 0) {
        if (held.current) return wait(100);
        const s = steps.shift()!;
        const { human: me, animate: anim, delayMs: delay } = live.current;
        const prev = latest.current;
        // What was refused before belongs to a decision that is over.
        if (s.on !== on.current && !underway.current) setError(null);
        on.current = s.on;
        record(prev, s.state, s.events, { given: s.given ?? null, announced: !!s.announced });
        // A battle this has ended is on the screen with the next drawing, and holds up what follows.
        if (steps.length > 0 && !midFight(s.state) && s.events.some((e) => FIGHT_EVENTS.has(e.type))) return wait(100);
        if (anim && s.side !== me && s.state.pending.kind !== "gameOver" && s.state.pending.side !== me) return wait(prev.pending.kind === "movement" ? delay : delay / 3);
      }
      setBusy(false);
      const p = latest.current.pending;
      if (p.kind === "gameOver" || p.side === live.current.human) maybeReport(latest.current);
    };
    const stopListening = link.listen((step) => {
      steps.push(step);
      if (timer === null) show();
    });
    return () => {
      stopListening();
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [link, record, maybeReport]);

  const dispatch = useCallback(
    (cmd: Command) => {
      // A second click before the screen is redrawn answers a decision that is already taken.
      if (busy || latest.current !== state) return;
      if (link) {
        if (underway.current) return;
        underway.current = true;
        setSending(true);
        setError(null);
        void link.order(cmd, on.current).then((refused) => {
          underway.current = false;
          setSending(false);
          if (refused) setError(refused);
        });
        return;
      }
      const r = apply(content, asking(state), cmd);
      if (!r.ok) {
        setError(r.error);
        return;
      }
      setError(null);
      record(state, r.state, r.events, ordersOf(state, cmd));
      runComputer(r.state);
      if (r.state.pending.kind !== "gameOver" && r.state.pending.side === live.current.human) maybeReport(r.state);
    },
    [busy, content, state, record, runComputer, maybeReport, link],
  );

  return { state, log, error, busy, sending, on: on.current, lastMove, report, turnStart, fight, fightReports, fightDone, fightRecords, chronicle: chronicle.current, dispatch, dismissReport: () => setReport(null), dismissFight: () => {
      setFight([]);
      setFightReports([]);
      setFightRecords([]);
    },
  };
}

/** Is a combat waiting for somebody's choice? */
const midFight = (s: GameState) => !!s.pendingCombat || !!s.resume || s.pending.kind === "question";

function toLog(old: readonly LogEntry[], events: readonly GameEvent[]): LogEntry[] {
  let n = old.length > 0 ? old[old.length - 1]!.n : 0;
  const added = events.map((event) => ({ n: ++n, event }));
  return [...old, ...added].slice(-MAX_LOG);
}

// ------------------------------------------------------------------ saves

export interface SavedGame {
  readonly id: string;
  readonly contentId: string;
  readonly contentSource: GameContent["source"];
  readonly scenarioName: string;
  readonly turn: number;
  readonly savedAt: string;
  readonly human: Side;
  readonly state: GameState;
  /** Absent in games saved before there was one. */
  readonly chronicle?: Chronicle;
  /** Set on a save the game made by itself: which game it belongs to. */
  readonly auto?: number;
}

const SAVE_KEY = "desert.saves.v1";

/** Saves the game makes by itself are kept apart, so that they never push out the player's own. */
const AUTO_KEY = "desert.autosaves.v1";
/** The latest Game-Turn of this many games. */
const AUTO_GAMES = 3;

export const listSaves = () => readSaves(SAVE_KEY);
export const listAutoSaves = () => readSaves(AUTO_KEY);

function readSaves(key: string): SavedGame[] {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as SavedGame[]).map((s) => ({ ...s, state: upgradeState(s.state) })) : [];
  } catch {
    return [];
  }
}

/** What became of a save: whether the browser kept it, and how many older ones had to go for want of room. */
export interface SaveResult {
  readonly kept: boolean;
  readonly dropped: number;
}

export function saveGame(content: GameContent, human: Side, snap: TurnSnapshot): SaveResult {
  const save = makeSave(content, human, snap);
  const all = [save, ...listSaves()].slice(0, 10);
  // No room: the older games give up their diaries before this one cannot be saved.
  const lean = all.map((s) => (s === save ? s : { ...s, chronicle: undefined }));
  if (store(SAVE_KEY, [all, lean])) return { kept: true, dropped: 0 };
  // The player's own saves come before those the game makes.
  const autos = listAutoSaves();
  store(AUTO_KEY, [[]]);
  if (store(SAVE_KEY, [all, lean])) return { kept: true, dropped: 0 };
  // Late in a long war a few saves fill the browser: the oldest of this scenario make room, then the oldest of the others.
  const rest = lean.slice(1);
  while (rest.length > 0) {
    const same = rest.map((s) => s.contentId).lastIndexOf(save.contentId);
    rest.splice(same >= 0 ? same : rest.length - 1, 1);
    if (store(SAVE_KEY, [[save, ...rest]])) return { kept: true, dropped: lean.length - 1 - rest.length };
  }
  store(AUTO_KEY, [autos]);
  return { kept: false, dropped: 0 };
}

/** Keeps the start of the Game-Turn without being asked, in place of this game's last one. */
export function autoSave(content: GameContent, human: Side, snap: TurnSnapshot, game: number) {
  const save: SavedGame = { ...makeSave(content, human, snap), id: `auto-${game}`, auto: game };
  const all = [save, ...listAutoSaves().filter((s) => s.auto !== game)].slice(0, AUTO_GAMES);
  store(AUTO_KEY, [all, all.map((s) => (s === save ? s : { ...s, chronicle: undefined })), [save], [{ ...save, chronicle: undefined }]]);
}

/** Stores the first of the lists there is room for. */
function store(key: string, lists: readonly (readonly SavedGame[])[]): boolean {
  for (const list of lists) {
    try {
      localStorage.setItem(key, JSON.stringify(list));
      return true;
    } catch {
      // A browser that keeps nothing for pages opened from disk, or a full store: the save can still go to a file.
    }
  }
  return false;
}

/** A save of the start of the Game-Turn, as kept in the browser and written to save files. */
export function makeSave(content: GameContent, human: Side, snap: TurnSnapshot): SavedGame {
  return {
    id: `${Date.now()}`,
    contentId: content.id,
    contentSource: content.source,
    scenarioName: content.scenario.name,
    turn: snap.turn,
    savedAt: new Date().toISOString(),
    human,
    state: snap.state,
    chronicle: snap.chronicle,
  };
}

const SAVE_FILE_KIND = "desert-campaign-save";

/** A save file holds the whole save, every field of it (optional ones included), under a marker of its kind. */
export function saveFileText(save: SavedGame): string {
  return JSON.stringify({ ...save, kind: SAVE_FILE_KIND });
}

/** The save in a save file, with every field it carries; the game state is brought up to this version. */
export function parseSaveFile(text: string): SavedGame {
  let data: (Partial<SavedGame> & { kind?: string }) | null = null;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`This file is damaged, or it is not a saved game file of ${edition.name}.`);
  }
  if (data?.kind !== SAVE_FILE_KIND || !data.state || !data.contentId) throw new Error(`This is not a saved game file of ${edition.name}.`);
  const { kind: _kind, ...save } = data;
  try {
    return { ...(save as SavedGame), state: upgradeState(data.state) };
  } catch {
    throw new Error("This saved game file is damaged and cannot be opened.");
  }
}

/** The same save as a file the player keeps: works where the browser keeps no storage for the page. */
export function downloadSave(save: SavedGame) {
  const blob = new Blob([saveFileText(save)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `desert-campaign-${save.contentId}-GT${save.turn}-${save.savedAt.slice(0, 16).replace(/[:T]/g, "-")}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

/** Reads a save file written by downloadSave. */
export async function readSaveFile(file: File): Promise<SavedGame> {
  return parseSaveFile(await file.text());
}

export function deleteSave(id: string) {
  store(SAVE_KEY, [listSaves().filter((s) => s.id !== id)]);
  store(AUTO_KEY, [listAutoSaves().filter((s) => s.id !== id)]);
}
