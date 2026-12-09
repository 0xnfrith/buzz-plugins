import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

// test/local.sh and test/install/breaks.sh decide what runs: from GitHub or from the folder, which broken copies, which rustup folder, and they
// put plugin.js and the app checkout back. These cases run the real scripts in a stand-in tree: a scratch repository with a scratch origin, the
// app as a scratch git checkout, and stand-ins for everything they call (corepack, dev-env, rustup, cargo, run.sh, build-bridge.sh, ...), each of
// which writes what it was given to a log. Nothing is built or installed, and nothing reads the network.
const localSh = new URL("../local.sh", import.meta.url).pathname;
const breaksSh = new URL("../install/breaks.sh", import.meta.url).pathname;
const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) {
    spawnSync("chmod", ["-R", "u+w", dir]);
    rmSync(dir, { recursive: true, force: true });
  }
});

const sh = (file: string, body: string) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `#!/usr/bin/env bash\n${body}\n`);
  chmodSync(file, 0o755);
};
const git = (cwd: string, ...args: string[]) => {
  const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "init.defaultBranch=main", ...args], {
    cwd,
    encoding: "utf8",
    env: { PATH: process.env.PATH, HOME: cwd, GIT_CONFIG_NOSYSTEM: "1" },
  });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
};
// Each stand-in's line: its name and the variables that decide what runs.
const LOGGED = "INSTALL_SOURCE INSTALL_FOLDER INSTALL_REFERENCE INSTALL_REPOSITORY INSTALL_BREAKS_FROM_DISK_ONLY RUSTUP_HOME RUSTUP_TOOLCHAIN";
const logLine = (name: string) =>
  `{ printf '%s' ${name}; for v in ${LOGGED}; do [ -z "\${!v+x}" ] || printf ' %s=%s' "$v" "\${!v}"; done; printf ' args=%s\\n' "$*"; } >>"$STUB_LOG"`;

