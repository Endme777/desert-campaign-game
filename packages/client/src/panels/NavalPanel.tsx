/**
 * Naval Convoy Schedule: where the ships of a Game-Turn sail and what they carry. A plan is suggested; the player
 * accepts it, picks another mix, moves tons between ports, or sets every number.
 */
import type { ReactNode } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Command, GameContent, GameState, Side, Supplies } from "@desert/engine";
import { tonsOf, viewFor } from "@desert/engine";
import { navalMix, planNavalConvoys } from "@desert/ai";
import type { CargoKind, ConvoyPlan, PortFacts } from "../convoyPlan";
import { armyNeeds, CARGO, load, MIXES, mixOf, NO_CARGO, planTons, portFacts, remix } from "../convoyPlan";
import { hexName } from "../describe";
import { turnDate } from "../turnTrack";
import { DiceMark } from "./DiceMark";
import { Term } from "./Term";

const num = (n: number) => Math.round(n).toLocaleString("en-US");
/** Tons one step of a port's slider moves. */
const STEP = 50;
/** Whole points leave a few tons over on every ship; less than this is no unused room. */
const CRUMBS = 25;

const KIND: Readonly<Record<CargoKind, { label: string; term: string; use: string }>> = {
  ammo: { label: "Ammunition", term: "ammoFull", use: "spent in barrages and assaults" },
  fuel: { label: "Fuel", term: "fuelFull", use: "burnt by vehicles as they move" },
  stores: { label: "Stores", term: "stores", use: "food; units that go without lose strength" },
};

interface Props {
  content: GameContent;
  state: GameState;
  human: Side;
  head: ReactNode;
  turn: number;
  tons: number;
  lanes: readonly number[];
  dispatch(cmd: Command): void;
}

