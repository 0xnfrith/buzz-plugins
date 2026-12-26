// Who may give a hosted machine work: its owner, always first; the owner's own other agents, which the machine knows by their profile and no list names; and, when the owner turned that on, up to
// seven other people they picked. The order service holds the switch, the people and the connectors opened for them (`others`), and takes a change of them whole
// (`PUT /v1/machines/{pubkey}/others`). What GIVES more (the switch on, one more person, one more connector) goes with the owner's own signature over the very state asked for, which Buzz makes; what
// TAKES AWAY needs none and holds at once. A service that knows no switch gives no `others`: then `senders` is the list, and it is only ever made shorter (`PUT /v1/machines/{pubkey}/senders`).
// This file is the rules of the list and the words the tab says; the tab calls them.

import type { Host } from "../buzz";
import type { Product } from "../gp/config";
import { ContentError, getMachine, putOthers, putSenders, type Api, type Machine, type Others } from "./api";
import { digestOf, ownerTag } from "./session";

/** How many people the owner can let in: the most the order service takes. */
export const MAX_PEOPLE = 7;
const HEX64 = /^[0-9a-f]{64}$/i;
const CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
const GENERATOR = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];

const polymod = (values: readonly number[]): number => {
  let check = 1;
  for (const value of values) {
    const top = check >>> 25;
    check = ((check & 0x1ffffff) << 5) ^ value;
    for (let i = 0; i < 5; i++) if ((top >>> i) & 1) check ^= GENERATOR[i] ?? 0;
  }
  return check;
};

/** A bech32 string (BIP 173) read back: its human-readable part and its 5-bit words, or null when it is not one or its checksum is wrong. */
export function bech32Decode(text: string): Readonly<{ hrp: string; words: number[] }> | null {
  if (text !== text.toLowerCase() && text !== text.toUpperCase()) return null;
  const s = text.toLowerCase();
  const at = s.lastIndexOf("1");
  if (at < 1 || at + 7 > s.length || s.length > 90) return null;
  const hrp = s.slice(0, at);
  if ([...hrp].some((c) => c.charCodeAt(0) < 33 || c.charCodeAt(0) > 126)) return null;
  const data = [...s.slice(at + 1)].map((c) => CHARSET.indexOf(c));
  if (data.includes(-1)) return null;
  const expanded = [...[...hrp].map((c) => c.charCodeAt(0) >>> 5), 0, ...[...hrp].map((c) => c.charCodeAt(0) & 31)];
  if (polymod([...expanded, ...data]) !== 1) return null;
  return { hrp, words: data.slice(0, -6) };
}

/** 5-bit words as bytes, with no padding but zero bits fewer than five; null otherwise. */
function bytesOf(words: readonly number[]): number[] | null {
  let acc = 0;
  let bits = 0;
  const out: number[] = [];
  for (const word of words) {
    acc = (acc << 5) | word;
    bits += 5;
    while (bits >= 8) {
      bits -= 8;
      out.push((acc >>> bits) & 255);
    }
    acc &= (1 << bits) - 1;
  }
  return bits >= 5 || ((acc << (8 - bits)) & 255) !== 0 ? null : out;
}

/** A key as the owner pasted it: 64 hex characters in either case, or an `npub1…` (NIP-19), as 64 lower-case hex; null for anything else. */
export function keyOf(text: string): string | null {
  const t = text.trim();
  if (HEX64.test(t)) return t.toLowerCase();
  const decoded = bech32Decode(t);
  if (decoded === null || decoded.hrp !== "npub") return null;
  const bytes = bytesOf(decoded.words);
  return bytes !== null && bytes.length === 32 ? bytes.map((b) => b.toString(16).padStart(2, "0")).join("") : null;
}

export type Change = Readonly<{ ok: true; senders: string[] }> | Readonly<{ ok: false; problem: string }>;

/** The state of the switch as it is to stand, or why it can not be made. */
export type Next = Readonly<{ ok: true; next: Wanted }> | Readonly<{ ok: false; problem: string }>;
export type Wanted = Readonly<{ on: boolean; people: string[]; open: string[] }>;

