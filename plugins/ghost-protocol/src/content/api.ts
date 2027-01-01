// The content machine's order service, as the plugin calls it: every call is one `host.request` to the stage's origin (declared in
// manifest.json's `host.networkOrigins`), JSON in and out, with the plugin's session as a bearer where the route needs one. Every failure
// becomes a ContentError with the service's code and one line for the person. The shapes are the service's published contract
// (openapi.yaml of the content machine's order service, version 0.6.0).
import type { Host, HostRequest, HostResponse, OwnerAuthorization } from "../buzz";
import type { Product } from "../gp/config";

/** The service's error codes, and what the person reads for each. */
const MESSAGES: Readonly<Record<string, string>> = {
  bad_request: "Megatech refused the request as malformed. Update this plugin, or try again.",
  invalid_code: "That buy link has expired or was used. Get a new one.",
  bad_attestation: "Megatech did not accept Buzz's signature for your key. Sign in to Buzz again and retry.",
  conflict: "The machine is busy, failed or was removed. Wait a minute and try again; if it keeps saying so, contact Megatech.",
  forbidden: "That file is not this machine's to reach.",
  method_not_allowed: "Megatech does not take that request. Update this plugin.",
  misconfigured: "Megatech's order service is misconfigured. Try again later.",
  not_allowed: "Your Megatech account is not on the list for content machines yet.",
  not_found: "Megatech has no such order or machine for your Buzz key.",
  not_paid: "The order is not paid yet.",
  order_closed: "That order is closed (ended, expired or failed). Buy again.",
  payment_unavailable: "Megatech could not start the payment. Buy again.",
  provisioner_unavailable: "Megatech could not start or stop the machine. Contact Megatech: the machine may need a hand.",
  rate_limited: "Too many tries. Wait a minute and try again.",
  relay_refused: "This community's relay does not let your agent in, so nothing was started. Either the relay's admin has not turned on owner attestations (BUZZ_ALLOW_NIP_OA_AUTH=true), or you are not a member of that relay. Once that is put right, press Finish setup on the agent: your order waits.",
  too_large: "That request is too large.",
  unauthorized: "Your Megatech session ended. Try again: the plugin signs in afresh.",
  unavailable: "Megatech's order service is unavailable. Try again shortly.",
  zernio_unavailable: "The social-account service did not answer. Try again.",
};

export class ContentError extends Error {
  /** The service's code (`not_paid`…), or `network` (no answer) or `unexpected` (an answer the plugin cannot read). */
  readonly code: string;
  /** The HTTP status, or 0 with no answer. */
  readonly status: number;
  constructor(code: string, status: number, message: string) {
    super(message);
    this.name = "ContentError";
    this.code = code;
    this.status = status;
  }
}

/** The ContentError for an answer that is not 2xx. */
export function errorOf(response: HostResponse): ContentError {
  let code = "";
  try {
    const parsed: unknown = JSON.parse(response.body);
    if (typeof parsed === "object" && parsed !== null && typeof (parsed as { error?: unknown }).error === "string") code = (parsed as { error: string }).error;
  } catch {
    // Not JSON: the code stays empty.
  }
  if (code === "rate_limited") {
    const after = Number(response.headers["retry-after"] ?? response.headers["Retry-After"]);
    if (Number.isFinite(after) && after > 0) return new ContentError(code, response.status, `Too many tries. Wait ${Math.ceil(after)} seconds and try again.`);
  }
  const message = MESSAGES[code];
  if (code !== "" && message !== undefined) return new ContentError(code, response.status, message);
  return new ContentError("unexpected", response.status, `Megatech answered something this plugin does not read (HTTP ${response.status}). Try again, or update this plugin.`);
}

export type Api = Readonly<{
  base: string;
  /** One call: resolves with the parsed JSON of a 2xx answer, rejects with a ContentError otherwise. */
  call(input: Readonly<{ method: "GET" | "POST" | "PUT" | "DELETE"; path: string; token?: string; body?: unknown; timeoutMs?: number }>): Promise<Record<string, unknown>>;
}>;

