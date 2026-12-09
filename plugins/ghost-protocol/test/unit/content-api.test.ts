import { describe, expect, it } from "vitest";
import { activateMachine, cancelOrder, ContentError, createApi, createMachine, getMachine, getOrder, interruptMachine, mediaLink, PLATFORMS, putSenders, removeMachine, SLOW_MS, socialsLink, uploadLink } from "../../src/content/api";
import { AGENT, API, COMMUNITY, contentHost, json, machineBody, ORDER, OWNER, SIG, TOKEN } from "./support/content-host";

// Each route the plugin calls, as the order service's contract has it: the method, the path, the bearer, the body and how long it waits,
// and what of the answer is read.

const LINK = "https://6b04048c38c73e01c0a910397df2f45e.r2.cloudflarestorage.com/media-bucket/machines/x?X-Amz-Signature=1";

describe("a machine's product", () => {
  it("is read as the service says it, its content-machine as this plugin's content, and anything else as unknown", async () => {
    const read = async (product: unknown) => {
      const { host } = contentHost({ [`GET /v1/machines/${AGENT}`]: json(200, machineBody("running", { product })) });
      return (await getMachine(createApi(host, API), TOKEN, AGENT)).product;
    };
    expect(await read("personal")).toBe("personal");
    expect(await read("ripper")).toBe("ripper");
    expect(await read("content-machine")).toBe("content");
    for (const odd of ["content", "other", 7, null, undefined]) expect(await read(odd)).toBeNull();
  });
});

