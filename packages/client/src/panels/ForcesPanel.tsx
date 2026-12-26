/** Your forces: the order of battle beside the map, to search, filter, jump from and open units. */
import { useEffect, useMemo, useRef, useState } from "react";
import type { GameContent, GameState, Side } from "@desert/engine";
import type { ForceFilter, ForceRow } from "../forces";
import { filterForces, FORCE_FILTERS, forcesOf, WORN_OUT } from "../forces";
import type { Shortage } from "../map/views";
import { Term } from "./Term";
import { useEscape } from "../escape";

const SHORT_NAMES: Record<Shortage, string> = { ammo: "ammunition", fuel: "fuel", water: "water", stores: "stores" };

export function ForcesPanel(props: {
  content: GameContent;
  /** The player's own view. */
  state: GameState;
  human: Side;
  picked: ReadonlySet<string>;
  onSelect(row: ForceRow, add: boolean): void;
  onManage(id: string): void;
  onClose(): void;
}) {
  const { content, state, human, picked } = props;
  useEscape(true, props.onClose, false);
  const [filter, setFilter] = useState<ForceFilter>("all");
  const [search, setSearch] = useState("");
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const all = useMemo(() => forcesOf(content, state, human), [content, state, human]);
  const groups = useMemo(() => filterForces(all, filter, search), [all, filter, search]);
  const count = (f: ForceFilter) => filterForces(all, f, "").reduce((n, g) => n + g.rows.length, 0);
  const counts = useMemo(() => Object.fromEntries(FORCE_FILTERS.map((f) => [f.id, count(f.id)])), [all]);
  // A unit selected on the map is brought into view in the list.
  const list = useRef<HTMLDivElement>(null);
  const first = [...picked][0];
  useEffect(() => {
    if (first) list.current?.querySelector(`[data-unit="${CSS.escape(first)}"]`)?.scrollIntoView({ block: "nearest" });
  }, [first]);
  const searching = search.trim() !== "" || filter !== "all";
  return (
    <section className="forces" aria-label="Your forces">
      <div className="forces-head">
        <strong>Your forces</strong>
        <input type="search" placeholder="Name, place, type…" aria-label="Search your units" value={search} onChange={(e) => setSearch(e.target.value)} />
        <button className="secondary" onClick={props.onClose}>
          Close
        </button>
      </div>
      <div className="forces-filters">
        {FORCE_FILTERS.map((f) => (
          <button key={f.id} className={f.id === filter ? "jump on" : "jump"} aria-pressed={f.id === filter} onClick={() => setFilter(f.id)}>
            {f.label} {counts[f.id]}
          </button>
        ))}
      </div>
      <div className="forces-list" ref={list}>
        <table>
          <thead>
            <tr>
              <th>Unit</th>
              <th>
                <Term id="toeStrength">Strength</Term>
              </th>
              <th>
                <Term id="cohesion">Cohesion</Term>
              </th>
              <th>
                <Term id="cp">CP</Term> left
              </th>
            </tr>
          </thead>
          {groups.map((g) => {
            const open = searching || !closed.has(g.id);
            return (
              <tbody key={g.id}>
                <tr className="group">
                  <th colSpan={4}>
                    <button
                      className="link"
                      aria-expanded={open}
                      onClick={() => {
                        const next = new Set(closed);
                        if (!next.delete(g.id)) next.add(g.id);
                        setClosed(next);
                      }}
                    >
                      {g.name}
                    </button>{" "}
                    <span className="hint">{g.rows.length}</span>
                  </th>
                </tr>
                {open &&
                  g.rows.map((r) => (
                    <tr
                      key={r.id}
                      data-unit={r.id}
                      className={picked.has(r.id) ? "on" : undefined}
                      title="Click to go there, double-click to manage"
                      onClick={(e) => props.onSelect(r, e.ctrlKey || e.metaKey || e.shiftKey)}
                      onDoubleClick={() => props.onManage(r.id)}
                    >
                      <td style={{ paddingLeft: `${0.4 + r.depth * 0.9}rem` }}>
                        <button className="name">{r.name}</button>
                        <span className="hint where">
                          {r.where}
                          {r.members.length > 0 && `, ${r.members.length} units inside`}
                          {r.status.length > 0 && `, ${r.status.join(", ")}`}
                        </span>
                        {r.short.length > 0 && <span className="enemy where">Short of {r.short.map((s) => SHORT_NAMES[s]).join(", ")}</span>}
                      </td>
                      <td className={r.toe * 2 < r.full ? "enemy" : undefined}>
                        {r.toe}/{r.full}
                      </td>
                      <td className={r.cohesion <= WORN_OUT ? "enemy" : undefined}>{r.cohesion}</td>
                      <td>{r.onMap ? r.cpLeft : ""}</td>
                    </tr>
                  ))}
              </tbody>
            );
          })}
        </table>
        {groups.length === 0 && <p className="hint">No unit fits.</p>}
      </div>
    </section>
  );
}
