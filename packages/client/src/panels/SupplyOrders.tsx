/** Land Game: what one of your supply units is told to do, and the motorization points of your army. */
import { useState } from "react";
import type { Command, GameContent, GameState, HexId, Side, SupplyUnit, Unit } from "@desert/engine";
import { destroySupplyError, freePoints, isCombatUnit, loadedTrucks, mapIndex, motorizeError, pool, rideNeed, shiftTrucksError, totalTrucks, truckCost, truckLeaveCost } from "@desert/engine";
import { hexName, SIDE_NAMES } from "../describe";
import { waitingSupply } from "../needs";
import { Term } from "./Term";

interface Props {
  content: GameContent;
  state: GameState;
  human: Side;
  onCommand(cmd: Command): void;
}

const tenth = (n: number) => Math.round(n * 10) / 10;

/** One supply unit in the selected hex: its load, its orders, and shifting points to another one there. */
export function SupplyOrders({ content, state, human, supply: s, onCommand }: Props & { supply: SupplyUnit }) {
  const [to, setTo] = useState<HexId>(s.order && "to" in s.order && s.order.to ? s.order.to : "");
  const [other, setOther] = useState("");
  const [ammo, setAmmo] = useState(0);
  const [fuel, setFuel] = useState(0);
  if (s.side !== human) return <p className="hint">Enemy supply unit (contents unknown)</p>;
  const mayOrder = !state.logistics && state.pending.kind === "movement" && state.pending.side === human;
  const hex = to.trim().toUpperCase();
  const known = mapIndex(content).hexes.has(hex);
  const riders = Object.values(state.units).filter((u) => u.side === human && u.hex === s.hex && isCombatUnit(content, u));
  const mates = Object.values(state.supply).filter((x) => x.side === human && x.hex === s.hex && x.id !== s.id && !x.dummy && !x.depot);
  const mate = mates.find((x) => x.id === other) ?? mates[0];
  const value = !s.order ? "auto" : "with" in s.order ? `with ${s.order.with}` : s.order.to === null ? "stay" : "hex";
  const order = (o?: Extract<Command, { type: "OrderSupply" }>["order"]) => onCommand({ type: "OrderSupply", side: human, supplyId: s.id, ...(o ? { order: o } : {}) });
  const pick = (v: string) => {
    if (v === "auto") order();
    else if (v === "stay") order({ to: null });
    else if (v === "hex") {
      if (known) order({ to: hex });
    } else order({ with: v.slice(5) });
  };
  return (
    <div className="hint">
      {s.depot ? <Term id="depot">Depot of the air force</Term> : <Term id="supplyUnit">Supply unit</Term>}: {s.dummy ? "a dummy, it holds nothing" : `${tenth(s.ammo)} ammo, ${tenth(s.fuel)} fuel`}
      {s.moved ? ", has moved this Stage" : ""}
      {mayOrder && (
        <span className="row">
          <select aria-label={`Orders for the supply unit with ${tenth(s.ammo)} ammunition`} value={value} onChange={(e) => pick(e.target.value)}>
            <option value="auto">goes where it is needed</option>
            <option value="stay">stays here</option>
            <option value="hex" disabled={!known}>
              drives to {known ? hexName(content, hex) : "the hex typed here"}
            </option>
            {s.order && "with" in s.order && !riders.some((u) => u.id === (s.order as { with: string }).with) && <option value={value}>drives with {state.units[s.order.with]?.name ?? "a lost unit"}</option>}
            {(s.depot ? [] : riders).map((u) => (
              <option key={u.id} value={`with ${u.id}`}>
                drives with {u.name}
              </option>
            ))}
          </select>
          <input aria-label="Hex for the supply unit" size={7} placeholder="hex" value={to} onChange={(e) => setTo(e.target.value)} />
          {!s.dummy && (
            <select
              aria-label="When units draw on it"
              value={s.use ?? "near"}
              onChange={(e) => onCommand({ type: "OrderSupply", side: human, supplyId: s.id, use: e.target.value === "near" ? null : (e.target.value as "first" | "last") })}
            >
              <option value="first">used up first</option>
              <option value="near">used by the nearest units</option>
              <option value="last">saved for last</option>
            </select>
          )}
        </span>
      )}
      {mayOrder && !s.dummy && !s.depot && mate && (
        <span className="row">
          Hand over{" "}
          <input type="number" aria-label="Ammunition to hand over" min={0} max={s.ammo} value={ammo} onChange={(e) => setAmmo(Math.max(0, Number(e.target.value) || 0))} /> ammo and{" "}
          <input type="number" aria-label="Fuel to hand over" min={0} max={s.fuel} value={fuel} onChange={(e) => setFuel(Math.max(0, Number(e.target.value) || 0))} /> fuel to{" "}
          <select aria-label="Which supply unit takes them" value={mate.id} onChange={(e) => setOther(e.target.value)}>
            {mates.map((x) => (
              <option key={x.id} value={x.id}>
                the one with {tenth(x.ammo)} ammo, {tenth(x.fuel)} fuel
              </option>
            ))}
          </select>
          <button className="secondary" disabled={ammo + fuel <= 0} onClick={() => onCommand({ type: "ShiftSupply", side: human, from: s.id, to: mate.id, ammo, fuel })}>
            Hand over
          </button>
        </span>
      )}
    </div>
  );
}

