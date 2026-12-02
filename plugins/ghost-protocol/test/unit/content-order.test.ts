import { describe, expect, it } from "vitest";
import { ContentError, createApi, getOrder, type OrderState } from "../../src/content/api";
import { activeOrderId, isPaid, orderFor, parseOrderId, POLL_MS, readyFor, stageOf, waitForPaid } from "../../src/content/order";
import { API, contentHost, fail, json, ORDER, TOKEN } from "./support/content-host";

// Finding the order: the id the person pastes, and the polling that waits for it to be paid.

describe("parseOrderId", () => {
  it("takes the id alone, the success page's address, or any text with one id in it, in lower case", () => {
    expect(parseOrderId(ORDER)).toBe(ORDER);
    expect(parseOrderId(`  ${ORDER.toUpperCase()}  `)).toBe(ORDER);
    expect(parseOrderId(`https://megatech.systems/buy/content-machine/?order=${ORDER}&checkout=done`)).toBe(ORDER);
    expect(parseOrderId(`Your order: ${ORDER}. Thanks!`)).toBe(ORDER);
  });
  it("finds nothing in text without an id", () => {
    for (const text of ["", "   ", "order 1234", "https://megatech.systems/buy/content-machine/?checkout=done", "11111111-2222-4333-8444-55555555555"]) expect(parseOrderId(text), text).toBeUndefined();
  });
});

describe("stageOf", () => {
  it("lets Create go for a paid order (and one a machine was made for), waits on one being paid, and stops on one that is over", () => {
    const all: Record<OrderState, string> = { created: "waiting", checkout: "waiting", paid: "paid", claimed: "paid", ended: "closed", expired: "closed", failed: "closed" };
    for (const [state, stage] of Object.entries(all)) expect(stageOf(state as OrderState), state).toBe(stage);
  });
});

describe("which order the form works on, and when Create can go", () => {
  const OTHER = "99999999-2222-4333-8444-555555555555";
  const answer = (state: OrderState, id = ORDER) => ({ id, state, paidAt: null });
  it("works on the pasted order, or on the one the settings name once the purchase is spent (Back after a failed activate)", () => {
    expect(activeOrderId(ORDER, undefined)).toBe(ORDER);
    expect(activeOrderId(undefined, ORDER)).toBe(ORDER);
    expect(activeOrderId(OTHER, ORDER)).toBe(OTHER);
    expect(activeOrderId(undefined, undefined)).toBeUndefined();
  });
  it("takes a pasted order only for the product it was pasted on: an order of one is never shown on the other's form", () => {
    expect(orderFor({ orderId: ORDER }, "content")).toBe(ORDER);
    expect(orderFor({ orderId: ORDER }, "ripper")).toBeUndefined();
    expect(orderFor({ orderId: ORDER, product: "ripper" }, "ripper")).toBe(ORDER);
    expect(orderFor({ orderId: ORDER, product: "ripper" }, "content")).toBeUndefined();
    expect(orderFor({ code: "a".repeat(32), codeExpiresAt: 1 }, "ripper")).toBeUndefined();
    expect(orderFor(undefined, "content")).toBeUndefined();
  });
  it("lets Create go only when the settings name the order and the last answer for that same order is paid or claimed", () => {
    expect(readyFor(ORDER, answer("paid"))).toBe(true);
    expect(readyFor(ORDER, answer("claimed"))).toBe(true);
    expect(readyFor(ORDER, answer("checkout"))).toBe(false);
    expect(readyFor(ORDER, answer("expired"))).toBe(false);
    expect(readyFor(undefined, answer("paid"))).toBe(false);
    expect(readyFor(ORDER, answer("paid", OTHER))).toBe(false);
    expect(readyFor(ORDER, undefined)).toBe(false);
    expect(isPaid(answer("claimed"), ORDER)).toBe(true);
    expect(isPaid(answer("paid"), undefined)).toBe(false);
  });
});

const order = (state: string) => json(200, { ok: true, order: { id: ORDER, state, createdAt: 1, updatedAt: 2, paidAt: state === "paid" ? 3 : null } });

function poll(routes: Parameters<typeof contentHost>[0], signal = new AbortController().signal) {
  const { host, sent } = contentHost(routes);
  const api = createApi(host, API);
  const waits: number[] = [];
  const seen: string[] = [];
  const run = waitForPaid(
    {
      session: (call) => call(TOKEN),
      api,
      sleep: async (ms) => void waits.push(ms),
      signal,
      onOrder: (o) => seen.push(o.state),
    },
    ORDER,
  );
  return { run, sent, waits, seen };
}

describe("waitForPaid", () => {
  it("asks with the session every few seconds until the order is paid, then stops", async () => {
    const { run, sent, waits, seen } = poll({ [`GET /v1/orders/${ORDER}`]: [order("checkout"), order("checkout"), order("paid")] });
    expect((await run)?.state).toBe("paid");
    expect(seen).toEqual(["checkout", "checkout", "paid"]);
    expect(waits).toEqual([POLL_MS, POLL_MS]);
    expect(POLL_MS).toBe(4000);
    expect(sent.every((s) => s.method === "GET" && s.headers.authorization === `Bearer ${TOKEN}`)).toBe(true);
  });

  it("stops at an order that is over, and says which", async () => {
    const { run } = poll({ [`GET /v1/orders/${ORDER}`]: [order("created"), order("expired")] });
    expect((await run)?.state).toBe("expired");
  });

  it("waits out no answer, an unavailable service and a rate limit, and keeps asking", async () => {
    const { run, seen } = poll({ [`GET /v1/orders/${ORDER}`]: ["throw", fail(503, "unavailable"), fail(429, "rate_limited"), order("paid")] });
    expect((await run)?.state).toBe("paid");
    expect(seen).toEqual(["paid"]);
  });

  it("gives up on an order that is not this key's, with the service's words", async () => {
    const { run } = poll({ [`GET /v1/orders/${ORDER}`]: fail(404, "not_found") });
    await expect(run).rejects.toBeInstanceOf(ContentError);
    await expect(run).rejects.toThrow("Megatech has no such order or machine for your Buzz key.");
  });

  it("stops asking when the form goes", async () => {
    const abort = new AbortController();
    abort.abort();
    const { run, sent } = poll({ [`GET /v1/orders/${ORDER}`]: order("checkout") }, abort.signal);
    expect(await run).toBeUndefined();
    expect(sent).toEqual([]);
  });

  it("reads the order through getOrder's own checks", async () => {
    const { host } = contentHost({ [`GET /v1/orders/${ORDER}`]: order("paid") });
    expect((await getOrder(createApi(host, API), TOKEN, ORDER)).state).toBe("paid");
  });
});
