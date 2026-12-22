// The type's config, which Buzz keeps with each agent (and with an agent whose setup is unfinished, in its agent store). It holds the
// person's choices and nothing secret: a Claude token has its own in-memory holder (progress.ts) and never comes here, and a content
// machine's Megatech session and buy code live in this computer's storage (src/content/store.ts), not here. Buzz may sync a config to the
// owner's other devices.
import { CLAUDE_LEADS, WORDS, type ClaudeWay } from "./constants";

/** What a hosted machine bought from Megatech is: the content machine, Ripper, or a hosted personal agent. All are bought and made the same way (src/content); they differ in the page they are bought on. A hosted
 * personal agent may also be redeemed from a claim code that someone else bought for its owner. */
export type Product = "content" | "ripper" | "personal";

export type Config = Readonly<{
  /** Which agent the person chose. Absent is a personal agent, as every agent made before this field was: its saved config has none.
   * "content" is a hosted machine, bought from Megatech (src/content): a content machine, or Ripper when `product` says so. */
  machine?: "content";
  /** Which hosted machine "content" is. Absent is the content machine, as every one made before this field was; "ripper" and "personal" are read, any other value is the content machine. */
  product?: "ripper" | "personal";
  /** A content machine's paid order, which `provision` claims a machine for. Set by the form once the order is paid. */
  orderId?: string;
  /** A hosted personal agent made from a claim code rather than an order: `provision` redeems the code this computer holds (src/content/store.ts). The code itself is never here, since Buzz may sync a config. */
  claim?: true;
  /** Where it runs: always "local", this computer. A hosted agent is `machine: "content"` instead. The form once showed a disabled "hosted" here, from
   * before the hosted personal agent was built: a saved config that still says it is read, and Create (or Buzz's Finish setup) answers it with `WORDS.oldHosted`, which says what to choose in New agent instead. */
  place: "local";
  /** The answer to "Let GHOST Protocol update itself?"; null until the person answers, and Create waits for an answer. */
  selfUpdate: boolean | null;
  claudeWay: ClaudeWay;
  /** The folders on this computer the agent may use (folders.ts): none unless chosen. Each is a path and, when the rule asked for one,
   * the person's yes. Absent is none, as every agent made before this field was. */
  folders?: readonly Readonly<{ path: string; yes?: true }>[];
}>;

/** A new agent's settings: the way Claude leads with is `leads`, which is `CLAUDE_LEADS` unless a test asks for the other. */
export const startingConfig = (leads: ClaudeWay = CLAUDE_LEADS): Config => ({ place: "local", selfUpdate: null, claudeWay: leads });

/** What a saved config says, or why it cannot be used. */
export type Chosen = Readonly<{ selfUpdate: boolean; claudeWay: ClaudeWay }>;

/** What Create says of a content machine whose order is not paid yet. */
export const CONTENT_NOT_PAID = "Buy the content machine first: Create agent waits until the order is paid.";

/** Which hosted machine a config chose: Ripper when it says so, the content machine otherwise. */
export function productOf(config: unknown): Product {
  const product = typeof config === "object" && config !== null ? (config as Record<string, unknown>).product : undefined;
  return product === "ripper" || product === "personal" ? product : "content";
}

/**
 * The config for a hosted machine of `product`. Choosing the other one drops the paid order: an order is bought on one product's page, and
 * the machine Create makes is the order's, whatever the form says.
 */
export function withProduct(config: Config, product: Product): Config {
  const { product: _was, orderId, claim, ...rest } = config;
  const same = productOf(config) === product && config.machine === "content";
  return { ...rest, machine: "content", ...(product !== "content" ? { product } : {}), ...(same && orderId !== undefined ? { orderId } : {}), ...(same && claim === true ? { claim } : {}) };
}

/** The config of a hosted personal agent made from a claim code (`on`), or bought by its owner (`!on`): a change of way drops the order. */
export function withClaim(config: Config, on: boolean): Config {
  const { orderId: _order, claim: _claim, ...rest } = withProduct(config, "personal");
  return on ? { ...rest, claim: true } : rest;
}

/** Whether a saved config is a content machine's. */
export const isContent = (config: unknown): boolean => typeof config === "object" && config !== null && (config as Record<string, unknown>).machine === "content";

/** What Create says of a claimed personal agent whose code has not been entered yet. */
export const CLAIM_NOT_ENTERED = "Enter the claim code first: Create agent waits until it is entered.";

/** A content machine's paid order, a hosted personal agent's claim, or why there is neither. */
export function contentFrom(config: unknown): Readonly<{ orderId: string }> | Readonly<{ claim: true }> | { problem: string } {
  const value = typeof config === "object" && config !== null ? (config as Record<string, unknown>) : {};
  if (value.machine !== "content") return { problem: "Choose which agent to make." };
  if (value.claim === true && value.product === "personal") return { claim: true };
  if (typeof value.orderId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value.orderId)) return { problem: CONTENT_NOT_PAID };
  return { orderId: value.orderId };
}

/** A personal agent's choices. A content machine is read by `contentFrom`, never here: this runs docker. */
export function chosenFrom(config: unknown): Chosen | { problem: string } {
  const value = typeof config === "object" && config !== null ? (config as Record<string, unknown>) : {};
  // First, before anything else is read: whatever else the config holds, a content machine runs no docker command.
  if (value.machine !== undefined) return { problem: value.machine === "content" ? "A content machine is not made on this computer." : "Choose which agent to make." };
  if (value.place === "hosted") return { problem: WORDS.oldHosted };
  if (value.place !== "local") return { problem: "Choose where the agent runs." };
  if (typeof value.selfUpdate !== "boolean") return { problem: "Answer the question about updating itself." };
  if (value.claudeWay !== "login" && value.claudeWay !== "token") return { problem: "Choose how to sign in to Claude." };
  return { selfUpdate: value.selfUpdate, claudeWay: value.claudeWay };
}