/** A stand-in tree: repo/ (with origin.git as its origin, on branch topic, pushed), the app checkout in state/buzz-app, and stand-ins in bin/. */
const tree = () => {
  const root = mkdtempSync(join(tmpdir(), "local-tree-"));
  made.push(root);
  const repo = join(root, "repo");
  const plugin = join(repo, "plugins/ghost-protocol");
  const state = join(root, "state");
  const app = join(state, "buzz-app");
  const bin = join(root, "bin");
  const log = join(root, "log");
  writeFileSync(log, "");

  // the app: a git checkout at a commit with the files local.sh reads; its packages are there already (ignored, kept)
  mkdirSync(app, { recursive: true });
  git(app, "init", "-q");
  writeFileSync(join(app, "package.json"), JSON.stringify({ packageManager: "pnpm@10.0.0" }));
  writeFileSync(join(app, "rust-toolchain.toml"), '[toolchain]\nchannel = "1.98.1"\nprofile = "minimal"\n');
  writeFileSync(join(app, ".gitignore"), "node_modules/\n");
  git(app, "add", "-A");
  git(app, "commit", "-qm", "app");
  const ref = git(app, "rev-parse", "HEAD");
  mkdirSync(join(app, "node_modules"));
  writeFileSync(join(state, "installed"), `${ref}\n`);

  // the repository: the workflow lines local.sh reads, local.sh and breaks.sh themselves, stand-ins for the scripts they call
  mkdirSync(join(repo, ".github/workflows"), { recursive: true });
  writeFileSync(join(repo, ".github/workflows/ghost-protocol-tests.yml"), `env:\n  BUZZ_APP_REF: ${ref}\njobs:\n  test:\n    steps:\n      - run: |\n          corepack prepare pnpm@9.9.9 --activate\n`);
  sh(join(repo, ".github/check-app-ref.sh"), "exit 0");
  mkdirSync(join(plugin, "test/install"), { recursive: true });
  copyFileSync(localSh, join(plugin, "test/local.sh"));
  chmodSync(join(plugin, "test/local.sh"), 0o755);
  writeFileSync(join(plugin, "plugin.js"), "the committed build\n");
  sh(join(plugin, "test/run.sh"), logLine("run.sh"));
  sh(join(plugin, "test/fake-docker-tests.sh"), logLine("fake-docker-tests.sh"));
  sh(join(plugin, "test/install/run.sh"), logLine("install/run.sh"));
  sh(join(plugin, "test/install/breaks.sh"), logLine("breaks.sh"));
  sh(join(plugin, "test/install/build-bridge.sh"), `${logLine("build-bridge.sh")}\necho /stand-in/bridge`);
  const origin = join(root, "origin.git");
  git(root, "init", "-q", "--bare", origin);
  git(repo, "init", "-q");
  git(repo, "checkout", "-qb", "topic");
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "plugin");
  git(repo, "remote", "add", "origin", origin);
  git(repo, "push", "-q", "origin", "topic");

  // stand-ins on the PATH: corepack (the build is STUB_BUILD: same, other or fail), dev-env with a Chromium folder, rustup with the
  // toolchains in STUB_TOOLCHAINS, cargo
  const browsers = join(root, "dev-env-browsers");
  mkdirSync(join(browsers, "chromium-1"), { recursive: true });
  sh(
    join(bin, "corepack"),
    `${logLine("corepack")}
if [ "$2 $3" = "run build" ]; then
  case \${STUB_BUILD:-same} in
    same) ;;
    other) echo "another build" >plugin.js ;;
    fail) echo "half a build" >plugin.js; exit 1 ;;
  esac
fi
exit 0`,
  );
  sh(join(bin, "dev-env"), `case "$1" in status) exit 0 ;; env) echo "DEV_ENV_APP_BROWSERS=${browsers}" ;; *) exit 9 ;; esac`);
  sh(
    join(bin, "rustup"),
    `${logLine("rustup")}
case "$1 $2" in
  "toolchain list") cat "$STUB_TOOLCHAINS" 2>/dev/null ;;
  "toolchain install") echo "$3-x86_64-unknown-linux-gnu" >>"$STUB_TOOLCHAINS" ;;
esac`,
  );
  sh(join(bin, "cargo"), "exit 0");
  const toolchains = join(root, "toolchains");
  writeFileSync(toolchains, "1.98.1-x86_64-unknown-linux-gnu\n");
  const rustupHome = join(root, "rustup-home");
  mkdirSync(join(rustupHome, "toolchains"), { recursive: true });

  const run = (part: string, env: Record<string, string> = {}) => {
    const tmp = join(root, "tmp");
    mkdirSync(tmp, { recursive: true });
    const r = spawnSync("bash", [join(plugin, "test/local.sh"), part], {
      cwd: root,
      encoding: "utf8",
      env: {
        PATH: [bin, dirname(process.execPath), "/usr/bin", "/bin"].join(":"),
        HOME: root,
        TMPDIR: tmp,
        GIT_CONFIG_NOSYSTEM: "1",
        GHOST_PROTOCOL_LOCAL_STATE: state,
        INSTALL_REPOSITORY: origin,
        RUSTUP_HOME: rustupHome,
        STUB_LOG: log,
        STUB_TOOLCHAINS: toolchains,
        ...env,
      },
    });
    const lines = readFileSync(log, "utf8").split("\n").filter(Boolean);
    writeFileSync(log, "");
    return { status: r.status, output: `${r.stdout}${r.stderr}`, lines, of: (name: string) => lines.filter((l) => l.startsWith(`${name} `)), tmp };
  };
  return { root, repo, plugin, app, state, origin, toolchains, rustupHome, run };
};

