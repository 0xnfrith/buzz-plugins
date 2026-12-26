// A hosted agent made in one browser profile and seen, deleted and stopped in another, as on the owner's second computer, in the real Buzz web
// build. A profile is a browser context: its own storage, so the second one's plugin has no record of the agent, while Buzz lists it from the
// community, which both share (the fixture relay). Megatech's order service is a stand-in in Node (test/web/order-service.mjs), one for both
// profiles. Delete and Stop are Buzz's own buttons. Run with plugins/ghost-protocol/test/run.sh.
//
// Two answers are the test's and not the fixture relay's, which knows neither: after the plugin's removal Buzz looks for the agent in the
// community's catalog, and deletes its record of the agent (a kind 5 naming the record's address). `takeDeletion` gives both.
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { finalizeEvent, generateSecretKey, getPublicKey } from "nostr-tools";
import { test, expect } from "./fixture.mjs";
import { openPage } from "./navigation.mjs";
import { arrange, calls, cleanupFakes, create, dir, fill, form, openForm, shot } from "./ghost-protocol-agents-page.mjs";

const { createOrderService } = await import(pathToFileURL(join(dir, "test/web/order-service.mjs")).href);

test.use({ pluginFixtures: true, productionBroker: true, localAgentActivity: true });
test.describe.configure({ timeout: 180_000 });

const others = [];
test.afterEach(async () => {
  for (const context of others.splice(0)) await context.close();
  await cleanupFakes();
});

const service = () =>
  createOrderService({
    newKey: () => {
      const secret = generateSecretKey();
      return { secret, pubkey: getPublicKey(secret) };
    },
  });
/** Every request staging was sent: none, on a computer that does not use it. */
const toStaging = (orders) => orders.calls.filter((call) => call.split(" ")[1] === "staging");
const store = (page) => page.evaluate(() => localStorage.getItem("megatech.ghost-protocol.content"));
const tickStaging = (page) => page.addInitScript(() => localStorage.setItem("megatech.ghost-protocol.content-stage", "staging"));
const card = (page, name = "Pal") => page.locator('[role="gridcell"][data-agent]').filter({ hasText: name });

/** The relay's yes to Buzz deleting its own record of an agent. Answers the addresses it was asked to delete. */
async function takeDeletion(page) {
  const deleted = [];
  await page.route("**/api/relay/*/publish", (route) => {
    const event = route.request().postDataJSON();
    const address = event?.kind === 5 && event.tags.find(([name]) => name === "a")?.[1];
    if (!address) return route.fallback();
    deleted.push(address);
    return route.fulfill({ json: { accepted: true, event_id: event.id } });
  });
  // And it looks whether the agent is in the community's catalog, to take it out: it is not.
  await page.route("**/api/relay/*/query", (route) => {
    const filters = [route.request().postDataJSON()].flat();
    if (!filters.every((filter) => filter?.kinds?.length === 1 && filter.kinds[0] === 30175 && filter["#d"])) return route.fallback();
    return route.fulfill({ json: [] });
  });
  return deleted;
}

/** The first computer: Buzz with the order service behind it, and a hosted personal agent made there with a claim code. Answers its key. */
async function made(page, app, orders) {
  await orders.expose(page);
  const fake = await arrange(page, app);
  const dialog = await openForm(page);
  await dialog.getByPlaceholder("Name").fill("Pal");
  await form(page).getByRole("radio", { name: /^Personal agent, hosted/ }).check();
  await form(page).getByRole("radio", { name: "I have a claim code" }).check();
  await form(page).getByRole("textbox", { name: "Claim code" }).fill("01234-56789-abcde-fghjk-mnpqr-s");
  await form(page).getByRole("button", { name: "Use this code" }).click();
  await create(page, dialog);
  await expect(card(page)).toContainText("Hosted by Megatech", { timeout: 60_000 });
  expect(calls(fake)).toEqual([]);
  return [...orders.machines.keys()].at(-1);
}

