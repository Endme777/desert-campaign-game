/** The bar under the header: the week, its stages, the phases of the stage now running, and whose step it is. */
import type { GameContent, GameState, Side } from "@desert/engine";
import { SIDE_NAMES } from "../describe";
import type { TrackItem } from "../turnTrack";
import { turnDate, turnTrack } from "../turnTrack";
import { Term } from "./Term";

function Track({ items, label }: { items: readonly TrackItem[]; label: string }) {
  return (
    <ol className="track" aria-label={label}>
      {items.map((x) => (
        <li key={x.id} className={x.used ? x.progress : "unused"} aria-current={x.progress === "now" ? "step" : undefined} title={x.used ? undefined : "Not played with the options of this game"}>
          <Term id={x.term}>{x.label}</Term>
        </li>
      ))}
    </ol>
  );
}

export function TurnBar({ content, state, human }: { content: GameContent; state: GameState; human: Side }) {
  const t = turnTrack(state);
  const p = state.pending;
  return (
    <div className="turn-bar">
      <div className="turn-line">
        <span className="turn-date">
          <strong>
            <Term id="gameTurn">Game-Turn</Term> {state.clock.turn} of {state.lastTurn}
          </strong>
          {content.source === "local" && ` \u00b7 ${turnDate(state.clock.turn)}`}
        </span>
        <Track items={t.stages} label="Stages of the Game-Turn" />
      </div>
      <div className="turn-line">
        <span className="turn-now">
          {p.kind !== "gameOver" && <strong className={p.side === human ? "mine" : "enemy"}>{p.side === human ? "You" : SIDE_NAMES[p.side]}: </strong>}
          {t.now}
          {t.next && <span className="hint"> (next: {t.next})</span>}
        </span>
        <Track items={t.phases} label="Phases of this stage" />
      </div>
    </div>
  );
}
