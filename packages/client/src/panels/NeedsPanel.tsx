import { useState } from "react";
import type { Need, Target } from "../needs";
import { TermText } from "./Term";

const SHOWN = 5;

/** Every problem on one line, its units and places as buttons that jump there. */
export function NeedsPanel({ needs, onJump }: { needs: readonly Need[]; onJump(t: Target): void }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <section className="panel needs">
      <h2>What needs me</h2>
      {needs.length === 0 && <p className="hint">Nothing at the moment.</p>}
      <ul>
        {needs.map((n) => {
          const all = open === n.id || n.targets.length <= SHOWN + 1;
          return (
            <li key={n.id} className={n.urgent ? "urgent" : undefined}>
              <TermText text={n.text} />:{" "}
              {(all ? n.targets : n.targets.slice(0, SHOWN)).map((t) => (
                <button key={t.unitId ?? t.hex} className="jump" onClick={() => onJump(t)}>
                  {t.label}
                </button>
              ))}
              {!all && (
                <button className="jump more" onClick={() => setOpen(n.id)}>
                  {n.targets.length - SHOWN} more
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
