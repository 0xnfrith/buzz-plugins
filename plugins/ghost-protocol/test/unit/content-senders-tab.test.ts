import { describe, expect, it, vi } from "vitest";
import { SENDERS } from "../../src/content/senders";
import { createContentStore } from "../../src/content/store";
import { withProduct, type Product } from "../../src/gp/config";
import { createContentTab } from "../../src/ui/ContentTab";
import * as cm from "./support/content-host";
import { onScreen } from "./support/on-screen";

// The tab's "Who can give it work", drawn and pressed as the owner does: the switch "Other people may talk to my agent", the people and the connectors, against an order service that keeps what it is sent.

const ALICE = "e".repeat(64);
const BOB = "f".repeat(64);
const CALENDAR = "claude_ai_Google_Calendar";
const off = { on: false, people: [] as string[], open: [] as string[], seen: [CALENDAR], rev: 0, available: true };

/** The tab of a running agent whose machine says `others` (none: an order service from before the switch), over a service that keeps each change. */
async function tabOf(others: object | undefined, { product = "personal", senders = [cm.OWNER] }: { product?: Product; senders?: string[] } = {}) {
  let held: any = others;
  const h = cm.contentHost({ "POST /v1/identity/challenge": cm.json(200, cm.challengeBody()), "POST /v1/identity/verify": cm.json(200, cm.sessionBody()) });
  const request = h.host.request!;
  h.host.request = async function (this: any, input) {
    const path = new URL(input.url).pathname;
    if (path !== `/v1/machines/${cm.AGENT}` && !path.endsWith("/others") && !path.endsWith("/senders")) return request.call(this, input);
    await request.call(this, input); // recorded
    if (input.method === "PUT" && path.endsWith("/others")) {
      const { attestation: _signed, rev, ...next } = JSON.parse(input.body as string);
      if (rev !== held.rev) return { status: 409, headers: {}, body: JSON.stringify({ ok: false, error: "conflict" }) };
      held = { ...held, ...next, rev: rev + 1 };
    }
    if (input.method === "PUT" && path.endsWith("/senders")) senders = JSON.parse(input.body as string).senders;
    return { status: 200, headers: {}, body: JSON.stringify(cm.machineBody("running", { product, senders, ...(held === undefined ? {} : { others: held }) }).valueOf()) };
  };
  const relay = { snapshot: () => ({ status: "ready", origin: cm.COMMUNITY, session: { viewer: cm.OWNER } }) };
  const config = { ...withProduct({ place: "local", selfUpdate: null, claudeWay: "token" }, product), orderId: cm.ORDER };
  const agent = { pubkey: cm.AGENT, name: "Maple", type: "megatech.ghost-protocol/ghost-protocol", config, relay: cm.COMMUNITY, owner: cm.OWNER };
  const tab = onScreen(createContentTab({ host: h.host, relay: relay as never, store: createContentStore(cm.memoryStorage().storage) }), { agent });
  const all = (name: string) => tab.draw().filter((node) => node.props["data-gp"] === name);
  const part = (name: string) => all(name)[0];
  const text = () => part("senders")?.text ?? "";
  const press = (name: string, i = 0) => {
    const node = all(name)[i];
    expect(node, name).toBeDefined();
    expect(node!.props.disabled, `${name} can be pressed`).not.toBe(true);
    node!.props.onClick();
  };
  const see = (check: () => void) => vi.waitFor(check, { timeout: 15_000, interval: 5 });
  const puts = () => h.sent.filter((call) => call.method === "PUT").map((call) => call.body as any);
  await see(() => expect(part("senders")).toBeDefined());
  return { part, all, text, press, see, puts, signed: h.signed, held: () => held, meddle: (next: object) => (held = { ...held, ...next }), close: tab.close };
}

