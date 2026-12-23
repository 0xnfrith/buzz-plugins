import { describe, expect, it } from "vitest";
import { agentType } from "../../src/agent-type";
import type { Machine } from "../../src/content/api";
import { CLAIM_REFUSED, NO_CLAIM_CODE } from "../../src/content/machine";
import { hasMedia, machineProduct } from "../../src/ui/ContentTab";
import { buyUrl } from "../../src/content/stage";
import { createHosted } from "../../src/content/hosted";
import { claimCodeOf, createContentStore, scopeOf } from "../../src/content/store";
import { createBook } from "../../src/gp/book";
import { CLAIM_NOT_ENTERED, contentFrom, productOf, withClaim, withProduct, type Config } from "../../src/gp/config";
import { createProgress, createSecrets } from "../../src/gp/progress";
import { SIGNAL } from "./support";
import * as cm from "./support/content-host";

// A hosted personal agent: bought by its owner like Ripper, on its own page, or redeemed from a claim code that someone else bought for the owner. The code stays on this computer, never in the config Buzz may sync.

const CODE = "0123456789ABCDEFGHJKMNPQRS";
const start: Config = { place: "local", selfUpdate: null, claudeWay: "token" };

describe("the config of a hosted personal agent", () => {
  it("is its own product, bought on its own page, and choosing another product drops its order and its claim", () => {
    const personal = withProduct(start, "personal");
    expect(personal).toEqual({ ...start, machine: "content", product: "personal" });
    expect(productOf(personal)).toBe("personal");
    expect(productOf({ machine: "content", product: "other" })).toBe("content");
    expect(withProduct({ ...personal, orderId: cm.ORDER, claim: true }, "personal")).toEqual({ ...personal, orderId: cm.ORDER, claim: true });
    expect(withProduct({ ...personal, orderId: cm.ORDER, claim: true }, "ripper")).toEqual({ ...start, machine: "content", product: "ripper" });
    expect(buyUrl("staging", "abc", "personal")).toMatch(/\/buy\/personal\/\?code=abc$/);
  });

  it("is made from a claim, or from a paid order, and a claim of any other product is not a claim", () => {
    const claimed = withClaim(start, true);
    expect(claimed).toEqual({ ...start, machine: "content", product: "personal", claim: true });
    expect(contentFrom(claimed)).toEqual({ claim: true });
    expect(withClaim({ ...claimed, orderId: cm.ORDER }, false)).toEqual({ ...start, machine: "content", product: "personal" });
    expect(contentFrom({ machine: "content", product: "ripper", claim: true })).toEqual({ problem: "Buy the content machine first: Create agent waits until the order is paid." });
    expect(contentFrom({ machine: "content", product: "personal", orderId: cm.ORDER })).toEqual({ orderId: cm.ORDER });
    expect(CLAIM_NOT_ENTERED).toMatch(/claim code/);
  });
});

describe("a claim code as it is typed", () => {
  it("is read the way Megatech reads it, and anything else is no code", () => {
    expect(claimCodeOf(CODE)).toBe(CODE);
    expect(claimCodeOf("01234-56789-abcde-fghjk-mnpqr-s")).toBe(CODE);
    expect(claimCodeOf(" O1234 56789 ABCDE FGHJK MNPQR S ")).toBe(CODE);
    expect(claimCodeOf("i1234-56789-ABCDE-FGHJK-MNPQR-S")).toBe(`11234${CODE.slice(5)}`);
    for (const bad of ["", "U".repeat(26), "0".repeat(25), "0".repeat(27), "x".repeat(65)]) expect(claimCodeOf(bad), bad).toBeUndefined();
  });

  it("is kept on this computer with the purchase, and a stored code of the wrong shape is dropped", () => {
    const { memory, storage } = cm.memoryStorage();
    const store = createContentStore(storage);
    store.setPurchase("s", { claimCode: CODE });
    expect(store.purchase("s")).toEqual({ claimCode: CODE });
    store.setPurchase("s", { claimCode: CODE, orderId: cm.ORDER, product: "personal" });
    expect(store.purchase("s")).toEqual({ claimCode: CODE, orderId: cm.ORDER, product: "personal" });
    memory.set("megatech.ghost-protocol.content", JSON.stringify({ purchases: { s: { claimCode: "not-a-code" } } }));
    expect(store.purchase("s")).toBeUndefined();
  });
});

