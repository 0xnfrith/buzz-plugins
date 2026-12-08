// The type's config, which Buzz keeps with each agent (and with an agent whose setup is unfinished, in its agent store). It holds the
// person's choices and nothing secret: a Claude token has its own in-memory holder (progress.ts) and never comes here, and a content
// machine's Megatech session and buy code live in this computer's storage (src/content/store.ts), not here. Buzz may sync a config to the
// owner's other devices.
import { CLAUDE_LEADS, type ClaudeWay } from "./constants";

/** What a hosted machine bought from Megatech is: the content machine, or Ripper. Both are bought and made the same way (src/content); they differ in the page they are bought on. */
export type Product = "content" | "ripper";

export type Config = Readonly<{
  /** Which agent the person chose. Absent is a personal agent, as every agent made before this field was: its saved config has none.
   * "content" is a hosted machine, bought from Megatech (src/content): a content machine, or Ripper when `product` says so. */
  machine?: "content";
  /** Which hosted machine "content" is. Absent is the content machine, as every one made before this field was; only "ripper" is read, any other value is the content machine. */
  product?: "ripper";
  /** A content machine's paid order, which `provision` claims a machine for. Set by the form once the order is paid. */
  orderId?: string;
  /** Where it runs. "hosted" is not a choice yet: the form shows it disabled, and nothing accepts it. */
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
export const productOf = (config: unknown): Product => (typeof config === "object" && config !== null && (config as Record<string, unknown>).product === "ripper" ? "ripper" : "content");

/**
 * The config for a hosted machine of `product`. Choosing the other one drops the paid order: an order is bought on one product's page, and
 * the machine Create makes is the order's, whatever the form says.
 */
export function withProduct(config: Config, product: Product): Config {
  const { product: _was, orderId, ...rest } = config;
  const same = productOf(config) === product && config.machine === "content";
  return { ...rest, machine: "content", ...(product === "ripper" ? { product } : {}), ...(same && orderId !== undefined ? { orderId } : {}) };
}

/** Whether a saved config is a content machine's. */
export const isContent = (config: unknown): boolean => typeof config === "object" && config !== null && (config as Record<string, unknown>).machine === "content";

/** A content machine's paid order, or why there is none. */
export function contentFrom(config: unknown): Readonly<{ orderId: string }> | { problem: string } {
  const value = typeof config === "object" && config !== null ? (config as Record<string, unknown>) : {};
  if (value.machine !== "content") return { problem: "Choose which agent to make." };
  if (typeof value.orderId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value.orderId)) return { problem: CONTENT_NOT_PAID };
  return { orderId: value.orderId };
}

/** A personal agent's choices. A content machine is read by `contentFrom`, never here: this runs docker. */
export function chosenFrom(config: unknown): Chosen | { problem: string } {
  const value = typeof config === "object" && config !== null ? (config as Record<string, unknown>) : {};
  // First, before anything else is read: whatever else the config holds, a content machine runs no docker command.
  if (value.machine !== undefined) return { problem: value.machine === "content" ? "A content machine is not made on this computer." : "Choose which agent to make." };
  if (value.place === "hosted") return { problem: "Hosted is coming soon." };
  if (value.place !== "local") return { problem: "Choose where the agent runs." };
  if (typeof value.selfUpdate !== "boolean") return { problem: "Answer the question about updating itself." };
  if (value.claudeWay !== "login" && value.claudeWay !== "token") return { problem: "Choose how to sign in to Claude." };
  return { selfUpdate: value.selfUpdate, claudeWay: value.claudeWay };
}
