/** The after-combat report on screen: after a battle, and again from the log or the war diary. */
import type { GameContent, Side } from "@desert/engine";
import { otherSide } from "@desert/engine";
import type { CombatReport, ReportResult, ReportRow } from "../combatReport";
import { hexName, SIDE_NAMES } from "../describe";
import { signed } from "./Battle";
import { DiceMark } from "./DiceMark";
import { TermText } from "./Term";
import { useEscape } from "../escape";

/** A line whose outcome the dice decided. Anything that shows its rolls belongs here. */
function Result({ result, human }: { result: ReportResult; human: Side }) {
  return (
    <li>
      <TermText text={result.text} />
      <DiceMark rolls={result.dice} human={human} />
    </li>
  );
}

const round = (n: number) => Math.round(n * 10) / 10;

function change([from, to]: readonly [number, number], show: (n: number) => string) {
  return from === to ? show(from) : <strong className={to < from ? "worse" : "better"}>{`${show(from)} \u2192 ${show(to)}`}</strong>;
}

function Rows({ rows, own }: { rows: readonly ReportRow[]; own: boolean }) {
  if (rows.length === 0) return <p className="hint">{own ? "Nobody took part." : "Which units took part is not known."}</p>;
  return (
    <table>
      <thead>
        <tr>
          <th>Unit</th>
          {own && (
            <>
              <th>TOE</th>
              <th>
                <TermText text="Cohesion" />
              </th>
              <th>Ammunition used</th>
            </>
          )}
          <th>What became of it</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i}>
            <td>{r.name}</td>
            {own && (
              <>
                <td>{r.toe && change(r.toe, String)}</td>
                <td>{typeof r.cohesion === "string" ? <span className="hint">{r.cohesion}</span> : r.cohesion && change(r.cohesion, signed)}</td>
                <td>{r.ammo === undefined ? "" : round(r.ammo)}</td>
              </>
            )}
            <td>{r.fate.join("; ") || (own && r.toe && r.toe[0] === r.toe[1] ? "unharmed" : own ? "" : "nothing reported")}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Report({ content, report: r, human }: { content: GameContent; report: CombatReport; human: Side }) {
  const enemy = otherSide(human);
  const part = (side: Side) => (r.roles ?? ["attacking", "defending"])[side === r.attacker ? 0 : 1];
  return (
    <article className={`combat-report ${r.tone}`} aria-label={hexName(content, r.hex)}>
      <h3>{r.verdict}</h3>
      {r.reasons.length > 0 && (
        <>
          <h4>Why it went this way</h4>
          <ul>
            {r.reasons.map((x) => (
              <li key={x}>
                <TermText text={x} />
              </li>
            ))}
          </ul>
        </>
      )}
      <h4>
        Your troops, {SIDE_NAMES[human]}, {part(human)}
      </h4>
      <Rows rows={r.rows[human]} own />
      <h4>
        The enemy, {SIDE_NAMES[enemy]}, {part(enemy)}
      </h4>
      <Rows rows={r.rows[enemy]} own={false} />
      {r.enemyLosses && <p className="hint">{r.enemyLosses}</p>}
      {r.results.length > 0 && (
        <>
          <h4>Decided by the dice</h4>
          <ul>
            {r.results.map((x, i) => (
              <Result key={i} result={x} human={human} />
            ))}
          </ul>
        </>
      )}
    </article>
  );
}

export function CombatReportWindow({ content, reports, human, onClose }: { content: GameContent; reports: readonly CombatReport[]; human: Side; onClose(): void }) {
  useEscape(true, onClose);
  return (
    <div className="modal-back" role="dialog" aria-modal="true" aria-label="After-combat report">
      <div className="modal wide">
        <h2>
          After-combat report{" "}
          {reports[0] && (
            <span className="hint">
              Game-Turn {reports[0].turn}, Stage {reports[0].stage}
            </span>
          )}
        </h2>
        {[...reports.filter((r) => r.tone !== "even"), ...reports.filter((r) => r.tone === "even")].map((r) => (
          <Report key={r.id} content={content} report={r} human={human} />
        ))}
        <div className="row">
          <button onClick={onClose}>Close the report</button>
        </div>
      </div>
    </div>
  );
}
