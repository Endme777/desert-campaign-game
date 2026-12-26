/**
 * Orders for journeys by rail and sea (8.7, 30.5, 54.3, 54.4), for coastal ships (56.3) and for flying supply units
 * (32.37). Every choice is checked with the engine's own rules, so what is refused says why.
 */
import { useState } from "react";
import type { Command, GameContent, GameState, HexId, Side, SupplyKind, TravelOrder } from "@desert/engine";
import {
  airliftError,
  availableAt,
  coasterError,
  coasterPorts,
  coastersOf,
  mapIndex,
  portStock,
  portsOf,
  railDestinations,
  railHeld,
  railLaid,
  railOwner,
  railRestDue,
  rollingStockError,
  startOf,
  travelError,
} from "@desert/engine";
import { count, plurals } from "../plurals";
import { Term } from "./Term";
import { hexName, supplyText, squadronName } from "../describe";

const KINDS = ["ammo", "fuel", "stores"] as const;
const NOTHING = { ammo: 0, fuel: 0, stores: 0, water: 0 };

interface Props {
  content: GameContent;
  state: GameState;
  human: Side;
  onCommand(cmd: Command): void;
}

/** Places first, by name; then the other hexes. */
function sorted(content: GameContent, hexes: readonly HexId[]): HexId[] {
  const { places } = mapIndex(content);
  return [...hexes].sort((a, b) => Number(!places.has(a)) - Number(!places.has(b)) || hexName(content, a).localeCompare(hexName(content, b)));
}

function cargoName(content: GameContent, state: GameState, o: TravelOrder): string {
  if (o.cargo) return supplyText(o.cargo);
  const parts = (o.units ?? []).map((id) => state.units[id]?.short ?? id);
  const n = (list: readonly string[] | undefined, what: string) => void (list?.length && parts.push(plurals(`${list.length} ${what}`)));
  n(o.replacements, "group(s) of replacements");
  n(o.squadrons, "squadron ground unit(s)");
  n(o.convoys, "column(s) of empty trucks");
  n(o.supply, "supply unit(s)");
  return parts.join(", ");
}

