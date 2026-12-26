import type { ReactNode } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Command, GameContent, GameEvent, GameState, HexId, OptionalRules, Side, Trucks } from "@desert/engine";
import { startNotesFor } from "./startNotes.js";
import { airAvailable, battleGroupError, isMapHex, logisticsAvailable, otherSide, pathTo, pieceHex, setupAvailable, setupHexes, TOPICS, viewFor } from "@desert/engine";
import { createAi, DEFAULT_AI_SETTINGS } from "@desert/ai";
import { availableContent, edition } from "@desert/content";
import type { MapControl } from "./map/MapView";
import { MapView } from "./map/MapView";
import { useComfort } from "./comfort";
import { escapes, useEscape } from "./escape";
import { cycle, isTyping, keyAction } from "./keys";
import { Finder, KeysWindow, MapControls } from "./panels/MapControls";
import { frontLines } from "./map/front";
import { previewAttack, previewMove } from "./map/preview";
import type { MapViewId } from "./map/views";
import { mapView, supplyLayers } from "./map/views";
import { AttackTip, MoveTip } from "./panels/MapTips";
import { MapToolbar } from "./panels/MapToolbar";
import { setSound } from "./sound";
import type { Visuals } from "./visuals";
import { loadVisuals, storeVisuals } from "./visuals";
import type { SavedGame, SaveResult, Session, TurnSnapshot } from "./session";
import { nextStep, roundOf, type OrderQueue } from "./orderQueue";
import { autoSave, deleteSave, downloadSave, listAutoSaves, listSaves, makeSave, newGame, readSaveFile, saveGame, useSession } from "./session";
import { EventLog } from "./panels/EventLog";
import { SIDE_NAMES } from "./describe";
import { UnitPanel } from "./panels/UnitPanel";
import { StackBar } from "./panels/StackBar";
import { ForcesPanel } from "./panels/ForcesPanel";
import { UnitWindow } from "./panels/UnitWindow";
import { groupReach } from "./group";
import { counterFor, tooLate } from "./orders";
import type { OrdersDraft } from "./panels/DecisionPanel";
import { DecisionPanel } from "./panels/DecisionPanel";
import { placeCommand } from "./panels/SetupPanel";
import { BattleStage } from "./panels/BattleStage";
import type { DiaryView } from "./panels/Diary";
import { Diary } from "./panels/Diary";
import { NeedsPanel } from "./panels/NeedsPanel";
import { needsOf } from "./needs";
import { plurals } from "./plurals";
import type { Chronicle } from "./chronicle";
import { CombatReportWindow } from "./panels/CombatReport";
import { STEPS, stepName } from "./panels/steps";
import type { Options } from "./panels/OptionsPanel";
import { loadOptions, OptionsPanel, storeOptions } from "./panels/OptionsPanel";
import { ReportModal } from "./panels/ReportModal";
import { TurnBar } from "./panels/TurnBar";
import { Term } from "./panels/Term";
import { Guard, WindowGuard } from "./panels/Guard";
import { GuideView, openGuide } from "./panels/GuideView";
import { Multiplayer } from "./multi/Multiplayer";
import type { Table, TableView } from "./multi/table";
import { meAt } from "./multi/table";
import { mayAct, ROLE_INFO, rolesFor, rolesOfDecision, whoseDecision } from "./multi/roles";
import { WaitFor } from "./multi/WaitFor";
import { Coach, useCoach } from "./panels/Coach";
import type { Lesson } from "./lessons";
import { LESSONS } from "./lessons";
import { APP_VERSION, downloadBugReport, makeBugReport, readBugReport } from "./bugReport";

const DEFAULT_OPTIONS: Options = { ai: DEFAULT_AI_SETTINGS, animate: true, delayMs: 350, asks: TOPICS };

interface Running {
  readonly content: GameContent;
  /** The side the player commands; the computer plays the other. */
  readonly human: Side;
  readonly start: { state: GameState; events: readonly GameEvent[]; chronicle?: Chronicle; turnStart?: TurnSnapshot | null };
  readonly key: number;
  /** Which game this is, for the saves it makes by itself; a game loaded from one of them goes on with it. */
  readonly id: number;
  /** A practice battle, with the coach. */
  readonly lesson?: Lesson;
}

/** In the tutorial the game settles the choices in the middle of a battle by itself. */
const NO_QUESTIONS: Options["asks"] = [];

const start = (lesson: Lesson): Running => ({ content: lesson.content, human: "axis", start: newGame(lesson.content, lesson.seed, lesson.rules), key: Date.now(), id: 0, lesson });

/** The scenario a save or bug report belongs to. */
const contentOf = (id: string, source: GameContent["source"]) => [...availableContent, ...LESSONS.map((l) => l.content)].find((c) => c.id === id && c.source === source);