describe("test/local.sh in a stand-in tree", () => {
  it("installs from GitHub, broken copies and all, when origin is the repository the check reads and the branch is pushed at this commit", () => {
    const t = tree();
    const r = t.run("install");
    expect(r.status, r.output).toBe(0);
    expect(r.output).toContain("the branch topic is pushed at this commit: the plugin is installed from GitHub, as CI does");
    expect(r.of("install/run.sh")).toEqual([`install/run.sh INSTALL_SOURCE=git INSTALL_REFERENCE=topic INSTALL_REPOSITORY=${t.origin} RUSTUP_HOME=${t.rustupHome} RUSTUP_TOOLCHAIN=1.98.1 args=${t.app}`]);
    // breaks.sh gets no INSTALL_SOURCE (each copy sets its own) and runs every copy
    expect(r.of("breaks.sh")).toEqual([`breaks.sh INSTALL_REFERENCE=topic INSTALL_REPOSITORY=${t.origin} RUSTUP_HOME=${t.rustupHome} RUSTUP_TOOLCHAIN=1.98.1 args=${t.app}`]);
    expect(r.output).not.toContain("not run:");
  });

  it("installs from the folder, and leaves out the copies that read GitHub, when the branch is not pushed at this commit", () => {
    const t = tree();
    writeFileSync(join(t.plugin, "README.md"), "a change\n");
    git(t.repo, "add", "-A");
    git(t.repo, "commit", "-qm", "not pushed");
    const r = t.run("install");
    expect(r.status, r.output).toBe(0);
    expect(r.of("install/run.sh")[0]).toMatch(new RegExp(`^install/run\\.sh INSTALL_SOURCE=folder INSTALL_FOLDER=${t.plugin} INSTALL_REPOSITORY=\\S+ INSTALL_BREAKS_FROM_DISK_ONLY=1 `));
    expect(r.of("breaks.sh")[0]).toMatch(/^breaks\.sh INSTALL_REPOSITORY=\S+ INSTALL_BREAKS_FROM_DISK_ONLY=1 /);
    expect(r.output).toMatch(/not run: the install from GitHub and the two broken copies that read GitHub did not run: this branch is not pushed at this commit/);
  });

  it("counts a change to the plugin that is not committed as not pushed", () => {
    const t = tree();
    writeFileSync(join(t.plugin, "plugin.js"), "changed, not committed\n");
    const r = t.run("install");
    expect(r.of("install/run.sh")[0]).toMatch(/INSTALL_SOURCE=folder /);
  });

  it("installs from the folder on a fork: origin is not the repository the check reads, though the branch is pushed there", () => {
    const t = tree();
    for (const reads of ["https://github.com/someone/buzz-plugins", "https://github.com/0xnfrith/buzz-plugins"]) {
      const r = t.run("install", { INSTALL_REPOSITORY: reads });
      expect(r.status, r.output).toBe(0);
      expect(r.of("install/run.sh")[0]).toMatch(/INSTALL_SOURCE=folder .*INSTALL_BREAKS_FROM_DISK_ONLY=1 /);
      expect(r.output).toContain(`this checkout's origin (${t.origin}) is not the repository the install check reads (${reads})`);
    }
    // the default is the upstream repository, and its https, ssh and scp forms are the same repository
    for (const url of ["https://github.com/0xnfrith/buzz-plugins.git", "git@github.com:0xnfrith/buzz-plugins.git", "ssh://git@github.com/0xnfrith/buzz-plugins"]) {
      git(t.repo, "remote", "set-url", "origin", url);
      const r = t.run("install", { INSTALL_REPOSITORY: "" });
      expect(r.output, url).not.toContain("is not the repository the install check reads");
      expect(r.of("install/run.sh")[0], url).toMatch(/^install\/run\.sh INSTALL_SOURCE=git INSTALL_REFERENCE=topic /); // origin/topic is this commit
    }
  });

  it("keeps an INSTALL_SOURCE the caller gives", () => {
    const t = tree();
    const r = t.run("install", { INSTALL_SOURCE: "folder", INSTALL_FOLDER: "/elsewhere" });
    expect(r.of("install/run.sh")[0]).toMatch(/^install\/run\.sh INSTALL_SOURCE=folder INSTALL_FOLDER=\/elsewhere INSTALL_REPOSITORY=/);
    expect(r.output).not.toMatch(/is installed from/);
  });

  it("uses the machine's toolchain when it has the channel, and tells rustup and the bridge build which one", () => {
    const t = tree();
    const r = t.run("install");
    expect(r.lines.filter((l) => l.startsWith("rustup ") && l.includes("args=toolchain install"))).toEqual([]);
    expect(r.of("build-bridge.sh")).toEqual([`build-bridge.sh INSTALL_REPOSITORY=${t.origin} RUSTUP_HOME=${t.rustupHome} RUSTUP_TOOLCHAIN=1.98.1 args=${t.app}`]);
  });

  it("installs a missing channel into the machine's rustup folder when it may write it", () => {
    const t = tree();
    writeFileSync(t.toolchains, "");
    const r = t.run("install");
    expect(r.status, r.output).toBe(0);
    expect(r.lines).toContain(`rustup INSTALL_REPOSITORY=${t.origin} RUSTUP_HOME=${t.rustupHome} args=toolchain install 1.98.1 --profile minimal`);
    expect(r.output).not.toContain("is not this user's to write");
  });

  it.skipIf(process.getuid?.() === 0)("installs a missing channel into a rustup folder of its own when the machine's is not this user's to write", () => {
    const t = tree();
    writeFileSync(t.toolchains, "");
    chmodSync(join(t.rustupHome, "toolchains"), 0o555);
    chmodSync(t.rustupHome, 0o555);
    const r = t.run("install");
    expect(r.status, r.output).toBe(0);
    const own = join(t.state, "rustup");
    expect(r.output).toContain(`this machine's rustup folder ${t.rustupHome} has no toolchain 1.98.1 and is not this user's to write: it goes in ${own}`);
    expect(r.lines).toContain(`rustup INSTALL_REPOSITORY=${t.origin} RUSTUP_HOME=${own} args=toolchain install 1.98.1 --profile minimal`);
    expect(r.of("install/run.sh")[0]).toContain(` RUSTUP_HOME=${own} RUSTUP_TOOLCHAIN=1.98.1 `);
    expect(existsSync(own)).toBe(true);
  });

  it("puts the app checkout back at the pin: a file a run before left there is gone, its packages stay", () => {
    const t = tree();
    writeFileSync(join(t.app, "left-behind.spec.mjs"), "from a run before\n");
    writeFileSync(join(t.app, "package.json"), "changed\n");
    const r = t.run("browser");
    expect(r.status, r.output).toBe(0);
    expect(existsSync(join(t.app, "left-behind.spec.mjs"))).toBe(false);
    expect(readFileSync(join(t.app, "package.json"), "utf8")).toContain("pnpm@10.0.0");
    expect(existsSync(join(t.app, "node_modules"))).toBe(true);
    expect(r.of("run.sh")).toHaveLength(1);
  });

  it("puts plugin.js back as it was, and leaves no copy behind, whether the build writes the same, writes something else or fails", () => {
    for (const [build, status, says] of [
      ["same", 0, null],
      ["other", 1, "plugin.js is not the build of src/"],
      ["fail", 1, null],
    ] as const) {
      const t = tree();
      const r = t.run("unit", { STUB_BUILD: build });
      expect(r.status, `${build}: ${r.output}`).toBe(status);
      if (says) expect(r.output).toContain(says);
      expect(readFileSync(join(t.plugin, "plugin.js"), "utf8"), build).toBe("the committed build\n");
      expect(readdirSync(r.tmp), build).toEqual([]);
      expect(r.lines.some((l) => l.startsWith("corepack ") && l.endsWith("args=pnpm@9.9.9 run build")), build).toBe(true);
    }
  });
});

