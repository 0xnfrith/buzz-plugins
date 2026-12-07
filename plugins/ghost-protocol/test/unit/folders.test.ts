// The folder rule in the plugin, against GHOST Protocol's own vectors (the same file, pinned by its hash in both repos), and the words it
// gives docker. A change to the vectors is a change to the rule in four places: the image, get.sh, get.ps1 and here.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { commands } from "../../src/gp/commands";
import { CREDENTIALS, REASONS, SYSTEM, WARNINGS, checkChosen, checkFolder, chosenOf, createFolderHost, folderRule, fromBase64, mountArgs, type CheckedFolder, type FolderHost, type Os } from "../../src/gp/folders";
import { lineOf } from "../../src/gp/processes";
import type { Host } from "../../src/buzz";

const file = new URL("../fixtures/folder-vectors.json", import.meta.url);
const raw = readFileSync(file);
type Vector = { os: Os; home: string; path: string; ok: boolean; mirror?: string; warn?: string; reason?: string; note?: string };
const V = JSON.parse(raw.toString("utf8")) as { cases: Vector[]; credentials: string[]; system: string[]; reasons: string[]; warnings: string[] };

// The same hash as GHOST Protocol's docker/gp/test/folders.test.mjs: the two copies are one file.
const VECTORS_SHA256 = "b78cbe6f9fbc3ac4e2e760b4042cf76345635e9f6a79cfd6d973dbdb2fb2a8cc";

describe("the folder rule", () => {
  it("is GHOST Protocol's: the vectors file is the pinned one, and its lists are the plugin's", () => {
    expect(createHash("sha256").update(raw).digest("hex")).toBe(VECTORS_SHA256);
    expect([...CREDENTIALS]).toEqual(V.credentials);
    expect([...SYSTEM]).toEqual(V.system);
    expect(Object.keys(REASONS).sort()).toEqual([...V.reasons].sort());
    expect(Object.keys(WARNINGS).sort()).toEqual([...V.warnings].sort());
    expect(V.cases.length).toBeGreaterThan(100);
  });

  it.each(V.cases.map((c) => [`${c.os} ${JSON.stringify(c.path)}${c.note ? ` (${c.note})` : ""}`, c] as const))("%s", (_, c) => {
    const r = folderRule(c.os, c.home, c.path);
    if (!c.ok) {
      expect(r).toEqual({ ok: false, reason: c.reason });
      return;
    }
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.mirror).toBe(c.mirror);
    expect(r.warn).toBe(c.warn);
  });
});

describe("checkFolder and the yes", () => {
  it("a pick that needs care is not a folder until the yes; a refusal never is", () => {
    expect(checkFolder("mac", "/Users/ann", "/Users/ann", false)).toMatchObject({ state: "needs-yes", warn: "home" });
    expect(checkFolder("mac", "/Users/ann", "/Users/ann", true)).toMatchObject({ state: "ok", warn: "home", folder: { host: "/Users/ann", mirror: "/host/Users/ann" } });
    expect(checkFolder("mac", "/Users/ann", "/Users/ann/a,b", true)).toMatchObject({ state: "refused" });
    expect(checkFolder("win", "C:\\Users\\Ann", "\\\\server\\share", true)).toMatchObject({ state: "refused", why: REASONS.network });
    expect(checkFolder("mac", "/Users/ann", "/Users/ann/Documents", false)).toMatchObject({ state: "ok", folder: { mirror: "/host/Users/ann/Documents" } });
  });
});