export function App() {
  const [options, setOptions] = useState<Options>(() => loadOptions(DEFAULT_OPTIONS));
  const [game, setGame] = useState<Running | null>(null);
  /** At a table with other players, or on the way to one. */
  const [together, setTogether] = useState(false);
  useEffect(() => storeOptions(options), [options]);
  const [visuals, setVisuals] = useState(loadVisuals);
  /** The running game as it last stood, kept outside it so that an error on its screen cannot lose it. */
  const now = useRef<Pick<Session, "state" | "chronicle" | "turnStart"> | null>(null);
  useEffect(() => storeVisuals(visuals), [visuals]);
  if (together) {
    return (
      <>
        <Multiplayer
          options={options}
          onQuit={() => setTogether(false)}
          screen={(content, table, view, tools, quit) => (
            <Game
              key={view.game!.key}
              now={now}
              id={0}
              content={content}
              human={meAt(view)!.side!}
              start={view.game!.start}
              options={options}
              onOptions={setOptions}
              visuals={visuals}
              onVisuals={setVisuals}
              onQuit={quit}
              party={{ table, view, tools }}
            />
          )}
        />
      </>
    );
  }
  if (!game) {
    return (
      <>
      <StartScreen
        onTogether={() => setTogether(true)}
        onTutorial={(lesson) => setGame(start(lesson))}
        options={options}
        onOptions={setOptions}
        visuals={visuals}
        onVisuals={setVisuals}
        onNew={(content, human, logistics, air, optional, setUp) =>
          setGame({ content, human, start: newGame(content, Math.floor(Math.random() * 1e9), { logistics, air, optional, ...(setUp ? { setup: [human] } : {}) }), key: Date.now(), id: Date.now() })
        }
        onLoad={(content, save) => setGame({ content, human: save.human ?? "axis", start: { state: save.state, events: [], ...(save.chronicle ? { chronicle: save.chronicle } : {}) }, key: Date.now(), id: save.auto ?? Date.now() })}
        onReport={(content, human, state) => setGame({ content, human, start: { state, events: [] }, key: Date.now(), id: Date.now() })}
      />
      <GuideView />
      </>
    );
  }
  const quit = () => {
    now.current = null;
    setGame(null);
  };
  return (
    <Guard
      key={game.key}
      fallback={(error) => {
        const last = now.current;
        const snap = last?.turnStart;
        return (
          <div className="start" role="alert">
            <h1>The game hit an error</h1>
            <p>Your game is still here. Press "Continue the game" to go on from where it stood.</p>
            <p className="error">{error.message}</p>
            <div className="row">
              <button disabled={!last} onClick={() => last && setGame({ ...game, start: { state: last.state, events: [], chronicle: last.chronicle, turnStart: last.turnStart }, key: Date.now() })}>
                Continue the game
              </button>
              <button className="secondary" disabled={!snap} onClick={() => snap && downloadSave(makeSave(game.content, game.human, snap))}>
                Save the start of the Game-Turn to a file
              </button>
              <button className="secondary" disabled={!last} onClick={() => last && downloadBugReport(makeBugReport(game.content, game.human, options.ai, `The screen failed: ${error.message}`, last.state, last.turnStart, []))}>
                Report a bug
              </button>
              <button className="secondary" onClick={quit}>
                Main menu
              </button>
            </div>
          </div>
        );
      }}
    >
      <Game now={now} id={game.id} content={game.content} human={game.human} start={game.start} options={options} onOptions={setOptions} visuals={visuals} onVisuals={setVisuals} onQuit={quit} {...(game.lesson ? { lesson: game.lesson, onLessonAgain: () => setGame(start(game.lesson!)) } : {})} />
    </Guard>
  );
}

const WEATHER_TEXT = { hot: "Hot weather over the whole map", sandstorm: "Sandstorm over map", rainstorm: "Rainstorm over map" } as const;

function weatherText(w: GameState["weather"]): string | null {
  if (!w || w.kind === "normal") return null;
  return w.kind === "hot" ? WEATHER_TEXT.hot : `${WEATHER_TEXT[w.kind]} ${w.sections.length === 1 ? "section" : "sections"} ${w.sections.join(", ")}`;
}

/** A build made for playtesters (`build:playtest`). */
const PLAYTEST = APP_VERSION.endsWith("-playtest");

function sourceLabel(c: GameContent): string {
  if (c.source !== "local") return "Demo: invented map and units";
  return PLAYTEST ? "Playtest scenario (the Logistics and Air Games are ticked for you)" : edition.data;
}