/** How long a call waits: the routes that start or retire a machine wait for the provisioner, which can take more than the default. */
export const SLOW_MS = 180_000;
export const QUICK_MS = 30_000;

export function createApi(host: Host, base: string): Api {
  return {
    base,
    async call({ method, path, token, body, timeoutMs = QUICK_MS }) {
      if (typeof host.request !== "function") throw new ContentError("unsupported", 0, "This Buzz cannot reach Megatech. Use the Buzz desktop app.");
      const headers: Record<string, string> = { accept: "application/json" };
      if (token !== undefined) headers.authorization = `Bearer ${token}`;
      if (body !== undefined) headers["content-type"] = "application/json";
      const input: HostRequest = { url: `${base}${path}`, method, headers, timeoutMs, ...(body === undefined ? {} : { body: JSON.stringify(body) }) };
      let response: HostResponse;
      try {
        // A method of the host: `this` must be the host.
        response = await host.request(input);
      } catch {
        throw new ContentError("network", 0, `Could not reach Megatech (${new URL(base).host}). Check your connection and try again.`);
      }
      if (response.status < 200 || response.status > 299) throw errorOf(response);
      try {
        const parsed: unknown = JSON.parse(response.body);
        if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
      } catch {
        // Falls through.
      }
      throw new ContentError("unexpected", response.status, `Megatech answered something this plugin does not read (HTTP ${response.status}). Try again, or update this plugin.`);
    },
  };
}

const HEX32 = /^[0-9a-f]{32}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const unread = (what: string) => new ContentError("unexpected", 200, `Megatech's answer had no ${what}. Update this plugin, or try again.`);

export type Challenge = Readonly<{ code: string; expiresAt: number }>;
export type Session = Readonly<{ token: string; pubkey: string; expiresAt: number }>;
export type OrderState = "created" | "checkout" | "paid" | "claimed" | "ended" | "expired" | "failed";
export type Order = Readonly<{ id: string; state: OrderState; paidAt: number | null }>;
/**
 * What became of an order's subscription, as the service says it (`order.subscription`): `none` (a one-time payment), `active` (the order is running), `ended` (the payment service says it is over) and
 * `to_end`: the order is ended and its subscription is not, so the owner may still be charged. `null` is a service that does not say, which is read as ended, as it was before the field.
 */
export type SubscriptionState = "none" | "active" | "ended" | "to_end";
/** What a cancel answered: the order's state, and what became of its subscription. */
export type Cancelled = Readonly<{ state: OrderState; subscription: SubscriptionState | null }>;
export type MachineState = "created" | "starting" | "running" | "removed" | "failed";
/** Whether other people may talk to the agent, whom the owner picked, and the connectors opened for them. */
export type Others = Readonly<{
  /** Whether they are heard now. */
  on: boolean;
  /** The owner turned it on, and it does not hold now (`reason`). */
  paused: boolean;
  /** Whom the owner picked, kept while it is off. */
  people: readonly string[];
  /** The connectors the agent may use for them, and the ones it has used, by the names of their servers. */
  open: readonly string[];
  seen: readonly string[];
  /** The number of this state: a change is made over it and no other. */
  rev: number;
  /** Whether it can be turned on for this agent now, and why not. */
  available: boolean;
  reason: "update" | "sign_in" | "plan" | null;
}>;
export type Machine = Readonly<{
  agentPubkey: string;
  orderId: string;
  state: MachineState;
  relayUrl: string;
  createdAt: number;
  updatedAt: number;
  lastStatus: string | null;
  lastSeenAt: number | null;
  /** Who may give it work: the owner first, then the keys the owner added while that could be done. Empty for a service that does not say. */
  senders: readonly string[];
  /** The switch for other people, or null from a service that has none. */
  others: Others | null;
  /** The product of the machine's order, when the service says it (null from one that does not). */
  product: Product | null;
}>;
export type Link = Readonly<{ method: "GET" | "PUT"; url: string; expiresAt: number }>;

