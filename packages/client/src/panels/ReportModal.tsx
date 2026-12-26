/**
 * The report that pops up when play comes back to the player: a short
 * overview of what happened, the issues that need attention now, and the
 * full list of events on request.
 */
import { useState } from "react";
import type { DiceThrow, GameContent, GameState, Side } from "@desert/engine";
import { victoryResult, viewFor } from "@desert/engine";
import type { StageReport } from "../session";
import { resultText, hexName, SIDE_NAMES } from "../describe";
import { needsOf } from "../needs";
import { DiceMark } from "./DiceMark";
import { logLines } from "./EventLog";
import { TermText } from "./Term";
import { count } from "../plurals";
import { useEscape } from "../escape";

/** Too small for a report. */
const QUIET = new Set(["FuelDrawn"]);

export function ReportModal({ report, content, human, onClose, onReplay }: { report: StageReport; content: GameContent; human: Side; onClose(): void; onReplay(): void }) {
  useEscape(true, onClose);
  const [full, setFull] = useState(false);
  const { state, events } = report;
  const enemy: Side = human === "axis" ? "commonwealth" : "axis";
  const lost = (side: Side) => events.filter((e) => e.type === "UnitEliminated" && e.side === side);
  const control = events.filter((e) => e.type === "ControlChanged");
  const assaults = events.filter((e) => e.type === "CloseAssault");
  const captured = events.filter((e) => e.type === "SupplyCaptured");
  const arrived = events.filter((e) => e.type === "SupplyArrived" && e.side === human);

  const overview: (string | { readonly text: string; readonly dice: readonly DiceThrow[] })[] = [];
  if (assaults.length) overview.push({ text: `${count(assaults.length, "close assault")} ${assaults.length === 1 ? "was" : "were"} fought.`, dice: assaults.flatMap((e) => (e.dice ?? []).map((t) => (e.type === "CloseAssault" ? { ...t, what: hexName(content, e.target) } : t))) });
  for (const s of [human, enemy] as Side[]) {
    const l = lost(s);
    if (l.length) overview.push(`${SIDE_NAMES[s]} lost ${count(l.length, "unit")}: ${l.map((e) => (e.type === "UnitEliminated" ? e.name : "")).join(", ")}.`);
  }
  for (const e of events) if (e.type === "UnitArrived") overview.push(`${e.name} (${SIDE_NAMES[e.side]}) arrived at ${hexName(content, e.hex)}.`);
  for (const e of control) if (e.type === "ControlChanged") overview.push(`${SIDE_NAMES[e.side]} took ${hexName(content, e.hex)}.`);
  const capBy = (s: Side) => captured.filter((e) => e.type === "SupplyCaptured" && e.by === s).length;
  if (capBy(human)) overview.push(`You captured ${count(capBy(human), "enemy supply unit")}.`);
  if (capBy(enemy)) overview.push(`The enemy captured ${capBy(enemy)} of your supply units.`);
  for (const e of arrived) if (e.type === "SupplyArrived") overview.push({ text: `${count(e.count, "new supply unit")} reached ${hexName(content, e.hex)}.`, dice: e.dice ?? [] });
  for (const e of events) if (e.type === "NoSupplyArrived" && e.side === human) overview.push({ text: "No new supply units reached you.", dice: e.dice ?? [] });
  if (overview.length === 0) overview.push("A quiet Stage: no fighting and no ground changed hands.");

  const issues = report.final ? [] : pressingIssues(content, state, human);
  const standing = report.final ? null : victoryResult(content, state);
  return (
    <div className="modal-back" role="dialog" aria-modal="true">
      <div className="modal">
        <h2>{report.title}</h2>
        {report.final && <p className="result">{state.result ? resultText(state.result) : "Draw"}</p>}
        <h3>What happened</h3>
        <ul>
          {overview.map((l, i) => (
            <li key={i}>
              <TermText text={typeof l === "string" ? l : l.text} />
              {typeof l !== "string" && <DiceMark rolls={l.dice} human={human} />}
            </li>
          ))}
        </ul>
        {issues.length > 0 && (
          <>
            <h3>Needs your attention</h3>
            <ul className="issues">
              {issues.map((l, i) => (
                <li key={i}>{typeof l === "string" ? <TermText text={l} /> : l}</li>
              ))}
            </ul>
          </>
        )}
        {standing && <p className="hint">If the game ended now: {resultText(standing)}.</p>}
        {full && (
          <ol className="full">
            {logLines(events.map((event, n) => ({ n, event })), state, content, human, Infinity, QUIET)
              .reverse()
              .map((l) => (
                <li key={l.n}>
                  <TermText text={l.text} />
                  <DiceMark rolls={l.dice} human={human} />
                </li>
              ))}
          </ol>
        )}
        <div className="row">
          <button onClick={onClose}>Continue</button>
          {report.final && (
            <button className="secondary" onClick={onReplay}>
              Replay the campaign
            </button>
          )}
          <button className="secondary" onClick={() => setFull(!full)}>
            {full ? "Hide full report" : "Show full report"}
          </button>
        </div>
      </div>
    </div>
  );
}

/** The player's most urgent problems, worst first, at most six. */
function pressingIssues(content: GameContent, state: GameState, human: Side): string[] {
  return needsOf(content, viewFor(state, human, content).state, human)
    .filter((n) => n.id !== "toMove")
    .slice(0, 6)
    .map((n) => `${n.text}: ${n.targets.slice(0, 8).map((t) => t.label).join(", ")}${n.targets.length > 8 ? ` and ${n.targets.length - 8} more` : ""}.`);
}
