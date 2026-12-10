import { describe, expect, it } from "vitest";
import { createApi } from "../../src/content/api";
import { bech32Decode, changeSenders, keyOf, MAX_SENDERS, SENDERS, short, withoutSender, withSender } from "../../src/content/senders";
import { AGENT, API, contentHost, json, machineBody, TOKEN } from "./support/content-host";

// The rules of the allowed-senders list: the owner first, then up to seven keys; a key is 64 hex or an npub; the owner is never taken out and never added twice.

const OWNER = "a".repeat(64); // the owner of support/content-host.ts's machine
const K1 = "1".repeat(64);
const K2 = "2".repeat(64);
const CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";

// An encoder written from BIP 173 for the tests, so that a decoder is held against more than itself.
const GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
function polymod(values: number[]): number {
  let chk = 1;
  for (const v of values) {
    const b = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) if ((b >>> i) & 1) chk ^= GEN[i]!;
  }
  return chk;
}
function encode(hrp: string, bytes: number[]): string {
  return encodeWords(hrp, wordsOf(bytes));
}
function wordsOf(bytes: number[]): number[] {
  const words: number[] = [];
  let acc = 0;
  let bits = 0;
  for (const byte of bytes) {
    acc = (acc << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      words.push((acc >>> bits) & 31);
    }
    acc &= (1 << bits) - 1;
  }
  if (bits > 0) words.push((acc << (5 - bits)) & 31);
  return words;
}
function encodeWords(hrp: string, words: number[]): string {
  const expanded = [...[...hrp].map((c) => c.charCodeAt(0) >>> 5), 0, ...[...hrp].map((c) => c.charCodeAt(0) & 31)];
  const mod = polymod([...expanded, ...words, 0, 0, 0, 0, 0, 0]) ^ 1;
  const check = [0, 1, 2, 3, 4, 5].map((i) => (mod >>> (5 * (5 - i))) & 31);
  return `${hrp}1${[...words, ...check].map((w) => CHARSET[w]).join("")}`;
}
const BYTES = Array.from({ length: 32 }, (_, i) => (i * 7 + 3) & 255);
const HEX = BYTES.map((b) => b.toString(16).padStart(2, "0")).join("");

describe("bech32", () => {
  it("reads the published BIP 173 strings and refuses a changed one", () => {
    expect(bech32Decode("a12uel5l")).toEqual({ hrp: "a", words: [] });
    expect(bech32Decode("A12UEL5L")).toEqual({ hrp: "a", words: [] });
    expect(bech32Decode("abcdef1qpzry9x8gf2tvdw0s3jn54khce6mua7lmqqqxw")).toEqual({ hrp: "abcdef", words: Array.from({ length: 32 }, (_, i) => i) });
    for (const bad of ["a12uel5m", "abcdef1qpzry9x8gf2tvdw0s3jn54khce6mua7lmqqqxq", "A12uel5l", "a1", "12uel5l", "a12uel5", "abc1bio", ""]) expect(bech32Decode(bad), bad).toBeNull();
  });
});

describe("keyOf", () => {
  it("takes 64 hex in either case, trimmed, as lower-case hex", () => {
    expect(keyOf(`  ${"AbCdEf0123456789".repeat(4)}\n`)).toBe("abcdef0123456789".repeat(4));
    expect(keyOf(K1)).toBe(K1);
  });
  it("takes an npub of the key, in either case, and gives its hex", () => {
    const npub = encode("npub", BYTES);
    expect(npub.startsWith("npub1")).toBe(true);
    expect(keyOf(npub)).toBe(HEX);
    expect(keyOf(` ${npub.toUpperCase()} `)).toBe(HEX);
  });
  it("refuses everything else: another prefix, a bad checksum, a short or long key, a nsec, a mixed-case npub, words", () => {
    const npub = encode("npub", BYTES);
    const changed = `${npub.slice(0, -1)}${npub.endsWith("q") ? "p" : "q"}`;
    // The four bits after the 256 of a key must be zero: a valid checksum over words that carry something there is no key's npub.
    const padded = wordsOf(BYTES);
    padded[padded.length - 1] = (padded[padded.length - 1] ?? 0) | 1;
    expect(keyOf(encodeWords("npub", padded))).toBeNull();
    for (const bad of ["", "   ", "hello", "a".repeat(63), "a".repeat(65), "g".repeat(64), changed, encode("nsec", BYTES), encode("npub", BYTES.slice(1)), encode("npub", [...BYTES, 1]), `${npub.slice(0, 8)}${npub.slice(8).toUpperCase()}`, `0x${K1}`, `${K1} ${K2}`]) {
      expect(keyOf(bad), bad).toBeNull();
    }
  });
});

