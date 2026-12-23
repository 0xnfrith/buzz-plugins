// Megatech UI in Buzz's own web build: the number on unread direct messages, the switches, and parts that fail. Every name and message is
// made up. The same spec runs at the two commits the workflow names; what only the newer Buzz has is skipped at the older one, by name.
// The fixture fails a test on any console error, page error or request it does not expect.
import { generateSecretKey, getPublicKey, finalizeEvent } from "nostr-tools";
import { test, expect } from "./fixture.mjs";
import { open } from "./timeline.mjs";
import * as nav from "./navigation.mjs";
import { setPluginEnabled } from "./plugin-settings.mjs";

const LABEL = "Number on unread direct messages";
const HOST_DOTS = "[data-channel-priority],[data-channel-activity],[data-channel-needs-you]";

test.use({ pluginFixtures: true, productionBroker: true, readState: true, dmLabels: true, historyCounts: { alpha: 1, beta: 3 } });

const section = (page, name = "dms") => page.locator(`[data-sidebar-section="${name}"]`);
const button = (page, id) => section(page).locator(`button[data-channel-id="${id}"]`);
const row = (page, id) => page.locator(`.megatech-ui-dm:has(button[data-channel-id="${id}"])`);
const badge = (page, id) => row(page, id).locator(".megatech-ui-dm__count > *");
const write = (app, id, text, live = false) => app.append("primary", id, text, live, false);

/** What a person sees at the end of a row: the number, and whether Buzz's dot shows. */
const seen = (page, id) =>
  button(page, id).evaluate((element, dots) => {
    const wrapper = element.closest(".megatech-ui-dm");
    const visible = (node) => node.checkVisibility({ opacityProperty: true }) && node.getBoundingClientRect().width > 0;
    const count = [...(wrapper?.querySelectorAll(".megatech-ui-dm__count") ?? [])].find(visible);
    return { number: count ? count.textContent : null, dot: [...element.querySelectorAll(dots)].some(visible) };
  }, HOST_DOTS);
const expectSeen = (page, id, value) => expect.poll(() => seen(page, id)).toEqual(value);

/** The sidebar as HTML, without the ids React and the menus make up anew each time a row is made. */
const html = (page, name) =>
  section(page, name).evaluate((element) => {
    const copy = element.cloneNode(true);
    for (const node of [copy, ...copy.querySelectorAll("*")])
      for (const { name: attribute } of [...node.attributes]) if (/^(id|aria-describedby|aria-labelledby|aria-controls|style)$/.test(attribute)) node.removeAttribute(attribute);
    return copy.outerHTML;
  });
const leftovers = (page) =>
  page.evaluate(() => document.querySelectorAll('[class*="megatech-ui"],[data-megatech-ui],[data-megatech-ui-waiting],[style*="megatech-ui"]').length + [...document.styleSheets].filter((sheet) => [...sheet.cssRules].some((rule) => rule.cssText.includes("megatech-ui"))).length);

