import { describe, expect, it } from "vitest";
import { buyUrl, communityOf, STAGES, stageFor } from "../../src/content/stage";
import { createContentStore, scopeOf } from "../../src/content/store";
import manifest from "../../manifest.json" with { type: "json" };
import { AGENT, CODE, COMMUNITY, memoryStorage, ORDER, OWNER, TOKEN } from "./support/content-host";

// Where a content machine is bought and run, and what this computer keeps of it.

describe("the stage", () => {
  it("is staging for a community under megatech-staging.systems, production for every other, unless a tester's override says", () => {
    expect(stageFor("wss://relay.megatech-staging.systems")).toBe("staging");
    expect(stageFor("wss://a.b.megatech-staging.systems/path")).toBe("staging");
    expect(stageFor("wss://megatech-staging.systems")).toBe("staging");
    expect(stageFor("wss://relay.megatech.systems")).toBe("production");
    expect(stageFor("wss://megatech-staging.systems.example.com")).toBe("production");
    expect(stageFor("wss://notmegatech-staging.systems")).toBe("production");
    expect(stageFor("not a url")).toBe("production");
    expect(stageFor("wss://relay.megatech.systems", "staging")).toBe("staging");
    expect(stageFor("wss://relay.megatech-staging.systems", "production")).toBe("production");
    expect(stageFor("wss://relay.megatech.systems", "nonsense")).toBe("production");
  });

  it("names the order service, the site and the bucket of each stage, and the manifest declares each origin a call goes to", () => {
    expect(STAGES.production.api).toBe("https://content-api.megatech.systems");
    expect(STAGES.staging.api).toBe("https://content-api.megatech-staging.systems");
    expect(STAGES.production.site).toBe("https://megatech.systems");
    expect(STAGES.staging.site).toBe("https://megatech-staging.systems");
    const origins = [STAGES.production.api, STAGES.staging.api, STAGES.production.media, STAGES.staging.media];
    expect([...manifest.host.networkOrigins].sort()).toEqual([...origins].sort());
  });

  it("gives the buy page for a code", () => {
    expect(buyUrl("production", CODE)).toBe(`https://megatech.systems/buy/content-machine/?code=${CODE}`);
    expect(buyUrl("staging", CODE)).toBe(`https://megatech-staging.systems/buy/content-machine/?code=${CODE}`);
  });

  it("writes a community's origin the way Buzz hands it to a type: wss, lower-case host, no trailing slash", () => {
    expect(communityOf("https://Relay.Example.com/")).toBe("wss://relay.example.com");
    expect(communityOf("wss://relay.example.com")).toBe("wss://relay.example.com");
    expect(communityOf("https://relay.example.com:8443/team/")).toBe("wss://relay.example.com:8443/team");
  });
});

describe("the content store", () => {
  it("keeps a session and a purchase per community and owner, and the content machines by key", () => {
    const { storage } = memoryStorage();
    const store = createContentStore(storage);
    const scope = scopeOf(COMMUNITY, OWNER);
    let changes = 0;
    store.subscribe(() => changes++);
    store.setSession(scope, { token: TOKEN, pubkey: OWNER, expiresAt: 5 });
    store.setPurchase(scope, { code: CODE, codeExpiresAt: 7 });
    store.setPurchase(scope, { ...store.purchase(scope), orderId: ORDER });
    store.setMachine(AGENT, { community: COMMUNITY, orderId: ORDER });
    expect(store.session(scope)).toEqual({ token: TOKEN, pubkey: OWNER, expiresAt: 5 });
    expect(store.purchase(scope)).toEqual({ code: CODE, codeExpiresAt: 7, orderId: ORDER });
    expect(store.purchase(scopeOf("wss://other.example.com", OWNER))).toBeUndefined();
    expect(store.machine(AGENT)).toEqual({ community: COMMUNITY, orderId: ORDER });
    store.clearPurchase(scope);
    store.clearSession(scope);
    store.deleteMachine(AGENT);
    expect([store.purchase(scope), store.session(scope), store.machine(AGENT)]).toEqual([undefined, undefined, undefined]);
    expect(changes).toBe(7);
    expect(store.version()).toBe(7);
  });

  it("drops whatever in that storage is not of the right shape, and survives text that is not JSON", () => {
    const { memory, storage } = memoryStorage();
    const store = createContentStore(storage);
    memory.set(
      "megatech.ghost-protocol.content",
      JSON.stringify({
        sessions: { a: { token: "short", pubkey: OWNER, expiresAt: 1 }, b: { token: TOKEN, pubkey: OWNER, expiresAt: 1 } },
        purchases: { a: { code: "nothex", codeExpiresAt: 1 }, b: { orderId: ORDER }, c: { orderId: "nope" } },
        machines: { nothex: { community: COMMUNITY, orderId: ORDER }, [AGENT]: { community: COMMUNITY, orderId: ORDER } },
      }),
    );
    expect(store.session("a")).toBeUndefined();
    expect(store.session("b")?.token).toBe(TOKEN);
    expect(store.purchase("a")).toBeUndefined();
    expect(store.purchase("b")).toEqual({ orderId: ORDER });
    expect(store.purchase("c")).toBeUndefined();
    expect(store.machine("nothex")).toBeUndefined();
    expect(store.machine(AGENT)).toEqual({ community: COMMUNITY, orderId: ORDER });
    memory.set("megatech.ghost-protocol.content", "{not json");
    expect(store.machine(AGENT)).toBeUndefined();
  });
});
