import { describe, expect, it, vi } from "vitest";
import type { Agent, AgentHandle, Agents, Delivery, HarnessKit, RelayEvent } from "../../src/agents.d";
import { answerFor, GP_TOOLS, IN_FLIGHT_MAX, judgeLine, MAX_LINE } from "../../src/bridge/protocol";
import { startLink } from "../../src/bridge/link";
import { bridgeAgentType, handle, threadOf } from "../../src/bridge/type";
import { bridgedSlug, startKeeper } from "../../src/bridge/keeper";
import { commands } from "../../src/gp/commands";
import { createProgress } from "../../src/gp/progress";
import { BRIDGE_WORDS, relayWords } from "../../src/words";
import type { Call, Handlers, Proc } from "../../src/docker";

// The Desktop bridge on the plugin's side: the container's lines are judged here, and only GHOST Protocol's own Buzz tools reach
// Desktop. Keys and events are made up in the test; nothing here is a real credential.

const hex = (c: string) => c.repeat(64);
const AGENT = hex("a");
const OWNER = hex("b");
const mcp = (message: unknown, id = "1") => JSON.stringify({ t: "mcp", id, message });
const call = (name: unknown, id: number | string = 1) => ({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: {} } });

describe("the bridge's line judge", () => {
  it("refuses every Desktop tool GHOST Protocol does not offer: plugin_*, apps_*, github_*, decisions_ask, and lookalikes", () => {
    for (const name of ["plugin_install", "plugin_list", "apps_open", "github_review", "github_issue_create", "decisions_ask", "attention_sources", "watch_add", "interest_set", "bestie_set", "", "send ", "SEND", "__proto__", "constructor", "toString", 7, null, undefined]) {
      const judged = judgeLine(mcp(call(name)));
      expect(judged.kind, String(name)).toBe("refuse");
      if (judged.kind !== "refuse") continue;
      expect(judged.answer).toMatchObject({ jsonrpc: "2.0", id: 1, result: { isError: true } });
    }
  });

  it("takes each of GHOST Protocol's own Buzz tools, and nothing else", () => {
    expect(GP_TOOLS).toHaveLength(53);
    for (const name of GP_TOOLS) expect(judgeLine(mcp(call(name))).kind, name).toBe("ask");
  });

  it("carries MCP's handshake, the tools and the notifications only; any other method is refused with -32601", () => {
    for (const method of ["initialize", "ping", "tools/list"]) expect(judgeLine(mcp({ jsonrpc: "2.0", id: 2, method })).kind, method).toBe("ask");
    for (const method of ["notifications/initialized", "notifications/cancelled"]) expect(judgeLine(mcp({ jsonrpc: "2.0", method })).kind, method).toBe("ask");
    for (const method of ["resources/list", "prompts/get", "sampling/createMessage", "tools/call/x", "logging/setLevel"]) {
      const judged = judgeLine(mcp({ jsonrpc: "2.0", id: 2, method }));
      expect(judged).toMatchObject({ kind: "refuse", answer: { error: { code: -32601 } } });
    }
    expect(judgeLine(mcp({ jsonrpc: "2.0", method: "resources/list" }))).toMatchObject({ kind: "refuse", answer: undefined });
  });

  it("drops a line that is not one the bridge speaks", () => {
    for (const text of ["not json", "[1,2]", "null", JSON.stringify({ t: "delivery", id: "1", event: {} }), JSON.stringify({ t: "mcp", message: call("send") }), JSON.stringify({ t: "mcp", id: "bad id!", message: call("send") }), mcp({ method: "tools/call" }), mcp({ jsonrpc: "1.0", id: 1, method: "ping" }), mcp({ jsonrpc: "2.0", id: { x: 1 }, method: "ping" }), JSON.stringify({ t: "hello", v: 2 })]) {
      expect(judgeLine(text).kind, text).toBe("drop");
    }
    expect(judgeLine(JSON.stringify({ t: "hello", v: 1 })).kind).toBe("hello");
  });

  it("answers with the request's own id, and cuts tools/list down to GHOST Protocol's tools", () => {
    const offered = [...GP_TOOLS, "plugin_install", "apps_open", "github_review", "decisions_ask"].map((name) => ({ name }));
    const out = answerFor({ jsonrpc: "2.0", id: 9, method: "tools/list" }, { jsonrpc: "2.0", id: 1, result: { tools: offered } });
    expect(out.id).toBe(9);
    expect((out.result as { tools: { name: string }[] }).tools.map((t) => t.name)).toEqual([...GP_TOOLS]);
  });
});

