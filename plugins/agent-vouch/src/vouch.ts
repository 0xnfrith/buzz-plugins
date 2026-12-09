// What the plugin does, apart from drawing it: read the vouch requests one trusted key posts in one channel, tell which agents the user has vouched for, and vouch.
//
// A request is a message by the trusted key whose text has one or more lines `agent <name> <64-hex key>`. A vouch is the user's own reply in the request's thread, carrying the tag `["vouch", agent, owner, sig]`: the
// owner attestation (NIP-OA) Buzz signs for the signed-in user over the agent's key, with empty conditions. The reply is a visible chat message, so the tag rides under its own name and never as an `auth` tag, which a
// relay could read as a claim about the message itself.
import type { EventData, Host, Outbox, RelaySession } from "./buzz";

export const KEY = /^[0-9a-f]{64}$/;
const SIG = /^[0-9a-f]{128}$/;
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const AGENT_LINE = /^agent ([^\s]+) ([0-9a-f]{64})$/;
/** How long Buzz has to sign before the vouch gives up, with nothing sent. */
export const SIGN_TIMEOUT_MS = 20_000;
/** How many of the newest requests are read. */
export const READ_LIMIT = 50;

export type Agent = Readonly<{ name: string; key: string }>;
export type Request = Readonly<{ id: string; at: number; agents: readonly Agent[] }>;
export type Tag = readonly ["auth", string, "", string];

/** The agents a request names: each `agent <name> <key>` line, a key once, a name of plain characters. A message of another author is no request. */
export function requestOf(e: EventData, trusted: string): Request | null {
  if (e.kind !== 9 || e.pubkey !== trusted) return null;
  const agents: Agent[] = [];
  for (const line of e.content.split("\n")) {
    const m = AGENT_LINE.exec(line.trim());
    if (m && NAME.test(m[1]!) && !agents.some((a) => a.key === m[2])) agents.push({ name: m[1]!, key: m[2]! });
  }
  return agents.length === 0 ? null : { id: e.id, at: e.created_at, agents };
}

/** The requests of a channel, newest first. */
export async function readRequests(session: RelaySession, channel: string, trusted: string): Promise<Request[]> {
  const events = await session.read([{ kinds: [9], "#h": [channel], authors: [trusted], limit: READ_LIMIT }]);
  return events.map((e) => requestOf(e, trusted)).filter((r): r is Request => r !== null).sort((a, b) => b.at - a.at);
}

/** The agents of a request the user has already vouched for: a reply of the user's own in its thread that carries a vouch tag for the agent. */
export async function vouchedIn(session: RelaySession, channel: string, request: string, viewer: string): Promise<Set<string>> {
  const replies = await session.read([{ kinds: [9], "#h": [channel], "#e": [request], authors: [viewer], limit: 100 }]);
  const done = new Set<string>();
  for (const r of replies) {
    if (r.pubkey !== viewer || !r.tags.some((t) => t[0] === "e" && t[1] === request)) continue;
    for (const t of r.tags) if (t[0] === "vouch" && typeof t[1] === "string" && KEY.test(t[1]) && t[2] === viewer) done.add(t[1]);
  }
  return done;
}

/** Why the user's attestation cannot be asked for this agent, or null: a host with no such call, no signed-in user, a key that is not one, or the user's own key. */
export function refusal(host: Host, viewer: string | undefined, agent: string): string | null {
  if (typeof host.prepareRemoteAgentAuthorization !== "function") return "This Buzz cannot sign an owner attestation for a plugin.";
  if (viewer === undefined || !KEY.test(viewer)) return "Sign in to Buzz first.";
  if (!KEY.test(agent)) return "That agent key is not a key.";
  if (agent === viewer) return "That is your own key, not an agent's.";
  return null;
}

/** The attestation exactly as the vouch takes it: four items, the user's key, empty conditions, a signature. Anything else is null. */
export function checkTag(v: unknown, viewer: string): Tag | null {
  if (!Array.isArray(v) || v.length !== 4) return null;
  const [kind, owner, conditions, sig] = v as unknown[];
  return kind === "auth" && owner === viewer && conditions === "" && typeof sig === "string" && SIG.test(sig) ? (["auth", viewer, "", sig] as const) : null;
}

/** Buzz's signature, within SIGN_TIMEOUT_MS, or an Error in fixed words: the host's own text never reaches the page. */
export async function sign(host: Host, viewer: string, agent: string, timeoutMs = SIGN_TIMEOUT_MS): Promise<Tag> {
  const no = refusal(host, viewer, agent);
  if (no !== null) throw new Error(no);
  const ctl = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      ctl.abort();
      reject(new Error("Buzz did not sign in time. Nothing was sent."));
    }, timeoutMs);
  });
  try {
    const got = await Promise.race([host.prepareRemoteAgentAuthorization!(agent, ctl.signal).catch(() => { throw new Error("Buzz did not sign. Nothing was sent."); }), timeout]);
    const tag = checkTag(got, viewer);
    if (tag === null) throw new Error("Buzz's signature was not an owner attestation. Nothing was sent.");
    return tag;
  } finally {
    clearTimeout(timer);
  }
}

/** The reply that carries the vouch: in the request's thread, naming the agent, with the attestation under the `vouch` tag. */
export function vouchMessage(channel: string, request: string, agent: Agent, tag: Tag) {
  return { kind: 9, content: `Vouched for ${agent.name}.`, tags: [["h", channel], ["e", request, "", "reply"], ["vouch", agent.key, tag[1], tag[3]]] } as const;
}

/** One vouch: the signature, then the reply. Nothing is sent when Buzz does not sign, or cannot post a message. */
export async function vouch(host: Host, outbox: Outbox | undefined, viewer: string, channel: string, request: string, agent: Agent): Promise<string> {
  if (outbox === undefined || !outbox.supports(9)) throw new Error("This Buzz cannot post a message for a plugin. Nothing was sent.");
  const tag = await sign(host, viewer, agent.key);
  return outbox.send(vouchMessage(channel, request, agent, tag));
}
