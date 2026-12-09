// Keeps each agent of the Desktop-key type (type.ts) that Buzz Desktop runs here in its container, with its bridge running. Buzz offers a
// type whose key it holds no step of its own to make or remove anything, so this follows Buzz's list of agents: an agent that runs gets
// its container made and started (src/gp/flow.ts, provisionBridged) and its bridge; one that stops running gets its bridge stopped, and
// its container and data stay. Only an agent that Buzz listed as being deleted, and that then leaves the list (its Delete finished, or
// Forget after a Delete that could not finish), has its container and data volume removed (removeBridged): a list that misses an agent
// for a moment never deletes one. A removal that fails (Docker not running) is tried again every minute while the plugin runs.
import type { Agent, AgentHandle, Agents, McpHandler } from "../agents.d";
import type { Book } from "../gp/book";
import type { Deps } from "../gp/flow";
import { CreateError, provisionBridged, removeBridged } from "../gp/flow";
import { commands } from "../gp/commands";
import { slugFromName } from "../gp/names";
import { startLink, type Link } from "./link";
import type { RemoveOutcome } from "./remove";
import { BRIDGE_TYPE_ID } from "./type";

export type KeeperDeps = Readonly<{
  agents: Agents;
  pluginId: string;
  book: Book;
  /** The create flow's needs, each time: Docker, its check and the plugin's progress. */
  flow(): Deps;
  /** Counts what a bridge dropped or refused, by kind only. */
  note?(what: string): void;
  setTimer?(f: () => void, ms: number): unknown;
  clearTimer?(t: unknown): void;
}>;

export type Keeper = Readonly<{
  deliver(agent: string, delivery: Readonly<Record<string, unknown>>): boolean;
  /** Why the agent's container could not be made or started, or what Buzz Desktop last said when it refused to act for it; or undefined. */
  problem(agent: string): string | undefined;
  /** Whether the agent's bridge runs now. */
  up(agent: string): boolean;
  /** Whether Buzz runs the agent now. */
  running(agent: string): boolean;
  /**
   * The agent tab's Remove (remove.ts): removes the container and data volume the plugin made for this agent, once the owner said yes.
   * Not while Buzz runs it, not without the book's record of its container, and not a container that answers for another agent.
   */
  remove(agent: string): Promise<RemoveOutcome>;
  stop(): void;
}>;

/** The slug of an agent of this type: its name's, and the start of its key, so two agents of one name never share a container. */
export function bridgedSlug(agent: Pick<Agent, "name" | "pubkey">): string | undefined {
  const base = slugFromName(agent.name);
  return base === undefined ? undefined : `${base}-${agent.pubkey.slice(0, 8)}`;
}

