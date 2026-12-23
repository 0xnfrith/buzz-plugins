// A made-up Buzz for the unit tests: child scopes that end what they started, the sidebar's row service with Buzz's own rules (a second
// contribution under a name that is still there is refused), and storage. No React: an element is a plain object.
export const React = {
  Fragment: Symbol("Fragment"),
  createElement: (type, props, ...children) => ({ type, props: { ...props, children: children.length > 1 ? children : children[0] }, key: props?.key ?? null }),
};

export function storage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return { values, getItem: (key) => values.get(key) ?? null, setItem: (key, value) => void values.set(key, String(value)) };
}

/** `slow` makes a scope take a moment to end, as Buzz's do. */
export function buzz({ rows = true, slow = true } = {}) {
  const contributions = new Map();
  const log = [];
  const scopeOf = () => {
    const cleanups = [];
    const scope = {
      effect(run) {
        const cleanup = run();
        if (typeof cleanup === "function") cleanups.push(cleanup);
      },
      reflect: {
        get: (name) =>
          name === "sidebarRows" && rows
            ? {
                register(value) {
                  if (contributions.has(value.id)) throw new Error("Contribution already registered");
                  contributions.set(value.id, value);
                  cleanups.push(() => contributions.delete(value.id));
                },
              }
            : undefined,
      },
      plugin(child) {
        const inner = scopeOf();
        log.push(`start ${child.name}`);
        child.apply(inner);
        const fiber = {
          async dispose() {
            if (slow) await new Promise((resolve) => setTimeout(resolve, 2));
            inner.end();
            log.push(`end ${child.name}`);
          },
        };
        cleanups.push(() => inner.end());
        return fiber;
      },
      end() {
        for (const cleanup of cleanups.splice(0).reverse()) cleanup();
      },
    };
    return scope;
  };
  return { ctx: scopeOf(), contributions, log };
}

/** Long enough for every queue to run dry. In several short rounds, so that one stall of a busy machine cannot use up the whole wait. */
export const settle = async () => {
  for (let i = 0; i < 10; i++) await new Promise((resolve) => setTimeout(resolve, 4));
};

/** What Buzz does with a row: every contribution in the order of its name, each around the one before. */
export const draw = (contributions, row, own) => [...contributions.values()].sort((a, b) => (a.id < b.id ? -1 : 1)).reduce((result, entry) => entry.render(row, result), own);
