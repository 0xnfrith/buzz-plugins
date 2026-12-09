import { describe, expect, it, vi } from "vitest";
import { schnorr } from "@noble/curves/secp256k1.js";
import { createHash } from "node:crypto";

const sha256 = (b: Uint8Array): Uint8Array => new Uint8Array(createHash("sha256").update(b).digest());
import { checkTag, readRequests, refusal, requestOf, sign, vouch, vouchedIn, vouchMessage, type Tag } from "../../src/vouch";
import type { EventData, Host, Outbox, RelaySession } from "../../src/buzz";

const fromHex = (s: string) => Uint8Array.from(s.match(/../g)!, (h) => parseInt(h, 16));
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const USER_SK = new Uint8Array(32).fill(5);
const USER = hex(schnorr.getPublicKey(USER_SK));
const TRUSTED = "c".repeat(64);
const AGENT = "a".repeat(64);
const OTHER = "b".repeat(64);
const CHANNEL = "alpha";
const ev = (o: Partial<EventData>): EventData => ({ id: "r1", pubkey: TRUSTED, created_at: 10, kind: 9, content: "", tags: [["h", CHANNEL]], ...o });

/** A host that signs for real with the user's key, as Buzz does: sha256("nostr:agent-auth:" + agent + ":"), empty conditions. */
const realHost = (): Host => ({
  prepareRemoteAgentAuthorization: vi.fn(async (agent: string) => ["auth", USER, "", hex(schnorr.sign(sha256(new TextEncoder().encode(`nostr:agent-auth:${agent}:`)), USER_SK))]),
});

describe("requests", () => {
  it("are the trusted key's messages with agent lines; each agent once; other authors and kinds are not requests", () => {
    const content = `Vouch: two agents wait.\nagent builder-1 ${AGENT}\nagent builder-2 ${OTHER}\nagent dup ${AGENT}\nagent bad! ${"d".repeat(64)}\nagent short abc`;
    expect(requestOf(ev({ content }), TRUSTED)).toEqual({ id: "r1", at: 10, agents: [{ name: "builder-1", key: AGENT }, { name: "builder-2", key: OTHER }] });
    expect(requestOf(ev({ content, pubkey: OTHER }), TRUSTED)).toBe(null);
    expect(requestOf(ev({ content, kind: 1 }), TRUSTED)).toBe(null);
    expect(requestOf(ev({ content: "no agents here" }), TRUSTED)).toBe(null);
  });

  it("are read from the one channel and the one author, newest first", async () => {
    const read = vi.fn(async () => [ev({ id: "old", created_at: 1, content: `agent a ${AGENT}` }), ev({ id: "new", created_at: 5, content: `agent b ${OTHER}` }), ev({ id: "x", pubkey: OTHER, content: `agent c ${AGENT}` })]);
    expect((await readRequests({ read } as RelaySession, CHANNEL, TRUSTED)).map((r) => r.id)).toEqual(["new", "old"]);
    expect(read).toHaveBeenCalledWith([{ kinds: [9], "#h": [CHANNEL], authors: [TRUSTED], limit: 50 }]);
  });

  it("an agent is vouched for by the user's own reply in the request's thread with a vouch tag for its key", async () => {
    const read = vi.fn(async () => [
      ev({ id: "v1", pubkey: USER, tags: [["h", CHANNEL], ["e", "r1", "", "reply"], ["vouch", AGENT, USER, "f".repeat(128)]] }),
      ev({ id: "v2", pubkey: OTHER, tags: [["h", CHANNEL], ["e", "r1", "", "reply"], ["vouch", OTHER, USER, "f".repeat(128)]] }),
      ev({ id: "v3", pubkey: USER, tags: [["h", CHANNEL], ["e", "elsewhere", "", "reply"], ["vouch", OTHER, USER, "f".repeat(128)]] }),
    ]);
    expect([...(await vouchedIn({ read } as RelaySession, CHANNEL, "r1", USER))]).toEqual([AGENT]);
  });
});

