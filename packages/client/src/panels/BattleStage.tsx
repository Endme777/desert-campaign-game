/**
 * The battle played out: both sides lined up, the dice rolling, the losses
 * step by step. It only shows results the game has already worked out, and of
 * the enemy only what the plain results list would say as well.
 */
import { useEffect, useMemo, useState } from "react";
import type { GameContent, GameState, Side, Unit } from "@desert/engine";
import type { FightRecord } from "../combatReport";
import { battlesOf, castOf, rollsOf } from "../combatReport";
import { describe, hexName, isPrivateToEnemy, SIDE_NAMES } from "../describe";
import type { Face } from "../map/counters";
import { faceOf } from "../map/counters";
import { barColour, colours, cssColour } from "../map/palette";
import { useComfort } from "../comfort";
import { useEscape } from "../escape";
import { playNoise } from "../sound";
import { DiceMark } from "./DiceMark";
import { PIPS } from "./pips";
import { TermText } from "./Term";

const SIZE_MARK: Record<Unit["size"], string> = { division: "XX", superBrigade: "X+", brigade: "X", battalion: "II", company: "I", hq: "HQ" };

/** What became of a unit in this battle, so far. */
type Fate = "lost" | "back" | null;

function Counter({ face, name, left, fate }: { face: Face; name: string; left: number | null; fate: Fate }) {
  const [fill, ink] = colours().table[face.side];
  const k = face.kind;
  return (
    <div className={`soldier${fate ? ` ${fate}` : ""}`} title={name}>
      <svg viewBox="0 0 44 44" width="52" height="52" aria-hidden="true">
        <rect x="1" y="1" width="42" height="42" rx="5" fill={fill} stroke={ink} strokeWidth="1.5" />
        <text x="22" y="10" textAnchor="middle" fontSize="7" fontWeight="bold" fill={ink}>
          {SIZE_MARK[face.size]}
        </text>
        <g stroke={ink} strokeWidth="1.6" fill="none">
          <rect x="8" y="12.5" width="28" height="16" fill="#f6ecd4" />
          {(k === "infantry" || k === "machinegun" || k === "engineer") && <path d="M8 12.5 L36 28.5 M36 12.5 L8 28.5" />}
          {k === "tank" && <rect x="13" y="16.5" width="18" height="8" rx="4" />}
          {k === "recce" && <path d="M8 28.5 L36 12.5" />}
          {(k === "gun" || k === "antiaircraft") && <circle cx="22" cy="20.5" r="3.4" fill={ink} />}
          {k === "antitank" && <path d="M8 28.5 L22 12.5 L36 28.5" />}
        </g>
        {k === "unknown" && (
          <text x="22" y="25" textAnchor="middle" fontSize="13" fontWeight="bold" fill="#2b2b2b">
            ?
          </text>
        )}
        <rect x="6" y="33" width="32" height="5" fill="rgba(0,0,0,0.45)" />
        {left !== null && <rect className="strength" x="6" y="33" width={32 * left} height="5" fill={cssColour(barColour(left))} />}
      </svg>
      <span>{face.name}</span>
    </div>
  );
}

/** Two dice, one read as tens and one as units; they tumble until `still`. */
function Dice({ roll, still, side }: { roll: number; still: boolean; side: Side }) {
  const [spin, setSpin] = useState(0);
  const { lessMotion } = useComfort();
  useEffect(() => {
    if (still || lessMotion) return;
    const id = window.setInterval(() => setSpin((n) => n + 1), 80);
    return () => window.clearInterval(id);
  }, [still, lessMotion]);
  const faces = [Math.floor(roll / 10), roll % 10];
  if (faces.some((n) => n < 1 || n > 6)) return null;
  return (
    <span className={still ? "dice" : "dice rolling"} role="img" aria-label={still ? `Roll ${roll}` : "Rolling"}>
      {faces.map((n, i) => {
        const shown = still ? n : ((spin * (i + 2) + i * 3) % 6) + 1;
        return (
          <svg key={i} viewBox="0 0 24 24" width="38" height="38" style={still ? undefined : { transform: `rotate(${spin * (i ? -47 : 41)}deg)` }}>
            <rect x="1" y="1" width="22" height="22" rx="5" fill={i ? "#f4ead2" : colours().table[side][0]} stroke="#1b1b1b" />
            {PIPS[shown]!.map(([x, y]) => (
              <circle key={`${x},${y}`} cx={x} cy={y} r="2.2" fill={i ? "#1b1b1b" : "#fff"} />
            ))}
          </svg>
        );
      })}
    </span>
  );
}

const ROLL_MS = 750;
const STEP_MS = 1500;

