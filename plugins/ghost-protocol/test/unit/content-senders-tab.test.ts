import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { MAX_SENDERS } from "../../src/content/senders";

// The tab's "Who can give it work", pinned from the source as the Cancel tab's wiring is (content-cancel.test.ts), because nothing here runs the tab: the owner is listed
// first and can not be taken out, Remove removes and Add only asks, nothing is sent until the owner says yes to the question, and the section shows for the machines it is for.

const folder = join(dirname(fileURLToPath(import.meta.url)), "../..");
const tab = readFileSync(join(folder, "src/ui/ContentTab.tsx"), "utf8");
const section = tab.slice(tab.indexOf("function Senders("), tab.indexOf("function Socials("));
const count = (text: string, part: string): number => text.split(part).length - 1;
const after = (text: string, marker: string, length: number): string => text.slice(text.indexOf(marker), text.indexOf(marker) + length);

describe("the list the tab shows", () => {
  it("the cap is eight, the owner and seven more, which is what the order service takes", () => {
    expect(MAX_SENDERS).toBe(8);
  });
  it("has the owner first as a line of its own, and lists only the other keys, each with a Remove", () => {
    expect(section.length).toBeGreaterThan(500);
    expect(section).toContain("const others = senders.filter((key) => key !== owner);");
    expect(section).toContain("<li>{SENDERS.owner}</li>");
    expect(count(section, "others.map(")).toBe(1);
    expect(section).not.toContain("senders.map(");
    expect(count(section, 'data-gp="sender-remove"')).toBe(1);
    expect(section.indexOf("<li>{SENDERS.owner}</li>")).toBeLessThan(section.indexOf("others.map("));
  });
  it("shows for a machine that is starting or running, that has a list, with an owner signed in, and in no other state", () => {
    expect(tab).toContain('{(machine?.state === "starting" || machine?.state === "running") && machine.senders.length > 0 && viewer !== undefined && (');
    expect(tab).toContain("<Senders call={call} pubkey={pubkey} owner={viewer} senders={machine.senders} onMachine={setMachine} />");
    expect(count(tab, "<Senders ")).toBe(1);
  });
});

describe("what each control does", () => {
  it("Remove removes: it makes a removal of that key from the list Megatech holds, and is never an add", () => {
    const remove = after(section, 'data-gp="sender-remove"', 330);
    expect(remove).toContain("onClick={() => change((current) => withoutSender(current, owner, key))}");
    expect(remove).not.toContain("withSender(");
    expect(count(section, "withoutSender(")).toBe(1);
  });
  it("Add only asks: it checks the key and puts the question up, and sends nothing", () => {
    const add = after(section, 'data-gp="sender-add"', 260);
    expect(add).toContain("onClick={ask}");
    const ask = section.slice(section.indexOf("const ask = () => {"), section.indexOf("const others"));
    expect(ask).toContain("withSender(senders, owner, draft)");
    expect(ask).toContain("setAsking(");
    expect(ask).not.toContain("change(");
    expect(ask).not.toContain("changeSenders(");
    expect(count(section, "onClick={ask}")).toBe(1);
  });
  it("sends nothing until the owner says yes to the question: the one add is the yes button's, and the question is up in place of the key field", () => {
    expect(count(section, "withSender(")).toBe(2);
    const yes = after(section, 'data-gp="sender-yes"', 300);
    expect(yes).toContain("onClick={() => change((current) => withSender(current, owner, asking))}");
    expect(count(section, "change((current) =>")).toBe(2);
    expect(count(section, "changeSenders(")).toBe(1);
    expect(section.slice(section.indexOf("const change = "), section.indexOf("const ask = "))).toContain("call((token, api) => changeSenders(api, token, pubkey, make))");
    expect(section).toContain('asking === "" ? (');
    expect(section).toContain("{SENDERS.confirmAdd(short(asking))}");
    expect(count(section, 'data-gp="sender-ask"')).toBe(1);
    expect(after(section, 'data-gp="sender-no"', 200)).toContain('onClick={() => setAsking("")}');
  });
  it("holds Add until a key was typed, and every control waits while a change is under way", () => {
    expect(section).toContain('disabled={busy || draft.trim() === ""}');
    expect(count(section, "disabled={busy}")).toBe(4);
  });
  it("puts what Megatech answers in the tab, and a refusal where the owner can read it", () => {
    expect(section).toContain("onMachine(machine);");
    expect(section).toContain("setProblem(messageOf(error))");
    expect(section).toContain('<p className="gp-hint gp-problem" role="alert">');
  });
});
