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
import type { Hosted, Place } from "./content/hosted";
import { activateContent, DELETE_NOT_KNOWN, interruptContent, provisionClaim, provisionContent, removeContent, STOP_NOT_HERE, STOP_NOT_KNOWN } from "./content/machine";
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
  /** Where each agent runs (src/content/hosted.ts). */
  hosted: Hosted;
  CreateConfiguration: AgentType<Config>["CreateConfiguration"];
  Create: AgentType<Config>["Create"];
}>;

/** What Buzz's agent list says of where an agent runs. Empty is Buzz's own fallback, the type's title: nothing is claimed before there is an answer. */
const SUMMARY: Readonly<Record<Place, string>> = { hosted: "Hosted by Megatech", docker: "On this computer", neither: "Not known on this computer", unknown: "" };

/** The signed-in person, who becomes the agent's owner and only allowed sender. */
export function ownerFrom(relay: Relay): string {
  const snapshot = relay.snapshot();
  const viewer = snapshot.status === "ready" ? snapshot.session?.viewer : undefined;
  if (viewer === undefined || !/^[0-9a-f]{64}$/.test(viewer)) throw new CreateError("Connect to your community and sign in before you make the agent.");
  return viewer;
}

export function agentType(deps: TypeDeps): AgentType<Config> {
  const { host, relay, progress, secrets, book, content, hosted } = deps;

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
  const ownerOf = () => ownerFrom(relay);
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
    // Buzz hands no config of a hosted agent here, so what is known of it is this computer's records and Megatech's answer. An agent neither has is asked about, and Buzz draws the line again when the answer is in.
    summary(agent) {
      if (isContent(agent.config)) return SUMMARY.hosted;
      hosted.look(agent);
      return SUMMARY[agent.pubkey === undefined ? "unknown" : hosted.place(agent.pubkey)];
    },
    ...(deps.CreateConfiguration ? { CreateConfiguration: deps.CreateConfiguration } : {}),
    ...(deps.Create ? { Create: deps.Create } : {}),
    remote: {
      async provision({ name, community, config, signal }) {
        if (isContent(config)) {
          const paid = hostedOf(config);
          // The name typed here is the agent's for good: a name the order service would refuse is refused now, before anything is sent, and the order (or the claim code) is kept.
          const named = agentNameOf(name);
          if (named === null) throw new CreateError(NAME_PROBLEM);
          const machine = "claim" in paid ? await provisionClaim(machineDeps, { community, name: named, signal }) : await provisionContent(machineDeps, { community, orderId: paid.orderId, name: named, signal, product: productOf(config) });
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
      // Buzz's Stop button, which it shows for a hosted type only when this exists. A machine Megatech hosts is asked through Megatech, wherever the agent was made, and Megatech holds the request for the machine to take. An agent in Docker on this computer has no such way:
      // GHOST Protocol's documented docker interface has no command that stops a turn, so it says so and does nothing.
      async interrupt({ pubkey, community, channelId, threadRootId, signal }) {
        const entry = content.machine(pubkey);
        if (entry === undefined && book.get(pubkey) !== undefined) throw new CreateError(STOP_NOT_HERE);
        // A machine whose stage is written down needs no question first.
        const at = entry?.stage !== undefined ? { community: entry.community, stage: entry.stage } : await hosted.find(pubkey, community, signal);
        if (at === undefined) throw new CreateError(STOP_NOT_KNOWN);
        return interruptContent(machineDeps, { pubkey, community: at.community, stage: at.stage, channelId, threadRootId, signal });
      },
      // GHOST Protocol's interface has no command that sets a profile, and Megatech's order service has no route for one, so the name and
      // picture stay Buzz's. The agent publishes none.
      async profile() {},
      async remove({ pubkey, community, signal }) {
        const slug = content.machine(pubkey) === undefined ? book.get(pubkey) : undefined;
        if (slug === undefined) {
          // Not in Docker here, so Megatech is asked first, also for a machine this computer made: it answers a delete of a machine it does not have as it answers a real one. No answer fails the Delete, and Buzz keeps
          // the agent. A no fails it too: whatever runs this agent still does, and nothing here can end it. (Without the pair nothing here says which container is this agent's, so none is touched.)
          const at = await hosted.find(pubkey, community, signal);
          if (at === undefined) throw new CreateError(DELETE_NOT_KNOWN);
          // Megatech retires it, and ends its subscription (the agent's tab says so).
          await removeContent(machineDeps, { pubkey, community: at.community, stage: at.stage, signal });
          hosted.forget(pubkey);
          return;
        }
        await remove(startOrThrow(), slug, signal);
        book.delete(pubkey);
      },
    },
  };
}
