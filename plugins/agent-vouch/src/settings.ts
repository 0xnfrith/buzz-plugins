// The plugin's two settings, kept in this browser alone (Buzz gives a plugin no storage of its own yet): the key whose requests it shows, and the channel it reads them from.
import { KEY } from "./vouch";

export const STORE_KEY = "agent-vouch.v1";
export const CHANNEL = /^[A-Za-z0-9_-]{1,128}$/;
export type Settings = Readonly<{ trusted: string; channel: string }>;

type Store = Pick<Storage, "getItem" | "setItem">;
const store = (): Store | null => {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
};

/** Why a pair of settings is refused, or null. */
export function settingsProblem(s: Partial<Settings>): string | null {
  if (typeof s.trusted !== "string" || !KEY.test(s.trusted)) return "The requester's key is 64 lowercase hex characters.";
  if (typeof s.channel !== "string" || !CHANNEL.test(s.channel)) return "The channel is its id: letters, digits, - and _.";
  return null;
}

export function readSettings(from: Store | null = store()): Settings | null {
  try {
    const v = JSON.parse(from?.getItem(STORE_KEY) ?? "null") as Partial<Settings> | null;
    return v !== null && settingsProblem(v) === null ? { trusted: v.trusted!, channel: v.channel! } : null;
  } catch {
    return null;
  }
}

export function writeSettings(s: Settings, to: Store | null = store()): string | null {
  const problem = settingsProblem(s);
  if (problem !== null) return problem;
  try {
    to?.setItem(STORE_KEY, JSON.stringify({ trusted: s.trusted, channel: s.channel }));
    return to === null ? "This browser keeps no settings." : null;
  } catch {
    return "This browser keeps no settings.";
  }
}
