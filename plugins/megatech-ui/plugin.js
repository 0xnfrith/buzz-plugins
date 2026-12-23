// Megatech UI: small changes to how Buzz looks, each one a part of its own with its own switch.
//
// The first part shows, on the row of an unread direct message, how many messages wait, where Buzz shows only a dot.
//
// How it is built:
//   PARTS       the list of parts. A part is { id, label, description, on, css, start(scope, tools) }.
//   createParts runs each part that is switched on in a child scope of the plugin. Everything a part adds goes through that scope, so
//               switching it off ends the scope and takes all of it away. A part that fails ends alone.
//   settings    which parts are on, in this app's localStorage under the plugin's id.
// No network, no keys, no eval. Colours come from Buzz's theme.

export const PLUGIN = { id: "megatech.ui", name: "Megatech UI" };
export const SETTINGS = `${PLUGIN.id}.settings.v1`;

// `sidebarRows` and `ui` are optional services: asked for with `ctx.reflect.get`, never injected, so the plugin starts without them.
export const inject = ["react", "settingsCards"];

// ---- Part: the number on an unread direct message ----

/**
 * How many messages the row of a direct message still shows as unread, or null for "draw no number".
 *
 * `unread.row` is what the row shows since the conversation was last opened, and opening it makes that 0. Buzz leaves `row` out when
 * somebody marked the conversation unread by hand; then the conversation's own count stands, but not while the conversation is open
 * (newer versions of Buzz say so with `selected`, and keep such a mark). Buzz's null means it does not know, and an unknown count is no
 * number, never a 0. It is what Buzz has seen, not an exact total.
 */
export function waiting(row) {
  if (row?.kind !== "dm") return null;
  if (row.selected && !row.unread?.row) return null;
  const count = (row.unread?.row ?? row.unread)?.observedCount;
  return Number.isInteger(count) && count > 0 ? count : null;
}

/** The number as it is drawn: like Buzz's own badges, "99+" from 100 on. */
export const shown = (count) => (count > 99 ? "99+" : String(count));

// Where a number belongs: a row in a list, once the number is really there (a badge that fails must not take Buzz's dot with it). Not on a tile (the icon view has Buzz's own number), and not on a muted conversation (Buzz
// shows no dot there either). A Buzz that renames one of these attributes makes the number show in one place too many, no more.
const ROW = '.megatech-ui-dm[data-megatech-ui-waiting]:has(>.megatech-ui-dm__count>*):not([data-card-display="icons"] *):not(:has([data-channel-muted]))';
const WIDTH = "max(1lh, calc(var(--megatech-ui-characters, 1) * 1ch + 2 * var(--space-1, .25rem)))";
const TYPE = "font-size:var(--text-caption,.75rem);line-height:var(--text-caption--line-height,1.4);letter-spacing:var(--text-caption--letter-spacing,normal);font-weight:var(--text-caption--font-weight,400);font-variant-numeric:tabular-nums";

// The number takes the dot's place and its colour, with the theme's own ink on it.
const waitingCss = `
.megatech-ui-dm{position:relative}
.megatech-ui-dm__count{display:none}
${ROW}>.megatech-ui-dm__count{position:absolute;z-index:2;inset-block:0;inset-inline-end:calc(var(--channel-row-fill-end,0px) + var(--sidebar-row-inset,.625rem));display:flex;align-items:center;pointer-events:none}
.megatech-ui-dm__badge{${TYPE};box-sizing:border-box;display:grid;place-items:center;inline-size:${WIDTH};block-size:1lh;border-radius:var(--radius-pill,9999px)}
${ROW}>.megatech-ui-dm__count>*{background:var(--affordance-prominent-mark,CanvasText);color:var(--text-on-prominent,Canvas)}
${ROW}:has([data-channel-sidebar-row][data-selected])>.megatech-ui-dm__count>*{background:var(--surface-row-selected-detail,color-mix(in srgb,currentColor 16%,transparent));color:var(--text-row-selected-detail,inherit)}
.megatech-ui-dm:has([data-channel-dragging])>.megatech-ui-dm__count{opacity:.3}
${ROW} [data-channel-indicators]{${TYPE};display:inline-flex;align-items:center}
${ROW} [data-channel-indicators]::after{content:"";order:1;inline-size:${WIDTH};block-size:1lh}
${ROW} :is([data-channel-priority],[data-channel-activity],[data-channel-needs-you]){position:absolute;opacity:0}
${ROW} :is([data-channel-working],[data-channel-temporary]){order:-1;margin-inline-end:var(--space-1,.25rem)}
`;