/** A fake `docker exec -i … gp bridge`: what the plugin wrote, and a way to write the container's lines. */
function fakeDocker() {
  const procs: { call: Call; handlers: Handlers; written: string[]; ended: boolean; killed: boolean; exit(code: number): void }[] = [];
  const start = vi.fn(async (c: Call, handlers: Handlers): Promise<Proc> => {
    let exit!: (code: number) => void;
    const exited = new Promise<number | null>((r) => (exit = r));
    const p = { call: c, handlers, written: [] as string[], ended: false, killed: false, exit };
    procs.push(p);
    return {
      write: async (data) => void p.written.push(data),
      end: async () => void (p.ended = true),
      kill: async () => {
        p.killed = true;
        exit(137);
      },
      exited,
    };
  });
  return { start, procs, lines: (i: number) => procs[i]!.written.map((w) => JSON.parse(w)) };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

describe("one agent's bridge", () => {
  const link = (over: Partial<Parameters<typeof startLink>[0]> = {}) => {
    const docker = fakeDocker();
    const tools = vi.fn(async (m: unknown) => ({ jsonrpc: "2.0", id: 0, result: { content: [{ type: "text", text: `ok ${(m as { params?: { name?: string } }).params?.name}` }] } }));
    const notes: string[] = [];
    const l = startLink({ start: docker.start, call: commands.bridge("maple"), agent: AGENT, relay: "wss://relay.test", tools: () => tools, note: (w) => notes.push(w), backoffMs: [5], ...over });
    return { docker, tools, notes, l };
  };

  it("starts gp bridge with docker exec -i, says hello, and answers an allowed tool with Desktop's answer", async () => {
    const { docker, tools, l } = link();
    await flush();
    expect(docker.procs[0]!.call).toEqual(commands.bridge("maple"));
    expect(docker.procs[0]!.call.args).toEqual(["-i", "gp-maple", "gp", "bridge"]);
    expect(docker.lines(0)[0]).toEqual({ t: "hello", v: 1, agent: AGENT, relay: "wss://relay.test" });
    docker.procs[0]!.handlers.onStdout(`${mcp(call("send", 4), "h1")}\n`);
    await flush();
    expect(tools).toHaveBeenCalledTimes(1);
    expect(docker.lines(0)[1]).toEqual({ t: "mcp-reply", id: "h1", message: { jsonrpc: "2.0", id: 4, result: { content: [{ type: "text", text: "ok send" }] } } });
    await l.stop();
  });

  it("never asks Desktop for a tool off the list: the container gets a refusal, and Desktop's tools are not called", async () => {
    const { docker, tools, l } = link();
    await flush();
    for (const [i, name] of ["plugin_install", "github_review", "apps_open", "decisions_ask"].entries()) docker.procs[0]!.handlers.onStdout(`${mcp(call(name, i), `r${i}`)}\n`);
    await flush();
    expect(tools).not.toHaveBeenCalled();
    const replies = docker.lines(0).slice(1);
    expect(replies).toHaveLength(4);
    for (const r of replies) expect(r.message.result.isError).toBe(true);
    await l.stop();
  });

  it("a line over the size cap cuts the stream, and the bridge starts again", async () => {
    const { docker, tools, notes, l } = link();
    await flush();
    docker.procs[0]!.handlers.onStdout("x".repeat(MAX_LINE + 1));
    await new Promise((r) => setTimeout(r, 30));
    expect(docker.procs[0]!.killed).toBe(true);
    expect(docker.procs).toHaveLength(2);
    expect(notes.join("\n")).toMatch(/over the size cap/);
    expect(tools).not.toHaveBeenCalled();
    await l.stop();
  });

  it("at most IN_FLIGHT_MAX requests wait for Desktop at once; the next is refused", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const slow = vi.fn(async () => {
      await gate;
      return { result: {} };
    });
    const { docker, l } = link({ tools: () => slow });
    await flush();
    for (let i = 0; i <= IN_FLIGHT_MAX; i++) docker.procs[0]!.handlers.onStdout(`${mcp(call("send", i), `q${i}`)}\n`);
    await flush();
    expect(slow).toHaveBeenCalledTimes(IN_FLIGHT_MAX);
    expect(docker.lines(0).slice(1)).toEqual([{ t: "mcp-reply", id: `q${IN_FLIGHT_MAX}`, message: { jsonrpc: "2.0", id: IN_FLIGHT_MAX, error: { code: -32000, message: "too many Buzz requests at once; try again" } } }]);
    release();
    await flush();
    await l.stop();
  });

  it("holds deliveries while the bridge is down and hands them over once it is up; starts again after it ends; Desktop's refusal is kept to show", async () => {
    const failing = vi.fn(async () => {
      throw new Error("Sign in to your organization to enroll this agent");
    });
    const { docker, l } = link({ tools: () => failing });
    l.deliver({ id: "d1", event: { id: "e1" } });
    await flush();
    expect(docker.lines(0).map((x) => x.t)).toEqual(["hello", "delivery"]);
    docker.procs[0]!.handlers.onStdout(`${mcp(call("send", 1), "z")}\n`);
    await flush();
    expect(docker.lines(0)[2].message.result).toMatchObject({ isError: true, content: [{ text: "Sign in to your organization to enroll this agent" }] });
    expect(l.refusal()).toBe("Sign in to your organization to enroll this agent");
    docker.procs[0]!.exit(0);
    await new Promise((r) => setTimeout(r, 30));
    expect(docker.procs).toHaveLength(2);
    await l.stop();
    expect(docker.procs[1]!.ended).toBe(true);
  });
});

