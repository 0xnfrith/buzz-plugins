import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { Machine } from "../../src/content/api";
import { CLAUDE_SIGNED_IN, saysSignedIn } from "../../src/ui/ContentTab";

// The Claude section of a hosted machine's tab: how to sign in, until the machine says that its agent is signed in. What the section shows is pinned from the source, as the
// tab's other sections are (content-senders-tab.test.ts), because nothing here runs the tab.

const folder = join(dirname(fileURLToPath(import.meta.url)), "../..");
const tab = readFileSync(join(folder, "src/ui/ContentTab.tsx"), "utf8");
const count = (text: string, part: string): number => text.split(part).length - 1;

describe("whether a machine says that its agent is signed in", () => {
  const says = (state: Machine["state"], lastStatus: string | null) => saysSignedIn({ state, lastStatus });
  it("a running one that is online or idle does", () => {
    expect(says("running", "online")).toBe(true);
    expect(says("running", "idle")).toBe(true);
  });
  it("busy does not tell, since an agent that waits for its sign-in says it too, and neither does any other word or none", () => {
    for (const word of ["busy", "error", "stopping", "", null]) expect(says("running", word), String(word)).toBe(false);
  });
  it("one that is not running does not, whatever it said last", () => {
    for (const state of ["created", "starting", "removed", "failed"] as const) expect(says(state, "idle"), state).toBe(false);
  });
});

describe("what the section shows", () => {
  it("is the form's note on signing in, and for a signed-in agent one line in its place", () => {
    const section = tab.slice(tab.indexOf('aria-label="Claude"'), tab.indexOf("{media && <Socials"));
    expect(section).toContain("{signedInAgent === pubkey ? CLAUDE_SIGNED_IN : CLAUDE_NOTE}");
    expect(count(tab, "CLAUDE_NOTE}")).toBe(1);
    expect(CLAUDE_SIGNED_IN).toBe("The agent is signed in to Claude.");
  });
  it("starts with the note, and takes the machine's word for this agent alone", () => {
    expect(tab).toContain('const [signedInAgent, setSignedInAgent] = React.useState("");');
    expect(tab).toContain("if (saysSignedIn(next)) setSignedInAgent(pubkey);");
    expect(count(tab, "setSignedInAgent(")).toBe(1);
  });
});
