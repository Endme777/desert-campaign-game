/**
 * The mark of a die roll: put it behind anything the dice decided.
 *
 *   <DiceMark rolls={event.dice} human={human} />
 *   <DiceMark rolls={state.rolls?.tonnage?.[turn]} human={human} />
 *
 * One throw shows the dice as they fell; several show a single die and their
 * number. Hovering, keyboard focus or a click opens the full account: what
 * was rolled, what was added, what it had to be and what came of it. A click
 * keeps it open until the next click or Escape. Without throws it shows
 * nothing, so it can be used without checking first.
 */
import type { DiceThrow, Side } from "@desert/engine";
import { SIDE_NAMES } from "../describe";
import type { ThrowGroup } from "../dice";
import { diceSummary, isSecret, tellDice } from "../dice";
import { useBubble } from "./bubble";
import { PIPS } from "./pips";

/** More throws of one kind than this are given as a plain list of numbers. */
const ROWS = 6;

export function DieFace({ n, size = 16 }: { n: number | null; size?: number }) {
  return (
    <svg className="die" viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
      <rect x="1" y="1" width="22" height="22" rx="5" fill="#f4ead2" stroke="#1b1b1b" />
      {n === null ? (
        <text x="12" y="17.5" textAnchor="middle" fontSize="15" fontWeight="bold" fill="#1b1b1b">
          ?
        </text>
      ) : (
        (PIPS[n] ?? []).map(([x, y]) => <circle key={`${x},${y}`} cx={x} cy={y} r="2.5" fill="#1b1b1b" />)
      )}
    </svg>
  );
}

function Group({ g }: { g: ThrowGroup }) {
  const won = g.rows.filter((r) => r.won).length;
  return (
    <span className="throws">
      <strong>
        {g.title}
        {g.side && <small> {SIDE_NAMES[g.side]}</small>}
      </strong>
      {g.secret && <span>Rolled out of your sight: {g.secret}.</span>}
      {g.rows.length <= ROWS
        ? g.rows.map((r, i) => (
            <span key={i} className="throw-row">
              {r.dice.length <= 2 && r.dice.map((n, k) => <DieFace key={k} n={n} size={18} />)}
              <span>
                {r.what && `${r.what}: `}
                {r.reading}: <b>{r.outcome}</b>
              </span>
            </span>
          ))
        : [
            <span key="sum">
              {g.rows.length} throws{g.rows[0]!.won !== null && `, ${won} of them successful (marked)`}
            </span>,
            <span key="list" className="throw-list">
              {g.rows.map((r, i) => (
                <span key={i} className={r.won ? "won" : undefined} title={`${r.what ? `${r.what}: ` : ""}${r.outcome}`}>
                  {r.dice.join("\u2009")}
                </span>
              ))}
            </span>,
          ]}
      {g.note && <em>{g.note.replace(/\.?$/, ".")}</em>}
    </span>
  );
}

export function DiceMark({ rolls, human }: { rolls: readonly DiceThrow[] | undefined; human: Side }) {
  const b = useBubble();
  if (!rolls || rolls.length === 0) return null;
  const seen = rolls.filter((t) => !isSecret(t, human));
  const only = rolls.length === 1 && seen.length === 1 && seen[0]!.dice.length <= 2 ? seen[0]! : null;
  return (
    <span
      className="dice-mark"
      ref={b.anchor}
      role="button"
      tabIndex={0}
      aria-label={diceSummary(rolls, human)}
      aria-expanded={b.open}
      onMouseEnter={b.show}
      onMouseLeave={b.hide}
      onFocus={b.show}
      onBlur={b.close}
      onClick={(e) => {
        // Inside a label or a button, asking about the dice must not press it.
        e.preventDefault();
        e.stopPropagation();
        b.toggle();
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          b.toggle();
        } else if (e.key === "Escape" && b.open) {
          // Only the bubble closes, not the window it is in.
          e.stopPropagation();
          b.close();
        }
      }}
    >
      {only ? only.dice.map((n, i) => <DieFace key={i} n={n} />) : <DieFace n={seen.length > 0 ? 5 : null} />}
      {!only && rolls.length > 1 && <small>{"\u00d7"}{rolls.length}</small>}
      {b.open && (
        <span
          className="term-tip dice-tip"
          role="tooltip"
          ref={b.tip}
          style={b.style}
          onMouseEnter={b.show}
          onMouseLeave={b.hide}
          // A press inside must neither close it nor count as one on the mark.
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
        >
          {tellDice(rolls, human).map((g, i) => (
            <Group key={i} g={g} />
          ))}
        </span>
      )}
    </span>
  );
}
