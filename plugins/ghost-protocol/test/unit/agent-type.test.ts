import { afterEach, describe, expect, it } from "vitest";
import { agentType } from "../../src/agent-type";
import { NOT_STARTED, START_RUNNING, STOP_NOT_HERE } from "../../src/content/machine";
import { NAME_PROBLEM } from "../../src/content/name";
import { createContentStore, scopeOf } from "../../src/content/store";
import { createBook } from "../../src/gp/book";
import { CreateError } from "../../src/gp/flow";
import { CLAUDE_LEADS, WORDS } from "../../src/gp/constants";
import { createProgress, createSecrets } from "../../src/gp/progress";
import { authOf, hostFrom, OWNER, RELAY, SIGNAL, TOKEN } from "./support";
import { createFakeDocker, type FakeDocker, type ScenarioInput } from "../fake-docker/index.mjs";
import * as cm from "./support/content-host";

// The registered type, driven the way Buzz drives it: `provision`, then `activate`, with the process the host would start made from the
// fake docker.

const fakes: FakeDocker[] = [];
afterEach(() => {
  for (const fake of fakes.splice(0)) fake.cleanup();
});

function setup(scenario: ScenarioInput = "ok", options: { ready?: boolean; spawn?: boolean } = {}) {
  const fake = createFakeDocker({ scenario });
  fakes.push(fake);
  const { host, calls } = hostFrom(fake);
  const memory = new Map<string, string>();
  const storage = { getItem: (key: string) => memory.get(key) ?? null, setItem: (key: string, value: string) => void memory.set(key, value) };
  const progress = createProgress();
  const secrets = createSecrets();
  const book = createBook(() => storage);
  const content = createContentStore(() => storage);
  const relay = { snapshot: () => (options.ready === false ? { status: "connecting" } : { status: "ready", session: { viewer: OWNER } }) };
  const type = agentType({ host: options.spawn === false ? {} : (host as never), relay, progress, secrets, book, content, CreateConfiguration: undefined, Create: undefined });
  return { fake, calls, progress, secrets, book, type, memory };
}

const config = { place: "local", selfUpdate: true, claudeWay: "token" } as const;
const provisionInput = (over: Record<string, unknown> = {}) => ({ name: "Maple", community: RELAY, config, signal: SIGNAL, ...over });
const activateInput = (pubkey: string, over: Record<string, unknown> = {}) => ({ pubkey, name: "Maple", community: RELAY, auth: authOf() as never, config, signal: SIGNAL, ...over });

