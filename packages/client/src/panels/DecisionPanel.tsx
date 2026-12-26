/**
 * What the game is waiting for from the player, with the controls to answer:
 * who goes first, moving units, combat orders, and retreat before assault.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { AirMissionKind, AirTargetKind, BarrageOrder, BarrageTarget, Command, ConvoyOrder, GameContent, GameEvent, GameState, HexId, Obligation, PatrolOrder, ProductionOption, Side, SiteKind, SiteTarget, Supplies, Trucks, Unit } from "@desert/engine";
import { partsNextTo, blowCp, blowError, destroySupplyError, divertible, divertError, diversionClosed, picksStage, productionCities, legalDestinations, reportOf, aircraft, ammoFor, canStrikeConvoy, silencesConvoy, chariotRaid, shoreGuns, assaultError, assaultPoints, availableAt, barrageError, barrageTargets, canSend, fallBackHex, firesAtArmor, mayFireAtArmor, hiddenRaider, returnWithdrawnError,
  heldUnits, knownDry, limitedWell,
  airDistance, planesToCarry, simpleAir, releaseError, withdrawnUnits, combatToe, isMapHex, laneDistance, convoyCpa, convoyReach, hexDistance, KINDS, previewDifferential, PROBE_COUNTS_FROM, holdingOff, groundForbids, wayBack, reactionHexes, retreatHexes, strengthInHex, tonsOf, unitCpa, unitStrength, owed, unitsToFreeze, viewFor, zocObligations, bombardStrength, sitesFor, sitesForShip } from "@desert/engine";
import { planAirMissions, planConvoys, planProduction, planStrategicAir } from "@desert/ai";
import { NavalPanel } from "./NavalPanel";
import { aimText, elementName, QuestionPanel, reported } from "./QuestionPanel";
import { SetupPanel } from "./SetupPanel";
import { dutyMet } from "../duty";
import { inBattle, stepName } from "./steps";
import { OffMapUnits } from "./OffMap";
import { TransportOverview } from "./Transport";
import { Term } from "./Term";
import { BattleGround, EnemyLine, FightLog, signed, UnitLine } from "./Battle";
import { resultText, AIR_TARGETS, hexName, SIDE_NAMES, supplyText, weatherText, squadronName, RAID_LEVELS } from "../describe";
import { DiceMark } from "./DiceMark";
import { count } from "../plurals";

/** The player's combat orders while they are being drawn up, by target hex. */
export type OrdersDraft = Readonly<Record<HexId, { readonly assault: readonly string[]; readonly probe: boolean; readonly barrage: readonly string[]; readonly antiArmor?: readonly string[] } & More>>;

interface More {
  /** A second enemy hex attacked together with this one (15.24). */
  readonly also?: HexId;
  /** TOE points sent, by entry, of units that do not go with all they have (15.16). */
  readonly toe?: Readonly<Record<string, readonly number[]>>;
  /** What each unit's guns fire at, as `class|unit`, by unit or by `unit/entry`; left out: as they see fit (12.2). */
  readonly aims?: Readonly<Record<string, string>>;
}

/** Entries of a unit's list that are guns. */
const gunsOf = (content: GameContent, u: Unit): number[] => u.elements.flatMap((e, i) => (e.toe > 0 && (content.elementTypes[e.type]?.barrage ?? 0) > 0 ? [i] : []));

/** The barrages on one hex: guns with the same aim fire together. */
function barragesOf(target: HexId, ids: readonly string[], aims: Readonly<Record<string, string>> = {}): BarrageOrder[] {
  const out = new Map<string, { units: string[]; guns: Record<string, number[]> }>();
  const add = (aim: string, id: string, at?: number) => {
    const g = out.get(aim) ?? { units: [], guns: {} };
    if (!g.units.includes(id)) g.units.push(id);
    if (at !== undefined) g.guns[id] = [...(g.guns[id] ?? []), at];
    out.set(aim, g);
  };
  for (const id of ids) {
    const split = Object.keys(aims).filter((k) => k.startsWith(`${id}/`));
    if (split.length > 0) for (const k of split) add(aims[k]!, id, Number(k.slice(id.length + 1)));
    else add(aims[id] ?? "", id);
  }
  return [...out].map(([key, g]) => {
    const [aim, at] = key.split("|");
    return { target, units: g.units, ...(aim ? { aim: aim as BarrageTarget } : {}), ...(at ? { at } : {}), ...(Object.keys(g.guns).length > 0 ? { guns: g.guns } : {}) };
  });
}

export function ordersToCommand(side: Side, draft: OrdersDraft, ships: Readonly<Record<string, HexId>> = {}, shore: readonly BarrageOrder[] = []): Command {
  const assaults = Object.entries(draft)
    .filter(([, o]) => o.assault.length > 0)
    .map(([target, o]) => ({ target, units: o.assault, probe: o.probe || undefined, antiArmor: o.antiArmor, ...(o.also ? { also: o.also } : {}), ...(o.toe && o.assault.some((id) => o.toe![id]) ? { toe: Object.fromEntries(o.assault.flatMap((id) => (o.toe![id] ? [[id, o.toe![id]!]] : []))) } : {}) }));
  const barrages = Object.entries(draft)
    .filter(([, o]) => o.barrage.length > 0)
    .flatMap(([target, o]) => barragesOf(target, o.barrage, o.aims));
  const bombard = Object.entries(ships).map(([shipId, target]) => ({ shipId, target }));
  return { type: "SubmitCombat", side, assaults, barrages: [...barrages, ...shore], ...(bombard.length > 0 ? { ships: bombard } : {}) };
}

interface Props {
  content: GameContent;
  state: GameState;
  human: Side;
  busy: boolean;
  /** Shown in place of the decision while somebody else has to take it. */
  waitFor?: React.ReactNode;
  /** In a team: who ends the movement, if this player may not. */
  endedBy?: string;
  /** Combat: the target picked on the map. */
  target: HexId | null;
  orders: OrdersDraft;
  onOrders(o: OrdersDraft): void;
  retreating: readonly string[];
  onRetreating(ids: readonly string[]): void;
  dispatch(cmd: Command): void;
  /** Changes with every new decision. */
  decision: string;
  /** Combat: open the window of the battle for a hex, or go back to the map. */
  onTarget(hex: HexId | null): void;
  /** What has happened so far in the combat being fought. */
  fight: readonly GameEvent[];
  /** Setting up: the piece picked, and the trucks to send if it is a convoy (null: all). */
  setupPiece: string | null;
  setupTrucks: Trucks | null;
  onSetupPiece(id: string | null): void;
  onSetupTrucks(t: Trucks | null): void;
}

