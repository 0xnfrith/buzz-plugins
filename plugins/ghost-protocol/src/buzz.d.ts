// The part of Buzz's plugin API this plugin uses, trimmed from block/buzz-app at 51d63954 (v1.0.2: src/features/host/service.ts for
// `runCommand`, `spawn`, `request` and `prepareRemoteAgentAuthorization`, src/features/pages/service.ts for `pages`), the commit the
// browser tests run on; the same members are in v1.0.6. Block ships the full types as a preview
// package built from its own repository; this copy keeps the build reproducible from this repository alone.
import type * as ReactNamespace from "react";

/** What `spawn` takes of its options. `args` follow the arguments the manifest fixes for the process. */
export type SpawnOptions = Readonly<{
  args?: readonly string[];
  onStdout?(data: string): void;
  onStderr?(data: string): void;
}>;

export type HostProcess = Readonly<{
  /** Writes to its stdin. */
  write(data: string): Promise<void>;
  /** Writes any final `data`, then closes its stdin. */
  end(data?: string): Promise<void>;
  /** Asks it to stop, then kills it and its descendants. */
  kill(): Promise<void>;
  /** The exit code once it exits; null when a signal ended it. */
  exited: Promise<number | null>;
}>;

/** One HTTPS request through the desktop app's native client, to an origin the manifest declares in `host.networkOrigins`. */
export type HostRequest = Readonly<{
  url: string;
  method?: "GET" | "HEAD" | "POST" | "PUT" | "PATCH" | "DELETE";
  headers?: Readonly<Record<string, string>>;
  /** Text, at most 1 MiB. */
  body?: string;
  /** 1 to 180000 milliseconds; 30000 when absent. */
  timeoutMs?: number;
}>;

export type HostResponse = Readonly<{ status: number; headers: Readonly<Record<string, string>>; body: string }>;

/** The owner's NIP-OA tag over a 64-hex value: `["auth", <owner>, "", <signature>]`. */
export type OwnerAuthorization = readonly [string, string, string, string];

export type Host = {
  /**
   * Runs a command the manifest declares in `host.commands`, whose arguments are all fixed there, and resolves with its stdout. It
   * resolves with null when anything went wrong (no such program, a non-zero exit, no answer in 5 seconds, more output than it declares,
   * or a Buzz that is not the desktop app), and never says which. A method: call it on `host`.
   */
  runCommand?: (id: string, input?: string) => Promise<string | null>;
  /** Starts a process the manifest declares in `host.processes`. Desktop only. A method: call it on `host`. */
  spawn?: (id: string, options?: SpawnOptions) => Promise<HostProcess>;
  /** Sends one request to a declared origin. No redirects are followed and no cookies are sent. Desktop only. A method: call it on `host`. */
  request?: (input: HostRequest) => Promise<HostResponse>;
  /**
   * The signed-in owner's NIP-OA tag over `agentPubkey` (any 64 lowercase hex), signed by Buzz without a prompt. It authorises nothing
   * by itself. A method: call it on `host`.
   */
  prepareRemoteAgentAuthorization?: (agentPubkey: string, signal?: AbortSignal) => Promise<OwnerAuthorization>;
  /**
   * A directory's absolute path with links resolved (Buzz's own canonical path: on Windows `C:\...`, the system's final path), for a plugin
   * whose manifest declares `host.files`. With `create: false` a missing path or one that is not a directory rejects. `~` is the user's
   * home. Desktop only, from v1.0.11. A method: call it on `host`.
   */
  resolveDirectory?: (path: string, options?: Readonly<{ create?: boolean }>) => Promise<string>;
};

export type PageProps = Readonly<Record<string, unknown>>;

export type Page = Readonly<{
  id: string;
  title: string;
  /** A `data:image/<subtype>[;params],<payload>` URL shown beside the page in search and navigation. */
  icon?: string;
  component: ReactNamespace.ComponentType<PageProps>;
  layout?: "document" | "workspace";
  primary?: boolean;
}>;

export type Context = {
  react: typeof ReactNamespace;
  host: Host;
  pages: { register(page: Page): void };
  /** Runs `setup` now and its returned cleanup when the plugin's scope ends (disabled, updated, or Buzz closing). */
  effect(setup: () => void | (() => void)): void;
  /** Runs `apply` in a scope of its own once every named service is there, and again whenever one changes; never while one is missing. */
  inject?(names: string[], apply: (scope: never) => void): void;
};