/** The second computer: another profile of the same person, with nothing of the plugin's in its storage. */
async function secondComputer(browser, page, app, orders, { name = "Pal", before = async () => {} } = {}) {
  const context = await browser.newContext();
  others.push(context);
  // As the fixture does for the first: nothing leaves the machine.
  await context.route((url) => url.origin !== app.origin, (route) => route.abort());
  const next = await context.newPage();
  const buzz = await page.evaluate(() => Object.entries(localStorage).filter(([key]) => key.startsWith("buzz-client.") || key.startsWith("buzzodz.plugins.")));
  await next.addInitScript((entries) => {
    for (const [key, value] of entries) if (localStorage.getItem(key) === null) localStorage.setItem(key, value);
  }, buzz);
  await before(next);
  await orders.expose(next);
  const fake = await arrange(next, app);
  // The harness's relay can drop Buzz's first read of the agent list as stale while a new profile connects, and Buzz reads it again on its next
  // start: so the page is loaded again until the list has the agent.
  await expect(async () => {
    if (!(await card(next, name).isVisible())) {
      await next.reload({ waitUntil: "domcontentloaded" });
      await openPage(next, "Agents");
    }
    await expect(card(next, name)).toBeVisible({ timeout: 10_000 });
  }).toPass({ timeout: 60_000 });
  return { page: next, fake };
}

/** Buzz's own Delete, pressed and confirmed. Answers its dialog. */
async function pressDelete(page, name = "Pal") {
  // A press on the card of an open profile closes it, and one just made is open.
  const settings = page.getByRole("tab", { name: "Settings" });
  if (!(await settings.isVisible())) await card(page, name).click();
  await settings.click();
  await page.getByRole("button", { name: "Delete agent" }).click();
  const confirm = page.getByRole("dialog", { name: `Delete ${name}?` });
  await confirm.getByRole("button", { name: "Delete", exact: true }).click();
  return confirm;
}

test("a hosted agent made on one computer says Hosted by Megatech on both, and Delete on the second ends its machine", async ({ page, app, browser }) => {
  const orders = service();
  const agent = await made(page, app, orders);
  await expect(page.getByText("On this computer")).toHaveCount(0);
  await shot(page, "hosted-1-first-computer");

  const second = await secondComputer(browser, page, app, orders);
  await expect(card(second.page)).toContainText("Hosted by Megatech");
  await expect(second.page.getByText("On this computer")).toHaveCount(0);
  // The answer is kept, with the stage that gave it.
  expect(JSON.parse(await store(second.page)).machines[agent]).toMatchObject({ product: "personal", stage: "production" });
  await shot(second.page, "hosted-2-second-computer");

  const deleted = await takeDeletion(second.page);
  await pressDelete(second.page);
  await expect(card(second.page)).toHaveCount(0);
  expect(orders.calls.filter((call) => call.startsWith("DELETE"))).toEqual([`DELETE production /v1/machines/${agent}`]);
  expect(orders.machines.get(agent).state).toBe("removed");
  expect(deleted).toEqual([expect.stringMatching(new RegExp(`^30177:[0-9a-f]{64}:${agent}$`))]);
  expect(JSON.parse(await store(second.page)).machines).toEqual({});
  // No docker command was run for it, on either.
  expect(calls(second.fake)).toEqual([]);
  expect(toStaging(orders)).toEqual([]);
});

test("the owner lets somebody talk to a hosted agent in its tab, opens a connector for them, and turns it off", async ({ page, app }) => {
  const orders = service();
  const agent = await made(page, app, orders);
  const others = () => orders.machines.get(agent).others;
  const tab = page.locator('[data-gp="senders"]');
  // One just made is open; its own tab holds the machine.
  if (!(await tab.isVisible())) {
    const own = page.getByRole("tab", { name: /ghost protocol|content machine/i }).first();
    if (!(await own.isVisible())) await card(page).click();
    await own.click();
  }
  await expect(tab).toContainText("Other people may talk to my agent");
  await expect(tab).toContainText("on your Claude account");
  await expect(tab).not.toContainText("paid tools");
  await shot(page, "hosted-4-others-off");
  await tab.getByRole("button", { name: "Turn on…" }).click();
  expect(others().on).toBe(false);
  await tab.getByRole("button", { name: "Yes, turn it on" }).click();
  await expect(tab).toContainText("You have picked no one yet.");
  const friend = getPublicKey(generateSecretKey());
  await tab.getByRole("textbox").fill(friend);
  await tab.getByRole("button", { name: "Add", exact: true }).click();
  expect(others().people).toEqual([]);
  await tab.getByRole("button", { name: "Yes, add them" }).click();
  await expect(tab.getByRole("button", { name: /^Remove / })).toHaveCount(1);
  await tab.getByRole("button", { name: "Open for them: Google Calendar" }).click();
  await tab.getByRole("button", { name: "Yes, open it" }).click();
  await expect(tab.getByRole("button", { name: "Shut Google Calendar" })).toBeVisible();
  expect(others()).toMatchObject({ on: true, people: [friend], open: ["claude_ai_Google_Calendar"], rev: 3 });
  await shot(page, "hosted-5-others-on");
  await tab.getByRole("button", { name: "Turn off" }).click();
  await expect(tab).toContainText("Your list is kept for the next time:");
  expect(others()).toMatchObject({ on: false, people: [friend], rev: 4 });
  expect(toStaging(orders)).toEqual([]);
});