async function openCard(page) {
  await nav.openSettings(page);
  await nav.settingsSections(page).getByRole("button", { name: "Megatech UI", exact: true }).click();
  const card = nav.settingsDialog(page).getByRole("region", { name: "Megatech UI", exact: true });
  await expect(card).toBeVisible();
  return card;
}
async function flip(page, on, label = LABEL) {
  const card = await openCard(page);
  const control = card.getByRole("switch", { name: label });
  await expect(control).toBeChecked({ checked: !on });
  await control.click();
  await expect(control).toBeChecked({ checked: on });
  await nav.closeSettings(page);
}
async function setPlugin(page, on) {
  await nav.openSettings(page);
  await nav.selectSettingsSection(page, "Manage plugins");
  await setPluginEnabled(page, "Megatech UI", on);
  await nav.closeSettings(page);
}
async function menu(page, id, name) {
  await button(page, id).click({ button: "right" });
  await page.getByRole("menuitem", { name, exact: true }).click();
  await expect(page.getByRole("menu")).toHaveCount(0);
}
const luminance = ([r, g, b]) => [r, g, b].map((v) => (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
/** The contrast of a badge's number on its ground, from the colours the browser computes, drawn to a canvas so that any notation counts. */
async function contrast(locator) {
  const [ink, ground] = await locator.evaluate((element) => {
    const css = getComputedStyle(element);
    const paint = (color) => {
      const context = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d");
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      return [...context.getImageData(0, 0, 1, 1).data];
    };
    return [paint(css.color), paint(css.backgroundColor)];
  });
  expect(ink[3], "the ink is solid").toBe(255);
  expect(ground[3], "the ground is solid").toBe(255);
  const [a, b] = [luminance(ink), luminance(ground)];
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

test("two unread messages show a 2, a third makes it a 3, and opening the conversation takes the number away", async ({ page, app }) => {
  write(app, "dm-peer", "one");
  write(app, "dm-peer", "two");
  await open(page, app);
  await expectSeen(page, "dm-peer", { number: "2", dot: false });
  await expectSeen(page, "dm-group", { number: null, dot: false }); // no message in it: Buzz knows no count, and there is no 0

  // Live, while the row has the focus: the row is not made anew.
  await button(page, "dm-peer").focus();
  await button(page, "dm-peer").evaluate((element) => { element.dataset.same = "yes"; });
  await expect.poll(() => app.relay.hasRoute("primary", "dm-peer")).toBe(true);
  write(app, "dm-peer", "three", true);
  await expectSeen(page, "dm-peer", { number: "3", dot: false });
  await expect(button(page, "dm-peer")).toBeFocused();
  await expect(button(page, "dm-peer")).toHaveAttribute("data-same", "yes");

  // A screen reader hears the number once: Buzz's row says it, and the badge is hidden from it.
  await expect(row(page, "dm-peer").locator(".megatech-ui-dm__count")).toHaveAttribute("aria-hidden", "true");
  await expect(button(page, "dm-peer").locator("[data-channel-unread]")).toHaveAttribute("aria-label", /^3 /);

  await button(page, "dm-peer").click(); // through the badge's side of the row as well as the name's
  await expect(button(page, "dm-peer")).toHaveAttribute("aria-current", "page");
  await expectSeen(page, "dm-peer", { number: null, dot: false });
  await expect(button(page, "dm-peer")).toHaveAttribute("data-same", "yes"); // nor is it made anew when the number goes
});

test("a click on the number opens the conversation, and it stays without one", async ({ page, app }) => {
  write(app, "dm-peer", "one");
  await open(page, app);
  await expectSeen(page, "dm-peer", { number: "1", dot: false });
  const box = await badge(page, "dm-peer").boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(button(page, "dm-peer")).toHaveAttribute("aria-current", "page");
  await expectSeen(page, "dm-peer", { number: null, dot: false });
  await page.locator('button[data-channel-id="alpha"]').click();
  await expect(button(page, "dm-peer")).not.toHaveAttribute("aria-current", "page");
  await expectSeen(page, "dm-peer", { number: null, dot: false });
});

test("the rows of channels are exactly Buzz's, and so is every row with the switch off and with the plugin off", async ({ page, app }, info) => {
  write(app, "dm-peer", "one");
  write(app, "dm-group", "two");
  await open(page, app);
  await expectSeen(page, "dm-peer", { number: "1", dot: false });
  await expect(section(page, "channels").locator('button[data-channel-id="beta"] [data-channel-unread]')).toBeAttached(); // an unread channel
  await expect(section(page, "channels").locator(".megatech-ui-dm")).toHaveCount(0);
  // The other person's presence is part of the row and arrives by itself, late on a busy machine: not between two readings.
  await expect(button(page, "dm-peer").locator('[data-status="online"]')).toBeAttached({ timeout: 20_000 });
  const channelsOn = await html(page, "channels");

  await flip(page, false);
  await expectSeen(page, "dm-peer", { number: null, dot: true });
  expect(await leftovers(page), "the switch leaves nothing").toBe(0);
  const switchedOff = { channels: await html(page, "channels"), dms: await html(page, "dms") };

  await setPlugin(page, false);
  await expect(section(page)).toBeVisible();
  expect(await leftovers(page), "the plugin leaves nothing").toBe(0);
  const pluginOff = { channels: await html(page, "channels"), dms: await html(page, "dms") };
  expect(switchedOff).toEqual(pluginOff);
  expect(channelsOn).toBe(pluginOff.channels);

  // The choice is kept: the plugin comes back with the part off, and the switch brings the number back, once.
  await setPlugin(page, true);
  await expectSeen(page, "dm-peer", { number: null, dot: true });
  for (let i = 0; i < 3; i++) {
    await flip(page, true);
    await expectSeen(page, "dm-peer", { number: "1", dot: false });
    await expect(badge(page, "dm-peer")).toHaveCount(1);
    await expect(page.locator("style[data-megatech-ui]")).toHaveCount(1);
    if (i < 2) await flip(page, false);
    if (i < 2) await expect.poll(() => leftovers(page)).toBe(0);
  }
  await page.reload();
  await expectSeen(page, "dm-peer", { number: "1", dot: false });

  // The plugin goes while its number shows, as in an update.
  await setPlugin(page, false);
  await expectSeen(page, "dm-peer", { number: null, dot: true });
  await expect.poll(() => leftovers(page)).toBe(0);
  await setPlugin(page, true);
  await expectSeen(page, "dm-peer", { number: "1", dot: false });
  await expect(page.locator("style[data-megatech-ui]")).toHaveCount(1);
  info.annotations.push({ type: "compared", description: `${pluginOff.channels.length + pluginOff.dms.length} characters of sidebar` });
});

test("a count Buzz does not know yet shows no number and no 0", async ({ page, app }) => {
  write(app, "dm-peer", "one");
  write(app, "dm-peer", "two");
  app.relay.holdUnread();
  await open(page, app);
  await expect(button(page, "dm-peer")).toBeVisible();
  await expect.poll(() => app.report.unreadHolds?.length ?? 0).toBeGreaterThan(0);
  expect(await seen(page, "dm-peer")).toEqual({ number: null, dot: false });
  app.relay.releaseUnread();
  await expectSeen(page, "dm-peer", { number: "2", dot: false });
});

test("a conversation marked unread by hand shows the number Buzz itself says, or Buzz's dot when Buzz has none", async ({ page, app }) => {
  write(app, "dm-peer", "one");
  write(app, "dm-peer", "two");
  await open(page, app);
  await expectSeen(page, "dm-peer", { number: "2", dot: false });
  await menu(page, "dm-peer", "Mark as read");
  await expectSeen(page, "dm-peer", { number: null, dot: false });
  await menu(page, "dm-peer", "Mark as unread");
  const status = button(page, "dm-peer").locator("[data-channel-unread]");
  await expect(status).toHaveAttribute("aria-label", /Marked unread/);
  const own = (await status.getAttribute("aria-label")).match(/^(\d+) unread\b/)?.[1] ?? null;
  await expectSeen(page, "dm-peer", own ? { number: own, dot: false } : { number: null, dot: true });

  // Open, it has no number, whether Buzz ends the mark then (v1.0.2) or keeps it (v1.0.22).
  await button(page, "dm-peer").click();
  await expect(button(page, "dm-peer")).toHaveAttribute("aria-current", "page");
  await expect.poll(async () => (await seen(page, "dm-peer")).number).toBeNull();
});

test("a choice Buzz could not save holds, and the card says that it is not kept", async ({ page, app }) => {
  await page.addInitScript(() => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === "megatech.ui.settings.v1") throw new Error("made-up full storage");
      return setItem.call(this, key, value);
    };
  });
  write(app, "dm-peer", "one");
  await open(page, app);
  await expectSeen(page, "dm-peer", { number: "1", dot: false });
  const card = await openCard(page);
  await card.getByRole("switch", { name: LABEL }).click();
  await expect(card.getByRole("alert")).toHaveText("Buzz could not save this choice. It holds until Buzz closes.");
  await nav.closeSettings(page);
  await expectSeen(page, "dm-peer", { number: null, dot: true });
});