/** What stands in a hex of the railroad or a port, and where it is to go this Stage. */
export function TravelFromHere(p: Props & { hex: HexId }) {
  const { content, state, human, hex } = p;
  const [by, setBy] = useState<"rail" | "sea">("rail");
  const [to, setTo] = useState("");
  const [picked, setPicked] = useState<readonly string[]>([]);
  const [kind, setKind] = useState<"" | SupplyKind>("");
  const [amount, setAmount] = useState(0);
  const [flyTo, setFlyTo] = useState("");
  const isPort = portsOf(content).some((x) => x.hex === hex);
  const isRail = railLaid(content, state.works, hex);
  const flights = Object.values(state.supply).filter((s) => s.side === human && s.hex === hex);
  if (!content.rules.travel) return null;
  const units = Object.values(state.units).filter((u) => u.side === human && u.hex === hex && !u.garrison && !u.raider);
  const things: { id: string; list: "units" | "replacements" | "squadrons" | "convoys" | "supply"; label: string }[] = [
    ...units.map((u) => ({ id: u.id, list: "units" as const, label: u.name })),
    ...state.replacements.filter((r) => r.side === human && r.hex === hex).map((r) => ({ id: r.id, list: "replacements" as const, label: `${count(r.toe, "replacement point")} (${content.elementTypes[r.type]?.name ?? r.type})` })),
    ...(state.air?.squadrons ?? []).filter((s) => s.side === human && s.hex === hex).map((s) => ({ id: s.id, list: "squadrons" as const, label: `Squadron ${squadronName(s.id)}` })),
    ...(state.logistics?.convoys ?? []).filter((c) => c.side === human && c.hex === hex).map((c) => ({ id: c.id, list: "convoys" as const, label: `Trucks: ${c.trucks.light} light, ${c.trucks.medium} medium, ${c.trucks.heavy} heavy` })),
    ...(state.logistics ? [] : flights).map((s) => ({ id: s.id, list: "supply" as const, label: s.dummy ? "Dummy supply unit" : `${s.depot ? "Depot" : "Supply unit"} (${s.ammo} ammo, ${s.fuel} fuel)` })),
  ];
  const landing = flights.length > 0 && !state.logistics ? [...mapIndex(content).places.keys()].filter((h) => flights.some((s) => !airliftError(content, state, human, s.id, h))) : [];
  const mode = isRail && (by === "rail" || !isPort) ? "rail" : "sea";
  const supplies = state.logistics && KINDS.some((k) => availableAt(content, state, human, hex, k) > 0);
  const possible = (isPort || isRail) && (things.length > 0 || supplies) && (mode === "sea" ? human === "commonwealth" || !state.logistics : human === railOwner(content) || (state.logistics?.rollingTons ?? 0) > 0);
  // Only on a line taken from its owner.
  const stock = human !== railOwner(content) && isRail && state.logistics && railHeld(state).includes(hex) ? rollingStockError(content, state, human, hex) : "no";
  const borrowed = content.rules.travel.borrowed;
  if (!possible && stock === "no" && landing.length === 0) return null;

  const chosen = (list: (typeof things)[number]["list"]) => things.filter((t) => t.list === list && picked.includes(t.id)).map((t) => t.id);
  const order: TravelOrder = {
    side: human,
    by: mode,
    to,
    ...Object.fromEntries((["units", "replacements", "squadrons", "convoys", "supply"] as const).filter((l) => chosen(l).length > 0).map((l) => [l, chosen(l)])),
    ...(kind && amount > 0 ? { cargo: { ...NOTHING, [kind]: amount }, from: hex } : {}),
  };
  const goals = mode === "rail" ? railDestinations(content, state, human, hex, picked) : portsOf(content).map((x) => x.hex).filter((h) => h !== hex);
  const why = to ? travelError(content, state, human, order) : null;
  const rest = railRestDue(content, state, human);
  return (
    <div className="choice">
      {possible && (
        <>
          <strong>
            <Term id="railMovement">{mode === "rail" ? "By rail from here" : "By sea from here"}</Term>
          </strong>
          {isRail && isPort && (
            <select aria-label="How to travel" value={mode} onChange={(e) => (setBy(e.target.value as "rail" | "sea"), setTo(""))}>
              <option value="rail">by rail</option>
              <option value="sea">by sea</option>
            </select>
          )}
          {mode === "rail" && rest.due && (
            <p className="hint">{rest.last ? "The railroad hauls its own water this Stage: nothing else moves on it." : "The railroad still has to spend a Stage this month hauling its own water. It does so in the first Stage without an order."}</p>
          )}
          {things.map((t) => (
            <label key={t.id} className="check">
              <input type="checkbox" checked={picked.includes(t.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, t.id] : picked.filter((x) => x !== t.id))} />
              {t.label}
            </label>
          ))}
          {supplies && (
            <div className="row">
              <select aria-label="Supplies to send" value={kind} onChange={(e) => setKind(e.target.value as "" | SupplyKind)}>
                <option value="">no supplies</option>
                {KINDS.map((k) => (
                  <option key={k} value={k}>
                    {k} ({availableAt(content, state, human, hex, k) === Infinity ? "unlimited" : Math.floor(availableAt(content, state, human, hex, k))})
                  </option>
                ))}
              </select>
              {kind && <input aria-label="Points to send" type="number" min={0} value={amount || ""} onChange={(e) => setAmount(Math.max(0, Math.floor(Number(e.target.value) || 0)))} />}
            </div>
          )}
          <div className="row">
            <select aria-label="Destination" value={to} onChange={(e) => setTo(e.target.value)}>
              <option value="">to…</option>
              {sorted(content, goals).map((h) => (
                <option key={h} value={h}>
                  {hexName(content, h)}
                </option>
              ))}
            </select>
            <button
              className="secondary"
              disabled={!to || why !== null}
              onClick={() => {
                p.onCommand({ type: "OrderTravel", side: human, order });
                setPicked([]);
                setAmount(0);
              }}
            >
              Order for this Stage
            </button>
          </div>
          {why && <p className="hint">{why}</p>}
          <p className="hint">They leave after your truck convoys have moved. Troops that spend any CP before then stay behind.</p>
        </>
      )}
      {stock !== "no" && (
        <div className="order stacked">
          <button className="secondary" disabled={stock !== null} onClick={() => p.onCommand({ type: "BringRollingStock", side: human, hex })}>
            Put rolling stock on the line ({borrowed.stores} stores, {borrowed.fuel} fuel)
          </button>
          {stock && <span className="hint">{stock}</span>}
        </div>
      )}
      {landing.length > 0 && (
        <div className="row">
          <select aria-label="Fly a supply unit to" value={flyTo} onChange={(e) => setFlyTo(e.target.value)}>
            <option value="">fly a supply unit to…</option>
            {sorted(content, landing).map((h) => (
              <option key={h} value={h}>
                {hexName(content, h)}
              </option>
            ))}
          </select>
          <button className="secondary" disabled={!flyTo} onClick={() => p.onCommand({ type: "FlySupply", side: human, supplyId: flights.find((s) => !airliftError(content, state, human, s.id, flyTo))!.id, to: flyTo })}>
            Fly it
          </button>
        </div>
      )}
    </div>
  );
}