export function DecisionPanel(p: Props) {
  // Hexes picked for units falling back before an assault; the others take the nearest safe one.
  const [fallTo, setFallTo] = useState<Record<string, HexId>>({});
  const { state, human } = p;
  const d = state.pending;
  const c = state.clock;
  const head = (
    <>
      <h2 className="step-name">{stepName(d)}</h2>
      {state.weather && (
        <p className="hint">
          <Term id="weather">Weather</Term>: {weatherText(state.weather)}
          <DiceMark rolls={state.rolls?.weather} human={human} />
        </p>
      )}
      {state.rolls?.initiative && (
        <p className="hint">
          <Term id="initiative">Initiative</Term>: {SIDE_NAMES[state.initiative]}
          <DiceMark rolls={state.rolls.initiative} human={human} />
        </p>
      )}
    </>
  );
  if (d.kind === "gameOver") {
    return (
      <section className="panel">
        {head}
        <p>
          The scenario is over: <Term id="victory">{state.result ? resultText(state.result) : "no result"}</Term>.
        </p>
      </section>
    );
  }
  if (p.busy || d.side !== human || p.waitFor) {
    return (
      <section className="panel">
        {head}
        {p.waitFor ?? <p className="hint">The computer ({SIDE_NAMES[d.side]}) is playing…</p>}
      </section>
    );
  }
  switch (d.kind) {
    case "initiative":
      return (
        <section className="panel">
          {head}
          <p>
            You hold the <Term id="initiative">initiative</Term>. Move first or second this Stage?
          </p>
          <div className="row">
            <button data-teach="goFirst" onClick={() => p.dispatch({ type: "ChooseOrder", side: human, goFirst: true })}>Go first</button>
            <button onClick={() => p.dispatch({ type: "ChooseOrder", side: human, goFirst: false })}>Go second</button>
          </div>
        </section>
      );
    case "movement":
      return <MovementPanel {...p} head={head} movable={d.movableUnits} />;
    case "combat":
      return <CombatPanel {...p} head={head} targets={d.targets} obligations={d.obligations} sites={d.sites ?? []} />;
    case "patrol":
      return <PatrolPanel {...p} head={head} sources={d.sources} />;
    case "fleet":
      return <FleetPanel {...p} head={head} ships={d.ships} hexes={d.hexes} malta={d.malta === true} />;
    case "reaction":
      return <ReactionPanel key={p.decision} {...p} head={head} units={d.units} trigger={d.trigger} {...(d.parts ? { parts: d.parts } : {})} />;
    case "convoys":
      return <ConvoyPanel {...p} head={head} convoys={d.convoys} />;
    case "maltaRaid": {
      const names = RAID_LEVELS;
      const left = (l: number) => {
        const uses = p.content.scenario.air?.malta?.uses[l - 1];
        return uses === null || uses === undefined ? "" : ` (${uses - (state.air?.maltaUses?.[l - 1] ?? 0)} of ${uses} left)`;
      };
      return (
        <section className="panel">
          {head}
          <p>
            <Term id="malta">Raid on Malta</Term>: pick the Availability Level for this Game-Turn. Where a number is given, the level may be
            used only that many more times in the game. Planes based in Italy and Sicily go, with more from the strategic forces outside play, as two dice on
            the Availability Table decide.
          </p>
          <div className="row">
          {[0, ...d.levels].map((l) => (
            <button key={l} onClick={() => p.dispatch({ type: "PlanMaltaRaid", side: human, level: l })}>
              {l === 0 ? "No raid" : `Level ${names[l]}${left(l)}`}
            </button>
          ))}
          </div>
        </section>
      );
    }
    case "strategicAir":
      return <StrategicPanel key={c.turn} {...p} head={head} squadrons={d.squadrons} lanes={d.lanes} />;
    case "airMissions":
      return <AirPanel key={`${c.turn}.${c.stage}`} {...p} head={head} squadrons={d.squadrons} />;
    case "production":
      return <ProductionPanel key={`${d.side}.${d.turn}`} {...p} head={head} turn={d.turn} options={d.options} />;
    case "navalConvoys":
      return <NavalPanel key={d.turn} {...p} head={head} turn={d.turn} tons={d.tons} lanes={d.lanes} />;
    case "setup":
      return <SetupPanel content={p.content} state={state} human={human} pieces={d.pieces} piece={p.setupPiece} trucks={p.setupTrucks} onPiece={p.onSetupPiece} onTrucks={p.onSetupTrucks} dispatch={p.dispatch} />;
    case "startForts": {
      const picked = p.retreating.filter((h) => d.hexes.includes(h));
      return (
        <section className="panel">
          {head}
          <p>
            Before play, place up to {d.count} <Term id="fortification">fortifications</Term> of level {d.level} near the place the scenario names. Tick the
            hexes.
          </p>
          {d.hexes.map((h) => (
            <label key={h} className="check">
              <input
                type="checkbox"
                checked={picked.includes(h)}
                disabled={!picked.includes(h) && picked.length >= d.count}
                onChange={(e) => p.onRetreating(e.target.checked ? [...p.retreating, h] : p.retreating.filter((x) => x !== h))}
              />
              {hexName(p.content, h)}
            </label>
          ))}
          <button onClick={() => p.dispatch({ type: "PlaceStartForts", side: human, hexes: picked })}>Place {picked.length}</button>
        </section>
      );
    }
    case "reserveRelease":
      return (
        <section className="panel">
          {head}
          <p>
            <Term id="reserve">Reserve Release Segment</Term>. Tick the units to release now.
            {d.first
              ? " Released units may not go past their CPA this Stage; the rest drop to Reserve II."
              : " Out of Reserve II a unit has half its CPA this Stage, one assault, and loses a cohesion point if it fights."}
          </p>
          {d.units.map((id) => (
            <label key={id} className="check">
              <input
                type="checkbox"
                checked={p.retreating.includes(id)}
                onChange={(e) => p.onRetreating(e.target.checked ? [...p.retreating, id] : p.retreating.filter((x) => x !== id))}
              />
              {state.units[id]?.name ?? id}
            </label>
          ))}
          <button onClick={() => p.dispatch({ type: "ReleaseReserves", side: human, units: p.retreating.filter((id) => d.units.includes(id)) })}>Confirm</button>
        </section>
      );
    case "question":
      return (
        <section className="panel">
          {head}
          <QuestionPanel key={p.decision} content={p.content} state={state} human={human} question={d.question} fight={inBattle(d) ? p.fight : []} dispatch={p.dispatch} />
        </section>
      );
    case "retreatBeforeAssault":
      return (
        <section className="panel">
          {head}
          <p>
            The enemy is about to <Term id="closeAssault">assault</Term>. Tick the units that <Term id="retreatBeforeAssault">fall back before the assault</Term>;
            the rest stand and fight.
          </p>
          {d.choices.map((ch) => {
            const order = state.pendingCombat?.assaults.find((a) => a.target === ch.hex || a.also === ch.hex);
            return (
              <div key={ch.hex} className="battle">
                <BattleGround content={p.content} state={state} hex={ch.hex} from={(order?.units ?? []).map((id) => state.units[id]?.hex ?? "")} />
                <p>
                  Expected <Term id="closeAssault">differential</Term> for the attacker: {signed(ch.differential)}
                  {order?.probe ? " (a probe)" : ""}
                </p>
                <div className="sides">
                  <div>
                    <h3>Your units</h3>
                    {Object.values(state.units)
                      .filter((u) => u.side === human && u.hex === ch.hex && combatToe(p.content, u) > 0)
                      .map((u) => {
                        const to = ch.units.includes(u.id) ? fallBackHex(p.content, state, u.id) : null;
                        return ch.units.includes(u.id) ? (
                          <label key={u.id} className="check">
                            <input
                              type="checkbox"
                              checked={p.retreating.includes(u.id)}
                              disabled={d.mustGo?.includes(u.id)}
                              onChange={(e) => p.onRetreating(e.target.checked ? [...p.retreating, u.id] : p.retreating.filter((x) => x !== u.id))}
                            />
                            {u.name}: fall back{to && !p.retreating.includes(u.id) ? ` to ${hexName(p.content, to)}` : ""}
                            {p.retreating.includes(u.id) && (
                              <select value={fallTo[u.id] ?? to ?? ""} onChange={(e) => setFallTo({ ...fallTo, [u.id]: e.target.value })}>
                                {[...retreatHexes(p.content, state, u.id).cost]
                                  .filter(([h]) => h !== u.hex)
                                  .sort((x, y) => x[1] - y[1] || x[0].localeCompare(y[0]))
                                  .map(([h, cp]) => (
                                    <option key={h} value={h}>
                                      {hexName(p.content, h)}: {cp} CP{cp > unitCpa(p.content, u) - u.cpSpent ? ", beyond its CPA" : ""}
                                    </option>
                                  ))}
                              </select>
                            )}
                            <UnitLine content={p.content} unit={u} />
                          </label>
                        ) : (
                          <div key={u.id} className="check">
                            {u.name}: must stand
                            <UnitLine content={p.content} unit={u} />
                          </div>
                        );
                      })}
                  </div>
                  <div>
                    <h3>Attacking</h3>
                    {(order?.units ?? []).map((id) => state.units[id]).map((u) => u && <EnemyLine key={u.id} state={state} human={human} unit={u} />)}
                  </div>
                </div>
              </div>
            );
          })}
          {(d.others ?? []).length > 0 && (
            <details open={d.choices.length === 0}>
              <summary>Other units near the front that may fall back too</summary>
              <p className="hint">Next to the enemy they go as far as they like; behind the front one hex, or up to 4 CP. A unit that ends in a hex under attack shares its losses and cannot help it.</p>
              {(d.others ?? [])
                .map((id) => state.units[id])
                .filter((u): u is Unit => !!u)
                .map((u) => {
                  const on = p.retreating.includes(u.id);
                  const ways = on ? [...retreatHexes(p.content, state, u.id).cost].filter(([h]) => h !== u.hex).sort((x, y) => x[1] - y[1] || x[0].localeCompare(y[0])) : [];
                  return (
                    <label key={u.id} className="check">
                      <input type="checkbox" checked={on} disabled={d.mustGo?.includes(u.id)} onChange={(e) => p.onRetreating(e.target.checked ? [...p.retreating, u.id] : p.retreating.filter((x) => x !== u.id))} />
                      {u.name} in {hexName(p.content, u.hex)}
                      {on && ways.length === 0 && ": it has nowhere to go"}
                      {ways.length > 0 && (
                        <select value={fallTo[u.id] ?? fallBackHex(p.content, state, u.id) ?? ""} onChange={(e) => setFallTo({ ...fallTo, [u.id]: e.target.value })}>
                          {ways.map(([h, cp]) => (
                            <option key={h} value={h}>
                              {hexName(p.content, h)}: {cp} CP
                            </option>
                          ))}
                        </select>
                      )}
                    </label>
                  );
                })}
            </details>
          )}
          <BlowFirst {...p} units={[...d.choices.flatMap((ch) => ch.units), ...(d.others ?? [])]} />
          <div className="actions">
            <button
              onClick={() => {
                const units = p.retreating.filter((id) => d.choices.some((ch) => ch.units.includes(id)) || d.others?.includes(id));
                const to = Object.fromEntries(units.flatMap((id) => (fallTo[id] ? [[id, fallTo[id]]] : [])));
                p.dispatch({ type: "RetreatBeforeAssault", side: human, units, to });
                setFallTo({});
              }}
            >
              Confirm
            </button>
          </div>
          {p.fight.length > 0 && (
            <section aria-label="The battle so far">
              <h3>The battle so far</h3>
              <FightLog content={p.content} state={state} human={human} events={p.fight} />
            </section>
          )}
        </section>
      );
  }
}

interface ConvoyDraft {
  readonly load: Supplies;
  readonly to: string;
  readonly unload: boolean;
  readonly well?: boolean;
}

const NO_LOAD: Supplies = { ammo: 0, fuel: 0, stores: 0, water: 0 };

/**
 * Truck Convoy Movement Phase: hand the trucking to the quartermaster, or
 * give each convoy a load, a destination and whether to unload there.
 */
/** Units held where they stand (61.38), with a button for each one that may be released now. */
function HeldList(p: Props) {
  const { content, state, human } = p;
  const held = heldUnits(state, human);
  if (held.length === 0) return null;
  const free = held.filter((u) => !releaseError(content, state, human, u.id));
  return (
    <div>
      <p>
        <Term id="heldUnits">Held units</Term>: {held.length}, of which {free.length} may be released now.
      </p>
      {free.map((u) => (
        <div className="row" key={u.id}>
          <span>
            {u.name} at {hexName(content, u.hex)}
          </span>
          <button className="secondary" disabled={p.busy} onClick={() => p.dispatch({ type: "ReleaseHeld", side: human, unitId: u.id })}>
            Release
          </button>
        </div>
      ))}
    </div>
  );
}

/** The Italian frogmen's one raid on Alexandria (30.4), planned in secret well ahead. */
function ChariotPlan(p: Props) {
  const { content, state, human } = p;
  if (human !== "axis" || content.scenario.chariotsFromTurn === undefined || state.fleetRaids?.raided) return null;
  const planned = state.fleetRaids?.raid;
  const at = chariotRaid(content, state, human);
  if (!planned && typeof at === "string") return null;
  const when = planned ?? (at as { turn: number; stage: number });
  return (
    <div className="row">
      <span>
        <Term id="chariots">Frogman raid on Alexandria</Term>: {planned ? "set for" : "if planned now, on"} Game-Turn {when.turn}, Stage {when.stage}
      </span>
      <button className="secondary" disabled={p.busy} onClick={() => p.dispatch({ type: "PlanChariots", side: human, plan: !planned })}>
        {planned ? "Call it off" : "Plan it"}
      </button>
    </div>
  );
}

/** Supplies the units that may fall back could blow up first (13.25, 32.17, 54.14). */
function BlowFirst(p: Props & { units: readonly string[] }) {
  const { content, state, human } = p;
  const hexes = [...new Set(p.units.map((id) => state.units[id]?.hex).filter((h): h is HexId => !!h))];
  const blow = p.units.flatMap((id) => [0, 1, 2].filter((x) => !blowError(content, state, human, id, x)).map((x) => ({ unit: state.units[id]!, x })));
  const burn = hexes.filter((h) => !destroySupplyError(content, state, human, h));
  if (blow.length === 0 && burn.length === 0) return null;
  return (
    <details>
      <summary>Blow up supplies before they fall back</summary>
      {blow.map(({ unit, x }) => (
        <div className="row" key={`${unit.id}${x}`}>
          <button className="secondary" disabled={p.busy} onClick={() => {
            p.onRetreating([...new Set([...p.retreating, unit.id])]);
            p.dispatch({ type: "BlowDump", side: human, unitId: unit.id, extraThirds: x });
          }}>
            {unit.name} blows the dump at {hexName(content, unit.hex)} ({blowCp(content, unit, x)} CP) and leaves the hex
          </button>
        </div>
      ))}
      {burn.map((h) => (
        <div className="row" key={h}>
          <button className="secondary" disabled={p.busy} onClick={() => p.dispatch({ type: "DestroySupply", side: human, hex: h })}>
            Try to destroy the supply units at {hexName(content, h)} (half the CPA of every unit there)
          </button>
        </div>
      ))}
    </details>
  );
}

