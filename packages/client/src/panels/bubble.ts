/**
 * A bubble of explanation that opens beside something on the screen: on
 * hover, on keyboard focus, and, for those who use it, on a click that keeps
 * it open.
 *
 * It is placed in viewport coordinates and clamped to the window, so it never
 * runs off screen, whichever edge its anchor sits near.
 */
import type { CSSProperties, RefObject } from "react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

const MARGIN = 8; // minimum gap between the bubble and the window edge
const GAP = 4; // gap between the anchor and the bubble

export interface Bubble {
  readonly anchor: RefObject<HTMLSpanElement | null>;
  readonly tip: RefObject<HTMLSpanElement | null>;
  readonly open: boolean;
  readonly style: CSSProperties;
  show(): void;
  /** Closes after a short delay, so the pointer can cross to the bubble; a bubble kept open stays. */
  hide(): void;
  close(): void;
  /** Click: keep it open, or close one that was kept open. */
  toggle(): void;
}

export function useBubble(): Bubble {
  const anchor = useRef<HTMLSpanElement>(null);
  const tip = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const closing = useRef<number | undefined>(undefined);
  const kept = useRef(false);

  useLayoutEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }
    const from = anchor.current!.getBoundingClientRect();
    const box = tip.current!.getBoundingClientRect();
    const maxLeft = window.innerWidth - box.width - MARGIN;
    const left = Math.max(MARGIN, Math.min(from.left, maxLeft));
    // Below the anchor if it fits, otherwise above it.
    const below = from.bottom + GAP;
    const fitsBelow = below + box.height + MARGIN <= window.innerHeight;
    const top = fitsBelow ? below : Math.max(MARGIN, from.top - GAP - box.height);
    setPos({ left, top });
  }, [open]);
  useEffect(() => () => window.clearTimeout(closing.current), []);

  const show = () => {
    window.clearTimeout(closing.current);
    setOpen(true);
  };
  const close = () => {
    window.clearTimeout(closing.current);
    kept.current = false;
    setOpen(false);
  };
  const hide = () => {
    if (kept.current) return;
    window.clearTimeout(closing.current);
    closing.current = window.setTimeout(() => setOpen(false), 200);
  };
  const toggle = () => {
    if (kept.current) return close();
    kept.current = true;
    show();
  };
  // Measured off screen first, then placed.
  return { anchor, tip, open, style: pos ?? { left: -9999, top: 0 }, show, hide, close, toggle };
}