test.describe("Stop", () => {
  // A channel with a thread in it: the fixture makes the last two messages of Alpha into threads.
  test.use({ threadUnread: true, readState: true, historyCounts: { alpha: 2, beta: 1 } });

  test("Stop on the second computer reaches the order service for the conversation it was pressed in", async ({ page, app, browser }) => {
    const orders = service();
    const agent = await made(page, app, orders);
    const second = await secondComputer(browser, page, app, orders);
    const there = second.page;
    await expect(card(there)).toContainText("Hosted by Megatech");
    // The agent works in a thread: its own signed typing and its report of a running turn, as the relay hands them on. Buzz then offers Stop.
    const root = app.histories.get("primary/alpha").find((row) => row.content.startsWith("Thread root"));
    await openPage(there, "Messages");
    await there.locator('[data-channel-id="alpha"]:visible').first().click();
    const row = there.locator(`[data-channel-timeline] [data-message-id="${root.id}"]`);
    await row.hover();
    await row.getByRole("button", { name: /^View thread:/ }).click();
    const thread = there.getByRole("complementary", { name: "Thread", exact: true });
    await expect(thread.getByRole("textbox", { name: "Reply to thread", exact: true })).toBeVisible();
    const key = orders.secrets.get(agent);
    const works = () => {
      app.observer({ kind: "turn_liveness", seq: 1, timestamp: new Date().toISOString(), channelId: "alpha", sessionId: "S", turnId: "turn", payload: { threadRootEventId: root.id } }, key);
      app.relay.publish("primary", finalizeEvent({ kind: 20002, created_at: Math.floor(Date.now() / 1000), content: "", tags: [["h", "alpha"], ["e", root.id, "", "root"], ["e", root.id, "", "reply"]] }, key));
    };
    const trigger = thread.getByRole("button", { name: /^Activity: / });
    await expect(async () => {
      works();
      await expect(trigger).toBeVisible({ timeout: 1_000 });
    }).toPass({ timeout: 30_000 });
    await trigger.hover();
    const stop = there.getByRole("button", { name: /^Stop / });
    works();
    await expect(stop).toBeVisible();
    await shot(there, "hosted-3-stop");
    await stop.click();
    await expect.poll(() => orders.calls.filter((call) => call.startsWith("POST") && call.endsWith("/interrupt"))).toEqual([`POST production /v1/machines/${agent}/interrupt`]);
    expect(orders.interrupts).toEqual([{ channelId: "alpha", threadRootId: root.id }]);
    await expect(there.getByText(/^Stopping /).first()).toBeVisible();
    await expect(there.getByText("stop its container in Docker")).toHaveCount(0);
  });
});

