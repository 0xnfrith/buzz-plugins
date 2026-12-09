// The part of Buzz's plugin API this plugin uses, trimmed from block/buzz-app at 51d63954 (the BUZZ_APP_REF its browser tests run against): src/features/{host,pages,settings,relay}/service.ts, src/features/relay/{events,outbox}.ts.
// Update it with the host it was written against.
import type * as ReactNamespace from "react";

/**
 * The host's call for the signed-in user's owner attestation (NIP-OA): `["auth", owner, "", sig]`, a signature by the user's key over `sha256("nostr:agent-auth:" + agentPubkey + ":")`. Optional in Buzz's own type, so a host
 * without it is handled. It takes no conditions: the host always signs with empty ones.
 */
export type Host = {
  prepareRemoteAgentAuthorization?: (agentPubkey: string, signal?: AbortSignal) => Promise<unknown>;
};

/** An event as the relay session reads it: checked by the host before the plugin sees it. */
export type EventData = Readonly<{ id: string; pubkey: string; created_at: number; kind: number; content: string; tags: readonly (readonly string[])[] }>;

export type ReadFilter = Readonly<{ kinds?: readonly number[]; authors?: readonly string[]; "#h"?: readonly string[]; "#e"?: readonly string[]; limit?: number; since?: number; until?: number }>;

export type Outbox = {
  supports(kind: number): boolean;
  /** Signs and publishes as the user; it throws at once for a kind it does not take, an empty message or a guest in the channel. */
  send(input: Readonly<{ kind: number; content: string; tags: readonly (readonly string[])[] }>): string;
};

export type RelaySession = {
  read(filters: readonly ReadFilter[], options?: Readonly<{ signal?: AbortSignal }>): Promise<readonly EventData[]>;
  outbox?: Outbox;
};

export type RelaySnapshot = Readonly<{
  /** The signed-in user's public key (64 hex), once Buzz knows it. */
  viewer?: string;
  /** The session, replaced on every reconnect. */
  session?: RelaySession;
}>;

export type RelayData = {
  snapshot(): RelaySnapshot;
  subscribe(listener: () => void): () => void;
};

export type PageProps = Readonly<Record<string, unknown>>;

export type Page = Readonly<{
  id: string;
  title: string;
  component: ReactNamespace.ComponentType<PageProps>;
  layout?: "document" | "workspace";
  primary?: boolean;
}>;

export type SettingsCard = Readonly<{
  id: string;
  title: string;
  group?: "Plugins";
  component: ReactNamespace.ComponentType<Readonly<{ active(): boolean }>>;
}>;

export type Context = {
  react: typeof ReactNamespace;
  host: Host;
  relay: RelayData;
  pages: { register(page: Page): void };
  settingsCards: { register(card: SettingsCard): void };
  effect(setup: () => void | (() => void)): void;
};
