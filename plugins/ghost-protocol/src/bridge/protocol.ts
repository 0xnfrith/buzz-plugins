// The Desktop bridge's wire, on this side: what the plugin takes from an agent's container, and what it hands it. An agent of the
// Desktop-key type (src/bridge/type.ts) has its key in Buzz Desktop, so it reaches Buzz through this plugin: Desktop's deliveries go in as
// `delivery` lines, and the agent's MCP requests come out as `mcp` lines, which Desktop's own Buzz tools for the agent answer.
//
// The container is not trusted. Each line it writes is judged here, and only one shape is acted on: a JSON-RPC 2.0 message with a
// method of MCP_METHODS, and for `tools/call`, a tool of GP_TOOLS. Desktop's handler offers far more (its plugins, apps, GitHub,
// decisions and others), and none of those is reached: a call to one is answered as refused, and `tools/list` is cut down to GP_TOOLS.
// A line over MAX_LINE bytes ends the stream; any other bad line is dropped and counted, by its kind only, never its text.

/** The bridge's version, said in the plugin's `hello`. */
export const BRIDGE_VERSION = 1;
/** The longest line either side takes, in bytes. */
export const MAX_LINE = 1024 * 1024;
/** The agent's requests that wait for Desktop at once; another is refused until one is answered. */
export const IN_FLIGHT_MAX = 8;

/** The JSON-RPC methods carried to Desktop: MCP's handshake, the tools, and the notifications. */
export const MCP_METHODS: readonly string[] = Object.freeze(["initialize", "notifications/initialized", "ping", "tools/list", "tools/call", "notifications/cancelled"]);

/**
 * The tools of the buzz-mcp GHOST Protocol's image builds that a bridged agent does not get. Under these names Desktop's handler acts as
 * Desktop: drafts of the owner's agents and teams, the owner's Solo workers, and work queued for the agent elsewhere. An agent that
 * answers mentions and direct messages needs none of them.
 */
export const BRIDGE_EXCLUDED: readonly string[] = Object.freeze([
  "agent_create",
  "agent_update",
  "self_handoff",
  "solo_worker_archive",
  "solo_worker_connections",
  "solo_worker_create",
  "solo_worker_list",
  "solo_worker_read",
  "solo_worker_readiness",
  "solo_worker_send",
  "solo_worker_stop",
  "team_update",
]);

/**
 * GHOST Protocol's Buzz tools, the only ones an agent reaches through the bridge: those of the buzz-mcp its image builds (block/buzz-app
 * v1.0.9: src/buzz-mcp/tools.ts `TOOLS` and src/buzz-mcp/solo-worker.ts `SOLO_WORKER_TOOLS`), less BRIDGE_EXCLUDED. The image keeps the
 * same lists (adapters/buzz/src/bridge-tools.mjs, held to its pinned buzz-mcp.tools by a test); this one decides.
 */
export const GP_TOOLS: readonly string[] = Object.freeze([
  "agent_read",
  "agent_types",
  "buzz_help",
  "canvas_get",
  "canvas_history",
  "canvas_restore",
  "canvas_set",
  "channel_archive",
  "channel_create",
  "channel_delete",
  "channel_get",
  "channel_join",
  "channel_leave",
  "channel_list",
  "channel_move",
  "channel_unarchive",
  "channel_update",
  "delete",
  "dm",
  "edit",
  "media_get",
  "member_add",
  "member_list",
  "member_remove",
  "mem_get",
  "mem_rm",
  "mem_set",
  "notes_get",
  "notes_rm",
  "notes_set",
  "pin",
  "react",
  "read",
  "reply_in_subthread",
  "repo",
  "search",
  "send",
  "tabs",
  "team_read",
  "users",
  "workspace_list",
]);

const TOOLS = new Set(GP_TOOLS);
export const toolAllowed = (name: unknown): boolean => typeof name === "string" && TOOLS.has(name);

const ID = /^[A-Za-z0-9._:-]{1,64}$/;
type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => v !== null && typeof v === "object" && !Array.isArray(v);

