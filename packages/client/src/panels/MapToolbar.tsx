/** Buttons over the map: which colour view is on, its legend, and the switches for everything visual. */
import { useState } from "react";
import type { DiceThrow, Side } from "@desert/engine";
import type { MapViewId, ViewData } from "../map/views";
import { MAP_VIEWS, TONES } from "../map/views";
import type { Visuals } from "../visuals";
import { VISUAL_GROUPS } from "../visuals";
import { DiceMark } from "./DiceMark";

const css = (n: number) => `#${n.toString(16).padStart(6, "0")}`;

/** All the switches; used over the map and wherever the game's options live. */
export function VisualSwitches({ visuals, onChange }: { visuals: Visuals; onChange(v: Visuals): void }) {
  const all = (on: boolean) => onChange({ ...visuals, ...Object.fromEntries(VISUAL_GROUPS.flatMap((g) => g.items.map((i) => [i.id, on]))) });
  return (
    <div className="switches">
      {VISUAL_GROUPS.map((g) => (
        <fieldset key={g.name}>
          <legend>{g.name}</legend>
          {g.items.map((i) => (
            <div key={i.id}>
              <label className="check">
                <input type="checkbox" checked={visuals[i.id]} onChange={(e) => onChange({ ...visuals, [i.id]: e.target.checked })} />
                <span>
                  {i.label}
                  <small>{i.hint}</small>
                </span>
              </label>
              {i.volume && visuals[i.id] && (
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  aria-label={`${i.label}: volume`}
                  value={visuals[i.volume]}
                  onChange={(e) => onChange({ ...visuals, [i.volume!]: Number(e.target.value) })}
                />
              )}
            </div>
          ))}
        </fieldset>
      ))}
      <div className="row">
        <button className="secondary" onClick={() => all(true)}>
          All on
        </button>
        <button className="secondary" onClick={() => all(false)}>
          All off
        </button>
      </div>
      <details className="options credits">
        <summary>Where the sounds and lands come from</summary>
        <p className="hint">All recordings are CC0 (public domain) from OpenGameArt.org.</p>
        <p className="hint">Music: "Desert theme" by yd, "Caught in the Desert Plains" by Tozan, "Some Militaristic Tune" by Spring Spring.</p>
        <p className="hint">
          Effects: "Battle at sea" by Thimras, "Explosion somewhere far" by pauliuw, "Chunky Explosion" by Joth, "Propeller (Cartoon) Loop" by Mish7913, "racing car engine sound loops" by domasx2, "AMB Rain Loop
          1" by Kresiek The Furry, "wind1" by Luke.RUSTLTD.
        </p>
        <p className="hint">Lands around the map: made with Natural Earth (public domain), naturalearthdata.com.</p>
      </details>
    </div>
  );
}

export function MapToolbar(props: { view: MapViewId; data: ViewData | null; onView(v: MapViewId): void; visuals: Visuals; onVisuals(v: Visuals): void; weather: string | null; weatherRolls?: readonly DiceThrow[]; human: Side }) {
  const [open, setOpen] = useState(false);
  const { data } = props;
  return (
    <>
      <div className="map-bar" role="toolbar" aria-label="Map views">
        {MAP_VIEWS.map((v) => (
          <button key={v.id} data-teach={`view-${v.id}`} className={v.id === props.view ? "on" : ""} aria-pressed={v.id === props.view} onClick={() => props.onView(v.id)}>
            {v.label}
          </button>
        ))}
        <button className={open ? "on look" : "look"} aria-expanded={open} onClick={() => setOpen(!open)}>
          Look and sound
        </button>
      </div>
      {open && (
        <div className="map-look">
          <VisualSwitches visuals={props.visuals} onChange={props.onVisuals} />
        </div>
      )}
      {(data || props.weather) && (
        <div className="map-legend">
          {data?.legend.map((l) => (
            <div key={l.text}>
              <i style={{ background: css(TONES[l.tone]) }} /> {l.text}
            </div>
          ))}
          {data?.note && <div>{data.note}</div>}
          {props.weather && (
            <div className="weather">
              {props.weather}
              <DiceMark rolls={props.weatherRolls} human={props.human} />
            </div>
          )}
        </div>
      )}
    </>
  );
}