export function NavalPanel(p: Props) {
  const { content, state, human, turn, tons } = p;
  const { ports, needs, suggested, mixes } = useMemo(() => {
    const view = viewFor(state, human, content).state;
    return {
      ports: portFacts(content, view, human, p.lanes, turn),
      needs: armyNeeds(content, view, human),
      suggested: Object.fromEntries(planNavalConvoys(content, view, tons, p.lanes).map((l) => [l.lane, l.cargo])) as ConvoyPlan,
      mixes: [{ id: "suggested", label: "Suggested", mix: navalMix(content, view, human, tons) }, ...MIXES],
    };
  }, [content, state, human, p.lanes, turn, tons]);
  const [plan, setPlan] = useState<ConvoyPlan>(suggested);
  const [mixId, setMixId] = useState<string | null>("suggested");
  // The next plan can follow at once in the same window: show its heading, not where the last one was scrolled to.
  const top = useRef<HTMLElement>(null);
  useEffect(() => {
    top.current?.closest(".step-box")?.scrollTo(0, 0);
  }, []);

  const left = tons - planTons(content, plan);
  const over = left < -1e-6;
  const changed = JSON.stringify(plan) !== JSON.stringify(suggested);
  const now = turn === state.clock.turn;
  const sum = (k: CargoKind) => Object.values(plan).reduce((n, c) => n + c[k], 0);
  const t = content.rules.logistics!.tons;
  const airTakes = state.air ? 0 : (content.rules.logistics!.abstractAir?.axisPortFuelLoss ?? 0);

  const pickMix = (id: string) => {
    setMixId(id);
    setPlan(remix(content, Object.fromEntries(Object.entries(plan).map(([lane, c]) => [lane, tonsOf(content, c)])), mixes.find((m) => m.id === id)!.mix));
  };
  const reset = () => {
    setPlan(suggested);
    setMixId("suggested");
  };
  const setTons = (lane: number, n: number) => {
    const mix = mixes.find((m) => m.id === mixId)?.mix ?? mixOf(content, plan[lane] ?? NO_CARGO, mixes[0]!.mix);
    setPlan({ ...plan, [lane]: load(content, n, mix) });
  };
  const setExact = (lane: number, cargo: Supplies) => {
    setMixId(null);
    setPlan({ ...plan, [lane]: cargo });
  };
  const [people, setPeople] = useState<number | null>(null);
  const aboard = (state.production?.due ?? []).filter((x) => x.side === human && x.turn === turn && !x.truck).reduce((n, x) => n + x.points, 0);
  const send = () =>
    p.dispatch({
      type: "PlanNavalConvoys",
      side: human,
      lanes: Object.entries(plan).map(([lane, cargo]) => ({ lane: Number(lane), cargo })),
      ...(people === null ? {} : { people }),
    });

  return (
    <section className="panel naval" ref={top}>
      {p.head}
      <p>
        <strong>
          {now ? "This week's ships" : "Next week's ships"} (Game-Turn {turn}, {turnDate(turn)}).
        </strong>{" "}
        Decide what the <Term id="axisConvoyFull">supply ships</Term> from Europe carry and which African ports they sail to.{" "}
        {now ? `These sail at once${turn < content.scenario.lastTurn ? "; next week's plan follows" : ""}.` : "This week's ships are already under way."} A good plan is filled in. If you are not sure,
        accept it.
      </p>

      <div className="naval-tons">
        <span>
          <span className="naval-roll">
            Room on the ships: <strong>{num(tons)} tons</strong>
            <DiceMark rolls={state.rolls?.tonnage?.[turn]} human={human} />
          </span>{" "}
          <span className="hint">set by a die roll on that month's shipping, less any replacements you planned for that week</span>
        </span>
        <meter min={0} max={Math.max(1, tons)} value={Math.min(tons - left, tons)} aria-label="Tons loaded" />
      </div>

      <h3>1. What do they carry?</h3>
      <div className="row" role="group" aria-label="Mix of supplies">
        {mixes.map((m) => (
          <button key={m.id} className={mixId === m.id ? "" : "secondary"} aria-pressed={mixId === m.id} onClick={() => pickMix(m.id)}>
            {m.label}
          </button>
        ))}
      </div>
      <table className="naval-cargo">
        <thead>
          <tr>
            <th>Supply points</th>
            <th>On these ships</th>
            <th>In your dumps now</th>
            <th>Your whole army uses</th>
          </tr>
        </thead>
        <tbody>
          {CARGO.map((k) => (
            <tr key={k}>
              <th scope="row">
                <Term id={KIND[k].term}>{KIND[k].label}</Term> <span className="hint">({KIND[k].use})</span>
              </th>
              <td>
                <strong>{num(sum(k))}</strong> <span className="hint">= {num(sum(k) * t[k])} tons</span>
              </td>
              <td>{num(needs.stock[k])}</td>
              <td>
                {num(needs.need[k])} {k === "ammo" ? "if every unit assaults once" : k === "fuel" ? "if every unit moves its full allowance once" : "each week"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {airTakes > 0 && <p className="hint">The air force takes {Math.round(airTakes * 100)}% of the fuel as it lands.</p>}

      <h3>2. Where do they land?</h3>
      <p className="hint">
        A port near the front saves your trucks a long drive, but the enemy can bomb its ships more easily. To send more to one port, first take tons from
        another.
      </p>
      <div className="naval-ports">
        {ports.map((f) => (
          <Port
            key={f.lane.id}
            content={content}
            facts={f}
            cargo={plan[f.lane.id] ?? NO_CARGO}
            left={left}
            now={now}
            onTons={(n) => setTons(f.lane.id, n)}
            onExact={(c) => setExact(f.lane.id, c)}
          />
        ))}
      </div>

      {aboard > 0 && ports.length > 1 && (
        <label className="field">
          <Term id="replacements">Replacement Points</Term> of that week: {aboard}. They sail to
          <select value={people ?? ""} onChange={(e) => setPeople(e.target.value === "" ? null : Number(e.target.value))}>
            <option value="">the port with the most tons</option>
            {ports.map((f) => (
              <option key={f.lane.id} value={f.lane.id}>
                {f.rear ?? hexName(content, f.lane.port)}
              </option>
            ))}
          </select>
        </label>
      )}

      <h3>What happens next</h3>
      <p>
        {now ? "The ships sail as soon as you send them." : `The ships sail when Game-Turn ${turn} begins. You cannot change them after this.`} The enemy may
        bomb them on the way. Each Operations Stage a port unloads what it can into the <Term id="supplyDumps">dump</Term> there. Units close by draw on it, and your
        trucks carry it forward in the Truck convoys step.
      </p>

      <div className="actions">
        <span className={over ? "error" : left > CRUMBS ? "warn" : "hint"} role="status">
          {over ? `${num(Math.ceil(-left))} tons too many: take something off.` : left > CRUMBS ? `${num(left)} tons still free. Room left empty is lost.` : "The ships are fully loaded."}
        </span>
        {changed && (
          <button className="secondary" onClick={reset}>
            Back to the suggested plan
          </button>
        )}
        <button data-teach="shipsGo" disabled={over} onClick={send}>
          {changed ? "Send my plan" : "Accept the suggested plan"}
        </button>
      </div>
    </section>
  );
}

function Port(p: { content: GameContent; facts: PortFacts; cargo: Supplies; left: number; now: boolean; onTons(n: number): void; onExact(c: Supplies): void }) {
  const { content, facts: f, cargo } = p;
  const name = f.rear ?? hexName(content, f.lane.port);
  const tons = tonsOf(content, cargo);
  const max = Math.max(0, tons + p.left);
  const end = Math.round(max / STEP) * STEP;
  const late = tons - f.room;
  return (
    <div className="naval-port">
      <strong>{name}</strong>
      <span className="hint">
        {f.rear ? "Far behind the front, off the map" : f.front === null ? "On the map" : `${f.front} hexes from the nearest known enemy`} (lane {f.lane.id}: {f.lane.name})
      </span>
      {f.held ? (
        <p>
          <Term id="ports">Unloads</Term> up to {num(f.week)} tons a week, {num(f.stage)} each Stage.
          {f.waiting > CRUMBS ? ` ${num(f.waiting)} tons from earlier ships go first.` : ""}
          {f.rear ? " Its own trucks and coastal ships bring the supplies on to you bit by bit, over weeks." : ""}
        </p>
      ) : (
        <p className="error">In enemy hands. Ships planned for it do not sail, and their room is lost.</p>
      )}
      <label className="naval-slide">
        <input
          type="range"
          min={0}
          max={end}
          step={STEP}
          value={Math.round(tons / STEP) * STEP}
          aria-label={`Tons to ${name}`}
          onChange={(e) => p.onTons(Number(e.target.value) >= end ? max : Number(e.target.value))}
        />
        <strong>{num(tons)} tons</strong>
      </label>
      {f.held && (
        <p className={tons > 0 && late > CRUMBS ? "warn" : "hint"}>
          {tons <= 0
            ? "No ships go here."
            : late > CRUMBS
              ? `${num(late)} tons more than it can unload in time. They wait off the port into the week after.`
              : `All of it can be unloaded ${p.now ? "this week" : "that week"}.`}
        </p>
      )}
      <details>
        <summary>Set exact amounts (points)</summary>
        {CARGO.map((k) => (
          <label key={k} className="field small">
            {KIND[k].label}, {content.rules.logistics!.tons[k]} t a point
            <input type="number" min={0} value={cargo[k] || ""} placeholder="0" onChange={(e) => p.onExact({ ...cargo, [k]: Math.max(0, Math.floor(Number(e.target.value) || 0)) })} />
          </label>
        ))}
      </details>
    </div>
  );
}