/** A JSON-RPC message from the agent's claude. */
export type RpcMessage = Readonly<{ jsonrpc: "2.0"; id?: string | number | null; method: string; params?: unknown }>;

/** What one line from the container comes to. */
export type Judged =
  | Readonly<{ kind: "hello" }>
  /** A message to answer with Desktop's tools. */
  | Readonly<{ kind: "ask"; id: string; message: RpcMessage }>
  /** A message refused here: `answer` goes back to the container (undefined for a notification, which gets none). */
  | Readonly<{ kind: "refuse"; id: string; answer: Json | undefined; why: string }>
  /** Not a line the bridge speaks: dropped. */
  | Readonly<{ kind: "drop"; why: string }>;

const rpcId = (m: Json): string | number | null | undefined => {
  const id = m.id;
  return typeof id === "string" || typeof id === "number" || id === null ? id : undefined;
};

/** The answer to a refused message: a tool error for a tool call, which the agent reads, a JSON-RPC error otherwise. */
function refused(m: Json, why: string): Json | undefined {
  const id = rpcId(m);
  if (id === undefined || id === null) return undefined;
  if (m.method === "tools/call") return { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: why }], isError: true } };
  return { jsonrpc: "2.0", id, error: { code: -32601, message: why } };
}

/** Judges one line from the container. */
export function judgeLine(text: string): Judged {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return { kind: "drop", why: "not JSON" };
  }
  if (!isObject(v)) return { kind: "drop", why: "not an object" };
  if (v.t === "hello") return v.v === BRIDGE_VERSION ? { kind: "hello" } : { kind: "drop", why: "another bridge version" };
  if (v.t !== "mcp") return { kind: "drop", why: "unknown type" };
  if (typeof v.id !== "string" || !ID.test(v.id)) return { kind: "drop", why: "no id" };
  const m = v.message;
  if (!isObject(m) || m.jsonrpc !== "2.0" || typeof m.method !== "string") return { kind: "drop", why: "not JSON-RPC" };
  if (m.id !== undefined && rpcId(m) === undefined) return { kind: "drop", why: "a JSON-RPC id that is neither a string nor a number" };
  if (!MCP_METHODS.includes(m.method)) {
    const why = `the method ${m.method.slice(0, 60)} is not carried to Buzz Desktop`;
    return { kind: "refuse", id: v.id, answer: refused(m, why), why };
  }
  if (m.method === "tools/call") {
    const name = isObject(m.params) ? m.params.name : undefined;
    if (!toolAllowed(name)) {
      const why = `no Buzz tool named ${String(name).slice(0, 60)} here: a GHOST Protocol agent has only its own Buzz tools`;
      return { kind: "refuse", id: v.id, answer: refused(m, why), why };
    }
  }
  return { kind: "ask", id: v.id, message: m as RpcMessage };
}

/** Desktop's answer, as it goes back: with the request's own JSON-RPC id, and for `tools/list`, only GP_TOOLS. */
export function answerFor(message: RpcMessage, reply: unknown): Json {
  const out: Json = isObject(reply) ? { ...reply } : { error: { code: -32603, message: "Buzz Desktop gave no answer" } };
  out.jsonrpc = "2.0";
  out.id = message.id ?? null;
  if (message.method === "tools/list" && isObject(out.result) && Array.isArray(out.result.tools)) {
    out.result = { ...out.result, tools: out.result.tools.filter((t: unknown) => isObject(t) && toolAllowed(t.name)) };
  }
  return out;
}

/** A failed answer from Desktop's handler (it threw): the agent reads the error's words. */
export function failureFor(message: RpcMessage, error: unknown): Json | undefined {
  if (message.id === undefined || message.id === null) return undefined;
  const text = error instanceof Error ? error.message : "Buzz Desktop could not do that";
  if (message.method === "tools/call") return { jsonrpc: "2.0", id: message.id, result: { content: [{ type: "text", text: text.slice(0, 2000) }], isError: true } };
  return { jsonrpc: "2.0", id: message.id, error: { code: -32603, message: text.slice(0, 2000) } };
}

/** One line to write. */
export const line = (value: unknown): string => `${JSON.stringify(value)}\n`;
