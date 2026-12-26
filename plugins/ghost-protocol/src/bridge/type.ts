// The "Megatech, key in Buzz" agent type: a GHOST Protocol agent in Docker on this computer whose key Buzz Desktop holds, for a community
// that requires NIP-FI (an organization's sign-in for every member, agents included). Such a community admits an agent only with evidence
// that Desktop mints and attaches itself, so Desktop makes the agent's key, attests it and signs for it, and the agent reaches Buzz only
// through this plugin (the bridge: src/bridge/link.ts, and GHOST Protocol's `gp bridge`).
//
// What that changes for its owner, and the panel says so: the agent works only while Buzz Desktop is open and runs it; it is woken only by
// a mention or a direct message (Desktop decides which, and only its owner's own or attested ones), never by a channel's other messages;
// and it has GHOST Protocol's own Buzz tools, no more.
import type { AgentType, Delivery, HarnessKit, RelayEvent } from "../agents.d";

export const BRIDGE_TYPE_ID = "desktop-key";

export type BridgeConfig = Readonly<Record<string, never>>;

/** What the type needs of the rest: where an agent's deliveries go (its bridge, once it runs). */
export type BridgeTypeDeps = Readonly<{
  harness: HarnessKit | undefined;
  /** Hands one delivery to the agent's bridge; false when the agent has none (its container is not made or not running yet). */
  deliver(agent: string, delivery: Readonly<Record<string, unknown>>): boolean;
}>;

const HEX64 = /^[0-9a-f]{64}$/;

/** The thread root an event replies to, read from its NIP-10 `e` tags as GHOST Protocol's channel reads it; undefined at the top level. */
export function threadOf(event: RelayEvent): string | undefined {
  let root: string | undefined;
  let reply: string | undefined;
  for (const t of event.tags) {
    if (t[0] !== "e" || typeof t[1] !== "string" || !HEX64.test(t[1])) continue;
    if (t[3] === "root") root = t[1];
    else if (t[3] === "reply") reply = t[1];
  }
  return reply ? (root ?? reply) : undefined;
}

/** What a thread can start with: every kind Buzz shows as a row in a channel, and a forum's posts and comments. Asked for with the root's id, because a relay can search for seconds for an id asked for alone. */
const ROOT_KINDS = [9, 40002, 40008, 40099, 45001, 45003, 48100, 48103];

/** The messages of a thread the agent may read, for the delivery's thread context; undefined when they could not be read. */
export async function threadEvents(delivery: Delivery, root: string): Promise<RelayEvent[] | undefined> {
  try {
    return await delivery.agent.query([{ ids: [root], kinds: ROOT_KINDS }, { kinds: [9], "#e": [root], limit: 200 }]);
  } catch {
    return undefined;
  }
}

/** One delivery for the agent: a mention or DM Desktop admits, with its thread; anything else is declined. */
export async function handle(deps: BridgeTypeDeps, delivery: Delivery): Promise<void> {
  const event = delivery.trigger.event;
  if (delivery.trigger.type !== "mention" || event === undefined || !deps.harness) return delivery.ignored?.();
  const conversation = await deps.harness.conversation(delivery, "thread");
  if (conversation === undefined) return delivery.ignored?.();
  const root = threadOf(event);
  const context = root === undefined ? undefined : await threadEvents(delivery, root);
  const handed = deps.deliver(delivery.agent.pubkey, {
    id: event.id,
    event,
    ...(context === undefined ? {} : { context }),
    ...(conversation.where === "DM" ? { dm: true } : {}),
  });
  if (!handed) delivery.ignored?.();
}

export function bridgeAgentType(deps: BridgeTypeDeps): AgentType<BridgeConfig> {
  return {
    id: BRIDGE_TYPE_ID,
    title: "Megatech, key in Buzz",
    description:
      "Your GHOST Protocol agent in Docker on this computer, for a community that requires your organization's sign-in. Buzz holds its key, so it works only while Buzz is open, and it answers mentions and direct messages only.",
    defaults: () => ({ config: {} }),
    summary: () => "On this computer, key in Buzz",
    run: (delivery) => handle(deps, delivery),
    timeoutMs: 60_000,
  };
}
