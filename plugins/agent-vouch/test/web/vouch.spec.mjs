// Drives the Agent vouch plugin in the real Buzz web build (headless Chromium), with a made-up user whose key really signs behind `ctx.host.prepareRemoteAgentAuthorization` and the channel's messages behind the session.
// Run with plugins/agent-vouch/test/run.sh.
import { createHash, randomBytes } from "node:crypto";
import { join } from "node:path";
import { mkdirSync } from "node:fs";
import { test, expect } from "./fixture.mjs";
import { openPage, openSettings, selectSettingsSection } from "./navigation.mjs";

const { schnorr } = await import(join(process.env.VOUCH_PLUGIN_DIR, "node_modules/@noble/curves/secp256k1.js"));
const SHOTS = process.env.SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const shot = (page, name) => SHOTS && page.screenshot({ path: join(SHOTS, `${name}.png`) });
test.use({ pluginFixtures: true });
test.describe.configure({ timeout: 120_000 });

const hex = (b) => Buffer.from(b).toString("hex");
const digest = (agent) => createHash("sha256").update(`nostr:agent-auth:${agent}:`).digest();
const key = () => {
  const sk = randomBytes(32);
  return { sk, pub: hex(schnorr.getPublicKey(sk)) };
};

async function arrange(page, { app, settings = true } = {}) {
  page.setDefaultTimeout(30_000);
  const user = key();
  const trusted = key().pub;
  const agent = key().pub;
  const sent = [];
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  const request = { id: "a".repeat(64), pubkey: trusted, created_at: 100, kind: 9, content: `Vouch: one agent waits.\nagent builder-7 ${agent}\nTap Vouch.`, tags: [["h", "alpha"]] };
  await page.exposeFunction("__vouchAuthorize", (a) => ["auth", user.pub, "", hex(schnorr.sign(digest(a), user.sk))]);
  await page.exposeFunction("__vouchRead", (filters) => (filters[0]?.["#e"] ? sent.map((m, i) => ({ id: `v${i}`, pubkey: user.pub, created_at: 200, ...m })) : [request]));
  await page.exposeFunction("__vouchSend", (input) => void sent.push(input));
  await page.addInitScript(([viewer]) => void (window.__vouchViewer = viewer), [user.pub]);
  if (settings)
    await page.addInitScript(([trusted]) => {
      if (sessionStorage.getItem("__vouch-seeded")) return;
      sessionStorage.setItem("__vouch-seeded", "1");
      localStorage.setItem("agent-vouch.v1", JSON.stringify({ trusted, channel: "alpha" }));
    }, [trusted]);
  await page.goto(app.origin);
  return { user, trusted, agent, sent, errors, request };
}

test("a request is listed, and a vouch is signed by the user on a confirm and replied in its thread", async ({ page, app }) => {
  const w = await arrange(page, { app });
  await openPage(page, "Agent vouch");
  const row = page.locator(`[data-agent="${w.agent}"]`);
  await expect(row).toContainText("builder-7");
  await shot(page, "1-request");
  await row.getByRole("button", { name: "Vouch" }).click();
  await expect(row).toContainText("Sign your owner attestation for this key");
  expect(w.sent).toEqual([]);
  await shot(page, "2-confirm");
  await row.getByRole("button", { name: "Confirm" }).click();
  await expect(row).toContainText("Vouched");
  await shot(page, "3-vouched");
  expect(w.sent.length).toBe(1);
  const [m] = w.sent;
  expect(m.kind).toBe(9);
  expect(m.tags.slice(0, 2)).toEqual([["h", "alpha"], ["e", w.request.id, "", "reply"]]);
  const [name, agent, owner, sig] = m.tags[2];
  expect([name, agent, owner]).toEqual(["vouch", w.agent, w.user.pub]);
  expect(schnorr.verify(Buffer.from(sig, "hex"), digest(w.agent), Buffer.from(w.user.pub, "hex"))).toBe(true);
  expect(m.tags.some((t) => t[0] === "auth")).toBe(false);
  expect(w.errors).toEqual([]);
});

test("Cancel sends nothing", async ({ page, app }) => {
  const w = await arrange(page, { app });
  await openPage(page, "Agent vouch");
  const row = page.locator(`[data-agent="${w.agent}"]`);
  await row.getByRole("button", { name: "Vouch" }).click();
  await row.getByRole("button", { name: "Cancel" }).click();
  await expect(row.getByRole("button", { name: "Vouch" })).toBeVisible();
  expect(w.sent).toEqual([]);
});

test("with no settings, the page says where to set them", async ({ page, app }) => {
  await arrange(page, { app, settings: false });
  await openPage(page, "Agent vouch");
  await expect(page.getByText("Set the requester's key and the channel")).toBeVisible();
});

test("the Settings card keeps a key and a channel, and refuses ones that are not", async ({ page, app }) => {
  await arrange(page, { app, settings: false });
  await openSettings(page);
  await selectSettingsSection(page, "Agent vouch");
  const inputs = page.locator(".av-input");
  await inputs.nth(0).fill("not a key");
  await inputs.nth(1).fill("alpha");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("region", { name: "Agent vouch" }).getByRole("status")).toHaveText("The requester's key is 64 lowercase hex characters.");
  await inputs.nth(0).fill("c".repeat(64));
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("region", { name: "Agent vouch" }).getByRole("status")).toHaveText("Saved.");
  await shot(page, "4-settings");
});