export function startKeeper(d: KeeperDeps): Keeper {
  const type = `${d.pluginId}/${BRIDGE_TYPE_ID}`;
  const links = new Map<string, Link>();
  const making = new Map<string, AbortController>();
  // A failed start is tried again at the next change of Buzz's list a minute or more later, not at every change.
  const problems = new Map<string, { text: string; at: number }>();
  const RETRY_MS = 60_000;
  const failed = (pubkey: string, text: string) => problems.set(pubkey, { text, at: Date.now() });
  // Desktop's tools for an agent, made again only when Buzz hands a new handle (a handle stops working once its type is replaced).
  const tools = new Map<string, { handle: AgentHandle; mcp: McpHandler }>();
  // Agents Buzz listed as being deleted, with the container the book says the plugin made for each: removed once they leave the list.
  const retiring = new Map<string, string>();
  const removing = new Set<string>();
  const timers = new Set<unknown>();
  const setTimer = d.setTimer ?? ((f, ms) => setTimeout(f, ms));
  const clearTimer = d.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));
  let stopped = false;
  const toolsOf = (agent: Agent): McpHandler | undefined => {
    const handle = d.agents.handle?.(agent.key);
    if (!handle || !d.agents.harness) return undefined;
    const kept = tools.get(agent.pubkey);
    if (kept?.handle === handle) return kept.mcp;
    const mcp = d.agents.harness.tools(handle);
    tools.set(agent.pubkey, { handle, mcp });
    return mcp;
  };

  const make = async (agent: Agent) => {
    const slug = d.book.get(agent.pubkey) ?? bridgedSlug(agent);
    if (slug === undefined) return void failed(agent.pubkey, "Give the agent a name with at least one letter or number, as docker names are made of them.");
    const controller = new AbortController();
    making.set(agent.pubkey, controller);
    try {
      const flow = d.flow();
      await provisionBridged(flow, { slug, name: agent.name, community: agent.relay, owner: agent.owner, pubkey: agent.pubkey, signal: controller.signal });
      d.book.set(agent.pubkey, slug);
      problems.delete(agent.pubkey);
      if (controller.signal.aborted) return;
      links.set(
        agent.pubkey,
        startLink({ start: flow.start, call: commands.bridge(slug), agent: agent.pubkey, relay: agent.relay, tools: () => toolsOf(agent), note: d.note }),
      );
    } catch (error) {
      failed(agent.pubkey, error instanceof CreateError ? error.message : "GHOST Protocol could not start the agent.");
    } finally {
      making.delete(agent.pubkey);
    }
  };

  const isRunning = (pubkey: string): boolean => {
    const snapshot = d.agents.snapshot?.();
    return snapshot === undefined || snapshot.status !== "ready" || snapshot.running.some((a) => a.pubkey === pubkey && !a.deleting);
  };

  const removeNow = async (pubkey: string): Promise<RemoveOutcome> => {
    if (isRunning(pubkey)) return "running";
    const slug = d.book.get(pubkey);
    if (slug === undefined) return "unknown";
    const link = links.get(pubkey);
    links.delete(pubkey);
    tools.delete(pubkey);
    making.get(pubkey)?.abort();
    await link?.stop();
    const done = await removeBridged(d.flow().start, slug, pubkey, new AbortController().signal);
    if (done === "another-agent") return done;
    retiring.delete(pubkey);
    if (d.book.get(pubkey) === slug) d.book.delete(pubkey);
    problems.delete(pubkey);
    return "removed";
  };

  const retire = async (pubkey: string, slug: string) => {
    removing.add(pubkey);
    const controller = new AbortController();
    const link = links.get(pubkey);
    links.delete(pubkey);
    tools.delete(pubkey);
    making.get(pubkey)?.abort();
    try {
      await link?.stop();
      const done = await removeBridged(d.flow().start, slug, pubkey, controller.signal);
      if (done === "another-agent") d.note?.("not removed: the container answers for another agent");
      retiring.delete(pubkey);
      if (d.book.get(pubkey) === slug) d.book.delete(pubkey);
      problems.delete(pubkey);
    } catch {
      d.note?.("a deleted agent's container could not be removed yet; trying again in a minute");
      if (!stopped) {
        const t = setTimer(() => {
          timers.delete(t);
          sync();
        }, RETRY_MS);
        timers.add(t);
      }
    } finally {
      removing.delete(pubkey);
    }
  };

  const sync = () => {
    if (stopped) return;
    const snapshot = d.agents.snapshot?.();
    if (!snapshot || snapshot.status !== "ready") return;
    for (const agent of snapshot.agents) {
      if (agent.type !== type || !agent.deleting) continue;
      const slug = d.book.get(agent.pubkey);
      if (slug !== undefined) retiring.set(agent.pubkey, slug);
    }
    const listed = new Set(snapshot.agents.map((a) => a.pubkey));
    for (const [pubkey, slug] of retiring) if (!listed.has(pubkey) && !removing.has(pubkey)) void retire(pubkey, slug);
    const here = new Map(snapshot.running.filter((a) => a.type === type && !a.deleting && !a.unfinished).map((a) => [a.pubkey, a]));
    for (const [pubkey, agent] of here) if (!links.has(pubkey) && !making.has(pubkey) && Date.now() - (problems.get(pubkey)?.at ?? -Infinity) >= RETRY_MS) void make(agent);
    for (const [pubkey, link] of links) {
      if (here.has(pubkey)) continue;
      links.delete(pubkey);
      tools.delete(pubkey);
      void link.stop();
    }
    for (const [pubkey, controller] of making) if (!here.has(pubkey)) controller.abort();
  };

  const unsubscribe = d.agents.subscribe?.(sync);
  sync();
  return {
    deliver(agent, delivery) {
      const link = links.get(agent);
      if (!link) return false;
      link.deliver(delivery);
      return true;
    },
    problem: (agent) => problems.get(agent)?.text ?? links.get(agent)?.refusal(),
    up: (agent) => links.get(agent)?.up() === true,
    running: (agent) => isRunning(agent),
    remove: (agent) => removeNow(agent),
    stop() {
      stopped = true;
      for (const t of timers) clearTimer(t);
      timers.clear();
      unsubscribe?.();
      for (const controller of making.values()) controller.abort();
      for (const link of links.values()) void link.stop();
      links.clear();
    },
  };
}
