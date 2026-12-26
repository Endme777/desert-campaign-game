/**
 * Messages as they travel between two browsers: compressed, and cut into pieces every browser takes. A piece begins
 * with one byte that says whether more of the same message follows.
 */

const PIECE = 16_000;

export interface Packer {
  (message: unknown): void;
  /** When all so far is on its way. */
  rest(): Promise<void>;
}

export function packer(send: (piece: ArrayBuffer) => void): Packer {
  // Compression takes a varying time; the messages keep their order all the same.
  let line: Promise<void> = Promise.resolve();
  const pack = (message: unknown) => {
    const text = JSON.stringify(message);
    line = line.then(async () => {
      const bytes = new Uint8Array(await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer());
      for (let at = 0; at < bytes.length; at += PIECE) {
        const part = bytes.subarray(at, at + PIECE);
        const piece = new Uint8Array(part.length + 1);
        piece[0] = at + PIECE < bytes.length ? 1 : 0;
        piece.set(part, 1);
        send(piece.buffer);
      }
    }).catch(() => {});
  };
  return Object.assign(pack, { rest: () => line });
}

async function unzip(bytes: Uint8Array<ArrayBuffer>, most: number): Promise<string> {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip")).getReader();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > most) {
      void reader.cancel();
      throw new Error("too long");
    }
    parts.push(value);
  }
  return new Blob(parts).text();
}

/** Puts the pieces together again. `spoilt` is called for what no copy of the game would send. */
export function unpacker(most: number, take: (message: unknown) => void, spoilt: () => void): (piece: ArrayBuffer) => void {
  let parts: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  let line: Promise<void> = Promise.resolve();
  let over = false;
  const stop = () => {
    if (over) return;
    over = true;
    parts = [];
    spoilt();
  };
  return (data) => {
    if (over) return;
    if (!(data instanceof ArrayBuffer) || data.byteLength < 2) return stop();
    const piece = new Uint8Array(data);
    size += piece.length - 1;
    if (size > most) return stop();
    parts.push(piece.subarray(1));
    if (piece[0] === 1) return;
    const whole = new Uint8Array(size);
    let at = 0;
    for (const p of parts) {
      whole.set(p, at);
      at += p.length;
    }
    parts = [];
    size = 0;
    line = line.then(async () => {
      if (over) return;
      let message: unknown;
      try {
        message = JSON.parse(await unzip(whole, most));
      } catch {
        return stop();
      }
      take(message);
    });
  };
}
