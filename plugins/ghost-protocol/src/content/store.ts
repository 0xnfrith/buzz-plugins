// What the content machine keeps on this computer, in browser storage next to the personal agents' book (src/gp/book.ts): the session
// with Megatech's order service (per community and owner; it lasts two hours and only reads and acts for that owner's key), the purchase
// in progress (the code and the order id the person pasted), and which agents are content machines, with their community. None of it is
// a key: the agent's secret key never leaves Megatech, and Buzz holds the owner's.
import type { Product } from "../gp/config";
import type { Session } from "./api";
import type { Stage } from "./stage";

const KEY = "megatech.ghost-protocol.content";

type Storage = Pick<globalThis.Storage, "getItem" | "setItem">;

export type Purchase = Readonly<{
  /** The code the buy link carries; the website spends it on the order. Good until `codeExpiresAt` (five minutes). */
  code?: string;
  codeExpiresAt?: number;
  /** The order the person pasted back, once they have. */
  orderId?: string;
  /** The product the form was on when they pasted it. Absent is the content machine, as every order pasted before this field was. */
  product?: "ripper" | "personal";
  /** A claim code someone bought for this owner (a hosted personal agent), as typed and read by `claimCodeOf`. It is a one-time code, kept on this computer until `provision` redeems it, and never in the config. */
  claimCode?: string;
}>;

/** A claim code as the person typed it, read the way Megatech reads it: groups and spaces out, any case, I and L as 1, O as 0, and 26 characters of Crockford's base32. Undefined for anything else. */
export function claimCodeOf(text: string): string | undefined {
  if (text.length > 64) return undefined;
  const code = text.replace(/[\s-]/g, "").toUpperCase().replace(/[IL]/g, "1").replace(/O/g, "0");
  return /^[0-9A-HJKMNP-TV-Z]{26}$/.test(code) ? code : undefined;
}

/** `product` is the hosted machine it is (absent on the ones made before it was kept): the agent's tab shows a personal agent only what is its own.
 * `stage` is where the machine was made, and so where it is asked for, whatever the staging switch says now (absent on the ones made before it was kept). */
export type MachineEntry = Readonly<{ community: string; orderId: string; product?: Product; stage?: Stage }>;

type Data = {
  sessions: Record<string, Session>;
  purchases: Record<string, Purchase>;
  machines: Record<string, MachineEntry>;
};

export type ContentStore = Readonly<{
  session(scope: string): Session | undefined;
  setSession(scope: string, session: Session): void;
  clearSession(scope: string): void;
  purchase(scope: string): Purchase | undefined;
  setPurchase(scope: string, purchase: Purchase): void;
  clearPurchase(scope: string): void;
  machine(pubkey: string): MachineEntry | undefined;
  /** Every hosted machine this computer knows (it made it, or Megatech said it is the owner's), by its agent's public key. */
  machines(): Readonly<Record<string, MachineEntry>>;
  setMachine(pubkey: string, entry: MachineEntry): void;
  deleteMachine(pubkey: string): void;
  /** Calls `listener` after every change made through this store. */
  subscribe(listener: () => void): () => void;
  /** A number that changes with every change, for `useSyncExternalStore`. */
  version(): number;
}>;

/** The key a session and a purchase are kept under: one per community and owner. */
export const scopeOf = (community: string, owner: string): string => `${community}|${owner}`;

const HEX32 = /^[0-9a-f]{32}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const record = (value: unknown): Record<string, unknown> => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

/** Reads what is stored, dropping anything not of the right shape. */
function parse(text: string | null): Data {
  let raw: Record<string, unknown> = {};
  try {
    raw = record(JSON.parse(text ?? "{}"));
  } catch {
    raw = {};
  }
  const sessions: Record<string, Session> = {};
  for (const [scope, value] of Object.entries(record(raw.sessions))) {
    const v = record(value);
    if (typeof v.token === "string" && HEX32.test(v.token) && typeof v.pubkey === "string" && HEX64.test(v.pubkey) && typeof v.expiresAt === "number") sessions[scope] = { token: v.token, pubkey: v.pubkey, expiresAt: v.expiresAt };
  }
  const purchases: Record<string, Purchase> = {};
  for (const [scope, value] of Object.entries(record(raw.purchases))) {
    const v = record(value);
    const code = typeof v.code === "string" && HEX32.test(v.code) && typeof v.codeExpiresAt === "number" ? { code: v.code, codeExpiresAt: v.codeExpiresAt } : {};
    const order = typeof v.orderId === "string" && UUID.test(v.orderId) ? { orderId: v.orderId, ...(v.product === "ripper" || v.product === "personal" ? { product: v.product } : {}) } : {};
    const claim = typeof v.claimCode === "string" && claimCodeOf(v.claimCode) === v.claimCode ? { claimCode: v.claimCode } : {};
    if ("code" in code || "orderId" in order || "claimCode" in claim) purchases[scope] = { ...code, ...order, ...claim };
  }
  const machines: Record<string, MachineEntry> = {};
  for (const [pubkey, value] of Object.entries(record(raw.machines))) {
    const v = record(value);
    if (HEX64.test(pubkey) && typeof v.community === "string" && typeof v.orderId === "string") machines[pubkey] = { community: v.community, orderId: v.orderId, ...(v.product === "ripper" || v.product === "personal" || v.product === "content" ? { product: v.product } : {}), ...(v.stage === "production" || v.stage === "staging" ? { stage: v.stage } : {}) };
  }
  return { sessions, purchases, machines };
}

export function createContentStore(storage: () => Storage | undefined = defaultStorage): ContentStore {
  const listeners = new Set<() => void>();
  let version = 0;
  const read = (): Data => {
    try {
      return parse(storage()?.getItem(KEY) ?? null);
    } catch {
      return parse(null);
    }
  };
  const write = (change: (data: Data) => void) => {
    const data = read();
    change(data);
    try {
      storage()?.setItem(KEY, JSON.stringify(data));
    } catch {
      // Storage is full or blocked: nothing is kept, and the next step asks again.
    }
    version += 1;
    for (const listener of [...listeners]) listener();
  };
  return {
    session: (scope) => read().sessions[scope],
    setSession: (scope, session) => write((data) => void (data.sessions[scope] = session)),
    clearSession: (scope) => write((data) => void delete data.sessions[scope]),
    purchase: (scope) => read().purchases[scope],
    setPurchase: (scope, purchase) => write((data) => void (data.purchases[scope] = purchase)),
    clearPurchase: (scope) => write((data) => void delete data.purchases[scope]),
    machine: (pubkey) => read().machines[pubkey],
    machines: () => read().machines,
    setMachine: (pubkey, entry) => write((data) => void (data.machines[pubkey] = entry)),
    deleteMachine: (pubkey) => write((data) => void delete data.machines[pubkey]),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    version: () => version,
  };
}

function defaultStorage(): Storage | undefined {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage;
  } catch {
    return undefined;
  }
}