describe("an unknown user folder", () => {
  it("makes every pick need the yes (no-home), and refuses only what is refused anyway", async () => {
    for (const [os, p] of [["mac", "/Users/ann"], ["mac", "/Users"], ["mac", "/Users/ann/Library"], ["mac", "/Users/ann/Documents"], ["win", "C:\\Users\\Ann"], ["linux", "/home/ann/.config"]] as const) {
      expect(checkFolder(os, "", p, false), `${os} ${p}`).toMatchObject({ state: "needs-yes", warn: "no-home", why: WARNINGS["no-home"] });
      expect(checkFolder(os, "", p, true), `${os} ${p}`).toMatchObject({ state: "ok", warn: "no-home" });
    }
    expect(checkFolder("mac", "", "/Users/ann/a,b", true)).toMatchObject({ state: "refused" });
    const fh: FolderHost = { os: async () => "mac", home: async () => "", resolve: async (p) => p, known: async () => ({}), pick: async () => undefined };
    const r = await checkChosen(fh, [{ path: "/Users/ann", yes: true }, { path: "/Users/ann/Documents" }]);
    expect(r.folders.map((f) => f.host)).toEqual(["/Users/ann"]);
    expect(r.left).toEqual([`/Users/ann/Documents: ${WARNINGS["no-home"]} (it was not confirmed)`]);
  });

  it("which is what a host gives whose ~ does not resolve", async () => {
    const host = { resolveDirectory: async (p: string) => { if (p === "~") throw new Error("no"); return p; } } as unknown as Host;
    const fh = createFolderHost(host, () => "MacIntel");
    expect(await fh.home()).toBe("");
    const r = await checkChosen(fh, [{ path: "/Users/ann" }, { path: "/Users/ann/Work", yes: true }]);
    expect(r.folders.map((f) => f.host)).toEqual(["/Users/ann/Work"]);
    expect(r.left).toEqual([`/Users/ann: ${WARNINGS["no-home"]} (it was not confirmed)`]);
  });
});

describe("mountArgs and the start line", () => {
  const ok = (os: Os, home: string, p: string) => {
    const r = checkFolder(os, home, p, true);
    if (r.state !== "ok") throw new Error(p);
    return r.folder;
  };

  it("mounts each folder once, read and write at its mirror, and tells the agent the pairs", () => {
    const docs = ok("win", "C:\\Users\\Ann", "C:\\Users\\Ann\\OneDrive\\Documents");
    const d = ok("win", "C:\\Users\\Ann", "D:\\Work");
    expect(mountArgs("win", "C:\\Users\\Ann", [docs, d, docs])).toEqual([
      "-v", "C:\\Users\\Ann\\OneDrive\\Documents:/host/c/Users/Ann/OneDrive/Documents",
      "-v", "D:\\Work:/host/d/Work",
      "-e", `GP_FOLDERS=${JSON.stringify({ home: "C:\\Users\\Ann", folders: [{ host: "C:\\Users\\Ann\\OneDrive\\Documents", path: "/host/c/Users/Ann/OneDrive/Documents" }, { host: "D:\\Work", path: "/host/d/Work" }] })}`,
    ]);
    expect(mountArgs("mac", "/Users/ann", [])).toEqual([]);
  });

  it("refuses a folder the rule would not make now (an edited value)", () => {
    const forged = { host: "/Users/ann/Documents", mirror: "/host/etc" } as unknown as CheckedFolder;
    expect(() => mountArgs("mac", "/Users/ann", [forged])).toThrow(/not a folder that can be mounted/);
    const comma = { host: "/a,b", mirror: "/host/a,b" } as unknown as CheckedFolder;
    expect(() => mountArgs("mac", "/Users/ann", [comma])).toThrow();
  });

  it("start puts the folders between the volume and the image, and takes no other docker option through them", () => {
    const docs = ok("mac", "/Users/ann", "/Users/ann/Documents");
    const words = mountArgs("mac", "/Users/ann", [docs]);
    const line = lineOf(commands.start("maple", words, "ghcr.io/x/y:1.2.3"));
    expect(line.slice(-7)).toEqual(["-v", "gp-maple-data:/data", ...words, "ghcr.io/x/y:1.2.3"]);
    for (const bad of [
      ["-p", "80:80"],
      ["--privileged", "x"],
      ["-v", "/var/run/docker.sock:/var/run/docker.sock"],
      ["-v", "/Users/ann:/data"],
      ["-v", "/x:/host/a:/host/b"],
      ["-e", "GP_FOLDERS={}", "-v", "/x:/host/x"],
      ["-e", "OTHER=1"],
      ["-v"],
    ]) expect(() => commands.start("maple", bad), bad.join(" ")).toThrow();
    for (const image of ["", "--privileged", "a b"]) expect(() => commands.start("maple", [], image)).toThrow();
  });

  it("removeAgent removes the agent's container alone; folders asks the container", () => {
    expect(lineOf(commands.removeAgent("maple"))).toEqual(["rm", "-f", "gp-maple"]);
    expect(lineOf(commands.folders("maple"))).toEqual(["exec", "gp-maple", "gp", "folders", "--json"]);
  });
});

