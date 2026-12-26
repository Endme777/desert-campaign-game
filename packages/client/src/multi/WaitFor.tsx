/** Whom play is waiting for, shown in place of the decision when it is somebody else's. */
import type { Decision, Side } from "@desert/engine";
import { SIDE_NAMES } from "../describe";
import { stepName } from "../panels/steps";
import type { TableView } from "./table";
import { ROLE_INFO, rolesOfDecision, whoseDecision } from "./roles";

export function WaitFor({ decision, human, view, onStepIn }: { decision: Exclude<Decision, { kind: "gameOver" }>; human: Side; view: TableView; onStepIn?: () => void }) {
  const players = view.room?.players ?? [];
  const { side } = decision;
  const seated = players.filter((p) => p.side === side);
  if (seated.length === 0) return <p className="hint">The computer ({SIDE_NAMES[side]}) is playing…</p>;
  if (seated.every((p) => !p.here)) return <p className="hint">Waiting for {seated.map((p) => p.name).join(" and ")} ({SIDE_NAMES[side]}) to come back.</p>;
  // Which post the enemy is busy with is his business.
  if (side !== human) return <p className="hint">Waiting for the {SIDE_NAMES[side]}: {seated.map((p) => p.name).join(", ")}.</p>;
  const names = whoseDecision(players, side, decision).map((id) => players.find((p) => p.id === id)!.name);
  const roles = rolesOfDecision(decision);
  return (
    <>
      <p className="hint">
        {stepName(decision)}: waiting for {names.join(" or ")}{roles.length === 1 ? ` (${ROLE_INFO[roles[0]!].name})` : ""}.
      </p>
      {onStepIn && (
        <button className="secondary" onClick={onStepIn}>
          Decide it yourself
        </button>
      )}
    </>
  );
}