describe("signing", () => {
  it("is refused with no such call, no user, a key that is not one, or the user's own key", () => {
    expect(refusal({}, USER, AGENT)).toBe("This Buzz cannot sign an owner attestation for a plugin.");
    expect(refusal(realHost(), undefined, AGENT)).toBe("Sign in to Buzz first.");
    expect(refusal(realHost(), USER, "nope")).toBe("That agent key is not a key.");
    expect(refusal(realHost(), USER, USER)).toBe("That is your own key, not an agent's.");
    expect(refusal(realHost(), USER, AGENT)).toBe(null);
  });

  it("takes only the exact attestation: four items, the user's key, empty conditions, a signature", () => {
    const sig = "e".repeat(128);
    expect(checkTag(["auth", USER, "", sig], USER)).toEqual(["auth", USER, "", sig]);
    for (const bad of [["auth", OTHER, "", sig], ["auth", USER, "created_at<9", sig], ["auth", USER, "", "x"], ["auth", USER, ""], "auth", null, ["nope", USER, "", sig]]) expect(checkTag(bad, USER)).toBe(null);
  });

  it("asks Buzz for the agent's key and gives back an attestation that verifies for it", async () => {
    const host = realHost();
    const tag = await sign(host, USER, AGENT);
    expect(host.prepareRemoteAgentAuthorization).toHaveBeenCalledWith(AGENT, expect.any(AbortSignal));
    expect(schnorr.verify(fromHex(tag[3]), sha256(new TextEncoder().encode(`nostr:agent-auth:${AGENT}:`)), fromHex(USER))).toBe(true);
  });

  it("fails in fixed words when Buzz throws, answers something else, or does not answer in time", async () => {
    await expect(sign({ prepareRemoteAgentAuthorization: async () => { throw new Error("secret host text"); } }, USER, AGENT)).rejects.toThrow("Buzz did not sign. Nothing was sent.");
    await expect(sign({ prepareRemoteAgentAuthorization: async () => ["auth", OTHER, "", "e".repeat(128)] }, USER, AGENT)).rejects.toThrow("Buzz's signature was not an owner attestation. Nothing was sent.");
    await expect(sign({ prepareRemoteAgentAuthorization: () => new Promise(() => undefined) }, USER, AGENT, 20)).rejects.toThrow("Buzz did not sign in time. Nothing was sent.");
  });
});

describe("the vouch", () => {
  const outbox = (): Outbox & { sent: unknown[] } => {
    const sent: unknown[] = [];
    return { sent, supports: (k: number) => k === 9, send: (m) => (sent.push(m), "out-1") };
  };

  it("replies in the request's thread with the attestation under the vouch tag, never as an auth tag", () => {
    const tag: Tag = ["auth", USER, "", "e".repeat(128)];
    expect(vouchMessage(CHANNEL, "r1", { name: "builder-1", key: AGENT }, tag)).toEqual({ kind: 9, content: "Vouched for builder-1.", tags: [["h", CHANNEL], ["e", "r1", "", "reply"], ["vouch", AGENT, USER, "e".repeat(128)]] });
  });

  it("signs, then sends; nothing is sent when it cannot post or Buzz does not sign", async () => {
    const o = outbox();
    expect(await vouch(realHost(), o, USER, CHANNEL, "r1", { name: "builder-1", key: AGENT })).toBe("out-1");
    expect(o.sent.length).toBe(1);
    const host = realHost();
    await expect(vouch(host, undefined, USER, CHANNEL, "r1", { name: "b", key: AGENT })).rejects.toThrow("This Buzz cannot post a message for a plugin. Nothing was sent.");
    await expect(vouch(host, { supports: () => false, send: vi.fn() }, USER, CHANNEL, "r1", { name: "b", key: AGENT })).rejects.toThrow("cannot post");
    expect(host.prepareRemoteAgentAuthorization).not.toHaveBeenCalled();
    const o2 = outbox();
    await expect(vouch({ prepareRemoteAgentAuthorization: async () => { throw new Error("no"); } }, o2, USER, CHANNEL, "r1", { name: "b", key: AGENT })).rejects.toThrow();
    expect(o2.sent.length).toBe(0);
  });
});
