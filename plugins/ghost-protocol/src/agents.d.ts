// The part of Buzz's agent-type API this plugin uses, trimmed from block/buzz-app at 51d63954 (v1.0.2: src/features/agents/service.ts,
// `AgentType`, `RemoteAgentType` and `AgentCreateProps`; src/features/relay/session.ts for the session's `viewer`), the commit the browser
// tests run on. Block ships the full types as a preview package built from its own repository; this copy keeps the build reproducible
// from this repository alone.
import type * as ReactNamespace from "react";

/** The owner's attestation (NIP-OA): `["auth", <owner public key, 64 hex>, <conditions>, <signature, 128 hex>]`. */
export type NipOaAuthorization = readonly [string, string, string, string];

/**
 * A hosted type's provider: it holds each agent's key and runs it. Buzz calls `provision`, then `activate`, to create one, and asks
 * again after a failure, so each must be safe to repeat. `community` is the agent's `wss://` community.
 */
export type RemoteAgentType = Readonly<{
  /** Makes the agent and resolves with its public key. Not yet its owner's. */
  provision(input: Readonly<{ name: string; picture?: string; community: string; config?: unknown; signal: AbortSignal }>): Promise<Readonly<{ pubkey: string; picture?: string }>>;
  /** Hands over the owner's attestation and starts the agent. */
  activate(input: Readonly<{ pubkey: string; name: string; community: string; auth: NipOaAuthorization; config?: unknown; signal: AbortSignal }>): Promise<void>;
  /** Publishes the agent's profile with this name and picture. */
  profile(input: Readonly<{ pubkey: string; community: string; name: string; picture?: string; signal: AbortSignal }>): Promise<void>;
  /**
   * Stops the turn it is running in one conversation, named by its channel and its thread root (a top-level message's own id). False when
   * nothing there was running. Without it, its turns offer no Stop. Buzz reads true as "Stopping" and waits 30 seconds for the agent to stop.
   */
  interrupt?(input: Readonly<{ pubkey: string; community: string; channelId: string; threadRootId: string; signal: AbortSignal }>): Promise<boolean>;
  /** Stops it and deletes its key. An agent already gone counts as removed. */
  remove(input: Readonly<{ pubkey: string; community: string; signal: AbortSignal }>): Promise<void>;
}>;

/** What a type's part of the New agent dialog receives. The app owns the key, name and picture around it. */
export type AgentCreateProps<Config> = {
  config: Config;
  onChange(config: Config, options?: { suggested?: boolean }): void;
  /** True while Create is working. */
  disabled: boolean;
};

export type AgentType<Config> = {
  id: string;
  title: string;
  description?: string;
  /** A new agent's starting config. */
  defaults(): Readonly<{ config: Config }>;
  /** One short line under the agent's name. */
  summary?(agent: { config?: Config; pubkey?: string; relay?: string; owner?: string }): string;
  /** The type's choices in the New agent dialog. */
  Create?: ReactNamespace.ComponentType<AgentCreateProps<Config>>;
  /**
   * The type places the host's Harness row (`harnessControl`) beside its own controls. Report readiness of the displayed choices through
   * `onReadyChange`: the dialog holds Create back until it is true.
   */
  CreateConfiguration?: ReactNamespace.ComponentType<AgentCreateProps<Config> & { harnessControl: ReactNamespace.ReactNode; onReadyChange?: (ready: boolean) => void }>;
  /** Makes the type hosted: its provider runs each agent. */
  remote?: RemoteAgentType;
  /**
   * A type without `remote` is one whose key Buzz holds: Buzz makes it, attests it and signs for it, and calls `run` with each message
   * that wakes the agent (one at a time, within `timeoutMs`). Without `run`, nothing is dispatched.
   */
  run?(delivery: Delivery): void | Promise<void>;
  timeoutMs?: number;
};

