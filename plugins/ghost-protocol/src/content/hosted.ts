// Where an agent runs, as best this computer can say it. An agent made here is written down here: a hosted one in src/content/store.ts, one in
// Docker in src/gp/book.ts. Any other agent of the type was made on another computer, or before this one's storage was cleared, and Buzz says
// nothing of where it runs, so Megatech's order service is asked, as the owner, whether it is one of the owner's machines. A yes is kept with the
// store's machines, with the stage that said it. A no is kept until Buzz is closed: it decides what the card says and nothing else, since a
// Delete and a Stop ask again.
//
// The stage: a machine is asked for where it was made. When that is not written down, production is asked, and staging only where this computer
// already uses it (`mayAsk`): asking means signing in, and a person who does not use staging is never signed in there. Where both may be asked, the stage in use comes first and only a no from both is a no. Where staging may not be, an agent made
// there is one Megatech does not know: its Delete is refused and it stays in the list, until the staging switch is on.
import type { Book } from "../gp/book";
import { ContentError, getMachine, type Machine } from "./api";
import { sessionDeps, stageOf, type MachineDeps } from "./machine";
import { withSession } from "./session";
import { readOverride, stageFor, type Stage } from "./stage";
import type { MachineEntry } from "./store";

/** `hosted`: one of the owner's machines at Megatech. `docker`: made in Docker on this computer. `neither`: Megatech said no and there is no record here. `unknown`: not asked yet, or no answer. */
export type Place = "hosted" | "docker" | "neither" | "unknown";

export type Found = Readonly<{ stage: Stage; community: string; machine: Machine }>;

export type Hosted = Readonly<{
  place(pubkey: string): Place;
  /** Asks the order service now, and keeps a yes. Undefined is a no from every stage this computer may ask; no answer from one of them, with no yes from the other, rejects. */
  find(pubkey: string, community: string, signal?: AbortSignal): Promise<Found | undefined>;
  /** Asks in the background, once, for an agent whose place, or whose stage, is not known here. Safe to call while drawing. */
  look(agent: Readonly<{ pubkey?: string; relay?: string; owner?: string }>): void;
  /** The machine was removed: its record goes, and no answer still on its way brings it back. */
  forget(pubkey: string): void;
  /** Calls `listener` when what `place` says of an agent may have changed. */
  subscribe(listener: () => void): () => void;
  stop(): void;
}>;

/** How long after no answer the background asks again. */
export const RETRY_MS = 5 * 60_000;

const HEX64 = /^[0-9a-f]{64}$/;
const other = (stage: Stage): Stage => (stage === "production" ? "staging" : "production");

export function createHosted(deps: MachineDeps & Readonly<{ book: Pick<Book, "get"> }>): Hosted {
  const { store, book } = deps;
  const listeners = new Set<() => void>();
  const tell = () => {
    for (const listener of [...listeners]) listener();
  };
  const no = new Set<string>();
  const gone = new Set<string>();
  const asked = new Set<string>();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let stopped = false;
  // One look at a time, so that the first one's session serves the rest.
  let line: Promise<void> = Promise.resolve();

  /** Whether a machine whose stage is not written down may be asked for at `stage`: production always, staging only in a staging community or with the tester's switch on. */
  const mayAsk = (stage: Stage, community: string) => stage === "production" || stageFor(community) === "staging" || (deps.override ?? readOverride)() === "staging";

  const find: Hosted["find"] = async (pubkey, given, signal) => {
    const entry = store.machine(pubkey);
    const community = entry?.community ?? given;
    const first = entry?.stage ?? stageOf(deps, community);
    let failure: unknown;
    for (const stage of entry?.stage === undefined ? [first, other(first)].filter((each) => mayAsk(each, community)) : [first]) {
      const session = sessionDeps(deps, community, signal, undefined, stage);
      try {
        const machine = await withSession(session, (token) => getMachine(session.api, token, pubkey));
        const product = machine.product ?? entry?.product;
        const next: MachineEntry = { community, orderId: machine.orderId || (entry?.orderId ?? ""), stage, ...(product ? { product } : {}) };
        no.delete(pubkey);
        if (!gone.has(pubkey) && JSON.stringify(store.machine(pubkey)) !== JSON.stringify(next)) {
          store.setMachine(pubkey, next);
          tell();
        }
        return { stage, community, machine };
      } catch (error) {
        // Only the service's own "not yours, or not there" is a no.
        if (!(error instanceof ContentError && error.code === "not_found")) failure ??= error;
      }
    }
    if (failure !== undefined) throw failure;
    return undefined;
  };

  return {
    place(pubkey) {
      if (store.machine(pubkey) !== undefined || gone.has(pubkey)) return "hosted";
      if (book.get(pubkey) !== undefined) return "docker";
      return no.has(pubkey) ? "neither" : "unknown";
    },
    find,
    look({ pubkey, relay, owner }) {
      if (stopped || pubkey === undefined || relay === undefined || !HEX64.test(pubkey) || asked.has(pubkey) || gone.has(pubkey)) return;
      const entry = store.machine(pubkey);
      if (entry === undefined ? book.get(pubkey) !== undefined : entry.stage !== undefined) return;
      try {
        // Only the owner's own agents, and only once the owner is signed in.
        if (deps.owner() !== owner) return;
      } catch {
        return;
      }
      asked.add(pubkey);
      line = line.then(async () => {
        if (stopped) return;
        try {
          if ((await find(pubkey, relay)) === undefined && store.machine(pubkey) === undefined) {
            no.add(pubkey);
            tell();
          }
        } catch (error) {
          // A Buzz that cannot send a request, or sign, will not learn to: it is asked no more.
          if (stopped || (error instanceof ContentError && error.code === "unsupported")) return;
          const timer = setTimeout(() => {
            timers.delete(timer);
            asked.delete(pubkey);
            // The views draw again, and drawing asks.
            tell();
          }, RETRY_MS);
          timers.add(timer);
        }
      });
    },
    forget(pubkey) {
      gone.add(pubkey);
      store.deleteMachine(pubkey);
      tell();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    stop() {
      stopped = true;
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
      listeners.clear();
    },
  };
}
