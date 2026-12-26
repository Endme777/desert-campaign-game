/**
 * Orders for squadrons on the ground: where they are based (35.12), planes
 * sent to weak squadrons (35.22), what the planes are loaded with (4.44),
 * pilots (40.13) and new ground units (34.82).
 */
import { useState } from "react";
import type { Command, GameContent, GameState, HexId, Side } from "@desert/engine";
import { isMapHex, loadError, movePilotError, moveSquadronError, raiseSquadronError, transferError } from "@desert/engine";
import { hexName, squadronName } from "../describe";
import { Term } from "./Term";

interface Props {
  readonly content: GameContent;
  readonly state: GameState;
  readonly human: Side;
  readonly hex: HexId;
  onCommand(cmd: Command): void;
}

const planeName = (content: GameContent, type: string) => content.rules.air?.aircraft[type]?.name ?? type;

export function SquadronControls(p: Props) {
  const { content, state, human } = p;
  const [open, setOpen] = useState<string | null>(null);
  const own = (state.air?.squadrons ?? []).filter((s) => s.side === human && s.hex === p.hex);
  const nations = [...new Set((content.scenario.air?.squadrons ?? []).concat().filter((s) => s.side === human).map((s) => s.nation as string)), ...(human === "axis" ? ["german"] : [])];
  const raise = [...new Set(nations)].filter((n) => !raiseSquadronError(content, state, human, n, p.hex));
  if (own.length === 0 && raise.length === 0) return null;
  return (
    <div className="choice">
      {own.map((sq) => (
        <div key={sq.id}>
          <button className="link" aria-expanded={open === sq.id} onClick={() => setOpen(open === sq.id ? null : sq.id)}>
            Orders for squadron {squadronName(sq.id)}
          </button>
          {open === sq.id && <SquadronOrders {...p} id={sq.id} />}
        </div>
      ))}
      {raise.map((n) => (
        <button key={n} className="secondary" onClick={() => p.onCommand({ type: "RaiseSquadron", side: human, nation: n, hex: p.hex })}>
          Bring in a new {human === "axis" ? `${n[0]!.toUpperCase()}${n.slice(1)} ` : ""}ground unit here
        </button>
      ))}
    </div>
  );
}

