import { describe, expect, it } from "vitest";
import { readSettings, STORE_KEY, writeSettings } from "../../src/settings";

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
};
const KEY = "c".repeat(64);

describe("the settings", () => {
  it("keep a key and a channel id, and read back only a pair that holds", () => {
    const s = memory();
    expect(readSettings(s)).toBe(null);
    expect(writeSettings({ trusted: KEY, channel: "alpha" }, s)).toBe(null);
    expect(readSettings(s)).toEqual({ trusted: KEY, channel: "alpha" });
    expect(JSON.parse(s.m.get(STORE_KEY)!)).toEqual({ trusted: KEY, channel: "alpha" });
  });

  it("refuse a key that is not one and a channel that is not an id, writing nothing", () => {
    const s = memory();
    expect(writeSettings({ trusted: "C".repeat(64), channel: "alpha" }, s)).toBe("The requester's key is 64 lowercase hex characters.");
    expect(writeSettings({ trusted: KEY, channel: "a b" }, s)).toBe("The channel is its id: letters, digits, - and _.");
    expect(s.m.size).toBe(0);
    s.setItem(STORE_KEY, "not json");
    expect(readSettings(s)).toBe(null);
  });

  it("say so when the browser keeps nothing", () => {
    expect(writeSettings({ trusted: KEY, channel: "alpha" }, { getItem: () => null, setItem: () => { throw new Error("full"); } })).toBe("This browser keeps no settings.");
  });
});
