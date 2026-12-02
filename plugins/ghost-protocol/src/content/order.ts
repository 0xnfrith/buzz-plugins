// The order, from the plugin's side. The order service tells the order's id only to the website (Stripe returns the buyer to
// `<site>/buy/content-machine/?order=<id>&checkout=done`), and it has no route for the plugin to find an order by its code or its key. So
// the person pastes the id, or that whole address, back into the form, and the plugin asks after the order with its session until it is
// paid.
import type { Product } from "../gp/config";
import { ContentError, getOrder, type Order, type OrderState } from "./api";
import type { Purchase } from "./store";

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/** The order id in what the person pasted: a bare id, or an address with `order=<id>`, or any text holding one id. */
export function parseOrderId(text: string): string | undefined {
  const trimmed = text.trim();
  if (trimmed === "") return undefined;
  try {
    const url = new URL(trimmed);
    const param = url.searchParams.get("order");
    if (param !== null && new RegExp(`^${UUID.source}$`, "i").test(param)) return param.toLowerCase();
  } catch {
    // Not an address: look for an id in the text.
  }
  return UUID.exec(trimmed)?.[0].toLowerCase();
}

/** What an order's state means for Create. */
export type OrderStage =
  /** Not paid yet: keep asking. */
  | "waiting"
  /** Paid (or a machine was made for it already): Create can go. */
  | "paid"
  /** Over: ended, expired or failed. The person buys again. */
  | "closed";

export function stageOf(state: OrderState): OrderStage {
  if (state === "paid" || state === "claimed") return "paid";
  if (state === "created" || state === "checkout") return "waiting";
  return "closed";
}

export const CLOSED_TEXT: Readonly<Record<string, string>> = {
  ended: "That order has ended. Buy again.",
  expired: "That checkout expired before it was paid. Buy again.",
  failed: "That payment could not be started. Buy again.",
};

/** The order a purchase holds for `product`: the one pasted while the form was on that product, and none for the other. */
export const orderFor = (purchase: Purchase | undefined, product: Product): string | undefined => (purchase !== undefined && (purchase.product ?? "content") === product ? purchase.orderId : undefined);

/** The order the form works on: the one pasted on this computer, or, when that is gone, the one the agent's settings already name. */
export const activeOrderId = (pastedOrderId: string | undefined, configOrderId: string | undefined): string | undefined => pastedOrderId ?? configOrderId;

/** Whether the last answer says this order is paid (or claimed). */
export const isPaid = (order: Order | undefined, orderId: string | undefined): order is Order => order !== undefined && orderId !== undefined && order.id === orderId && stageOf(order.state) === "paid";

/** Whether Create can go: the settings name an order and the last answer for that same order says it is paid. */
export const readyFor = (configOrderId: string | undefined, order: Order | undefined): boolean => isPaid(order, configOrderId);

/** How often the form asks after an order that is not paid yet. */
export const POLL_MS = 4000;

export type PollDeps = Readonly<{
  /** Runs one call with the session (src/content/session.ts `withSession`). */
  session<T>(call: (token: string) => Promise<T>): Promise<T>;
  api: Parameters<typeof getOrder>[0];
  sleep(ms: number, signal: AbortSignal): Promise<void>;
  signal: AbortSignal;
  /** Each answer, as it comes. */
  onOrder?(order: Order): void;
}>;

/**
 * Asks after the order until it is paid or closed, or `signal` aborts. Resolves with the last order read. A failure that may pass (no
 * answer, the service unavailable, a rate limit) is waited out; any other rejects.
 */
export async function waitForPaid(deps: PollDeps, orderId: string): Promise<Order | undefined> {
  const { session, api, sleep, signal, onOrder } = deps;
  while (!signal.aborted) {
    try {
      const order = await session((token) => getOrder(api, token, orderId));
      onOrder?.(order);
      if (stageOf(order.state) !== "waiting") return order;
    } catch (error) {
      const passing = error instanceof ContentError && (error.code === "network" || error.code === "unavailable" || error.code === "rate_limited");
      if (!passing) throw error;
    }
    await sleep(POLL_MS, signal);
  }
  return undefined;
}
