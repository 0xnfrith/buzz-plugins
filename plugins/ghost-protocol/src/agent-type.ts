// The "Megatech" agent type (its id stays "ghost-protocol", the key of every agent made before it was renamed): a Remote type, so Buzz holds
// no key and runs nothing. Buzz lists one entry per type in its Harness row, with no way to disable one, so the choice between a
// personal agent and a hosted one (Ripper; the content machine is retired and no longer offered, and the agents already made keep working) is made inside the type's own form (src/ui/CreateForm.tsx), and kept in the config.
// For a personal agent it makes Buzz's `provision` and `activate` the two halves of src/gp/flow.ts, and its `remove` the flow's removal:
// screens and docker commands only, and the agent's key is made inside the agent's own data volume. For a content machine (`machine:
// "content"` in the config) they are calls to Megatech's order service (src/content/machine.ts), which holds that agent's key. Neither
// key is ever seen by the plugin.
import type { AgentType, Relay } from "./agents.d";
import type { Host } from "./buzz";
import type { Book } from "./gp/book";
import { activateContent, interruptContent, provisionClaim, provisionContent, removeContent, STOP_NOT_HERE } from "./content/machine";
import { agentNameOf, NAME_PROBLEM } from "./content/name";
import type { ContentStore } from "./content/store";
import { chosenFrom, contentFrom, isContent, productOf, startingConfig, type Config } from "./gp/config";
import { activate, CreateError, provision, remove, type Deps } from "./gp/flow";
import { chosenOf, createFolderHost } from "./gp/folders";
import { checkDocker, startOn } from "./docker";
import { sleep } from "./gp/host";
import { slugFromName } from "./gp/names";
import type { Progress, Secrets } from "./gp/progress";

export const TYPE_ID = "ghost-protocol";

export type TypeDeps = Readonly<{
  host: Host;
  relay: Relay;
  progress: Progress;
  secrets: Secrets;
  book: Book;
  /** The content machines' sessions, purchases and agents (src/content/store.ts). */
  content: ContentStore;
  CreateConfiguration: AgentType<Config>["CreateConfiguration"];
  Create: AgentType<Config>["Create"];
}>;

/** What Buzz's agent list says of a hosted machine, by its product. */
const SUMMARY = { content: "Content machine, hosted by Megatech", ripper: "Ripper, hosted by Megatech", personal: "Personal agent, hosted by Megatech" } as const;

export function agentType(deps: TypeDeps): AgentType<Config> {
  const { host, relay, progress, secrets, book, content } = deps;

  const startOrThrow = () => {
    const start = startOn(host);
    if (!start) throw new CreateError("This Buzz cannot start programs. Use the Buzz desktop app.");
    return start;
  };
  const flowDeps = (): Deps => ({
    start: startOrThrow(),
    checkDocker: (signal) => checkDocker(host, signal),
    progress,
    token: secrets.token,
    clearToken: secrets.clear,
    sleep,
    now: () => Date.now(),
    ...(typeof host.resolveDirectory === "function" ? { folders: createFolderHost(host) } : {}),
  });
  /** The signed-in person, who becomes the agent's owner and only allowed sender. */
  const ownerOf = (): string => {
    const snapshot = relay.snapshot();
    const viewer = snapshot.status === "ready" ? snapshot.session?.viewer : undefined;
    if (viewer === undefined || !/^[0-9a-f]{64}$/.test(viewer)) throw new CreateError("Connect to your community and sign in before you make the agent.");
    return viewer;
  };
  const machineDeps = { host, store: content, owner: ownerOf, now: () => Date.now() };
  // A hosted machine's paid order, or its claim (a hosted personal agent someone else bought): one of the two, or Create says why there is neither.
  const hostedOf = (config: unknown) => {
    const result = contentFrom(config);
    if ("problem" in result) throw new CreateError(result.problem);
    return result;
  };
  const chosen = (config: unknown) => {
    const result = chosenFrom(config);
    if ("problem" in result) throw new CreateError(result.problem);
    return result;
  };

  return {
    id: TYPE_ID,
    title: "Megatech",
    description: "Megatech agents: your personal GHOST Protocol agent, running in Docker on this computer or hosted by Megatech, or Ripper, hosted by Megatech.",
    defaults: () => ({ config: startingConfig() }),
    summary: (agent) => (isContent(agent.config) ? SUMMARY[productOf(agent.config)] : "On this computer"),
    ...(deps.CreateConfiguration ? { CreateConfiguration: deps.CreateConfiguration } : {}),
    ...(deps.Create ? { Create: deps.Create } : {}),
    remote: {
      async provision({ name, community, config, signal }) {
        if (isContent(config)) {
          const hosted = hostedOf(config);
          // The name typed here is the agent's for good: a name the order service would refuse is refused now, before anything is sent, and the order (or the claim code) is kept.
          const named = agentNameOf(name);
          if (named === null) throw new CreateError(NAME_PROBLEM);
          const machine = "claim" in hosted ? await provisionClaim(machineDeps, { community, name: named, signal }) : await provisionContent(machineDeps, { community, orderId: hosted.orderId, name: named, signal, product: productOf(config) });
          return { pubkey: machine.agentPubkey };
        }
        const { selfUpdate } = chosen(config);
        const made = await provision(flowDeps(), { name: name.trim(), community, owner: ownerOf(), selfUpdate, signal });
        book.set(made.pubkey, made.slug);
        return { pubkey: made.pubkey };
      },
      async activate({ pubkey, name, community, auth, config, signal }) {
        if (isContent(config)) {
          hostedOf(config);
          await activateContent(machineDeps, { pubkey, community, auth, signal });
          return;
        }
        const { selfUpdate, claudeWay } = chosen(config);
        const slug = slugFromName(name.trim());
        await activate(flowDeps(), { name: name.trim(), pubkey, auth, selfUpdate, claudeWay, folders: chosenOf(config), signal });
        // Written again: an agent whose first steps ran before this was installed, or before the storage was cleared, has no pair yet.
        if (slug !== undefined) book.set(pubkey, slug);
      },
      // Buzz's Stop button, which it shows for a hosted type only when this exists. A machine Megatech hosts is asked through Megatech, which holds the request for the machine to take. An agent in Docker on this computer has no such way:
      // GHOST Protocol's documented docker interface has no command that stops a turn, so it says so and does nothing.
      async interrupt({ pubkey, community, channelId, threadRootId, signal }) {
        if (content.machine(pubkey) !== undefined) return interruptContent(machineDeps, { pubkey, community, channelId, threadRootId, signal });
        throw new CreateError(STOP_NOT_HERE);
      },
      // GHOST Protocol's interface has no command that sets a profile, and Megatech's order service has no route for one, so the name and
      // picture stay Buzz's. The agent publishes none.
      async profile() {},
      async remove({ pubkey, community, signal }) {
        // A content machine this computer made or set up: Megatech retires it, and ends its subscription (the agent's tab says so).
        if (content.machine(pubkey) !== undefined) return removeContent(machineDeps, { pubkey, community, signal });
        const slug = book.get(pubkey);
        // Without the pair nothing here says which container is this agent's, so none is touched: it stays in Docker, in plain sight.
        if (slug === undefined) return;
        await remove(startOrThrow(), slug, signal);
        book.delete(pubkey);
      },
    },
  };
}
