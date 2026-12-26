/** The buttons at the edge of the map: zoom, back to the front, find, next unit, keys. */
import { useEffect, useMemo, useRef, useState } from "react";
import type { GameContent, GameState, Side } from "@desert/engine";
import { useEscape } from "../escape";
import type { Found } from "../find";
import { findOnMap } from "../find";
import { KEY_LIST } from "../keys";

const ICONS = {
  in: "M12 5v14M5 12h14",
  out: "M5 12h14",
  front: "M12 3v4M12 17v4M3 12h4M17 12h4M12 8.5a3.5 3.5 0 1 0 0 7a3.5 3.5 0 1 0 0-7",
  find: "M10.5 4.5a6 6 0 1 0 0 12a6 6 0 1 0 0-12M15 15l5 5",
  next: "M5 5l7 7l-7 7M12 5l7 7l-7 7",
  keys: "M3 7h18v10H3zM6.5 10.5h.01M10 10.5h.01M13.5 10.5h.01M17 10.5h.01M8 14h8",
} as const;

function Icon({ name }: { name: keyof typeof ICONS }) {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={ICONS[name]} />
    </svg>
  );
}

export function MapControls(props: {
  finding: boolean;
  /** How many units can still move, in the player's own movement; null at other times. */
  toMove: number | null;
  onZoom(by: number): void;
  onFront(): void;
  onFind(open: boolean): void;
  onNext(): void;
  onKeys(): void;
}) {
  const { toMove } = props;
  const next = toMove === null ? "Next unit: only in your own movement" : `Next unit that can still move (N), ${toMove} left`;
  const button = (icon: keyof typeof ICONS, title: string, on: () => void, more: { disabled?: boolean; pressed?: boolean; className?: string } = {}) => (
    <button title={title} aria-label={title} disabled={more.disabled} aria-pressed={more.pressed} className={more.className} onClick={on}>
      <Icon name={icon} />
    </button>
  );
  return (
    <div className="map-controls" role="toolbar" aria-label="Move about the map">
      {button("in", "Zoom in (+)", () => props.onZoom(1.4), { className: "zoom-button" })}
      {button("out", "Zoom out (\u2212)", () => props.onZoom(1 / 1.4), { className: "zoom-button" })}
      {button("front", "Back to the front (H)", props.onFront)}
      {button("find", "Find a place or a unit (L)", () => props.onFind(!props.finding), { pressed: props.finding })}
      {button("next", next, props.onNext, { disabled: !toMove })}
      {button("keys", "Keyboard shortcuts (?)", props.onKeys, { className: "keys-button" })}
    </div>
  );
}

export function Finder({ content, state, human, onGo, onClose }: { content: GameContent; /** The player's own view. */ state: GameState; human: Side; onGo(f: Found): void; onClose(): void }) {
  const [typed, setTyped] = useState("");
  const [at, setAt] = useState(0);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => field.current?.focus(), []);
  useEscape(true, onClose, false);
  const found = useMemo(() => findOnMap(content, state, human, typed), [content, state, human, typed]);
  const pick = Math.min(at, found.length - 1);
  return (
    <div className="finder" role="search">
      <input
        ref={field}
        type="search"
        placeholder="Town, unit or hex"
        aria-label="Find a place or one of your units"
        role="combobox"
        aria-expanded={found.length > 0}
        aria-controls="finder-list"
        aria-activedescendant={found[pick] ? `found-${pick}` : undefined}
        value={typed}
        onChange={(e) => {
          setTyped(e.target.value);
          setAt(0);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            if (found.length > 0) setAt((pick + (e.key === "ArrowDown" ? 1 : found.length - 1)) % found.length);
          } else if (e.key === "Enter" && found[pick]) onGo(found[pick]);
        }}
      />
      <ul id="finder-list" role="listbox" aria-label="Found">
        {found.map((f, i) => (
          <li key={f.id} id={`found-${i}`} role="option" aria-selected={i === pick} className={i === pick ? "on" : undefined} onClick={() => onGo(f)}>
            {f.label} <span className="hint">{f.where}</span>
          </li>
        ))}
      </ul>
      {typed.trim() !== "" && found.length === 0 && <p className="hint">Nothing on the map by that name.</p>}
    </div>
  );
}

export function KeysWindow({ onClose }: { onClose(): void }) {
  useEscape(true, onClose);
  return (
    <div className="modal-back" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>Keyboard shortcuts</h2>
        <table className="key-list">
          <tbody>
            {KEY_LIST.map((k) => (
              <tr key={k.what}>
                <th scope="row">
                  {k.keys.map((x) => (
                    <kbd key={x}>{x}</kbd>
                  ))}
                </th>
                <td>{k.what}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="hint">Hold Ctrl or Shift and click to pick several units. Double-click a unit to manage it. On a touch screen, two fingers zoom the map.</p>
        <button onClick={onClose}>Close</button>
      </div>
    </div>
  );
}