describe("the routes", () => {
  it("send what the contract asks, with the session as a bearer", async () => {
    const { host, sent } = contentHost({
      "GET /v1/orders/11111111-2222-4333-8444-555555555555": json(200, { ok: true, order: { id: ORDER, state: "paid", createdAt: 1, updatedAt: 2, paidAt: 3 } }),
      "POST /v1/machines": json(201, machineBody()),
      [`POST /v1/machines/${AGENT}/activate`]: json(200, machineBody("starting")),
      [`GET /v1/machines/${AGENT}`]: json(200, machineBody("running", { lastStatus: "idle", lastSeenAt: 9 })),
      [`DELETE /v1/machines/${AGENT}`]: json(200, { ok: true }),
      [`POST /v1/machines/${AGENT}/interrupt`]: json(200, { ok: true, queued: true }),
      [`POST /v1/machines/${AGENT}/socials`]: json(200, { ok: true, url: "https://connect.example/x" }),
      [`POST /v1/machines/${AGENT}/uploads`]: json(200, { ok: true, link: { method: "PUT", url: LINK, expiresAt: 5 } }),
      [`POST /v1/machines/${AGENT}/media`]: json(200, { ok: true, link: { method: "GET", url: LINK, expiresAt: 5 } }),
    });
    const api = createApi(host, API);
    const auth = ["auth", OWNER, "", SIG] as const;

    expect(await getOrder(api, TOKEN, ORDER)).toEqual({ id: ORDER, state: "paid", paidAt: 3 });
    expect((await createMachine(api, TOKEN, ORDER, COMMUNITY, "Reels")).agentPubkey).toBe(AGENT);
    expect((await activateMachine(api, TOKEN, AGENT, auth)).state).toBe("starting");
    expect(await getMachine(api, TOKEN, AGENT)).toMatchObject({ state: "running", lastStatus: "idle", lastSeenAt: 9, orderId: ORDER, product: null });
    await removeMachine(api, TOKEN, AGENT);
    expect(await interruptMachine(api, TOKEN, AGENT, "0f0f0f0f-1111-4222-8333-444444444444", "ab".repeat(32))).toBe(true);
    expect(await socialsLink(api, TOKEN, AGENT, "tiktok")).toBe("https://connect.example/x");
    expect(await uploadLink(api, TOKEN, AGENT, `machines/${AGENT}/raw/a.mp4`)).toEqual({ method: "PUT", url: LINK, expiresAt: 5 });
    expect(await mediaLink(api, TOKEN, AGENT, "list", `machines/${AGENT}/raw/`)).toEqual({ method: "GET", url: LINK, expiresAt: 5 });

    expect(sent.map((s) => [s.method, s.path, s.body, s.timeoutMs])).toEqual([
      ["GET", `/v1/orders/${ORDER}`, undefined, 30_000],
      ["POST", "/v1/machines", { orderId: ORDER, relayUrl: COMMUNITY, name: "Reels" }, SLOW_MS],
      ["POST", `/v1/machines/${AGENT}/activate`, { attestation: ["auth", OWNER, "", SIG] }, SLOW_MS],
      ["GET", `/v1/machines/${AGENT}`, undefined, 30_000],
      ["DELETE", `/v1/machines/${AGENT}`, undefined, SLOW_MS],
      ["POST", `/v1/machines/${AGENT}/interrupt`, { channelId: "0f0f0f0f-1111-4222-8333-444444444444", threadRootId: "ab".repeat(32) }, 30_000],
      ["POST", `/v1/machines/${AGENT}/socials`, { platform: "tiktok" }, 30_000],
      ["POST", `/v1/machines/${AGENT}/uploads`, { key: `machines/${AGENT}/raw/a.mp4` }, 30_000],
      ["POST", `/v1/machines/${AGENT}/media`, { op: "list", key: `machines/${AGENT}/raw/` }, 30_000],
    ]);
    expect(SLOW_MS).toBe(180_000);
    for (const s of sent) {
      expect(s.url.startsWith(`${API}/v1/`), s.path).toBe(true);
      expect(s.headers.authorization, s.path).toBe(`Bearer ${TOKEN}`);
      expect(s.headers["content-type"], s.path).toBe(s.body === undefined ? undefined : "application/json");
    }
  });

  it("offers the contract's nine platforms, in its order", () => {
    expect(PLATFORMS).toEqual(["instagram", "tiktok", "youtube", "facebook", "linkedin", "threads", "x", "pinterest", "bluesky"]);
  });

  it("does not take an answer without what it needs: a machine with no key, a state it does not know, a link of the other method or not https", async () => {
    const { host } = contentHost({
      "POST /v1/machines": json(201, { ok: true, machine: { state: "created" } }),
      [`GET /v1/machines/${AGENT}`]: json(200, machineBody("sleeping")),
      "GET /v1/orders/11111111-2222-4333-8444-555555555555": json(200, { ok: true, order: { id: ORDER, state: "refunded" } }),
      [`POST /v1/machines/${AGENT}/uploads`]: json(200, { ok: true, link: { method: "GET", url: LINK, expiresAt: 5 } }),
      [`POST /v1/machines/${AGENT}/media`]: json(200, { ok: true, link: { method: "GET", url: "http://plain.example/x", expiresAt: 5 } }),
      [`POST /v1/machines/${AGENT}/socials`]: json(200, { ok: true, url: "javascript:alert(1)" }),
    });
    const api = createApi(host, API);
    await expect(createMachine(api, TOKEN, ORDER, COMMUNITY, "Reels")).rejects.toMatchObject({ code: "unexpected" });
    await expect(getMachine(api, TOKEN, AGENT)).rejects.toMatchObject({ code: "unexpected" });
    await expect(getOrder(api, TOKEN, ORDER)).rejects.toMatchObject({ code: "unexpected" });
    await expect(uploadLink(api, TOKEN, AGENT, "k")).rejects.toMatchObject({ code: "unexpected" });
    await expect(mediaLink(api, TOKEN, AGENT, "get", "k")).rejects.toMatchObject({ code: "unexpected" });
    await expect(socialsLink(api, TOKEN, AGENT, "x")).rejects.toMatchObject({ code: "unexpected" });
  });
});