const waitingPart = {
  id: "dm-unread-count",
  label: "Number on unread direct messages",
  description: "The row of an unread direct message shows how many messages wait, in place of the dot.",
  on: true,
  // [DOM] The badge lies over the end of the row, in room made there for it, and the row's dot is made invisible while a number stands
  // in its place. Buzz gives a plugin the row to wrap, not the place of the dot; the attributes are Buzz's own (NOTES.md lists them).
  css: waitingCss,
  start(scope, { React, ui, rows, guard }) {
    const h = React.createElement;
    const CountBadge = ui?.CountBadge;
    rows(scope, (row, Default) => {
      if (row.kind !== "dm") return Default;
      const count = waiting(row);
      const text = count === null ? "" : shown(count);
      // The same wrapper with and without a number, and Buzz's row always first in it: a row that moves in the tree is made anew and
      // loses its focus and its open menu. The number is hidden from screen readers because Buzz's row says it already.
      return h(
        "div",
        { className: "megatech-ui-dm", "data-megatech-ui-waiting": text || undefined, style: text ? { "--megatech-ui-characters": text.length } : undefined },
        Default,
        text
          ? guard(
              h(
                "span",
                { className: "megatech-ui-dm__count", "aria-hidden": "true" },
                CountBadge ? h(CountBadge, { count, label: `${text} unread` }) : h("span", { className: "megatech-ui-dm__badge" }, text),
              ),
              text, // after a failure the next number is tried again
            )
          : null,
      );
    });
  },
};

/** Every part of the plugin, in the order of its switches. */
export const PARTS = [waitingPart];

// ---- The parts' switches ----