/** Destroy your supply units in a hex before the enemy has them; asks once more, since the die may take them all. */
export function DestroySupply({ content, state, human, hex, onCommand }: Props & { hex: HexId }) {
  const [sure, setSure] = useState(false);
  if (state.logistics || destroySupplyError(content, state, human, hex)) return null;
  return sure ? (
    <span className="row">
      The units here spend half their allowance and roll a die for each supply unit.
      <button onClick={() => (setSure(false), onCommand({ type: "DestroySupply", side: human, hex }))}>Try to destroy them</button>
      <button className="secondary" onClick={() => setSure(false)}>
        No
      </button>
    </span>
  ) : (
    <button className="secondary" onClick={() => setSure(true)}>
      Destroy the supply units here
    </button>
  );
}

/** Motorization points: those of the army, and of the selected unit. */
export function Motorization({ content, state, human, unit, onCommand }: Props & { unit?: Unit | undefined }) {
  const [n, setN] = useState(5);
  if (state.logistics) return null;
  const all = pool(content, state, human);
  const free = freePoints(content, state, human);
  const has = unit ? unit.trucks.medium + unit.trucks.heavy : 0;
  const need = unit ? rideNeed(content, unit) : 0;
  const give = unit ? motorizeError(content, state, human, unit.id, n) : null;
  const take = unit ? motorizeError(content, state, human, unit.id, -n) : null;
  const moving = state.pending.kind === "movement" && state.pending.side === human;
  const loaded = unit ? loadedTrucks(unit) : 0;
  return (
    <div className="hint">
      <p>
        <Term id="motorizationPoints">Motorization points</Term> of your army: {all}, {free} of them free. A supply unit needs {truckCost(content, { dummy: false })} to move{state.air ? `, a depot ${truckCost(content, { dummy: false, depot: true })}` : ""}.
        {unit && (need > 0 || has > 0) ? ` This unit has ${has}${need > 0 ? ` and needs ${need} to ride` : ""}.` : ""}
        {loaded > 0 && unit?.kit ? ` Its trucks still carry ${tenth(unit.kit.ammo)} ammo and ${tenth(unit.kit.fuel)} fuel from the start.` : ""}
      </p>
      {unit && moving && (need > 0 || has > 0) && (
        <p className="row">
          <input type="number" aria-label="Motorization points" min={1} value={n} onChange={(e) => setN(Math.max(1, Math.floor(Number(e.target.value) || 1)))} />
          <button className="secondary" disabled={!!give} title={give ?? undefined} onClick={() => onCommand({ type: "MotorizeUnit", side: human, unitId: unit.id, points: n })}>
            Give points
          </button>
          <button className="secondary" disabled={!!take} title={take ?? undefined} onClick={() => onCommand({ type: "MotorizeUnit", side: human, unitId: unit.id, points: -n })}>
            Take points
          </button>
          {give && <span>{give}.</span>}
        </p>
      )}
    </div>
  );
}

const TRUCK_KINDS = ["light", "medium", "heavy"] as const;
const NONE = { light: 0, medium: 0, heavy: 0 };

