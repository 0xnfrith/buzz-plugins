import { describe, expect, it } from "vitest";
import { agentNameOf, NAME_MAX, NAME_PROBLEM } from "../../src/content/name";

describe("the agent's name, as the order service takes it", () => {
  it("is a string of 1 to 64 characters, trimmed, on one line", () => {
    expect(NAME_MAX).toBe(64);
    for (const [value, want] of [["ripper-staging-001", "ripper-staging-001"], ["  Nick's Ripper  ", "Nick's Ripper"], ["a", "a"], ["x".repeat(64), "x".repeat(64)], ["🎬".repeat(64), "🎬".repeat(64)], ["two  words", "two  words"], [" Ripper ", "Ripper"]] as const) {
      expect(agentNameOf(value), JSON.stringify(value)).toBe(want);
    }
  });

  it("is refused when it is empty, too long, in more than one line, or has a control character", () => {
    const separators = String.fromCharCode(0x2028, 0x2029);
    for (const value of ["", "   ", "x".repeat(65), "🎬".repeat(65), "a\nb", "a\rb", "a\tb", "a\u0000b", "a\u001fb", "a\u007fb", "a\u0085b", "a\u009fb", `a${separators[0]}b`, `a${separators[1]}b`, "\ud800", "a\udc00b"]) {
      expect(agentNameOf(value), JSON.stringify(value)).toBeNull();
    }
    expect(agentNameOf(7 as unknown as string)).toBeNull();
  });

  it("has a sentence for the owner that names the limit and says the order is kept", () => {
    expect(NAME_PROBLEM).toBe("The agent's name is 1 to 64 characters on one line, with no control characters. Change it and press Create agent again; your order is kept.");
  });
});
