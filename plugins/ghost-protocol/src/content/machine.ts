// The content machine's half of the type's `remote` (src/agent-type.ts): Buzz calls `provision`, signs the owner's attestation over the key
// it returns, then calls `activate`; it calls each again after a failure, and the order service answers a repeat with the same machine,
// and starts again one that failed to start, so each is safe to repeat. `remove` retires the machine. Megatech holds the agent's key: the plugin never sees it.
import type { OwnerAuthorization } from "../buzz";
import type { Host } from "../buzz";
import type { Product } from "../gp/config";
import { activateMachine, ContentError, createApi, createMachine, interruptMachine, redeemClaim, removeMachine, type Machine } from "./api";
import { withSession, type SessionDeps } from "./session";
import { readOverride, STAGES, stageFor, type Stage } from "./stage";
import { scopeOf, type ContentStore } from "./store";

export type MachineDeps = Readonly<{
  host: Host;
  store: ContentStore;
  /** The signed-in owner: the key the session proves, and the agent's owner. Throws when nobody is signed in. */
  owner(): string;
  now(): number;
  /** The stage override a tester set (src/content/stage.ts). */
  override?(): string | null;
}>;

/** The stage in use for a community: where a machine made now is made. One already made is asked for at the stage its record names. */
export const stageOf = (deps: MachineDeps, community: string): Stage => stageFor(community, (deps.override ?? readOverride)());

/** The session deps for a community: the stage's order service (the stage in use, unless one is given), this owner. */
export function sessionDeps(deps: MachineDeps, community: string, signal?: AbortSignal, owner = deps.owner(), stage = stageOf(deps, community)): SessionDeps {
  return { host: deps.host, api: createApi(deps.host, STAGES[stage].api), store: deps.store, community, owner, now: deps.now, ...(signal ? { signal } : {}) };
}

/** The origin of a stage's media bucket (the stage in use, unless one is given): the only origin an upload link may name. */
export const mediaOrigin = (deps: MachineDeps, community: string, stage = stageOf(deps, community)): string => STAGES[stage].media;

/** `POST /v1/machines` for the paid order the form found, under the name typed in New agent (already checked: src/content/name.ts): resolves with the agent's public key. */
export async function provisionContent(deps: MachineDeps, input: Readonly<{ community: string; orderId: string; name: string; signal: AbortSignal; product?: Product }>): Promise<Machine> {
  const stage = stageOf(deps, input.community);
  const session = sessionDeps(deps, input.community, input.signal, undefined, stage);
  const machine = await withSession(session, (token) => createMachine(session.api, token, input.orderId, input.community, input.name));
  deps.store.setMachine(machine.agentPubkey, { community: input.community, orderId: machine.orderId || input.orderId, stage, ...(input.product === "ripper" || input.product === "personal" ? { product: input.product } : {}) });
  // The purchase stays until the machine is started: if `activate` fails, Back still shows the paid order.
  return machine;
}

/** What Create says when this computer holds no claim code for the signed-in owner. */
export const NO_CLAIM_CODE = "Enter the claim code you were given first, in this dialog, on this computer.";

/** What Create says of a claim code Megatech does not take: one unknown, expired, replaced by a newer one, or redeemed by another Buzz key. Megatech gives one answer for all of them. */
export const CLAIM_REFUSED = "Megatech did not take that claim code: it may be mistyped, expired, replaced by a newer one, or used by another Buzz account. Check it, or ask the person who bought it for a new code.";

/** The host of a stage's order service, as a refusal names it. */
export const apiHost = (api: string): string => {
  try {
    return new URL(api).host;
  } catch {
    return api;
  }
};

/** The refusal with the order service it asked: a code bought on one stage is unknown to the other, and the stage override is on this computer only (src/content/stage.ts). */
export const claimRefused = (api: string): string => `${CLAIM_REFUSED} This computer asked ${apiHost(api)}.`;

/** `POST /v1/claims/redeem` for the claim code this computer holds for the owner: resolves with the agent's public key. The code's order goes into the purchase, so `activate` clears it once the machine starts, and a failed start may
 * redeem the same code again (the order service lets the same key resume). */
export async function provisionClaim(deps: MachineDeps, input: Readonly<{ community: string; name: string; signal: AbortSignal }>): Promise<Machine> {
  const stage = stageOf(deps, input.community);
  const session = sessionDeps(deps, input.community, input.signal, undefined, stage);
  const scope = scopeOf(input.community, session.owner);
  const code = deps.store.purchase(scope)?.claimCode;
  if (code === undefined) throw new ContentError("invalid_code", 400, NO_CLAIM_CODE);
  let machine: Machine;
  try {
    machine = await withSession(session, (token) => redeemClaim(session.api, token, code, input.community, input.name));
  } catch (error) {
    if (error instanceof ContentError && error.code === "invalid_code") throw new ContentError(error.code, error.status, claimRefused(STAGES[stage].api));
    throw error;
  }
  deps.store.setMachine(machine.agentPubkey, { community: input.community, orderId: machine.orderId, product: "personal", stage });
  deps.store.setPurchase(scope, { claimCode: code, orderId: machine.orderId, product: "personal" });
  return machine;
}

