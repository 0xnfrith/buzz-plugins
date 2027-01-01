import { afterEach, describe, expect, it } from "vitest";
import { agentType } from "../../src/agent-type";
import { createHosted } from "../../src/content/hosted";
import { DELETE_NOT_KNOWN, NOT_AGAIN, NOT_STARTED, START_RUNNING, STOP_NOT_HERE, STOP_NOT_KNOWN } from "../../src/content/machine";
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
  const hosted = createHosted({ host: host as never, store: content, book, owner: () => OWNER, now: () => Date.now(), override: () => null });
  const type = agentType({ host: options.spawn === false ? {} : (host as never), relay, progress, secrets, book, content, hosted, CreateConfiguration: undefined, Create: undefined });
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
    // Nothing known of the agent: Buzz shows the type's title for an empty line.
    expect(type.summary?.({})).toBe("");
    expect(type.summary?.({ config: { ...type.defaults().config, machine: "content" } })).toBe("Hosted by Megatech");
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
      hosted: createHosted({ host: {}, store: createContentStore(() => undefined), book: createBook(() => undefined), owner: () => "", now: () => 0 }),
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
    expect(type.summary?.({ config: { ...config, place: "hosted" } })).toBe("");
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

  it("removes nothing it cannot tell is the agent's, and a Buzz that cannot ask Megatech fails the Delete", async () => {
    const { type, calls } = setup();
    await expect(type.remote.remove({ pubkey: "f".repeat(64), community: RELAY, signal: SIGNAL })).rejects.toThrow("This Buzz cannot reach Megatech");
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
    const tick: { stage: string | null } = { stage: null };
    const book = createBook(storage);
    const hosted = createHosted({ host: fake.host, store: content, book, owner: () => viewer, now: () => Date.now(), override: () => tick.stage });
    const type = agentType({
      host: fake.host,
      relay: { snapshot: () => ({ status: "ready", session: { viewer } }) },
      progress: createProgress(),
      secrets: createSecrets(),
      book,
      content,
      hosted,
      CreateConfiguration: undefined,
      Create: undefined,
    });
    return { ...fake, type, content, memory, book, hosted, tick };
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
    expect(content.machine(cm.AGENT)).toEqual({ community: cm.COMMUNITY, orderId: cm.ORDER, stage: "production" });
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

  it("Finish setup is the second try: Buzz calls activate again for the same agent, with no new provision, and it starts", async () => {
    const { type, content, sent } = contentSetup({
      "POST /v1/machines": cm.json(201, cm.machineBody()),
      [`POST /v1/machines/${cm.AGENT}/activate`]: [cm.fail(502, "provisioner_unavailable"), cm.json(200, cm.machineBody("starting"))],
    });
    const scope = scopeOf(cm.COMMUNITY, cm.OWNER);
    content.setPurchase(scope, { orderId: cm.ORDER });
    const start = () => type.remote.activate({ pubkey: cm.AGENT, name: "Reels", community: cm.COMMUNITY, auth: AUTH, config: paid, signal: SIGNAL });
    await type.remote.provision(input());
    await expect(start()).rejects.toThrow(NOT_STARTED);
    expect(content.purchase(scope)).toEqual({ orderId: cm.ORDER });
    await start();
    expect(content.purchase(scope)).toBeUndefined();
    expect(sent.filter((s) => s.url.endsWith("/v1/machines"))).toHaveLength(1);
    for (const words of [NOT_STARTED, NOT_AGAIN]) {
      expect(words).toMatch(/Finish setup/);
      expect(words).toMatch(/[Dd]o not delete the agent first, since that ends its order/);
      expect(words).not.toMatch(/refund|New agent|order number/i);
    }
  });

  it("says plainly when the service will not start the machine now, and when a removal meets a start still running", async () => {
    const { type, content } = contentSetup({
      [`POST /v1/machines/${cm.AGENT}/activate`]: cm.fail(409, "conflict"),
      [`GET /v1/machines/${cm.AGENT}`]: cm.json(200, cm.machineBody("starting")),
      [`DELETE /v1/machines/${cm.AGENT}`]: cm.fail(409, "conflict"),
    });
    await expect(type.remote.activate({ pubkey: cm.AGENT, name: "Reels", community: cm.COMMUNITY, auth: AUTH, config: paid, signal: SIGNAL })).rejects.toThrow(NOT_AGAIN);
    content.setMachine(cm.AGENT, { community: cm.COMMUNITY, orderId: cm.ORDER });
    await expect(type.remote.remove({ pubkey: cm.AGENT, community: cm.COMMUNITY, signal: SIGNAL })).rejects.toThrow(START_RUNNING);
    expect(content.machine(cm.AGENT)).toBeDefined();
  });

  it("says why when the relay refuses the agent, and the same press starts it once the relay lets it in", async () => {
    const { type, content } = contentSetup({
      [`POST /v1/machines/${cm.AGENT}/activate`]: [cm.fail(409, "relay_refused"), cm.json(200, cm.machineBody("starting"))],
      [`GET /v1/machines/${cm.AGENT}`]: cm.json(200, cm.machineBody("starting")),
    });
    content.setMachine(cm.AGENT, { community: cm.COMMUNITY, orderId: cm.ORDER });
    const press = () => type.remote.activate({ pubkey: cm.AGENT, name: "Reels", community: cm.COMMUNITY, auth: AUTH, config: paid, signal: SIGNAL });
    await expect(press()).rejects.toThrow(/BUZZ_ALLOW_NIP_OA_AUTH=true\), or you are not a member of that relay.*press Finish setup on the agent: your order waits/);
    expect(content.machine(cm.AGENT)?.orderId).toBe(cm.ORDER);
    await expect(press()).resolves.toBeUndefined();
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
    const { type, sent, content, spawned } = contentSetup({ [`GET /v1/machines/${cm.AGENT}`]: cm.json(200, cm.machineBody("running")), [`DELETE /v1/machines/${cm.AGENT}`]: cm.json(200, { ok: true }) });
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
    content.setMachine(cm.AGENT, { community: cm.COMMUNITY, orderId: cm.ORDER, stage: "production" });
    expect(await type.remote.interrupt?.({ pubkey: cm.AGENT, community: cm.COMMUNITY, ...place, signal: SIGNAL })).toBe(true);
    expect(sent.map((s) => `${s.method} ${s.path}`).pop()).toBe(`POST /v1/machines/${cm.AGENT}/interrupt`);
    expect(sent.at(-1)?.body).toEqual(place);
    expect(sent.at(-1)?.headers.authorization).toBe(`Bearer ${cm.TOKEN}`);
    expect(content.machine(cm.AGENT)).toBeDefined();
    expect(spawned).toEqual([]);
    const idle = contentSetup({ [`POST /v1/machines/${cm.AGENT}/interrupt`]: cm.json(200, { ok: true, queued: false }) });
    idle.content.setMachine(cm.AGENT, { community: cm.COMMUNITY, orderId: cm.ORDER, stage: "production" });
    expect(await idle.type.remote.interrupt?.({ pubkey: cm.AGENT, community: cm.COMMUNITY, ...place, signal: SIGNAL })).toBe(false);
  });

  it("interrupt says what Megatech refused, and for an agent in Docker here it says so and asks nobody", async () => {
    const place = { channelId: "0f0f0f0f-1111-4222-8333-444444444444", threadRootId: "ab".repeat(32) };
    const refused = contentSetup({ [`POST /v1/machines/${cm.AGENT}/interrupt`]: cm.json(404, { ok: false, error: "not_found" }) });
    refused.content.setMachine(cm.AGENT, { community: cm.COMMUNITY, orderId: cm.ORDER, stage: "production" });
    await expect(refused.type.remote.interrupt?.({ pubkey: cm.AGENT, community: cm.COMMUNITY, ...place, signal: SIGNAL })).rejects.toThrow();
    const local = contentSetup({});
    local.book.set("f".repeat(64), "maple");
    const before = local.sent.length;
    await expect(local.type.remote.interrupt?.({ pubkey: "f".repeat(64), community: cm.COMMUNITY, ...place, signal: SIGNAL })).rejects.toThrow(STOP_NOT_HERE);
    expect(local.sent.length).toBe(before);
    expect(local.spawned).toEqual([]);
  });

  // An agent this computer did not make: the order service is asked whose it is, with the owner's session.
  const GET = `GET /v1/machines/${cm.AGENT}`;
  const DELETE = `DELETE /v1/machines/${cm.AGENT}`;
  const INTERRUPT = `POST /v1/machines/${cm.AGENT}/interrupt`;
  const place = { channelId: "0f0f0f0f-1111-4222-8333-444444444444", threadRootId: "ab".repeat(32) };
  const target = { pubkey: cm.AGENT, community: cm.COMMUNITY, signal: SIGNAL };
  const machineCalls = (sent: readonly cm.Sent[]) => sent.filter((s) => s.path.startsWith("/v1/machines")).map((s) => `${s.method} ${new URL(s.url).host.includes("staging") ? "staging" : "production"}`);

  it("remove on a computer that did not make the agent asks Megatech whose it is, then deletes it there", async () => {
    const { type, sent, content, spawned } = contentSetup({ [GET]: cm.json(200, cm.machineBody("running")), [DELETE]: cm.json(200, { ok: true }) });
    await type.remote.remove(target);
    expect(machineCalls(sent)).toEqual(["GET production", "DELETE production"]);
    expect(sent.at(-1)?.headers.authorization).toBe(`Bearer ${cm.TOKEN}`);
    expect(content.machine(cm.AGENT)).toBeUndefined();
    expect(spawned).toEqual([]);
  });

  it("remove with no answer from the order service fails in a plain sentence and sends no delete, known here or not", async () => {
    for (const known of [false, true]) {
      const { type, sent, content } = contentSetup({ [GET]: "throw", [DELETE]: cm.json(200, { ok: true }) });
      if (known) content.setMachine(cm.AGENT, { community: cm.COMMUNITY, orderId: cm.ORDER, stage: "production" });
      await expect(type.remote.remove(target)).rejects.toThrow("Could not reach Megatech (content-api.megatech.systems). Check your connection and try again.");
      expect(machineCalls(sent)).not.toContain("DELETE production");
      expect(content.machine(cm.AGENT) !== undefined).toBe(known);
    }
  });

  it("a delete that did not get through keeps the machine's record, so Delete again tries again", async () => {
    const { type, content } = contentSetup({ [GET]: cm.json(200, cm.machineBody("running")), [DELETE]: ["throw", cm.json(200, { ok: true })] });
    await expect(type.remote.remove(target)).rejects.toThrow("Could not reach Megatech");
    expect(content.machine(cm.AGENT)).toMatchObject({ stage: "production" });
    await type.remote.remove(target);
    expect(content.machine(cm.AGENT)).toBeUndefined();
  });

  it("remove of an agent that is not hosted and not in Docker here says so, after a no from each stage this computer uses, and removes nothing", async () => {
    for (const [known, stage] of [[false, null], [true, null], [false, "staging"], [true, "staging"]] as const) {
      const { type, sent, content, spawned, tick } = contentSetup({});
      tick.stage = stage;
      if (known) content.setMachine(cm.AGENT, { community: cm.COMMUNITY, orderId: cm.ORDER });
      await expect(type.remote.remove(target)).rejects.toThrow(DELETE_NOT_KNOWN);
      expect(machineCalls(sent)).toEqual(stage === null ? ["GET production"] : ["GET staging", "GET production"]);
      expect(content.machine(cm.AGENT) !== undefined).toBe(known);
      expect(spawned).toEqual([]);
    }
  });

  it("with the staging switch on the other stage, a machine is deleted and stopped at the stage it was made at", async () => {
    // Made here, on production; the switch was turned on after.
    const made = contentSetup({ [GET]: cm.json(200, cm.machineBody("running")), [DELETE]: cm.json(200, { ok: true }), [INTERRUPT]: cm.json(200, { ok: true, queued: true }) });
    made.content.setMachine(cm.AGENT, { community: cm.COMMUNITY, orderId: cm.ORDER, stage: "production" });
    made.tick.stage = "staging";
    await type_stop(made);
    await made.type.remote.remove(target);
    expect(machineCalls(made.sent)).toEqual(["POST production", "GET production", "DELETE production"]);
    // Made elsewhere: the stage in use says no, which is not "gone", and the other one has it.
    const elsewhere = contentSetup({ [GET]: [cm.fail(404, "not_found"), cm.json(200, cm.machineBody("running"))], [DELETE]: cm.json(200, { ok: true }) });
    elsewhere.tick.stage = "staging";
    await elsewhere.type.remote.remove(target);
    expect(machineCalls(elsewhere.sent)).toEqual(["GET staging", "GET production", "DELETE production"]);
  });

  it("a no from one stage and no answer from the other is no answer: the Delete fails and says it could not reach Megatech", async () => {
    const { type, sent, tick } = contentSetup({ [GET]: [cm.fail(404, "not_found"), "throw"] });
    tick.stage = "staging";
    await expect(type.remote.remove(target)).rejects.toThrow("Could not reach Megatech");
    expect(machineCalls(sent)).toEqual(["GET staging", "GET production"]);
  });

  const type_stop = (made: ReturnType<typeof contentSetup>) => made.type.remote.interrupt?.({ ...target, ...place });

  it("interrupt on a computer that did not make the agent asks once whose it is, keeps the answer, and stops it through Megatech", async () => {
    const t = contentSetup({ [GET]: cm.json(200, cm.machineBody("running", { product: "ripper" })), [INTERRUPT]: cm.json(200, { ok: true, queued: true }) });
    expect(await type_stop(t)).toBe(true);
    expect(await type_stop(t)).toBe(true);
    expect(machineCalls(t.sent)).toEqual(["GET production", "POST production", "POST production"]);
    expect(t.content.machine(cm.AGENT)).toEqual({ community: cm.COMMUNITY, orderId: cm.ORDER, product: "ripper", stage: "production" });
    // Neither Megatech's nor in Docker here: never told that it runs in Docker.
    await expect(type_stop(contentSetup({}))).rejects.toThrow(STOP_NOT_KNOWN);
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
      hosted: createHosted({ host: {}, store: createContentStore(() => undefined), book: createBook(() => undefined), owner: () => "", now: () => 0 }),
      CreateConfiguration: undefined,
      Create: undefined,
    });
    await expect(type.remote.provision(input())).rejects.toThrow(/Connect to your community and sign in/);
    expect(notReady.sent).toEqual([]);
  });
});