test("a row that is dragged fades with its number", async ({ page, app }) => {
  write(app, "dm-peer", "one");
  await open(page, app);
  await expectSeen(page, "dm-peer", { number: "1", dot: false });
  const opacity = () => row(page, "dm-peer").locator(".megatech-ui-dm__count").evaluate((element) => getComputedStyle(element).opacity);
  expect(await opacity()).toBe("1");
  // Buzz's mark on a row that is being dragged, set by hand: only the newer Buzz lets a direct message be dragged.
  await button(page, "dm-peer").evaluate((element) => element.setAttribute("data-channel-dragging", ""));
  expect(await opacity()).toBe("0.3");
});

test("a muted conversation shows no number, as it shows no dot", async ({ page, app }) => {
  write(app, "dm-peer", "one");
  await open(page, app);
  await expectSeen(page, "dm-peer", { number: "1", dot: false });
  await menu(page, "dm-peer", "Mute");
  await expect(button(page, "dm-peer").getByRole("img", { name: "Muted" })).toBeVisible();
  await expectSeen(page, "dm-peer", { number: null, dot: false });
  await menu(page, "dm-peer", "Unmute");
  await expectSeen(page, "dm-peer", { number: "1", dot: false });
});

test("a long name, a conversation of several people and more than 99 messages: the number stands clear, at the end of the row", async ({ page, app }) => {
  const key = generateSecretKey();
  const name = "Bartholomew Featherstonehaugh-Cholmondeley of Upper Slaughter";
  app.serveProfile(key, { display_name: name });
  app.serveMembers("dm-peer", [getPublicKey(key)]);
  const history = app.histories.get("primary/dm-peer");
  for (let i = 0; i < 120; i++) history.push(finalizeEvent({ kind: 9, tags: [["h", "dm-peer"]], content: `message ${i}`, created_at: 1_700_000_000 + i }, key));
  for (let i = 0; i < 12; i++) write(app, "dm-group", `message ${i}`);
  await open(page, app);
  await expect(button(page, "dm-peer")).toContainText("Bartholomew");
  await expectSeen(page, "dm-peer", { number: "99+", dot: false });
  await expectSeen(page, "dm-group", { number: "12", dot: false });

  for (const width of ["default", "Home"]) {
    if (width === "Home") await page.getByRole("separator", { name: "Resize sidebar" }).press("Home"); // the narrowest sidebar
    for (const id of ["dm-peer", "dm-group"]) {
      const at = await row(page, id).evaluate((element) => {
        const box = (selector) => element.querySelector(selector).getBoundingClientRect();
        const [all, label, room, number] = [element.getBoundingClientRect(), box(".navigation-item-label"), box("[data-channel-indicators]"), box(".megatech-ui-dm__count > *")];
        return {
          nameEndsBefore: number.left - label.right,
          endsWithBuzzsOwn: Math.abs(number.right - room.right),
          fits: room.width - number.width,
          middle: Math.abs(number.top + number.height / 2 - (all.top + all.height / 2)),
          inside: all.right - number.right,
          overflow: element.scrollWidth - element.clientWidth,
          height: all.height,
        };
      });
      expect(at.nameEndsBefore, `${id} ${width}: the name ends before the number`).toBeGreaterThanOrEqual(0);
      expect(at.endsWithBuzzsOwn, `${id} ${width}: it ends where Buzz's own marks end`).toBeLessThanOrEqual(1);
      expect(Math.abs(at.fits), `${id} ${width}: the room made for it is its size`).toBeLessThanOrEqual(2);
      expect(at.middle, `${id} ${width}: it stands in the middle of the row`).toBeLessThanOrEqual(1);
      expect(at.inside).toBeGreaterThan(0);
      expect(at.overflow).toBe(0);
      expect(at.height, "the row keeps its height").toBe(28);
    }
  }
});

