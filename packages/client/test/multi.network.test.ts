import { describe, expect, test } from "vitest";
import { newCode, readCode, writeCode } from "../src/multi/network";
import { packer, unpacker } from "../src/multi/pack";

describe("codes", () => {
  const ticket = { table: "ABC234", id: "QWERTYUP", sdp: `v=0\r\n${"a=candidate:1 1 udp 2113937151 192.0.2.7 50000 typ host\r\n".repeat(5)}` };

  test("come through a chat that breaks lines, with words around them", async () => {
    const code = await writeCode("invitation", ticket);
    const broken = code.replace(/(.{40})/g, "$1\n");
    for (const text of [code, `Come and play!\n${code}\nSee you, Anna`, `Here:\n\n  ${broken}\n`, `${code}.`]) expect(await readCode("invitation", text)).toEqual(ticket);
  });

  test("the wrong or half a code is explained", async () => {
    const code = await writeCode("reply", ticket);
    await expect(readCode("invitation", code)).rejects.toThrow(/goes to the host/);
    await expect(readCode("reply", await writeCode("invitation", ticket))).rejects.toThrow(/Send it to the player/);
    await expect(readCode("reply", code.slice(0, -20))).rejects.toThrow(/not complete/);
    await expect(readCode("reply", "hello")).rejects.toThrow(/no reply/);
  });

  test("tables have names nobody guesses twice", () => expect(new Set(Array.from({ length: 200 }, () => newCode())).size).toBe(200));
});

describe("messages in pieces", () => {
  const noise = (n: number) => Array.from({ length: n }, () => Math.random());

  test("arrive whole and in order, long or short", async () => {
    const sent = [{ a: 1 }, noise(20_000), "x", { b: noise(3_000) }, null];
    const got: unknown[] = [];
    const put = unpacker(10_000_000, (m) => got.push(m), () => got.push("spoilt"));
    let pieces = 0;
    const pack = packer((p) => {
      pieces++;
      expect(p.byteLength).toBeLessThanOrEqual(16_001);
      put(p);
    });
    for (const m of sent) pack(m);
    await pack.rest();
    await expect.poll(() => got.length).toBe(sent.length);
    expect(got).toEqual(sent);
    expect(pieces).toBeGreaterThan(sent.length);
  });

  test("too much, also when it only unfolds to too much, ends the connection", async () => {
    for (const m of [noise(5_000), "a".repeat(500_000)]) {
      const got: unknown[] = [];
      let spoilt = 0;
      const pack = packer(unpacker(20_000, (x) => got.push(x), () => spoilt++));
      pack(m);
      await pack.rest();
      await expect.poll(() => spoilt).toBe(1);
      expect(got).toEqual([]);
    }
  });
});
