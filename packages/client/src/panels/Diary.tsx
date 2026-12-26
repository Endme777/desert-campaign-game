/** The war diary: a newspaper page for every Game-Turn, and the replay of the whole game. */
import { useEffect, useMemo, useRef, useState } from "react";
import type { GameContent, Side } from "@desert/engine";
import type { Chronicle, Position } from "../chronicle";
import { positions } from "../chronicle";
import { SIDE_NAMES } from "../describe";
import { turnDate } from "../turnTrack";
import { DiceMark } from "./DiceMark";
import { SmallMap } from "./SmallMap";
import { useEscape } from "../escape";

const PAPER: Record<Side, string> = { axis: "La Voce del Deserto", commonwealth: "The Desert Messenger" };

/** Where the troops stood when a Game-Turn began: the last frame if there is no later one. */
function startOf(all: readonly Position[], turn: number): Position | undefined {
  return all.find((p) => p.turn === turn) ?? all.at(-1);
}

export type DiaryView = { readonly kind: "page"; readonly index: number } | { readonly kind: "replay" };

export function Diary(props: { content: GameContent; chronicle: Chronicle; human: Side; view: DiaryView; onView(v: DiaryView): void; onReport(id: number): void; onClose(): void }) {
  const { content, chronicle, human, view } = props;
  useEscape(true, props.onClose);
  const all = useMemo(() => positions(chronicle), [chronicle]);
  const page = view.kind === "page" ? chronicle.pages[view.index] : undefined;
  const battles = page ? (chronicle.battles ?? []).filter((b) => b.turn === page.turn) : [];
  const go = (index: number) => props.onView({ kind: "page", index });
  return (
    <div className="modal-back" role="dialog" aria-modal="true" aria-label="War diary">
      <div className="modal wide diary">
        {view.kind === "replay" ? (
          <Replay content={content} chronicle={chronicle} all={all} />
        ) : page ? (
          <article className="paper">
            <header className="paper-head">
              <span>No. {page.turn}</span>
              <strong>{PAPER[human]}</strong>
              <span>{turnDate(page.turn)}</span>
            </header>
            <h2>{page.headline}</h2>
            <div className="paper-body">
              <div>
                <p className="lead">
                  {page.lead}
                  <DiceMark rolls={page.dice?.[page.lead]} human={human} />
                </p>
                {page.stories.map((s) => (
                  <p key={s}>
                    {s}
                    <DiceMark rolls={page.dice?.[s]} human={human} />
                  </p>
                ))}
                {page.lost.axis + page.lost.commonwealth > 0 && (
                  <p className="tally">
                    Units lost this week: Axis {page.lost.axis}, Commonwealth {page.lost.commonwealth}
                  </p>
                )}
              </div>
              <figure>
                <SmallMap content={content} sides={chronicle.sides} from={startOf(all, page.turn)!} to={startOf(all, page.turn + 1)!} t={1} width={560} paper />
                <figcaption>The front at the end of the week; dashed, where it ran a week before.</figcaption>
              </figure>
            </div>
            {battles.length > 0 && (
              <div className="paper-battles">
                <strong>After-combat reports</strong>
                {battles.map((b) => (
                  <button key={b.id} onClick={() => props.onReport(b.id)}>
                    Stage {b.stage}: {b.verdict}
                  </button>
                ))}
              </div>
            )}
          </article>
        ) : (
          <p className="hint">The first page is printed when a Game-Turn has ended and the first Stage of the next begins.</p>
        )}
        <div className="row diary-foot">
          {view.kind === "page" && page && (
            <>
              <button className="secondary" disabled={view.index === 0} onClick={() => go(view.index - 1)}>
                Week before
              </button>
              <button className="secondary" disabled={view.index >= chronicle.pages.length - 1} onClick={() => go(view.index + 1)}>
                Week after
              </button>
            </>
          )}
          {view.kind === "page" ? (
            <button className="secondary" disabled={all.length < 2} onClick={() => props.onView({ kind: "replay" })}>
              Replay the campaign
            </button>
          ) : (
            <button className="secondary" disabled={chronicle.pages.length === 0} onClick={() => go(chronicle.pages.length - 1)}>
              War diary
            </button>
          )}
          <span className="spacer" />
          <button onClick={props.onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}

/** Milliseconds one Stage takes at each speed. */
const SPEEDS = { Slow: 1600, Normal: 800, Fast: 300 } as const;

/** The point in the replay after `elapsed` milliseconds more, always between its start and its end. */
export function replayAt(at: number, elapsed: number, perStage: number, end: number): number {
  // A frame can be stamped earlier than the click that started the replay: time never runs backwards here.
  return Math.max(0, Math.min(end, at + Math.max(0, Math.min(200, elapsed)) / perStage));
}

function Replay({ content, chronicle, all }: { content: GameContent; chronicle: Chronicle; all: readonly Position[] }) {
  /** Position in the replay, in Stages. */
  const [at, setAt] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState<keyof typeof SPEEDS>("Normal");
  const end = all.length - 1;
  const live = useRef(at);
  live.current = at;
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let then = performance.now();
    const step = (now: number) => {
      const next = replayAt(live.current, now - then, SPEEDS[speed], end);
      then = now;
      setAt(next);
      if (next >= end) setPlaying(false);
      else raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed, end]);
  const i = Math.min(end, Math.floor(at));
  const from = all[i]!;
  const to = all[Math.min(end, i + 1)]!;
  // Units move in the first two thirds of a Stage, then stand for a moment.
  const t = Math.min(1, (at - i) * 1.5);
  const page = chronicle.pages.find((p) => p.turn === from.turn);
  return (
    <div className="replay">
      <h2>
        {turnDate(from.turn)} <span className="hint">Game-Turn {from.turn}, Stage {from.stage}</span>
      </h2>
      <SmallMap content={content} sides={chronicle.sides} from={from} to={to} t={t * t * (3 - 2 * t)} width={Math.min(940, window.innerWidth - 90)} />
      <p className="replay-news">{page?.headline ?? "\u00a0"}</p>
      <div className="row">
        <button
          onClick={() => {
            if (!playing && at >= end) setAt(0);
            setPlaying(!playing);
          }}
        >
          {playing ? "Pause" : at >= end ? "Play again" : "Play"}
        </button>
        <input
          type="range"
          aria-label="Point in time"
          min={0}
          max={end}
          step={0.01}
          value={at}
          onChange={(e) => {
            setPlaying(false);
            setAt(Number(e.target.value));
          }}
        />
        <select aria-label="Speed" value={speed} onChange={(e) => setSpeed(e.target.value as keyof typeof SPEEDS)}>
          {Object.keys(SPEEDS).map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
      </div>
      <p className="hint">
        <i className="dot axis" /> {SIDE_NAMES.axis} <i className="dot commonwealth" /> {SIDE_NAMES.commonwealth}. The enemy is shown as you saw it at the time.
      </p>
    </div>
  );
}
