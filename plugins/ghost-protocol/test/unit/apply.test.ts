import { afterEach, describe, expect, it, vi } from "vitest";
import * as plugin from "../../src/index";
import { createContentStore } from "../../src/content/store";
import { PAGE_ICON } from "../../src/ui/icons";
import manifest from "../../manifest.json" with { type: "json" };

/** The parts of Buzz's context `apply` touches, recording what it does. */
function setup() {
  const head: unknown[] = [];
  const style = { dataset: {} as Record<string, string>, textContent: "", remove: vi.fn() };
  vi.stubGlobal("document", { createElement: vi.fn(() => style), head: { append: (node: unknown) => head.push(node) } });
  const cleanups: (() => void)[] = [];
  const ctx = {
    react: {},
    host: { spawn: vi.fn() },
    pages: { register: vi.fn() },
    agents: { register: vi.fn(), registerTab: vi.fn() },
    relay: { snapshot: vi.fn(() => ({ status: "ready", session: { viewer: "a".repeat(64) } })) },
    effect: vi.fn((setup: () => void | (() => void)) => {
      const cleanup = setup();
      if (cleanup) cleanups.push(cleanup);
    }),
  };
  plugin.apply(ctx as never);
  return { ctx, head, style, cleanups };
}

afterEach(() => vi.unstubAllGlobals());

describe("apply", () => {
  it("registers one page in the page navigation, and one Remote agent type", () => {
    const { ctx } = setup();
    expect(ctx.pages.register).toHaveBeenCalledTimes(1);
    expect(ctx.agents.register).toHaveBeenCalledTimes(1);
    expect(ctx.agents.register.mock.calls[0]?.[0]).toMatchObject({ id: "ghost-protocol", title: "Megatech" });
    expect(Object.keys(ctx.agents.register.mock.calls[0]?.[0].remote).sort()).toEqual(["activate", "interrupt", "profile", "provision", "remove"]);
  });

  it("adds a tab for the agents of its own type, and for no other agent's: GHOST PROTOCOL for a personal agent, on this computer or hosted, Content machine for Ripper and a content machine", () => {
    const { ctx } = setup();
    expect(ctx.agents.registerTab).toHaveBeenCalledTimes(3);
    const tab = ctx.agents.registerTab.mock.calls[0]?.[0];
    const content = ctx.agents.registerTab.mock.calls[1]?.[0];
    const hosted = ctx.agents.registerTab.mock.calls[2]?.[0];
    expect(tab).toMatchObject({ id: "ghost-protocol", title: "GHOST PROTOCOL" });
    expect(content).toMatchObject({ id: "content-machine", title: "Content machine" });
    expect(hosted).toMatchObject({ id: "personal-machine", title: "GHOST PROTOCOL" });
    // One machine tab each: a hosted personal agent's is GHOST PROTOCOL, never Content machine; Ripper's is Content machine.
    const ownerOf = { pubkey: "b".repeat(64), name: "Pal", type: `${manifest.id}/ghost-protocol` };
    expect(hosted.when({ ...ownerOf, config: { machine: "content", product: "personal" } })).toBe(true);
    expect(content.when({ ...ownerOf, config: { machine: "content", product: "personal" } })).toBe(false);
    expect(hosted.when({ ...ownerOf, config: { machine: "content", product: "ripper" } })).toBe(false);
    expect(content.when({ ...ownerOf, config: { machine: "content", product: "ripper" } })).toBe(true);
    expect(hosted.when({ ...ownerOf, config: { machine: "content" } })).toBe(false);
    // Buzz keys a type `<plugin id>/<type id>`, and the plugin id is the manifest's.
    const ours = { pubkey: "a".repeat(64), name: "Maple", type: `${manifest.id}/ghost-protocol` };
    expect(tab.when(ours)).toBe(true);
    expect(tab.when({ ...ours, config: { place: "local", selfUpdate: true, claudeWay: "token" } })).toBe(true);
    expect(tab.when({ ...ours, config: { machine: "content" } })).toBe(false);
    expect(content.when({ ...ours, config: { machine: "content" } })).toBe(true);
    expect(content.when(ours)).toBe(false);
    for (const type of ["buzz.claude-code/claude-code", "someone.else/ghost-protocol"]) {
      expect(tab.when({ ...ours, type }), type).toBe(false);
      expect(content.when({ ...ours, type, config: { machine: "content" } }), type).toBe(false);
    }
    expect(ctx.pages.register.mock.calls[0]?.[0]).toMatchObject({ id: "ghost-protocol", title: "GHOST Protocol", primary: true, layout: "workspace" });
  });

  it("a hosted machine whose product nobody here says (no config from Buzz, a record of before the product was kept) gets GHOST PROTOCOL, never Content machine", () => {
    const items = new Map<string, string>();
    const AGENT = "c".repeat(64);
    // This computer's record of a machine it made before the product was kept: a community and an order, no product.
    vi.stubGlobal("localStorage", { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v), removeItem: (k: string) => void items.delete(k) });
    createContentStore().setMachine(AGENT, { community: "wss://relay.example", orderId: "order-1" });
    const { ctx } = setup();
    const [tab, content, hosted] = ctx.agents.registerTab.mock.calls.map((c) => c[0]);
    const agent = { pubkey: AGENT, name: "Pal", type: `${manifest.id}/ghost-protocol` };
    expect([tab.when(agent), content.when(agent), hosted.when(agent)]).toEqual([false, false, true]);
    // Ripper's, by its record, still gets Content machine.
    createContentStore().setMachine(AGENT, { community: "wss://relay.example", orderId: "order-1", product: "ripper" });
    expect([content.when(agent), hosted.when(agent)]).toEqual([true, false]);
  });

  it("gives the page its ghost icon, so it can be told from the other pages in navigation and search", () => {
    const { ctx } = setup();
    expect(ctx.pages.register.mock.calls[0]?.[0]).toMatchObject({ icon: PAGE_ICON });
  });

  it("starts no process until the page is shown", () => {
    const { ctx } = setup();
    expect(ctx.host.spawn).not.toHaveBeenCalled();
  });

  it("adds its styles as one <style> element and removes it when the plugin ends", () => {
    const { head, style, cleanups } = setup();
    expect(head).toEqual([style]);
    expect(style.textContent).toContain(".gp-root");
    expect(cleanups).toHaveLength(1);
    cleanups[0]?.();
    expect(style.remove).toHaveBeenCalledTimes(1);
  });

  it("styles itself with the host's theme tokens and no colour of its own, but for the create form's brand card", () => {
    const { style } = setup();
    // The one place with colours of its own is the create form's brand card: its tokens are set once on .gp-brand-card, and every other rule
    // there is a var() of them. Everywhere else every colour is a var() of the host's, with a fallback; no hex colour stands outside one.
    const card = /\.gp-brand-card \{[^}]*\}/.exec(style.textContent)?.[0] ?? "";
    expect(card).toMatch(/--mt-void: #06060a;/);
    const outside = style.textContent.replace(card, "").replace(/var\([^)]*\)/g, "");
    expect(outside).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(outside).not.toMatch(/\brgba?\(/);
  });
});