describe("test/install/breaks.sh in a stand-in tree", () => {
  /** breaks.sh beside a stand-in run.sh (which fails the two GitHub copies with their own words, and passes the others), make-breaks.mjs and build-bridge.sh. */
  const breaks = (env: Record<string, string>) => {
    const root = mkdtempSync(join(tmpdir(), "breaks-tree-"));
    made.push(root);
    const install = join(root, "plugins/ghost-protocol/test/install");
    mkdirSync(install, { recursive: true });
    copyFileSync(breaksSh, join(install, "breaks.sh"));
    chmodSync(join(install, "breaks.sh"), 0o755);
    const log = join(root, "log");
    writeFileSync(log, "");
    sh(
      join(install, "run.sh"),
      `${logLine("run.sh")}
case "\${INSTALL_REPOSITORY:-}\${INSTALL_COMMIT_OVERRIDE:-}" in
  *github.invalid*) printf 'retrying the clone once\\nCould not resolve host\\n[network] the Git importer could not reach GitHub, twice\\n'; exit 1 ;;
  ?*) echo '[commit] the importer read another commit'; exit 1 ;;
esac`,
    );
    sh(join(install, "build-bridge.sh"), "echo /stand-in/bridge");
    writeFileSync(join(install, "make-breaks.mjs"), "process.stdout.write('control\\t-\\n');\n");
    const app = join(root, "app");
    mkdirSync(app);
    const r = spawnSync("bash", [join(install, "breaks.sh"), app], {
      encoding: "utf8",
      env: { PATH: [dirname(process.execPath), "/usr/bin", "/bin"].join(":"), HOME: root, STUB_LOG: log, ...env },
    });
    return { status: r.status, output: `${r.stdout}${r.stderr}`, lines: readFileSync(log, "utf8").split("\n").filter(Boolean) };
  };

  it("runs the copies from disk and the two that read GitHub", () => {
    const r = breaks({});
    expect(r.status, r.output).toBe(0);
    expect(r.lines).toHaveLength(3);
    expect(r.lines[1]).toContain("INSTALL_REPOSITORY=https://github.invalid/0xnfrith/buzz-plugins");
    expect(r.output).toMatch(/\| github-unreachable \| failed at its step, as it must/);
    expect(r.output).toMatch(/\| commit-mismatch \| failed at its step, as it must/);
  });

  it("leaves out the two that read GitHub, and says so, with INSTALL_BREAKS_FROM_DISK_ONLY=1", () => {
    const r = breaks({ INSTALL_BREAKS_FROM_DISK_ONLY: "1" });
    expect(r.status, r.output).toBe(0);
    expect(r.lines).toHaveLength(1);
    expect(r.lines[0]).toMatch(/^run\.sh INSTALL_SOURCE=folder INSTALL_FOLDER=\S+\/copies\/control INSTALL_BREAKS_FROM_DISK_ONLY=1 /);
    expect(r.output).toContain("The two copies that read GitHub did not run (INSTALL_BREAKS_FROM_DISK_ONLY).");
    expect(r.output).not.toMatch(/github-unreachable|commit-mismatch/);
  });
});
