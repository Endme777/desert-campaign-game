/** Malta's air facilities (44.1): which squadrons and AA Points are where, and how the first capacity is shared out. */
import { squadronName } from "../describe";
import { useState } from "react";
import type { Command, GameContent, GameState, HexId, Side } from "@desert/engine";
import { aaPlaces, maltaLayoutError, maltaLevelsOpen, placesAt } from "@desert/engine";
import { Term } from "./Term";

interface Props {
  readonly content: GameContent;
  readonly state: GameState;
  readonly human: Side;
  readonly hex: HexId;
  onCommand(cmd: Command): void;
}

export function MaltaFields(p: Props) {
  const { content, state, human } = p;
  const base = state.air?.facilities.find((f) => f.hex === p.hex && f.fields);
  const [guns, setGuns] = useState<Readonly<Record<string, number>> | null>(null);
  const [levels, setLevels] = useState<Readonly<Record<string, number>> | null>(null);
  if (!base?.fields || human !== "commonwealth") return null;
  const fields = base.fields;
  const at = placesAt(content, base, state.air!.squadrons);
  const aa = guns ?? aaPlaces(state, base);
  const cap = levels ?? Object.fromEntries(fields.map((f) => [f.id, f.level]));
  const open = maltaLevelsOpen(content, state);
  const now = !maltaLayoutError(content, state, human, {});
  const send = (to: { squadrons?: Record<string, string | null>; aa?: Readonly<Record<string, number>>; levels?: Readonly<Record<string, number>> }) => p.onCommand({ type: "LayOutMalta", side: human, to });
  const gunsError = guns && maltaLayoutError(content, state, human, { aa: guns });
  const capError = levels && maltaLayoutError(content, state, human, { levels });
  const number = (label: string, value: number, set: (n: number) => void) => <input type="number" aria-label={label} min={0} value={value} onChange={(e) => set(Math.max(0, Math.floor(Number(e.target.value) || 0)))} />;
  return (
    <details>
      <summary>
        <Term id="malta">Malta</Term>'s air facilities: capacity {base.level} of {base.max}, {state.air!.maltaAa ?? 0} AA Points
      </summary>
      <table>
        <thead>
          <tr>
            <th>Facility</th>
            <th>Capacity</th>
            <th>AA Points</th>
            <th>Squadrons</th>
          </tr>
        </thead>
        <tbody>
          {fields.map((f) => (
            <tr key={f.id}>
              <td>{f.name}</td>
              <td>
                {now && open ? number(`Capacity of ${f.name}`, cap[f.id] ?? 0, (n) => setLevels({ ...cap, [f.id]: n })) : f.level} of {f.max}
              </td>
              <td>{now ? number(`AA Points at ${f.name}`, aa[f.id] ?? 0, (n) => setGuns({ ...aa, [f.id]: n })) : (aa[f.id] ?? 0)}</td>
              <td>{[...at].filter(([, x]) => x === f.id).map(([id]) => id).join(", ") || "none"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {levels && (
        <p>
          <button className="secondary" disabled={!!capError} onClick={() => (send({ levels }), setLevels(null))}>
            Share out the capacity so
          </button>{" "}
          {capError && <span className="warn">{capError}.</span>}
        </p>
      )}
      {guns && (
        <p>
          <button className="secondary" disabled={!!gunsError} onClick={() => (send({ aa: guns }), setGuns(null))}>
            Place the guns so
          </button>{" "}
          {gunsError && <span className="warn">{gunsError}.</span>}
        </p>
      )}
      {now &&
        state.air!.squadrons
          .filter((s) => s.side === human && s.hex === p.hex)
          .map((s) => (
            <label key={s.id} className="field">
              {squadronName(s.id)} at
              <select value={s.field ?? ""} onChange={(e) => send({ squadrons: { [s.id]: e.target.value || null } })}>
                <option value="">wherever there is room</option>
                {fields
                  .filter((f) => !maltaLayoutError(content, state, human, { squadrons: { [s.id]: f.id } }))
                  .map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
              </select>
            </label>
          ))}
    </details>
  );
}
