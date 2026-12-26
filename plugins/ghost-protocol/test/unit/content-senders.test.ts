import { describe, expect, it } from "vitest";
import { createApi } from "../../src/content/api";
import { bech32Decode, changeOthers, changeSenders, connectorName, gives, keyOf, MAX_PEOPLE, OTHERS_DOMAIN, personOf, SENDERS, short, statement, turned, withConnector, withoutPerson, withoutSender, withPerson } from "../../src/content/senders";
import { digestOf } from "../../src/content/session";
import { AGENT, API, contentHost, fail, json, machineBody, SIG, TOKEN } from "./support/content-host";

// The rules of who may give a hosted machine work: the switch, the people and the connectors as the owner changes them, and the list of an order service that knows no switch, which is only ever made
// shorter. A key is 64 hex or an npub.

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
  it("does not write over a list that no longer has the owner first", () => {
    expect(withoutSender([K1], OWNER, K1)).toEqual({ ok: false, problem: SENDERS.changed });
    expect(withoutSender([], OWNER, K1)).toEqual({ ok: false, problem: SENDERS.changed });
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
  const route = (senders: string[], after: string[] = [OWNER]) => ({ [`GET /v1/machines/${AGENT}`]: json(200, machineBody("running", { senders })), [`PUT /v1/machines/${AGENT}/senders`]: json(200, machineBody("running", { senders: after })) });
  it("reads the list again, makes the change from what it read, and writes the whole list, in that order", async () => {
    // The tab showed [owner, K1]; the machine has [owner, K1, K2] now: removing K1 keeps K2.
    const { host, sent } = contentHost(route([OWNER, K1, K2], [OWNER, K2]));
    const machine = await changeSenders(createApi(host, API), TOKEN, AGENT, (current) => withoutSender(current, OWNER, K1));
    expect(sent.map((s) => [s.method, s.path, s.body])).toEqual([["GET", `/v1/machines/${AGENT}`, undefined], ["PUT", `/v1/machines/${AGENT}/senders`, { senders: [OWNER, K2] }]]);
    expect(machine.senders).toEqual([OWNER, K2]);
  });
  it("sends nothing when the change can not be made, and says why", async () => {
    const { host, sent } = contentHost(route([OWNER, K1]));
    await expect(changeSenders(createApi(host, API), TOKEN, AGENT, (current) => withoutSender(current, OWNER, OWNER))).rejects.toThrow(SENDERS.ownerStays);
    await expect(changeSenders(createApi(host, API), TOKEN, AGENT, (current) => withoutSender(current, OWNER, K2))).rejects.toThrow(SENDERS.notThere);
    expect(sent.map((s) => s.method)).toEqual(["GET", "GET"]);
  });
});

const state = (over: object = {}) => ({ on: true, paused: false, people: [K1], open: [], seen: ["claude_ai_Google_Calendar"], rev: 4, available: true, reason: null, ...over });

