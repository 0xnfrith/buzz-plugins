// Registers the plugin the way Buzz registers an installed one. Nothing in the plugin is changed: it runs with its own parts, and with the
// parts a spec adds (`window.__megatechUiParts`), which is how the tests get a part that fails. A spec can also put controls of its own in
// place of Buzz's (`ui`), to get a badge that fails.
import * as megatechUi from "./plugin.js";
import manifest from "./manifest.json";

declare global {
  interface Window {
    __megatechUiParts?: (react: unknown) => { before?: unknown[]; after?: unknown[]; ui?: Record<string, unknown> };
  }
}

export const megatechUiFixture = {
  manifest: { id: manifest.id, name: manifest.name, apiVersion: 1 as const },
  module: {
    inject: megatechUi.inject,
    apply(ctx: any) {
      const extra = window.__megatechUiParts?.(ctx.react);
      if (!extra) return megatechUi.apply(ctx);
      const own = (key: string | symbol) => (typeof ctx[key] === "function" ? ctx[key].bind(ctx) : ctx[key]);
      const reflect = { get: (name: string) => (name === "ui" ? { ...ctx.reflect.get("ui"), ...extra.ui } : ctx.reflect.get(name)) };
      const context = extra.ui ? new Proxy({}, { get: (_target, key) => (key === "reflect" ? reflect : own(key)) }) : ctx;
      return megatechUi.createApply([...(extra.before ?? []), ...megatechUi.PARTS, ...(extra.after ?? [])] as any)(context);
    },
  },
};