/** The platforms the service can connect, in its order. */
export const PLATFORMS = ["instagram", "tiktok", "youtube", "facebook", "linkedin", "threads", "x", "pinterest", "bluesky"] as const;
export type Platform = (typeof PLATFORMS)[number];

const ORDER_STATES: readonly string[] = ["created", "checkout", "paid", "claimed", "ended", "expired", "failed"];
const SUBSCRIPTION_STATES: readonly string[] = ["none", "active", "ended", "to_end"];
const MACHINE_STATES: readonly string[] = ["created", "starting", "running", "removed", "failed"];

/** `POST /v1/identity/challenge`: a code to prove the Buzz key over, good for five minutes. */
export async function challenge(api: Api): Promise<Challenge> {
  const answer = await api.call({ method: "POST", path: "/v1/identity/challenge", body: {} });
  if (typeof answer.code !== "string" || !HEX32.test(answer.code)) throw unread("code");
  return { code: answer.code, expiresAt: typeof answer.expiresAt === "number" ? answer.expiresAt : 0 };
}

/** `POST /v1/identity/verify`: the code and the owner's tag over its digest; a session of two hours. */
export async function verify(api: Api, code: string, attestation: OwnerAuthorization): Promise<Session> {
  const answer = await api.call({ method: "POST", path: "/v1/identity/verify", body: { code, attestation: [...attestation] } });
  if (typeof answer.sessionToken !== "string" || !HEX32.test(answer.sessionToken)) throw unread("session");
  if (typeof answer.pubkey !== "string" || !HEX64.test(answer.pubkey)) throw unread("key");
  return { token: answer.sessionToken, pubkey: answer.pubkey, expiresAt: typeof answer.expiresAt === "number" ? answer.expiresAt : 0 };
}

/** `GET /v1/orders/{id}`: the order's state, for the key the session proved. */
export async function getOrder(api: Api, token: string, id: string): Promise<Order> {
  const answer = await api.call({ method: "GET", path: `/v1/orders/${encodeURIComponent(id)}`, token });
  const order = answer.order as Record<string, unknown> | undefined;
  if (typeof order !== "object" || order === null || typeof order.state !== "string" || !ORDER_STATES.includes(order.state)) throw unread("order");
  return { id: typeof order.id === "string" ? order.id : id, state: order.state as OrderState, paidAt: typeof order.paidAt === "number" ? order.paidAt : null };
}

/**
 * `POST /v1/orders/{id}/cancel`: the owner ends what they bought. The machine is retired and removed, the order ends, and the order's subscription ends at once, with no
 * refund of the period paid for, unless the payment service would not end it: then the answer says `to_end` and the owner is told so (src/content/cancel.ts). It is the owner's
 * alone (another key's order is `not_found`) and safe to repeat: an order that has ended answers the same. Resolves with the order's state, `ended`, and what became of its
 * subscription (`null` for a service that does not say). An id that is not a UUID is `not_found`, and nothing is sent.
 */
export async function cancelOrder(api: Api, token: string, id: string): Promise<Cancelled> {
  if (!UUID.test(id)) throw new ContentError("not_found", 404, MESSAGES.not_found ?? "Megatech has no such order.");
  const answer = await api.call({ method: "POST", path: `/v1/orders/${id}/cancel`, token, timeoutMs: SLOW_MS });
  const order = answer.order as Record<string, unknown> | undefined;
  if (typeof order !== "object" || order === null || typeof order.state !== "string" || !ORDER_STATES.includes(order.state)) throw unread("order");
  const subscription = typeof order.subscription === "string" && SUBSCRIPTION_STATES.includes(order.subscription) ? (order.subscription as SubscriptionState) : null;
  return { state: order.state as OrderState, subscription };
}