/** Which parts are on. `storage` may be missing or refuse: then a choice holds until Buzz closes. */
export function createSettings(storage, parts) {
  const listeners = new Set();
  let saved = {};
  try {
    const value = JSON.parse(storage.getItem(SETTINGS))?.parts;
    if (value && typeof value === "object" && !Array.isArray(value)) saved = value;
  } catch {
    // Nothing saved, or nothing readable: every part is as it comes.
  }
  return {
    isOn(id) {
      if (Object.hasOwn(saved, id) && typeof saved[id] === "boolean") return saved[id];
      return parts.find((part) => part.id === id)?.on === true;
    },
    /** Returns whether the choice was saved. */
    set(id, on) {
      saved = { ...saved, [id]: on };
      let kept = true;
      try {
        storage.setItem(SETTINGS, JSON.stringify({ parts: saved }));
      } catch {
        kept = false;
      }
      for (const listener of [...listeners]) listener();
      return kept;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

// ---- Running the parts ----

/**
 * Runs each part that is on in its own child scope, and says how each one is: { state: "on" | "off" | "failed", message }.
 *
 * Ending a scope takes time, and Buzz refuses the same contribution twice, so each part has a queue and a new number at every start. A
 * part that fails to start is ended at once and is not tried again until it is switched off and on.
 */
export function createParts(ctx, parts, settings, { React, ui, Guard }) {
  const cells = parts.map((part) => ({ part, scope: undefined, failed: false, starts: 0, queue: Promise.resolve() }));
  const listeners = new Set();
  let states = {};
  let ended = false;

  const say = (id, state, message = "") => {
    if (ended || (states[id]?.state === state && states[id].message === message)) return false;
    states = { ...states, [id]: { state, message } };
    for (const listener of [...listeners]) listener();
    return true;
  };
  // Said once, however many rows meet the same error.
  const fail = (cell, error) => {
    if (say(cell.part.id, "failed", error instanceof Error ? error.message : String(error))) console.warn(`${PLUGIN.name}: "${cell.part.label}" failed`, error);
  };

  async function follow(cell) {
    const { part } = cell;
    const wanted = !ended && settings.isOn(part.id);
    if (!wanted || cell.failed) {
      const old = cell.scope;
      cell.scope = undefined;
      if (!wanted) cell.failed = false;
      if (old) await old.dispose();
      if (!wanted) say(part.id, "off");
      return;
    }
    if (cell.scope) return;
    const name = `${part.id}-${++cell.starts}`;
    cell.scope = ctx.plugin({
      name: `${PLUGIN.id}/${name}`,
      apply(scope) {
        try {
          if (part.css) scope.effect(() => addStyle(part.id, part.css));
          const failed = (error) => fail(cell, error);
          part.start(scope, {
            React,
            ui,
            rows: (inner, draw) => registerRows(React, inner, name, draw, failed),
            guard: (child, key) => React.createElement(Guard, { key, failed }, child),
          });
          say(part.id, "on");
        } catch (error) {
          cell.failed = true;
          fail(cell, error);
          queue(cell); // ends the scope, with whatever the part had already added
        }
      },
    });
  }
  function queue(cell) {
    cell.queue = cell.queue.then(() => follow(cell)).catch((error) => fail(cell, error));
  }

  ctx.effect(() => {
    const all = () => cells.forEach(queue);
    const stop = settings.subscribe(all);
    all();
    return () => {
      ended = true;
      stop();
      listeners.clear();
    };
  });
  return {
    snapshot: () => states,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

// [DOM] Buzz has no style service: one <style> for each part that needs one, gone with the part.
function addStyle(id, css) {
  const style = document.createElement("style");
  style.dataset.megatechUi = id;
  style.textContent = css;
  document.head.append(style);
  return () => style.remove();
}

/**
 * Registers `draw(row, Default)` for the sidebar's rows. When Buzz's row drawing meets an error it drops what every plugin and every
 * part drew on that row, so an error in `draw` is kept here: the row stays as it came, and the part's switch says what happened.
 *
 * Parts wrap one another's drawing. What a part drew carries the part's own key, so that when a part goes, React does not take the next
 * part's elements for the ones that went, with their state (a failed Guard, say).
 */
export function registerRows(React, scope, id, draw, failed) {
  const service = scope.reflect.get("sidebarRows"); // from the part's own scope, so the registration ends with it
  if (!service) throw new Error("This version of Buzz does not let a plugin change the sidebar's rows.");
  service.register({
    version: 1,
    id,
    render(row, Default) {
      if (Default === null) return null; // another plugin hid this row
      try {
        const drawn = draw(row, Default);
        return drawn === Default ? Default : React.createElement(React.Fragment, { key: id }, drawn);
      } catch (error) {
        queueMicrotask(() => failed(error)); // not during Buzz's own drawing
        return Default;
      }
    },
  });
}

// ---- The plugin ----

/** The plugin's `apply` for a list of parts. Buzz calls the one for PARTS; the tests add parts that fail. */
export const createApply = (parts) =>
  function apply(ctx) {
    const React = ctx.react;
    const h = React.createElement;
    const ui = ctx.reflect.get("ui"); // Buzz's own controls, in newer versions

    /** Draws nothing where its content fails, and says so, so that an error in one part's drawing stays there. */
    class Guard extends React.Component {
      constructor(props) {
        super(props);
        this.state = { failed: false };
      }
      static getDerivedStateFromError() {
        return { failed: true };
      }
      componentDidCatch(error) {
        this.props.failed(error);
      }
      render() {
        return this.state.failed ? null : this.props.children;
      }
    }

    let storage;
    try {
      storage = window.localStorage;
    } catch {
      // Blocked: the switches work until Buzz closes.
    }
    const settings = createSettings(storage, parts);
    const running = createParts(ctx, parts, settings, { React, ui, Guard });

    function Part({ part }) {
      const on = React.useSyncExternalStore(settings.subscribe, () => settings.isOn(part.id));
      const status = React.useSyncExternalStore(running.subscribe, () => running.snapshot()[part.id]);
      const [kept, setKept] = React.useState(true);
      const change = (next) => setKept(settings.set(part.id, next));
      const note = on && status?.state === "failed" ? `This part does not work: ${status.message}` : kept ? "" : "Buzz could not save this choice. It holds until Buzz closes.";
      const feedback = note ? h("span", { role: "alert" }, note) : undefined;
      if (ui?.SwitchPreferenceRow) return h(ui.SwitchPreferenceRow, { label: part.label, description: part.description, checked: on, onCheckedChange: change, feedback });
      const id = `megatech-ui-${part.id}`;
      return h(
        "div",
        { style: { display: "grid", gridTemplateColumns: "auto 1fr", columnGap: "var(--space-3, .75rem)", alignItems: "baseline" } },
        h("input", { id, type: "checkbox", role: "switch", checked: on, "aria-describedby": `${id}-about`, onChange: (event) => change(event.target.checked) }),
        h("label", { htmlFor: id }, part.label),
        h("div", { id: `${id}-about`, style: { gridColumn: 2, color: "var(--text-subtle, inherit)" } }, part.description),
        feedback && h("div", { style: { gridColumn: 2 } }, feedback),
      );
    }

    function Settings() {
      const switches = parts.map((part) => h(Part, { key: part.id, part }));
      return h(
        "section",
        { "aria-label": PLUGIN.name },
        h("h2", null, PLUGIN.name),
        h("p", { style: { color: "var(--text-subtle, inherit)", marginBlock: "var(--space-2, .5rem) var(--space-4, 1rem)" } }, "Small changes to how Buzz looks. A part that is off changes nothing."),
        ui?.SwitchPreferenceRow && ui.SettingsGroup
          ? h(ui.SettingsGroup, null, switches)
          : h("div", { className: "ui-card", style: { display: "grid", gap: "var(--space-4, 1rem)", padding: "var(--space-panel-inset, 1.5rem)" } }, switches),
      );
    }
    ctx.settingsCards.register({ id: "settings", title: PLUGIN.name, group: "Plugins", component: Settings });
  };

export const apply = createApply(PARTS);