describe("this computer's folders", () => {
  const fake = (over: Partial<FolderHost> = {}): FolderHost => ({
    os: async () => "mac",
    home: async () => "/Users/ann",
    resolve: async (p) => (p.startsWith("/gone") ? undefined : p.replace("/link", "/Users/ann/.ssh")),
    known: async () => ({}),
    pick: async () => undefined,
    ...over,
  });

  it("checkChosen resolves each again and checks what it resolved to: a link to .ssh needs its own yes", async () => {
    const r = await checkChosen(fake(), [{ path: "/Users/ann/Documents" }, { path: "/link" }, { path: "/gone" }, { path: "/Users/ann", yes: true }]);
    expect(r.folders.map((f) => f.host)).toEqual(["/Users/ann/Documents", "/Users/ann"]);
    expect(r.left).toEqual(["/Users/ann/.ssh: a hidden folder in your user folder, where apps keep settings and keys (it was not confirmed)", "/gone: not a folder on this computer"]);
  });

  it("chosenOf reads only well-formed entries, and a yes only when it is true", () => {
    expect(chosenOf({ folders: [{ path: "/a" }, { path: "/b", yes: true }, { path: "/c", yes: "yes" }, { yes: true }, "x", null] })).toEqual([{ path: "/a" }, { path: "/b", yes: true }, { path: "/c" }]);
    expect(chosenOf(undefined)).toEqual([]);
  });

  it("fromBase64 takes UTF-8 only", () => {
    expect(fromBase64(Buffer.from("C:\\Users\\Zoë\\Desktop").toString("base64"))).toBe("C:\\Users\\Zoë\\Desktop");
    expect(fromBase64("")).toBeUndefined();
    expect(fromBase64("not base64!")).toBeUndefined();
    expect(fromBase64(Buffer.from([0xff, 0xfe]).toString("base64"))).toBeUndefined();
  });

  it("the picker is spawned with no arguments, on the host; Windows' answers are base64, and a line break in one is refused", async () => {
    const spawned: { id: string; keys: string[] }[] = [];
    const host = (home: string, out: string): Host =>
      ({
        resolveDirectory: async (p: string) => (p === "~" ? home : p),
        async spawn(id: string, options: { onStdout?: (s: string) => void } = {}) {
          spawned.push({ id, keys: Object.keys(options).sort() });
          options.onStdout?.(out);
          return { write: async () => undefined, end: async () => undefined, kill: async () => undefined, exited: Promise.resolve(0) };
        },
      }) as unknown as Host;
    expect(await createFolderHost(host("/Users/ann", "/Users/ann/Work\n"), () => "MacIntel").pick()).toBe("/Users/ann/Work");
    expect(await createFolderHost(host("C:\\Users\\Ann", Buffer.from("D:\\Work").toString("base64")), () => "Win32").pick()).toBe("D:\\Work");
    expect(await createFolderHost(host("C:\\Users\\Ann", Buffer.from("D:\\a\nb").toString("base64")), () => "Win32").pick()).toBeUndefined();
    const known = JSON.stringify({ Desktop: "C:\\Users\\Ann\\OneDrive\\Desktop", Documents: "C:\\Users\\Ann\\Documents", Downloads: 7 });
    expect(await createFolderHost(host("C:\\Users\\Ann", Buffer.from(known).toString("base64")), () => "Win32").known()).toEqual({ Desktop: "C:\\Users\\Ann\\OneDrive\\Desktop", Documents: "C:\\Users\\Ann\\Documents" });
    expect(spawned.map((s) => s.id)).toEqual(["pick-folder", "pick-folder-windows", "pick-folder-windows", "known-folders-windows"]);
    for (const s of spawned) expect(s.keys).toEqual(["onStdout"]);
  });
});
