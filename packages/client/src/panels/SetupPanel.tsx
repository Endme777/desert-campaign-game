/**
 * Setting up before play: the pieces the scenario leaves to the player, under
 * the area each group may go in. A piece is picked here or on the map, then
 * the map shows where it may stand and a click puts it there.
 */
import { useState } from "react";
import type { Command, GameContent, GameState, HexId, SetupPiece, Side, Supplies, Trucks } from "@desert/engine";
import { aircraft, attachError, detachError, forReorganizing, loadFraction, mapIndex, mayShareTrucks, pieceHex, setupGroup, setupHexes, setupProblems, setupSwap, setupUnits, totalTrucks } from "@desert/engine";
import { SquadronControls } from "./Squadrons";
import { hexName, squadronName, supplyText } from "../describe";
import { Term } from "./Term";

const KINDS = ["light", "medium", "heavy"] as const;
const SUPPLIES = ["ammo", "fuel", "stores", "water"] as const;
const NOTHING: Supplies = { ammo: 0, fuel: 0, stores: 0, water: 0 };
const FIELD_NAMES = { airfield: "Airfield", strip: "Landing strip", basin: "Flying boat basin", alighting: "Flying boat alighting area" } as const;

export function truckText(t: Trucks): string {
  return `${KINDS.filter((k) => t[k] > 0).map((k) => `${t[k]} ${k}`).join(", ")} trucks`;
}

/** What a piece is, in a few words. */
export function pieceName(content: GameContent, state: GameState, piece: SetupPiece): string {
  const id = piece.ids[0]!;
  switch (piece.what) {
    case "unit":
      return state.units[id]!.name;
    case "supply": {
      const s = state.supply[id]!;
      const n = piece.ids.length;
      return s.dummy ? `${n} dummy supply unit${n > 1 ? "s" : ""}` : `${n} supply unit${n > 1 ? "s" : ""}${n > 1 ? ", each" : ""} ${s.ammo} ammo, ${s.fuel} fuel`;
    }
    case "dump": {
      const x = state.logistics!.dumps.find((o) => o.id === id)!;
      return x.dummy ? "Dummy dump" : `Dump: ${supplyText(x)}`;
    }
    case "convoy": {
      const c = state.logistics!.convoys.find((x) => x.id === id)!;
      return `${truckText(c.trucks)}${SUPPLIES.some((k) => c.cargo[k] > 0) ? ` with ${supplyText(c.cargo)}` : ""}`;
    }
    case "minefield":
      return state.minefields.find((m) => m.id === id)!.dummy ? "Dummy minefield" : "Minefield";
    case "fort":
      return `Level ${state.fortLevels[id] ?? 1} fortification`;
    case "facility":
      return FIELD_NAMES[state.air!.facilities[Number(id)]!.kind as keyof typeof FIELD_NAMES];
    case "workshop":
      return "Temporary repair facility";
    case "squadron": {
      const s = state.air!.squadrons.find((o) => o.id === id)!;
      const planes = s.planes.map((p) => `${p.ready + p.unready} ${aircraft(content, p.type).name} (${p.ready} ready)`).join(", ");
      return `${squadronName(s.id)}: ${planes}${s.pilots.length > 0 ? `, rated pilots ${s.pilots.join(", ")}` : ""}`;
    }
    case "points":
      return `1 point: ${content.elementTypes[setupGroup(content, piece.group).points!.type]!.name}`;
  }
}

interface Props {
  content: GameContent;
  state: GameState;
  human: Side;
  pieces: readonly SetupPiece[];
  piece: string | null;
  /** Trucks to send when the piece is a convoy; null for all of them. */
  trucks: Trucks | null;
  onPiece(id: string | null): void;
  onTrucks(t: Trucks | null): void;
  dispatch(cmd: Command): void;
}

