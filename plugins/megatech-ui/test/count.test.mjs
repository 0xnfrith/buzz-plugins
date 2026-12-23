// Which number a row gets, and what is drawn for it.
import test from "node:test";
import assert from "node:assert/strict";
import { PARTS, registerRows, shown, waiting } from "../plugin.js";
import { React, buzz, draw } from "./helpers.mjs";

const dm = (unread) => ({ id: "made-up", kind: "dm", label: "Made Up", unread });

test("the number is what the row still shows since the conversation was last opened", () => {
  assert.equal(waiting(dm({ observedCount: 5, row: { observedCount: 2 } })), 2);
  assert.equal(waiting(dm({ observedCount: 5, row: { observedCount: 0 } })), null, "opened: the row is quiet, whatever is still unread elsewhere");
});

test("marked unread by hand, Buzz leaves the row's count out: the conversation's own count stands", () => {
  assert.equal(waiting(dm({ observedCount: 4, manual: "remote" })), 4);
  assert.equal(waiting(dm({ observedCount: 0, manual: "local-only" })), null, "no 0");
  assert.equal(waiting(dm({ observedCount: null, manual: "local-only" })), null);
});

test("the open conversation has no number of a mark by hand, and keeps the number of messages that came since", () => {
  assert.equal(waiting({ ...dm({ observedCount: 4, manual: "remote" }), selected: true }), null);
  assert.equal(waiting({ ...dm({ observedCount: 4, manual: "remote" }), selected: false }), 4);
  assert.equal(waiting({ ...dm({ observedCount: 4, row: { observedCount: 1 } }), selected: true }), 1);
});

test("an unknown count is no number", () => {
  for (const unread of [{ observedCount: null }, { observedCount: undefined }, {}, undefined, null, { observedCount: "3" }, { observedCount: Number.NaN }, { observedCount: -1 }, { observedCount: 1.5 }])
    assert.equal(waiting(dm(unread)), null, JSON.stringify(unread));
});

test("only a direct message has one", () => {
  for (const kind of ["team", "solo", "something-new", undefined]) assert.equal(waiting({ ...dm({ observedCount: 3, row: { observedCount: 3 } }), kind }), null);
  assert.equal(waiting(undefined), null);
});

test("from 100 on it is drawn as 99+", () => assert.deepEqual([1, 9, 10, 99, 100, 12345].map(shown), ["1", "9", "10", "99", "99+", "99+"]));

const guard = (child, key) => ({ type: "guard", props: { children: child }, key });
const start = (ui) => {
  const { ctx, contributions } = buzz();
  PARTS[0].start(ctx, { React, ui, guard, rows: (scope, render) => registerRows(React, scope, "count", render, (error) => assert.fail(error)) });
  return (row, own = "Buzz's row") => draw(contributions, row, own);
};

test("every row that is not a direct message is Buzz's own, the very same", () => {
  const render = start();
  const own = { type: "own" };
  for (const kind of ["team", "solo"]) assert.equal(render({ ...dm({ observedCount: 3 }), kind }, own), own);
});

test("a row another plugin hid stays hidden", () => assert.equal(start()(dm({ observedCount: 3 }), null), null));

test("a direct message keeps the same wrapper, with Buzz's row first in it, with a number and without", () => {
  const render = start();
  const [without, one, many] = [dm({ observedCount: null }), dm({ observedCount: 1 }), dm({ observedCount: 250 })].map((row) => render(row));
  for (const drawn of [without, one, many]) {
    assert.equal(drawn.type, React.Fragment);
    assert.equal(drawn.key, "count");
    assert.equal(drawn.props.children.type, "div");
    assert.equal(drawn.props.children.key, null);
    assert.equal(drawn.props.children.props.className, "megatech-ui-dm");
    assert.equal(drawn.props.children.props.children[0], "Buzz's row");
  }
  const [quiet, first, most] = [without, one, many].map((drawn) => drawn.props.children.props);
  assert.equal(quiet["data-megatech-ui-waiting"], undefined);
  assert.equal(quiet.children[1], null);
  assert.equal(first["data-megatech-ui-waiting"], "1");
  assert.equal(most["data-megatech-ui-waiting"], "99+");
  assert.equal(most.style["--megatech-ui-characters"], 3);
});

test("Buzz's own badge is used where Buzz has one, and else a small one; both are hidden from a screen reader, which Buzz's row tells", () => {
  const badge = (ui) => start(ui)(dm({ observedCount: 7 })).props.children.props.children[1].props.children;
  const CountBadge = () => null;
  assert.equal(badge({ CountBadge }).props["aria-hidden"], "true");
  assert.equal(badge({ CountBadge }).props.children.type, CountBadge);
  assert.equal(badge({ CountBadge }).props.children.props.count, 7);
  for (const ui of [undefined, {}]) {
    assert.equal(badge(ui).props["aria-hidden"], "true");
    assert.equal(badge(ui).props.children.props.children, "7");
  }
});

test("every colour of the part comes from the theme, with a fallback", () => {
  const css = PARTS[0].css;
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b|\b(rgb|hsl|oklch|lab)a?\(/i);
  for (const [, declaration] of css.matchAll(/(?:^|[;{])((?:background|color):[^;}]+)/g)) assert.match(declaration, /^(background|color):var\(--[a-z-]+,.+\)$/);
});