const event = (over: Partial<RelayEvent> = {}): RelayEvent => ({ id: hex("e"), pubkey: OWNER, created_at: 1, kind: 9, tags: [["h", hex("c")], ["p", AGENT]], content: "hi", sig: hex("f"), ...over });

describe("the Desktop-key type's run", () => {
  const delivery = (over: Partial<Delivery> = {}, query = vi.fn(async () => [event({ id: hex("1") })])): Delivery => ({
    trigger: { type: "mention", event: event() },
    agent: { key: "k", pubkey: AGENT, relay: "wss://relay.test", owner: OWNER, query },
    signal: new AbortController().signal,
    workingUntil: vi.fn(),
    ignored: vi.fn(),
    ...over,
  });
  const harness = (where: string | undefined): HarnessKit => ({
    conversation: vi.fn(async () => (where === undefined ? undefined : { key: "c", channel: hex("c"), topLevel: false, where })),
    tools: vi.fn(),
  });

  it("hands a mention Desktop admits to the agent's bridge, with its thread, and says when it is a DM", async () => {
    const deliver = vi.fn(() => true);
    const root = hex("9");
    const query = vi.fn(async () => [event({ id: root })]);
    const reply = event({ tags: [["h", hex("c")], ["e", root, "", "root"], ["e", root, "", "reply"], ["p", AGENT]] });
    await handle({ harness: harness("DM"), deliver }, delivery({ trigger: { type: "mention", event: reply } }, query));
    expect(query).toHaveBeenCalledWith([{ ids: [root] }, { kinds: [9], "#e": [root], limit: 200 }]);
    expect(deliver).toHaveBeenCalledWith(AGENT, { id: reply.id, event: reply, context: [event({ id: root })], dm: true });
  });

  it("declines what Desktop would not have a harness act on, any trigger but a mention, and a delivery with no bridge to take it", async () => {
    const deliver = vi.fn(() => true);
    const d1 = delivery();
    await handle({ harness: harness(undefined), deliver }, d1);
    const d2 = delivery({ trigger: { type: "watch", event: event() } });
    await handle({ harness: harness("#general"), deliver }, d2);
    expect(deliver).not.toHaveBeenCalled();
    expect(d1.ignored).toHaveBeenCalled();
    expect(d2.ignored).toHaveBeenCalled();
    const d3 = delivery();
    await handle({ harness: harness("#general"), deliver: () => false }, d3);
    expect(d3.ignored).toHaveBeenCalled();
  });

  it("reads a thread root from NIP-10 markers only", () => {
    expect(threadOf(event())).toBeUndefined();
    expect(threadOf(event({ tags: [["e", hex("9"), "", "root"]] }))).toBeUndefined();
    expect(threadOf(event({ tags: [["e", hex("9"), "", "reply"]] }))).toBe(hex("9"));
    expect(threadOf(event({ tags: [["e", "zz", "", "reply"]] }))).toBeUndefined();
  });

  it("is a type whose key Buzz holds: no remote provider, and a run", () => {
    const type = bridgeAgentType({ harness: undefined, deliver: () => true });
    expect(type.id).toBe("desktop-key");
    expect(type.remote).toBeUndefined();
    expect(typeof type.run).toBe("function");
    expect(type.description).toMatch(/only while Buzz is open/);
    expect(type.description).toMatch(/mentions and direct messages only/);
  });
});

