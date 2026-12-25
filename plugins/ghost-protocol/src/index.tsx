import type { Agents, Relay } from "./agents.d";
import { agentType, ownerFrom, TYPE_ID } from "./agent-type";
import type { Context } from "./buzz";
import { createHosted } from "./content/hosted";
import { createContentStore } from "./content/store";
import { createBook } from "./gp/book";
import { createProgress, createSecrets } from "./gp/progress";
import { provideReact } from "./react";
import { createAgentTab } from "./ui/AgentTab";
import { createContentForm } from "./ui/ContentForm";
import { createContentTab, machineProduct } from "./ui/ContentTab";
import { createParts } from "./ui/CreateForm";
import { createFolderHost } from "./gp/folders";
import { CREATE_CSS } from "./ui/create-styles";
import { PAGE_ICON } from "./ui/icons";
import { CSS } from "./ui/styles";
import { isContent } from "./gp/config";
import { createPage } from "./ui/Page";
import { bridgeAgentType, BRIDGE_TYPE_ID } from "./bridge/type";
import { bridgedSlug, startKeeper } from "./bridge/keeper";
import { checkDocker, startOn } from "./docker";
import { sleep } from "./gp/host";
import { CreateError } from "./gp/flow";
import { createWaking, wakeOnOpen, type FocusSource } from "./content/wake";

export const inject = ["react", "pages", "host", "agents", "relay"];

/** The id in manifest.json: Buzz keys an agent type `<plugin id>/<type id>`. A unit test holds the two equal. */
export const PLUGIN_ID = "megatech.ghost-protocol";
/** The tab of a personal agent, on this computer or hosted: the brand's name, in capitals. */
export const TAB_TITLE = "GHOST PROTOCOL";

