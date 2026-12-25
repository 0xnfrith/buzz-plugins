// The owner's wake on opening a conversation. A hosted personal agent's machine sleeps when it is idle, and takes tens of seconds to answer
// a message that wakes it. So when its owner opens a conversation in Buzz (Buzz's `conversationFocus`, which says the conversation in view),
// the plugin asks the order service, once for that opening, to start each sleeping personal machine this computer made in that community. The order
// service wakes only a machine whose agent is in that conversation, for its owner's session only, at most once a minute and twenty times an hour.
// Plain client logic: nothing is read from the conversation but its id, and nothing is sent anywhere else.
//
// It never signs in for this: an opening is not the owner asking for anything, so only a session this computer already holds is used, and a
// machine with none is left to wake when the owner's message lands, as before.
import type { Host } from "../buzz";
import { createApi, wakeMachine } from "./api";
import { communityOf, readOverride, STAGES, stageFor } from "./stage";
import { sessionScope } from "./session";
import type { ContentStore } from "./store";

/** How long after an ask that started a machine the tab shows it coming online, unless the machine reports first. */
export const WAKING_MS = 5 * 60_000;
/** A session that ends within this margin is not used. */
const MARGIN_MS = 60_000;

/** The machines this computer asked to start, and when: the tab shows them coming online. In memory only. */
export type Waking = Readonly<{
  mark(pubkey: string, at: number): void;
  since(pubkey: string): number | undefined;
  subscribe(listener: () => void): () => void;
}>;

export function createWaking(): Waking {
  const at = new Map<string, number>();
  const listeners = new Set<() => void>();
  return {
    mark(pubkey, when) {
      at.set(pubkey, when);
      for (const listener of [...listeners]) listener();
    },
    since: (pubkey) => at.get(pubkey),
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

/** The part of Buzz's `conversationFocus` this reads (a preview service: its shape may change). */
export type Focused = Readonly<{ scope: Readonly<{ viewer: string; communityOrigin: string }>; channelId: string }>;
export type FocusSource = Readonly<{ snapshot(): Focused | undefined; subscribe(listener: () => void): () => void }>;

export type WakeDeps = Readonly<{
  focus: FocusSource;
  host: Host;
  store: Pick<ContentStore, "machines" | "session">;
  waking: Waking;
  now(): number;
  override?(): string | null;
  /** The call itself, for the tests: the order service's route by default. */
  ask?: (base: string, token: string, pubkey: string, channelId: string) => Promise<boolean>;
}>;

/** Starts listening; answers the function that stops it. */
export function wakeOnOpen(deps: WakeDeps): () => void {
  const ask = deps.ask ?? ((base, token, pubkey, channelId) => wakeMachine(createApi(deps.host, base), token, pubkey, channelId));
  let last: string | undefined;
  const look = () => {
    const focused = deps.focus.snapshot();
    const key = focused === undefined ? undefined : `${focused.scope.viewer}|${focused.scope.communityOrigin}|${focused.channelId}`;
    // Once for each opening: the same conversation still in view asks nothing again.
    if (key === last) return;
    last = key;
    if (focused === undefined || focused.channelId === "") return;
    const community = communityOf(focused.scope.communityOrigin);
    const owner = focused.scope.viewer;
    for (const [pubkey, entry] of Object.entries(deps.store.machines())) {
      if (entry.community !== community || entry.product !== "personal") continue;
      // Each machine is asked for at the stage it was made at, with that stage's session.
      const base = STAGES[entry.stage ?? stageFor(community, (deps.override ?? readOverride)())].api;
      const session = deps.store.session(sessionScope(community, owner, base));
      if (session === undefined || session.pubkey !== owner || session.expiresAt - MARGIN_MS <= deps.now()) continue;
      ask(base, session.token, pubkey, focused.channelId)
        .then((woke) => {
          if (woke) deps.waking.mark(pubkey, deps.now());
        })
        // A refusal (not its conversation, too many asks, a machine that is not up) or no answer changes nothing: the owner's message still wakes it.
        .catch(() => undefined);
    }
  };
  const stop = deps.focus.subscribe(look);
  look();
  return stop;
}
