import type { Agents, Relay } from "./agents.d";
import { agentType, TYPE_ID } from "./agent-type";
import type { Context } from "./buzz";
import { createContentStore } from "./content/store";
import { createBook } from "./gp/book";
import { createProgress, createSecrets } from "./gp/progress";
import { provideReact } from "./react";
import { createAgentTab } from "./ui/AgentTab";
import { createContentForm } from "./ui/ContentForm";
import { createContentTab } from "./ui/ContentTab";
import { createParts } from "./ui/CreateForm";
import { createFolderHost } from "./gp/folders";
import { CREATE_CSS } from "./ui/create-styles";
import { PAGE_ICON } from "./ui/icons";
import { CSS } from "./ui/styles";
import { isContent } from "./gp/config";
import { createPage } from "./ui/Page";

export const inject = ["react", "pages", "host", "agents", "relay"];

/** The id in manifest.json: Buzz keys an agent type `<plugin id>/<type id>`. A unit test holds the two equal. */
export const PLUGIN_ID = "megatech.ghost-protocol";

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
  const ContentForm = createContentForm({ host: ctx.host, relay: ctx.relay, store: content });
  // This computer's folders, which an agent may be given (src/gp/folders.ts): only where Buzz resolves a folder.
  const folders = typeof ctx.host.resolveDirectory === "function" ? createFolderHost(ctx.host) : undefined;
  ctx.agents.register(agentType({ host: ctx.host, relay: ctx.relay, progress, secrets, book, content, ...createParts(progress, secrets, ContentForm, folders) }));
  // Its own tabs in the panel of the agents of this type, and in no other agent's: GHOST Protocol's for a personal agent, and a content
  // machine's for a content machine (its config says which).
  const ours = (agent: { type: string }) => agent.type === `${PLUGIN_ID}/${TYPE_ID}`;
  // A content machine by its config, or by this computer's own record of the machines it made: Buzz does not always hand a remote
  // agent's tab the config it was created with (seen 2026-11-30: a content machine showed the GHOST Protocol tab).
  const machine = (agent: { pubkey?: string; config?: unknown }) =>
    isContent(agent.config) || (typeof agent.pubkey === "string" && content.machine(agent.pubkey) !== undefined);
  ctx.agents.registerTab({
    id: "ghost-protocol",
    title: "GHOST Protocol",
    component: createAgentTab(ctx.host, book, folders),
    when: (agent) => ours(agent) && !machine(agent),
  });
  ctx.agents.registerTab({
    id: "content-machine",
    title: "Content machine",
    component: createContentTab({ host: ctx.host, relay: ctx.relay, store: content }),
    when: (agent) => ours(agent) && machine(agent),
  });
}