describe("the keeper", () => {
  it("makes the container of each Desktop-key agent Buzz runs here, keeps its bridge, and stops the bridge, never the container, when the agent goes", async () => {
    const agent: Agent = { key: "k1", pubkey: AGENT, name: "Maple", type: "megatech.ghost-protocol/desktop-key", owner: OWNER, relay: "wss://relay.test" };
    let running: Agent[] = [agent, { ...agent, pubkey: hex("d"), type: "megatech.ghost-protocol/ghost-protocol" }];
    const listeners: (() => void)[] = [];
    const docker = fakeDocker();
    // `inspect` says the container runs, so nothing is pulled or made; then the bridge starts.
    docker.start.mockImplementation(async (c: Call, handlers: Handlers) => {
      let exit!: (code: number) => void;
      const exited = new Promise<number | null>((r) => (exit = r));
      const p = { call: c, handlers, written: [] as string[], ended: false, killed: false, exit };
      docker.procs.push(p);
      if (c.process === "inspect-state") setTimeout(() => (handlers.onStdout("running\n"), exit(0)), 0);
      return { write: async (data) => void p.written.push(data), end: async () => void (p.ended = true), kill: async () => (p.killed = true, exit(137)), exited };
    });
    const handleOf: AgentHandle = { key: "k1", pubkey: AGENT, relay: "wss://relay.test", owner: OWNER, query: async () => [] };
    const agents: Agents = {
      register: vi.fn(),
      registerTab: vi.fn(),
      snapshot: () => ({ status: "ready", agents: running, running }),
      subscribe: (l) => (listeners.push(l), () => {}),
      handle: () => handleOf,
      harness: { conversation: vi.fn(), tools: vi.fn(() => vi.fn()) },
    };
    const book = new Map<string, string>();
    const keeper = startKeeper({
      agents,
      pluginId: "megatech.ghost-protocol",
      book: { get: (k) => book.get(k), set: (k, v) => void book.set(k, v), delete: (k) => void book.delete(k) },
      flow: () => ({ start: docker.start, checkDocker: async () => ({ state: "ready", version: "27.0" }), progress: createProgress(), token: () => "", clearToken: () => {}, sleep: async () => {}, now: () => 0 }),
    });
    await new Promise((r) => setTimeout(r, 30));
    const slug = bridgedSlug(agent)!;
    expect(slug).toBe(`maple-${AGENT.slice(0, 8)}`);
    expect(book.get(AGENT)).toBe(slug);
    const bridges = docker.procs.filter((p) => p.call.args.includes("bridge"));
    expect(bridges.map((p) => p.call)).toEqual([commands.bridge(slug)]);
    expect(keeper.deliver(AGENT, { id: "d" })).toBe(true);
    expect(keeper.deliver(hex("d"), { id: "d" })).toBe(false);
    running = [];
    for (const l of listeners) l();
    await flush();
    expect(bridges[0]!.ended).toBe(true);
    expect(docker.procs.some((p) => p.call.args[0] === "-f" || p.call.process === "volume-rm")).toBe(false);
    expect(keeper.deliver(AGENT, { id: "d" })).toBe(false);
    keeper.stop();
  });
});

describe("the panel's words for an agent whose key Buzz holds", () => {
  it("says Buzz is not running the agent, never that the relay cannot be reached", () => {
    expect(relayWords({ relay: "unreachable", error: { code: "desktop-not-connected", message: "x" } })).toBe(BRIDGE_WORDS.notRunning);
    expect(relayWords({ relay: "unreachable", error: null })).not.toBe(BRIDGE_WORDS.notRunning);
    expect(BRIDGE_WORDS.limits).toMatch(/only while Buzz is open/);
    expect(BRIDGE_WORDS.limits).toMatch(/only mentions and direct messages/);
    expect(BRIDGE_WORDS.signIn).toMatch(/binding-mismatch/);
  });
});

describe("the Desktop-key agent against the fake docker", () => {
  it("makes a bridged volume with no key of its own, starts it once, and its bridge says hello", async () => {
    const { rig, OWNER: owner, RELAY } = await import("./support");
    const { provisionBridged } = await import("../../src/gp/flow");
    const r = rig();
    try {
      const pubkey = hex("4");
      await provisionBridged(r.deps, { slug: "maple-44444444", name: "Maple", community: RELAY, owner, pubkey, signal: new AbortController().signal });
      const argv = r.fake.calls().map((c) => c.argv.join(" "));
      expect(argv.some((a) => a.includes(`init --name Maple --relay ${RELAY} --owner ${owner} --agent ${pubkey}`))).toBe(true);
      expect(argv.some((a) => a.startsWith("run -d --restart unless-stopped --name gp-maple-44444444"))).toBe(true);
      // The bridge, once: its hello, then the plugin's.
      let out = "";
      const proc = await r.deps.start(commands.bridge("maple-44444444"), { onStdout: (d) => (out += d), onStderr: () => {} });
      await proc.write(`${JSON.stringify({ t: "hello", v: 1, agent: pubkey, relay: RELAY })}\n`);
      expect(await proc.exited).toBe(0);
      expect(JSON.parse(out.trim())).toEqual({ t: "hello", v: 1 });
      // Again: the container runs, so nothing is made twice.
      await provisionBridged(r.deps, { slug: "maple-44444444", name: "Maple", community: RELAY, owner, pubkey, signal: new AbortController().signal });
      expect(r.fake.calls().filter((c) => c.argv.includes("init"))).toHaveLength(1);
    } finally {
      r.cleanup();
    }
  });
});
