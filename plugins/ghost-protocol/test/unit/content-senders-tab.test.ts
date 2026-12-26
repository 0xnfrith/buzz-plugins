import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { SENDERS } from "../../src/content/senders";

// The tab's "Who can give it work", pinned from the source as the Cancel tab's wiring is (content-cancel.test.ts), because nothing here runs the tab: it has no way to add
// anybody, it lists whoever the owner added before, each with a Remove that removes, and it shows for the machines it is for.

const folder = join(dirname(fileURLToPath(import.meta.url)), "../..");
const tab = readFileSync(join(folder, "src/ui/ContentTab.tsx"), "utf8");
const section = tab.slice(tab.indexOf("function Senders("), tab.indexOf("function Socials("));
const count = (text: string, part: string): number => text.split(part).length - 1;

describe("who can give the machine work", () => {
  it("has no field and one button, Remove: nobody can be added", () => {
    expect(section.length).toBeGreaterThan(500);
    expect(section).not.toContain("<input");
    expect(count(section, "<button")).toBe(1);
    expect(section).toContain('data-gp="sender-remove"');
    expect(Object.keys(SENDERS)).not.toContain("add");
  });
  it("says it is the owner and their own agents, and lists only the other keys, when there are any", () => {
    expect(SENDERS.hint).toBe("The machine does work for you and for your own other agents, and for no one else.");
    expect(section).toContain("{SENDERS.hint}");
    expect(section).toContain("const others = senders.filter((key) => key !== owner);");
    expect(section).toContain("{others.length > 0 && (");
    expect(count(section, "others.map(")).toBe(1);
    expect(section).not.toContain("senders.map(");
  });
  it("Remove removes that key from the list Megatech holds, waits while a change is under way, and shows the answer or the refusal", () => {
    expect(section).toContain("onClick={() => remove(key)}");
    expect(section).toContain("changeSenders(api, token, pubkey, (current) => withoutSender(current, owner, key))");
    expect(count(section, "changeSenders(")).toBe(1);
    expect(section).toContain("disabled={busy}");
    expect(section).toContain(".then(onMachine)");
    expect(section).toContain("setProblem(messageOf(error))");
    expect(section).toContain('<p className="gp-hint gp-problem" role="alert">');
  });
  it("shows for a machine that is starting or running, that has a list, with an owner signed in, and in no other state", () => {
    expect(tab).toContain('{(machine?.state === "starting" || machine?.state === "running") && machine.senders.length > 0 && viewer !== undefined && (');
    expect(count(tab, "<Senders ")).toBe(1);
  });
});