describe("the order's cancel", () => {
  it("is a POST to the order's cancel path with the session as a bearer, no body and the slow wait, and reads the order's state", async () => {
    const { host, sent } = contentHost({ [`POST /v1/orders/${ORDER}/cancel`]: json(200, { ok: true, order: { id: ORDER, product: "ripper", state: "ended", createdAt: 1, updatedAt: 2, paidAt: 3 } }) });
    expect(await cancelOrder(createApi(host, API), TOKEN, ORDER)).toEqual({ state: "ended", subscription: null });
    expect(sent.map((s) => [s.method, s.path, s.body, s.timeoutMs])).toEqual([["POST", `/v1/orders/${ORDER}/cancel`, undefined, SLOW_MS]]);
  });

  it("is safe to repeat: the same answer twice is the same state", async () => {
    const { host, sent } = contentHost({ [`POST /v1/orders/${ORDER}/cancel`]: json(200, { ok: true, order: { id: ORDER, state: "ended" } }) });
    const api = createApi(host, API);
    expect([await cancelOrder(api, TOKEN, ORDER), await cancelOrder(api, TOKEN, ORDER)]).toEqual([{ state: "ended", subscription: null }, { state: "ended", subscription: null }]);
    expect(sent).toHaveLength(2);
  });

  it("reads what became of the subscription, in the four words of the contract and no other, and a service that does not say is read as before", async () => {
    for (const word of ["none", "active", "ended", "to_end"]) {
      const { host } = contentHost({ [`POST /v1/orders/${ORDER}/cancel`]: json(200, { ok: true, order: { id: ORDER, state: "ended", subscription: word } }) });
      expect(await cancelOrder(createApi(host, API), TOKEN, ORDER), word).toEqual({ state: "ended", subscription: word });
    }
    for (const odd of [undefined, "cancelled", "TO_END", "to_end ", 7, null, {}, ["to_end"]]) {
      const { host } = contentHost({ [`POST /v1/orders/${ORDER}/cancel`]: json(200, { ok: true, order: { id: ORDER, state: "ended", subscription: odd } }) });
      expect(await cancelOrder(createApi(host, API), TOKEN, ORDER), JSON.stringify(odd)).toEqual({ state: "ended", subscription: null });
    }
    // The reason the service adds beside `to_end` is not read: the tab says nothing of why.
    const { host } = contentHost({ [`POST /v1/orders/${ORDER}/cancel`]: json(200, { ok: true, subscriptionReason: "refused", order: { id: ORDER, state: "ended", subscription: "to_end" } }) });
    expect(await cancelOrder(createApi(host, API), TOKEN, ORDER)).toEqual({ state: "ended", subscription: "to_end" });
  });

  it("resolves the state the answer gives, whatever it is, and not a state of its own", async () => {
    for (const state of ["paid", "claimed", "ended"]) {
      const { host } = contentHost({ [`POST /v1/orders/${ORDER}/cancel`]: json(200, { ok: true, order: { id: ORDER, state, subscription: "none" } }) });
      expect(await cancelOrder(createApi(host, API), TOKEN, ORDER), state).toEqual({ state, subscription: "none" });
    }
  });

  it("sends nothing for an id that is not a UUID, so nothing else is ever put in the path", async () => {
    for (const bad of ["", "nope", `${ORDER}/x`, `${ORDER}?x=1`, `../${ORDER}`, "AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE", ` ${ORDER}`]) {
      const { host, sent } = contentHost({});
      await expect(cancelOrder(createApi(host, API), TOKEN, bad)).rejects.toMatchObject({ code: "not_found", status: 404 });
      expect(sent).toHaveLength(0);
    }
  });

  it("turns each refusal of the service into its own words for the owner, and an answer that is not an order into one it does not read", async () => {
    const cases: [number, string][] = [
      [404, "not_found"],
      [409, "conflict"],
      [409, "not_paid"],
      [409, "order_closed"],
      [502, "provisioner_unavailable"],
      [401, "unauthorized"],
      [503, "unavailable"],
    ];
    for (const [status, code] of cases) {
      const { host } = contentHost({ [`POST /v1/orders/${ORDER}/cancel`]: json(status, { ok: false, error: code }) });
      const error = await cancelOrder(createApi(host, API), TOKEN, ORDER).catch((e: unknown) => e);
      expect(error, `${status} ${code}`).toBeInstanceOf(ContentError);
      expect(error).toMatchObject({ code, status });
    }
    for (const answer of [{ ok: true }, { ok: true, order: null }, { ok: true, order: { state: "cancelled" } }, { ok: true, order: { state: 7 } }]) {
      const { host } = contentHost({ [`POST /v1/orders/${ORDER}/cancel`]: json(200, answer) });
      await expect(cancelOrder(createApi(host, API), TOKEN, ORDER)).rejects.toMatchObject({ code: "unexpected" });
    }
  });
});

