/** The log sheet of one of the player's units, in the side panel and in the unit window. */
import type { GameContent, GameState, HexId, Unit } from "@desert/engine";
import { ammoAvailable, ammoCapacity, availableAt, fuelAvailable, fuelCapacity, raiderThirsty, unitCpa, unitCpRemaining } from "@desert/engine";
import { supplyText } from "../describe";
import { Term } from "./Term";

/** What a unit can still spend in this Stage without going beyond its allowance. */
export const freeCpOf = (content: GameContent, state: GameState, u: Unit): number => Math.max(0, Math.min(unitCpRemaining(content, state, u.id), unitCpa(content, u) - u.cpSpent));

/** `move`: the reachable hex under the pointer, null while there is none; left out where nothing can be moved. */
export function UnitFacts({ content, state, unit, move }: { content: GameContent; state: GameState; unit: Unit; move?: { hex: HexId; cost: number } | null }) {
  const mostCp = unitCpRemaining(content, state, unit.id);
  const freeCp = freeCpOf(content, state, unit);
  return (
    <>
      <dl>
        <dt>
          <Term id="cpa">CPA</Term>
        </dt>
        <dd>{unitCpa(content, unit)}</dd>
        <dt>
          <Term id="cp">CP</Term> left
        </dt>
        <dd>
          {freeCp}
          {mostCp > freeCp && (
            <>
              , or {mostCp} at the cost of <Term id="cohesion">cohesion</Term>
            </>
          )}
        </dd>
        <dt>
          <Term id="cohesion">Cohesion</Term>
        </dt>
        <dd>{unit.cohesion}</dd>
        <dt>
          <Term id="morale">Morale</Term>
        </dt>
        <dd>
          {unit.morale >= 0 ? `+${unit.morale}` : unit.morale}
          {unit.morale < unit.trainedMorale && (
            <>
              {" "}
              (<Term id="training">trains</Term> to {unit.trainedMorale >= 0 ? `+${unit.trainedMorale}` : unit.trainedMorale})
            </>
          )}
        </dd>
        {unit.log ? (
          <>
            <dt>
              <Term id="fuelFull">Fuel</Term> in tanks
            </dt>
            <dd>
              {Math.round(unit.log.fuel * 10) / 10} / {fuelCapacity(content, unit)}
            </dd>
            <dt>
              <Term id="ammoFull">Ammo</Term> carried
            </dt>
            <dd>
              {Math.round(unit.log.ammo)} / {ammoCapacity(content, unit)}
            </dd>
            <dt>
              <Term id="trucks">Own trucks</Term> carry
            </dt>
            <dd>{supplyText(unit.log.cargo)}</dd>
            <dt>
              Also in this hex (<Term id="supplyDumps">dumps</Term>, other trucks)
            </dt>
            <dd>
              {supplyText({
                ammo: availableAt(content, state, unit.side, unit.hex, "ammo") - unit.log.cargo.ammo,
                fuel: availableAt(content, state, unit.side, unit.hex, "fuel") - unit.log.cargo.fuel,
                stores: availableAt(content, state, unit.side, unit.hex, "stores") - unit.log.cargo.stores,
                water: availableAt(content, state, unit.side, unit.hex, "water") - unit.log.cargo.water,
              })}
            </dd>
          </>
        ) : unit.raider ? (
          <>
            <dt>
              <Term id="desertRaiders">Supplied</Term> until
            </dt>
            <dd>
              {unit.escort ? "with the raiders" : `Game-Turn ${unit.raiderSupplyTurn + 1}`}
              {raiderThirsty(content, state, unit) ? "; needs water this Game-Turn or is lost" : ""}
            </dd>
          </>
        ) : (
          <>
            <dt>
              <Term id="ammo">Ammo</Term> in reach
            </dt>
            <dd>{ammoAvailable(content, state, unit)}</dd>
            <dt>
              <Term id="fuel">Fuel</Term> in reach
            </dt>
            <dd>{fuelAvailable(content, state, unit)}</dd>
          </>
        )}
        {move !== undefined && (
          <>
            <dt>
              <Term id="movement">Move</Term> to {move?.hex ?? "…"}
            </dt>
            <dd>{move ? `${move.cost} CP` : "point at a hex"}</dd>
          </>
        )}
      </dl>
      <p className="flags">
        {(
          [
            unit.garrison && ["garrison", "garrison"],
            unit.holdUntilAssaulted && ["garrison", "holds until assaulted"],
            unit.pinned && ["pinned", "pinned"],
            unit.engaged && ["engaged", "engaged"],
            unit.outOfAmmo && ["ammo", "out of ammo"],
            unit.frozen && ["zoc", "frozen"],
            unit.dismounted && ["motorized", "on foot"],
            (unit.log?.dryStages ?? 0) > 0 && ["water", `no water (${unit.log!.dryStages} Stage${unit.log!.dryStages === 1 ? "" : "s"})`],
            (unit.log?.hungryTurns ?? 0) > 0 && ["stores", `no stores (${unit.log!.hungryTurns} Game-Turn${unit.log!.hungryTurns === 1 ? "" : "s"})`],
            unit.log?.halfRations && ["stores", "half rations"],
            unit.log?.noPasta && ["water", "no pasta water"],
            unit.reserve === 1 && ["reserve", "Reserve I"],
            unit.reserve === 2 && ["reserve", "Reserve II"],
            unit.releasedFrom > 0 && ["reserve", `released from Reserve ${unit.releasedFrom === 1 ? "I" : "II"}`],
            unit.held && ["heldUnits", "held"],
          ].filter(Boolean) as [string, string][]
        ).map(([id, text], k) => (
          <span key={k}>
            {k > 0 && ", "}
            <Term id={id}>{text}</Term>
          </span>
        ))}
      </p>
    </>
  );
}

/** Its sub-units and their strength. */
export function UnitStrengths({ content, unit }: { content: GameContent; unit: Unit }) {
  return (
    <table className="toe">
      <caption>
        <Term id="toeStrength">TOE strength</Term> by <Term id="combatRatings">weapon type</Term>
      </caption>
      <tbody>
        {unit.elements.map((e, i) => (
          <tr key={i}>
            <td>{content.elementTypes[e.type]?.name ?? e.type}</td>
            <td>
              {e.toe}
              {e.toe < e.max ? ` / ${e.max}` : ""}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
