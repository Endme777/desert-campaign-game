/** The box beside the hex under the pointer: what a move costs, or what an attack is likely to bring. */
import { combatToe } from "@desert/engine";
import type { GameContent } from "@desert/engine";
import { hexName } from "../describe";
import type { AttackPreview, MovePreview } from "../map/preview";

const num = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
const pct = (share: number) => `${Math.round(share * 100)}%`;

export function MoveTip({ content, p }: { content: GameContent; p: MovePreview }) {
  const b = p.breakdown;
  return (
    <>
      <strong>Move to {hexName(content, p.hex)}</strong>
      <dl>
        <dt>Cost</dt>
        <dd>
          {num(p.cost)} CP, {num(p.cpAfter)} of {num(p.cpa)} used
        </dd>
        {p.cohesionLoss > 0 && (
          <>
            <dt>Cohesion</dt>
            <dd className="bad">−{num(p.cohesionLoss)}, over its CPA</dd>
          </>
        )}
        {b && (
          <>
            <dt>Breakdown</dt>
            <dd className={b.risk >= 0.5 ? "bad" : undefined}>
              {b.checks && b.risk > 0 ? `${pct(b.risk)} risk; average ${num(Math.round(b.expected * 10) / 10)} TOE, worst ${num(b.worst)}` : "no risk yet"}
            </dd>
          </>
        )}
      </dl>
    </>
  );
}

function losses(percent: { average: number; max: number }, toe: number | null) {
  const points = (x: number) => (toe === null ? "" : ` (about ${Math.round((toe * x) / 100)} TOE)`);
  return `average ${Math.round(percent.average)}%${points(percent.average)}, worst case ${percent.max}%${points(percent.max)}`;
}

export function AttackTip({ content, p }: { content: GameContent; p: AttackPreview }) {
  const f = p.forecast;
  const toe = p.attackers.reduce((n, u) => n + combatToe(content, u), 0);
  return (
    <>
      <strong>
        {p.probe ? "Probe" : "Close assault"} on {hexName(content, p.hex)}
      </strong>
      <dl>
        <dt>Attackers</dt>
        <dd>
          {p.attackers.length === 0 ? "none of your units can assault it now" : `${p.attackers.length} ${p.attackers.length === 1 ? "unit" : "units"}, ${num(p.attack)} assault points`}
        </dd>
        <dt>Ground</dt>
        <dd>
          {p.terrain}
          {p.fort > 0 ? `, fortification level ${p.fort}` : ""}
        </dd>
        {p.unreported > 0 ? (
          <>
            <dt>Odds</dt>
            <dd>
              unknown: {p.unreported} of {p.defenders} enemy {p.defenders === 1 ? "unit has" : "units have"} not been scouted. Send a patrol first.
            </dd>
          </>
        ) : (
          f && (
            <>
              <dt>Differential</dt>
              <dd>
                {p.differential! > 0 ? "+" : ""}
                {num(p.differential!)}
              </dd>
              <dt>You lose</dt>
              <dd>{losses(f.attacker, toe)}</dd>
              <dt>They lose</dt>
              <dd>{losses(f.defender, null)}</dd>
              <dt>They retreat</dt>
              <dd>{pct(f.retreat)} chance</dd>
            </>
          )
        )}
      </dl>
      {f && (
        <p className="hint">
          Before morale{p.reportAge > 0 ? `; the oldest report is ${p.reportAge} Game-${p.reportAge === 1 ? "Turn" : "Turns"} old` : ""}. Barrage and anti-armor fire come on top.
        </p>
      )}
    </>
  );
}
