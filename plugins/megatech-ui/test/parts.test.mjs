// The switches, and the parts they run: a part that is off leaves nothing, and a part that fails takes no other part with it.
import test from "node:test";
import assert from "node:assert/strict";
import { PARTS, SETTINGS, createParts, createSettings, inject } from "../plugin.js";
import { React, buzz, draw, settle, storage } from "./helpers.mjs";

const styles = new Set();
globalThis.document = {
  head: { append: (style) => styles.add(style) },
  createElement: () => {
    const style = { dataset: {}, remove: () => styles.delete(style) };
    return style;
  },
};

const wraps = (id, more = {}) => ({
  id,
  label: id,
  description: id,
  on: true,
  css: `.${id}{}`,
  start: (scope, { rows }) => rows(scope, (_row, Default) => `${id}(${Default})`),
  ...more,
});
const quiet = async (run) => {
  const warn = console.warn;
  const said = [];
  console.warn = (...words) => said.push(words.join(" "));
  try {
    await run(said);
  } finally {
    console.warn = warn;
  }
};
const text = (drawn) => (typeof drawn === "string" ? drawn : text(drawn.props.children));
const run = (parts, { saved, host } = {}) => {
  styles.clear();
  const made = buzz(host);
  const store = storage(saved ? { [SETTINGS]: JSON.stringify({ parts: saved }) } : {});
  const settings = createSettings(store, parts);
  const running = createParts(made.ctx, parts, settings, { React, Guard: "guard" });
  // Drawn as text, so the order of the wrappers can be read; a part's keyed fragment is looked through.
  const drawn = () => [...made.contributions.values()].sort((a, b) => (a.id < b.id ? -1 : 1)).reduce((result, entry) => text(entry.render({ kind: "dm" }, result)), "own");
  return { ...made, store, settings, running, drawn };
};

test("the plugin's parts have names of their own, and the count is on from the start", () => {
  assert.equal(new Set(PARTS.map((part) => part.id)).size, PARTS.length);
  assert.equal(PARTS[0].id, "dm-unread-count");
  assert.equal(createSettings(storage(), PARTS).isOn("dm-unread-count"), true);
  for (const part of PARTS) assert.match(part.id, /^[a-z][a-z0-9-]*$/, "Buzz takes no other name for a contribution");
});

test("a choice is saved, and read again; anything else in its place counts as no choice", () => {
  const store = storage();
  const settings = createSettings(store, PARTS);
  assert.equal(settings.set("dm-unread-count", false), true);
  assert.equal(createSettings(store, PARTS).isOn("dm-unread-count"), false);
  for (const value of ["", "null", "[]", "7", "{", '{"parts":[]}', '{"parts":{"dm-unread-count":"no"}}', '{"parts":null}'])
    assert.equal(createSettings(storage({ [SETTINGS]: value }), PARTS).isOn("dm-unread-count"), true, value);
  assert.equal(settings.isOn("__proto__"), false);
  assert.equal(settings.isOn("toString"), false);
});

test("without storage the switches still work, and say the choice is not kept", () => {
  const blocked = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("full"); } };
  for (const store of [undefined, blocked]) {
    const settings = createSettings(store, PARTS);
    let heard = 0;
    settings.subscribe(() => heard++);
    assert.equal(settings.set("dm-unread-count", false), false);
    assert.equal(settings.isOn("dm-unread-count"), false);
    assert.equal(heard, 1);
  }
});

test("a part that is off is never started; switched off, it leaves nothing; the others stay", async () => {
  const { contributions, settings, running, drawn } = run([wraps("a"), wraps("b"), wraps("c", { on: false })]);
  await settle();
  assert.equal(drawn(), "b(a(own))");
  assert.equal(styles.size, 2);
  assert.deepEqual(running.snapshot().c, { state: "off", message: "" });
  settings.set("a", false);
  await settle();
  assert.equal(drawn(), "b(own)");
  assert.deepEqual([...styles].map((style) => style.dataset.megatechUi), ["b"]);
  settings.set("b", false);
  await settle();
  assert.equal(contributions.size, 0);
  assert.equal(styles.size, 0);
});