export function SetupPanel(p: Props) {
  const { content, state, human, pieces } = p;
  const [sure, setSure] = useState(false);
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const problems = new Map(setupProblems(content, state).map((x) => [x.piece.id, x.error]));
  const moved = (x: SetupPiece) => (x.what === "points" ? !!x.unitId : pieceHex(state, x) !== x.start || !!x.partOf);
  const before = state.pending.kind === "setup" && !!state.pending.before;
  const groups = [...new Set(pieces.map((x) => x.group))];
  return (
    <section className="panel">
      <h2 className="step-name">Set up your forces</h2>
      <p>
        <Term id="setup">Before play</Term> you may place what the scenario leaves to you. Everything already stands at a suggested place, so change as much
        or as little as you like. Pick something here or on the map, then click one of the green hexes.
      </p>
      {groups.map((g) => {
        const own = pieces.filter((x) => x.group === g);
        const isOpen = opened.has(g) || own.some((x) => x.id === p.piece || problems.has(x.id));
        return (
          <details key={g} className="setup-group" open={isOpen}>
            <summary
              onClick={(e) => {
                e.preventDefault();
                const next = new Set(opened);
                if (isOpen) next.delete(g);
                else next.add(g);
                setOpened(next);
                if (isOpen && own.some((x) => x.id === p.piece)) p.onPiece(null);
              }}
            >
              {setupGroup(content, g).label} <span className="hint">({own.length}{own.some(moved) ? ", changed" : ""})</span>
            </summary>
            {own.map((x) => (
              <div key={x.id} className={x.id === p.piece ? "setup-piece picked" : "setup-piece"}>
                <button className="link" aria-pressed={x.id === p.piece} onClick={() => {
                  setOpened(new Set(opened).add(g));
                  p.onPiece(x.id === p.piece ? null : x.id);
                }}>
                  {pieceName(content, state, x)}
                </button>
                <span className="hint">
                  {x.what === "points" ? (x.unitId ? ` with ${state.units[x.unitId]!.name}` : ` waiting at ${hexName(content, x.start)}`) : ` ${hexName(content, pieceHex(state, x))}`}
                </span>
                {problems.has(x.id) && <p className="warn">{problems.get(x.id)}</p>}
                {x.id === p.piece && <Placing {...p} piece={x} />}
              </div>
            ))}
          </details>
        );
      })}
      <Reorganize {...p} />
      <div className="row">
        <button disabled={problems.size > 0} onClick={() => p.dispatch({ type: "FinishSetup", side: human })}>
          Start the game
        </button>
        <button
          className="secondary"
          disabled={!before && !pieces.some(moved)}
          onBlur={() => setSure(false)}
          onClick={() => {
            if (sure) p.dispatch({ type: "ResetSetup", side: human });
            setSure(!sure);
          }}
        >
          {sure ? "Undo all your changes?" : "Back to the suggested places"}
        </button>
      </div>
    </section>
  );
}