describe("the type, for a hosted personal agent", () => {
  const claimed = withClaim(start, true);
  const signIn = { "POST /v1/identity/challenge": cm.json(200, cm.challengeBody()), "POST /v1/identity/verify": cm.json(200, cm.sessionBody()) };
  function setup(routes: cm.Routes) {
    const fake = cm.contentHost({ ...signIn, ...routes });
    const { storage } = cm.memoryStorage();
    const content = createContentStore(storage);
    const book = createBook(storage);
    const hosted = createHosted({ host: fake.host, store: content, book, owner: () => cm.OWNER, now: () => Date.now() });
    const type = agentType({ host: fake.host, relay: { snapshot: () => ({ status: "ready", session: { viewer: cm.OWNER } }) }, progress: createProgress(), secrets: createSecrets(), book, content, hosted, CreateConfiguration: undefined, Create: undefined });
    return { ...fake, type, content };
  }
  const scope = scopeOf(cm.COMMUNITY, cm.OWNER);
  const input = (over: Record<string, unknown> = {}) => ({ name: "Pal", community: cm.COMMUNITY, config: claimed, signal: SIGNAL, ...over });
  const redeemed = (state = "created") => cm.json(201, { ...cm.machineBody(state), orderId: cm.ORDER });

  it("provision redeems the claim code this computer holds for a machine of the owner's, and keeps the order so activate can spend it", async () => {
    const { type, sent, content } = setup({ "POST /v1/claims/redeem": redeemed() });
    content.setPurchase(scope, { claimCode: CODE });
    expect(await type.remote.provision(input())).toEqual({ pubkey: cm.AGENT });
    expect(sent.map((s) => `${s.method} ${s.url}`)).toEqual([`POST ${cm.API}/v1/identity/challenge`, `POST ${cm.API}/v1/identity/verify`, `POST ${cm.API}/v1/claims/redeem`]);
    expect(sent[2]?.body).toEqual({ code: CODE, relayUrl: cm.COMMUNITY, name: "Pal" });
    expect(sent[2]?.headers.authorization).toBe(`Bearer ${cm.TOKEN}`);
    // Kept as a personal agent, so its tab shows it only what is its own.
    expect(content.machine(cm.AGENT)).toEqual({ community: cm.COMMUNITY, orderId: cm.ORDER, product: "personal", stage: "production" });
    expect(content.purchase(scope)).toEqual({ claimCode: CODE, orderId: cm.ORDER, product: "personal" });
    // The config Buzz keeps never held the code.
    expect(JSON.stringify(claimed)).not.toContain(CODE);
  });

  it("activate starts it with the owner's tag and spends the claim, as for a bought machine", async () => {
    const { type, content } = setup({ "POST /v1/claims/redeem": redeemed(), [`POST /v1/machines/${cm.AGENT}/activate`]: cm.json(200, cm.machineBody("starting")) });
    content.setPurchase(scope, { claimCode: CODE });
    await type.remote.provision(input());
    await type.remote.activate({ pubkey: cm.AGENT, name: "Pal", community: cm.COMMUNITY, auth: ["auth", cm.OWNER, "", cm.SIG] as const, config: claimed, signal: SIGNAL });
    expect(content.purchase(scope)).toBeUndefined();
    // Activate keeps what provision recorded: it is still a personal agent.
    expect(content.machine(cm.AGENT)?.product).toBe("personal");
  });

  it("with no code on this computer, nothing is sent; a code Megatech refuses is said in a claim's words, and the code is kept to try again", async () => {
    const none = setup({});
    await expect(none.type.remote.provision(input())).rejects.toThrow(NO_CLAIM_CODE);
    expect(none.sent.filter((s) => s.url.endsWith("/v1/claims/redeem"))).toEqual([]);
    const refused = setup({ "POST /v1/claims/redeem": cm.fail(400, "invalid_code") });
    refused.content.setPurchase(scope, { claimCode: CODE });
    await expect(refused.type.remote.provision(input())).rejects.toThrow(CLAIM_REFUSED);
    // It names the order service it asked: production's for a production community with no override.
    await expect(refused.type.remote.provision(input())).rejects.toThrow("This computer asked content-api.megatech.systems.");
    expect(refused.content.purchase(scope)).toEqual({ claimCode: CODE });
  });

  it("a refused code names the staging order service when the stage is staging, so a switch left on is seen", async () => {
    const staging = "wss://relay.megatech-staging.systems";
    const refused = setup({ "POST /v1/claims/redeem": cm.fail(400, "invalid_code") });
    refused.content.setPurchase(scopeOf(staging, cm.OWNER), { claimCode: CODE });
    await expect(refused.type.remote.provision(input({ community: staging }))).rejects.toThrow("This computer asked content-api.megatech-staging.systems.");
    expect(refused.sent.filter((s) => s.path === "/v1/claims/redeem").map((s) => new URL(s.url).host)).toEqual(["content-api.megatech-staging.systems"]);
  });

  it("is named as a hosted personal agent in Buzz's list", () => {
    const { type } = setup({});
    expect(type.summary?.({ config: claimed } as never)).toBe("Hosted by Megatech");
    expect(type.summary?.({ config: withProduct(start, "personal") } as never)).toBe("Hosted by Megatech");
  });
});

