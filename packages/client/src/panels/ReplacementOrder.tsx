/** Where a batch of replacement points goes in the convoy phase: to its unit, to a hex of your choice, or nowhere. */
import { useState } from "react";
import type { Command, GameContent, GameState, HexId, ReplacementPoints, Side } from "@desert/engine";
import { apply, mapIndex, mayRide } from "@desert/engine";

interface Props {
  content: GameContent;
  state: GameState;
  points: ReplacementPoints;
  human: Side;
  onCommand(cmd: Command): void;
}

export function ReplacementOrder({ content, state, points: r, human, onCommand }: Props) {
  const [to, setTo] = useState<HexId>(r.order ?? "");
  const name = content.elementTypes[r.type]?.name ?? r.type;
  const hex = to.trim().toUpperCase();
  const send = (to?: HexId | null) => onCommand({ type: "OrderReplacements", side: human, replacementsId: r.id, ...(to === undefined ? {} : { to }) });
  // Men on foot may ride in the trucks of a convoy that stands with them, if it has the room.
  const lift = (convoyId: string): Command => ({ type: "OrderReplacements", side: human, replacementsId: r.id, ...(r.order === undefined ? {} : { to: r.order }), convoyId });
  const convoys = mayRide(content, r) ? (state.logistics?.convoys ?? []).filter((c) => c.side === human && c.hex === r.hex && (c.id === r.ride || apply(content, state, lift(c.id)).ok)) : [];
  return (
    <span className="row">
      <select
        aria-label={`Orders for ${r.toe} ${name}`}
        value={r.order === undefined ? "unit" : r.order === null ? "stay" : "hex"}
        onChange={(e) => (e.target.value === "unit" ? send() : e.target.value === "stay" ? send(null) : hex && mapIndex(content).hexes.has(hex) && send(hex))}
      >
        <option value="unit">{r.unitId ? "travel to their unit" : "no orders"}</option>
        <option value="stay">stay here</option>
        <option value="hex" disabled={!mapIndex(content).hexes.has(hex)}>
          go to {hex || "the hex typed here"}
        </option>
      </select>
      <input aria-label={`Hex for ${r.toe} ${name}`} size={7} placeholder="hex" value={to} onChange={(e) => setTo(e.target.value)} />
      {convoys.length > 0 && (
        <select aria-label={`How ${r.toe} ${name} travel`} value={r.ride ?? ""} onChange={(e) => (e.target.value ? onCommand(lift(e.target.value)) : send(r.order))}>
          <option value="">on foot</option>
          {convoys.map((c) => (
            <option key={c.id} value={c.id}>
              in the trucks of convoy {c.id} ({c.trucks.light + c.trucks.medium + c.trucks.heavy} Truck Points)
            </option>
          ))}
        </select>
      )}
    </span>
  );
}