test("quick flips end where the switch stands, with one of everything", async () => {
  const { contributions, settings, log } = run([wraps("a")]);
  for (let i = 0; i < 7; i++) settings.set("a", i % 2 === 1);
  await settle();
  assert.equal(contributions.size, 0);
  settings.set("a", true);
  settings.set("a", false);
  settings.set("a", true);
  await settle();
  assert.equal(contributions.size, 1);
  assert.equal(styles.size, 1);
  assert.equal(log.filter((line) => line.startsWith("start")).length - log.filter((line) => line.startsWith("end")).length, 1);
});

test("a flip back while the part is still ending waits for that end, and starts under a new name", async () => {
  const { contributions, settings, log } = run([wraps("a")]);
  await settle();
  settings.set("a", false);
  await new Promise((resolve) => setTimeout(resolve, 0)); // the end is under way
  settings.set("a", true);
  await settle();
  assert.deepEqual(log, ["start megatech.ui/a-1", "end megatech.ui/a-1", "start megatech.ui/a-2"]);
  assert.equal(contributions.size, 1);
  assert.equal(styles.size, 1);
});

test("a part that fails to start ends alone, with what it had begun, and is tried again when it is switched off and on", () =>
  quiet(async (said) => {
    let broken = true;
    const half = wraps("half", {
      start(scope, { rows }) {
        rows(scope, (_row, Default) => `half(${Default})`);
        if (broken) throw new Error("made-up start failure");
      },
    });
    const { settings, running, drawn } = run([wraps("a"), half, wraps("z")]);
    await settle();
    assert.equal(drawn(), "z(a(own))");
    assert.equal(styles.size, 2);
    assert.deepEqual(running.snapshot().half, { state: "failed", message: "made-up start failure" });
    assert.equal(running.snapshot().a.state, "on");
    assert.equal(said.length, 1);
    settings.set("a", false); // another switch does not try it again
    await settle();
    assert.equal(running.snapshot().half.state, "failed");
    broken = false;
    settings.set("half", false);
    await settle();
    assert.equal(running.snapshot().half.state, "off");
    settings.set("half", true);
    await settle();
    assert.equal(running.snapshot().half.state, "on");
    assert.equal(drawn(), "z(half(own))");
  }));

test("a part that fails on a row leaves the row to the others, and says so once", () =>
  quiet(async (said) => {
    const bad = wraps("bad", { start: (scope, { rows }) => rows(scope, () => { throw new Error("made-up row failure"); }) });
    const { running, drawn } = run([wraps("a"), bad, wraps("z")]);
    await settle();
    for (let i = 0; i < 5; i++) assert.equal(drawn(), "z(a(own))");
    await settle();
    assert.deepEqual(running.snapshot().bad, { state: "failed", message: "made-up row failure" });
    assert.equal(said.length, 1);
  }));

test("a Buzz without the sidebar's row service: the part says so, and the plugin runs", () =>
  quiet(async () => {
    assert.deepEqual(inject, ["react", "settingsCards"], "a plugin that injects a service its Buzz lacks never starts");
    const { running } = run([...PARTS, { ...wraps("other"), start() {} }], { host: { rows: false } });
    await settle();
    assert.equal(running.snapshot()["dm-unread-count"].state, "failed");
    assert.match(running.snapshot()["dm-unread-count"].message, /This version of Buzz/);
    assert.equal(running.snapshot().other.state, "on");
  }));

test("when the plugin goes, everything goes, and a flip that was under way starts nothing", async () => {
  const { ctx, contributions, settings, drawn, log } = run([wraps("a"), wraps("b")]);
  await settle();
  assert.equal(drawn(), "b(a(own))");
  settings.set("a", false);
  await new Promise((resolve) => setTimeout(resolve, 0)); // the end is under way
  settings.set("a", true);
  ctx.end();
  await settle();
  assert.equal(log.filter((line) => line.startsWith("start megatech.ui/a-")).length, 1);
  assert.equal(contributions.size, 0);
  assert.equal(styles.size, 0);
});

test("the real part draws through the same way", async () => {
  const { contributions } = run(PARTS);
  await settle();
  const drawn = draw(contributions, { kind: "dm", unread: { observedCount: 2 } }, "own");
  assert.equal(drawn.props.children.props["data-megatech-ui-waiting"], "2");
});
