/** The coach of the tutorial: a band under the map that says what to do next, and rings what it speaks about. */
import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import type { HexId } from "@desert/engine";
import type { Scene, Step } from "../tutorial";
import { advance, wordOf } from "../tutorial";
import { Term } from "./Term";

export interface CoachState {
  readonly at: number;
  readonly of: number;
  readonly title: string;
  readonly text: string;
  readonly hexes: readonly HexId[];
  readonly parts: readonly string[];
  /** A part to bring into view. */
  readonly look: string | null;
  /** The map has to be in view: a large window waits. */
  readonly needsMap: boolean;
  /** The step ends with a button, not with something done in the game. */
  readonly byButton: boolean;
  /** Something came in between; the step goes on after it. */
  readonly aside: boolean;
  next(): void;
}

const NONE: readonly never[] = [];

/** Follows the game through the steps of a tutorial; null outside one. */
export function useCoach(steps: readonly Step[], scene: Scene | null): CoachState | null {
  const [reached, setReached] = useState(0);
  const at = scene ? advance(steps, reached, scene) : 0;
  useEffect(() => setReached((old) => Math.max(old, at)), [at]);
  if (!scene) return null;
  const step = steps[at]!;
  const word = wordOf(step, scene);
  return {
    at,
    of: steps.length,
    ...word,
    hexes: word.aside ? NONE : (step.hexes?.(scene) ?? NONE),
    parts: word.aside ? NONE : (step.parts ?? NONE),
    look: word.aside ? null : (step.look ?? null),
    needsMap: !!step.map,
    byButton: !step.done,
    next: () => setReached(at + 1),
  };
}

/** **bold** and [rule words](id). */
function rich(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\))/).map((part, i) => {
    const term = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(part);
    if (term) return <Term key={i} id={term[2]!}>{term[1]}</Term>;
    return part.startsWith("**") ? <strong key={i}>{part.slice(2, -2)}</strong> : part;
  });
}

export function Coach({ coach, onShow, onAgain, onQuit }: { coach: CoachState; onShow(hex: HexId): void; onAgain(): void; onQuit(): void }) {
  const last = coach.at === coach.of - 1;
  return (
    <>
      <section className="coach" aria-label="Tutorial" aria-live="polite">
        <div className="coach-words">
          <h2>
            {coach.title} <span className="hint">{coach.aside ? "In between" : `Step ${coach.at + 1} of ${coach.of}`}</span>
          </h2>
          <p>{rich(coach.text)}</p>
        </div>
        <div className="coach-buttons">
          {last && !coach.aside ? (
            <>
              <button onClick={onQuit}>Main menu</button>
              <button className="secondary" onClick={onAgain}>
                Play it again
              </button>
            </>
          ) : (
            !coach.aside && (
              <>
                {coach.byButton ? (
                  <button onClick={coach.next}>Next</button>
                ) : (
                  <button className="secondary" title="Go on without doing this" onClick={coach.next}>
                    Skip
                  </button>
                )}
                {coach.hexes.length > 0 && (
                  <button className="secondary" onClick={() => onShow(coach.hexes[coach.hexes.length - 1]!)}>
                    Show me
                  </button>
                )}
              </>
            )
          )}
        </div>
      </section>
      <Ring parts={coach.parts} look={coach.look} />
    </>
  );
}

const part = (name: string) => document.querySelector(`[data-teach="${name}"]`);

/** A ring round the first of these parts of the screen that is there and not covered. It follows when things move. */
function Ring({ parts, look: also }: { parts: readonly string[]; look: string | null }) {
  const [box, setBox] = useState<{ top: number; left: number; width: number; height: number } | null>(null);
  const names = parts.join(" ");
  useEffect(() => {
    let brought: Element | null = null;
    const look = () => {
      const el = names.split(" ").filter(Boolean).map(part).find((e) => e);
      if (el && el !== brought) {
        brought = el;
        // The whole panel first, so that what belongs to a button is not left above the edge.
        el.closest(".panel")?.scrollIntoView({ block: "start" });
        el.scrollIntoView({ block: "nearest" });
        if (also) part(also)?.scrollIntoView({ block: "nearest" });
      }
      const r = el?.getBoundingClientRect();
      const top = r && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      const next = r && top && el!.contains(top) ? { top: r.top, left: r.left, width: r.width, height: r.height } : null;
      setBox((old) => (JSON.stringify(old) === JSON.stringify(next) ? old : next));
    };
    look();
    const timer = window.setInterval(look, 200);
    return () => window.clearInterval(timer);
  }, [names, also]);
  return box && <div className="coach-ring" aria-hidden="true" style={{ top: box.top - 5, left: box.left - 5, width: box.width + 10, height: box.height + 10 }} />;
}
