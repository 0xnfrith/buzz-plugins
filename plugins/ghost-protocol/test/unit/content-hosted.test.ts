import { afterEach, describe, expect, it, vi } from "vitest";
import { createHosted, RETRY_MS } from "../../src/content/hosted";
import { sessionScope } from "../../src/content/session";
import { STAGES } from "../../src/content/stage";
import { createContentStore, scopeOf } from "../../src/content/store";
import { createBook } from "../../src/gp/book";
import * as cm from "./support/content-host";

// Where an agent runs, asked of Megatech in the background for one this computer has no record of (src/content/hosted.ts).

const GET = `GET /v1/machines/${cm.AGENT}`;
const signIn = { "POST /v1/identity/challenge": cm.json(200, cm.challengeBody()), "POST /v1/identity/verify": cm.json(200, cm.sessionBody()) };
const AGENT = { pubkey: cm.AGENT, relay: cm.COMMUNITY, owner: cm.OWNER };

function setup(routes: cm.Routes, override: string | null = null, viewer: string | null = cm.OWNER) {
  const fake = cm.contentHost({ ...signIn, ...routes });
  const { storage } = cm.memoryStorage();
  const store = createContentStore(storage);
  const book = createBook(storage);
  const owner = () => {
    if (viewer === null) throw new Error("not signed in");
    return viewer;
  };
  const hosted = createHosted({ host: fake.host, store, book, owner, now: () => Date.now(), override: () => override });
  const told = vi.fn();
  hosted.subscribe(told);
  const gets = () => fake.sent.filter((s) => s.method === "GET").map((s) => new URL(s.url).origin);
  return { ...fake, store, book, hosted, told, gets };
}
afterEach(() => vi.useRealTimers());

