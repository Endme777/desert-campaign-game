/** Your units on the clicked hex, over the map: pick one or several of them, move onto the stack, or open one to manage it. */
import type { GameContent, GameState, HexId, Unit } from "@desert/engine";
import { combatToe, hexStackPoints } from "@desert/engine";
import { freeCpOf } from "./UnitSheet";
import { hexName } from "../describe";
import { Term } from "./Term";

export function StackBar(props: {
  content: GameContent;
  state: GameState;
  /** The clicked hex and the player's units on it; may be empty while units elsewhere are picked. */
  hex: HexId | null;
  units: readonly Unit[];
  picked: readonly Unit[];
  /** The picked units can move onto this hex, at this cost for the first of them. */
  joinCost: number | null;
  /** The way to an empty hex is shown, and moving there takes one more click. */
  aimed: boolean;
  /** Several units are picked in the player's movement, and there is a hex all of them can reach. */
  together: boolean | null;
  canReserve: boolean;
  canGroup: boolean;
  notice: string | null;
  onPick(ids: readonly string[]): void;
  onJoin(): void;
  onReserve(): void;
  onGroup(): void;
  onManage(id: string): void;
}) {
  const { content, state, hex, units, picked } = props;
  if (units.length === 0 && picked.length < 2 && !props.notice && !props.aimed) return null;
  const on = new Set(picked.map((u) => u.id));
  const toggle = (id: string) => props.onPick(on.has(id) ? picked.filter((u) => u.id !== id).map((u) => u.id) : [...picked.map((u) => u.id), id]);
  const allHere = units.length > 0 && units.every((u) => on.has(u.id));
  return (
    <div className="stack-bar" role="group" aria-label="Your units on this hex">
      {hex && units.length > 0 && (
        <>
          <div className="stack-head">
            <strong>{hexName(content, hex)}</strong>
            <span className="hint">
              {units.length} {units.length === 1 ? "unit" : "units"}, {hexStackPoints(content, state, hex, units[0]!.side)} <Term id="stacking">stacking {hexStackPoints(content, state, hex, units[0]!.side) === 1 ? "point" : "points"}</Term>
            </span>
          </div>
          <ul>
            {units.map((u) => (
              <li key={u.id} className={on.has(u.id) ? "on" : undefined}>
                {units.length > 1 && <input type="checkbox" checked={on.has(u.id)} aria-label={`Pick ${u.name}`} onChange={() => toggle(u.id)} />}
                <button
                  className="name"
                  title="Click to select, double-click to manage"
                  onClick={(e) => (e.ctrlKey || e.metaKey || e.shiftKey ? toggle(u.id) : props.onPick([u.id]))}
                  onDoubleClick={() => props.onManage(u.id)}
                >
                  {u.name}
                </button>
                <span className="hint">
                  {combatToe(content, u)} TOE, {freeCpOf(content, state, u)} CP
                </span>
                <button className="jump" onClick={() => props.onManage(u.id)}>
                  Manage
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {props.joinCost !== null && picked.length > 0 && (
        <button data-teach="join" onClick={props.onJoin}>
          Move {picked.length === 1 ? picked[0]!.name : `${picked.length} units`} here ({props.joinCost} CP)
        </button>
      )}
      {props.aimed && <p className="hint">Or press the hex again.</p>}
      {units.length > 1 && !allHere && (
        <button className="secondary" data-teach="pickAll" onClick={() => props.onPick(units.map((u) => u.id))}>
          Pick all
        </button>
      )}
      {picked.length > 1 && (
        <>
          <p className="hint">
            {picked.length} units picked.{" "}
            {props.together === true && "Click a highlighted hex to move them together."}
            {props.together === false && "There is no hex that all of them can reach and stack in."}
          </p>
          {props.canReserve && (
            <button className="secondary" onClick={props.onReserve}>
              Place them in reserve
            </button>
          )}
          {props.canGroup && (
            <button className="secondary" onClick={props.onGroup}>
              Form a battle group
            </button>
          )}
          <button className="secondary" onClick={() => props.onPick([])}>
            Clear
          </button>
        </>
      )}
      {props.notice && <p className="error">{props.notice}</p>}
    </div>
  );
}