describe("the type", () => {
  it("is a Remote type with the four steps Buzz needs, and a starting config that asks both questions", () => {
    const { type } = setup();
    // The title is what Buzz's Harness row shows; the id is the key of every agent made before the title changed, so it stays.
    expect(type).toMatchObject({ id: "ghost-protocol", title: "Megatech" });
    expect(Object.keys(type.remote).sort()).toEqual(["activate", "interrupt", "profile", "provision", "remove"]);
    expect(type.defaults()).toEqual({ config: { place: "local", selfUpdate: null, claudeWay: CLAUDE_LEADS } });
    expect(type.defaults().config).not.toHaveProperty("machine");
    expect(type.summary?.({})).toBe("On this computer");
    expect(type.summary?.({ config: { ...type.defaults().config, machine: "content" } })).toBe("Content machine, hosted by Megatech");
    expect(type.summary?.({ config: { ...type.defaults().config, machine: "content", product: "ripper" } })).toBe("Ripper, hosted by Megatech");
  });

  it("offers Ripper and a hosted personal agent: the content machine is retired, and an agent already made as one is still named as one", () => {
    const { type } = setup();
    expect(type.description).toBe("Megatech agents: your personal GHOST Protocol agent, running in Docker on this computer or hosted by Megatech, or Ripper, hosted by Megatech.");
    expect(type.description).not.toMatch(/content machine/i);
  });

  it("goes from the form's answers to a running agent, and back to nothing", async () => {
    const { type, secrets, book, calls, fake } = setup();
    secrets.setToken(TOKEN);
    const { pubkey } = await type.remote.provision(provisionInput());
    expect(pubkey).toMatch(/^[0-9a-f]{64}$/);
    expect(book.get(pubkey)).toBe("maple");
    await type.remote.activate(activateInput(pubkey));
    expect(Object.keys(fake.state().containers).sort()).toEqual(["gp-maple", "gp-maple.updater"]);
    // Every process it asked the host for is one the manifest declares, and every call was a method call on the host.
    expect(calls.length).toBeGreaterThan(10);
    expect(calls.every((call) => call.onHost)).toBe(true);

    await type.remote.remove({ pubkey, community: RELAY, signal: SIGNAL });
    expect(fake.state().containers).toEqual({});
    expect(fake.state().volumes).toEqual({});
    expect(book.get(pubkey)).toBeUndefined();
  });

  it("makes the agent for the person who is signed in, and for nobody else", async () => {
    const { type, fake } = setup();
    await type.remote.provision(provisionInput());
    const init = fake.calls().find((call) => call.argv[0] === "run" && call.argv.includes("init"));
    expect(init?.argv.slice(-2)).toEqual(["--owner", OWNER]);
    expect(init?.argv).toContain(RELAY);
  });

  it("does not start while the community is not ready, or the signed-in key is not one", async () => {
    const notReady = setup("ok", { ready: false });
    await expect(notReady.type.remote.provision(provisionInput())).rejects.toThrow(/Connect to your community and sign in/);
    expect(notReady.calls).toEqual([]);

    const fake = createFakeDocker({ scenario: "ok" });
    fakes.push(fake);
    const type = agentType({
      host: hostFrom(fake).host as never,
      relay: { snapshot: () => ({ status: "ready", session: { viewer: "NPUB1" } }) },
      progress: createProgress(),
      secrets: createSecrets(),
      book: createBook(() => undefined),
      content: createContentStore(() => undefined),
      CreateConfiguration: undefined,
      Create: undefined,
    });
    await expect(type.remote.provision(provisionInput())).rejects.toBeInstanceOf(CreateError);
    expect(fake.calls()).toEqual([]);
  });

  it("answers the old Hosted setting with what to choose instead, and refuses an unanswered question, before it runs anything", async () => {
    const { type, calls } = setup();
    await expect(type.remote.provision(provisionInput({ config: { ...config, place: "hosted" } }))).rejects.toThrow(WORDS.oldHosted);
    await expect(type.remote.activate(activateInput("a".repeat(64), { config: { ...config, place: "hosted" } }))).rejects.toThrow(WORDS.oldHosted);
    // A saved agent with that setting is still listed as what it is.
    expect(type.summary?.({ config: { ...config, place: "hosted" } })).toBe("On this computer");
    await expect(type.remote.provision(provisionInput({ config: { ...config, selfUpdate: null } }))).rejects.toThrow(/Answer the question about updating itself/);
    await expect(type.remote.provision(provisionInput({ config: undefined }))).rejects.toThrow(/Choose where/);
    await expect(type.remote.provision(provisionInput({ config: { ...config, claudeWay: "email" } }))).rejects.toThrow(/Choose how to sign in/);
    await expect(type.remote.activate(activateInput("a".repeat(64), { config: { ...config, selfUpdate: null } }))).rejects.toThrow(/Answer the question/);
    expect(calls).toEqual([]);
  });

  it("runs no docker for a content machine, and makes none before its order is paid: no order in the config, no call", async () => {
    const { type, calls, fake, book } = setup();
    for (const machine of [{ ...config, machine: "content" }, { place: "hosted", machine: "content" }, { machine: "content" }, { machine: "content", orderId: "not-an-id" }]) {
      await expect(type.remote.provision(provisionInput({ config: machine }))).rejects.toThrow("Buy the content machine first: Create agent waits until the order is paid.");
      await expect(type.remote.activate(activateInput("a".repeat(64), { config: machine }))).rejects.toThrow("Buy the content machine first");
    }
    await expect(type.remote.provision(provisionInput({ config: { ...config, machine: "other" } }))).rejects.toThrow("Choose which agent to make.");
    expect(calls).toEqual([]);
    expect(fake.calls()).toEqual([]);
    expect(fake.state().containers).toEqual({});
    expect(book.get("a".repeat(64))).toBeUndefined();
  });

  it("says so in the web build, which cannot start a program", async () => {
    const { type } = setup("ok", { spawn: false });
    await expect(type.remote.provision(provisionInput())).rejects.toThrow("This Buzz cannot start programs. Use the Buzz desktop app.");
  });

  it("starts no helper after a no", async () => {
    const { type, secrets, fake } = setup("no-self-update");
    secrets.setToken(TOKEN);
    const noConfig = { ...config, selfUpdate: false };
    const { pubkey } = await type.remote.provision(provisionInput({ config: noConfig }));
    await type.remote.activate(activateInput(pubkey, { config: noConfig }));
    expect(Object.keys(fake.state().containers)).toEqual(["gp-maple"]);
  });

  it("removes nothing it cannot tell is the agent's", async () => {
    const { type, calls } = setup();
    await type.remote.remove({ pubkey: "f".repeat(64), community: RELAY, signal: SIGNAL });
    expect(calls).toEqual([]);
  });

  it("has no profile to publish and makes no call for one", async () => {
    const { type, calls } = setup();
    await type.remote.profile({ pubkey: "a".repeat(64), community: RELAY, name: "Maple", signal: SIGNAL });
    expect(calls).toEqual([]);
  });

  it("keeps the pair of key and name only as text it can read back, and ignores anything else in that storage", async () => {
    const { book, memory } = setup();
    memory.set("megatech.ghost-protocol.agents", JSON.stringify({ [`${"a".repeat(64)}`]: "maple", nothex: "x", [`${"b".repeat(64)}`]: "Not A Slug", [`${"c".repeat(64)}`]: 5 }));
    expect(book.get("a".repeat(64))).toBe("maple");
    expect(book.get("b".repeat(64))).toBeUndefined();
    expect(book.get("c".repeat(64))).toBeUndefined();
    memory.set("megatech.ghost-protocol.agents", "{not json");
    expect(book.get("a".repeat(64))).toBeUndefined();
    book.set("a".repeat(64), "maple");
    expect(book.get("a".repeat(64))).toBe("maple");
  });
});