describe("where an agent runs", () => {
  it("asks once for an agent with no record here, keeps a yes with its stage and product, and tells the views", async () => {
    const t = setup({ [GET]: cm.json(200, cm.machineBody("running", { product: "content-machine" })) });
    expect(t.hosted.place(cm.AGENT)).toBe("unknown");
    t.hosted.look(AGENT);
    t.hosted.look(AGENT);
    await vi.waitFor(() => expect(t.told).toHaveBeenCalledTimes(1));
    expect(t.hosted.place(cm.AGENT)).toBe("hosted");
    expect(t.store.machine(cm.AGENT)).toEqual({ community: cm.COMMUNITY, orderId: cm.ORDER, product: "content", stage: "production" });
    t.hosted.look(AGENT);
    await new Promise((r) => setTimeout(r, 0));
    expect(t.gets()).toEqual([STAGES.production.api]);
  });

  it("asks nothing for an agent in Docker here, one already known with its stage, one of another owner, or before anyone is signed in", async () => {
    const docker = setup({});
    docker.book.set(cm.AGENT, "maple");
    docker.hosted.look(AGENT);
    expect(docker.hosted.place(cm.AGENT)).toBe("docker");
    const known = setup({});
    known.store.setMachine(cm.AGENT, { community: cm.COMMUNITY, orderId: cm.ORDER, stage: "production" });
    known.hosted.look(AGENT);
    const others = setup({});
    others.hosted.look({ ...AGENT, owner: "9".repeat(64) });
    const signedOut = setup({}, null, null);
    signedOut.hosted.look(AGENT);
    await new Promise((r) => setTimeout(r, 5));
    for (const t of [docker, known, others, signedOut]) expect(t.sent).toEqual([]);
  });

  it("fills in the stage of a machine kept before the stage was, and its card says hosted all along", async () => {
    // The switch is on staging, and the machine was made at production.
    const t = setup({ [GET]: [cm.fail(404, "not_found"), cm.json(200, cm.machineBody("running"))] }, "staging");
    t.store.setMachine(cm.AGENT, { community: cm.COMMUNITY, orderId: cm.ORDER, product: "personal" });
    expect(t.hosted.place(cm.AGENT)).toBe("hosted");
    t.hosted.look(AGENT);
    await vi.waitFor(() => expect(t.told).toHaveBeenCalled());
    expect(t.store.machine(cm.AGENT)).toEqual({ community: cm.COMMUNITY, orderId: cm.ORDER, product: "personal", stage: "production" });
    expect(t.gets()).toEqual([STAGES.staging.api, STAGES.production.api]);
  });

  it("sends staging nothing, not even a sign-in, on a computer that does not use it: whatever production answers, in the background and on a press", async () => {
    const staging = (t: ReturnType<typeof setup>) => t.sent.filter((s) => new URL(s.url).origin !== STAGES.production.api);
    for (const override of [null, "production"]) {
      const no = setup({}, override);
      no.hosted.look(AGENT);
      await vi.waitFor(() => expect(no.hosted.place(cm.AGENT)).toBe("neither"));
      expect(await no.hosted.find(cm.AGENT, cm.COMMUNITY)).toBeUndefined();
      expect(no.gets()).toHaveLength(2);
      expect(staging(no)).toEqual([]);

      const down = setup({ [GET]: "throw" }, override);
      await expect(down.hosted.find(cm.AGENT, cm.COMMUNITY)).rejects.toThrow("Could not reach Megatech");
      const signInDown = setup({ "POST /v1/identity/challenge": "throw" }, override);
      await expect(signInDown.hosted.find(cm.AGENT, cm.COMMUNITY)).rejects.toThrow("Could not reach Megatech");
      // One kept before the stage was: its record does not say staging, so staging is not asked either.
      const old = setup({}, override);
      old.store.setMachine(cm.AGENT, { community: cm.COMMUNITY, orderId: cm.ORDER });
      expect(await old.hosted.find(cm.AGENT, cm.COMMUNITY)).toBeUndefined();
      for (const t of [down, signInDown, old]) {
        expect(t.sent.length).toBeGreaterThan(0);
        expect(staging(t)).toEqual([]);
      }
    }
  });

  it("asks staging where this computer uses it: a staging community, whatever the switch says, and a record made there", async () => {
    const community = "wss://team.megatech-staging.systems";
    const both = setup({});
    expect(await both.hosted.find(cm.AGENT, community)).toBeUndefined();
    expect(both.gets()).toEqual([STAGES.staging.api, STAGES.production.api]);
    const switched = setup({}, "production");
    expect(await switched.hosted.find(cm.AGENT, community)).toBeUndefined();
    expect(switched.gets()).toEqual([STAGES.production.api, STAGES.staging.api]);
    const kept = setup({ [GET]: cm.json(200, cm.machineBody("running")) });
    kept.store.setMachine(cm.AGENT, { community: cm.COMMUNITY, orderId: cm.ORDER, stage: "staging" });
    expect(await kept.hosted.find(cm.AGENT, cm.COMMUNITY)).toMatchObject({ stage: "staging" });
    expect(kept.gets()).toEqual([STAGES.staging.api]);
  });

  it("is neither only after a no from both stages where both are asked; no answer stays unknown and is asked again later", async () => {
    const no = setup({}, "staging");
    no.hosted.look(AGENT);
    await vi.waitFor(() => expect(no.told).toHaveBeenCalledTimes(1));
    expect(no.hosted.place(cm.AGENT)).toBe("neither");
    expect(no.gets()).toEqual([STAGES.staging.api, STAGES.production.api]);

    // Only the timers are the test's: the session's digest is real work, which takes as long as the machine needs, so each step waits for what it is about.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const until = async (done: () => boolean) => {
      const end = performance.now() + 4_000;
      while (!done() && performance.now() < end) await new Promise((r) => setImmediate(r));
      expect(done()).toBe(true);
    };
    const down = setup({ [GET]: [cm.fail(404, "not_found"), "throw", cm.json(200, cm.machineBody("running"))] }, "staging");
    down.hosted.look(AGENT);
    // Both stages were asked, and the only timer left is the one that asks again.
    await until(() => down.gets().length === 2 && vi.getTimerCount() === 1);
    expect(down.hosted.place(cm.AGENT)).toBe("unknown");
    down.hosted.look(AGENT);
    for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r));
    expect(down.gets()).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(RETRY_MS);
    expect(down.told).toHaveBeenCalledTimes(1);
    down.hosted.look(AGENT);
    await until(() => down.hosted.place(cm.AGENT) === "hosted");
  });

  it("keeps one session for each stage, so asking the other one never spends or sends this one's", async () => {
    const t = setup({ [GET]: [cm.fail(404, "not_found"), cm.json(200, cm.machineBody("running")), cm.json(200, cm.machineBody("running"))] }, "staging");
    await t.hosted.find(cm.AGENT, cm.COMMUNITY);
    await t.hosted.find(cm.AGENT, cm.COMMUNITY);
    expect(t.gets()).toEqual([STAGES.staging.api, STAGES.production.api, STAGES.production.api]);
    expect(t.sent.filter((s) => s.path === "/v1/identity/verify").map((s) => new URL(s.url).origin)).toEqual([STAGES.staging.api, STAGES.production.api]);
    expect(sessionScope(cm.COMMUNITY, cm.OWNER, STAGES.production.api)).toBe(scopeOf(cm.COMMUNITY, cm.OWNER));
    expect(sessionScope(cm.COMMUNITY, cm.OWNER, STAGES.staging.api)).not.toBe(scopeOf(cm.COMMUNITY, cm.OWNER));
  });

  it("a machine that was removed is not brought back by an answer still on its way", async () => {
    const t = setup({ [GET]: cm.json(200, cm.machineBody("running")) });
    t.hosted.look(AGENT);
    t.hosted.forget(cm.AGENT);
    await vi.waitFor(() => expect(t.gets()).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 5));
    expect(t.store.machine(cm.AGENT)).toBeUndefined();
    // Until Buzz's list drops it, the card does not call it anything else.
    expect(t.hosted.place(cm.AGENT)).toBe("hosted");
  });
});
