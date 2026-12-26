// Who may give a hosted machine work: its owner, always first, and the owner's own other agents, which the machine knows by their profile and no list names. Nobody can be added.
// A machine from before that may have more keys in its list (the order service's "senders"), which its owner added then: they stay until the owner takes them off here. The order
// service holds the list (`PUT /v1/machines/{pubkey}/senders`, the owner's session only, the whole list each time, never a longer one) and the machine takes a changed list at its
// next pull of its config, with no restart. This file is the rules of the list and the words the tab says; the tab calls them.

import { getMachine, putSenders, type Api, type Machine } from "./api";

export type Change = Readonly<{ ok: true; senders: string[] }> | Readonly<{ ok: false; problem: string }>;

export const SENDERS = {
  title: "Who can give it work",
  hint: "The machine does work for you and for your own other agents, and for no one else.",
  before: "You also added these before. They can give it work, and spend the machine's month of paid tools, until you remove them; one that is your own agent can still give it work after that. A change reaches the machine within a few minutes.",
  remove: "Remove",
  notThere: "That key is not in the list.",
  ownerStays: "The owner stays first and can not be removed.",
  changed: "Megatech's list changed in the meantime and no longer has you first. Look again.",
} as const;

/** A key as the tab shows it: its first eight and last four characters. */
export const short = (key: string): string => `${key.slice(0, 8)}…${key.slice(-4)}`;

/** The list without `key`, or why not. The owner is never removed. */
export function withoutSender(current: readonly string[], owner: string, key: string): Change {
  if (current[0] !== owner) return { ok: false, problem: SENDERS.changed };
  if (key === owner) return { ok: false, problem: SENDERS.ownerStays };
  if (!current.includes(key)) return { ok: false, problem: SENDERS.notThere };
  return { ok: true, senders: current.filter((k) => k !== key) };
}

/**
 * One change to the list, made from what Megatech holds at this moment: the machine is read again, `make` gives the new list or the reason it can not, and only then is the whole
 * list written. A change that was made elsewhere since the tab last looked is never written over from an older copy, and a refused change sends nothing. Resolves with the
 * machine as Megatech answers the write.
 */
export async function changeSenders(api: Api, token: string, pubkey: string, make: (current: readonly string[]) => Change): Promise<Machine> {
  const fresh = await getMachine(api, token, pubkey);
  const next = make(fresh.senders);
  if (!next.ok) throw new Error(next.problem);
  return putSenders(api, token, pubkey, next.senders);
}