/** Small units on their way to Tripoli that may land at the second port instead (20.15). */
function DivertList(p: Props) {
  const { content, state, human } = p;
  const rule = content.scenario.diversion;
  const stages = content.rules.stagesPerTurn;
  const soon = divertible(content, state, human).filter((r) => (r.lands!.turn - state.clock.turn) * stages + r.lands!.stage - state.clock.stage <= 2 * stages);
  if (!rule || soon.length === 0) return null;
  const closed = diversionClosed(content, state);
  return (
    <details>
      <summary>
        Units that could land at {hexName(content, rule.hex)} instead of Tripoli{state.divert?.length ? ` (${state.divert.length} chosen)` : ""}
      </summary>
      <p className="hint">
        One battalion or two companies a Stage. {closed ? `Not possible at the moment: ${closed}. ` : ""}What cannot land there on the day goes to Tripoli. See <Term id="reinforcements">reinforcements</Term>.
      </p>
      {soon.map((r) => {
        const on = state.divert?.includes(r.unit.id) ?? false;
        const err = on ? null : divertError(content, state, human, r.unit.id, true);
        return (
          <label className="check" key={r.unit.id} title={err ?? undefined}>
            <input type="checkbox" checked={on} disabled={p.busy || !!err} onChange={() => p.dispatch({ type: "Divert", side: human, unitId: r.unit.id, on: !on })} /> {r.unit.name}: Game-Turn {r.lands!.turn}, Stage {r.lands!.stage}
          </label>
        );
      })}
    </details>
  );
}