describe("the agent's tab, for a hosted personal agent", () => {
  const machine = (product: Machine["product"]): Machine => ({ agentPubkey: cm.AGENT, orderId: cm.ORDER, state: "running", relayUrl: cm.COMMUNITY, createdAt: 1, updatedAt: 2, lastStatus: null, lastSeenAt: null, product });
  const none = { machine: () => undefined };
  const kept = (product?: "ripper" | "personal") => ({ machine: () => ({ community: cm.COMMUNITY, orderId: cm.ORDER, ...(product ? { product } : {}) }) });

  it("knows the product from the service, then the config, then this computer's record", () => {
    const agent = { pubkey: cm.AGENT };
    expect(machineProduct(agent, kept("ripper"), machine("personal"))).toBe("personal");
    expect(machineProduct({ ...agent, config: withProduct(start, "personal") }, kept("ripper"))).toBe("personal");
    expect(machineProduct({ ...agent, config: withProduct(start, "ripper") }, kept("personal"))).toBe("ripper");
    expect(machineProduct(agent, kept("personal"))).toBe("personal");
    expect(machineProduct(agent, kept())).toBeUndefined();
    expect(machineProduct(agent, none, machine(null))).toBeUndefined();
  });

  it("shows Social accounts and Videos to Ripper and the content machine only, never to a personal agent", () => {
    expect(hasMedia("personal", machine("personal"))).toBe(false);
    expect(hasMedia("personal")).toBe(false);
    expect(hasMedia("ripper")).toBe(true);
    expect(hasMedia("content")).toBe(true);
    // Nobody says (the service answers no product, and neither the config nor this computer's record says one): neither section.
    expect(hasMedia(undefined)).toBe(false);
    expect(hasMedia(machineProduct({ pubkey: cm.AGENT }, kept(), machine(null)))).toBe(false);
  });

  it("a machine this computer made keeps its product in storage", () => {
    const { storage } = cm.memoryStorage();
    const store = createContentStore(storage);
    store.setMachine(cm.AGENT, { community: cm.COMMUNITY, orderId: cm.ORDER, product: "personal" });
    expect(createContentStore(storage).machine(cm.AGENT)).toEqual({ community: cm.COMMUNITY, orderId: cm.ORDER, product: "personal" });
  });
});
