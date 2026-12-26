import { useState } from "react";
import type { Command, GameContent, GameState, HexId, IntelReport, ProjectKind, Side, Unit, WeatherKind, Works } from "@desert/engine";
import { reportOf,
  isMapHex,
  raiseSquadronError,
  axialToHex,
  constructionError,
  moveSquadronError,
  transferError,
  DIRECTIONS,
  edgeKey,
  fortLevel,
  hexDistance,
  hexToAxial,
  hiddenRaider,
  linkAt,
  mapIndex,
  repairFacilities,
  weatherAt,
  knownDry,
  wellAt,
  antiTankTargets,
  HQ_POINTS,
  rebuildTargets,
} from "@desert/engine";
import { ReplacementOrder } from "./ReplacementOrder";
import { PrisonerCamp } from "./PrisonerCamp";
import { MaltaFields } from "./MaltaFields";
import { ComingSupply, DestroySupply, FirstLineTrucks, Motorization, SupplyOrders } from "./SupplyOrders";
import { SquadronControls } from "./Squadrons";
import { Term, TermText } from "./Term";
import { OffMapFromHere } from "./OffMap";
import { TravelFromHere } from "./Transport";
import { UnitFacts, UnitStrengths } from "./UnitSheet";
import { hexName, SIDE_NAMES, SIZE_NAMES, supplyText, squadronName, vehicleName } from "../describe";
import { count, things } from "../plurals";

const WEATHER_HERE: Record<WeatherKind, string> = {
  normal: "Normal weather",
  hot: "Hot weather: breakdown one column worse",
  sandstorm: "Sandstorm: movement costs doubled",
  rainstorm: "Rainstorm: roads count as tracks, wadis and rivers flooded",
};

/** What we know of an enemy unit: nothing but its designation until a patrol or a plane reports. */
export function intelText(r: IntelReport | undefined): string {
  if (!r) return "strength unknown";
  return `scouting report, Game-Turn ${r.turn} Stage ${r.stage}: ${r.kind}${r.motorized ? ", motorized" : ""}, about ${r.toe} TOE`;
}

/** Compass names in the order of DIRECTIONS. */
const DIRECTION_NAMES = ["E", "SE", "SW", "W", "NW", "NE"] as const;

interface HexFeature {
  /** Guide page (or alias) for the hover text. */
  readonly term: string;
  readonly name: string;
  readonly detail?: string;
}

/** Roads, railroads and hexside features on the edges of one hex. */
export function hexFeatures(content: GameContent, id: HexId, works?: Works): HexFeature[] {
  const idx = mapIndex(content);
  const a = hexToAxial(id);
  const links = { road: [] as string[], track: [] as string[], rail: [] as string[], unfinished: [] as string[] };
  const sides = new Map<string, { dirs: string[]; high: number; low: number }>();
  DIRECTIONS.forEach((d, i) => {
    let other: HexId;
    try {
      other = axialToHex({ q: a.q + d.q, r: a.r + d.r });
    } catch {
      return; // off the map
    }
    const key = edgeKey(id, other);
    const dir = DIRECTION_NAMES[i]!;
    const link = linkAt(content, works, id, other);
    if (idx.unfinished.roads.has(key) && !link?.road) links.unfinished.push(dir);
    if (link?.road) links.road.push(dir);
    if (link?.track && !link.road && !idx.unfinished.roads.has(key)) links.track.push(dir);
    if (link?.rail) links.rail.push(dir);
    const side = idx.sides.get(key);
    if (side) {
      const s = sides.get(side.type) ?? { dirs: [], high: 0, low: 0 };
      s.dirs.push(dir);
      if (side.low === id) s.low++;
      else if (side.low) s.high++;
      sides.set(side.type, s);
    }
  });
  const out: HexFeature[] = [];
  if (links.road.length) out.push({ term: "road", name: "Road", detail: links.road.join(", ") });
  if (links.unfinished.length) out.push({ term: "track", name: "Unfinished road (a track until it is built)", detail: links.unfinished.join(", ") });
  if (links.track.length) out.push({ term: "track", name: "Track", detail: links.track.join(", ") });
  if (links.rail.length) out.push({ term: "railroad", name: "Railroad", detail: links.rail.join(", ") });
  if (works?.roadsCut?.includes(id)) out.push({ term: "road", name: "Road", detail: "destroyed; it counts as a track" });
  if (works?.railsCut?.includes(id)) out.push({ term: "railroad", name: "Railroad", detail: "destroyed" });
  for (const [type, s] of sides) {
    // Slopes and escarpments have a low and a high side; say which this hex is.
    const level = s.low && s.high ? "partly low side" : s.low ? "low side" : s.high ? "high side" : "";
    out.push({ term: "hexsides", name: content.hexsideTypes[type]?.name ?? type, detail: [s.dirs.join(", "), level].filter(Boolean).join("; ") });
  }
  const place = idx.places.get(id);
  if (place?.majorCity) out.push({ term: "fortification", name: "Major city", detail: place.fortification ? `fortification level ${place.fortification}` : undefined });
  else if (place?.fortification) out.push({ term: "fortification", name: "Fortification", detail: `level ${place.fortification}` });
  if (place?.port) out.push({ term: "ports", name: "Port" });
  return out;
}