test("an agent at work in an unread conversation: Buzz's working mark and the number stand side by side", async ({ page, app }) => {
  write(app, "dm-peer", "one");
  write(app, "dm-peer", "two");
  await open(page, app);
  await expectSeen(page, "dm-peer", { number: "2", dot: false });
  await expect.poll(() => app.relay.hasRoute("primary", "observer")).toBe(true);
  app.observer({ kind: "turn_liveness", seq: 1, timestamp: new Date().toISOString(), channelId: "dm-peer", sessionId: "S", turnId: "T" }, generateSecretKey());
  await expect(button(page, "dm-peer").locator("[data-channel-working]")).toBeVisible();
  await expectSeen(page, "dm-peer", { number: "2", dot: false });
  const [mark, number] = [await button(page, "dm-peer").locator("[data-channel-working]").boundingBox(), await badge(page, "dm-peer").boundingBox()];
  expect(number.x - (mark.x + mark.width), "the mark ends before the number").toBeGreaterThan(0);
  expect(number.x - (mark.x + mark.width), "and stands next to it").toBeLessThanOrEqual(8);
});

test("the icon view keeps Buzz's own number, and shows it once", async ({ page, app }) => {
  test.skip(!nav.moreActionsButton, "this Buzz has no icon view");
  write(app, "dm-peer", "one");
  write(app, "dm-peer", "two");
  await open(page, app);
  await expectSeen(page, "dm-peer", { number: "2", dot: false });
  await nav.clickSidebarHeadingAction(nav.moreActionsButton(page, "Direct messages"));
  await page.getByRole("menuitemradio", { name: "Icons", exact: true }).click();
  await nav.closeMenus(page);
  await expect(section(page).locator('[data-card-display="icons"]')).toBeVisible();
  await expect(button(page, "dm-peer").locator("[data-channel-needs-you]")).toBeVisible();
  await expect(button(page, "dm-peer").locator("[data-channel-needs-you]")).toHaveText("2");
  await expect(row(page, "dm-peer").locator(".megatech-ui-dm__count")).toBeHidden();
  const on = await button(page, "dm-peer").boundingBox();
  await flip(page, false);
  expect(await button(page, "dm-peer").boundingBox(), "the tile is where and as large as Buzz draws it").toEqual(on);
});