// From block/buzz-app at 90598dc (src/features/agents/service.ts: `Agent`, `AgentsSnapshot`, `AgentHandle`, `Delivery`, `Trigger`;
// src/features/agent-harness/kit.ts: `HarnessKit`, `HarnessConversation`; src/features/host/service.ts: `McpHandler`), trimmed to what
// the Desktop-key type (src/bridge/) uses.

/** A signed event as Buzz hands it over. */
export type RelayEvent = Readonly<{ id: string; pubkey: string; created_at: number; kind: number; tags: readonly (readonly string[])[]; content: string; sig: string }>;

/** One of the owner's agents. `key` is Buzz's own id for the agent in its community. */
export type Agent = Readonly<{ key: string; pubkey: string; name: string; type: string; owner: string; relay: string; config?: unknown; deleting?: true; unfinished?: true }>;

export type AgentsSnapshot = Readonly<{ status: string; agents: readonly Agent[]; running: readonly Agent[] }>;

/** An agent Buzz runs here, as its own type's plugin acts through it. */
export type AgentHandle = Readonly<{
  key: string;
  pubkey: string;
  /** Its community, `wss://`. */
  relay: string;
  owner: string;
  /** Reads the community as the agent. */
  query(filters: readonly object[]): Promise<RelayEvent[]>;
}>;

export type Trigger = Readonly<{ type: string; event?: RelayEvent }>;

export type Delivery = Readonly<{
  trigger: Trigger;
  agent: AgentHandle;
  signal: AbortSignal;
  /** Keeps the run counted as working until `done` settles. */
  workingUntil(done: PromiseLike<unknown>): void;
  /** The plugin declined this request. */
  ignored?(): void;
}>;

/** Where a delivery's turn goes. `where` is `#name`, `DM` or a short channel id. */
export type HarnessConversation = Readonly<{ key: string; channel: string; root?: string; topLevel: boolean; where: string }>;

/** One JSON-RPC message in, its answer out. */
export type McpHandler = (message: unknown) => Promise<unknown>;

export type HarnessKit = Readonly<{
  /** The conversation a delivery goes to; undefined when the harness must not act on it (not the owner's, nor attested by them). */
  conversation(delivery: Delivery, scope: "thread" | "channel"): Promise<HarnessConversation | undefined>;
  /** The agent's Buzz tools over MCP, acting nowhere by default. */
  tools(agent: AgentHandle): McpHandler;
}>;

/**
 * What a tab is given of an agent: its public key, its name and its type's key (`<plugin id>/<type id>`), and, in the Buzz versions this
 * plugin is tested on, its type's config, its community (`relay`, `wss://`) and its owner's key.
 */
export type TabAgent = Readonly<{ pubkey: string; name: string; type: string; config?: unknown; relay?: string; owner?: string }>;

/** A tab added to the settings of agents, after Activity and before History and Settings. */
export type AgentTab = Readonly<{
  id: string;
  title: string;
  component: ReactNamespace.ComponentType<{ agent: TabAgent }>;
  /** Whether the tab shows for this agent. */
  when?: (agent: TabAgent) => boolean;
  /** Calls the listener when `when` may answer otherwise: Buzz then draws its agents again, the list's summaries too. An older Buzz ignores it. */
  subscribe?: (listener: () => void) => () => void;
}>;

export type Agents = {
  register<Config>(type: AgentType<Config>): void;
  registerTab(tab: AgentTab): void;
  /** Present in the Buzz versions the Desktop-key type needs (block/buzz-app 90598dc and later). */
  snapshot?(): AgentsSnapshot;
  subscribe?(listener: () => void): () => void;
  /** An agent of this plugin's own types, while this copy of Buzz runs it. */
  handle?(key: string): AgentHandle | undefined;
  readonly harness?: HarnessKit;
};

/** `ctx.relay.snapshot()`: the session for the community the person is in, once it is ready, and that community's origin. */
export type RelaySnapshot = Readonly<{ status: string; origin?: string; session?: Readonly<{ viewer?: string }> }>;

export type Relay = {
  snapshot(): RelaySnapshot;
};
