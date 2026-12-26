// Proving the Buzz key to Megatech's order service. The service hands out a code; Buzz signs its owner's NIP-OA tag over
// N = sha256("megatech-content:v1:" + code) (lowercase hex), which is no agent's key and so authorises nothing; the service checks the tag
// and answers a session of two hours for that key. The same code is the one the buy link carries: the website spends it on the order,
// and the order is for the key the code was proven for. A session is kept per community, owner and stage (src/content/store.ts) and made again,
// without asking the person, when it has ended or the service says it has.
import type { Host, OwnerAuthorization } from "../buzz";
import { challenge, ContentError, verify, type Api, type Challenge, type Session } from "./api";
import { STAGES, stageFor } from "./stage";
import { scopeOf, type ContentStore } from "./store";

export const DOMAIN = "megatech-content:v1:";

/** The lowercase hex sha256 of a text. */
export async function digestOf(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** N for a code: the digest of the domain and the code. */
export const challengeDigest = (code: string): Promise<string> => digestOf(DOMAIN + code);

/** The owner's tag over a 64-hex value, from Buzz. Refuses a tag of anyone else, or with conditions. */
export async function ownerTag(host: Host, owner: string, value: string, signal?: AbortSignal): Promise<OwnerAuthorization> {
  if (typeof host.prepareRemoteAgentAuthorization !== "function") throw new ContentError("unsupported", 0, "This Buzz cannot sign for your key. Update Buzz.");
  let tag: OwnerAuthorization;
  try {
    tag = await host.prepareRemoteAgentAuthorization(value, signal);
  } catch (error) {
    throw new ContentError("sign", 0, `Buzz did not sign for your key: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!Array.isArray(tag) || tag.length !== 4 || tag[0] !== "auth" || tag[2] !== "" || !/^[0-9a-f]{128}$/.test(tag[3] ?? "")) throw new ContentError("sign", 0, "Buzz's signature was not a usable owner attestation.");
  if (tag[1] !== owner) throw new ContentError("sign", 0, "Buzz signed with another key than the one signed in here. Sign in again.");
  return tag;
}

export type SessionDeps = Readonly<{ host: Host; api: Api; store: ContentStore; community: string; owner: string; now: () => number; signal?: AbortSignal }>;

/** What a session is kept under: its community and owner, and its order service when that is not the community's own (a session of one stage is nothing to the other). */
export const sessionScope = (community: string, owner: string, base: string): string => (base === STAGES[stageFor(community)].api ? scopeOf(community, owner) : `${scopeOf(community, owner)}|${base}`);

/** A minute of margin: a session that ends within it is made again rather than used. */
const MARGIN_MS = 60_000;

/** A new code, proven for the owner's key; the session it gives is kept. Answers the code, for a buy link. */
export async function signIn(deps: SessionDeps): Promise<Readonly<{ challenge: Challenge; session: Session }>> {
  const { host, api, store, community, owner, signal } = deps;
  const code = await challenge(api);
  const tag = await ownerTag(host, owner, await challengeDigest(code.code), signal);
  const session = await verify(api, code.code, tag);
  if (session.pubkey !== owner) throw new ContentError("sign", 0, "Megatech proved another key than the one signed in here.");
  store.setSession(sessionScope(community, owner, api.base), session);
  return { challenge: code, session };
}

/** The kept session while it lasts, or a new one. */
export async function currentSession(deps: SessionDeps): Promise<Session> {
  const kept = deps.store.session(sessionScope(deps.community, deps.owner, deps.api.base));
  if (kept !== undefined && kept.pubkey === deps.owner && kept.expiresAt - MARGIN_MS > deps.now()) return kept;
  return (await signIn(deps)).session;
}

/** Runs `call` with a session; when the service says the session is not one (401), signs in again once and runs it again. */
export async function withSession<T>(deps: SessionDeps, call: (token: string) => Promise<T>): Promise<T> {
  const session = await currentSession(deps);
  try {
    return await call(session.token);
  } catch (error) {
    if (!(error instanceof ContentError) || error.status !== 401) throw error;
    deps.store.clearSession(sessionScope(deps.community, deps.owner, deps.api.base));
    const fresh = (await signIn(deps)).session;
    return call(fresh.token);
  }
}