export function BattleStage(props: {
  content: GameContent;
  state: GameState;
  human: Side;
  records: readonly FightRecord[];
  /** Played to the end or skipped: time for the report. */
  onDone(): void;
}) {
  useEscape(true, props.onDone);
  const { content, state, human, records } = props;
  const steps = useMemo(
    () =>
      records
        .flatMap((record) => battlesOf(record.events.filter((e) => !isPrivateToEnemy(e, record.before, human))).map((b) => ({ ...b, record })))
        .flatMap(({ hex, events, record }, battle) =>
          events.flatMap((e) => {
            const text = describe(e, { ...state, units: { ...record.before.units, ...state.units } }, content, human);
            return text ? [{ battle, hex, events, record, event: e, text }] : [];
          }),
        ),
    [records, state, content, human],
  );
  const [n, setN] = useState(0);
  const [rolled, setRolled] = useState(false);
  const step = steps[n];
  const last = n >= steps.length - 1;
  const rolls = step ? rollsOf(step.event) : [];

  const { onDone } = props;
  useEffect(() => {
    // Nothing the player could see: straight to the report.
    if (!step) return onDone();
    setRolled(false);
    if (step.event.type === "Barrage") playNoise("gun");
    if (step.event.type === "AntiArmor") playNoise("gun");
    if (step.event.type === "CloseAssault") playNoise("rifles");
    const wait = rolls.length > 0 ? ROLL_MS : 0;
    const a = window.setTimeout(() => setRolled(true), wait);
    const b = window.setTimeout(() => (last ? onDone() : setN(n + 1)), wait + STEP_MS);
    return () => {
      window.clearTimeout(a);
      window.clearTimeout(b);
    };
  }, [n, steps.length]);

  if (!step) return null;
  const { record } = step;
  const { before } = record;
  const battle = steps.filter((s) => s.battle === step.battle);
  const told = steps.slice(0, rolled ? n + 1 : n).filter((s) => s.battle === step.battle);
  const count = steps.at(-1)!.battle + 1;

  // Who stands on which side of the table.
  const hex = step.hex;
  const { attacker, attackers, defenders, ships, gaveWay: only } = castOf(content, record, step, human);

  // Losses told so far. The enemy's in points stay unknown, as in the list.
  const losses = new Map<string, number>();
  const fates = new Map<string, Fate>();
  for (const { event: e } of told) {
    const list = e.type === "Barrage" || e.type === "AntiArmor" ? e.losses : e.type === "CloseAssault" ? [...e.attackerLosses, ...e.defenderLosses] : [];
    for (const l of list) if (before.units[l.unitId]?.side === human) losses.set(l.unitId, (losses.get(l.unitId) ?? 0) + l.toe);
    if (e.type === "UnitEliminated") fates.set(e.unitId, "lost");
    if (e.type === "CloseAssault") for (const id of e.surrendered) fates.set(id, "lost");
    if ((e.type === "Retreated" || e.type === "RetreatedBeforeAssault" || (e.type === "ZocFallback" && e.from !== e.to)) && fates.get(e.unitId) !== "lost") fates.set(e.unitId, "back");
  }
  const line = (units: readonly Unit[]) =>
    units.map((u) => {
      const face = faceOf({ content, state: before, human, reportAge: false }, u);
      const left = face.strength === null ? null : Math.max(0, face.strength - (losses.get(u.id) ?? 0) / Math.max(1, u.startToe));
      return <Counter key={u.id} face={face} name={u.name} left={left} fate={fates.get(u.id) ?? null} />;
    });
  const defender: Side = attacker === "axis" ? "commonwealth" : "axis";

  return (
    <div className="modal-back" role="dialog" aria-modal="true" aria-label="Battle">
      <div className="modal wide battle-stage">
        <h2>
          {only ? "Falling back from" : "Battle for"} {hexName(content, hex)} {count > 1 && <span className="hint">{step.battle + 1} of {count}</span>}
        </h2>
        <div className="table">
          <div className="line-up">
            <h3>{SIDE_NAMES[attacker]} {only ? "next to it" : "attacks"}{attacker === human ? " (you)" : ""}</h3>
            <div className="soldiers">{line(attackers)}</div>
            {ships.length > 0 && <p className="hint">From the sea: {ships.join(", ")}</p>}
          </div>
          <div className="throw">
            {rolls.map((r, i) => (
              <Dice key={`${n}.${i}`} roll={r.roll} still={rolled} side={r.side} />
            ))}
          </div>
          <div className="line-up">
            <h3>{SIDE_NAMES[defender]} {only ? "falls back" : "defends"}{defender === human ? " (you)" : ""}</h3>
            <div className="soldiers">{line(defenders)}</div>
          </div>
        </div>
        <ol className="told" aria-live="polite">
          {told.map((s, i) => (
            <li key={i} className={s.event.type === "CloseAssault" ? "main" : undefined}>
              <TermText text={s.text} />
              <DiceMark rolls={s.event.dice} human={human} />
            </li>
          ))}
        </ol>
        <div className="row">
          <button onClick={() => (last ? onDone() : setN(n + 1))}>{last ? "Report" : "Next"}</button>
          {!last && (
            <button className="secondary" onClick={onDone}>
              Skip to the report
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