function SquadronOrders(p: Props & { id: string }) {
  const { content, state, human, id } = p;
  const sq = state.air!.squadrons.find((s) => s.id === id)!;
  const [base, setBase] = useState("");
  const [type, setType] = useState(sq.planes[0]?.type ?? "");
  const [count, setCount] = useState(1);
  const [to, setTo] = useState("");
  const [rating, setRating] = useState<number | null>(null);
  const [pilotTo, setPilotTo] = useState("");
  const bases = state.pending.kind === "movement" ? state.air!.facilities.filter((f) => !moveSquadronError(content, state, human, id, f.hex)).map((f) => f.hex) : [];
  const entry = sq.planes.find((x) => x.type === type) ?? sq.planes[0];
  const have = entry ? entry.ready + entry.unready : 0;
  const n = Math.min(count, have);
  const others = state.air!.squadrons.filter((o) => o.side === human && o.id !== id);
  const takers = entry ? others.filter((o) => !transferError(content, state, human, id, o.id, entry.type, Math.max(1, n))) : [];
  const pilot = rating !== null && sq.pilots.includes(rating) ? rating : sq.pilots[0];
  const pilotTakers = pilot === undefined ? [] : others.filter((o) => !movePilotError(content, state, human, id, o.id, pilot));
  const label = (s: { id: string; hex: HexId; planes: readonly { type: string; ready: number; unready: number }[] }) =>
    `${squadronName(s.id)}, ${hexName(content, s.hex)} (${s.planes.reduce((k, x) => k + x.ready + x.unready, 0)} planes)`;
  const loads = [...new Set(sq.planes.map((x) => content.rules.air!.aircraft[x.type]!.base ?? x.type))].filter((t) => (content.rules.air!.aircraft[t]?.loads?.length ?? 0) > 0 && !loadError(content, state, human, id, t, t));
  return (
    <>
      {bases.length > 0 && (
        <div className="row">
          <select aria-label="New base" value={base} onChange={(e) => setBase(e.target.value)}>
            <option value="">move to…</option>
            {bases.map((h) => (
              <option key={h} value={h}>
                {hexName(content, h)}
              </option>
            ))}
          </select>
          <button className="secondary" disabled={!bases.includes(base)} onClick={() => p.onCommand({ type: "MoveSquadron", side: human, squadronId: id, to: base })}>
            Move squadron
          </button>
        </div>
      )}
      {loads.map((t) => {
        const plane = content.rules.air!.aircraft[t]!;
        return (
          <label key={t} className="field">
            Get {plane.name} ready as
            <select value={sq.loads?.[t] ?? t} onChange={(e) => p.onCommand({ type: "SetLoad", side: human, squadronId: id, planeType: t, as: e.target.value })}>
              {[t, ...plane.loads!].map((l) => {
                const row = content.rules.air!.aircraft[l]!;
                return (
                  <option key={l} value={l}>
                    {row.name}: range {row.range}, maneuver {row.maneuver}
                    {row.bomb > 0 ? `, ${row.bomb} bomb points` : ""}
                  </option>
                );
              })}
            </select>
          </label>
        );
      })}
      {entry && others.some((o) => !transferError(content, state, human, id, o.id, entry.type, 1)) && (
        <div className="row">
          Send
          <input type="number" aria-label="Planes to send" min={1} max={have} value={n} onChange={(e) => setCount(Math.max(1, Math.min(have, Math.floor(Number(e.target.value) || 1))))} />
          <select aria-label="Type of plane" value={entry.type} onChange={(e) => setType(e.target.value)}>
            {sq.planes.map((x) => (
              <option key={x.type} value={x.type}>
                {planeName(content, x.type)} ({x.ready + x.unready})
              </option>
            ))}
          </select>
          <select aria-label="Squadron that takes the planes" value={to} onChange={(e) => setTo(e.target.value)}>
            <option value="">to…</option>
            {takers.map((o) => (
              <option key={o.id} value={o.id}>
                {label(o)}
              </option>
            ))}
          </select>
          <button className="secondary" disabled={!takers.some((o) => o.id === to)} onClick={() => p.onCommand({ type: "TransferPlanes", side: human, from: id, to, planeType: entry.type, planes: n })}>
            Send planes
          </button>
        </div>
      )}
      {pilotTakers.length > 0 && (
        <div className="row">
          <Term id="pilots">Pilot</Term>
          <select aria-label="Pilot" value={pilot} onChange={(e) => setRating(Number(e.target.value))}>
            {[...new Set(sq.pilots)].map((r) => (
              <option key={r} value={r}>
                rated {r}
              </option>
            ))}
          </select>
          <select aria-label="Squadron that takes the pilot" value={pilotTo} onChange={(e) => setPilotTo(e.target.value)}>
            <option value="">to…</option>
            {pilotTakers.map((o) => (
              <option key={o.id} value={o.id}>
                {label(o)}
              </option>
            ))}
          </select>
          <button className="secondary" disabled={!pilotTakers.some((o) => o.id === pilotTo)} onClick={() => p.onCommand({ type: "MovePilot", side: human, from: id, to: pilotTo, rating: pilot! })}>
            Send pilot
          </button>
        </div>
      )}
      {(sq.repairing ?? []).map((r, i) => (
        <p key={i} className="hint">
          {r.planes} {planeName(content, r.type)} under repair for {r.stages} more {r.stages === 1 ? "Stage" : "Stages"}
        </p>
      ))}
      {!isMapHex(sq.hex) ? null : <p className="hint">A squadron that moves has to get its planes ready again.</p>}
    </>
  );
}