describe("a change of the switch, the people or the connectors", () => {
  it("is made from what Megatech holds, and keeps the rest", () => {
    const off = state({ on: false, open: ["x"] });
    expect(turned(true)(off)).toEqual({ ok: true, next: { on: true, people: [K1], open: ["x"] } });
    expect(turned(false)(state())).toEqual({ ok: true, next: { on: false, people: [K1], open: [] } });
    expect(withPerson(OWNER, AGENT, K2)(state())).toEqual({ ok: true, next: { on: true, people: [K1, K2], open: [] } });
    expect(withoutPerson(K1)(state())).toEqual({ ok: true, next: { on: true, people: [], open: [] } });
    expect(withConnector("x", true)(state())).toEqual({ ok: true, next: { on: true, people: [K1], open: ["x"] } });
    expect(withConnector("x", false)(state({ open: ["x", "y"] }))).toEqual({ ok: true, next: { on: true, people: [K1], open: ["y"] } });
  });
  it("keeps the switch on when it is on hold and somebody is taken off", () => {
    expect(withoutPerson(K1)(state({ on: false, paused: true }))).toEqual({ ok: true, next: { on: true, people: [], open: [] } });
  });
  it("refuses the owner, the agent itself, one who is there, a text that is no key, and an eighth", () => {
    const why = (text: string, over = {}) => personOf(state(over), OWNER, AGENT, text);
    expect(why(OWNER)).toEqual({ ok: false, problem: SENDERS.isOwner });
    expect(why(AGENT)).toEqual({ ok: false, problem: SENDERS.isAgent });
    expect(why(K1)).toEqual({ ok: false, problem: SENDERS.already });
    expect(why("Alice")).toEqual({ ok: false, problem: SENDERS.notAKey });
    const seven = Array.from({ length: MAX_PEOPLE }, (_, i) => String(i + 1).repeat(64));
    expect(why("9".repeat(64), { people: seven })).toEqual({ ok: false, problem: SENDERS.full });
    expect(why("9".repeat(64), { people: seven.slice(1) })).toEqual({ ok: true, key: "9".repeat(64) });
  });
  it("knows what gives more: the switch on, one more person, one more connector; and nothing that takes away", () => {
    const now = state({ open: ["x"] });
    expect(gives(state({ on: false }), { on: true, people: [K1], open: [] })).toBe(true);
    expect(gives(now, { on: true, people: [K1, K2], open: ["x"] })).toBe(true);
    expect(gives(now, { on: true, people: [K2], open: ["x"] })).toBe(true);
    expect(gives(now, { on: true, people: [K1], open: ["x", "y"] })).toBe(true);
    expect(gives(now, { on: false, people: [], open: [] })).toBe(false);
    expect(gives(state({ on: false, paused: true }), { on: true, people: [], open: [] })).toBe(false);
  });
  it("names a connector as a person reads it", () => {
    expect(["claude_ai_Google_Calendar", "notes", "claude_ai_"].map(connectorName)).toEqual(["Google Calendar", "notes", "claude_ai_"]);
  });
  it("signs the digest the order service checks", async () => {
    // Worked out with the order service's own code, for this agent and this state.
    const text = statement(AGENT, { on: true, people: [K1], open: ["claude_ai_Google_Calendar"] }, 4);
    expect(`sha256:${await digestOf(OTHERS_DOMAIN + text)}`).toBe("sha256:17b89822e0224ce28cc29995155b955982851314ee30e706c89bae1dd0da9dbb");
  });
});

describe("changeOthers", () => {
  const PUT = `PUT /v1/machines/${AGENT}/others`;
  const at = (others: object | undefined, put = json(200, machineBody("running", { others: { ...state({ rev: 5 }), people: [] } }))) => contentHost({ [`GET /v1/machines/${AGENT}`]: json(200, machineBody("running", { others })), [PUT]: put });
  const run = (h: ReturnType<typeof contentHost>, make: Parameters<typeof changeOthers>[5]) => changeOthers(h.host, createApi(h.host, API), TOKEN, OWNER, AGENT, make);
  it("reads first, then writes the whole state over the number it read, with the owner's signature when it gives more", async () => {
    const h = at(state());
    const machine = await run(h, withPerson(OWNER, AGENT, K2));
    expect(h.sent.map((s) => [s.method, s.body])).toEqual([["GET", undefined], ["PUT", { on: true, people: [K1, K2], open: [], rev: 4, attestation: ["auth", OWNER, "", SIG] }]]);
    expect(h.signed).toEqual([await digestOf(OTHERS_DOMAIN + statement(AGENT, { on: true, people: [K1, K2], open: [] }, 4))]);
    expect(machine.others).toEqual({ ...state({ rev: 5 }), people: [] });
  });
  it("asks for no signature when it only takes away", async () => {
    const h = at(state({ open: ["x"] }));
    await run(h, turned(false));
    await run(h, withoutPerson(K1));
    await run(h, withConnector("x", false));
    expect(h.signed).toEqual([]);
    expect(h.sent.filter((s) => s.method === "PUT").map((s) => (s.body as object))).toEqual([
      { on: false, people: [K1], open: ["x"], rev: 4 },
      { on: true, people: [], open: ["x"], rev: 4 },
      { on: true, people: [K1], open: [], rev: 4 },
    ]);
  });
  it("sends nothing for a change that can not be made, or when Buzz signs with another key", async () => {
    const h = at(state());
    await expect(run(h, withPerson(OWNER, AGENT, K1))).rejects.toThrow(SENDERS.already);
    const other = contentHost({ [`GET /v1/machines/${AGENT}`]: json(200, machineBody("running", { others: state() })) }, { tagOwner: K2 });
    await expect(run(other, withPerson(OWNER, AGENT, K2))).rejects.toThrow("another key");
    await expect(run(at(undefined), turned(false))).rejects.toThrow(SENDERS.conflict);
    expect([...h.sent, ...other.sent].map((s) => s.method)).toEqual(["GET", "GET"]);
  });
  it("says a conflict and a refusal in words that fit", async () => {
    await expect(run(at(state(), fail(409, "conflict")), turned(false))).rejects.toThrow(SENDERS.conflict);
    await expect(run(at(state({ on: false }), fail(403, "not_allowed")), turned(true))).rejects.toThrow(SENDERS.notNow);
  });
});