describe("the owner's Stop", () => {
  const place = ["0f0f0f0f-1111-4222-8333-444444444444", "ab".repeat(32)] as const;
  it("reads queued as the answer, and false is a machine that is not up", async () => {
    const { host } = contentHost({ [`POST /v1/machines/${AGENT}/interrupt`]: json(200, { ok: true, queued: false }) });
    expect(await interruptMachine(createApi(host, API), TOKEN, AGENT, ...place)).toBe(false);
  });
  it("is a refusal from Megatech's own words, and an answer that does not say queued is not read as a yes", async () => {
    const refused = contentHost({ [`POST /v1/machines/${AGENT}/interrupt`]: json(404, { ok: false, error: "not_found" }) });
    await expect(interruptMachine(createApi(refused.host, API), TOKEN, AGENT, ...place)).rejects.toBeInstanceOf(ContentError);
    for (const body of [{ ok: true }, { ok: true, queued: "yes" }, { ok: true, queued: 1 }, { ok: true, queued: null }]) {
      const odd = contentHost({ [`POST /v1/machines/${AGENT}/interrupt`]: json(200, body) });
      await expect(interruptMachine(createApi(odd.host, API), TOKEN, AGENT, ...place), JSON.stringify(body)).rejects.toMatchObject({ code: "unexpected" });
    }
  });
});

describe("the allowed senders", () => {
  const OTHER = "c".repeat(64);
  it("sends the whole list with the session as a bearer, and reads the machine Megatech answers", async () => {
    const { host, sent } = contentHost({ [`PUT /v1/machines/${AGENT}/senders`]: json(200, machineBody("running", { senders: [OWNER, OTHER] })) });
    const machine = await putSenders(createApi(host, API), TOKEN, AGENT, [OWNER, OTHER]);
    expect(machine.senders).toEqual([OWNER, OTHER]);
    expect(sent.map((s) => [s.method, s.path, s.body, s.headers.authorization])).toEqual([["PUT", `/v1/machines/${AGENT}/senders`, { senders: [OWNER, OTHER] }, `Bearer ${TOKEN}`]]);
  });
  it("reads the list of a machine, and an answer that has none or a list of other things as none", async () => {
    const api = (body: unknown) => createApi(contentHost({ [`GET /v1/machines/${AGENT}`]: json(200, body) }).host, API);
    expect((await getMachine(api(machineBody("running", { senders: [OWNER, "not a key", 7, OTHER] })), TOKEN, AGENT)).senders).toEqual([OWNER, OTHER]);
    expect((await getMachine(api(machineBody("running", { senders: "nope" })), TOKEN, AGENT)).senders).toEqual([]);
    expect((await getMachine(api(machineBody("running", { senders: undefined })), TOKEN, AGENT)).senders).toEqual([]);
  });
  it("says Megatech's refusal", async () => {
    const { host } = contentHost({ [`PUT /v1/machines/${AGENT}/senders`]: json(400, { ok: false, error: "bad_request" }) });
    await expect(putSenders(createApi(host, API), TOKEN, AGENT, ["x"])).rejects.toBeInstanceOf(ContentError);
  });
});