const PAID = "the machine's month of paid tools (video, voice and research tools)";
/** A personal agent has no paid tools. One whose product nobody says keeps the warning: it may have them. */
const paid = (product: Product | undefined): boolean => product !== "personal";

/** What the people reach through the connectors that are open for them, for each question that lets somebody in. */
const mayUse = (open: readonly string[]): string => (open.length === 0 ? "" : ` They can have the agent read and change what is in ${open.map(connectorName).join(", ")}, which you opened for them.`);

export const SENDERS = {
  title: "Who can give it work",
  hint: "The machine does work for you and for your own other agents.",
  byWord: "Someone you let in by telling the agent is heard too, and is not shown here: ask the agent who it listens to.",
  before: (product: Product | undefined) =>
    `You also added these before. They can give it work${paid(product) ? `, and spend ${PAID},` : ""} until you remove them; one that is your own agent can still give it work after that. A change reaches the machine within a few minutes.`,
  switch: "Other people may talk to my agent",
  off: "Off. Nobody but you and your own agents gets an answer.",
  on: "On, for the people below.",
  meaning: (product: Product | undefined) =>
    `The people you pick use the agent on your Claude account${paid(product) ? `, and can spend ${PAID}` : ""}. It may tell them what it knows from you.`,
  limits: "They can't change its settings, say yes in your place or wake it: while it sleeps, only your own message wakes it, and theirs gets no answer. They have to mention it, in a direct message too. Your connectors (mail, calendar, files) stay shut for them, unless you open one.",
  // On, with a machine that is not known to shut anything (`update`): nothing is promised that the tab can't know.
  unguarded: "The agent's machine is not on the version that keeps your connectors shut for other people, or has not reported yet. Until it is, the people below may be able to use your connectors (mail, calendar, files) and your social accounts through the agent, whatever the list of connectors here says. If you don't want that, turn this off, or remove them: that can take a few minutes to reach the machine. It says here when the machine is up to date.",
  turnOn: "Turn on…",
  turnOnYes: "Yes, turn it on",
  turnOff: "Turn off",
  kept: "Your list is kept for the next time:",
  none: "You have picked no one yet.",
  paused: "You turned this on, and it is on hold: these people get no answer now.",
  why: {
    update: "The agent's machine is not on the version this needs, or has not reported yet.",
    sign_in: "The agent's Claude is not signed in yet.",
    plan: "It is not available for an agent that is signed in with a Claude plan.",
  },
  label: "A person's or agent's public key",
  placeholder: "npub1… or 64 hex characters",
  add: "Add",
  confirmOn: (product: Product | undefined, others: Others) =>
    `${SENDERS.meaning(product)}${others.people.length === 0 ? "" : ` Your list from before holds again: ${others.people.map(short).join(", ")}.`}${mayUse(others.open)}`,
  confirmAdd: (key: string, product: Product | undefined, open: readonly string[]) =>
    `Let ${short(key)} talk to your agent? They will use it on your Claude account${paid(product) ? ", and can spend its month of paid tools" : ""}. It may tell them what it knows from you.${mayUse(open)}`,
  yes: "Yes, add them",
  no: "No",
  working: "Saving…",
  connectors: "Connectors they may use",
  noConnectors: "A connector shows here once your agent has used it.",
  open: "Open for them",
  shut: "Shut",
  opened: "open for them",
  confirmOpen: (name: string) => `Open ${name} for these people? They can then have the agent read and change what is in it.`,
  openYes: "Yes, open it",
  notAKey: "That is not a public key. Paste an npub1… or 64 hex characters.",
  isOwner: "That is your own key: the agent always listens to you.",
  isAgent: "That is the agent's own key.",
  already: "They are in the list already.",
  full: `The list holds ${MAX_PEOPLE} people at most. Remove one first.`,
  remove: "Remove",
  notThere: "That key is not in the list.",
  ownerStays: "The owner stays first and can not be removed.",
  changed: "Megatech's list changed in the meantime and no longer has you first. Look again.",
  conflict: "The list changed in the meantime, and nothing was changed now. Look again, then try once more.",
  notNow: "Megatech does not let this be turned on for this agent now. Nothing was changed.",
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

/** A connector's name as a person reads it: `claude_ai_Google_Calendar` is "Google Calendar", and `zernio`, which posts for the owner, is their social accounts. */
export const connectorName = (server: string): string => server === "zernio" ? "your social accounts (Zernio)" : server.replace(/^claude_ai_/, "").replace(/_+/g, " ").trim() || server;

const asItStands = (others: Others): Wanted => ({ on: others.on || others.paused, people: [...others.people], open: [...others.open] });

/** The changes the owner can make, each from the state Megatech holds at that moment. */
export const turned = (on: boolean) => (others: Others): Next => ({ ok: true, next: { ...asItStands(others), on } });

/** The person a pasted key names, or why they can't be added to this list. */
export function personOf(others: Others, owner: string, agent: string, text: string): Readonly<{ ok: true; key: string }> | Readonly<{ ok: false; problem: string }> {
  const key = keyOf(text);
  if (key === null) return { ok: false, problem: SENDERS.notAKey };
  if (key === owner) return { ok: false, problem: SENDERS.isOwner };
  if (key === agent) return { ok: false, problem: SENDERS.isAgent };
  if (others.people.includes(key)) return { ok: false, problem: SENDERS.already };
  if (others.people.length >= MAX_PEOPLE) return { ok: false, problem: SENDERS.full };
  return { ok: true, key };
}

export const withPerson = (owner: string, agent: string, text: string) => (others: Others): Next => {
  const person = personOf(others, owner, agent, text);
  return person.ok ? { ok: true, next: { ...asItStands(others), people: [...others.people, person.key] } } : person;
};
export const withoutPerson = (key: string) => (others: Others): Next => ({ ok: true, next: { ...asItStands(others), people: others.people.filter((k) => k !== key) } });
export const withConnector = (name: string, open: boolean) => (others: Others): Next => ({
  ok: true,
  next: { ...asItStands(others), open: open ? [...new Set([...others.open, name])] : others.open.filter((c) => c !== name) },
});

/** Whether `next` gives anybody more than Megatech holds now: that is what the owner signs for. */
export const gives = (others: Others, next: Wanted): boolean =>
  (next.on && !(others.on || others.paused)) || next.people.some((p) => !others.people.includes(p)) || next.open.some((c) => !others.open.includes(c));

/** A change that gives more, made only over what the owner was shown when they said yes: somebody, or a connector, that came since stops it. */
export const asShown = (shown: Others, make: (others: Others) => Next) => (others: Others): Next =>
  others.people.some((p) => !shown.people.includes(p)) || others.open.some((c) => !shown.open.includes(c)) ? { ok: false, problem: SENDERS.conflict } : make(others);

export const OTHERS_DOMAIN = "megatech-others:v1:";
/** What the owner signs: the whole state asked for, of this agent, made from the state `rev` names, so that no other request can use the signature and none twice. */
export const statement = (agent: string, next: Wanted, rev: number): string => JSON.stringify([agent, next.on, next.people, next.open, rev]);

/**
 * One change of the switch, the people or the connectors: the machine is read again, `make` gives the state asked for from what Megatech holds now, and the whole of it is written over that state and
 * no other. Buzz signs for the owner only when the change gives more. Resolves with the machine as Megatech answers the write.
 */
export async function changeOthers(host: Host, api: Api, token: string, owner: string, pubkey: string, make: (current: Others) => Next): Promise<Machine> {
  const { others } = await getMachine(api, token, pubkey);
  if (others === null) throw new Error(SENDERS.conflict);
  const made = make(others);
  if (!made.ok) throw new Error(made.problem);
  const attestation = gives(others, made.next) ? await ownerTag(host, owner, await digestOf(OTHERS_DOMAIN + statement(pubkey, made.next, others.rev))) : undefined;
  try {
    return await putOthers(api, token, pubkey, { ...made.next, rev: others.rev, ...(attestation === undefined ? {} : { attestation }) });
  } catch (error) {
    if (error instanceof ContentError && error.code === "conflict") throw new Error(SENDERS.conflict);
    if (error instanceof ContentError && error.code === "not_allowed") throw new Error(SENDERS.notNow);
    throw error;
  }
}
