import { describe, expect, it } from "vitest";
import { createApi, wakeMachine } from "../../src/content/api";
import { STAGES } from "../../src/content/stage";
import { createContentStore, scopeOf } from "../../src/content/store";
import { createWaking, wakeOnOpen, WAKING_MS, type Focused } from "../../src/content/wake";
import { wakingPhase } from "../../src/ui/Waking";
import { machineProduct } from "../../src/ui/ContentTab";
import { CREATE_CSS } from "../../src/ui/create-styles";
import { AGENT, API, COMMUNITY, contentHost, fail, json, memoryStorage, ORDER, OWNER, TOKEN } from "./support/content-host";

// The owner's wake on opening a conversation (src/content/wake.ts) and the waking animation (src/ui/Waking.tsx).

const CHANNEL = "0f".repeat(16);
const OTHER = "e".repeat(64);
const T = 1_900_000_000_000;

function setup({ session = true, product = "personal" as string | null, expiresAt = T + 3600_000 } = {}) {
  const store = createContentStore(memoryStorage().storage as () => Storage);
  store.setMachine(AGENT, { community: COMMUNITY, orderId: ORDER, ...(product ? { product: product as "personal" } : {}) });
  if (session) store.setSession(scopeOf(COMMUNITY, OWNER), { token: TOKEN, pubkey: OWNER, expiresAt });
  let shown: Focused | undefined;
  const listeners = new Set<() => void>();
  const focus = { snapshot: () => shown, subscribe: (l: () => void) => (listeners.add(l), () => void listeners.delete(l)) };
  const open = (channelId: string | undefined, viewer = OWNER) => {
    shown = channelId === undefined ? undefined : { scope: { viewer, communityOrigin: "https://relay.example.com" }, channelId };
    for (const l of [...listeners]) l();
  };
  const asks: Array<[string, string, string, string]> = [];
  let answer: () => Promise<boolean> = () => Promise.resolve(true);
  const waking = createWaking();
  const { host } = contentHost({});
  const stop = wakeOnOpen({ focus, host, store, waking, now: () => T, override: () => null, ask: (base, token, pubkey, channelId) => (asks.push([base, token, pubkey, channelId]), answer()) });
  return { store, open, asks, waking, stop, listeners, set: (a: () => Promise<boolean>) => (answer = a) };
}
const settle = () => new Promise((r) => setTimeout(r, 0));

describe("the wake route", () => {
  it("posts the conversation and reads whether the machine woke", async () => {
    const { host, sent } = contentHost({ [`POST /v1/machines/${AGENT}/wake`]: json(200, { ok: true, woke: true }) });
    expect(await wakeMachine(createApi(host, API), TOKEN, AGENT, CHANNEL)).toBe(true);
    expect(sent.map((s) => [s.method, s.path, s.body])).toEqual([["POST", `/v1/machines/${AGENT}/wake`, { channelId: CHANNEL }]]);
    const { host: h2 } = contentHost({ [`POST /v1/machines/${AGENT}/wake`]: fail(429, "rate_limited") });
    await expect(wakeMachine(createApi(h2, API), TOKEN, AGENT, CHANNEL)).rejects.toThrow();
  });
});