/** The controls for the piece picked: a unit for points, how many trucks for a convoy, and the named places it may go to. */
function Placing(p: Omit<Props, "piece"> & { piece: SetupPiece }) {
  const { content, state, human, piece } = p;
  if (piece.what === "points") {
    const units = setupUnits(state, piece.id);
    return (
      <label className="field">
        Goes with
        <select value={piece.unitId ?? ""} onChange={(e) => p.dispatch({ type: "PlaceSetup", side: human, pieceId: piece.id, unitId: e.target.value || null })}>
          <option value="">no unit: a replacement at {hexName(content, piece.start)}</option>
          {units.map((u) => (
            <option key={u.id} value={u.id}>
              {u.name}, {hexName(content, u.hex)}
            </option>
          ))}
        </select>
      </label>
    );
  }
  const hexes = setupHexes(content, state, piece.id);
  const places = mapIndex(content).places;
  const facilities = piece.what === "squadron";
  const named: HexId[] = [...hexes].filter((h) => facilities || places.has(h)).sort((a, b) => hexName(content, a).localeCompare(hexName(content, b)));
  const convoy = piece.what === "convoy" ? state.logistics!.convoys.find((c) => c.id === piece.id)! : null;
  const send = p.trucks ?? convoy?.trucks;
  return (
    <>
      {facilities && <SquadronControls content={content} state={state} human={human} hex={pieceHex(state, piece)} onCommand={p.dispatch} />}
      {convoy && send && (
        <div className="row">
          <span className="hint">Send</span>
          {KINDS.filter((k) => convoy.trucks[k] > 0).map((k) => (
            <label key={k} className="field">
              <input
                type="number"
                min={0}
                max={convoy.trucks[k]}
                value={send[k]}
                onChange={(e) => p.onTrucks({ ...send, [k]: Math.max(0, Math.min(convoy.trucks[k], Math.floor(Number(e.target.value) || 0))) })}
              />
              {k}
            </label>
          ))}
        </div>
      )}
      {convoy && <Load key={JSON.stringify(convoy)} {...p} convoy={convoy} />}
      {piece.what === "dump" && <Share key={JSON.stringify(state.logistics!.dumps)} {...p} piece={piece} />}
      {hexes.size === 0 && <p className="hint">There is nowhere else it may go now.</p>}
      {named.length > 0 && (
        <label className="field">
          {facilities ? "Air facility" : "Or a named place"}
          <select value="" disabled={!!send && totalTrucks(send) === 0} onChange={(e) => p.dispatch(placeCommand(human, piece.id, e.target.value, p.trucks))}>
            <option value="">choose</option>
            {named.map((h) => {
              const f = facilities ? (state.air!.facilities.find((x) => x.hex === h) ?? null) : null;
              const here = f ? state.air!.squadrons.filter((s) => s.hex === h).length : 0;
              return (
                <option key={h} value={h}>
                  {hexName(content, h)}
                  {f ? (here >= f.level ? ", full: changes places" : `, room for ${f.level - here}`) : ""}
                  {setupSwap(content, state, piece.id, h) ? `, changes places with: ${pieceName(content, state, setupSwap(content, state, piece.id, h)!)}` : ""}
                </option>
              );
            })}
          </select>
        </label>
      )}
    </>
  );
}

function Amounts(p: { values: Supplies; max?: Supplies; onChange(v: Supplies): void }) {
  return (
    <>
      {SUPPLIES.map((k) => (
        <label key={k} className="field">
          <input
            type="number"
            min={0}
            max={p.max?.[k]}
            value={p.values[k]}
            onChange={(e) => p.onChange({ ...p.values, [k]: Math.max(0, Math.min(p.max?.[k] ?? Infinity, Math.floor(Number(e.target.value) || 0))) })}
          />
          {k}
        </label>
      ))}
    </>
  );
}

/** What the trucks carry when play begins (59.45). */
function Load(p: Pick<Props, "content" | "human" | "dispatch"> & { convoy: { readonly id: string; readonly trucks: Trucks; readonly cargo: Supplies } }) {
  const { content, convoy } = p;
  const [cargo, setCargo] = useState<Supplies>(convoy.cargo);
  const full = loadFraction(content, convoy.trucks, cargo);
  return (
    <div className="row">
      <span className="hint">Loaded with</span>
      <Amounts values={cargo} onChange={setCargo} />
      <button
        className="secondary"
        disabled={full > 1 || SUPPLIES.every((k) => cargo[k] === convoy.cargo[k])}
        onClick={() => p.dispatch({ type: "LoadSetup", side: p.human, pieceId: convoy.id, cargo })}
      >
        Load, {Math.round(full * 100)}% full
      </button>
    </div>
  );
}

/** Supplies moved to another dump of the group. */
function Share(p: Pick<Props, "content" | "state" | "human" | "pieces" | "dispatch"> & { piece: SetupPiece }) {
  const { content, state, piece } = p;
  const [to, setTo] = useState("");
  const [what, setWhat] = useState<Supplies>(NOTHING);
  const dump = (id: string) => state.logistics!.dumps.find((x) => x.id === id)!;
  const own = dump(piece.id);
  const others = p.pieces.filter((x) => x.group === piece.group && x.what === "dump" && x.id !== piece.id && !dump(x.id).dummy);
  if (!setupGroup(content, piece.group).share || own.dummy || others.length === 0) return null;
  return (
    <div className="row">
      <span className="hint">Give</span>
      <Amounts values={what} max={own} onChange={setWhat} />
      <label className="field">
        to the dump at
        <select value={to} onChange={(e) => setTo(e.target.value)}>
          <option value="">choose</option>
          {others.map((x) => (
            <option key={x.id} value={x.id}>
              {hexName(content, dump(x.id).hex)}: {supplyText(dump(x.id))}
            </option>
          ))}
        </select>
      </label>
      <button className="secondary" disabled={!to || SUPPLIES.every((k) => what[k] === 0)} onClick={() => p.dispatch({ type: "ShareSetup", side: p.human, from: piece.id, to, supplies: what })}>
        Move supplies
      </button>
    </div>
  );
}