describe("the switch", () => {
  it("is off at first and says what it means; turning it on asks, and is sent, signed, only on yes", async () => {
    const t = await tabOf(off);
    expect(t.text()).toContain("Other people may talk to my agent");
    expect(t.text()).toContain(SENDERS.off);
    for (const words of ["on your Claude account", "It may tell them what it knows from you", "wake", "mention it, in a direct message too", "Your connectors (mail, calendar, files) stay shut"]) expect(t.text()).toContain(words);
    expect(t.part("sender-key"), "nobody is picked before it is on").toBeUndefined();
    t.press("others-on");
    expect(t.part("sender-ask")!.text).toContain("on your Claude account");
    t.press("sender-no");
    expect(t.part("sender-ask")).toBeUndefined();
    expect([t.puts(), t.signed.length]).toEqual([[], 1]); // the one signature is the session's
    t.press("others-on");
    t.press("sender-yes");
    await t.see(() => expect(t.text()).toContain(SENDERS.none));
    expect(t.puts()).toEqual([{ on: true, people: [], open: [], rev: 0, attestation: ["auth", cm.OWNER, "", cm.SIG] }]);
    t.close();
  }, 30_000);
  it("turns off at once, with no question and no signature, and keeps the list", async () => {
    const t = await tabOf({ ...off, on: true, people: [ALICE], rev: 7 });
    t.press("others-off");
    await t.see(() => expect(t.text()).toContain(SENDERS.kept));
    expect(t.puts()).toEqual([{ on: false, people: [ALICE], open: [], rev: 7 }]);
    expect([t.text().includes("eeeeeeee…eeee"), t.part("sender-key"), t.part("others-on") !== undefined]).toEqual([true, undefined, true]);
    t.close();
  }, 30_000);
  it("does not show where it can't be turned on and never was; one on hold says so and why, and can be turned off", async () => {
    const none = await tabOf({ ...off, available: false, reason: "plan" });
    expect(none.text()).toBe(SENDERS.title + SENDERS.hint);
    none.close();
    const held = await tabOf({ ...off, people: [ALICE], available: false, reason: "plan", paused: true });
    expect(held.part("others-state")!.text).toBe(`${SENDERS.paused} ${SENDERS.why.plan}`);
    expect([held.part("sender-key"), held.part("others-on"), held.all("sender-remove").length]).toEqual([undefined, undefined, 1]);
    held.press("others-off");
    await held.see(() => expect(held.puts()).toEqual([{ on: false, people: [ALICE], open: [], rev: 0 }]));
    held.close();
  }, 30_000);
});

