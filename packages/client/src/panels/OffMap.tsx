/** Marches to and between the boxes west of the map (8.8). */
import type { Command, GameContent, GameState, HexId, Side } from "@desert/engine";
import { MAP_EDGE, nameOf, offMapMarchError, offMapStages } from "@desert/engine";
import { count } from "../plurals";

interface Props {
  readonly content: GameContent;
  readonly state: GameState;
  readonly human: Side;
  onCommand(cmd: Command): void;
}

const stagesText = (n: number) => `${n} Operations Stage${n === 1 ? "" : "s"}`;

/** At the western edge: the units here that can leave the map, and where to. */
export function OffMapFromHere(p: Props & { readonly hex: HexId }) {
  const { content, state, human, hex } = p;
  const boxes = content.scenario.offMap?.boxes ?? [];
  if (content.scenario.offMap?.edge !== hex) return null;
  const units = Object.values(state.units).filter((u) => u.side === human && u.hex === hex && boxes.some((b) => !offMapMarchError(content, state, human, u.id, b.id)));
  if (units.length === 0) return null;
  return (
    <div className="choice">
      <strong>Off the map to the west</strong>
      <p className="hint">The unit leaves at once and takes the fuel for the whole way along.</p>
      {units.map((u) => (
        <label key={u.id} className="field small">
          {u.name}
          <select value="" onChange={(e) => e.target.value && p.onCommand({ type: "MarchOffMap", side: human, unitId: u.id, to: e.target.value })}>
            <option value="">stays</option>
            {boxes
              .filter((b) => !offMapMarchError(content, state, human, u.id, b.id))
              .map((b) => (
                <option key={b.id} value={b.id}>
                  to {b.name}, {stagesText(offMapStages(content, u, MAP_EDGE, b.id)!)}
                </option>
              ))}
          </select>
        </label>
      ))}
    </div>
  );
}

/** Everyone off the map, with the orders they can take. */
export function OffMapUnits(p: Props) {
  const { content, state, human } = p;
  const away = (state.offMap ?? []).filter((o) => o.unit.side === human);
  if (away.length === 0) return null;
  const goals = [MAP_EDGE, ...content.scenario.offMap!.boxes.map((b) => b.id)];
  return (
    <details open>
      <summary>Off the map: {count(away.length, "unit")}</summary>
      {away.map((o) => {
        const can = (to: string | null) => !offMapMarchError(content, state, human, o.unit.id, to);
        const go = (to: string | null) => p.onCommand({ type: "MarchOffMap", side: human, unitId: o.unit.id, to });
        return (
          <div key={o.unit.id} className="order">
            <span>
              {o.unit.name}:{" "}
              {o.to === undefined ? `in ${nameOf(content, o.at)}` : `on the way from ${nameOf(content, o.at)} to ${nameOf(content, o.to)}, ${o.gone} of ${stagesText(o.stages!)}${o.halted ? ", halted" : ""}`}
            </span>
            {o.to === undefined ? (
              goals.some(can) && (
                <select aria-label={`Send ${o.unit.name}`} value="" onChange={(e) => e.target.value && go(e.target.value)}>
                  <option value="">stays</option>
                  {goals.filter(can).map((g) => (
                    <option key={g} value={g}>
                      to {nameOf(content, g)}, {stagesText(offMapStages(content, o.unit, o.at, g)!)}
                    </option>
                  ))}
                </select>
              )
            ) : (
              <>
                {o.halted
                  ? can(o.to) && (
                      <button className="jump" onClick={() => go(o.to!)}>
                        March on
                      </button>
                    )
                  : can(null) && (
                      <button className="jump" onClick={() => go(null)}>
                        Halt
                      </button>
                    )}
                {can(o.at) && (
                  <button className="jump" onClick={() => go(o.at)}>
                    Turn back
                  </button>
                )}
              </>
            )}
          </div>
        );
      })}
    </details>
  );
}