// The content machine, driven the way Buzz drives it, against a host whose requests answer as the order service's contract says.
describe("the type, for a content machine", () => {
  const paid = { place: "local", selfUpdate: null, claudeWay: "token", machine: "content", orderId: cm.ORDER } as const;
  const AUTH = ["auth", cm.OWNER, "", cm.SIG] as const;
  const signIn = { "POST /v1/identity/challenge": cm.json(200, cm.challengeBody()), "POST /v1/identity/verify": cm.json(200, cm.sessionBody()) };

  function contentSetup(routes: cm.Routes, viewer = cm.OWNER) {
    const fake = cm.contentHost({ ...signIn, ...routes });
    const { memory, storage } = cm.memoryStorage();
    const content = createContentStore(storage);
    const type = agentType({
      host: fake.host,
      relay: { snapshot: () => ({ status: "ready", session: { viewer } }) },
      progress: createProgress(),
      secrets: createSecrets(),
      book: createBook(storage),
      content,
      CreateConfiguration: undefined,
      Create: undefined,
    });
    return { ...fake, type, content, memory };
  }
  const input = (over: Record<string, unknown> = {}) => ({ name: "Reels", community: cm.COMMUNITY, config: paid, signal: SIGNAL, ...over });

  it("provision claims the machine of the paid order for this community and returns its key; the purchase stays until activate", async () => {
    const { type, sent, signed, content, spawned } = contentSetup({ "POST /v1/machines": cm.json(201, cm.machineBody()) });
    content.setPurchase(scopeOf(cm.COMMUNITY, cm.OWNER), { orderId: cm.ORDER });
    expect(await type.remote.provision(input())).toEqual({ pubkey: cm.AGENT });
    expect(sent.map((s) => `${s.method} ${s.url}`)).toEqual([
      `POST ${cm.API}/v1/identity/challenge`,
      `POST ${cm.API}/v1/identity/verify`,
      `POST ${cm.API}/v1/machines`,
    ]);
    expect(sent[2]?.body).toEqual({ orderId: cm.ORDER, relayUrl: cm.COMMUNITY, name: "Reels" });
    expect(sent[2]?.headers.authorization).toBe(`Bearer ${cm.TOKEN}`);
    // Buzz signed the code's digest for the session, and nothing else yet: the agent's own attestation is Buzz's, between the two steps.
    expect(signed).toEqual(["3f6ef8b81165ce5f174cd8184ca774b4b091ba4f9ab2ff71026f2ee9761e296a"]);
    expect(content.machine(cm.AGENT)).toEqual({ community: cm.COMMUNITY, orderId: cm.ORDER });
    // Kept: if activate fails, Back still shows the paid order.
    expect(content.purchase(scopeOf(cm.COMMUNITY, cm.OWNER))).toEqual({ orderId: cm.ORDER });
    expect(spawned).toEqual([]);
  });

  it("provision sends the name typed in New agent, trimmed, and a name the order service would refuse is refused first, with no call and the order kept", async () => {
    const { type, sent, content } = contentSetup({ "POST /v1/machines": cm.json(201, cm.machineBody()) });
    const scope = scopeOf(cm.COMMUNITY, cm.OWNER);
    content.setPurchase(scope, { orderId: cm.ORDER });
    for (const name of ["", "   ", "x".repeat(65), "two\nlines", "tab\there"]) {
      await expect(type.remote.provision(input({ name }))).rejects.toThrow(NAME_PROBLEM);
      await expect(type.remote.provision(input({ name }))).rejects.toBeInstanceOf(CreateError);
    }
    expect(sent).toEqual([]);
    expect(content.purchase(scope)).toEqual({ orderId: cm.ORDER });
    await type.remote.provision(input({ name: "  my-agent " }));
    expect(sent.at(-1)?.body).toEqual({ orderId: cm.ORDER, relayUrl: cm.COMMUNITY, name: "my-agent" });
    await type.remote.provision(input({ name: "🎬".repeat(64) }));
    expect((sent.at(-1)?.body as { name: string }).name).toBe("🎬".repeat(64));
  });

  it("a content machine whose order is not paid is told so before its name is looked at", async () => {
    const { type, sent } = contentSetup({});
    await expect(type.remote.provision(input({ name: "", config: { ...paid, orderId: undefined } }))).rejects.toThrow("Buy the content machine first");
    expect(sent).toEqual([]);
  });

  it("activate spends the purchase of its own order once the machine starts, and leaves a newer purchase alone", async () => {
    const scope = scopeOf(cm.COMMUNITY, cm.OWNER);
    const failing = contentSetup({ [`POST /v1/machines/${cm.AGENT}/activate`]: cm.fail(502, "provisioner_unavailable") });
    failing.content.setPurchase(scope, { orderId: cm.ORDER });
    await expect(failing.type.remote.activate({ pubkey: cm.AGENT, name: "Reels", community: cm.COMMUNITY, auth: AUTH, config: paid, signal: SIGNAL })).rejects.toThrow(NOT_STARTED);
    expect(failing.content.purchase(scope)).toEqual({ orderId: cm.ORDER });

    const { type, content } = contentSetup({ [`POST /v1/machines/${cm.AGENT}/activate`]: cm.json(200, cm.machineBody("starting")) });
    content.setPurchase(scope, { orderId: cm.ORDER });
    await type.remote.activate({ pubkey: cm.AGENT, name: "Reels", community: cm.COMMUNITY, auth: AUTH, config: paid, signal: SIGNAL });
    expect(content.purchase(scope)).toBeUndefined();

    const newer = "99999999-2222-4333-8444-555555555555";
    content.setPurchase(scope, { code: cm.CODE, codeExpiresAt: 1, orderId: newer });
    await type.remote.activate({ pubkey: cm.AGENT, name: "Reels", community: cm.COMMUNITY, auth: AUTH, config: paid, signal: SIGNAL });
    expect(content.purchase(scope)).toEqual({ code: cm.CODE, codeExpiresAt: 1, orderId: newer });
  });

  it("provision and activate can be called again, as Buzz does after a failure: the same machine, and one session for both", async () => {
    const { type, sent } = contentSetup({
      "POST /v1/machines": [cm.json(201, cm.machineBody()), cm.json(200, cm.machineBody())],
      [`POST /v1/machines/${cm.AGENT}/activate`]: cm.json(200, cm.machineBody("starting")),
    });
    expect((await type.remote.provision(input())).pubkey).toBe(cm.AGENT);
    expect((await type.remote.provision(input())).pubkey).toBe(cm.AGENT);
    await type.remote.activate({ pubkey: cm.AGENT, name: "Reels", community: cm.COMMUNITY, auth: AUTH, config: paid, signal: SIGNAL });
    await type.remote.activate({ pubkey: cm.AGENT, name: "Reels", community: cm.COMMUNITY, auth: AUTH, config: paid, signal: SIGNAL });
    expect(sent.filter((s) => s.path === "/v1/identity/verify")).toHaveLength(1);
    const activations = sent.filter((s) => s.path.endsWith("/activate"));
    expect(activations.map((s) => s.body)).toEqual([{ attestation: [...AUTH] }, { attestation: [...AUTH] }]);
    expect(activations.every((s) => s.timeoutMs === 180_000)).toBe(true);
  });

  it("a second try after a failed start: the same order gets the new machine the order service made, and that one starts", async () => {
    const second = "c".repeat(64);
    const { type, content } = contentSetup({
      "POST /v1/machines": [cm.json(201, cm.machineBody()), cm.json(201, { ...cm.machineBody(), machine: { ...cm.machineBody().machine, agentPubkey: second } })],
      [`POST /v1/machines/${cm.AGENT}/activate`]: cm.fail(502, "provisioner_unavailable"),
      [`POST /v1/machines/${second}/activate`]: cm.json(200, { ...cm.machineBody("starting"), machine: { ...cm.machineBody("starting").machine, agentPubkey: second } }),
    });
    const scope = scopeOf(cm.COMMUNITY, cm.OWNER);
    content.setPurchase(scope, { orderId: cm.ORDER });
    const start = (pubkey: string) => type.remote.activate({ pubkey, name: "Reels", community: cm.COMMUNITY, auth: AUTH, config: paid, signal: SIGNAL });
    expect((await type.remote.provision(input())).pubkey).toBe(cm.AGENT);
    await expect(start(cm.AGENT)).rejects.toThrow(NOT_STARTED);
    expect(NOT_STARTED).toMatch(/While your order runs, you can make the agent again/);
    expect(NOT_STARTED).not.toMatch(/cannot be started|refund/i);
    expect(content.purchase(scope)).toEqual({ orderId: cm.ORDER });
    expect((await type.remote.provision(input())).pubkey).toBe(second);
    await start(second);
    expect(content.purchase(scope)).toBeUndefined();
  });

  it("says plainly when the machine did not start and that the order can be used again, and when a removal meets a start still running", async () => {
    const { type, content } = contentSetup({
      [`POST /v1/machines/${cm.AGENT}/activate`]: cm.fail(409, "conflict"),
      [`DELETE /v1/machines/${cm.AGENT}`]: cm.fail(409, "conflict"),
    });
    await expect(type.remote.activate({ pubkey: cm.AGENT, name: "Reels", community: cm.COMMUNITY, auth: AUTH, config: paid, signal: SIGNAL })).rejects.toThrow(NOT_STARTED);
    content.setMachine(cm.AGENT, { community: cm.COMMUNITY, orderId: cm.ORDER });
    await expect(type.remote.remove({ pubkey: cm.AGENT, community: cm.COMMUNITY, signal: SIGNAL })).rejects.toThrow(START_RUNNING);
    expect(content.machine(cm.AGENT)).toBeDefined();
  });

  it("passes on the order service's refusals of the order in its own words", async () => {
    for (const [error, status, words] of [
      ["not_paid", 409, "The order is not paid yet."],
      ["order_closed", 409, "That order is closed (ended, expired or failed). Buy again."],
      ["not_allowed", 403, "Your Megatech account is not on the list for content machines yet."],
      ["not_found", 404, "Megatech has no such order or machine for your Buzz key."],
    ] as const) {
      const { type, content } = contentSetup({ "POST /v1/machines": cm.fail(status, error) });
      await expect(type.remote.provision(input())).rejects.toThrow(words);
      expect(content.machine(cm.AGENT)).toBeUndefined();
    }
  });

  it("remove retires a content machine this computer knows, and forgets it; it touches no docker", async () => {
    const { type, sent, content, spawned } = contentSetup({ [`DELETE /v1/machines/${cm.AGENT}`]: cm.json(200, { ok: true }) });
    content.setMachine(cm.AGENT, { community: cm.COMMUNITY, orderId: cm.ORDER });
    await type.remote.remove({ pubkey: cm.AGENT, community: cm.COMMUNITY, signal: SIGNAL });
    expect(sent.map((s) => `${s.method} ${s.path}`).pop()).toBe(`DELETE /v1/machines/${cm.AGENT}`);
    expect(sent.at(-1)?.timeoutMs).toBe(180_000);
    expect(content.machine(cm.AGENT)).toBeUndefined();
    expect(spawned).toEqual([]);
  });

  it("interrupt is Buzz's Stop on a machine this computer knows: Megatech is asked as the owner with the conversation Buzz named, true says it was kept, false that nothing could be running; it touches no docker", async () => {
    const place = { channelId: "0f0f0f0f-1111-4222-8333-444444444444", threadRootId: "ab".repeat(32) };
    const { type, sent, content, spawned } = contentSetup({ [`POST /v1/machines/${cm.AGENT}/interrupt`]: cm.json(200, { ok: true, queued: true }) });
    content.setMachine(cm.AGENT, { community: cm.COMMUNITY, orderId: cm.ORDER });
    expect(await type.remote.interrupt?.({ pubkey: cm.AGENT, community: cm.COMMUNITY, ...place, signal: SIGNAL })).toBe(true);
    expect(sent.map((s) => `${s.method} ${s.path}`).pop()).toBe(`POST /v1/machines/${cm.AGENT}/interrupt`);
    expect(sent.at(-1)?.body).toEqual(place);
    expect(sent.at(-1)?.headers.authorization).toBe(`Bearer ${cm.TOKEN}`);
    expect(content.machine(cm.AGENT)).toBeDefined();
    expect(spawned).toEqual([]);
    const idle = contentSetup({ [`POST /v1/machines/${cm.AGENT}/interrupt`]: cm.json(200, { ok: true, queued: false }) });
    idle.content.setMachine(cm.AGENT, { community: cm.COMMUNITY, orderId: cm.ORDER });
    expect(await idle.type.remote.interrupt?.({ pubkey: cm.AGENT, community: cm.COMMUNITY, ...place, signal: SIGNAL })).toBe(false);
  });

  it("interrupt says what Megatech refused, and for an agent Megatech does not host it says so and asks nobody", async () => {
    const place = { channelId: "0f0f0f0f-1111-4222-8333-444444444444", threadRootId: "ab".repeat(32) };
    const refused = contentSetup({ [`POST /v1/machines/${cm.AGENT}/interrupt`]: cm.json(404, { ok: false, error: "not_found" }) });
    refused.content.setMachine(cm.AGENT, { community: cm.COMMUNITY, orderId: cm.ORDER });
    await expect(refused.type.remote.interrupt?.({ pubkey: cm.AGENT, community: cm.COMMUNITY, ...place, signal: SIGNAL })).rejects.toThrow();
    const local = contentSetup({});
    const before = local.sent.length;
    await expect(local.type.remote.interrupt?.({ pubkey: "f".repeat(64), community: cm.COMMUNITY, ...place, signal: SIGNAL })).rejects.toThrow(STOP_NOT_HERE);
    expect(local.sent.length).toBe(before);
    expect(local.spawned).toEqual([]);
  });

  it("calls the staging order service for a community under megatech-staging.systems", async () => {
    const { type, sent } = contentSetup({ "POST /v1/machines": cm.json(201, cm.machineBody()) });
    await type.remote.provision(input({ community: "wss://relay.megatech-staging.systems" }));
    expect(sent.every((s) => s.url.startsWith("https://content-api.megatech-staging.systems/v1/"))).toBe(true);
    expect(sent.at(-1)?.body).toEqual({ orderId: cm.ORDER, relayUrl: "wss://relay.megatech-staging.systems", name: "Reels" });
  });

  it("needs the owner signed in, and Buzz's signature in that owner's name", async () => {
    const notReady = cm.contentHost(signIn);
    const type = agentType({
      host: notReady.host,
      relay: { snapshot: () => ({ status: "connecting" }) },
      progress: createProgress(),
      secrets: createSecrets(),
      book: createBook(() => undefined),
      content: createContentStore(() => undefined),
      CreateConfiguration: undefined,
      Create: undefined,
    });
    await expect(type.remote.provision(input())).rejects.toThrow(/Connect to your community and sign in/);
    expect(notReady.sent).toEqual([]);
  });
});
