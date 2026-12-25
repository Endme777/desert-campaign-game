/** One camp of prisoners you hold: more guards, guards sent back, and where the prisoners go. */
import { useState } from "react";
import type { Command, GameContent, GameState, HexId, PrisonerGroup, Side } from "@desert/engine";
import { apply, guardPoints, returnRoom, seats, spareGuards, unusedGuards } from "@desert/engine";
import { edition } from "@desert/content";
import { hexName } from "../describe";
import { Term } from "./Term";

interface Props {
  content: GameContent;
  state: GameState;
  human: Side;
  group: PrisonerGroup;
  onCommand(cmd: Command): void;
}

export function PrisonerCamp({ content, state, human, group, onCommand }: Props) {
  const departure = content.scenario.prisonerDeparture?.[human] ?? [];
  const [points, setPoints] = useState(group.points);
  const [to, setTo] = useState<HexId>("");
  const [convoyId, setConvoy] = useState("");
  const [guards, setGuards] = useState(1);
  const { pending } = state;
  if ((pending.kind !== "movement" && pending.kind !== "convoys") || pending.side !== human) return null;
  const guard = group.guardId ? state.units[group.guardId] : undefined;
  const here = Object.values(state.units).filter((u) => u.side === human && u.hex === group.hex);
  const sources = here.filter((u) => spareGuards(content, u) > 0);
  const homes = guard ? here.map((u) => ({ u, n: Math.min(unusedGuards(content, state, guard), returnRoom(content, guard, u)) })).filter((x) => x.n > 0) : [];
  const convoys = (state.logistics?.convoys ?? []).filter((c) => c.side === human && c.hex === group.hex && seats(content, c) > 0);
  const march: Command = { type: "OrderPrisoners", side: human, prisonersId: group.id, to: to.trim().toUpperCase(), points: Math.min(points, group.points), ...(convoyId ? { convoyId } : {}) };
  const tried = to.trim() ? apply(content, state, march) : null;
  const error = tried && !tried.ok ? tried.error : null;
  const { order } = group;
  return (
    <details>
      <summary>
        Orders for these <Term id="prisoners">prisoners</Term> ({guardPoints(guard)} guard points)
      </summary>
      <p className="hint">
        {order ? (order.to ? `They are on their way to ${hexName(content, order.to)}.` : "They stay here.") : "Without orders they march to the departure point once they have guards enough."} A camp needs one guard point, a march one for every prisoner point.
      </p>
      <div className="row">
        <button className="secondary" disabled={order?.to === null} onClick={() => onCommand({ type: "OrderPrisoners", side: human, prisonersId: group.id, to: null })}>
          Stay here
        </button>
        <button className="secondary" disabled={!order} onClick={() => onCommand({ type: "OrderPrisoners", side: human, prisonersId: group.id })}>
          No orders
        </button>
      </div>
      <label className="field">
        Prisoner points to send
        <input type="number" min={1} max={group.points} value={Math.min(points, group.points)} onChange={(e) => setPoints(Math.max(1, Math.min(group.points, Math.floor(Number(e.target.value) || 1))))} />
      </label>
      <label className="field">
        March to hex
        <input list={`departure-${group.id}`} value={to} placeholder={`for example ${edition.hexExample}`} onChange={(e) => setTo(e.target.value)} />
        <datalist id={`departure-${group.id}`}>
          {departure.map((h) => (
            <option key={h} value={h}>
              {hexName(content, h)}
            </option>
          ))}
        </datalist>
      </label>
      {convoys.length > 0 && (
        <label className="field">
          How
          <select value={convoyId} onChange={(e) => setConvoy(e.target.value)}>
            <option value="">on foot</option>
            {convoys.map((c) => (
              <option key={c.id} value={c.id}>
                in a convoy here, room for {seats(content, c)} points with their guards
              </option>
            ))}
          </select>
        </label>
      )}
      <button disabled={!to.trim() || !!error} onClick={() => onCommand(march)}>
        Send them
      </button>
      {error && <p className="warn">{error}.</p>}
      {sources.length > 0 && (
        <>
          <label className="field">
            Guard points
            <input type="number" min={1} value={guards} onChange={(e) => setGuards(Math.max(1, Math.floor(Number(e.target.value) || 1)))} />
          </label>
          {sources.map((u) => (
            <button key={u.id} className="secondary" disabled={guards > spareGuards(content, u)} onClick={() => onCommand({ type: "FormGuards", side: human, prisonersId: group.id, unitId: u.id, points: guards })}>
              Take {guards} from {u.name} (it can spare {spareGuards(content, u)})
            </button>
          ))}
        </>
      )}
      {homes.map(({ u, n }) => (
        <button key={u.id} className="secondary" onClick={() => onCommand({ type: "ReturnGuards", side: human, guardId: guard!.id, unitId: u.id, points: n })}>
          Send {n} unused guard points back to {u.name}
        </button>
      ))}
    </details>
  );
}