function StartScreen({
  onTogether,
  onTutorial,
  options,
  onOptions,
  visuals,
  onVisuals,
  onNew,
  onLoad,
  onReport,
}: {
  onTogether(): void;
  onTutorial(lesson: Lesson): void;
  options: Options;
  onOptions(o: Options): void;
  visuals: Visuals;
  onVisuals(v: Visuals): void;
  onNew(c: GameContent, human: Side, logistics: boolean, air: boolean, optional: OptionalRules, setUp: boolean): void;
  onLoad(c: GameContent, s: SavedGame): void;
  onReport(c: GameContent, human: Side, state: GameState): void;
}) {
  const [reportError, setReportError] = useState<string | null>(null);
  const allSaves = () => [...listSaves(), ...listAutoSaves()].sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  const [saves, setSaves] = useState(allSaves);
  const last = saves.flatMap((save) => {
    const content = availableContent.find((c) => c.id === save.contentId && c.source === save.contentSource);
    return content ? [{ save, content }] : [];
  })[0];
  const [human, setHuman] = useState<Side>("axis");
  // Playtesters start with every rule on.
  const allOn = () => (PLAYTEST ? Object.fromEntries(availableContent.filter((c) => c.source === "local").map((c) => [c.id, true])) : {});
  const [logistics, setLogistics] = useState<Record<string, boolean>>(allOn);
  const [air, setAir] = useState<Record<string, boolean>>(allOn);
  const [optional, setOptional] = useState<Record<string, OptionalRules>>({});
  const [setUp, setSetUp] = useState<Record<string, boolean>>({});
  const opt = (id: string) => optional[id] ?? {};
  /** Beginner: the Land Game, everything placed. Full rules: every part of the game, and the player's own set-up; optional rules stay a choice. */
  const preset = (c: GameContent, full: boolean) => {
    setLogistics({ ...logistics, [c.id]: full && logisticsAvailable(c) });
    setAir({ ...air, [c.id]: full && airAvailable(c) });
    setSetUp({ ...setUp, [c.id]: full });
    if (!full) setOptional({ ...optional, [c.id]: {} });
  };
  const airOn = (c: GameContent) => (air[c.id] ?? false) && airAvailable(c, logistics[c.id] ?? false);
  const setOpt = (id: string, key: keyof OptionalRules, on: boolean) => setOptional({ ...optional, [id]: { ...opt(id), [key]: on } });
  return (
    <div className="start">
      <h1>{edition.name} <span className="sub">v{APP_VERSION}</span></h1>
      <p className="sub">{edition.intro}</p>
      {last && (
        <div className="panel continue">
          <button onClick={() => onLoad(last.content, last.save)}>Continue your last game</button>
          <span>
            <strong>{last.save.scenarioName}</strong>, playing the {SIDE_NAMES[last.save.human ?? "axis"]}, from the start of Game-Turn {last.save.turn}
          </span>
        </div>
      )}
      <div className="start-columns">
      <div>
      <h2>New here?</h2>
      <div className="panel scenario">
        <p>Learn by playing: small practice battles in which every step is explained.</p>
        <ul className="lessons">
          {LESSONS.map((l) => (
            <li key={l.id}>
              <button className={l.id === "first" ? "" : "secondary"} onClick={() => onTutorial(l)}>
                {l.id === "first" ? "Start the tutorial" : `Tutorial: ${l.name}`}
              </button>
              <span>{l.about}</span>
            </li>
          ))}
        </ul>
      </div>
      <h2>Play with others</h2>
      <div className="panel scenario">
        <p>One player on each side, or teams in which everyone takes a post: Commander-in-Chief, Front-Line, Rear Area, Logistics or Air Commander.</p>
        <button onClick={onTogether}>Host or join a game</button>
      </div>
      <h2>New game</h2>
      <div className="field side-choice">
        <span>Play as</span>
        <select value={human} onChange={(e) => setHuman(e.target.value as Side)}>
          <option value="axis">the Axis (the computer plays the Commonwealth)</option>
          <option value="commonwealth">the Commonwealth (the computer plays the Axis)</option>
        </select>
      </div>
      {availableContent.map((c) => (
        <div key={`${c.source}:${c.id}`} className="panel scenario">
          <h3>{c.scenario.name}</h3>
          <p>{c.scenario.description}</p>
          {startNotesFor(c.scenario, human, !(logisticsAvailable(c) && (logistics[c.id] ?? false))).map((text, i) => (
            <p key={i} className="start-note" role="note">
              <strong>Note:</strong> {text}
            </p>
          ))}
          <p className="hint">{sourceLabel(c)}</p>
          {logisticsAvailable(c) && (
            <div className="row presets">
              <span className="hint">Tick for me:</span>
              <button className="secondary" title="The Land Game with everything placed for you" onClick={() => preset(c, false)}>
                Beginner
              </button>
              <button className="secondary" title="The Logistics and Air Games, and your own set-up. Optional rules stay as you have them." onClick={() => preset(c, true)}>
                Full rules
              </button>
            </div>
          )}
          {logisticsAvailable(c) && (
            <label className="check">
              <input type="checkbox" checked={logistics[c.id] ?? false} onChange={(e) => setLogistics({ ...logistics, [c.id]: e.target.checked })} />
              Play the full <Term id="logisticsGame">Logistics Game</Term>: supply dumps, truck convoys, fuel, ammunition, water and stores in points (otherwise{" "}
              <Term id="abstractLogistics">abstract supply units</Term>)
            </label>
          )}
          {airAvailable(c) && (
            <label className="check">
              <input
                type="checkbox"
                checked={airOn(c)}
                disabled={!airAvailable(c, logistics[c.id] ?? false)}
                onChange={(e) => setAir({ ...air, [c.id]: e.target.checked })}
              />
              Play the <Term id="airGame">Air Game</Term>: squadrons, pilots, air combat, flak, bombing and strafing, with either kind of supply (otherwise{" "}
              <Term id="abstractAir">abstract air rules</Term>)
            </label>
          )}
          {(() => {
            const withAir = airOn(c);
            const shifts = (c.scenario.historicalShifts ?? []).length > 0;
            if (!shifts && !airAvailable(c)) return null;
            return (
              <details className="options">
                <summary>Optional rules</summary>
                {shifts && (
                  <label className="check">
                    <input type="checkbox" checked={opt(c.id).historicalShifts ?? false} onChange={(e) => setOpt(c.id, "historicalShifts", e.target.checked)} />
                    <Term id="historicalShifts">Historical changes of assignment</Term>: units may join the formations they historically went to, in the month the arrival sheets give
                  </label>
                )}
                {airAvailable(c) && (
                  <label className="check">
                    <input type="checkbox" disabled={!withAir} checked={withAir && (opt(c.id).refitPerPlane ?? false)} onChange={(e) => setOpt(c.id, "refitPerPlane", e.target.checked)} />
                    <Term id="refitPerPlane">Refit plane by plane</Term>: two dice for each plane instead of one die for the squadron (Air Game)
                  </label>
                )}
                {airAvailable(c) && !c.scenario.noAces && (
                  <label className="check">
                    <input type="checkbox" disabled={!withAir} checked={withAir && (opt(c.id).aces ?? false)} onChange={(e) => setOpt(c.id, "aces", e.target.checked)} />
                    <Term id="aces">Make your own aces</Term>: pilots start unrated with no pilot reinforcements, and gain a rating point for every five kills (Air Game)
                  </label>
                )}
              </details>
            );
          })()}
          {setupAvailable(c, human) && (
            <label className="field side-choice">
              <Term id="setup">Starting positions</Term>
              <select value={setUp[c.id] ? "own" : "suggested"} onChange={(e) => setSetUp({ ...setUp, [c.id]: e.target.value === "own" })}>
                <option value="suggested">Suggested: ready to play</option>
                <option value="own">Choose myself, within the rules</option>
              </select>
            </label>
          )}
          <button
            onClick={() => {
              const withAir = airOn(c);
              const o = opt(c.id);
              onNew(c, human, logistics[c.id] ?? false, withAir, { historicalShifts: o.historicalShifts ?? false, refitPerPlane: withAir && (o.refitPerPlane ?? false), aces: withAir && (o.aces ?? false) }, setUp[c.id] ?? false);
            }}
          >
            Start
          </button>
        </div>
      ))}
      </div>
      <div>
      <h2>Options</h2>
      <OptionsPanel options={options} onChange={onOptions} visuals={visuals} onVisuals={onVisuals} />
      <h2>Saved game files</h2>
      <div className="panel scenario">
        <p className="hint">Open a game saved with "Save to file".</p>
        <input
          type="file"
          accept=".json,application/json"
          aria-label="Open a saved game file"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            try {
              const s = await readSaveFile(file);
              const content = availableContent.find((c) => c.id === s.contentId && c.source === s.contentSource);
              if (!content) throw new Error(`The scenario of this save (${s.scenarioName}) is not in this build.`);
              setReportError(null);
              onLoad(content, s);
            } catch (err) {
              setReportError(err instanceof Error ? err.message : String(err));
            }
          }}
        />
      </div>
      <h2>Bug reports</h2>
      <div className="panel scenario">
        <p className="hint">Open a bug report file to continue that game from where it was written (version {APP_VERSION}).</p>
        <input
          type="file"
          accept=".json,application/json"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            try {
              const r = await readBugReport(file);
              const content = contentOf(r.contentId, r.contentSource);
              if (!content) throw new Error(`The scenario of this report (${r.scenarioName}) is not in this build.`);
              setReportError(null);
              onReport(content, r.human, r.state);
            } catch (err) {
              setReportError(err instanceof Error ? err.message : String(err));
            }
          }}
        />
        {reportError && <p className="error">{reportError}</p>}
      </div>
      {saves.length > 0 && <h2>Saved games</h2>}
      {saves.map((s) => {
        const content = availableContent.find((c) => c.id === s.contentId && c.source === s.contentSource);
        return (
          <div key={s.id} className="panel scenario">
            <p>
              <strong>{s.scenarioName}</strong>, playing the {SIDE_NAMES[s.human ?? "axis"]}, start of Game-Turn {s.turn} · {s.auto !== undefined ? "saved automatically" : "saved"} {new Date(s.savedAt).toLocaleString()}
            </p>
            <div className="row">
              <button disabled={!content} onClick={() => content && onLoad(content, s)}>
                Load
              </button>
              <button
                className="secondary"
                onClick={() => {
                  deleteSave(s.id);
                  setSaves(allSaves());
                }}
              >
                Delete
              </button>
            </div>
            {!content && <p className="hint">This scenario's data is missing from this copy of the game.</p>}
          </div>
        );
      })}
      </div>
      </div>
    </div>
  );
}

