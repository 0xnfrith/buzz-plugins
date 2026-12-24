// Hello from afar: one page that says which agent made this plugin, and when.
// It reads nothing, sends nothing, starts no program and saves nothing.

const MADE_BY = "ghost";
const MADE_ON = "24 December 2026 (UTC)";
const VERSION = "1";

export const inject = ["react", "pages"];

export function apply(ctx) {
  const h = ctx.react.createElement;
  const row = (label, value) =>
    h("p", { key: label, style: { margin: "0 0 var(--space-2, .5rem)" } }, h("strong", null, `${label}: `), value);

  ctx.pages.register({
    id: "hello",
    title: "Hello from afar",
    primary: true,
    component: function HelloFromAfar() {
      return h(
        "section",
        { className: "ui-card", "aria-label": "Hello from afar", style: { margin: "var(--space-4, 1rem)", padding: "var(--space-4, 1rem)", maxWidth: "36rem" } },
        h("h1", { style: { marginTop: 0 } }, "Hello from afar"),
        h("p", null, "An agent made this page on a server, not on this computer. You installed it from a link."),
        row("Made by", MADE_BY),
        row("Made on", MADE_ON),
        row("Version", VERSION),
        h("p", { style: { marginBottom: 0 } }, "You can turn it off or remove it in Settings, under Plugins."),
      );
    },
  });
}