const REASONS: readonly unknown[] = ["update", "sign_in", "plan"];
function othersOf(value: unknown): Others | null {
  if (typeof value !== "object" || value === null) return null;
  const o = value as Record<string, unknown>;
  if (typeof o.on !== "boolean" || typeof o.rev !== "number" || !Array.isArray(o.people)) return null;
  const names = (list: unknown) => (Array.isArray(list) ? list.filter((name): name is string => typeof name === "string") : []);
  return {
    on: o.on,
    paused: o.paused === true,
    people: names(o.people).filter((key) => HEX64.test(key)),
    open: names(o.open),
    seen: names(o.seen),
    rev: o.rev,
    available: o.available === true,
    reason: REASONS.includes(o.reason) ? (o.reason as Others["reason"]) : null,
  };
}

function machineOf(answer: Record<string, unknown>): Machine {
  const machine = answer.machine as Record<string, unknown> | undefined;
  if (typeof machine !== "object" || machine === null || typeof machine.agentPubkey !== "string" || !HEX64.test(machine.agentPubkey)) throw unread("machine");
  if (typeof machine.state !== "string" || !MACHINE_STATES.includes(machine.state)) throw unread("machine state");
  const num = (value: unknown) => (typeof value === "number" ? value : null);
  return {
    agentPubkey: machine.agentPubkey,
    orderId: typeof machine.orderId === "string" ? machine.orderId : "",
    state: machine.state as MachineState,
    relayUrl: typeof machine.relayUrl === "string" ? machine.relayUrl : "",
    createdAt: num(machine.createdAt) ?? 0,
    updatedAt: num(machine.updatedAt) ?? 0,
    lastStatus: typeof machine.lastStatus === "string" ? machine.lastStatus : null,
    lastSeenAt: num(machine.lastSeenAt),
    senders: Array.isArray(machine.senders) ? machine.senders.filter((key): key is string => typeof key === "string" && HEX64.test(key)) : [],
    others: othersOf(machine.others),
    // The service names the content machine `content-machine`, which is this plugin's `content`.
    product: machine.product === "content-machine" ? "content" : machine.product === "ripper" || machine.product === "personal" ? machine.product : null,
  };
}

/** `POST /v1/machines`: the machine a paid order of this key bought, under the name typed in New agent. The same order again answers the same machine, and keeps its first name. */
export async function createMachine(api: Api, token: string, orderId: string, relayUrl: string, name: string): Promise<Machine> {
  return machineOf(await api.call({ method: "POST", path: "/v1/machines", token, body: { orderId, relayUrl, name }, timeoutMs: SLOW_MS }));
}

/** `POST /v1/claims/redeem`: a claim code someone bought for this key, redeemed for a machine whose owner is this key, under the name typed in New agent. The same key redeeming again answers the same machine (or a new one, when the first
 * failed to start); a code that is not good, or is another key's, is `invalid_code`. */
export async function redeemClaim(api: Api, token: string, code: string, relayUrl: string, name: string): Promise<Machine> {
  return machineOf(await api.call({ method: "POST", path: "/v1/claims/redeem", token, body: { code, relayUrl, name }, timeoutMs: SLOW_MS }));
}

/** `POST /v1/machines/{pubkey}/activate`: the owner's NIP-OA tag over the agent's key; starts the machine. A second call starts nothing. */
export async function activateMachine(api: Api, token: string, pubkey: string, attestation: OwnerAuthorization): Promise<Machine> {
  return machineOf(await api.call({ method: "POST", path: `/v1/machines/${pubkey}/activate`, token, body: { attestation: [...attestation] }, timeoutMs: SLOW_MS }));
}

/**
 * `PUT /v1/machines/{pubkey}/senders`: the whole list of who may give the machine work, the owner first. It takes keys off and adds none. The owner's session only. Answers the machine as it
 * now stands, so what Megatech kept is what is read back.
 */
export async function putSenders(api: Api, token: string, pubkey: string, senders: readonly string[]): Promise<Machine> {
  return machineOf(await api.call({ method: "PUT", path: `/v1/machines/${pubkey}/senders`, token, body: { senders: [...senders] } }));
}

/**
 * `PUT /v1/machines/{pubkey}/others`: the switch, the people and the opened connectors, whole, as they are to stand, made from the state `rev` names (another one since is a `conflict`). What gives
 * more needs the owner's tag over it (src/content/senders.ts). The owner's session only.
 */