describe("the people and the connectors", () => {
  it("does not say that the connectors are shut where the machine is not known to shut them, and says what to do", async () => {
    const on = { ...off, on: true, people: [ALICE], rev: 7 };
    const old = await tabOf({ ...on, available: false, reason: "update" });
    expect(old.text()).toContain(SENDERS.unguarded);
    for (const words of ["may be able to use your connectors", "turn this off", "a few minutes to reach the machine"]) expect(old.text()).toContain(words);
    expect(old.text()).not.toContain("stay shut");
    old.press("others-off");
    await old.see(() => expect(old.text()).toContain(SENDERS.kept));
    expect(old.puts()).toEqual([{ on: false, people: [ALICE], open: [], rev: 7 }]);
    old.close();
    for (const known of [on, { ...on, available: false, reason: "plan" }]) {
      const t = await tabOf(known);
      expect(t.text()).toContain(SENDERS.limits);
      expect(t.text()).not.toContain(SENDERS.unguarded);
      t.close();
    }
  }, 30_000);
  it("names the owner's social accounts among the connectors", async () => {
    const t = await tabOf({ ...off, on: true, people: [ALICE], seen: ["zernio"], rev: 7 });
    expect(t.part("others-connectors")!.text).toContain("your social accounts (Zernio)");
    t.close();
  }, 30_000);
  it("lists everybody the service holds, adds one on yes and takes one off at once", async () => {
    const t = await tabOf({ ...off, on: true, people: [ALICE], rev: 2 });
    t.part("sender-key")!.props.onChange({ target: { value: "Bob" } });
    t.press("sender-add");
    expect(t.text()).toContain(SENDERS.notAKey);
    t.part("sender-key")!.props.onChange({ target: { value: BOB } });
    t.press("sender-add");
    expect(t.part("sender-ask")!.text).toContain("ffffffff…ffff");
    expect(t.puts()).toEqual([]);
    t.press("sender-yes");
    await t.see(() => expect(t.all("sender-remove")).toHaveLength(2));
    await t.see(() => expect(t.part("sender-remove")!.props.disabled).toBe(false));
    t.press("sender-remove");
    await t.see(() => expect(t.all("sender-remove")).toHaveLength(1));
    expect(t.puts().map(({ attestation, ...rest }) => [rest, attestation !== undefined])).toEqual([
      [{ on: true, people: [ALICE, BOB], open: [], rev: 2 }, true],
      [{ on: true, people: [BOB], open: [], rev: 3 }, false],
    ]);
    t.close();
  }, 30_000);
  it("makes a change from what Megatech holds now, not from what the tab showed", async () => {
    const t = await tabOf({ ...off, on: true, people: [ALICE], rev: 2 });
    t.meddle({ people: [ALICE, BOB], rev: 5 }); // the owner told the agent in the meantime
    t.press("sender-remove");
    await t.see(() => expect(t.puts()).toEqual([{ on: true, people: [BOB], open: [], rev: 5 }]));
    t.close();
  }, 30_000);
  it("opens a connector the agent has used on yes, and shuts it at once", async () => {
    const t = await tabOf({ ...off, on: true, people: [ALICE] });
    expect(t.part("others-connectors")!.text).toContain("Google Calendar");
    t.press("connector-open");
    expect(t.part("sender-ask")!.text).toContain("Open Google Calendar for these people?");
    t.press("sender-yes");
    await t.see(() => expect(t.part("connector-shut")?.props.disabled).toBe(false));
    t.press("connector-shut");
    await t.see(() => expect(t.part("connector-open")).toBeDefined());
    expect(t.puts().map((p) => [p.open, p.attestation !== undefined])).toEqual([[[CALENDAR], true], [[], false]]);
    t.close();
  }, 30_000);
});

describe("a yes covers what the owner was shown, and no more", () => {
  it("names the people and the connectors that would hold again, and shows an open connector while it is off", async () => {
    const t = await tabOf({ ...off, people: [ALICE], open: [CALENDAR] });
    expect(t.part("connector-shut"), "it can be shut while it is off").toBeDefined();
    t.press("others-on");
    expect(t.part("sender-ask")!.text).toMatch(/eeeeeeee…eeee.*Google Calendar/);
    t.close();
    const on = await tabOf({ ...off, on: true, open: [CALENDAR] });
    on.part("sender-key")!.props.onChange({ target: { value: BOB } });
    on.press("sender-add");
    expect(on.part("sender-ask")!.text).toContain("Google Calendar");
    on.close();
  }, 30_000);
  it("does not turn on, add or open over somebody or something that came since", async () => {
    const t = await tabOf({ ...off, people: [ALICE], rev: 1 });
    t.press("others-on");
    t.meddle({ people: [ALICE, BOB], rev: 2 });
    t.press("sender-yes");
    await t.see(() => expect(t.text()).toContain(SENDERS.conflict));
    expect(t.puts()).toEqual([]);
    t.close();
  }, 30_000);
});

describe("an order service from before the switch", () => {
  it("lists whoever was added before, each with a Remove, adds nobody, and says that it may lack somebody", async () => {
    const t = await tabOf(undefined, { senders: [cm.OWNER, ALICE], product: "ripper" });
    expect(t.text()).toContain(SENDERS.byWord);
    expect(t.text()).toContain("paid tools");
    expect([t.part("sender-key"), t.part("others-on"), t.all("sender-remove").length]).toEqual([undefined, undefined, 1]);
    t.press("sender-remove");
    await t.see(() => expect(t.part("sender-remove")).toBeUndefined());
    expect(t.puts()).toEqual([{ senders: [cm.OWNER] }]);
    t.close();
    const personal = await tabOf(undefined, { senders: [cm.OWNER, ALICE] });
    expect(personal.text()).not.toContain("paid tools");
    personal.close();
  }, 30_000);
});