for (const mode of ["light", "dark"])
  test(`the number reads well on the ${mode} theme, on a row and on the open conversation's row`, async ({ page, app }) => {
    await page.emulateMedia({ colorScheme: mode });
    write(app, "dm-peer", "one");
    write(app, "dm-peer", "two");
    for (let i = 0; i < 12; i++) write(app, "dm-group", `message ${i}`);
    await open(page, app);
    await expect(page.locator("html")).toHaveAttribute("data-color-mode", mode);
    await expectSeen(page, "dm-peer", { number: "2", dot: false });
    await expectSeen(page, "dm-group", { number: "12", dot: false });
    expect(await contrast(badge(page, "dm-peer"))).toBeGreaterThanOrEqual(4.5);
    // Its ground is the dot's colour, and on the open conversation's row the colour of the marks there.
    const ground = (name) =>
      badge(page, "dm-peer").evaluate((element, variable) => {
        const sample = element.parentElement.appendChild(document.createElement("i"));
        sample.style.background = `var(${variable})`;
        const colours = [getComputedStyle(element).backgroundColor, getComputedStyle(sample).backgroundColor];
        sample.remove();
        return colours;
      }, name);
    const [plain, dot] = await ground("--affordance-prominent-mark");
    expect(plain).toBe(dot);
    // The open conversation counts again while nobody is reading; its row has the selected colours.
    await button(page, "dm-peer").evaluate((element) => { element.closest("[data-channel-sidebar-row]").dataset.selected = "true"; });
    expect(await contrast(badge(page, "dm-peer"))).toBeGreaterThanOrEqual(4.5);
    const [selected, detail] = await ground("--surface-row-selected-detail");
    expect(selected).toBe(detail);
    expect(selected).not.toBe(plain);
  });

for (const [how, fails] of [["throws", "() => { throw new Error('made-up badge failure'); }"], ["draws nothing", "() => null"]])
  test(`a badge that ${how} leaves the row its dot`, async ({ page, app }) => {
    await page.addInitScript(`window.__megatechUiParts = () => ({ ui: { CountBadge: ${fails} } });`);
    write(app, "dm-peer", "one");
    write(app, "dm-peer", "two");
    await open(page, app);
    await expect(row(page, "dm-peer")).toHaveAttribute("data-megatech-ui-waiting", "2");
    await expectSeen(page, "dm-peer", { number: null, dot: true });
    // What it threw is React's to log. Nothing else may have been.
    for (const message of app.report.consoleErrors) expect(message).toContain("made-up badge failure");
    app.report.consoleErrors.length = 0;
  });