describe("the wake on opening a conversation", () => {
  it("asks once for each opening, for each personal machine of that community, with the session this computer holds, at the community's stage", async () => {
    const t = setup();
    t.open(CHANNEL);
    t.open(CHANNEL);
    expect(t.asks).toEqual([[STAGES.production.api, TOKEN, AGENT, CHANNEL]]);
    await settle();
    expect(t.waking.since(AGENT)).toBe(T);
    t.open("ab".repeat(8));
    t.open(undefined);
    t.open(CHANNEL);
    expect(t.asks.map((a) => a[3])).toEqual([CHANNEL, "ab".repeat(8), CHANNEL], "a new opening asks again; the same one in view does not");
  });

  it("never signs in for it: no session, one of another key or one about to end, and nothing is asked", () => {
    for (const t of [setup({ session: false }), setup({ expiresAt: T + 30_000 })]) {
      t.open(CHANNEL);
      expect(t.asks).toEqual([]);
    }
    const t = setup();
    t.open(CHANNEL, OTHER);
    expect(t.asks).toEqual([], "another viewer of the community: not the session's owner");
  });

  it("asks nothing for a machine that is not a personal agent's, nor for one of another community", () => {
    for (const product of ["ripper", null]) {
      const t = setup({ product });
      t.open(CHANNEL);
      expect(t.asks).toEqual([]);
    }
    const t = setup();
    t.store.setMachine(AGENT, { community: "wss://elsewhere.example.com", orderId: "x", product: "personal" });
    t.open(CHANNEL);
    expect(t.asks).toEqual([]);
  });

  it("a refusal or an awake machine marks nothing, and stopping stops listening", async () => {
    const t = setup();
    t.set(() => Promise.reject(new Error("rate_limited")));
    t.open(CHANNEL);
    await settle();
    t.set(() => Promise.resolve(false));
    t.open("cd".repeat(8));
    await settle();
    expect(t.waking.since(AGENT)).toBeUndefined();
    t.stop();
    expect(t.listeners.size).toBe(0);
  });
});

describe("the waking animation", () => {
  const running = (lastSeenAt: number | null) => ({ state: "running", lastSeenAt });
  it("is coming online while the machine starts, or after this computer started it and before it reports; online once it has; none after the span or otherwise", () => {
    expect(wakingPhase("personal", { state: "starting", lastSeenAt: null }, undefined, T, WAKING_MS)).toBe("coming");
    expect(wakingPhase("personal", running(T - 1), T, T + 1000, WAKING_MS)).toBe("coming");
    expect(wakingPhase("personal", running(T + 2000), T, T + 3000, WAKING_MS)).toBe("online");
    expect(wakingPhase("personal", running(T + 2000), T, T + WAKING_MS + 1, WAKING_MS)).toBeUndefined();
    expect(wakingPhase("personal", running(T), undefined, T, WAKING_MS)).toBeUndefined();
    expect(wakingPhase("personal", { state: "removed", lastSeenAt: null }, T, T, WAKING_MS)).toBeUndefined();
    expect(wakingPhase("personal", undefined, T, T, WAKING_MS)).toBeUndefined();
  });

  it("is a personal agent's alone: Ripper's machine, the content machine's and one whose product nobody says never show it, starting or woken", () => {
    for (const product of ["ripper", "content", null, undefined]) {
      expect(wakingPhase(product, { state: "starting", lastSeenAt: null }, undefined, T, WAKING_MS)).toBeUndefined();
      expect(wakingPhase(product, { state: "running", lastSeenAt: T - 1 }, T, T + 1000, WAKING_MS)).toBeUndefined();
    }
    // The product as the tab reads it: the order service's word first, then the agent's config, then this computer's record.
    const store = { machine: () => undefined };
    const agent = { pubkey: AGENT, config: undefined };
    expect(machineProduct(agent, store, { product: "ripper" } as never)).toBe("ripper");
    expect(machineProduct(agent, store, { product: null } as never)).toBeUndefined();
  });

  it("stands still with reduced motion on: every animation of the card is switched off there", () => {
    const reduced = CREATE_CSS.slice(CREATE_CSS.lastIndexOf("@media (prefers-reduced-motion: reduce)"));
    const animated = [...CREATE_CSS.matchAll(/(\.gp-waking[^{]*)\{[^}]*animation: gp-waking/g)].map((m) => m[1]!.trim());
    expect(animated.length).toBe(3);
    for (const selector of [".gp-waking-bar > span", '.gp-waking[data-phase="online"] .gp-waking-bar > span', ".gp-waking-dots::after"]) {
      expect(animated).toContain(selector);
      expect(reduced).toContain(selector);
    }
    expect(reduced.match(/animation: none/g)?.length).toBe(2);
  });
});