/** The words for a machine that failed to start: Buzz keeps the agent as unfinished, and its Finish setup calls `activate` again, which starts it on a new machine. Deleting the agent ends its order. */
export const NOT_STARTED = "Megatech could not start this agent's machine. Press Finish setup on the agent to try again on a new machine: your order is kept. Do not delete the agent first, since that ends its order. If it still does not start, contact Megatech with the agent's public key.";
/** The words for a start the service refuses (409): the machine cannot be started again now, or it was removed. */
export const NOT_AGAIN = "Megatech cannot start this agent's machine now. Wait five minutes and press Finish setup again. If it still does not start, contact Megatech with the agent's public key, and do not delete the agent first, since that ends its order.";

/** `POST /v1/machines/{pubkey}/activate` with the owner's attestation Buzz signed. */
export async function activateContent(deps: MachineDeps, input: Readonly<{ pubkey: string; community: string; auth: OwnerAuthorization; signal: AbortSignal }>): Promise<Machine> {
  const stage = deps.store.machine(input.pubkey)?.stage ?? stageOf(deps, input.community);
  const session = sessionDeps(deps, input.community, input.signal, undefined, stage);
  try {
    const machine = await withSession(session, (token) => activateMachine(session.api, token, input.pubkey, input.auth));
    deps.store.setMachine(input.pubkey, { ...deps.store.machine(input.pubkey), community: input.community, orderId: machine.orderId, stage });
    // The purchase is spent: the next New agent dialog starts a new one and does not offer this order (Buzz would refuse its machine's
    // key). Only this order's: a newer purchase under way is left alone.
    const scope = scopeOf(input.community, session.owner);
    if (deps.store.purchase(scope)?.orderId === machine.orderId) deps.store.clearPurchase(scope);
    return machine;
  } catch (error) {
    if (error instanceof ContentError && error.code === "conflict") throw new ContentError("conflict", error.status, NOT_AGAIN);
    if (error instanceof ContentError && error.code === "provisioner_unavailable") throw new ContentError(error.code, error.status, NOT_STARTED);
    throw error;
  }
}

/** The words for a Stop on an agent in Docker on this computer. */
export const STOP_NOT_HERE = "Buzz's Stop button works for the agents Megatech hosts. To stop this agent, stop its container in Docker.";

/** The words for a Stop on an agent that Megatech does not host for this owner and that this computer has no record of. */
export const STOP_NOT_KNOWN = "Megatech does not host this agent for your Buzz key, and this computer has no record of it in Docker. Stop it on the computer it runs on.";

/** The words for a Delete on such an agent. Nothing was removed, and Buzz's own words follow these. */
export const DELETE_NOT_KNOWN = "Megatech does not host this agent for your Buzz key, and this computer has no record of it in Docker, so nothing was removed. If it runs in Docker on another computer, delete it there.";

/** The words for a removal while a start still runs. */
export const START_RUNNING = "The machine is still starting. Wait two minutes, then delete the agent again.";

/** A machine the order service has said is the owner's, and the stage that said it (src/content/hosted.ts). */
export type At = Readonly<{ pubkey: string; community: string; stage: Stage; signal: AbortSignal }>;

/**
 * `POST /v1/machines/{pubkey}/interrupt`: Buzz's Stop button on a turn of a hosted machine. Megatech keeps the request and the machine takes it within a
 * few seconds, so true here means "asked", and Buzz then watches the agent stop working. False: the machine is not up, so nothing was running.
 */
export async function interruptContent(deps: MachineDeps, input: At & Readonly<{ channelId: string; threadRootId: string }>): Promise<boolean> {
  const session = sessionDeps(deps, input.community, input.signal, undefined, input.stage);
  return withSession(session, (token) => interruptMachine(session.api, token, input.pubkey, input.channelId, input.threadRootId));
}

/** `DELETE /v1/machines/{pubkey}`. It ends the subscription too, as the order's cancel does. The service answers 200 for a machine that is not there or not the owner's as well, so
 * a caller asks for the machine first (src/content/hosted.ts), and forgets it after. */
export async function removeContent(deps: MachineDeps, input: At): Promise<void> {
  const session = sessionDeps(deps, input.community, input.signal, undefined, input.stage);
  try {
    await withSession(session, (token) => removeMachine(session.api, token, input.pubkey));
  } catch (error) {
    if (error instanceof ContentError && error.code === "conflict") throw new ContentError("conflict", error.status, START_RUNNING);
    throw error;
  }
}