describe("the list", () => {
  it("adds a key after the others, from hex or an npub", () => {
    expect(withSender([OWNER], OWNER, K1)).toEqual({ ok: true, senders: [OWNER, K1] });
    expect(withSender([OWNER, K1], OWNER, encode("npub", BYTES))).toEqual({ ok: true, senders: [OWNER, K1, HEX] });
  });
  it("refuses what is not a key, the owner's own, a repeat, and an eighth other", () => {
    expect(withSender([OWNER], OWNER, "hello")).toEqual({ ok: false, problem: SENDERS.notAKey });
    expect(withSender([OWNER], OWNER, OWNER.toUpperCase())).toEqual({ ok: false, problem: SENDERS.isOwner });
    expect(withSender([OWNER, K1], OWNER, K1)).toEqual({ ok: false, problem: SENDERS.already });
    const seven = Array.from({ length: MAX_SENDERS - 1 }, (_, i) => String(i + 1).repeat(64));
    const NEW = "f".repeat(64);
    expect(withSender([OWNER, ...seven], OWNER, NEW)).toEqual({ ok: false, problem: SENDERS.full });
    expect(withSender([OWNER, ...seven.slice(0, -1)], OWNER, NEW)).toMatchObject({ ok: true });
  });
  it("does not write over a list that no longer has the owner first", () => {
    expect(withSender([K1, OWNER], OWNER, K2)).toEqual({ ok: false, problem: SENDERS.changed });
    expect(withSender([], OWNER, K2)).toEqual({ ok: false, problem: SENDERS.changed });
    expect(withoutSender([K1], OWNER, K1)).toEqual({ ok: false, problem: SENDERS.changed });
  });
  it("takes a key out, never the owner, never one that is not there", () => {
    expect(withoutSender([OWNER, K1, K2], OWNER, K1)).toEqual({ ok: true, senders: [OWNER, K2] });
    expect(withoutSender([OWNER, K1], OWNER, OWNER)).toEqual({ ok: false, problem: SENDERS.ownerStays });
    expect(withoutSender([OWNER, K1], OWNER, K2)).toEqual({ ok: false, problem: SENDERS.notThere });
  });
  it("shows a key by its first eight and last four characters", () => {
    expect(short(`${"1234abcd"}${"0".repeat(52)}${"wxyz"}`)).toBe("1234abcd…wxyz");
  });
});

describe("changeSenders", () => {
  const route = (senders: string[]) => ({ [`GET /v1/machines/${AGENT}`]: json(200, machineBody("running", { senders })), [`PUT /v1/machines/${AGENT}/senders`]: json(200, machineBody("running", { senders: [OWNER, K1, "9".repeat(64)] })) });
  it("reads the list again, makes the change from what it read, and writes the whole list, in that order", async () => {
    const { host, sent } = contentHost(route([OWNER, K1]));
    let made: readonly string[] = [];
    const machine = await changeSenders(createApi(host, API), TOKEN, AGENT, (current) => ((made = current), withSender(current, OWNER, "9".repeat(64))));
    expect(made).toEqual([OWNER, K1]);
    expect(sent.map((s) => [s.method, s.path, s.body])).toEqual([["GET", `/v1/machines/${AGENT}`, undefined], ["PUT", `/v1/machines/${AGENT}/senders`, { senders: [OWNER, K1, "9".repeat(64)] }]]);
    expect(machine.senders).toEqual([OWNER, K1, "9".repeat(64)]);
  });
  it("writes a change over what Megatech holds now and not over what the tab showed before", async () => {
    // The tab showed [owner, K1]; another place has made it [owner, K1, K2] since; removing K1 keeps K2.
    const { host, sent } = contentHost(route([OWNER, K1, K2]));
    await changeSenders(createApi(host, API), TOKEN, AGENT, (current) => withoutSender(current, OWNER, K1));
    expect(sent.at(-1)?.body).toEqual({ senders: [OWNER, K2] });
  });
  it("sends nothing when the change can not be made, and says why", async () => {
    const { host, sent } = contentHost(route([OWNER, K1]));
    await expect(changeSenders(createApi(host, API), TOKEN, AGENT, (current) => withSender(current, OWNER, K1))).rejects.toThrow(SENDERS.already);
    await expect(changeSenders(createApi(host, API), TOKEN, AGENT, (current) => withoutSender(current, OWNER, OWNER))).rejects.toThrow(SENDERS.ownerStays);
    expect(sent.map((s) => s.method)).toEqual(["GET", "GET"]);
    const other = contentHost(route(["b".repeat(64), OWNER]));
    await expect(changeSenders(createApi(other.host, API), TOKEN, AGENT, (current) => withSender(current, OWNER, K1))).rejects.toThrow(SENDERS.changed);
    expect(other.sent.map((s) => s.method)).toEqual(["GET"]);
  });
});