export function UnitPanel(props: {
  content: GameContent;
  state: GameState;
  human: Side;
  selectedUnit: string | null;
  /** The selected tile, or the hovered hex when no tile is selected. */
  infoHex: HexId | null;
  /** True when a tile is selected: the panel stays on it until it is released. */
  tileSelected: boolean;
  /** True when the selected unit can move now: the panel then always keeps a row for the cost. */
  canMove: boolean;
  /** The reachable hex under the pointer and what moving there costs. */
  moveTarget: { hex: HexId; cost: number } | null;
  onSelectUnit(id: string): void;
  /** Opens the window with the unit's sheet and orders. */
  onManage(id: string): void;
  onCommand(cmd: Command): void;
}) {
  const { content, state, human, selectedUnit, infoHex, tileSelected, canMove, moveTarget } = props;
  const unit = selectedUnit ? state.units[selectedUnit] : undefined;
  const hex = infoHex ? mapIndex(content).hexes.get(infoHex) : undefined;
  const hereUnits = infoHex ? Object.values(state.units).filter((u) => u.hex === infoHex && !hiddenRaider(u, human)) : [];
  const hereSupply = infoHex ? Object.values(state.supply).filter((s) => s.hex === infoHex) : [];
  const facility = infoHex ? repairFacilities(content, state).find((f) => f.hex === infoHex) : undefined;
  const mine = infoHex ? state.minefields.find((m) => m.hex === infoHex) : undefined;
  // Attaching and detaching happen in your own movement (19.4); the engine checks the limits.
  const canReorganize = !!content.rules.organization && state.pending.kind === "movement" && state.pending.side === human;
  // Reserve Designation: the first movement segment, before any of your units has moved (18.12).
  const canDesignate =
    state.pending.kind === "movement" &&
    state.pending.side === human &&
    state.clock.segment === 1 &&
    !Object.values(state.units).some((u) => u.side === human && u.movedThisSegment);

  return (
    <>
      <section className="panel">
        <h2>Selected unit</h2>
        {unit ? (
          <>
            <p>
              <strong>{unit.name}</strong> · <Term id="unitSize">{SIZE_NAMES[unit.size]}</Term> · {unit.hex}
            </p>
            <UnitFacts content={content} state={state} unit={unit} move={canMove ? moveTarget : undefined} />
            {unit.side === human && (
              <button className="secondary" onClick={() => props.onManage(unit.id)}>
                Manage this unit
              </button>
            )}
            <UnitStrengths content={content} unit={unit} />
            {unit.side === human && <Motorization content={content} state={state} human={human} unit={unit} onCommand={props.onCommand} />}
            {unit.side === human && <FirstLineTrucks key={unit.id} content={content} state={state} human={human} unit={unit} onCommand={props.onCommand} />}
          </>
        ) : (
          <>
          <p className="hint">
            Click one of your units to see its log sheet and where it can go, then click a highlighted hex to move. Double-click it to manage it. "Your forces" at the top lists them all.
          </p>
          <Motorization content={content} state={state} human={human} onCommand={props.onCommand} />
          <ComingSupply content={content} state={state} human={human} />
          </>
        )}
      </section>
      <section className="panel hex-panel" data-teach="hex">
        <h2>{tileSelected ? "Selected tile" : "Hex"} {infoHex ?? ""}</h2>
        {hex ? (
          <>
            <p>
              {hex.place ? <strong>{hex.place.name}. </strong> : null}
              <Term id={`terrain.${hex.terrain.id}`}>{hex.terrain.name}</Term>
              {state.control[infoHex!] ? ` · held by ${SIDE_NAMES[state.control[infoHex!]!]}` : ""}
            </p>
            {weatherAt(content, state.weather, infoHex!) !== "normal" && (
              <p>
                <Term id="weather">{WEATHER_HERE[weatherAt(content, state.weather, infoHex!)]}</Term>
              </p>
            )}
            {hexFeatures(content, infoHex!, state.works).map((f) => (
              <p key={f.name}>
                <Term id={f.term}>{f.name}</Term>
                {f.detail ? ` (${f.detail})` : ""}
              </p>
            ))}
            {hereUnits.map((u) => (
              <p key={u.id}>
                {u.side === human ? (
                  <button className="link" onClick={() => props.onSelectUnit(u.id)} onDoubleClick={() => props.onManage(u.id)}>
                    {u.name}
                  </button>
                ) : (
                  <>
                    <span className="enemy">{u.name}</span>
                    <span className="hint">
                      {" · "}
                      <TermText text={intelText(reportOf(state, human, u))} />
                    </span>
                  </>
                )}
              </p>
            ))}
            {hereSupply.map((s) => (
              <SupplyOrders key={s.id} content={content} state={state} human={human} supply={s} onCommand={props.onCommand} />
            ))}
            {hereSupply.some((s) => s.side === human) && <DestroySupply content={content} state={state} human={human} hex={infoHex!} onCommand={props.onCommand} />}
            {(state.logistics?.dumps ?? [])
              .filter((x) => x.hex === infoHex)
              .map((x) => (
                <p key={x.id} className="hint">
                  <Term id="supplyDumps">{x.side === human ? "Supply dump" : "Enemy supply dump"}</Term>
                  {x.side === human ? `: ${x.dummy ? "dummy" : supplyText(x)}${x.loose ? ", lying loose: build a dump here to store more" : ""}` : " (contents unknown)"}
                </p>
              ))}
            {(state.logistics?.convoys ?? [])
              .filter((c) => c.hex === infoHex)
              .map((c) => (
                <p key={c.id} className="hint">
                  <Term id="truckConvoy">{c.side === human ? "Truck convoy" : "Enemy truck convoy"}</Term>: {c.trucks.light + c.trucks.medium + c.trucks.heavy} Truck Points
                  {c.side === human ? `, carrying ${supplyText(c.cargo)}` : ""}
                </p>
              ))}
            {state.logistics && infoHex && wellAt(content, infoHex) && (
              <p className="hint">
                <Term id="water">Well</Term>: {wellAt(content, infoHex) === "unlimited" ? "water without limit" : knownDry(state, human, infoHex) ? "dry until the next rain" : "draw by die roll"}
                {(state.logistics.poisoned ?? []).some((x) => x.hex === infoHex && (x.side === human || x.revealed)) ? " (poisoned)" : ""}
              </p>
            )}
            {(state.air?.facilities ?? [])
              .filter((f) => f.hex === infoHex)
              .map((f) => (
                <p key={f.kind} className="hint">
                  <Term id="airFacilities">{f.kind === "airfield" ? "Airfield" : f.kind === "strip" ? "Air landing strip" : f.kind === "basin" ? "Flying boat basin" : "Flying boat alighting area"}</Term>, level {f.level} of {f.max}
                </p>
              ))}
            {(state.air?.squadrons ?? [])
              .filter((s) => s.hex === infoHex)
              .map((s) => (
                <p key={s.id} className="hint">
                  <Term id="aircraft">{s.side === human ? `Squadron ${squadronName(s.id)}` : "Enemy squadron"}</Term>
                  {s.side === human
                    ? `: ${s.planes.map((x) => `${x.ready}/${x.ready + x.unready} ${content.rules.air?.aircraft[x.type]?.name ?? x.type}`).join(", ")} ready${pilotText(state, s.pilots)}`
                    : ""}
                </p>
              ))}
            {state.air && canDesignate && (
              <SquadronRepair content={content} state={state} human={human} hex={infoHex!} onCommand={props.onCommand} />
            )}
            {state.air && (state.pending.kind === "movement" || state.pending.kind === "setup" || state.pending.kind === "airMissions") && state.pending.side === human && (
              <SquadronControls content={content} state={state} human={human} hex={infoHex!} onCommand={props.onCommand} />
            )}
            {state.pending.kind === "movement" && state.pending.side === human && (
              <>
                <OffMapFromHere key={`off-${infoHex}`} content={content} state={state} human={human} hex={infoHex!} onCommand={props.onCommand} />
                <TravelFromHere key={infoHex} content={content} state={state} human={human} hex={infoHex!} onCommand={props.onCommand} />
              </>
            )}
            {(state.logistics?.pipelines ?? []).some((x) => x.hex === infoHex) && (
              <p className="hint">
                <Term id="water">Water pipeline</Term>
              </p>
            )}
            {fortLevel(content, state, infoHex!) > 0 && !hex.place?.majorCity && (
              <p>
                <Term id="fortification">Fortification</Term> level {fortLevel(content, state, infoHex!)}
              </p>
            )}
            {hex.place?.majorCity && fortLevel(content, state, infoHex!) !== (hex.place.fortification ?? 0) && (
              <p className="hint">City defences reduced to level {fortLevel(content, state, infoHex!)}</p>
            )}
            {mine && (
              <p>
                <Term id="minefields">{mine.side === human ? (mine.dummy ? "Your dummy minefield" : "Your minefield") : mine.revealed && mine.dummy ? "Enemy dummy minefield" : "Enemy minefield"}</Term>
              </p>
            )}
            {Object.entries(state.intel[human] ?? {})
              .filter(([id, r]) => id.startsWith("dummy:") && r.hex === infoHex)
              .map(([id, r]) => (
                <p key={id}>
                  <span className="enemy">Tank battalion</span>
                  <span className="hint">
                    {" · "}
                    <TermText text={intelText(r)} />
                  </span>
                </p>
              ))}
            {state.dummyTanks
              .filter((t) => t.hex === infoHex && t.side === human)
              .map((t) => (
                <p key={t.id} className="hint">
                  <Term id="dummyTanks">Your dummy tank battalion</Term>
                </p>
              ))}
            {state.ships
              .filter((s) => s.at === infoHex || (s.at === "port" && infoHex === content.scenario.fleetPort))
              .map((s) => (
                <p key={s.id}>
                  <Term id="fleet">Warship</Term> {s.name} ({s.kind}, guns {s.gun}{s.gun < s.faceGun ? ` of ${s.faceGun}` : ""}, AA {s.aa}){s.sailing ? ", on its way in" : ""}
                </p>
              ))}
            {state.prisoners
              .filter((p) => p.hex === infoHex)
              .map((p) => (
                <div key={p.id}>
                  <p className="hint">
                    <Term id="prisoners">{p.captor === null ? "Escaped prisoners" : "Prisoner camp"}</Term>
                    {p.captor === human || (p.captor === null && p.side === human) ? `: ${count(p.points, "point")}` : ""}
                    {p.captor !== null ? ` held by the ${SIDE_NAMES[p.captor]}` : ` (${SIDE_NAMES[p.side]})`}
                  </p>
                  {p.captor === human && tileSelected && <PrisonerCamp content={content} state={state} human={human} group={p} onCommand={props.onCommand} />}
                </div>
              ))}
            {state.projects
              .filter((p) => p.hex === infoHex && p.side === human)
              .map((p) => (
                <p key={p.id} className="hint">
                  Building a {p.kind === "dummyMinefield" ? "dummy minefield" : p.kind}: {p.stages} of {count(p.needed, "Stage")} done
                </p>
              ))}
            {facility && (
              <p>
                <Term id="repair">{facility.kind === "major" ? "Major repair facility" : "Temporary repair facility"}</Term>
              </p>
            )}
            {state.brokenDown
              .filter((w) => w.hex === infoHex)
              .map((w) => (
                <p key={w.id} className="hint">
                  <Term id={w.destroyed ? "repair" : "breakdown"}>{w.abandoned ? "Left in the salt marsh" : w.destroyed ? "Destroyed" : "Broken down"}</Term>: {things(w.toe, vehicleName(content, w.type))}
                  {w.side !== w.origin ? ` (captured by the ${SIDE_NAMES[w.side]})` : w.side !== human ? " (enemy)" : ""}
                </p>
              ))}
            {(state.logistics?.landed ?? [])
              .filter((x) => x.hex === infoHex && x.side === human)
              .map((x, i) => (
                <p key={`landed|${i}`} className="hint">
                  <Term id="airTransport">Flown in</Term>, to be handed out next Stage: {x.ammo} ammunition, {x.fuel} fuel, {x.stores} stores, {x.water} water
                </p>
              ))}
            {state.replacements
              .filter((r) => r.hex === infoHex)
              .map((r) => (
                <p key={r.id} className="hint">
                  <Term id="replacements">Replacements</Term>: {things(r.toe, vehicleName(content, r.type))}
                  {r.side === human && r.trainingLeft > 0 ? `, ${count(r.trainingLeft, "Stage")} of training left` : ""}
                  {r.side === human && r.unitId ? ` for ${state.units[r.unitId]?.name ?? r.unitId}` : r.side !== human ? " (enemy)" : ""}
                  {r.side === human && (state.pending.kind === "movement" || state.pending.kind === "convoys") && state.pending.side === human && (
                    <ReplacementOrder key={`${r.id}|${r.order}|${r.ride}`} content={content} state={state} points={r} human={human} onCommand={props.onCommand} />
                  )}
                  {r.addOn ? " as guns of its own" : r.upgrade && r.side === human ? " to upgrade it" : ""}
                  {canReorganize && r.side === human &&
                    rebuildTargets(content, state, human, r.id).map(({ unit, of }) => (
                      <button
                        key={`rebuild|${unit.id}`}
                        className="secondary"
                        title={of > 0 ? `Uses ${HQ_POINTS} points for each strength point. The headquarters comes back here, and the units it had that stand on their own belong to it again.` : "The unit comes back here, with these points."}
                        onClick={() => props.onCommand({ type: "RebuildUnit", side: human, unitId: unit.id, replacementsId: r.id })}
                      >
                        <Term id="rebuilding">Rebuild</Term> {unit.name}
                      </button>
                    ))}
                  {canReorganize && r.side === human && !r.addOn && content.elementTypes[r.type]?.kind === "antitank" &&
                    antiTankTargets(content, state, human, r.id)
                      .sort((a, b) => hexDistance(state.units[a.unitId]!.hex, r.hex) - hexDistance(state.units[b.unitId]!.hex, r.hex))
                      .slice(0, 4)
                      .map((t) => {
                        const u = state.units[t.unitId]!;
                        const who = t.memberId ? (u.members.find((m) => m.id === t.memberId)?.name ?? t.memberId) : u.name;
                        return (
                          <button
                            key={`${t.unitId}|${t.memberId ?? ""}`}
                            className="secondary"
                            title={`Send up to ${t.room} points to ${who} as anti-tank guns of its own`}
                            onClick={() => props.onCommand({ type: "AddAntiTank", side: human, replacementsId: r.id, unitId: t.unitId, ...(t.memberId ? { memberId: t.memberId } : {}) })}
                          >
                            <Term id="antiTankAddOn">Guns</Term> for {who}
                          </button>
                        );
                      })}
                </p>
              ))}
            {tileSelected && <p className="hint">Click the tile again to release it.</p>}
          </>
        ) : (
          <p className="hint">Point at a hex to see it here, or click a tile to keep it here.</p>
        )}
      </section>
      {state.air && <OffMapBases content={content} state={state} human={human} onCommand={props.onCommand} />}
    </>
  );
}