/** Units in one hex may be put together and take each other's trucks as their owner likes before play (39.2, 59.42). */
function Reorganize(p: Props) {
  const { content, state, human } = p;
  const [chosen, setChosen] = useState("");
  const [to, setTo] = useState("");
  const [trucks, setTrucks] = useState<Trucks>({ light: 0, medium: 0, heavy: 0 });
  const own = Object.values(state.units).filter((u) => u.side === human);
  const together = own.filter((u) => u.members.length > 0 || own.some((o) => o !== u && (o.hex === u.hex || (totalTrucks(u.trucks) > 0 && mayShareTrucks(content, u, o))))).sort((a, b) => hexName(content, a.hex).localeCompare(hexName(content, b.hex)) || a.name.localeCompare(b.name));
  if (together.length === 0) return null;
  const unit = state.units[chosen];
  const mates = unit ? own.filter((u) => u !== unit && u.hex === unit.hex) : [];
  const now = forReorganizing(state);
  const takers = unit ? own.filter((u) => u !== unit && mayShareTrucks(content, unit, u)) : [];
  const receiver = takers.find((u) => u.id === to) ?? takers[0];
  return (
    <details className="setup-group">
      <summary>Units in one hex: put them together, split them, share their trucks</summary>
      <label className="field">
        Unit
        <select value={unit ? chosen : ""} onChange={(e) => (setChosen(e.target.value), setTo(""), setTrucks({ light: 0, medium: 0, heavy: 0 }))}>
          <option value="">choose</option>
          {together.map((u) => (
            <option key={u.id} value={u.id}>
              {hexName(content, u.hex)}: {u.name}
            </option>
          ))}
        </select>
      </label>
      {unit?.members.filter((m) => !detachError(content, now, human, unit.id, m.id)).map((m) => (
        <div className="row" key={m.id}>
          <button className="secondary" onClick={() => p.dispatch({ type: "Detach", side: human, unitId: unit.id, memberId: m.id })}>
            Split off {m.name}
          </button>
        </div>
      ))}
      {unit && mates.filter((u) => !attachError(content, now, human, unit.id, u.id)).map((u) => (
        <div className="row" key={u.id}>
          <button className="secondary" onClick={() => (p.dispatch({ type: "Attach", side: human, unitId: unit.id, parentId: u.id }), setChosen(u.id))}>
            Put it into {u.name}
          </button>
        </div>
      ))}
      {unit && receiver && totalTrucks(unit.trucks) > 0 && (
        <div className="row">
          <span className="hint">Give</span>
          {KINDS.filter((k) => unit.trucks[k] > 0).map((k) => (
            <label key={k} className="field">
              <input type="number" min={0} max={unit.trucks[k]} value={trucks[k]} onChange={(e) => setTrucks({ ...trucks, [k]: Math.max(0, Math.min(unit.trucks[k], Math.floor(Number(e.target.value) || 0))) })} />
              {k}
            </label>
          ))}
          <label className="field">
            trucks to
            <select value={receiver.id} onChange={(e) => setTo(e.target.value)}>
              {takers.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}{u.hex === unit.hex ? "" : `, ${hexName(content, u.hex)}`}
                </option>
              ))}
            </select>
          </label>
          <button
            className="secondary"
            disabled={totalTrucks(trucks) === 0}
            onClick={() => {
              p.dispatch({ type: "TrucksSetup", side: human, from: unit.id, to: receiver.id, trucks });
              setTrucks({ light: 0, medium: 0, heavy: 0 });
            }}
          >
            Move trucks
          </button>
        </div>
      )}
    </details>
  );
}

export function placeCommand(side: Side, pieceId: string, hex: HexId, trucks: Trucks | null): Command {
  return { type: "PlaceSetup", side, pieceId, hex, ...(trucks ? { trucks } : {}) };
}
