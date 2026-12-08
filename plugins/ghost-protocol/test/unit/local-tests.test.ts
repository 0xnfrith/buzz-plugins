import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

// test/local.sh runs the plugin's tests on a machine with `dev-env`, the way the workflow does. These cases stop it before it builds or installs
// anything: a stand-in `dev-env` answers as a machine would, and the state folder is a scratch one.
const script = new URL("../local.sh", import.meta.url).pathname;
const repo = join(dirname(script), "..", "..", "..");
const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** Runs local.sh with a PATH of node's and git's folders and, when given, a stand-in dev-env whose `status` exits with `status` and whose `env` prints `env`. */
const run = (args: string[], devEnv?: { status: number; env: string }) => {
  const root = mkdtempSync(join(tmpdir(), "local-tests-"));
  made.push(root);
  const bin = join(root, "bin");
  mkdirSync(bin);
  if (devEnv) {
    writeFileSync(join(bin, "dev-env"), `#!/bin/sh\ncase "$1" in status) exit ${devEnv.status} ;; env) printf '%s' '${devEnv.env}' ;; *) exit 9 ;; esac\n`);
    chmodSync(join(bin, "dev-env"), 0o755);
  }
  const path = [bin, dirname(process.execPath), "/usr/bin", "/bin"].join(":");
  const { status, stdout, stderr } = spawnSync("bash", [script, ...args], {
    encoding: "utf8",
    env: { PATH: path, HOME: root, GHOST_PROTOCOL_LOCAL_STATE: join(root, "state") },
  });
  return { status, output: `${stdout}${stderr}`, root };
};

describe("test/local.sh", () => {
  it("takes one part, or none, and nothing else", () => {
    for (const args of [["everything"], ["unit", "browser"], ["--all"]]) {
      const r = run(args);
      expect(r.status, args.join(" ")).toBe(2);
      expect(r.output).toMatch(/usage: .*local\.sh \[unit \| browser \| install \| all\]/);
    }
  });

  it("refuses the install check at once on a machine with no rustup or cargo, before the unit tests or the browser suite run", () => {
    for (const part of ["install", "all"]) {
      const r = run([part]);
      expect(r.status, part).toBe(3);
      expect(r.output).toMatch(/the install check builds bridge\.rs with cargo through rustup, and this machine has no rustup and no cargo: install rustup/);
      expect(r.output).not.toMatch(/====/);
    }
  });

  it("says it needs dev-env when there is none, before it writes anything", () => {
    for (const part of ["browser"]) {
      const r = run([part]);
      expect(r.status, part).toBe(3);
      expect(r.output).toMatch(/needs dev-env on the PATH/);
    }
  });

  it("says to run `dev-env up` when the stack is not up", () => {
    const r = run(["browser"], { status: 1, env: "" });
    expect(r.status).toBe(3);
    expect(r.output).toMatch(/dev-env's stack is not up: run 'dev-env up' first/);
  });

  it("says so when dev-env's stack has no Buzz app on this machine", () => {
    const r = run(["browser"], { status: 0, env: "DEV_ENV_ORDER_URL=http://127.0.0.1:1\nDEV_ENV_RELAY_URL=ws://127.0.0.1:3000\n" });
    expect(r.status).toBe(3);
    expect(r.output).toMatch(/has no Buzz app/);
  });

  it("reads the pnpm and the app commit that the workflow pins, so the two cannot drift apart", () => {
    const workflow = readFileSync(join(repo, ".github/workflows/ghost-protocol-tests.yml"), "utf8");
    expect(workflow).toMatch(/^ {2}BUZZ_APP_REF: [0-9a-f]{40}$/m);
    expect(workflow).toMatch(/^ +corepack prepare pnpm@[0-9][0-9.]* --activate$/m);
    const text = readFileSync(script, "utf8");
    expect(text).toContain(`sed -n 's/^  BUZZ_APP_REF: \\([0-9a-f]\\{40\\}\\)$/\\1/p' "$repo/.github/workflows/ghost-protocol-tests.yml"`);
    // the same scripts as the workflow's jobs, and never a write to dev-env's own checkout
    for (const used of ['"$here/run.sh" "$APP"', '"$here/install/run.sh" "$APP"', '"$here/install/breaks.sh" "$APP"', '"$here/fake-docker-tests.sh"']) expect(text).toContain(used);
    expect(text).not.toMatch(/DEV_ENV_APP_DIR/);
  });
});
