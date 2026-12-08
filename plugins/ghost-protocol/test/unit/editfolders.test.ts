// Edit folders: the container is made again with the folders chosen now, and the data volume stays. Nothing goes before the container
// answers with this agent's key; the new list comes from the choices, checked, never from the old mounts; a failed start goes back to
// the old folders; and nothing here ever removes a volume or touches the update helper.
import { describe, expect, it } from "vitest";
import type { Call } from "../../src/docker";
import { editFolders, offerEditFolders, parseFolders } from "../../src/gp/editfolders";
import { WARNINGS, type FolderHost } from "../../src/gp/folders";
import { lineOf } from "../../src/gp/processes";
import type { StartDocker } from "../../src/gp/run";

const KEY = "a".repeat(64);
const status = (key: string) =>
  JSON.stringify({ interface: 1, version: "1.0.0", state: "running", agent_pubkey: key, relay_url: "wss://relay.example.com", relay: "connected", claude: "active", update: { available: false, version: null }, previous_version: null, error: null });

type Answer = { code: number; stdout?: string; stderr?: string };

/** A docker that answers by the command line; `runs` counts `run -d` so a test can fail the first start and not the second. */
function docker(answer: (line: string[], runs: number) => Answer) {
  const lines: string[][] = [];
  let runs = 0;
  const start: StartDocker = async (call: Call, handlers) => {
    const line = lineOf(call);
    lines.push(line);
    if (line[0] === "run") runs += 1;
    const a = answer(line, runs);
    queueMicrotask(() => {
      if (a.stdout) handlers.onStdout?.(a.stdout);
      if (a.stderr) handlers.onStderr?.(a.stderr);
    });
    return { write: async () => undefined, end: async () => undefined, kill: async () => undefined, exited: new Promise((r) => setTimeout(() => r(a.code), 1)) };
  };
  return { start, lines };
}

const fh: FolderHost = {
  os: async () => "mac",
  home: async () => "/Users/ann",
  resolve: async (p) => p,
  known: async () => ({}),
  pick: async () => undefined,
};

const OLD = 'GP_INTERFACE=1\nGP_FOLDERS=[{"host":"/Users/ann/Desktop","path":"/host/Users/ann/Desktop"},{"host":"/etc","path":"/host/Users/ann/Desktop"}]\n';

const usual = (overrides: (line: string[], runs: number) => Answer | undefined = () => undefined) => (line: string[], runs: number): Answer => {
  const o = overrides(line, runs);
  if (o) return o;
  if (line[0] === "exec" && line.includes("status")) return { code: 0, stdout: status(KEY) };
  if (line[0] === "exec" && line.includes("folders")) return { code: 0, stdout: OLD };
  if (line[0] === "inspect") return { code: 0, stdout: "ghcr.io/x/ghost-protocol:1.2.3\n" };
  return { code: 0 };
};

const never = (lines: string[][]) => {
  for (const line of lines) {
    expect(line.slice(0, 2)).not.toEqual(["volume", "rm"]);
    expect(line.join(" ")).not.toMatch(/\.updater|docker\.sock|volume rm/);
    if (line[0] === "rm") expect(line).toEqual(["rm", "-f", "gp-maple"]);
  }
};

const input = (chosen = [{ path: "/Users/ann/Documents" }]) => ({ slug: "maple", pubkey: KEY, chosen, signal: new AbortController().signal });

