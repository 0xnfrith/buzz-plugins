import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import manifest from "../../manifest.json";
import * as plugin from "../../src/index";

const root = join(import.meta.dirname, "../..");
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
const source = files(join(root, "src")).filter((path) => /\.tsx?$/.test(path));

describe("the manifest", () => {
  it("asks the host for nothing: no origin, no command, no process, no file", () => {
    expect(Object.keys(manifest).sort()).toEqual(["apiVersion", "description", "discovery", "id", "name"]);
  });

  it("is an API v1 plugin with an id the host accepts and discovery text within its limits", () => {
    expect(manifest.apiVersion).toBe(1);
    expect(manifest.id).toMatch(/^[a-z][a-z0-9.-]*$/);
    expect(new TextEncoder().encode(manifest.description).length).toBeLessThanOrEqual(280);
    expect(manifest.discovery.category).toBe("agents");
  });
});

describe("the plugin's code", () => {
  const code = source.map((path) => [path, readFileSync(path, "utf8")] as const);

  it("has no way out of the page: no fetch, socket, eval or loaded code", () => {
    for (const [path, text] of code) {
      if (path.endsWith("buzz.d.ts")) continue;
      for (const banned of [/\bfetch\s*\(/, /XMLHttpRequest/, /\bWebSocket\b/, /sendBeacon/, /\bEventSource\b/, /\beval\s*\(/, /new Function\b/, /\bimport\s*\(/, /<img\b/, /<iframe\b/]) expect(text, `${path} must not match ${banned}`).not.toMatch(banned);
    }
  });

  it("keeps nothing but its two settings, logs nothing, and asks Buzz to sign and to post in one place only", () => {
    for (const [path, text] of code) {
      if (path.endsWith("buzz.d.ts")) continue;
      expect(text, path).not.toMatch(/sessionStorage|indexedDB|document\.cookie|console\./);
      if (!path.endsWith("src/settings.ts")) expect(text, path).not.toMatch(/localStorage/);
      expect(text, path).not.toMatch(/identity_export|invoke\(|__TAURI__|nsec|relay_sign/);
      if (!path.endsWith("src/vouch.ts")) expect(text, path).not.toMatch(/prepareRemoteAgentAuthorization|\.send\(/);
    }
  });

  it("exports what Buzz loads, imports nothing, and registers one page and one Settings card", () => {
    const built = readFileSync(join(root, "plugin.js"), "utf8");
    expect(built).toMatch(/export \{[^}]*\binject\b[^}]*\}/);
    expect(built).toMatch(/export \{[^}]*\bapply\b[^}]*\}/);
    expect(built).not.toMatch(/^import\s/m);
    expect(plugin.inject).toEqual(["react", "pages", "settingsCards", "host", "relay"]);
    const style = { textContent: "", remove: vi.fn() };
    vi.stubGlobal("document", { createElement: () => style, head: { append: vi.fn() } });
    const cleanups: (() => void)[] = [];
    const ctx = { react: {}, host: {}, relay: { snapshot: () => ({}), subscribe: () => () => undefined }, pages: { register: vi.fn() }, settingsCards: { register: vi.fn() }, effect: vi.fn((s: () => () => void) => void cleanups.push(s())) };
    plugin.apply(ctx as never);
    expect(ctx.pages.register).toHaveBeenCalledWith(expect.objectContaining({ id: "agent-vouch", title: "Agent vouch", primary: true }));
    expect(ctx.settingsCards.register).toHaveBeenCalledWith(expect.objectContaining({ id: "agent-vouch-settings", group: "Plugins" }));
    for (const c of cleanups) c();
    expect(style.remove).toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
