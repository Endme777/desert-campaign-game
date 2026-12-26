/**
 * The Escape key closes what was opened last, one thing at a time. Every
 * window that can be closed says so here while it is open.
 */
import { useLayoutEffect, useRef } from "react";

interface Open {
  readonly close: () => void;
  /** It covers the map, so the keys for the map rest meanwhile. */
  readonly covers: boolean;
}

export class EscapeStack {
  private readonly open: Open[] = [];

  add(o: Open): () => void {
    this.open.push(o);
    return () => {
      const i = this.open.indexOf(o);
      if (i >= 0) this.open.splice(i, 1);
    };
  }

  /** Closes the last one; false when nothing was open. */
  press(): boolean {
    const last = this.open.at(-1);
    last?.close();
    return !!last;
  }

  get covered(): boolean {
    return this.open.some((o) => o.covers);
  }
}

export const escapes = new EscapeStack();

if (typeof window !== "undefined") {
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !e.defaultPrevented && !e.repeat && escapes.press()) e.preventDefault();
  });
}

/** While `open`, Escape calls `close`. */
export function useEscape(open: boolean, close: () => void, covers = true) {
  const latest = useRef(close);
  latest.current = close;
  // Before the window is painted: the key may follow at once.
  useLayoutEffect(() => (open ? escapes.add({ close: () => latest.current(), covers }) : undefined), [open, covers]);
}
