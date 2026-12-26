/**
 * What a battle window shows, before and after the dice: the ground, the
 * units on both sides as far as the player may know them, and the results
 * grouped by the hex fought over.
 */
import type { GameContent, GameEvent, GameState, HexId, Side, Unit } from "@desert/engine";
import { reportOf, combatToe, fortLevel, mapIndex, unitStrength, weatherAt } from "@desert/engine";
import { battlesOf } from "../combatReport";
import { describe, hexName, isPrivateToEnemy } from "../describe";
import { DiceMark } from "./DiceMark";
import { Term, TermText } from "./Term";
import { hexFeatures, intelText } from "./UnitPanel";

export const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`).replace("-", "\u2212");

/** Terrain, works and features of the hex fought over, and the hexes the attack comes from. */
export function BattleGround({ content, state, hex, from }: { content: GameContent; state: GameState; hex: HexId; from: readonly HexId[] }) {
  const info = mapIndex(content).hexes.get(hex);
  const fort = fortLevel(content, state, hex);
  const shift = info?.terrain.closeAssaultShift ?? 0;
  const sides = hexFeatures(content, hex).filter((f) => f.term === "hexsides");
  const hexes = [...new Set(from.filter(Boolean))];
  return (
    <div className="ground">
      <h3>Battle for {hexName(content, hex)}</h3>
      <p>
        <Term id={`terrain.${info?.terrain.id}`}>{info?.terrain.name ?? "Unknown ground"}</Term>
        {shift !== 0 && ` (${signed(shift)} on the differential)`}
        {fort > 0 && (
          <>
            {" \u00b7 "}
            <Term id="fortification">fortification</Term> level {fort} ({signed(content.rules.fortShifts[String(fort)]?.[2] ?? 0)})
          </>
        )}
        {sides.map((f) => (
          <span key={f.name}>
            {" \u00b7 "}
            <Term id="hexsides">{f.name}</Term> ({f.detail})
          </span>
        ))}
        {weatherAt(content, state.weather, hex) !== "normal" && (
          <>
            {" \u00b7 "}
            <Term id="weather">{weatherAt(content, state.weather, hex)}</Term>
          </>
        )}
        {hexes.length > 0 && ` \u00b7 attacked from ${hexes.map((h) => hexName(content, h)).join(", ")}`}
      </p>
    </div>
  );
}

/** Strengths of one of the player's own units. */
export function UnitLine({ content, unit }: { content: GameContent; unit: Unit }) {
  const s = unitStrength(content, unit);
  return (
    <span className="hint unit-line">
      {combatToe(content, unit)} TOE, assault {s.assaultOffense}, defense {s.assaultDefense}, anti-armor {s.antiArmor}, barrage {s.barrage}; morale {signed(unit.morale)}, cohesion {signed(unit.cohesion)}
      {unit.pinned ? "; pinned" : ""}
      {unit.outOfAmmo ? "; out of ammunition" : ""}
    </span>
  );
}

/** An enemy unit: its name, and only what patrols have reported. */
export function EnemyLine({ state, human, unit }: { state: GameState; human: Side; unit: Unit }) {
  return (
    <p>
      <span className="enemy">{unit.name}</span>
      <span className="hint">
        {" \u00b7 "}
        <TermText text={intelText(reportOf(state, human, unit))} />
      </span>
    </p>
  );
}

/** The player's own losses in an event, by unit; the enemy's are only given as the game reports them. */
function ownLosses(e: GameEvent, state: GameState, human: Side, names: ReadonlyMap<string, string>): string | null {
  const losses =
    e.type === "Barrage" || e.type === "AntiArmor"
      ? e.side === human ? [] : e.losses
      : e.type === "CloseAssault"
        ? e.attacker === human ? e.attackerLosses : e.defenderLosses
        : [];
  if (losses.length === 0) return null;
  return `Your losses: ${losses.map((l) => `${names.get(l.unitId) ?? state.units[l.unitId]?.name ?? (l.unitId.startsWith("points-") ? "replacements" : l.unitId)} ${l.toe} TOE`).join(", ")}.`;
}

export function FightLog({ content, state, human, events }: { content: GameContent; state: GameState; human: Side; events: readonly GameEvent[] }) {
  // Units destroyed since are gone from the state; their names are in the event.
  const names = new Map(events.flatMap((e) => (e.type === "UnitEliminated" ? [[e.unitId, e.name] as const] : [])));
  return (
    <>
      {battlesOf(events).map((b) => (
        <div key={b.hex} className="fight">
          {b.hex && <h3>{hexName(content, b.hex)}</h3>}
          <ul>
            {b.events.map((e, i) => {
              const line = isPrivateToEnemy(e, state, human) ? null : describe(e, state, content, human);
              const own = ownLosses(e, state, human, names);
              return line ? (
                <li key={i} className={e.type === "CloseAssault" ? "main" : undefined}>
                  <TermText text={line} />
                  <DiceMark rolls={e.dice} human={human} />
                  {own && <span className="flags"> {own}</span>}
                </li>
              ) : null;
            })}
          </ul>
        </div>
      ))}
    </>
  );
}