describe("Edit folders", () => {
  it("makes the container again from the choices, on the image it ran, and keeps the volume", async () => {
    const d = docker(usual());
    expect(await editFolders(d.start, fh, input())).toEqual({ kind: "done", shared: 1, left: [] });
    never(d.lines);
    const runs = d.lines.filter((l) => l[0] === "run");
    expect(runs).toHaveLength(1);
    const run = runs[0] as string[];
    expect(run).toContain("gp-maple-data:/data");
    expect(run).toContain("/Users/ann/Documents:/host/Users/ann/Documents");
    expect(run.join(" ")).not.toContain("Desktop");
    expect(run.at(-1)).toBe("ghcr.io/x/ghost-protocol:1.2.3");
    // The key is asked before anything goes.
    expect(d.lines.findIndex((l) => l.includes("status"))).toBeLessThan(d.lines.findIndex((l) => l[0] === "rm"));
  });

  it("refuses when the container answers with another key, or does not answer, and changes nothing", async () => {
    for (const answer of [{ code: 0, stdout: status("b".repeat(64)) }, { code: 1 }, { code: 0, stdout: "not json" }]) {
      const d = docker(usual((line) => (line.includes("status") ? answer : undefined)));
      expect((await editFolders(d.start, fh, input())).kind).toBe("refused");
      expect(d.lines.filter((l) => l[0] === "rm" || l[0] === "run")).toEqual([]);
    }
  });

  it("refuses, changing nothing, when the container cannot list its folders or docker cannot name the image", async () => {
    for (const o of [(l: string[]) => (l.includes("folders") ? { code: 1 } : undefined), (l: string[]) => (l[0] === "inspect" ? { code: 0, stdout: "--privileged" } : undefined)]) {
      const d = docker(usual(o));
      expect((await editFolders(d.start, fh, input())).kind).toBe("refused");
      expect(d.lines.filter((l) => l[0] === "rm" || l[0] === "run")).toEqual([]);
    }
  });

  it("a choice that needs a yes and has none is left out, said, and not mounted", async () => {
    const d = docker(usual());
    const r = await editFolders(d.start, fh, input([{ path: "/Users/ann/.ssh" }, { path: "/Users/ann/Documents" }]));
    expect(r).toMatchObject({ kind: "done", shared: 1 });
    expect(r.kind === "done" && r.left[0]).toMatch(/^\/Users\/ann\/\.ssh: .*not confirmed/);
    expect(d.lines.find((l) => l[0] === "run")?.join(" ")).not.toContain(".ssh");
  });

  it("goes back to the folders it had when the new container does not start, checked again, the forged one dropped", async () => {
    const d = docker(usual((line, runs) => (line[0] === "run" && runs === 1 ? { code: 125, stderr: "mounts denied: the path is not shared\n" } : undefined)));
    const r = await editFolders(d.start, fh, input());
    expect(r.kind).toBe("rolled-back");
    expect(r.kind === "rolled-back" && r.why).toContain("mounts denied");
    never(d.lines);
    const runs = d.lines.filter((l) => l[0] === "run");
    expect(runs).toHaveLength(2);
    const back = (runs[1] as string[]).join(" ");
    expect(back).toContain("/Users/ann/Desktop:/host/Users/ann/Desktop");
    expect(back).not.toContain("/etc");
    expect(back).not.toContain("Documents");
  });

  it("the way back keeps a folder that was shared after a yes (the user folder), as it had it", async () => {
    const withHome = 'GP_INTERFACE=1\nGP_FOLDERS=[{"host":"/Users/ann","path":"/host/Users/ann"}]\n';
    const d = docker(
      usual((line, runs) => {
        if (line[0] === "exec" && line.includes("folders")) return { code: 0, stdout: withHome };
        if (line[0] === "run" && runs === 1) return { code: 125, stderr: "no\n" };
        return undefined;
      }),
    );
    expect((await editFolders(d.start, fh, input())).kind).toBe("rolled-back");
    const back = (d.lines.filter((l) => l[0] === "run")[1] as string[]).join(" ");
    expect(back).toContain("/Users/ann:/host/Users/ann");
  });

  it("with no user folder known, Edit shares only the folders confirmed", async () => {
    const d = docker(usual());
    const noHome: FolderHost = { ...fh, home: async () => "" };
    const r = await editFolders(d.start, noHome, input([{ path: "/Users/ann/Documents" }, { path: "/Users/ann/Work", yes: true }]));
    expect(r).toMatchObject({ kind: "done", shared: 1 });
    expect(r.kind === "done" && r.left).toEqual([`/Users/ann/Documents: ${WARNINGS["no-home"]} (it was not confirmed)`]);
    const run = (d.lines.find((l) => l[0] === "run") as string[]).join(" ");
    expect(run).toContain("/Users/ann/Work:/host/Users/ann/Work");
    expect(run).not.toContain("Documents");
  });

  it("says the data is safe when neither start works", async () => {
    const d = docker(usual((line) => (line[0] === "run" ? { code: 125, stderr: "no\n" } : undefined)));
    const r = await editFolders(d.start, fh, input());
    expect(r.kind).toBe("failed");
    expect(r.kind === "failed" && r.why).toContain("gp-maple-data");
    never(d.lines);
  });

  it("parseFolders reads the GP_FOLDERS line and nothing else", () => {
    expect(parseFolders(OLD)).toHaveLength(2);
    expect(parseFolders('[{"host":"/a","path":"/host/a"}]')).toBeUndefined();
    expect(parseFolders("GP_INTERFACE=1\nGP_FOLDERS={}\n")).toBeUndefined();
    expect(parseFolders('GP_FOLDERS=[{"host":1},{"host":"/a","path":"/host/a"}]')).toEqual([{ host: "/a", path: "/host/a" }]);
  });
});

describe("Edit folders is offered only to an agent whose container Create made", () => {
  it("is offered where Buzz resolves folders, and never to a key-in-Buzz agent, whose container Buzz's keeper starts", () => {
    expect(offerEditFolders({ bridged: false, folders: true })).toBe(true);
    expect(offerEditFolders({ bridged: true, folders: true })).toBe(false);
    expect(offerEditFolders({ bridged: false, folders: false })).toBe(false);
    expect(offerEditFolders({ bridged: true, folders: false })).toBe(false);
  });

  it("is what the agent's tab asks before it draws the panel, with the tab's own answer to whether the agent is a key-in-Buzz one", async () => {
    const { readFileSync } = await import("node:fs");
    const tab = readFileSync(new URL("../../src/ui/AgentTab.tsx", import.meta.url), "utf8");
    const drawn = tab.split("<FoldersPanel ").length - 1;
    expect(drawn).toBe(1);
    expect(tab).toContain("{FoldersPanel && offerEditFolders({ bridged: isBridged, folders: true }) ? <FoldersPanel ");
    expect(tab).toContain("const isBridged = bridged?.is(agent) === true;");
  });
});
