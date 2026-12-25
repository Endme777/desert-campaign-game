import type { DiceThrow, GameContent, GameEvent, GameState, Side } from "@desert/engine";
import type { LogEntry } from "../session";
import { describe, hexName, isPrivateToEnemy, MISSION_NAMES, SIDE_NAMES } from "../describe";
import { DiceMark } from "./DiceMark";
import { reportIdOf } from "../combatReport";
import { TermText } from "./Term";

const QUIET = new Set(["FuelDrawn", "PhaseStarted", "PhaseEnded"]);

export function EventLog({ log, state, content, human, onReport }: { log: readonly LogEntry[]; state: GameState; content: GameContent; human: Side; onReport(id: number): void }) {
  return (
    <section className="panel log">
      <h2>Events</h2>
      <ol>
        {logLines(log, state, content, human).map((l) => (
          <li key={l.n} className={l.stage ? "stage" : undefined}>
            <TermText text={l.text} />
            <DiceMark rolls={l.dice} human={human} />
            {l.report !== undefined && (
              <button className="jump" onClick={() => onReport(l.report!)}>
                Report
              </button>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}

export interface LogLine {
  readonly n: number;
  readonly text: string;
  readonly stage: boolean;
  /** The throws that decided it. */
  readonly dice?: readonly DiceThrow[];
  /** The after-combat report that tells more. */
  readonly report?: number;
}

/** Small events of a Stage that share one line: what they have in common, or null for an event with a line of its own. */
function family(e: GameEvent): string | null {
  switch (e.type) {
    case "AirMissionFlown":
      return `${e.type}.${e.side}.${e.kind}`;
    case "WellDrawn":
      return e.type;
    case "ConvoyBrokeDown":
      return e.trucks === 0 ? e.type : null;
    case "BreakdownCheck":
      return e.toeLost === 0 ? e.type : null;
    default:
      return null;
  }
}

/** One line for two or more events of a family, oldest first. */
function together(events: readonly GameEvent[], content: GameContent): string {
  const e = events[0]!;
  const places = [...new Set(events.flatMap((x) => (x.type === "AirMissionFlown" ? [hexName(content, x.target)] : x.type === "WellDrawn" ? [hexName(content, x.hex)] : [])))];
  const where = places.length > 4 ? `${places.slice(0, 4).join(", ")} and ${places.length - 4} more` : places.join(", ");
  switch (e.type) {
    case "AirMissionFlown":
      return `${SIDE_NAMES[e.side]}: ${events.reduce((n, x) => n + (x.type === e.type ? x.planes : 0), 0)} planes on ${events.length} ${MISSION_NAMES[e.kind]} missions, over ${where}.`;
    case "WellDrawn":
      return `${events.length} times units drew from wells, ${events.reduce((n, x) => n + (x.type === e.type ? x.water : 0), 0)} water in all, at ${where}.`;
    case "ConvoyBrokeDown":
      return `${events.length} convoys drove without a breakdown.`;
    default:
      return `${events.length} times units drove on without a breakdown.`;
  }
}

/** The newest events first, one line each; the air missions of a Stage share a line for each side and kind, and so do draws on wells and drives without a breakdown. */
export function logLines(log: readonly LogEntry[], state: GameState, content: GameContent, human: Side, most = 150, quiet: ReadonlySet<string> = QUIET): LogLine[] {
  const out: LogLine[] = [];
  const families = new Map<string, { at: number; events: GameEvent[] }>();
  /** The throws, named after the unit where a line speaks of several. */
  const named = (e: GameEvent): readonly DiceThrow[] => {
    const id = e.type === "WellDrawn" || e.type === "BreakdownCheck" ? e.unitId : null;
    const what = id !== null ? (state.units[id]?.name ?? (state.logistics?.convoys.some((c) => c.id === id) ? "a truck convoy" : id)) : e.type === "ConvoyBrokeDown" ? hexName(content, e.hex) : null;
    return what === null ? (e.dice ?? []) : (e.dice ?? []).map((t) => ({ ...t, what }));
  };
  for (const { n, event: e } of [...log].reverse()) {
    if (quiet.has(e.type) || isPrivateToEnemy(e, state, human)) continue;
    const text = describe(e, state, content, human);
    if (!text) continue;
    const key = family(e);
    const f = key === null ? undefined : families.get(key);
    if (f) {
      f.events.unshift(e);
      out[f.at] = { n: out[f.at]!.n, text: together(f.events, content), stage: false, dice: f.events.flatMap(named) };
      continue;
    }
    // Going back in time, a Stage's start ends the reading of that Stage.
    if (e.type === "StageStarted") families.clear();
    if (out.length >= most) break;
    if (key !== null) families.set(key, { at: out.length, events: [e] });
    const report = reportIdOf(e);
    out.push({ n, text, stage: e.type === "StageStarted", dice: e.dice, ...(report !== undefined ? { report } : {}) });
  }
  return out;
}