function Game(props: { now: { current: Pick<Session, "state" | "chronicle" | "turnStart"> | null }; id: number; content: GameContent; human: Side; start: Running["start"]; options: Options; onOptions(o: Options): void; visuals: Visuals; onVisuals(v: Visuals): void; onQuit(): void; /** Given in a tutorial, with the way to start it over. */ lesson?: Lesson; onLessonAgain?(): void; party?: { readonly table: Table; readonly view: TableView; readonly tools: ReactNode } }) {
  const { content, options, visuals } = props;
  const HUMAN = props.human;
  const ai = useMemo(() => createAi(otherSide(HUMAN), options.ai, content), [options.ai, content, HUMAN]);
  const { party } = props;
  const tutorial = !!props.lesson;
  const session = useSession(content, props.start, HUMAN, ai, options.animate, options.delayMs, tutorial ? NO_QUESTIONS : options.asks, party?.table, party?.view.game?.start.on);
  const { state } = session;
  const { now, id: gameId, start } = props;
  useEffect(() => {
    now.current = { state, chronicle: session.chronicle, turnStart: session.turnStart };
  });
  // Every Game-Turn is saved as it begins; a new game only once something has been done in it.
  useEffect(() => {
    // With other players the host keeps the game.
    if (!party && !tutorial && session.turnStart && session.turnStart.state !== start.state) autoSave(content, HUMAN, session.turnStart, gameId);
  }, [session.turnStart, start.state, content, HUMAN, gameId, party, tutorial]);
  // The units picked, the first one leading; most of the time just one.
  const [picks, setPicks] = useState<readonly string[]>([]);
  const comfort = useComfort();
  /** Where the picked units go with the next click on the same hex, for those who have moves asked back. */
  const [aim, setAim] = useState<HexId | null>(null);
  const [showForces, setShowForces] = useState(false);
  const [managed, setManaged] = useState<string | null>(null);
  // Orders for several units, given one after the other as the game allows.
  const [queue, setQueue] = useState<OrderQueue | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** The unit moved last, until another click selects it again: a click on one's own troops then selects them instead of sending it there. */
  const [justMoved, setJustMoved] = useState<string | null>(null);
  const setSelected = useCallback((id: string | null) => {
    setPicks(id ? [id] : []);
    setJustMoved(null);
  }, []);
  const [hoverHex, setHoverHex] = useState<HexId | null>(null);
  const [selectedHex, setSelectedHex] = useState<HexId | null>(null);
  const [orders, setOrders] = useState<OrdersDraft>({});
  const [retreating, setRetreating] = useState<readonly string[]>([]);
  const [saved, setSaved] = useState<{ snap: Session["turnStart"]; result: SaveResult } | null>(null);
  const [setupPiece, setSetupPiece] = useState<string | null>(null);
  const [setupTrucks, setSetupTrucks] = useState<Trucks | null>(null);
  const [showOptions, setShowOptions] = useState(false);
  // A step shown in a large window can be set aside to look at the map; the next step opens large again.
  const [aside, setAside] = useState(false);
  const [focus, setFocus] = useState<{ hex: HexId; n: number } | null>(null);
  const [diary, setDiary] = useState<DiaryView | null>(null);
  /** The battle has been played out, or skipped: its report is next. */
  const [played, setPlayed] = useState(false);
  useEffect(() => {
    if (!session.fightDone) setPlayed(false);
  }, [session.fightDone]);
  const [oldReport, setOldReport] = useState<number | null>(null);
  const reopened = oldReport === null ? undefined : session.chronicle.battles?.find((b) => b.id === oldReport);
  // The newspaper comes out when a Game-Turn has ended, after the battles and the report.
  const pages = session.chronicle.pages.length;
  const [read, setRead] = useState(pages);
  const free = !session.report && !session.fightDone && !session.busy;
  useEffect(() => {
    if (pages <= read || !free) return;
    setRead(pages);
    if (visuals.diary && !tutorial) setDiary({ kind: "page", index: pages - 1 });
  }, [pages, read, free, visuals.diary, tutorial]);

  const p = state.pending;
  // In a team a decision waits for the player whose post it is; the Commander-in-Chief may step in.
  const me = party ? meAt(party.view) : null;
  const team = party?.view.room?.players ?? [];
  const [stepIn, setStepIn] = useState<number | null>(null);
  const theirs = !!me && p.kind !== "gameOver" && (p.side !== HUMAN || (!whoseDecision(team, HUMAN, p).includes(me.id) && !(stepIn === session.on && mayAct(team, me.id, rolesOfDecision(p)))));
  const myTurn = !session.busy && p.kind !== "gameOver" && p.side === HUMAN && !theirs;
  const moving = myTurn && p.kind === "movement";
  // Several posts order the movement side by side, but one of them ends it.
  const ending = rolesFor({ type: "EndPhase", side: HUMAN }, state);
  const endedBy = me && moving && !mayAct(team, me.id, ending) ? team.filter((x) => x.side === HUMAN && x.here && x.roles.some((r) => r === "chief" || ending.includes(r))).map((x) => `${x.name} (${x.roles.filter((r) => r === "chief" || ending.includes(r)).map((r) => ROLE_INFO[r].name).join(", ")})`).join(" or ") : "";
  const combat = myTurn && p.kind === "combat" ? p : null;
  const airPhase = myTurn && p.kind === "airMissions";
  const settingUp = myTurn && p.kind === "setup" ? p : null;
  const piece = settingUp?.pieces.find((x) => x.id === setupPiece) ?? null;
  const pickPiece = (id: string | null) => {
    setSetupPiece(id);
    setSetupTrucks(null);
    const x = settingUp?.pieces.find((y) => y.id === id);
    setSelected(x?.what === "unit" ? x.id : null);
    // A squadron may be based off the map; then there is no hex to show.
    const at = x ? pieceHex(state, x) : null;
    setSelectedHex(at && isMapHex(at) ? at : null);
  };

  // Fresh orders for each new decision.
  const decisionKey = `${state.clock.turn}.${state.clock.stage}.${state.clock.half}.${p.kind}`
    // Two of these can follow each other with nothing in between, each with units of its own.
    + (p.kind === "reaction" || p.kind === "retreatBeforeAssault" || p.kind === "question" ? `.${session.log.at(-1)?.n ?? 0}.${state.resume?.answers.length ?? 0}.${session.on}` : "");
  useEffect(() => {
    setOrders({});
    // Blowing up a dump goes on with the same decision: who did it has to leave, and the others stay chosen.
    const mustGo = p.kind === "retreatBeforeAssault" ? p.mustGo : undefined;
    setRetreating((chosen) => (mustGo ? [...new Set([...chosen, ...mustGo])] : []));
    setAside(false);
    // A hex selected while moving must not open a battle by itself.
    setSelectedHex(null);
    setAim(null);
  }, [decisionKey]);
  const [viewId, setViewId] = useState<MapViewId>("none");
  const coach = useCoach(props.lesson?.steps ?? [], tutorial ? { content, state, busy: session.busy, selected: picks[0] ?? null, selectedHex, orders, view: viewId, reading: session.fightDone ? "battle" : session.report ? "stage" : null } : null);
  const step = STEPS[p.kind];
  const ownWindow = myTurn && step.view === "window";
  const battle = !!combat && !!selectedHex && combat.targets.includes(selectedHex);
  const large = (battle || (ownWindow && !aside && !coach?.needsMap)) && !session.report && !session.fightDone;

  // Units can be lost while they are picked, or join a formation: then its counter is picked.
  const picked = useMemo(() => [...new Set(picks.map((id) => counterFor(state, id)))].filter((u) => u?.side === HUMAN).map((u) => u!), [picks, state, HUMAN]);
  const pickedIds = useMemo(() => new Set(picked.map((u) => u.id)), [picked]);
  const selected = picked[0]?.id ?? null;
  const mineAt = (hex: HexId | null) => (hex ? Object.values(state.units).filter((u) => u.side === HUMAN && u.hex === hex) : []);

  const reach = useMemo(() => {
    // Setting up: where the piece picked may go. There is no way there, only the place; bases off the map are in the list beside it.
    if (piece) return { cost: new Map([...setupHexes(content, state, piece.id)].filter(isMapHex).map((h) => [h, 0])), prev: new Map() };
    if (!moving || pickedIds.size === 0) return null;
    const r = groupReach(content, state, [...pickedIds]);
    // Somewhere to go: a hex where not all of them stand already.
    return [...r.cost.keys()].some((h) => [...pickedIds].some((id) => state.units[id]!.hex !== h)) ? r : null;
  }, [content, state, pickedIds, moving, piece]);

  // Give the next queued order once the last one has been carried out, with whatever had to be decided on the way, and
  // the reports of it have been read.
  const reading = !!session.report || !!session.fightDone;
  useEffect(() => {
    if (!queue) return;
    const step = nextStep(queue, state, HUMAN, { busy: session.busy || session.sending, reading, error: !!session.error });
    if (step === "wait") return;
    if (step === "stop") {
      if (queue.left.length > 0) setNotice(`Stopped: ${queue.left.length} of the units did not carry out the order.`);
      setQueue(null);
      return;
    }
    setQueue({ ...queue, left: queue.left.slice(1), started: true });
    session.dispatch(queue.left[0]!);
  }, [queue, session, state, HUMAN, reading]);
  const giveAll = (left: readonly Command[]) => {
    setNotice(null);
    setQueue({ left, started: false, round: roundOf(state) });
  };
  function movePicked(to: HexId) {
    giveAll(picked.filter((u) => u.hex !== to).map((u) => ({ type: "MoveUnit", side: HUMAN, unitId: u.id, to })));
    setSelectedHex(to);
    setAim(null);
    setJustMoved(selected);
  }
  // A finger cannot point at a hex without touching it: the way there is shown for the hex touched.
  const aimed = aim !== null && aim === selectedHex && !!reach?.cost.has(aim) && picked.some((u) => u.hex !== aim);
  const pointHex = hoverHex ?? (aimed ? aim : null);
  const hoverPath = useMemo(() => (reach && pointHex && !piece ? pathTo(reach, pointHex) : null), [reach, pointHex, piece]);
  const hoverCost = reach && !piece && pointHex && pointHex !== state.units[selected!]?.hex ? (reach.cost.get(pointHex) ?? null) : null;

  /*
   * One click does one thing (setting up, it puts the piece picked down or picks the next one in the hex):
   * 1. in combat, an enemy hex that can be attacked becomes the target;
   * 2. a unit is selected and the hex is reachable: move there; if units of yours stand there, ask first
   *    (the bar over the map has the button), so that picking another unit never moves the last one. Right after a
   *    move a click on your own units selects them at once. On a touch screen, or with the option for it, the first
   *    click shows the way and the cost, and a second one on the same hex moves;
   * 3. the hex holds your units: select the next one in the stack;
   * 4. any other hex: select that tile, or deselect it.
   * With Ctrl or Shift held, a click adds the units of a hex to those picked, or takes them out again.
   * A double click on units of yours opens the window to manage them.
   */
  const before = useRef<{ mine: boolean; selected: string | null }>({ mine: false, selected: null });
  function onHexClick(hex: HexId, add: boolean, touch: boolean) {
    const mine = mineAt(hex);
    before.current = { mine: mine.length > 0, selected };
    setNotice(null);
    // In the air phase a click picks the target hex for the missions.
    if (airPhase) {
      setSelectedHex(hex);
      return;
    }
    if (combat && combat.targets.includes(hex)) {
      setSelectedHex(hex);
      return;
    }
    // Setting up: put the piece piece there, or pick the next one standing in the hex.
    if (settingUp) {
      if (piece && reach?.cost.has(hex)) {
        // A quick second click is not a request to open what stood there.
        before.current = { mine: false, selected: null };
        session.dispatch(placeCommand(HUMAN, piece.id, hex, setupTrucks));
        setSetupTrucks(null);
        setSelectedHex(hex);
        return;
      }
      const here = settingUp.pieces.filter((x) => pieceHex(state, x) === hex);
      const next = here[here.findIndex((x) => x.id === setupPiece) + 1];
      if (next) pickPiece(next.id);
      else {
        pickPiece(null);
        setSelectedHex(hex);
      }
      return;
    }
    if (add) {
      if (mine.length === 0) return;
      const all = mine.every((u) => pickedIds.has(u.id));
      const here = new Set(mine.map((u) => u.id));
      setPicks(all ? [...pickedIds].filter((id) => !here.has(id)) : [...new Set([...pickedIds, ...here])]);
      setSelectedHex(hex);
      return;
    }
    if (reach?.cost.has(hex) && picked.some((u) => u.hex !== hex) && !(justMoved !== null && justMoved === selected && mine.length > 0)) {
      if (mine.length === 0) {
        if ((touch || comfort.confirmMoves) && !(aimed && aim === hex)) {
          setAim(hex);
          setSelectedHex(hex);
        } else movePicked(hex);
        return;
      }
      if (selectedHex !== hex) {
        setSelectedHex(hex);
        return;
      }
    }
    setJustMoved(null);
    if (mine.length > 0) {
      const i = mine.findIndex((u) => u.id === selected);
      const next = i === mine.length - 1 ? null : mine[i + 1]!.id;
      setSelected(next);
      // The tile follows the unit; after the last unit of the stack both are released.
      setSelectedHex(next ? hex : null);
      return;
    }
    setSelected(null);
    setSelectedHex(selectedHex === hex ? null : hex);
  }

  const manage = (id: string) => {
    setSelected(id);
    setManaged(id);
  };
  function onHexOpen(hex: HexId) {
    // Two quick clicks on the way there are the click that shows it and the one that moves.
    if (aimed && aim === hex) return movePicked(hex);
    // The first click may have moved a unit here; that is not a request to open it.
    if (!before.current.mine) return;
    const mine = mineAt(hex);
    const unit = mine.find((u) => u.id === before.current.selected) ?? mine.find((u) => u.id === selected) ?? mine[0];
    if (!unit) return;
    if (!combat && !airPhase) setSelectedHex(hex);
    manage(unit.id);
  }
  const jumpTo = (hex: HexId) => {
    if (isMapHex(hex)) setFocus({ hex, n: (focus?.n ?? 0) + 1 });
    if (ownWindow) setAside(true);
    // In combat or the air phase a selected hex is a target, so only the map moves.
    if (!combat && !airPhase) setSelectedHex(isMapHex(hex) ? hex : null);
  };

  const closeManaged = useCallback(() => setManaged(null), []);

  // Moving about: the buttons beside the map and the keyboard.
  const mapControl = useRef<MapControl | null>(null);
  const [finding, setFinding] = useState(false);
  const [showKeys, setShowKeys] = useState(false);
  const movable = moving && p.kind === "movement" ? p.movableUnits.filter((id) => state.units[id] && isMapHex(state.units[id]!.hex)) : null;
  const nextUnit = (step: 1 | -1) => {
    const id = movable && cycle(movable, selected, step);
    if (!id) return;
    jumpTo(state.units[id]!.hex);
    setSelected(id);
  };
  useEscape(showOptions, () => setShowOptions(false));
  useEscape(large, () => (battle ? setSelectedHex(null) : setAside(true)));
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || isTyping(e.target) || escapes.covered) return;
    if (e.key === "Escape") {
      // Nothing left to close.
      setSelected(null);
      setSelectedHex(null);
      return;
    }
    const action = keyAction(e);
    if (!action || (e.repeat && action.do !== "zoom" && action.do !== "next")) return;
    e.preventDefault();
    switch (action.do) {
      case "drive":
        held.current.set(e.key.toLowerCase(), [action.x, action.y]);
        drive();
        break;
      case "zoom":
        mapControl.current?.zoom(action.by);
        break;
      case "view":
        setViewId(action.view);
        break;
      case "next":
        nextUnit(action.step);
        break;
      case "front":
        mapControl.current?.front();
        break;
      case "find":
        setFinding(true);
        break;
      case "forces":
        setShowForces(!showForces);
        break;
      case "guide":
        openGuide();
        break;
      case "keys":
        setShowKeys(true);
        break;
    }
  };
  /** The keys now held that slide the map. */
  const held = useRef(new Map<string, readonly [number, number]>());
  const drive = () => {
    const all = [...held.current.values()];
    mapControl.current?.drive(all.reduce((n, d) => n + d[0], 0), all.reduce((n, d) => n + d[1], 0));
  };
  const keyDown = useRef(onKey);
  keyDown.current = onKey;
  useEffect(() => {
    const down = (e: KeyboardEvent) => keyDown.current(e);
    const up = (e: KeyboardEvent) => {
      if (held.current.delete(e.key.toLowerCase())) drive();
    };
    // Keys let go in another window are never heard of.
    const stop = () => {
      held.current.clear();
      drive();
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", stop);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", stop);
    };
  }, []);

  // Only the start of a Game-Turn is kept, so closing the page in the middle of one is asked back.
  const atStake = !party && !tutorial && p.kind !== "gameOver" && state !== start.state && state !== session.turnStart?.state;
  useEffect(() => {
    if (!atStake) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [atStake]);

  const ordered = Object.entries(orders)
    .filter(([, o]) => o.assault.length + o.barrage.length > 0)
    .map(([h]) => h);
  const snap = session.turnStart;

  // Everything drawn over the map comes from the player's own view, so it cannot show more than they may know.
  const view = useMemo(() => viewFor(state, HUMAN, content).state, [state, content, HUMAN]);
  const needs = useMemo(() => (visuals.needs ? needsOf(content, view, HUMAN, orders) : []), [visuals.needs, content, view, HUMAN, orders]);
  const unit = selected ? (view.units[selected] ?? null) : null;
  const colours = useMemo(() => mapView(content, view, HUMAN, viewId, unit), [content, view, HUMAN, viewId, unit]);
  const showEdge = visuals.supplyEdge && viewId === "none";
  const supplyEdge = useMemo(() => (showEdge ? supplyLayers(content, view, HUMAN, unit) : []), [showEdge, content, view, HUMAN, unit]);
  const front = useMemo(() => (visuals.frontLine ? frontLines(content, view) : []), [visuals.frontLine, content, view]);
  const frontBefore = useMemo(() => (visuals.frontLine && snap ? frontLines(content, viewFor(snap.state, HUMAN, content).state) : []), [visuals.frontLine, content, snap, HUMAN]);
  const shown = useMemo(() => (comfort.lessMotion ? { ...visuals, motion: false, fire: false } : visuals), [visuals, comfort.lessMotion]);
  const tip = useMemo(() => {
    if (!pointHex) return null;
    if (visuals.movePreview && unit && hoverPath && hoverPath.length > 1 && hoverCost !== null) {
      return <MoveTip content={content} p={previewMove(content, view, unit, hoverPath, hoverCost)} />;
    }
    if (visuals.attackPreview && combat?.targets.includes(pointHex)) {
      const busy = new Set(Object.entries(orders).flatMap(([h, o]) => (h === pointHex ? [] : [...o.assault, ...o.barrage])));
      const p = previewAttack(content, view, HUMAN, pointHex, orders[pointHex], busy);
      return p && <AttackTip content={content} p={p} />;
    }
    return null;
  }, [pointHex, hoverPath, hoverCost, visuals.movePreview, visuals.attackPreview, unit, view, content, combat, orders, HUMAN]);
  const weatherKind = view.weather?.kind ?? "normal";
  const { sound, soundVolume, music, musicVolume } = visuals;
  useEffect(() => setSound({ effects: sound, effectsVolume: soundVolume, music, musicVolume }, weatherKind), [sound, soundVolume, music, musicVolume, weatherKind]);
  useEffect(() => () => setSound({ effects: false, effectsVolume: 0, music: false, musicVolume: 0 }, null), []);

  return (
    <div className={`app plays-${HUMAN}${coach ? " taught" : ""}`}>
      <header>
        <h1>{edition.name}</h1>
        <span className="sub">
          {content.scenario.name} · {content.source === "local" ? (PLAYTEST ? `v${APP_VERSION}` : edition.dataShort) : "demo data"}
        </span>
        <span className="spacer" />
        {party?.tools}
        {!party && !tutorial && <button
          className="secondary"
          disabled={!snap}
          title="Only the start of a Game-Turn can be saved."
          onClick={() => {
            if (!snap) return;
            setSaved({ snap, result: saveGame(content, HUMAN, snap) });
          }}
        >
          {!snap || saved?.snap !== snap
            ? `Save start of Game-Turn ${snap?.turn ?? ""}`
            : !saved.result.kept
              ? "Not saved, no room here: use Save to file"
              : `Saved (Game-Turn ${snap.turn})${saved.result.dropped > 0 ? `, ${saved.result.dropped === 1 ? "the oldest save" : `the ${saved.result.dropped} oldest saves`} made room` : ""}`}
        </button>}
        <button
          aria-pressed={showForces}
          title="All your units: find one, see how it is doing, go to it or manage it"
          onClick={() => {
            setShowForces(!showForces);
            if (!showForces && ownWindow) setAside(true);
          }}
        >
          Your forces
        </button>
        <button className="secondary" onClick={() => setDiary({ kind: "page", index: pages - 1 })}>
          War diary
        </button>
        {!party && !tutorial && <button
          className="secondary"
          disabled={!snap}
          title="Writes the start of this Game-Turn to a file you keep, to open again from the start screen."
          onClick={() => snap && downloadSave(makeSave(content, HUMAN, snap))}
        >
          Save to file
        </button>}
        <button className="secondary" onClick={() => setShowOptions(true)}>
          Options
        </button>
        <button className="secondary" data-teach="guide" onClick={() => openGuide()}>
          Rules guide
        </button>
        {!party && <button
          className="secondary"
          title="Writes a file with this game, the start of the Game-Turn and the recent log, to send with a description of the problem."
          onClick={() => {
            const note = window.prompt("What went wrong? (optional, saved in the report)");
            if (note === null) return;
            downloadBugReport(makeBugReport(content, HUMAN, options.ai, note, state, snap ?? null, session.log));
          }}
        >
          Report a bug
        </button>}
        <button className="secondary" onClick={() => {
            if (party) return props.onQuit();
            if (tutorial) {
              if (p.kind === "gameOver" || state === props.start.state || window.confirm("Leave the tutorial? It starts from the beginning next time.")) props.onQuit();
              return;
            }
            const lost = state !== props.start.state && (state !== snap?.state || saved?.snap !== snap || !saved.result.kept);
            if (!lost || p.kind === "gameOver" || window.confirm("Leave this game? What has not been saved is lost.")) props.onQuit();
          }}>
          Main menu
        </button>
      </header>
      <TurnBar content={content} state={state} human={HUMAN} />
      <MapView
        content={content}
        state={view}
        human={HUMAN}
        visuals={shown}
        control={mapControl}
        still={comfort.lessMotion}
        safeColours={comfort.safeColours}
        view={colours}
        supplyEdge={supplyEdge}
        front={front}
        frontBefore={frontBefore}
        dimUnits={viewId === "strength"}
        log={session.log}
        tip={tip}
        tipHex={pointHex}
        focus={focus}
        selectedUnits={pickedIds}
        selectedHex={selectedHex}
        reach={reach}
        placing={!!piece}
        hoverPath={hoverPath}
        targets={combat?.targets ?? []}
        obligations={combat?.obligations.map((o) => o.hex) ?? []}
        ordered={ordered}
        lastMove={session.lastMove}
        pointed={coach?.hexes ?? []}
        onHexClick={onHexClick}
        onHexOpen={onHexOpen}
        onHexHover={setHoverHex}
      >
        <MapToolbar view={viewId} data={colours} onView={setViewId} visuals={visuals} onVisuals={props.onVisuals} weather={visuals.weather ? weatherText(view.weather) : null} weatherRolls={view.rolls?.weather} human={HUMAN} />
        <MapControls
          finding={finding}
          toMove={movable?.length ?? null}
          onZoom={(by) => mapControl.current?.zoom(by)}
          onFront={() => mapControl.current?.front()}
          onFind={setFinding}
          onNext={() => nextUnit(1)}
          onKeys={() => setShowKeys(true)}
        />
        {finding && (
          <Finder
            content={content}
            state={view}
            human={HUMAN}
            onClose={() => setFinding(false)}
            onGo={(f) => {
              setFinding(false);
              jumpTo(f.hex);
              if (settingUp) pickPiece(f.unitId && settingUp.pieces.some((x) => x.id === f.unitId) ? f.unitId : null);
              else if (f.unitId) setSelected(f.unitId);
            }}
          />
        )}
        {showForces && (
          <ForcesPanel
            content={content}
            state={view}
            human={HUMAN}
            picked={pickedIds}
            onSelect={(r, add) => {
              if (settingUp) {
                // Setting up goes piece by piece.
                if (settingUp.pieces.some((x) => x.id === r.id)) pickPiece(r.id);
                else {
                  pickPiece(null);
                  setSelected(r.id);
                }
                jumpTo(r.hex);
                return;
              }
              if (add) setPicks(pickedIds.has(r.id) ? [...pickedIds].filter((id) => id !== r.id) : [...pickedIds, r.id]);
              else setSelected(r.id);
              jumpTo(r.hex);
            }}
            onManage={manage}
            onClose={() => setShowForces(false)}
          />
        )}
        {!settingUp && (
          <StackBar
            content={content}
            state={state}
            hex={selectedHex}
            units={mineAt(selectedHex)}
            picked={picked}
            aimed={aimed}
            joinCost={selectedHex && picked.some((u) => u.hex !== selectedHex) ? (reach?.cost.get(selectedHex) ?? null) : null}
            together={moving ? reach !== null : null}
            canReserve={!tooLate(state, HUMAN) && !session.busy && picked.some((u) => u.reserve === 0)}
            canGroup={!session.busy && picked.length > 1 && !battleGroupError(content, state, HUMAN, picked.map((u) => u.id))}
            notice={notice}
            onPick={setPicks}
            onJoin={() => selectedHex && movePicked(selectedHex)}
            onReserve={() => giveAll(picked.filter((u) => u.reserve === 0).map((u) => ({ type: "SetReserve", side: HUMAN, unitId: u.id, reserve: true })))}
            onGroup={() => giveAll([{ type: "FormBattleGroup", side: HUMAN, unitIds: picked.map((u) => u.id) }])}
            onManage={manage}
          />
        )}
      </MapView>
      <aside>
        {/* One element for both places, so half-made plans survive looking at the map. */}
        <div className={large ? "step large" : "step"} role={large ? "dialog" : undefined} aria-label={large ? step.name : undefined}>
        <div className="step-box">
        {((ownWindow && !coach?.needsMap) || battle) && (
          <div className="step-head">
            {large && <strong>{stepName(p)}</strong>}
            <button className="secondary" onClick={() => (battle ? setSelectedHex(null) : setAside(!aside))}>
              {large ? "Look at the map" : "Back to the large window"}
            </button>
          </div>
        )}
        <DecisionPanel
          content={content}
          state={state}
          human={HUMAN}
          busy={session.busy}
          {...(party && theirs ? { waitFor: <WaitFor decision={p} human={HUMAN} view={party.view} {...(me && p.side === HUMAN && mayAct(team, me.id, rolesOfDecision(p)) ? { onStepIn: () => setStepIn(session.on) } : {})} /> } : {})}
          {...(endedBy ? { endedBy } : {})}
          target={combat || airPhase ? selectedHex : null}
          orders={orders}
          onOrders={setOrders}
          decision={decisionKey}
          onTarget={setSelectedHex}
          fight={session.fight}
          retreating={retreating}
          onRetreating={setRetreating}
          setupPiece={setupPiece}
          setupTrucks={setupTrucks}
          onSetupPiece={(id) => {
            pickPiece(id);
            const x = settingUp?.pieces.find((y) => y.id === id);
            if (x && isMapHex(pieceHex(state, x))) setFocus({ hex: pieceHex(state, x), n: (focus?.n ?? 0) + 1 });
          }}
          onSetupTrucks={setSetupTrucks}
          dispatch={(cmd) => {
            if (cmd.type === "EndPhase" || cmd.type === "EndMovement") setSelected(null);
            session.dispatch(cmd);
          }}
        />
        {session.error && <p className="error">{plurals(session.error)}</p>}
        </div>
        </div>
        {visuals.needs && p.kind !== "gameOver" && p.kind !== "setup" && (
          <NeedsPanel
            needs={needs}
            onJump={(t) => {
              jumpTo(t.hex);
              if (t.unitId) setSelected(t.unitId);
            }}
          />
        )}
        <UnitPanel
          content={content}
          state={state}
          human={HUMAN}
          selectedUnit={selected}
          infoHex={selectedHex ?? hoverHex}
          tileSelected={selectedHex !== null}
          canMove={reach !== null}
          moveTarget={hoverCost !== null && pointHex ? { hex: pointHex, cost: hoverCost } : null}
          onSelectUnit={setSelected}
          onManage={manage}
          onCommand={session.dispatch}
        />
        <EventLog log={session.log} state={state} content={content} human={HUMAN} onReport={setOldReport} />
      </aside>
      {coach && <Coach coach={coach} onShow={(hex) => setFocus({ hex, n: (focus?.n ?? 0) + 1 })} onAgain={props.onLessonAgain!} onQuit={props.onQuit} />}
      {showOptions && (
        <div className="modal-back" role="dialog" aria-modal="true" aria-label="Options" onClick={() => setShowOptions(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>Options</h2>
            <OptionsPanel options={options} onChange={props.onOptions} visuals={visuals} onVisuals={props.onVisuals} />
            <button onClick={() => setShowOptions(false)}>Close</button>
          </div>
        </div>
      )}
      {managed && !session.report && !session.fightDone && (
        <WindowGuard onClose={closeManaged}>
        <UnitWindow
          content={content}
          state={view}
          human={HUMAN}
          unitId={managed}
          busy={session.busy}
          error={session.error}
          onManage={manage}
          onShow={(u) => {
            setManaged(null);
            setSelected(u.id);
            jumpTo(u.hex);
          }}
          onCommand={session.dispatch}
          onClose={closeManaged}
        />
        </WindowGuard>
      )}
      <GuideView />
      {showKeys && <KeysWindow onClose={() => setShowKeys(false)} />}
      {session.fightDone &&
        (visuals.battleStage && !played && session.fightRecords.length > 0 ? (
          <WindowGuard key="stage" onClose={() => setPlayed(true)}>
            <BattleStage content={content} state={state} human={HUMAN} records={session.fightRecords} onDone={() => setPlayed(true)} />
          </WindowGuard>
        ) : (
          <WindowGuard key="report" onClose={session.dismissFight}>
            <CombatReportWindow content={content} reports={session.fightReports} human={HUMAN} onClose={session.dismissFight} />
          </WindowGuard>
        ))}
      {session.report && !session.fightDone && <WindowGuard onClose={session.dismissReport}><ReportModal report={session.report} content={content} human={HUMAN} onClose={session.dismissReport} onReplay={() => {
        session.dismissReport();
        setRead(pages);
        setDiary({ kind: "replay" });
      }} /></WindowGuard>}
      {diary && !session.report && !session.fightDone && <WindowGuard onClose={() => setDiary(null)}><Diary content={content} chronicle={session.chronicle} human={HUMAN} view={diary} onView={setDiary} onReport={setOldReport} onClose={() => setDiary(null)} /></WindowGuard>}
      {reopened && !session.report && !session.fightDone && <WindowGuard onClose={() => setOldReport(null)}><CombatReportWindow content={content} reports={[reopened]} human={HUMAN} onClose={() => setOldReport(null)} /></WindowGuard>}
    </div>
  );
}