/** Battalions out of the theatre for points (64.75), each with a button to bring it back. */
function WithdrawnList(p: Props) {
  const { content, state, human } = p;
  const out = withdrawnUnits(state, human);
  const hexes = content.scenario.victoryPoints?.voluntaryWithdrawal?.hexes ?? [];
  if (out.length === 0) return null;
  return (
    <div>
      <p>
        <Term id="voluntaryWithdrawal">Withdrawn for points</Term>:
      </p>
      {out.map(({ unit, turn }) => {
        const hex = hexes.find((h) => !returnWithdrawnError(content, state, human, unit.id, h));
        return (
          <div className="row" key={unit.id}>
            <span>
              {unit.name} (left in Game-Turn {turn})
            </span>
            {hex && (
              <button className="secondary" disabled={p.busy} onClick={() => p.dispatch({ type: "ReturnWithdrawn", side: human, unitId: unit.id, hex })}>
                Bring back to {hexName(content, hex)}
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

function ConvoyPanel(p: Props & { head: React.ReactNode; convoys: readonly string[] }) {
  const [plan, setPlan] = useState<Record<string, ConvoyDraft>>({});
  const { content, state, human } = p;
  const r = content.rules.logistics!;
  const interesting = new Set<HexId>([
    ...Object.values(state.units).filter((u) => u.side === human).map((u) => u.hex),
    ...(state.logistics?.dumps ?? []).filter((x) => x.side === human).map((x) => x.hex),
    ...content.map.places.map((pl) => pl.hex),
  ]);
  const orders = (): ConvoyOrder[] =>
    Object.entries(plan)
      .filter(([, o]) => o.to || o.unload || o.well || KINDS.some((k) => o.load[k] > 0))
      .map(([convoyId, o]) => ({
        convoyId,
        ...(KINDS.some((k) => o.load[k] > 0) ? { load: o.load } : {}),
        ...(o.well ? { drawWell: true } : {}),
        ...(o.to ? { to: o.to } : {}),
        ...(o.unload ? { unload: "all" as const } : {}),
      }));
  return (
    <section className="panel">
      {p.head}
      <p>
        <Term id="truckConvoy">Truck Convoy Movement Phase</Term>. Convoys load at a dump in their hex, drive, and unload into a dump where they stop. Loading
        and unloading cost {r.loadCp} CP each.
      </p>
      <div className="row">
        <button data-teach="quartermaster" onClick={() => p.dispatch({ type: "MoveConvoys", side: human, orders: planConvoys(content, state, human) })}>Let the quartermaster drive</button>
        <button className="secondary" onClick={() => p.dispatch({ type: "MoveConvoys", side: human, orders: [] })}>
          Leave them where they are
        </button>
      </div>
      <div className="choices">
      {p.convoys.map((id) => {
        const cv = state.logistics!.convoys.find((x) => x.id === id);
        if (!cv) return null;
        const o = plan[id] ?? { load: NO_LOAD, to: "", unload: false };
        const set = (next: Partial<ConvoyDraft>) => setPlan({ ...plan, [id]: { ...o, ...next } });
        const canLoad = (state.logistics?.dumps ?? []).some((x) => x.hex === cv.hex && x.side === human && !x.dummy && !x.loose) || (content.scenario.logistics?.unlimited?.[human] ?? []).includes(cv.hex);
        const budget = convoyCpa(content, cv) - cv.cpSpent - r.loadCp * 2;
        const hexes = [...convoyReach(content, state, cv, Math.max(0, budget)).cost.keys()]
          .filter((h) => h !== cv.hex && interesting.has(h))
          .sort((a, b) => hexDistance(cv.hex, a) - hexDistance(cv.hex, b));
        return (
          <div key={id} className="choice">
            <strong>Convoy at {hexName(content, cv.hex)}</strong>: {(["light", "medium", "heavy"] as const).filter((k) => cv.trucks[k] > 0).map((k) => `${cv.trucks[k]} ${k}`).join(", ")} {cv.trucks.light + cv.trucks.medium + cv.trucks.heavy === 1 ? "Truck Point" : "Truck Points"}, carrying{" "}
            {supplyText(cv.cargo)}.{cv.forTroops ? " It found no dump here and keeps its load for the troops in this hex, who take it at the next distribution, unless you give it another order." : ""}
            {canLoad && (
              <div className="stack">
                <span>Load:</span>
                {KINDS.map((k) => (
                  <label key={k} className="field small">
                    {k}
                    <input type="number" min={0} value={o.load[k] || ""} onChange={(e) => set({ load: { ...o.load, [k]: Math.max(0, Number(e.target.value) || 0) } })} />
                  </label>
                ))}
              </div>
            )}
            {limitedWell(content, cv.hex) && !knownDry(state, p.human, cv.hex) && (
              <label className="check">
                <input type="checkbox" checked={!!o.well} onChange={(e) => set({ well: e.target.checked })} />
                fill up with water at the <Term id="water">well</Term> here first ({r.water.drawCp} CP and a roll for how much it gives; the well may run dry)
              </label>
            )}
            <div className="row">
              Drive to:{" "}
              <select value={o.to} onChange={(e) => set({ to: e.target.value })}>
                <option value="">stay</option>
                {hexes.map((h) => (
                  <option key={h} value={h}>
                    {hexName(content, h)}
                  </option>
                ))}
              </select>
              <label className="check">
                <input type="checkbox" checked={o.unload} onChange={(e) => set({ unload: e.target.checked })} />
                unload everything there
              </label>
            </div>
          </div>
        );
      })}
      </div>
      <div className="actions">
        <button data-teach="convoysGo" onClick={() => p.dispatch({ type: "MoveConvoys", side: human, orders: orders() })}>Send convoys</button>
      </div>
    </section>
  );
}

interface AirDraft {
  readonly torpedoes?: boolean;
  readonly night?: boolean;
  readonly cargo?: Supplies;
  readonly supplyId?: string | undefined;
  readonly stay?: boolean;
  readonly unitId?: string;
  readonly kind: AirMissionKind | "";
  readonly planes: number;
  readonly target: string;
  readonly targetKind: AirTargetKind | "";
  readonly targetId?: string;
}

const AIR_KINDS: readonly { id: AirMissionKind; label: string }[] = [
  { id: "cap", label: "CAP (escort / cover)" },
  { id: "capOffensive", label: "offensive CAP" },
  { id: "scramble", label: "stand by to scramble" },
  { id: "suppress", label: "flak suppression" },
  { id: "bomb", label: "bomb" },
  { id: "strafe", label: "strafe" },
  { id: "recon", label: "reconnaissance" },
  { id: "transport", label: "transport (land at a facility)" },
  { id: "drop", label: "airdrop" },
];

const TARGET_KINDS: Record<"bomb" | "strafe", readonly AirTargetKind[]> = {
  bomb: ["units", "convoy", "dump", "facility", "port", "fortification", "ships", "flak", "mines", "trucks", "road", "railroad"],
  strafe: ["units", "convoy", "dump", "planes", "pipeline", "trucks", "tanks", "port"],
};

/** Targets of which the player may name the unit (40.61, 40.62, 40.65). */
const ONE_UNIT: ReadonlySet<AirTargetKind | ""> = new Set(["units", "trucks", "tanks"]);

/**
 * Land Support Air Phase: a mission for the ready planes of each squadron,
 * aimed at a hex (picked on the map or typed), or the computer's plan.
 */
function AirPanel(p: Props & { head: React.ReactNode; squadrons: readonly string[] }) {
  const { content, state, human } = p;
  const [plan, setPlan] = useState<Record<string, AirDraft>>({});
  const rows = p.squadrons.flatMap((id) => {
    const sq = state.air!.squadrons.find((s) => s.id === id)!;
    return [...canSend(content, state, sq)].map(([type, n]) => ({ sq, type, n, key: `${id}:${type}` }));
  });
  const tenth = (n: number) => Math.round(n * 10) / 10;
  /** Supply units at a base that planes can fly (47.35). */
  const cargoUnits = (hex: HexId) => (simpleAir(state) ? Object.values(state.supply).filter((s) => s.side === human && s.hex === hex && planesToCarry(content, s) !== null) : []);
  // A click on the map aims the row edited last.
  const editing = useRef<string | null>(null);
  useEffect(() => {
    const key = editing.current;
    if (p.target && key) setPlan((old) => (old[key] ? { ...old, [key]: { ...old[key], target: p.target! } } : old));
  }, [p.target]);
  /** Missions that lack a hex, or what to hit there. */
  const unaimed = rows.flatMap(({ sq, key }) => {
    const o = plan[key];
    return o && o.kind && o.planes > 0 && o.kind !== "scramble" && (!o.target || ((o.kind === "bomb" || o.kind === "strafe") && !o.targetKind)) ? [{ sq, key, o }] : [];
  });
  const missions = () =>
    rows.flatMap(({ sq, type, key }) => {
      const o = plan[key];
      if (!o || !o.kind || o.planes <= 0) return [];
      return [{ squadronId: sq.id, type, planes: o.planes, kind: o.kind, target: o.kind === "scramble" ? sq.hex : o.target, ...(o.targetKind ? { targetKind: o.targetKind } : {}), ...(o.targetId && ONE_UNIT.has(o.targetKind) ? { targetId: o.targetId } : {}), ...(o.night ? { night: true } : {}), ...(o.torpedoes && (o.targetKind === "ships" || o.targetKind === "port") ? { torpedoes: true } : {}), ...(o.unitId ? { unitId: o.unitId } : {}), ...(o.stay && o.kind === "transport" ? { stay: true } : {}), ...(o.supplyId && o.kind === "transport" && !o.unitId ? { supplyId: o.supplyId } : o.cargo && !o.unitId ? { cargo: o.cargo } : {}) }];
    });
  return (
    <section className="panel">
      {p.head}
      <p>
        <Term id="airGame">Land Support Air Phase</Term>: give your ready planes missions. Click a hex on the map to aim the row you are editing at it.
      </p>
      {state.clock.turn === content.scenario.firstTurn && state.clock.stage === (content.scenario.firstStage ?? 1) && (
        <p className="hint">
          In the first Stage of the game the ground crews do not work yet: planes that fly now are not <Term id="readying">ready</Term> again for the next Stage.
        </p>
      )}
      <div className="row">
        <button data-teach="airStaff" onClick={() => p.dispatch({ type: "AssignAirMissions", side: human, missions: planAirMissions(content, state, human) })}>Let the computer plan the air war</button>
        <button className="secondary" onClick={() => p.dispatch({ type: "AssignAirMissions", side: human, missions: [] })}>
          Keep the planes on the ground
        </button>
      </div>
      {(state.air!.stranded ?? [])
        .filter((x) => x.side === human)
        .map((x) => (
          <p key={`${x.hex}:${x.type}:${x.nation}`} className="muted">
            {x.planes} {aircraft(content, x.type).name} at {hexName(content, x.hex)} wait for a ground unit.
          </p>
        ))}
      {rows.map(({ sq, type, n, key }) => {
        const t = aircraft(content, type);
        const o = plan[key] ?? { kind: "", planes: n, target: p.target ?? "", targetKind: "" };
        const set = (next: Partial<AirDraft>) => {
          editing.current = key;
          setPlan({ ...plan, [key]: { ...o, ...next } });
        };
        const seen = ONE_UNIT.has(o.targetKind) ? Object.values(state.units).filter((u) => u.side !== human && u.hex === o.target && !hiddenRaider(u, human)) : [];
        const kinds = AIR_KINDS.filter((k) =>
          k.id === "transport" || k.id === "drop" ? !!t.transport : k.id === "bomb" ? canStrikeConvoy(t) : k.id === "recon" ? t.recon : k.id === "scramble" ? t.scramble : k.id === "strafe" ? t.cap || t.dual || t.strafeOnly : t.cap,
        );
        // Bases beside the map in reach (36.5): the enemy's to bomb or fight over, your own to cover.
        const offMap = state.air!.facilities.filter((f) => (f.room !== undefined || f.aa !== undefined) && (o.kind !== "bomb" || f.side !== human) && (airDistance(content, sq.hex, f.hex) ?? Infinity) <= t.range);
        return (
          <div key={key} className="choice">
            <strong>{squadronName(sq.id)}</strong> at {hexName(content, sq.hex)}: {n} ready {t.name} (range {t.range})
            <div className="row">
              <select value={o.kind} onChange={(e) => set({ kind: e.target.value as AirMissionKind | "", targetKind: "" })}>
                <option value="">stay on the ground</option>
                {kinds.map((k) => (
                  <option key={k.id} value={k.id}>
                    {k.label}
                  </option>
                ))}
              </select>
              <label className="field small">
                planes
                <input type="number" min={1} max={n} value={o.planes} onChange={(e) => set({ planes: Math.max(1, Math.min(n, Number(e.target.value) || 1)) })} />
              </label>
              {o.kind && o.kind !== "scramble" && (
                <label className="field small">
                  hex
                  <input value={o.target} placeholder={p.target ?? "C1234"} onFocus={() => (p.target && !o.target ? set({ target: p.target }) : (editing.current = key))} onChange={(e) => set({ target: e.target.value.toUpperCase() })} />
                </label>
              )}
              {["bomb", "cap", "capOffensive", "suppress"].includes(o.kind) && offMap.length > 0 && (
                <select value={offMap.some((f) => f.hex === o.target) ? o.target : ""} onChange={(e) => set({ target: e.target.value, ...(o.kind === "bomb" && e.target.value && o.targetKind !== "port" ? { targetKind: "facility" as const } : {}) })}>
                  <option value="">or a base off the map…</option>
                  {offMap.map((f) => (
                    <option key={f.hex} value={f.hex}>
                      {hexName(content, f.hex)}
                    </option>
                  ))}
                </select>
              )}
              {o.kind && (t.night ?? []).includes(o.kind as "bomb") && (
                <label className="check">
                  <input type="checkbox" checked={o.night ?? false} onChange={(e) => set({ night: e.target.checked })} />
                  at night
                </label>
              )}
              {(o.kind === "transport" || o.kind === "drop") && (
                <>
                  {(o.kind === "transport" || Object.values(state.units).some((u) => u.side === human && u.hex === sq.hex && u.airborne)) && (
                    <select
                      aria-label="What is carried"
                      value={o.unitId ?? (o.supplyId ? `supply ${o.supplyId}` : "")}
                      onChange={(e) => set(e.target.value.startsWith("supply ") ? { unitId: undefined, supplyId: e.target.value.slice(7) } : { unitId: e.target.value || undefined, supplyId: undefined })}
                    >
                      <option value="">{state.logistics ? "supplies" : "carry…"}</option>
                      {o.kind === "transport" &&
                        cargoUnits(sq.hex).map((s) => (
                          <option key={s.id} value={`supply ${s.id}`}>
                            {s.dummy ? "dummy supply unit" : `supply unit with ${tenth(s.ammo)} ammo, ${tenth(s.fuel)} fuel`}: {planesToCarry(content, s)} planes together
                          </option>
                        ))}
                      {Object.values(state.units)
                        .filter((u) => u.side === human && u.hex === sq.hex && (o.kind === "transport" || u.airborne))
                        .map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.name}
                          </option>
                        ))}
                    </select>
                  )}
                  {!o.unitId &&
                    state.logistics &&
                    (o.kind === "drop" ? (["ammo", "stores"] as const) : KINDS).map((k) => (
                      <label key={k} className="field small">
                        {k}
                        <input
                          type="number"
                          min={0}
                          value={o.cargo?.[k] || ""}
                          onChange={(e) => set({ cargo: { ...(o.cargo ?? NO_LOAD), [k]: Math.max(0, Number(e.target.value) || 0) } })}
                        />
                      </label>
                    ))}
                </>
              )}
              {o.kind === "transport" && (
                <label className="check">
                  <input type="checkbox" checked={o.stay ?? false} onChange={(e) => set({ stay: e.target.checked })} />
                  stay there (range {t.range * 2}; a ground unit of yours has to come for them)
                </label>
              )}
              {(o.kind === "bomb" || o.kind === "strafe") && (
                <select value={o.targetKind} onChange={(e) => set({ targetKind: e.target.value as AirTargetKind })}>
                  <option value="">target…</option>
                  {TARGET_KINDS[o.kind].filter((k) => (state.logistics || (k !== "mines" && k !== "pipeline")) && (k !== "ships" || human === "axis") && (t.bomb > 0 || o.kind !== "bomb" || k === "port" || k === "ships") && (k !== "tanks" || t.armorPiercing) && (k !== "trucks" || o.kind === "strafe" || t.dual)).map((k) => (
                    <option key={k} value={k}>
                      {!state.logistics && k === "dump" ? "supply units" : !state.logistics && k === "convoy" ? "trucks of supply units" : AIR_TARGETS[k]}
                    </option>
                  ))}
                </select>
              )}
              {seen.length > 1 && (
                <select aria-label="Which unit" value={o.targetId ?? ""} onChange={(e) => set({ targetId: e.target.value || undefined })}>
                  <option value="">the biggest</option>
                  {seen.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
                </select>
              )}
              {o.kind === "bomb" && (t.torpedo ?? 0) > 0 && t.bomb > 0 && (o.targetKind === "ships" || o.targetKind === "port") && (
                <label className="check">
                  <input type="checkbox" checked={o.torpedoes ?? false} onChange={(e) => set({ torpedoes: e.target.checked })} />
                  with torpedoes ({t.torpedo} points instead of {t.bomb})
                </label>
              )}
            </div>
          </div>
        );
      })}
      {unaimed.map(({ sq, key, o }) => (
        <p key={key} className="warn">
          Squadron {squadronName(sq.id)} still needs {!o.target ? `a hex: click it on the map${(o.kind === "bomb" || o.kind === "strafe") && !o.targetKind ? ", and choose a target" : ""}` : "a target"}.
        </p>
      ))}
      <button data-teach="airFly" disabled={unaimed.length > 0} onClick={() => p.dispatch({ type: "AssignAirMissions", side: human, missions: missions() })}>Fly the missions</button>
    </section>
  );
}

/** Strategic Air Planning: Commonwealth planes for reconnaissance and bombing of the Axis convoy lanes this Game-Turn. */
function StrategicPanel(p: Props & { head: React.ReactNode; squadrons: readonly string[]; lanes: readonly number[] }) {
  const { content, state, human } = p;
  const [plan, setPlan] = useState<Record<string, { role: "" | "recon" | "bomb" | "cap" | "suppress"; lane: number; planes: number; torpedoes?: boolean }>>({});
  const all = (content.scenario.logistics?.lanes ?? []).filter((l) => p.lanes.includes(l.id));
  const rows = p.squadrons.flatMap((id) => {
    const sq = state.air!.squadrons.find((s) => s.id === id)!;
    return sq.planes.filter((x) => x.ready > 0).map((x) => ({ sq, type: x.type, n: x.ready, key: `${id}:${x.type}` }));
  });
  const missions = () =>
    rows.flatMap(({ sq, type, key }) => {
      const o = plan[key];
      return o && o.role ? [{ squadronId: sq.id, type, planes: o.planes, lane: o.lane, role: o.role, ...(o.torpedoes && o.role === "bomb" ? { torpedoes: true } : {}) }] : [];
    });
  return (
    <section className="panel">
      {p.head}
      <p>
        {human === "axis" ? (
          <>
            <Term id="airMissions">Strategic Air</Term>: fighters based in Italy, Sicily or Crete may cover this Game-Turn's convoys on a lane in reach. They fly the
            whole Game-Turn and meet any bombers that find the convoy.
          </>
        ) : (
          <>
            <Term id="airMissions">Strategic Air</Term>: planes sent against the Axis convoy lanes fly this whole Game-Turn and do no land support.{" "}
            <Term id="airRecon">Reconnaissance</Term> must find a convoy before the bombers can <Term id="convoyStrike">attack it</Term>.
          </>
        )}
      </p>
      <div className="row">
        <button onClick={() => p.dispatch({ type: "AssignStrategicAir", side: human, missions: planStrategicAir(content, state, human, p.squadrons, p.lanes) })}>
          Let the computer plan
        </button>
        <button className="secondary" onClick={() => p.dispatch({ type: "AssignStrategicAir", side: human, missions: [] })}>
          Keep them for land support
        </button>
      </div>
      <div className="choices">
      {rows.map(({ sq, type, n, key }) => {
        const t = aircraft(content, type);
        // Only what this plane can do on a lane it can reach.
        const lanes = all.filter((l) => laneDistance(content, sq.hex, l.id) <= t.range);
        const roles = (["recon", "bomb", "cap", "suppress"] as const).filter((r) =>
          r === "cap" ? t.fighter && t.cap && !isMapHex(sq.hex) : human === "commonwealth" && (r === "recon" ? t.recon : r === "suppress" ? silencesConvoy(t) : canStrikeConvoy(t)),
        );
        if (lanes.length === 0 || roles.length === 0) return null;
        const o = plan[key] ?? { role: "", lane: lanes[0]?.id ?? 0, planes: n };
        const set = (next: Partial<typeof o>) => setPlan({ ...plan, [key]: { ...o, ...next } });
        return (
          <div key={key} className="choice">
            <strong>{squadronName(sq.id)}</strong>: {n} ready {t.name} (range {t.range})
            <div className="row">
              <select value={o.role} onChange={(e) => set({ role: e.target.value as "" | "recon" | "bomb" | "cap" | "suppress" })}>
                <option value="">land support</option>
                {roles.map((r) => (
                  <option key={r} value={r}>
                    {r === "recon" ? "reconnaissance" : r === "bomb" ? "bomb" : r === "suppress" ? "keep the convoy's flak busy" : human === "axis" ? "cover over the convoy" : "escort the bombers"}
                  </option>
                ))}
              </select>
              <select value={o.lane} onChange={(e) => set({ lane: Number(e.target.value) })}>
                {lanes.map((l) => (
                  <option key={l.id} value={l.id}>
                    lane {l.id}: {l.name} ({laneDistance(content, sq.hex, l.id)} hexes)
                  </option>
                ))}
              </select>
              <label className="field small">
                planes
                <input type="number" min={1} max={n} value={o.planes} onChange={(e) => set({ planes: Math.max(1, Math.min(n, Number(e.target.value) || 1)) })} />
              </label>
              {o.role === "bomb" && (t.torpedo ?? 0) > 0 && t.bomb > 0 && (
                <label className="check">
                  <input type="checkbox" checked={o.torpedoes ?? false} onChange={(e) => set({ torpedoes: e.target.checked })} />
                  with torpedoes ({t.torpedo} points instead of {t.bomb})
                </label>
              )}
            </div>
          </div>
        );
      })}
      </div>
      <div className="actions">
        <button onClick={() => p.dispatch({ type: "AssignStrategicAir", side: human, missions: missions() })}>Send them</button>
      </div>
    </section>
  );
}

/** Which round of moving and fighting this is, and that the player says when it ends (8.22). */
function RoundNote({ state }: { state: GameState }) {
  return (
    <p>
      <strong>
        Round {state.clock.segment}, {state.pending.kind === "combat" ? "fighting" : "moving"}.
      </strong>{" "}
      A <Term id="continualMovement">round</Term> is movement, then combat. You may play as many as you like; "Finish moving and fighting" ends them.
    </p>
  );
}

const shortList = (state: GameState, ids: readonly string[]) => ids.slice(0, 5).map((id) => state.units[id]?.short ?? id).join(", ") + (ids.length > 5 ? ` and ${ids.length - 5} more` : "");

function MovementPanel(p: Props & { head: React.ReactNode; movable: readonly string[] }) {
  const { content, state, human } = p;
  const round = state.clock.segment;
  const moved = Object.values(state.units).some((u) => u.side === human && u.movedThisSegment);
  // Nothing done last round and nothing yet in this one: the player is most likely finished.
  const done = !!state.quietRound && !moved;
  const view = useMemo(() => viewFor(state, human, content).state, [state, human, content]);
  const onward = view.halted && legalDestinations(content, view, view.halted.unitId).cost.has(view.halted.to) ? view.halted : undefined;
  const waiting = useMemo(() => {
    const far = new Set(unitsToFreeze(content, view, human));
    return p.movable.filter((id) => far.has(id) && !state.units[id]?.movedThisSegment);
  }, [content, view, state, human, p.movable]);
  // Finishing skips the fight, and with it any attack the units next to the enemy owe.
  const duties = useMemo(() => (round > 1 && !moved ? [] : zocObligations(content, view, human)), [content, view, human, round, moved]);
  const owing = [...new Set(duties.flatMap((o) => o.units))];
  const cornered = useMemo(
    () => [...new Set(duties.flatMap((o) => o.units.filter((id) => view.units[id] && !groundForbids(content, view.units[id]!, o.hex) && wayBack(content, view, view.units[id]!, o.hex) === null)))],
    [content, view, duties],
  );
  return (
    <section className="panel">
      {p.head}
      <RoundNote state={state} />
      {done && <p className="warn">Nothing moved or attacked last round. If you are done, finish here.</p>}
      <p>
        {count(p.movable.length, "unit")} can still <Term id="movement">move</Term>. A unit may move on in the same round while it has CP left, until it enters an enemy{" "}
        <Term id="zoc">zone of control</Term>. The enemy may <Term id="reaction">react</Term> when you arrive next to it.
      </p>
      {onward && (
        <div className="warn">
          <p>
            {state.units[onward.unitId]!.name} stopped on its way to {hexName(content, onward.to)}, because the enemy could react. It can go on, go somewhere else or stay.
          </p>
          <button onClick={() => p.dispatch({ type: "MoveUnit", side: human, unitId: onward.unitId, to: onward.to })}>Go on to {hexName(content, onward.to)}</button>
        </div>
      )}
      <TransportOverview content={content} state={state} human={human} onCommand={p.dispatch} />
      <HeldList {...p} />
      <ChariotPlan {...p} />
      <DivertList {...p} />
      <OffMapUnits content={content} state={state} human={human} onCommand={p.dispatch} />
      <WithdrawnList {...p} />
      {waiting.length > 0 && (
        <p className="hint">
          Not moved in this round yet, and more than {content.rules.freezeDistance} hexes from the enemy: {shortList(state, waiting)}. After combat they cannot move again this
          phase.
        </p>
      )}
      {owing.length > 0 && (
        <p className="hint">
          Next to the enemy: {shortList(state, owing)}. If you finish without fighting they fall back and lose <Term id="cohesion">cohesion</Term>.
        </p>
      )}
      {cornered.length > 0 && (
        <p className="warn">
          {shortList(state, cornered)} cannot fall back {count(content.rules.unmetZoc.retreatHexes, "hex", "hexes")} and would surrender. Attack, or move away first.
        </p>
      )}
      {p.endedBy ? (
        <p>When everybody is done, {p.endedBy} goes on to combat or ends the movement.</p>
      ) : (
        <div className="row">
          <button data-teach="fight" className={done ? "secondary" : ""} onClick={() => p.dispatch({ type: "EndMovement", side: human, fight: true })}>
            Go to combat
          </button>
          <button data-teach="finish" className={done ? "" : "secondary"} onClick={() => p.dispatch({ type: "EndPhase", side: human })}>
            Finish moving and fighting{givingUp(cornered.length)}
          </button>
        </div>
      )}
    </section>
  );
}

/** Planned replacements: points from the pool or production chart for a coming Game-Turn (20.6, 20.7). */
function ProductionPanel(p: Props & { head: React.ReactNode; turn: number; options: readonly ProductionOption[] }) {
  const { content, state, human } = p;
  const [plan, setPlan] = useState<Record<string, number>>(() => {
    const init: Record<string, number> = {};
    for (const o of planProduction(content, state, human, p.options)) init[o.item] = o.points;
    return init;
  });
  const [stages, setStages] = useState<Record<string, number>>({});
  const [city, setCity] = useState("");
  const [trucksToo, setTrucksToo] = useState(false);
  const cities = productionCities(content, human);
  const byStage = picksStage(content, human);
  const trucks = (state.production?.due ?? []).filter((x) => x.side === human && x.turn === p.turn && x.truck && x.item === null).reduce((n, x) => n + x.points, 0);
  const tons = p.options.reduce((n, o) => n + (plan[o.item] ?? 0) * o.tons, 0);
  const shipped = p.options.some((o) => o.tons > 0);
  return (
    <section className="panel">
      {p.head}
      <p>
        Plan <Term id="replacements">replacement points</Term> to arrive in Game-Turn {p.turn}. They must <Term id="training">train</Term> before they move.
        {shipped ? " Each point takes convoy tons in the Game-Turn it arrives, before any supplies; points that find no room on the ships go back to the pool." : ""}{" "}
        The quartermaster's plan is filled in.
      </p>
      <div className="choices">
      {p.options.map((o) => (
        <label key={o.item} className="field small">
          {o.label} (up to {o.max}
          {o.tons > 0 ? `, ${o.tons} t each` : ""})
          <input
            type="number"
            min={0}
            max={o.max}
            value={plan[o.item] || ""}
            onChange={(e) => setPlan({ ...plan, [o.item]: Math.max(0, Math.min(o.max, Math.floor(Number(e.target.value) || 0))) })}
          />
          {byStage && (plan[o.item] ?? 0) > 0 && (
            <select aria-label={`Stage in which ${o.label} arrive`} value={stages[o.item] ?? 1} onChange={(e) => setStages({ ...stages, [o.item]: Number(e.target.value) })}>
              {Array.from({ length: content.rules.stagesPerTurn }, (_, i) => (
                <option key={i} value={i + 1}>
                  Stage {i + 1}
                </option>
              ))}
            </select>
          )}
        </label>
      ))}
      </div>
      {cities.length > 1 && (
        <label className="field small">
          All of that Game-Turn's points arrive in
          <select value={city || cities[0]!.name} onChange={(e) => setCity(e.target.value)}>
            {cities.map((c) => (
              <option key={c.name}>{c.name}</option>
            ))}
          </select>
        </label>
      )}
      {cities.length > 1 && trucks >= 4 && (
        <label className="small">
          <input type="checkbox" checked={trucksToo} onChange={(e) => setTrucksToo(e.target.checked)} /> Bring {Math.floor(trucks / 4)} of the {trucks} new truck points to {cities[1]!.name}, the rest to {cities[0]!.name}
        </label>
      )}
      <div className="actions">
      {shipped && <p className="hint">{tons.toLocaleString("en-US")} tons of shipping.</p>}
      <button
        onClick={() =>
          p.dispatch({
            type: "PlanProduction",
            side: human,
            orders: Object.entries(plan)
              .filter(([, n]) => n > 0)
              .map(([item, points]) => ({ item, points, ...(byStage && (stages[item] ?? 1) > 1 ? { stage: stages[item]! } : {}) })),
            ...(city ? { city } : {}),
            ...(trucksToo ? { trucksToSecond: true } : {}),
          })
        }
      >
        Confirm the plan
      </button>
      </div>
    </section>
  );
}

/** Reaction: each of your units next to the enemy that just arrived may pull back, or stay. */
function ReactionPanel(p: Props & { head: React.ReactNode; units: readonly string[]; trigger: HexId; parts?: readonly { readonly unitId: string; readonly memberId: string }[] }) {
  const [plan, setPlan] = useState<Record<string, string>>({});
  return (
    <section className="panel">
      {p.head}
      <p>
        An enemy unit has moved next to yours at {hexName(p.content, p.trigger)}. <Term id="reaction">Reaction</Term>: <Term id="motorized">motorized</Term> units may pull back now,
        but never into an enemy <Term id="zoc">zone of control</Term>.
      </p>
      {[...p.units.map((id) => ({ id, u: p.state.units[id]!, there: p.state, from: "" })), ...partsNextTo(p.content, p.state, p.human, () => true).filter((x) => p.parts?.some((y) => y.memberId === x.unit.id)).map((x) => ({ id: x.unit.id, u: x.unit, there: { ...p.state, units: { ...p.state.units, [x.unit.id]: x.unit } }, from: x.parent.name }))].map(({ id, u, there, from }) => {
        // The nearest first: going far costs CP the unit then lacks, and cohesion past its CPA.
        const hexes = [...reactionHexes(p.content, there, id).cost].filter(([h]) => h !== u.hex).sort((x, y) => x[1] - y[1] || x[0].localeCompare(y[0]));
        const left = unitCpa(p.content, u) - u.cpSpent;
        return (
          <div key={id} className="choice">
            {u.name}
            {from ? ` (leaving ${from})` : ""}:{" "}
            <select value={plan[id] ?? ""} onChange={(e) => setPlan({ ...plan, [id]: e.target.value })}>
              <option value="">stay</option>
              {hexes.map(([h, cp]) => (
                <option key={h} value={h}>
                  {hexName(p.content, h)}: {cp} CP{cp > left ? ", beyond its CPA" : ""}
                </option>
              ))}
            </select>
          </div>
        );
      })}
      <button
        onClick={() =>
          p.dispatch({
            type: "React",
            side: p.human,
            moves: Object.entries(plan)
              .filter(([, h]) => h)
              .map(([id, to]) => {
                const part = p.parts?.find((x) => x.memberId === id);
                return part ? { ...part, to } : { unitId: id, to };
              }),
          })
        }
      >
        Confirm
      </button>
    </section>
  );
}

/** Commonwealth Fleet Phase: where each ship that may sail goes. */
function FleetPanel(p: Props & { head: React.ReactNode; ships: readonly string[]; hexes: readonly HexId[]; malta: boolean }) {
  const [plan, setPlan] = useState<Record<string, string>>({});
  // The hexes with enemy troops in reach of this ship's guns come first: only the heaviest also hit the hexes next to theirs.
  const enemies = [...new Set(Object.values(p.state.units).filter((u) => u.side !== p.human && !hiddenRaider(u, p.human)).map((u) => u.hex))];
  const reachGun = p.content.rules.fleet?.reachGun ?? Infinity;
  return (
    <section className="panel">
      {p.head}
      <p>
        <Term id="fleet">Fleet Assignment</Term>:{" "}
        {p.hexes.length > 0 ? "send ships to a coastal hex to bombard it (the heaviest also the hexes next to it), or keep them in port." : "these ships may start the game at Malta instead of Alexandria."}
        {p.malta && p.hexes.length > 0 && p.content.rules.fleet?.maltaMax ? ` Up to ${p.content.rules.fleet.maltaMax} may lie at Malta; the way there takes the Stage.` : ""}
      </p>
      {p.state.ships
        .filter((s) => !p.ships.includes(s.id) && (s.gun < s.faceGun || s.portStages > 0))
        .map((s) => (
          <p key={s.id} className="hint">
            {s.name} stays in port: {s.gun < s.faceGun ? `damaged, guns ${s.gun} of ${s.faceGun}, ${s.repair ?? 0} of ${p.content.rules.fleet?.repairStages ?? 6} Stages of repair done` : `at rest for ${count(s.portStages, "more Stage")}`}.
          </p>
        ))}
      {p.ships.map((id) => {
        const s = p.state.ships.find((x) => x.id === id)!;
        const hits = p.hexes.map((h) => ({ h, at: enemies.filter((e) => e === h || (s.gun >= reachGun && hexDistance(e, h) === 1)) }));
        const targets = hits.filter((x) => x.at.length > 0);
        const rest = hits.filter((x) => x.at.length === 0);
        return (
          <div key={id} className="choice">
            {s.name} ({s.kind} {s.gun}/{s.aa}{s.gun < s.faceGun ? `, damaged, was ${s.faceGun}` : ""}){s.at === "malta" ? ", at Malta" : ""}:{" "}
            <select value={plan[id] ?? ""} onChange={(e) => setPlan({ ...plan, [id]: e.target.value })}>
              <option value="">{s.at === "malta" ? "stay at Malta" : "stay in port"}</option>
              {p.malta && s.at === "port" && <option value="malta">{p.hexes.length > 0 ? "sail to Malta" : "start at Malta"}</option>}
              {s.at === "malta" ? (
                <option value="port">sail home</option>
              ) : (
                <>
                  {targets.length > 0 && (
                    <optgroup label="Enemy in reach of its guns">
                      {targets.map(({ h, at }) => (
                        <option key={h} value={h}>
                          {hexName(p.content, h)}
                          {at.some((e) => e !== h) ? `: enemy at ${at.map((e) => hexName(p.content, e)).join(", ")}` : ""}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {rest.length > 0 && (
                    <optgroup label="No enemy there now">
                      {rest.map(({ h }) => (
                        <option key={h} value={h}>
                          {hexName(p.content, h)}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </>
              )}
            </select>
          </div>
        );
      })}
      <button
        onClick={() =>
          p.dispatch({
            type: "AssignFleet",
            side: p.human,
            assignments: Object.entries(plan)
              .filter(([, h]) => h)
              .map(([shipId, hex]) => ({ shipId, hex })),
          })
        }
      >
        Confirm
      </button>
    </section>
  );
}

/** Patrol Phase: for each hex that can patrol, a target and how many points to send. */
function PatrolPanel(p: Props & { head: React.ReactNode; sources: readonly { hex: HexId; points: number; targets: readonly HexId[] }[] }) {
  const [plan, setPlan] = useState<Record<HexId, { target: HexId | ""; points: number }>>({});
  const [skip, setSkip] = useState<Readonly<Record<HexId, readonly string[]>>>({});
  /** What earlier reports say stands in the hex: units and battalions the patrol may leave out (16.55). */
  const reportedThere = (hex: HexId) => {
    const known = p.state.intel[p.human] ?? {};
    return [
      ...Object.values(p.state.units)
        .filter((u) => u.side !== p.human && u.hex === hex)
        .flatMap((u) => [...(known[u.id] ? [{ id: u.id, name: u.name }] : []), ...u.members.filter((m) => known[m.id]?.of === u.id).map((m) => ({ id: m.id, name: `${m.name} (${u.short})` }))]),
      ...Object.entries(known).filter(([id, r]) => id.startsWith("dummy:") && r.hex === hex).map(([id]) => ({ id, name: "Tank battalion" })),
    ];
  };
  const orders = (): PatrolOrder[] => {
    const byTarget = new Map<HexId, { hex: HexId; points: number }[]>();
    for (const [hex, o] of Object.entries(plan)) {
      if (!o.target || o.points <= 0) continue;
      byTarget.set(o.target, [...(byTarget.get(o.target) ?? []), { hex, points: o.points }]);
    }
    return [...byTarget].map(([target, from]) => ({ target, from, ...(skip[target]?.length ? { skip: skip[target] } : {}) }));
  };
  return (
    <section className="panel">
      {p.head}
      <p>
        <Term id="patrol">Patrol Phase</Term>. You made no <Term id="closeAssault">assault</Term> this Stage, so you may scout enemy hexes. A patrol may take losses, may reveal what is
        there, and may cost the enemy a point.
      </p>
      {p.sources.map((s) => {
        const cur = plan[s.hex] ?? { target: "", points: s.points };
        return (
          <div key={s.hex} className="choice">
            From <strong>{hexName(p.content, s.hex)}</strong>:{" "}
            <select value={cur.target} onChange={(e) => setPlan({ ...plan, [s.hex]: { ...cur, target: e.target.value } })}>
              <option value="">no patrol</option>
              {s.targets.map((t) => (
                <option key={t} value={t}>
                  {hexName(p.content, t)}
                </option>
              ))}
            </select>{" "}
            <select value={cur.points} onChange={(e) => setPlan({ ...plan, [s.hex]: { ...cur, points: Number(e.target.value) } })}>
              {Array.from({ length: s.points }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>
                  {n} point{n === 1 ? "" : "s"}
                </option>
              ))}
            </select>
          </div>
        );
      })}
      {[...new Set(Object.values(plan).map((o) => o.target).filter((t): t is HexId => !!t))].filter((t) => reportedThere(t).length > 0).map((t) => (
        <div key={t} className="choice">
          In {hexName(p.content, t)}, tell me nothing more about:
          {reportedThere(t).map((x) => (
            <label key={x.id} className="field">
              <input
                type="checkbox"
                checked={skip[t]?.includes(x.id) ?? false}
                onChange={(e) => setSkip({ ...skip, [t]: e.target.checked ? [...(skip[t] ?? []), x.id] : (skip[t] ?? []).filter((id) => id !== x.id) })}
              />{" "}
              {x.name}
            </label>
          ))}
        </div>
      ))}
      <div className="row">
        <button data-teach="patrols" onClick={() => p.dispatch({ type: "SubmitPatrols", side: p.human, patrols: orders() })}>Send patrols</button>
        <button className="secondary" onClick={() => p.dispatch({ type: "SubmitPatrols", side: p.human, patrols: [] })}>
          No patrols
        </button>
      </div>
    </section>
  );
}

/** Guns and warships that fire at places instead of troops (12.5): what each could aim at. */
function SiteFire({ content, state, human, busy, picks, onPicks }: { content: GameContent; state: GameState; human: Side; busy: (id: string) => boolean; picks: Readonly<Record<string, string>>; onPicks(p: Readonly<Record<string, string>>): void }) {
  const rows = [
    ...Object.values(state.units).filter((u) => u.side === human).map((u) => ({ id: u.id, name: u.name, sites: sitesFor(content, state, u) })),
    ...(human === "commonwealth" ? (state.ships ?? []).map((s) => ({ id: s.id, name: s.name, sites: sitesForShip(content, state, s.id) })) : []),
  ].filter((r) => r.sites.length > 0);
  if (rows.length === 0) return null;
  return (
    <details open={Object.keys(picks).length > 0}>
      <summary>
        <Term id="barrageFacilities">Fire at a dump, a road or works</Term> ({rows.length} in range)
      </summary>
      {rows.map((r) => (
        <label key={r.id} className="field">
          {r.name}
          <select
            disabled={busy(r.id)}
            value={picks[r.id] ?? ""}
            onChange={(e) => {
              const { [r.id]: _old, ...rest } = picks;
              onPicks(e.target.value ? { ...rest, [r.id]: e.target.value } : rest);
            }}
          >
            <option value="">{busy(r.id) ? "fires at troops" : "no such order"}</option>
            {r.sites.flatMap((t) =>
              t.kinds.map((k) => (
                <option key={`${t.hex}${k}`} value={`${t.hex}|${k}`}>
                  {hexName(content, t.hex)}: {AIR_TARGETS[k]}
                </option>
              )),
            )}
          </select>
        </label>
      ))}
    </details>
  );
}

/** What a button that ends the fight costs, on the button itself: there is no taking it back. */
const givingUp = (units: number): string => (units > 0 ? ` (${units === 1 ? "1 unit surrenders" : `${units} units surrender`})` : "");

function CombatPanel(p: Props & { head: React.ReactNode; targets: readonly HexId[]; obligations: readonly Obligation[]; sites: readonly SiteTarget[] }) {
  const { content, state, human, orders } = p;
  const [shipOrders, setShipOrders] = useState<Record<string, HexId>>({});
  const [toSea, setToSea] = useState<readonly string[]>([]);
  const [siteFire, setSiteFire] = useState<Readonly<Record<string, string>>>({});
  /** Guns that fire at places leave the troops alone. */
  const firesAtTroops = (id: string) => Object.values(orders).some((o) => o.barrage.includes(id)) || !!shipOrders[id];
  const submit = () => {
    const cmd = ordersToCommand(human, orders, shipOrders, shoreOrders());
    if (cmd.type !== "SubmitCombat") return cmd;
    const groups = new Map<string, string[]>();
    const ships = [...(cmd.ships ?? [])];
    for (const [id, key] of Object.entries(siteFire)) {
      if (firesAtTroops(id)) continue;
      const [target, site] = key.split("|") as [HexId, SiteKind];
      if (state.units[id]) groups.set(key, [...(groups.get(key) ?? []), id]);
      else ships.push({ shipId: id, target, site });
    }
    const places = [...groups].map(([key, units]) => {
      const [target, site] = key.split("|") as [HexId, SiteKind];
      return { target, units, site };
    });
    return { ...cmd, barrages: [...cmd.barrages, ...places], ...(ships.length > 0 ? { ships } : {}) };
  };
  const shoreList = state.pending.kind === "combat" ? (state.pending.shore ?? []) : [];
  /** Guns told to fire at ships; those also told to fire inland leave only what cannot be turned there. */
  const shoreOrders = (): BarrageOrder[] =>
    toSea.flatMap((id) => {
      const u = state.units[id];
      if (!u) return [];
      const inland = Object.values(orders).some((o) => o.barrage.includes(id));
      const guns = shoreGuns(content, u).filter((i) => !inland || (content.elementTypes[u.elements[i]!.type]?.barrage ?? 0) <= 0);
      return guns.length > 0 ? [{ target: u.hex, units: [id], guns: { [id]: guns }, atShips: true as const }] : [];
    });
  // Commonwealth warships at sea and the enemy hexes each can bombard (36, the fleet).
  // A headquarters that stands alone can only be assaulted (12.22).
  const canShell = (h: HexId) => Object.values(state.units).some((u) => u.hex === h && u.side !== human && combatToe(content, u) > 0);
  const warships = human === "commonwealth" ? (state.ships ?? []).map((s) => ({ s, reach: p.targets.filter((t) => canShell(t) && bombardStrength(content, s, t) > 0) })).filter((x) => x.reach.length > 0) : [];
  const mine = Object.values(state.units).filter((u) => u.side === human && combatToe(content, u) > 0);
  const target = p.target && p.targets.includes(p.target) ? p.target : null;
  const usedIn = (kind: "assault" | "barrage", id: string) => Object.entries(orders).find(([h, o]) => h !== target && o[kind].includes(id))?.[0];
  const cur = target ? (orders[target] ?? { assault: [], probe: false, barrage: [] }) : null;
  const set = (o: { assault: readonly string[]; probe: boolean; barrage: readonly string[]; antiArmor?: readonly string[] } & More) => p.onOrders({ ...orders, [target!]: o });
  const assaulters = target ? mine.filter((u) => hexDistance(u.hex, target) === 1 && strengthInHex(content, state, u).assaultOffense > 0) : [];
  const gunners = target && canShell(target) ? mine.filter((u) => hexDistance(u.hex, target) <= content.rules.barrageRange && unitStrength(content, u).barrage > 0) : [];
  const preview =
    cur && cur.assault.length > 0
      ? previewDifferential(
          content,
          state,
          cur.assault.map((id) => state.units[id]!),
          target!,
          cur.probe,
          cur.antiArmor,
          { also: cur.also, toe: cur.toe },
        )
      : null;
  const hasAntiArmor = (id: string) =>
    !!state.units[id] &&
    strengthInHex(content, state, state.units[id]!).antiArmor > 0 &&
    state.units[id]!.elements.some((e) => e.toe > 0 && mayFireAtArmor(content.elementTypes[e.type]!, state.clock.turn));
  /** Would the computer's own assignment have it fire at armor? Field guns with a poor rating stay back unless told to. */
  const firesByItself = (id: string) => state.units[id]!.elements.some((e) => e.toe > 0 && firesAtArmor(content.elementTypes[e.type]!));
  // Points of each entry that go into the other assaults of the segment, and what is left for this one (15.16).
  const spoken = (u: Unit): number[] => u.elements.map((e, i) => Object.entries(orders).reduce((n, [h, o]) => n + (h !== target && o.assault.includes(u.id) ? (o.toe?.[u.id]?.[i] ?? e.toe) : 0), 0));
  const free = (u: Unit) => { const s = spoken(u); return u.elements.map((e, i) => Math.max(0, e.toe - s[i]!)); };
  const sendPart = (u: Unit, toe: readonly number[] | undefined) => { const { [u.id]: _old, ...rest } = cur!.toe ?? {}; set({ ...cur!, toe: toe ? { ...rest, [u.id]: toe } : rest }); };
  // Another enemy hex the same units could go for at the same time.
  const both = target && cur && cur.assault.length > 0 ? p.targets.filter((h) => hexDistance(h, target) === 1 && !(orders[h]?.assault.length) && !Object.entries(orders).some(([x, o]) => x !== target && o.also === h) && cur.assault.every((id) => state.units[id] && hexDistance(state.units[id]!.hex, h) === 1)) : [];
  const takenWith = target ? Object.entries(orders).find(([h, o]) => h !== target && o.also === target)?.[0] : undefined;
  const toggle = (list: readonly string[], id: string, on: boolean) => (on ? [...list, id] : list.filter((x) => x !== id));
  // The odds are shown only when a patrol has reported on every unit in the target hex.
  const targetKnown = !!target && Object.values(state.units).filter((u) => u.hex === target && u.side !== human).every((u) => { const r = reportOf(state, human, u); return !!r && !r.partial; });
  /** What a unit's orders use in ammunition, when it has not got that much (50.2). */
  const ammoLack = (u: Unit): string | null => {
    if (!u.log) return null;
    const need =
      (Object.values(orders).some((o) => o.assault.includes(u.id)) ? ammoFor(content, u, "assault") : 0) +
      (Object.values(orders).some((o) => o.barrage.includes(u.id)) ? ammoFor(content, u, "barrage") : 0);
    const have = u.log.ammo + availableAt(content, state, human, u.hex, "ammo");
    return need > have ? `Its orders use up to ${Math.round(need)} ammunition and it has ${Math.round(have)}. The barrage fires first; what is left decides how much of its strength can fight, and without any it does not.` : null;
  };
  const defenders = target ? Object.values(state.units).filter((u) => u.hex === target && u.side !== human && !hiddenRaider(u, human)) : [];
  const duty = target ? p.obligations.find((o) => o.hex === target) : undefined;
  const open = p.obligations.filter((o) => !dutyMet(content, state, o, orders));
  /** Units that have announced an assault and are not in one yet. */
  const pledged = owed(content, state, { side: human, barrages: [], assaults: Object.entries(orders).filter(([, o]) => o.assault.length > 0).map(([hex, o]) => ({ target: hex, units: o.assault, ...(o.also ? { also: o.also } : {}) })) });
  const bound = target ? pledged.filter((x) => x.hexes.includes(target)).map((x) => x.unitId) : [];
  const back = content.rules.unmetZoc.retreatHexes;
  const stuck = (o: Obligation) => o.units.filter((id) => state.units[id] && !groundForbids(content, state.units[id]!, o.hex) && wayBack(content, state, state.units[id]!, o.hex) === null);
  const trapped = (o: Obligation) => stuck(o).map((id) => state.units[id]!.short);
  const lost = givingUp(new Set(open.flatMap(stuck)).size);
  const gunPoints = (ids: readonly string[]) => ids.reduce((n, id) => n + (state.units[id] ? unitStrength(content, state.units[id]!).barrage : 0), 0);
  // The owner has to say how many battalions of each kind stand there (12.23).
  const aims = target ? barrageTargets(content, state, target, human) : null;

  // The large window of one battle.
  if (target && cur) {
    return (
      <section className="panel battle">
        {p.head}
        <BattleGround content={content} state={state} hex={target} from={cur.assault.map((id) => state.units[id]?.hex ?? "")} />
        {bound.map((id) => (
          <p key={id} className="warn">
            {state.units[id]?.name} has announced its <Term id="closeAssault">close assault</Term> and has to make it.
          </p>
        ))}
        {duty && !dutyMet(content, state, duty, orders) && (
          <p className="warn">
            {duty.units.map((id) => state.units[id]?.short ?? id).join(", ")} must attack here, or fall back (<Term id="zoc">zone of control</Term>).{" "}
            {canShell(target) && (
              <>
                Guns alone <Term id="holdingOff">hold the enemy off</Term> {duty.holdOff > 0 ? `with ${count(duty.holdOff, "barrage point")} or more` : "with any barrage at all"}; those chosen have {Math.round(holdingOff(content, state, cur.barrage) * 10) / 10}.{" "}
              </>
            )}
            {cur.probe && preview !== null && targetKnown && preview < PROBE_COUNTS_FROM ? `A probe at worse than ${PROBE_COUNTS_FROM} does not count. ` : ""}
            {trapped(duty).length > 0 && <strong>{trapped(duty).join(", ")} cannot fall back {count(back, "hex", "hexes")} and would surrender.</strong>}
            {trapped(duty).length > 0 && " The enemy, the ground or full stacks of your own bar the way."}
          </p>
        )}
        <div className="sides">
          <div>
            <h3>
              <Term id="closeAssault">Close assault</Term>
            </h3>
            {takenWith && <p className="hint">This hex is attacked together with {hexName(content, takenWith)}.</p>}
            {assaulters.length === 0 && <p className="hint">None of your units next to it can assault.</p>}
            {assaulters.map((u) => (
              <div key={u.id}>
                <label className="check">
                  <input type="checkbox" disabled={!!takenWith || (free(u).every((n) => n === 0) && !cur.assault.includes(u.id)) || (!cur.assault.includes(u.id) && !!assaultError(content, u, state))} checked={cur.assault.includes(u.id)} onChange={(e) => set({ ...cur, assault: toggle(cur.assault, u.id, e.target.checked), also: undefined, toe: e.target.checked && usedIn("assault", u.id) ? { ...cur.toe, [u.id]: free(u) } : Object.fromEntries(Object.entries(cur.toe ?? {}).filter(([id]) => id !== u.id)) })} />
                  {u.name}
                  {usedIn("assault", u.id) ? ` (attacking ${hexName(content, usedIn("assault", u.id)!)})` : ""}
                  <UnitLine content={content} unit={u} />
                  {assaultError(content, u, state) && <span className="warn">{assaultError(content, u, state)}.</span>}
                  {cur.assault.includes(u.id) && ammoLack(u) && <span className="warn">{ammoLack(u)}</span>}
                </label>
                {cur.assault.includes(u.id) && (
                  <details className="hint parts">
                    <summary>{cur.toe?.[u.id] ? "Sends only a part" : "Send only a part"}</summary>
                    {u.elements.map((e, i) =>
                      free(u)[i]! > 0 && content.elementTypes[e.type]?.kind !== "hq" ? (
                        <label key={i} className="field">
                          <span>{elementName(content, u, i).replace(`${u.name}: `, "")}</span>
                          <span>
                          <input
                            type="number"
                            aria-label={`Points of ${elementName(content, u, i)} sent`}
                            min={0}
                            max={free(u)[i]}
                            value={cur.toe?.[u.id]?.[i] ?? free(u)[i]}
                            onChange={(ev) => {
                              const n = Math.max(0, Math.min(free(u)[i]!, Math.floor(Number(ev.target.value) || 0)));
                              const toe = (cur.toe?.[u.id] ?? free(u)).map((x, k) => (k === i ? n : x));
                              sendPart(u, toe.every((x, k) => x === u.elements[k]!.toe) ? undefined : toe);
                            }}
                          />{" "}
                          of {e.toe}
                          </span>
                        </label>
                      ) : null,
                    )}
                  </details>
                )}
              </div>
            ))}
            {assaulters.length > 0 && (
              <label className="check">
                <input type="checkbox" checked={cur.probe} onChange={(e) => set({ ...cur, probe: e.target.checked })} />
                <Term id="probe">Probe</Term> only (a light attack that meets the duty to attack)
              </label>
            )}
            {(both.length > 0 || cur.also) && (
              <label className="field">
                <Term id="closeAssault">Attack together with</Term>
                <select value={cur.also ?? ""} onChange={(e) => set({ ...cur, also: e.target.value || undefined })}>
                  <option value="">this hex alone</option>
                  {[...new Set([...both, ...(cur.also ? [cur.also] : [])])].map((h) => (
                    <option key={h} value={h}>
                      {hexName(content, h)}, as one fight
                    </option>
                  ))}
                </select>
              </label>
            )}
            {cur.assault.some((id) => hasAntiArmor(id)) && (
              <>
                <h3>
                  <Term id="antiArmor">Force assignment</Term>
                </h3>
                <p className="hint">
                  Whose anti-tank weapons fire at enemy armor instead of joining the assault
                  {cur.antiArmor === undefined ? " (now left to the computer)" : ""}:
                </p>
                {cur.assault
                  .filter((id) => hasAntiArmor(id))
                  .map((id) => (
                    <label key={id} className="check">
                      <input
                        type="checkbox"
                        checked={cur.antiArmor === undefined ? firesByItself(id) : cur.antiArmor.includes(id)}
                        onChange={(e) => {
                          const base = cur.antiArmor ?? cur.assault.filter((x) => hasAntiArmor(x) && firesByItself(x));
                          set({ ...cur, antiArmor: toggle(base, id, e.target.checked) });
                        }}
                      />
                      {state.units[id]?.name ?? id}
                    </label>
                  ))}
              </>
            )}
            <h3>
              <Term id="barrage">Barrage</Term>
            </h3>
            {gunners.length === 0 && <p className="hint">No guns in range.</p>}
            {gunners.map((u) => (
              <label key={u.id} className="check">
                <input type="checkbox" disabled={!!usedIn("barrage", u.id) || (!cur.barrage.includes(u.id) && !!barrageError(content, u))} checked={cur.barrage.includes(u.id)} onChange={(e) => set({ ...cur, barrage: toggle(cur.barrage, u.id, e.target.checked) })} />
                {u.name}
                {usedIn("barrage", u.id) ? ` (firing at ${hexName(content, usedIn("barrage", u.id)!)})` : ""}
                <UnitLine content={content} unit={u} />
                {barrageError(content, u) && <span className="warn">{barrageError(content, u)}.</span>}
                {cur.barrage.includes(u.id) && !cur.assault.includes(u.id) && ammoLack(u) && <span className="warn">{ammoLack(u)}</span>}
              </label>
            ))}
            {aims && cur.barrage.length > 0 && (
              <>
                <p className="hint">What the guns fire at. Those with the same target fire together.</p>
                {cur.barrage
                  .map((id) => state.units[id])
                  .filter((u): u is Unit => !!u)
                  .flatMap((u) => {
                    const guns = gunsOf(content, u);
                    const keys = guns.length > 1 ? guns.map((at) => ({ key: `${u.id}/${at}`, name: elementName(content, u, at) })) : [{ key: u.id, name: u.name }];
                    return keys.map(({ key, name }) => (
                      <label key={key} className="field">
                        {name}
                        <select
                          value={cur.aims?.[key] ?? ""}
                          onChange={(e) => {
                            // As soon as one of a unit's guns has a target of its own, all of them are listed.
                            const all = Object.fromEntries(keys.map((k) => [k.key, cur.aims?.[k.key] ?? ""]));
                            set({ ...cur, aims: { ...cur.aims, ...all, [key]: e.target.value } });
                          }}
                        >
                          <option value="">as they see fit</option>
                          {aimText(aims).map((a) => (
                            <option key={a.value} value={`${a.value}|`}>
                              {a.label}
                            </option>
                          ))}
                          {reported(state, human, target).map((x) => (
                            <option key={x.id} value={`|${x.id}`}>
                              {x.name}
                            </option>
                          ))}
                        </select>
                      </label>
                    ));
                  })}
              </>
            )}
            {warships
              .filter((x) => x.reach.includes(target))
              .map(({ s }) => (
                <label key={s.id} className="check">
                  <input
                    type="checkbox"
                    checked={shipOrders[s.id] === target}
                    onChange={(e) => {
                      const next = { ...shipOrders };
                      if (e.target.checked) next[s.id] = target;
                      else delete next[s.id];
                      setShipOrders(next);
                    }}
                  />
                  {s.name} (<Term id="fleetBombardment">warship</Term>, guns {s.gun})
                </label>
              ))}
          </div>
          <div>
            <h3>The enemy</h3>
            {defenders.map((u) => (
              <EnemyLine key={u.id} state={state} human={human} unit={u} />
            ))}
            {defenders.length === 0 && <p className="hint">Nothing you know of.</p>}
            <h3>The odds</h3>
            <p>
              Assault strength {targetKnown ? assaultPoints(content, state, cur.assault.map((id) => state.units[id]!), target, cur.probe, cur.antiArmor, { also: cur.also, toe: cur.toe }) : assaultPoints(content, viewFor(state, human, content).state, cur.assault.map((id) => state.units[id]!), target, cur.probe, cur.antiArmor, { also: cur.also, toe: cur.toe })}
              {cur.probe ? " (halved for a probe)" : ""}, barrage strength {gunPoints(cur.barrage)}, in raw points. Weapons kept back for enemy armor are not counted.
            </p>
            {preview === null ? (
              <p className="hint">Tick units for the assault to see the odds.</p>
            ) : targetKnown ? (
              <p>
                Expected <Term id="closeAssault">differential</Term> before <Term id="morale">morale</Term> and dice: <strong>{signed(preview)}</strong>
              </p>
            ) : (
              <p className="hint">
                The defenders' strength is unknown (<Term id="fogOfWar">hidden information</Term>); a patrol can find out.
              </p>
            )}
          </div>
        </div>
        <div className="actions">
          <button className="secondary" onClick={() => p.onOrders(Object.fromEntries(Object.entries(orders).filter(([h]) => h !== target)))}>
            Clear this battle
          </button>
          <button data-teach="keep" onClick={() => p.onTarget(null)}>Keep these orders, back to the map</button>
        </div>
      </section>
    );
  }

  const planned = Object.values(orders).some((o) => o.assault.length > 0 || o.barrage.length > 0) || Object.keys(shipOrders).length > 0 || toSea.length > 0 || Object.keys(siteFire).some((id) => !firesAtTroops(id));
  const moved = Object.values(state.units).some((u) => u.side === human && u.movedThisSegment);
  return (
    <section className="panel">
      {p.head}
      <RoundNote state={state} />
      <p>
        <Term id="movementCombatPhase">Combat</Term>. Click an enemy hex outlined in red, or pick it here, to plan the battle for it. {p.targets.length === 0 && "No enemy is within reach."}
      </p>
      {!planned && <p className="hint">No attack is ordered yet{moved ? "" : ", and nothing moved this round"}.</p>}
      {pledged.length > 0 && (
        <div className="warn">
          {pledged.map((x) => (
            <p key={x.unitId}>
              {state.units[x.unitId]?.name} has announced its <Term id="closeAssault">close assault</Term> on {x.hexes.map((h) => hexName(content, h)).join(" or ")} and has to make it.
            </p>
          ))}
        </div>
      )}
      {open.length > 0 && (
        <div className="warn">
          {open.map((o) => (
            <p key={o.hex}>
              Units next to {hexName(content, o.hex)} must attack it, or they fall back (<Term id="zoc">zone of control</Term>): {o.units.map((id) => state.units[id]?.short ?? id).join(", ")}.
              {trapped(o).length > 0 && <strong> {trapped(o).join(", ")} cannot fall back {count(back, "hex", "hexes")}: without an attack they surrender.</strong>}
              {trapped(o).length > 0 && " The enemy, the ground or full stacks of your own bar the way."}
            </p>
          ))}
        </div>
      )}
      {shoreList.map((id) => (
        <label key={id} className="check">
          <input type="checkbox" checked={toSea.includes(id)} onChange={(e) => setToSea(e.target.checked ? [...toSea, id] : toSea.filter((x) => x !== id))} />
          {state.units[id]?.name}: fire at the <Term id="fleet">enemy ships</Term> off {hexName(content, state.units[id]!.hex)}
        </label>
      ))}
      {p.targets.map((h) => {
        const o = orders[h];
        const ships = Object.values(shipOrders).filter((x) => x === h).length;
        const planned = [
          o && o.assault.length > 0 ? `${count(o.assault.length, "unit")} ${o.probe ? "probing" : "assaulting"}` : "",
          o && o.barrage.length > 0 ? `${count(o.barrage.length, "unit")} firing` : "",
          ships > 0 ? `${count(ships, "warship")} firing` : "",
        ].filter(Boolean);
        return (
          <p key={h}>
            <button className="link" onClick={() => p.onTarget(h)}>
              {hexName(content, h)}
            </button>
            {planned.length > 0 && <span className="hint">: {planned.join(", ")}</span>}
          </p>
        );
      })}
      {p.sites.length > 0 && <SiteFire content={content} state={state} human={human} busy={firesAtTroops} picks={siteFire} onPicks={setSiteFire} />}
      <div className="row">
        {planned ? (
          <>
            <button data-teach="resolve" onClick={() => p.dispatch(submit())}>Resolve combat</button>
            <button
              className="secondary"
              onClick={() => {
                p.onOrders({});
                setShipOrders({});
                setToSea([]);
                setSiteFire({});
              }}
            >
              Clear orders
            </button>
          </>
        ) : (
          <>
            <button className={moved ? "" : "secondary"} onClick={() => p.dispatch(ordersToCommand(human, {}))}>
              No attack, on to round {state.clock.segment + 1}{lost}
            </button>
            <button data-teach="finish" className={moved ? "secondary" : ""} onClick={() => p.dispatch({ type: "EndPhase", side: human })}>
              Finish moving and fighting{lost}
            </button>
          </>
        )}
      </div>
    </section>
  );
}
