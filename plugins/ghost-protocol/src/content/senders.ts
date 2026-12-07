// Who may give a hosted machine work (the machine's "allowed senders"): the owner, always first, and up to seven more keys the owner adds. The order service holds the list
// (`PUT /v1/machines/{pubkey}/senders`, the owner's session only, the whole list each time) and the machine takes a changed list at its next pull of its config, with no restart.
// An allowed sender can spend the machine's month of paid tools, so adding one is asked first. This file is the rules of the list and the words the tab says; the tab calls them.

import { getMachine, putSenders, type Api, type Machine } from "./api";

/** The owner and seven more: the most the order service takes. */
export const MAX_SENDERS = 8;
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

export const SENDERS = {
  title: "Who can give it work",
  hint: "The machine does work for you, and for the keys you add here, and for no one else. Someone you add can also spend the machine's month of paid tools (video, voice and research tools). A change reaches the machine within a few minutes.",
  owner: "You (the owner)",
  none: "Only you, for now.",
  label: "A person's or agent's public key",
  placeholder: "npub1… or 64 hex characters",
  add: "Add",
  remove: "Remove",
  confirmAdd: (short: string) => `Let ${short} give this machine work? They will also be able to spend its month of paid tools.`,
  yes: "Yes, add it",
  no: "No",
  working: "Saving…",
  notAKey: "That is not a public key. Paste an npub1… or 64 hex characters.",
  isOwner: "That is your own key: you already come first and can not be removed.",
  already: "That key is in the list already.",
  full: `The list holds the owner and ${MAX_SENDERS - 1} more at most. Remove one first.`,
  notThere: "That key is not in the list.",
  ownerStays: "The owner stays first and can not be removed.",
  changed: "Megatech's list changed in the meantime and no longer has you first. Look again.",
} as const;

/** A key as the tab shows it: its first eight and last four characters. */
export const short = (key: string): string => `${key.slice(0, 8)}…${key.slice(-4)}`;

/** The list with `text`'s key added after the others, or why not. `current` is what Megatech holds now, and its first key is the owner. */
export function withSender(current: readonly string[], owner: string, text: string): Change {
  const key = keyOf(text);
  if (key === null) return { ok: false, problem: SENDERS.notAKey };
  if (current[0] !== owner) return { ok: false, problem: SENDERS.changed };
  if (key === owner) return { ok: false, problem: SENDERS.isOwner };
  if (current.includes(key)) return { ok: false, problem: SENDERS.already };
  if (current.length >= MAX_SENDERS) return { ok: false, problem: SENDERS.full };
  return { ok: true, senders: [...current, key] };
}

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