export async function putOthers(api: Api, token: string, pubkey: string, wanted: Readonly<{ on: boolean; people: readonly string[]; open: readonly string[]; rev: number; attestation?: OwnerAuthorization }>): Promise<Machine> {
  return machineOf(await api.call({ method: "PUT", path: `/v1/machines/${pubkey}/others`, token, body: { ...wanted } }));
}

/** `GET /v1/machines/{pubkey}`: the machine's state. */
export async function getMachine(api: Api, token: string, pubkey: string): Promise<Machine> {
  return machineOf(await api.call({ method: "GET", path: `/v1/machines/${pubkey}`, token }));
}

/** `DELETE /v1/machines/{pubkey}`: retires it, ends the order and ends its subscription (the same as the order's cancel). A machine already gone is a success. */
export async function removeMachine(api: Api, token: string, pubkey: string): Promise<void> {
  await api.call({ method: "DELETE", path: `/v1/machines/${pubkey}`, token, timeoutMs: SLOW_MS });
}

/**
 * `POST /v1/machines/{pubkey}/interrupt`: the owner's Stop on a turn of the machine. True when Megatech kept the request for the machine to take, false when
 * the machine is not up and nothing could be running. The channel and the thread root are the conversation Buzz named.
 */
export async function interruptMachine(api: Api, token: string, pubkey: string, channelId: string, threadRootId: string): Promise<boolean> {
  const answer = await api.call({ method: "POST", path: `/v1/machines/${pubkey}/interrupt`, token, body: { channelId, threadRootId } });
  if (typeof answer.queued !== "boolean") throw unread("answer");
  return answer.queued;
}

/**
 * `POST /v1/machines/{pubkey}/wake`: the owner opened `channelId`, so a sleeping machine whose agent is in it starts now rather than when the owner's
 * message lands. True when the order service started it, false when it was awake already. The order service refuses a conversation that is not the agent's, and more
 * than one ask a minute or twenty an hour.
 */
export async function wakeMachine(api: Api, token: string, pubkey: string, channelId: string): Promise<boolean> {
  const answer = await api.call({ method: "POST", path: `/v1/machines/${pubkey}/wake`, token, body: { channelId } });
  if (typeof answer.woke !== "boolean") throw unread("answer");
  return answer.woke;
}

/** `POST /v1/machines/{pubkey}/socials`: Zernio's address to connect one platform's account to the machine. */
export async function socialsLink(api: Api, token: string, pubkey: string, platform: Platform): Promise<string> {
  const answer = await api.call({ method: "POST", path: `/v1/machines/${pubkey}/socials`, token, body: { platform } });
  if (typeof answer.url !== "string" || !/^https:\/\/[^ ]+$/.test(answer.url)) throw unread("address");
  return answer.url;
}

function linkOf(answer: Record<string, unknown>, method: "GET" | "PUT"): Link {
  const link = answer.link as Record<string, unknown> | undefined;
  if (typeof link !== "object" || link === null || link.method !== method || typeof link.url !== "string" || !link.url.startsWith("https://")) throw unread("link");
  return { method, url: link.url, expiresAt: typeof link.expiresAt === "number" ? link.expiresAt : 0 };
}

/** `POST /v1/machines/{pubkey}/uploads`: a PUT link for one object of the machine's `raw/` folder. */
export async function uploadLink(api: Api, token: string, pubkey: string, key: string): Promise<Link> {
  return linkOf(await api.call({ method: "POST", path: `/v1/machines/${pubkey}/uploads`, token, body: { key } }), "PUT");
}

/** `POST /v1/machines/{pubkey}/media`: a GET link for one object (`get`) or for a folder's listing (`list`, the key ending at the folder). */
export async function mediaLink(api: Api, token: string, pubkey: string, op: "get" | "list", key: string): Promise<Link> {
  return linkOf(await api.call({ method: "POST", path: `/v1/machines/${pubkey}/media`, token, body: { op, key } }), "GET");
}

export const isOrderId = (value: string): boolean => UUID.test(value);
