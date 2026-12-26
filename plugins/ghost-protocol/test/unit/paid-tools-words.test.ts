import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { createContentStore } from "../../src/content/store";
import { withProduct, type Product } from "../../src/gp/config";
import { createContentTab } from "../../src/ui/ContentTab";
import * as cm from "./support/content-host";
import { onScreen } from "./support/on-screen";

// The owner of a hosted personal agent lets somebody talk to it. A personal agent has no paid tools (README.md, "The content machine": "A hosted personal agent has none of Ripper's extras"), so nothing
// the tab says or asks speaks of a cost that is not there. A Ripper's owner is told of it, and so is the owner of an agent whose product nobody says.

const FRIEND = "e".repeat(64);

/** The owner opens the tab of a running agent of `product` and goes to add a friend: what "Who can give it work" says, and the question that Add asks. */
async function addInTab(product: Exclude<Product, "content">) {
  const { host, sent } = cm.contentHost({
    "POST /v1/identity/challenge": cm.json(200, cm.challengeBody()),
    "POST /v1/identity/verify": cm.json(200, cm.sessionBody()),
    [`GET /v1/machines/${cm.AGENT}`]: cm.json(200, cm.machineBody("running", { product, others: { on: true, people: [], open: [], seen: [], rev: 3, available: true } })),
  });
  const relay = { snapshot: () => ({ status: "ready", origin: cm.COMMUNITY, session: { viewer: cm.OWNER } }) };
  const config = { ...withProduct({ place: "local", selfUpdate: null, claudeWay: "token" }, product), orderId: cm.ORDER };
  const agent = { pubkey: cm.AGENT, name: "Maple", type: "megatech.ghost-protocol/ghost-protocol", config, relay: cm.COMMUNITY, owner: cm.OWNER };
  const tab = onScreen(createContentTab({ host, relay: relay as never, store: createContentStore(cm.memoryStorage().storage) }), { agent });
  const part = (name: string) => tab.draw().find((node) => node.props["data-gp"] === name);
  try {
    await vi.waitFor(() => expect(part("senders")).toBeDefined(), { timeout: 20_000, interval: 5 });
    const section = part("senders")?.text ?? "";
    const videos = part("videos") !== undefined;
    part("sender-key")?.props.onChange({ target: { value: FRIEND } });
    part("sender-add")?.props.onClick();
    const question = part("sender-ask")?.text ?? "";
    // The question is up, and nothing was changed yet.
    expect(question).toContain("eeeeeeee…eeee");
    expect(sent.filter((call) => call.method === "PUT")).toEqual([]);
    return { section, question, videos };
  } finally {
    tab.close();
  }
}

describe("adding a person who can give a hosted agent work", () => {
  it("warns a Ripper's owner of the paid tools, which a Ripper has", async () => {
    const { section, question, videos } = await addInTab("ripper");
    expect(videos).toBe(true);
    expect(section).toContain("paid tools (video, voice and research tools)");
    expect(question).toContain("paid tools");
  }, 60_000);

  it("does not warn a personal agent's owner of paid tools, which a personal agent does not have", async () => {
    const readme = readFileSync(new URL("../../README.md", import.meta.url), "utf8");
    expect(readme).toContain("A hosted personal agent has none of Ripper's extras: no social accounts, no media and no ads tools.");
    const { section, question, videos } = await addInTab("personal");
    expect(videos).toBe(false);
    expect(section).toContain("Who can give it work");
    expect.soft(section, "the owner of a personal agent, which has no paid tools, reads in its tab").not.toMatch(/paid tools|video, voice/);
    expect.soft(question, "and is asked, before a person is added").not.toMatch(/paid tools|video, voice/);
  }, 60_000);
});