/** A squadron's pilots: their ratings, or with home-made aces (40.18) the kills of each pilot who has any. */
function pilotText(state: GameState, pilots: readonly number[]): string {
  if (pilots.length === 0) return "";
  return state.optional?.aces ? `; pilots with kills: ${pilots.join(", ")}` : `; pilots ${pilots.join(", ")}`;
}

/** Your squadrons at bases off the map (Malta, Italy/Sicily, Crete), which cannot be pointed at on the map. */
function OffMapBases(p: { content: GameContent; state: GameState; human: Side; onCommand(cmd: Command): void }) {
  const { content, state, human } = p;
  // A new ground unit can come in at an empty base (34.82).
  const nextUnit = (b: HexId) => ["italian", "german", "commonwealth"].some((n) => !raiseSquadronError(content, state, human, n, b));
  const rear = new Set((content.scenario.air?.facilities ?? []).filter((f) => f.rear && f.side === human && !isMapHex(f.hex)).map((f) => f.hex));
  const used = new Set(state.air!.squadrons.filter((s) => s.side === human && !isMapHex(s.hex)).map((s) => s.hex));
  const bases = [...new Set([...rear, ...used])].filter((b) => used.has(b) || nextUnit(b)).sort();
  if (bases.length === 0) return null;
  const moving = state.pending.kind === "movement" && state.pending.side === human;
  const managing = moving || ((state.pending.kind === "airMissions" || state.pending.kind === "setup") && state.pending.side === human);
  return (
    <section className="panel">
      <h3>
        <Term id="airFacilities">Bases off the map</Term>
      </h3>
      {bases.map((b) => (
        <div key={b}>
          <strong>{hexName(content, b)}</strong>
          {state.air!.squadrons
            .filter((s) => s.side === human && s.hex === b)
            .map((s) => (
              <p key={s.id} className="hint">
                Squadron {squadronName(s.id)}: {s.planes.map((x) => `${x.ready}/${x.ready + x.unready} ${content.rules.air?.aircraft[x.type]?.name ?? x.type}`).join(", ")} ready
                {pilotText(state, s.pilots)}
              </p>
            ))}
          <MaltaFields content={content} state={state} human={human} hex={b} onCommand={p.onCommand} />
          {managing && <SquadronControls content={content} state={state} human={human} hex={b} onCommand={p.onCommand} />}
          {moving && <TravelFromHere key={b} content={content} state={state} human={human} hex={b} onCommand={p.onCommand} />}
        </div>
      ))}
    </section>
  );
}

const AIR_WORK_LABELS = { airfield: "airfield", strip: "air landing strip", basin: "flying boat basin", alighting: "flying boat alighting area", airRepair: "repair a facility level" } as const;

/** A squadron's ground support unit rebuilding a level of its base, or (Commonwealth) building, in the Construction Segment (24.72). */
function SquadronRepair(p: { content: GameContent; state: GameState; human: Side; hex: HexId; onCommand(cmd: Command): void }) {
  const { content, state, human } = p;
  const options = (state.air?.squadrons ?? [])
    .filter((s) => s.side === human && s.hex === p.hex)
    .flatMap((s) => (Object.keys(AIR_WORK_LABELS) as (keyof typeof AIR_WORK_LABELS)[]).filter((k) => !constructionError(content, state, human, k, [], s.id)).map((k) => ({ s, k })));
  if (options.length === 0) return null;
  return (
    <div className="row">
      {options.map(({ s, k }) => (
        <button key={`${s.id}-${k}`} className="secondary" onClick={() => p.onCommand({ type: "StartConstruction", side: human, kind: k, units: [], squadronId: s.id })}>
          {squadronName(s.id)}: {AIR_WORK_LABELS[k]}
        </button>
      ))}
    </div>
  );
}