export function apply(ctx: Context & { agents: Agents; relay: Relay }): void {
  provideReact(ctx.react);

  ctx.effect(() => {
    // [DOM] The page's styles are one <style> element: API v1 has no separate CSS, and the host has no style service.
    const style = document.createElement("style");
    style.dataset.ghostProtocol = "";
    style.textContent = CSS + CREATE_CSS;
    document.head.append(style);
    return () => style.remove();
  });

  ctx.pages.register({
    id: "ghost-protocol",
    title: "GHOST Protocol",
    icon: PAGE_ICON,
    primary: true,
    layout: "workspace",
    component: createPage(ctx.host),
  });

  // The create form: a Remote agent type. Its progress and the Claude token it holds live as long as this plugin does, in memory only.
  const progress = createProgress();
  const secrets = createSecrets();
  const book = createBook();
  // The content machines' sessions with Megatech, purchases in progress and agents, in this computer's storage.
  const content = createContentStore();
  // Where each agent runs, asked of Megatech for one this computer has no record of.
  const hosted = createHosted({ host: ctx.host, store: content, book, owner: () => ownerFrom(ctx.relay), now: () => Date.now() });
  ctx.effect(() => () => hosted.stop());
  const ContentForm = createContentForm({ host: ctx.host, relay: ctx.relay, store: content });
  // This computer's folders, which an agent may be given (src/gp/folders.ts): only where Buzz resolves a folder.
  const folders = typeof ctx.host.resolveDirectory === "function" ? createFolderHost(ctx.host) : undefined;
  ctx.agents.register(agentType({ host: ctx.host, relay: ctx.relay, progress, secrets, book, content, hosted, ...createParts(progress, secrets, ContentForm, folders) }));
  // The "Megatech, key in Buzz" type (src/bridge/): an agent whose key Buzz Desktop holds, for a community that requires NIP-FI. Only a
  // Buzz that runs a plugin's own agent and lends it its Buzz tools has it (block/buzz-app 90598dc and later); an older one offers only
  // the Remote type. Its containers and bridges follow Buzz's list of the agents it runs here, with a progress of their own.
  const agents = ctx.agents;
  const keeper =
    agents.harness && agents.snapshot && agents.subscribe && agents.handle
      ? startKeeper({
          agents,
          pluginId: PLUGIN_ID,
          book,
          flow: () => {
            const start = startOn(ctx.host);
            if (!start) throw new CreateError("This Buzz cannot start programs. Use the Buzz desktop app.");
            return { start, checkDocker: (signal) => checkDocker(ctx.host, signal), progress: createProgress(), token: () => "", clearToken: () => {}, sleep, now: () => Date.now() };
          },
        })
      : undefined;
  if (keeper) {
    ctx.effect(() => () => keeper.stop());
    ctx.agents.register(bridgeAgentType({ harness: agents.harness, deliver: keeper.deliver }));
  }
  // Its own tabs in the panel of the agents of this type, and in no other agent's: GHOST Protocol's for a personal agent, and a content
  // machine's for a content machine (its config says which).
  const ours = (agent: { type: string }) => agent.type === `${PLUGIN_ID}/${TYPE_ID}` || agent.type === `${PLUGIN_ID}/${BRIDGE_TYPE_ID}`;
  // A content machine by its config, or by this computer's own record of the machines it knows, which Megatech is asked to fill in for an agent made elsewhere: Buzz does not always hand a remote
  // agent's tab the config it was created with (seen 2026-11-30: a content machine showed the GHOST Protocol tab).
  const machine = (agent: { type: string; pubkey?: string; config?: unknown; relay?: string; owner?: string }) => {
    if (isContent(agent.config)) return true;
    if (agent.type === `${PLUGIN_ID}/${TYPE_ID}`) hosted.look(agent);
    return typeof agent.pubkey === "string" && content.machine(agent.pubkey) !== undefined;
  };
  ctx.agents.registerTab({
    id: "ghost-protocol",
    title: TAB_TITLE,
    component: createAgentTab(ctx.host, book, {
      is: (agent) => agent.type === `${PLUGIN_ID}/${BRIDGE_TYPE_ID}`,
      slug: (agent) => bridgedSlug(agent),
      problem: (pubkey) => keeper?.problem(pubkey),
      running: (pubkey) => keeper?.running(pubkey) ?? true,
      remove: async (pubkey) => (keeper ? keeper.remove(pubkey) : "unknown"),
    }, folders),
    when: (agent) => ours(agent) && !machine(agent),
    // One tab's is enough: Buzz draws every agent again.
    subscribe: hosted.subscribe,
  });
  // A hosted personal agent's tab is GHOST PROTOCOL too: its machine and Claude, and no Social accounts or Videos. Only a machine this computer
  // knows to be Ripper's or a content machine's gets the Content machine tab; one whose product nobody says here (Buzz handed no config, and this
  // computer has no record of it, or one from before the product was kept) is taken for a personal agent, so it is never shown Ripper's tab.
  const personal = (agent: { pubkey: string; config?: unknown }) => {
    const product = machineProduct(agent, content);
    return product !== "ripper" && product !== "content";
  };
  // The owner's wake on opening a conversation (src/content/wake.ts): only where Buzz says which conversation is in view (its
  // `conversationFocus`, block/buzz-app 137f8d9 and later); an older Buzz loads the rest of the plugin without it.
  const waking = createWaking();
  if (typeof ctx.inject === "function") {
    ctx.inject(["conversationFocus"], (scope: { conversationFocus: FocusSource; effect(setup: () => void | (() => void)): void }) => {
      scope.effect(() => wakeOnOpen({ focus: scope.conversationFocus, host: ctx.host, store: content, waking, now: () => Date.now() }));
    });
  }
  const machineTab = createContentTab({ host: ctx.host, relay: ctx.relay, store: content, waking });
  ctx.agents.registerTab({
    id: "content-machine",
    title: "Content machine",
    component: machineTab,
    when: (agent) => ours(agent) && machine(agent) && !personal(agent),
  });
  ctx.agents.registerTab({
    id: "personal-machine",
    title: TAB_TITLE,
    component: machineTab,
    when: (agent) => ours(agent) && machine(agent) && personal(agent),
  });
}