test("parts that fail leave the others working, say so on the card, and go when they are switched off", async ({ page, app }) => {
  await page.addInitScript(() => {
    window.__megatechUiParts = (React) => {
      const part = (id, label, start, more) => ({ id, label, description: "Made up for the test.", on: true, start, ...more });
      const Broken = () => { throw new Error("made-up drawing failure"); };
      return {
        before: [
          part("fails-to-start", "Fails to start", (scope, { rows }) => { rows(scope, (row, Default) => React.createElement("div", { "data-half-started": "" }, Default)); throw new Error("made-up start failure"); }, { css: ".half-started{color:red}" }),
          part("fails-on-a-row", "Fails on a row", (scope, { rows }) => rows(scope, () => { throw new Error("made-up row failure"); })),
        ],
        after: [
          part("fails-in-drawing", "Fails in drawing", (scope, { rows, guard }) => rows(scope, (row, Default) => (row.kind === "dm" ? React.createElement("div", { "data-drawing": "" }, Default, guard(React.createElement(Broken), "2")) : Default))), // the key the number has
          part("works", "Works", (scope, { rows }) => rows(scope, (row, Default) => (row.kind === "dm" ? React.createElement("div", { "data-works": "" }, Default) : Default))),
        ],
      };
    };
  });
  write(app, "dm-peer", "one");
  write(app, "dm-peer", "two");
  await open(page, app);
  await expectSeen(page, "dm-peer", { number: "2", dot: false });
  await expect(section(page).locator('[data-works] button[data-channel-id="dm-peer"]')).toBeVisible();
  await expect(page.locator("[data-half-started]")).toHaveCount(0);
  await expect(page.locator('style[data-megatech-ui="fails-to-start"]')).toHaveCount(0);

  const card = await openCard(page);
  await expect(card.getByRole("switch")).toHaveCount(5);
  await expect(card.getByRole("alert").filter({ hasText: "made-up start failure" })).toBeVisible();
  await expect(card.getByRole("alert").filter({ hasText: "made-up row failure" })).toBeVisible();
  await expect(card.getByRole("alert").filter({ hasText: "made-up drawing failure" })).toBeVisible();
  await expect(card.getByRole("alert")).toHaveCount(3);
  for (const name of ["Fails to start", "Fails on a row", "Fails in drawing"]) await card.getByRole("switch", { name }).click();
  await expect(card.getByRole("alert")).toHaveCount(0);
  await nav.closeSettings(page);
  await expect(page.locator("[data-drawing]")).toHaveCount(0);
  await expectSeen(page, "dm-peer", { number: "2", dot: false });

  // The failing drawing is React's to log. Nothing else may have been.
  for (const message of app.report.consoleErrors) expect(message).toContain("made-up drawing failure");
  app.report.consoleErrors.length = 0;
});

// The page's pictures, made only when SHOTS names a folder for them. The people are made up.
test.describe("pictures", () => {
  test.skip(!process.env.SHOTS, "set SHOTS to a folder to make them");
  test.use({ deviceScaleFactor: 2, dmMembers: { "dm-1": [], "dm-2": [], "dm-3": [], "dm-4": [] } });
  for (const mode of ["light", "dark"])
    test(`the direct messages and the settings card, ${mode}`, async ({ page, app }) => {
      await page.emulateMedia({ colorScheme: mode });
      const talk = (id, people, count) => {
        const keys = people.map((name) => {
          const key = generateSecretKey();
          app.serveProfile(key, { display_name: name });
          return key;
        });
        app.serveMembers(id, keys.map(getPublicKey));
        for (let i = 0; i < count; i++) app.histories.get(`primary/${id}`).push(finalizeEvent({ kind: 9, tags: [["h", id]], content: `message ${i}`, created_at: 1_700_000_000 + i }, keys[i % keys.length]));
      };
      talk("dm-1", ["Maya Rivers"], 3);
      talk("dm-2", ["Ines Falk", "Joon Park"], 12);
      talk("dm-3", ["Tomas Berg"], 1);
      talk("dm-4", ["Orla Quinn"], 0);
      await open(page, app);
      await expectSeen(page, "dm-1", { number: "3", dot: false });
      await expectSeen(page, "dm-2", { number: "12", dot: false });
      await expectSeen(page, "dm-3", { number: "1", dot: false });
      await expect(section(page)).toContainText("Orla Quinn");
      await page.mouse.move(700, 500);
      await section(page).screenshot({ path: `${process.env.SHOTS}/unread-${mode}.png` });
      const card = await openCard(page);
      await card.screenshot({ path: `${process.env.SHOTS}/settings-${mode}.png` });
    });
});
