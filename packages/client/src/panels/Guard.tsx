/**
 * Keeps an error in one part of the screen from taking the whole game down:
 * without it React clears the page, and the running game is lost with it.
 */
import type { ReactNode } from "react";
import { Component } from "react";

interface GuardProps {
  readonly children: ReactNode;
  /** What to show in place of the part that failed; `reset` tries that part again. */
  fallback(error: Error, reset: () => void): ReactNode;
}

export class Guard extends Component<GuardProps, { readonly error: Error | null }> {
  override state: { readonly error: Error | null } = { error: null };

  static getDerivedStateFromError(e: unknown) {
    return { error: e instanceof Error ? e : new Error(String(e)) };
  }

  override render() {
    const { error } = this.state;
    return error ? this.props.fallback(error, () => this.setState({ error: null })) : this.props.children;
  }
}

/** A window that failed can be closed, and play goes on. */
export function WindowGuard({ onClose, children }: { onClose(): void; children: ReactNode }) {
  return (
    <Guard
      fallback={(error, reset) => (
        <div className="modal-back" role="alertdialog" aria-modal="true" aria-label="Error">
          <div className="modal">
            <h2>This window hit an error</h2>
            <p>Your game is not affected. Close this window to go on playing. If you can, press "Report a bug" at the top afterwards.</p>
            <p className="error">{error.message}</p>
            <button
              onClick={() => {
                onClose();
                reset();
              }}
            >
              Close
            </button>
          </div>
        </div>
      )}
    >
      {children}
    </Guard>
  );
}