/** The unit's own trucks (53.11): take some from a convoy or another unit in the hex, or let some go. */
export function FirstLineTrucks({ content, state, human, unit, onCommand }: Props & { unit: Unit }) {
  const [other, setOther] = useState("");
  const [n, setN] = useState(NONE);
  const logi = state.logistics;
  if (!logi || unit.raider) return null;
  const convoys = logi.convoys.filter((c) => c.side === human && c.hex === unit.hex && totalTrucks(c.trucks) > 0);
  const units = Object.values(state.units).filter((u) => u.side === human && u.hex === unit.hex && u.id !== unit.id && !u.raider);
  if (totalTrucks(unit.trucks) === 0 && convoys.length === 0 && units.every((u) => totalTrucks(u.trucks) === 0)) return null;
  // Only while trucks change hands at all: before anything moves (8.97).
  if (state.pending.kind !== "movement" || state.pending.side !== human || state.clock.segment > 1) return null;
  const partner = convoys.some((c) => c.id === other) || units.some((u) => u.id === other) ? other : null;
  const theirs = partner === null ? NONE : (convoys.find((c) => c.id === partner)?.trucks ?? state.units[partner]!.trucks);
  const some = totalTrucks(n) > 0;
  const give = some ? shiftTrucksError(content, state, human, unit.id, partner, n) : null;
  const take = partner === null ? "Choose where they come from" : some ? shiftTrucksError(content, state, human, partner, unit.id, n) : null;
  const cost = truckLeaveCost(content, state, unit);
  const text = (t: { light: number; medium: number; heavy: number }) => TRUCK_KINDS.filter((k) => t[k] > 0).map((k) => `${t[k]} ${k}`).join(", ") || "none";
  const send = (from: string, to: string | null) => {
    onCommand({ type: "ShiftTrucks", side: human, from, to, trucks: n });
    setN(NONE);
  };
  return (
    <details className="hint">
      <summary>
        <Term id="truckConvoy">Trucks</Term> of its own: {text(unit.trucks)}
      </summary>
      <p className="row">
        {TRUCK_KINDS.map((k) => (
          <label key={k} className="field">
            <input type="number" aria-label={`${k} trucks`} min={0} max={Math.max(unit.trucks[k], theirs[k])} value={n[k]} onChange={(e) => setN({ ...n, [k]: Math.max(0, Math.floor(Number(e.target.value) || 0)) })} />
            {k}
          </label>
        ))}
        <select aria-label="The other trucks" value={partner ?? ""} onChange={(e) => setOther(e.target.value)}>
          <option value="">a new convoy</option>
          {convoys.map((c, i) => (
            <option key={c.id} value={c.id}>
              convoy {i + 1} ({text(c.trucks)})
            </option>
          ))}
          {units.map((u) => (
            <option key={u.id} value={u.id}>
              {u.name} ({text(u.trucks)})
            </option>
          ))}
        </select>
        <button className="secondary" disabled={!some || !!give} title={give ?? undefined} onClick={() => send(unit.id, partner)}>
          Send there
        </button>
        <button className="secondary" disabled={!some || !!take} title={take ?? undefined} onClick={() => send(partner!, unit.id)}>
          Take from there
        </button>
      </p>
      {some && give && take && <p>{partner === null ? give : take}.</p>}
      {cost > 0 && <p>With the enemy this close, trucks that leave spend {cost} CP to get away.</p>}
    </details>
  );
}

/** Supply on its way to a side of the Land Game, soonest first. */
export function ComingSupply({ content, state, human }: Pick<Props, "content" | "state" | "human">) {
  if (state.logistics) return null;
  const turns = new Map<number, { units: number; points: number; depots: number }>();
  for (const x of state.supplyDue ?? []) {
    if (x.side !== human) continue;
    const t = turns.get(x.turn) ?? { units: 0, points: 0, depots: 0 };
    turns.set(x.turn, { units: t.units + x.units, points: t.points + x.points, depots: t.depots + (x.depots ?? 0) });
  }
  const quays = waitingSupply(content, state, human);
  const road = (state.supplyRoad ?? []).filter((x) => x.side === human && !(x.stages <= 1 && quays.has(x.hex)));
  const waiting = [...quays].map(([hex, n]) => (
    <p key={hex} className="hint">
      {n} supply unit{n === 1 ? " waits" : "s wait"} for room at {hexName(content, hex)}, which is full. Move supply units away from there to make room.
    </p>
  ));
  if (turns.size === 0 && road.length === 0) return waiting.length > 0 ? <>{waiting}</> : null;
  return (
    <>
      {waiting}
      <p className="hint">
      <Term id="supplyUnit">Supply units</Term> on their way to the {SIDE_NAMES[human]}:{" "}
      {[
        ...road.map((x) => `${x.units}${x.depots ? ` and ${x.depots} depots` : ""} on the road, ${x.stages} Stage${x.stages === 1 ? "" : "s"} away`),
        ...[...turns].sort((a, b) => a[0] - b[0]).map(([t, x]) => `Game-Turn ${t}: ${x.units}${x.depots ? `, ${x.depots} depots` : ""}${x.points ? ` and ${x.points} motorization points` : ""}`),
      ].join("; ")}
      .
    </p>
    </>
  );
}