/** Journeys ordered so far, the coastal ships, and what the rear sends first. */
export function TransportOverview(p: Props) {
  const { content, state, human } = p;
  const orders = (state.travel ?? []).filter((o) => o.side === human);
  const rear = content.scenario.logistics?.rear;
  const ships = state.logistics && rear?.side === human ? coastersOf(content, state) : [];
  const rolling = human !== railOwner(content) ? (state.logistics?.rollingTons ?? 0) : 0;
  if (orders.length === 0 && ships.length === 0 && rolling === 0) return null;
  return (
    <details open={orders.length > 0}>
      <summary>
        Rail and sea{orders.length > 0 ? `: ${orders.length} journey(s) ordered` : ""}
      </summary>
      {orders.map((o, i) => (
        <div key={i} className="order">
          <span>
            {o.by === "rail" ? "By rail" : "By sea"}: {cargoName(content, state, o)} from {hexName(content, startOf(content, state, o) ?? "?")} to {hexName(content, o.to)}
          </span>
          <button className="jump" onClick={() => p.onCommand({ type: "CancelTravel", side: human, index: i })}>
            Take back
          </button>
        </div>
      ))}
      {rolling > 0 && <p className="hint">Your rolling stock carries {rolling} tons a Stage on the enemy's railroad.</p>}
      {ships.length > 0 && (
        <label className="field small">
          The rear sends first
          <select value={state.logistics!.rearFirst ?? ""} onChange={(e) => p.onCommand({ type: "SetRearLoads", side: human, ...(e.target.value ? { first: e.target.value as SupplyKind } : {}) })}>
            <option value="">a share of everything</option>
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
        </label>
      )}
      {ships.map((s) => (
        <ShipOrders key={s.id} {...p} shipId={s.id} />
      ))}
    </details>
  );
}

function ShipOrders(p: Props & { shipId: string }) {
  const { content, state, human } = p;
  const s = coastersOf(content, state).find((x) => x.id === p.shipId)!;
  const [to, setTo] = useState("");
  const [kind, setKind] = useState<"" | SupplyKind>("");
  const port = s.to ?? s.at;
  const weight = content.rules.logistics!.tons;
  const cargo = kind ? Math.floor(Math.min(s.tons / weight[kind], s.to ? Infinity : portStock(content, state, human, port, kind))) : 0;
  const cmd = { type: "OrderCoaster" as const, side: human, shipId: s.id, ...(to ? { to } : {}), ...(kind ? { load: { kind, amount: cargo } } : {}) };
  const why = to || kind ? coasterError(content, state, human, cmd) : null;
  return (
    <div className="order stacked">
      <span>
        Coastal ship {s.id} ({s.tons.toLocaleString("en-US")} t): {s.to ? `at sea for ${hexName(content, s.to)}` : `in ${hexName(content, s.at)}`}
        {s.cargo ? `, ${Math.round(s.cargo.amount)} ${s.cargo.kind} aboard` : ", empty"}
        {s.next ? `; then ${s.next.load ? `load ${s.next.load.amount} ${s.next.load.kind}` : ""}${s.next.load && s.next.to ? " and " : ""}${s.next.to ? `sail to ${hexName(content, s.next.to)}` : ""}` : s.own ? "; waits for orders" : "; plies by itself"}
      </span>
      <div className="row">
        <select aria-label={`Load ship ${s.id} with`} value={kind} onChange={(e) => setKind(e.target.value as "" | SupplyKind)}>
          <option value="">load nothing</option>
          {KINDS.map((k) => (
            <option key={k} value={k}>
              load {k}
            </option>
          ))}
        </select>
        <select aria-label={`Send ship ${s.id} to`} value={to} onChange={(e) => setTo(e.target.value)}>
          <option value="">stay</option>
          {coasterPorts(content, state, human)
            .filter((h) => h !== port)
            .map((h) => (
              <option key={h} value={h}>
                sail to {hexName(content, h)}
              </option>
            ))}
        </select>
        <button className="secondary" disabled={(!to && !kind) || why !== null} onClick={() => p.onCommand(cmd)}>
          Order
        </button>
        {s.own && (
          <button className="secondary" onClick={() => p.onCommand({ type: "OrderCoaster", side: human, shipId: s.id, auto: true })}>
            Let it ply by itself
          </button>
        )}
      </div>
      {why && <span className="hint">{why}</span>}
    </div>
  );
}