test("with the order service unreachable, Delete fails and leaves the agent in the list, on both computers", async ({ page, app, browser }) => {
  const orders = service();
  const agent = await made(page, app, orders);
  // Down before the second computer has ever asked: it knows nothing of the agent, and says nothing of where it runs.
  orders.setDown(true);
  const second = await secondComputer(browser, page, app, orders);
  await expect(card(second.page)).toContainText("Megatech");
  await expect(card(second.page)).not.toContainText(/Hosted by|this computer/);
  for (const there of [second.page, page]) {
    const said = [];
    there.on("console", (message) => said.push(message.text()));
    const deleted = await takeDeletion(there);
    const confirm = await pressDelete(there);
    await expect(confirm.getByRole("alert")).toContainText("Pal wasn't deleted");
    // This Buzz puts the plugin's sentence in its log only; from v1.0.22 its dialog says it.
    expect(said.join("\n")).toContain("Could not reach Megatech (content-api.megatech.systems). Check your connection and try again.");
    await confirm.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(card(there)).toHaveCount(1);
    expect(deleted).toEqual([]);
  }
  expect(orders.calls.filter((call) => call.startsWith("DELETE"))).toEqual([]);
  expect(orders.machines.get(agent).state).toBe("running");
  // Production's silence sends nobody to staging.
  expect(toStaging(orders)).toEqual([]);

  // Back again: the same Delete ends it.
  orders.setDown(false);
  await pressDelete(second.page);
  await expect(card(second.page)).toHaveCount(0);
  expect(orders.machines.get(agent).state).toBe("removed");
});

test("with the staging switch on the other stage, Delete ends the machine where it was made, and an agent neither stage knows is not called gone", async ({ page, app, browser }) => {
  const orders = service();
  const agent = await made(page, app, orders);
  const second = await secondComputer(browser, page, app, orders, { before: tickStaging });
  // Staging says it does not know it; production, where it was made, does.
  await expect(card(second.page)).toContainText("Hosted by Megatech");
  expect(orders.calls).toContain(`GET staging /v1/machines/${agent}`);
  expect(JSON.parse(await store(second.page)).machines[agent]).toMatchObject({ stage: "production" });

  // Neither knows it: the card does not say it is here, and Delete refuses and keeps it.
  const lost = await secondComputer(browser, page, app, orders, {
    before: async (next) => {
      await tickStaging(next);
      orders.machines.get(agent).owner = "0".repeat(64);
    },
  });
  await expect(card(lost.page)).toContainText("Not known on this computer");
  const said = [];
  lost.page.on("console", (message) => said.push(message.text()));
  const deleted = await takeDeletion(lost.page);
  const confirm = await pressDelete(lost.page);
  await expect(confirm.getByRole("alert")).toContainText("Pal wasn't deleted");
  expect(said.join("\n")).toContain("so nothing was removed. If it runs in Docker on another computer, delete it there.");
  await confirm.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(card(lost.page)).toHaveCount(1);
  expect(deleted).toEqual([]);
  expect(orders.calls.filter((call) => call.startsWith("DELETE"))).toEqual([]);
  orders.machines.get(agent).owner = await page.evaluate(() => Object.values(JSON.parse(localStorage.getItem("megatech.ghost-protocol.content")).sessions)[0].pubkey);

  await takeDeletion(second.page);
  await pressDelete(second.page);
  await expect(card(second.page)).toHaveCount(0);
  expect(orders.calls.filter((call) => call.startsWith("DELETE"))).toEqual([`DELETE production /v1/machines/${agent}`]);
});

test("an agent in Docker says On this computer where it was made only, and Delete elsewhere leaves it alone", async ({ page, app, browser }) => {
  const orders = service();
  await orders.expose(page);
  const fake = await arrange(page, app);
  const dialog = await openForm(page);
  await fill(dialog);
  await create(page, dialog);
  await expect(card(page, "Maple")).toContainText("On this computer", { timeout: 60_000 });
  // Megatech is asked nothing of an agent this computer runs.
  expect(orders.calls).toEqual([]);

  const second = await secondComputer(browser, page, app, orders, { name: "Maple" });
  await expect(card(second.page, "Maple")).toContainText("Not known on this computer");
  const confirm = await pressDelete(second.page, "Maple");
  await expect(confirm.getByRole("alert")).toContainText("Maple wasn't deleted");
  await expect(card(second.page, "Maple")).toHaveCount(1);
  expect(orders.calls.filter((call) => call.startsWith("DELETE"))).toEqual([]);
  expect(Object.keys(fake.state().volumes)).toEqual(["gp-maple-data"]);
  // Production was asked, on drawing the list and on Delete, and said no both times: staging was sent nothing, not even a sign-in.
  expect(orders.calls.filter((call) => call.startsWith("GET production /v1/machines/")).length).toBeGreaterThan(1);
  expect(toStaging(orders)).toEqual([]);
});
