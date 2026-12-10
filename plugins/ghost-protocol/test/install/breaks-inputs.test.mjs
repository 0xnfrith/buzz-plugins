// breaks-inputs.sh: the list of what the install check's broken copies read (INPUTS), held to what they really read, and the choice it makes
// for a change, in made-up git repositories. The `test` job of .github/workflows/ghost-protocol-tests.yml runs it on every change to the plugin.
// Run by hand from the repository's root: node --test plugins/ghost-protocol/test/install/breaks-inputs.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const plugin = join(here, "..", "..");
const repo = join(plugin, "..", "..");
const script = join(here, "breaks-inputs.sh");
const WORKFLOW = ".github/workflows/ghost-protocol-tests.yml";
const HARNESS = "plugins/ghost-protocol/test/install/";
const PLUGIN = "plugins/ghost-protocol/";
// The one file the copies read that is not an input, and why: breaks-inputs.sh's header says it in full.
const NOT_AN_INPUT = ["plugin.js"];

const inputs = () => {
  const result = spawnSync("bash", [script, "--list"], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.split("\n").filter(Boolean);
};
// The plugin's own files, by name relative to its folder, outside the harness and the source it is built from.
const pluginFiles = () => {
  const result = spawnSync("git", ["-C", plugin, "ls-files", "-z", "--", "."], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.split("\0").filter((file) => file && !file.startsWith("test/") && !file.startsWith("src/"));
};

// The fs calls the trace below wraps. It sees nothing else, so make-breaks.mjs is held to these (and to calls that only write) by a test.
const TRACED = ["readFileSync", "copyFileSync", "existsSync", "statSync", "lstatSync", "openSync", "readdirSync", "cpSync", "createReadStream"];
const WRITE_ONLY = ["mkdirSync", "writeFileSync"];

/** The plugin's files that make-breaks.mjs opens when it makes the copies, by watching its every read of the disk. */
function readByMakeBreaks() {
  const out = mkdtempSync(join(tmpdir(), "breaks-inputs-"));
  const trace = join(out, "trace.txt");
  const hook = join(out, "hook.mjs");
  // Every fs call that takes a path is wrapped before make-breaks.mjs is loaded, and its named imports are synced to the wrapped ones.
  writeFileSync(
    hook,
    `import fs from "node:fs"; import { syncBuiltinESMExports } from "node:module";
const append = fs.appendFileSync;
for (const name of ${JSON.stringify(TRACED)}) {
  const original = fs[name];
  fs[name] = function (p, ...rest) { append(${JSON.stringify(trace)}, String(p) + "\\n"); return original.call(this, p, ...rest); };
}
syncBuiltinESMExports();`,
  );
  try {
    const result = spawnSync("node", ["--import", hook, join(here, "make-breaks.mjs"), plugin, join(out, "copies")], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    const read = new Set();
    for (const line of readFileSync(trace, "utf8").split("\n").filter(Boolean)) {
      const name = relative(plugin, line);
      if (!name.startsWith("..") && name !== "" && existsSync(line) && statSync(line).isFile()) read.add(name);
    }
    return read;
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

/** The plugin's files that the harness names in its text (run.sh's $plugin/manifest.json, the spec's join(committedDir, "manifest.json"), ...). */
function namedByTheHarness() {
  const harness = readdirSync(here).filter((name) => !name.startsWith("breaks-inputs."));
  const text = harness.map((name) => readFileSync(join(here, name), "utf8")).join("\n");
  const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new Set(pluginFiles().filter((file) => new RegExp(`(^|[^\\w.-])${escape(file)}($|[^\\w-])`).test(text)));
}

test("make-breaks.mjs reads the disk only through calls the trace sees: node:fs's traced calls and its writes, node:path, and nothing else", () => {
  const text = readFileSync(join(here, "make-breaks.mjs"), "utf8");
  const imports = [...text.matchAll(/^import\s+(?:\{([^}]*)\}|(\S+))\s+from\s+"([^"]+)";$/gm)];
  const lines = text.split("\n").filter((line) => /^\s*import\b/.test(line));
  assert.equal(imports.length, lines.length, `an import the test cannot read: ${lines.join(" | ")}`);
  const why = "the trace in this file wraps only these sync calls: a read through fs/promises, a callback, a child process or another module would not be seen, and INPUTS could miss a file";
  for (const [, names, whole, from] of imports) {
    assert.ok(["node:fs", "node:path"].includes(from), `make-breaks.mjs imports ${from}: ${why}`);
    assert.equal(whole, undefined, `make-breaks.mjs imports all of ${from}: name each call, so this test can hold them (${why})`);
    if (from === "node:fs") for (const name of names.split(",").map((n) => n.trim()).filter(Boolean)) assert.ok([...TRACED, ...WRITE_ONLY].includes(name), `make-breaks.mjs uses fs.${name}: ${why}`);
  }
  assert.doesNotMatch(text, /\bimport\s*\(|\brequire\s*\(|process\.binding/, `make-breaks.mjs loads a module at run time: ${why}`);
});

test("INPUTS is exactly what the broken copies read: the harness, the plugin's files they read but plugin.js, and the workflow", () => {
  const read = new Set([...readByMakeBreaks(), ...namedByTheHarness()]);
  // The derivations found something: an empty trace would make the rest of this test pass on nothing.
  for (const file of ["manifest.json", "plugin.js", "README.md", "icon.png", "LICENSE"]) assert.ok(read.has(file), `${file} is read by the broken copies, and the test did not see it`);
  const list = inputs();
  const expected = [HARNESS, ...[...read].filter((file) => !NOT_AN_INPUT.includes(file)).map((file) => PLUGIN + file), WORKFLOW].sort();
  assert.deepEqual([...list].sort(), expected, "breaks-inputs.sh's INPUTS is not the files the broken copies read: add what is missing there (or to NOT_AN_INPUT here, with the reason in its header), and take out what they no longer read");
  assert.equal(new Set(list).size, list.length, "INPUTS names a file twice");
});

test("every input is there, as a folder when it ends in / and a file when not", () => {
  for (const input of inputs()) {
    const path = join(repo, input);
    assert.ok(existsSync(path), `${input} is in INPUTS and is not in the repository`);
    assert.equal(statSync(path).isDirectory(), input.endsWith("/"), `${input}: a folder ends in /, a file does not`);
  }
});

test("the workflow in INPUTS is the one that defines BUZZ_APP_REF and runs breaks.sh, gated by breaks-inputs.sh; the real install and make-breaks.mjs are not gated", () => {
  const text = readFileSync(join(repo, WORKFLOW), "utf8");
  assert.match(text, /^  BUZZ_APP_REF: [0-9a-f]{40}/m);
  const install = text.slice(text.indexOf("\n  install:\n"));
  const step = (name) => {
    const at = install.indexOf(`- name: ${name}`);
    assert.notEqual(at, -1, `the install job has no step "${name}"`);
    const next = install.indexOf("\n      - ", at + 1);
    return install.slice(at, next === -1 ? undefined : next);
  };
  assert.match(step("Do the broken copies need to run"), /id: breaks\b[\s\S]*plugins\/ghost-protocol\/test\/install\/breaks-inputs\.sh/);
  // A shallow checkout has no base to diff against, so the script would run every copy, and nothing would fail.
  const checkout = install.slice(0, install.indexOf("- name: Do the broken copies need to run"));
  assert.match(checkout, /actions\/checkout@[\s\S]*\n          fetch-depth: 0\b/, "the install job's checkout has the whole history (fetch-depth: 0), so the base of the change is there");
  assert.match(step("Install check on broken copies of the plugin"), /if: \$\{\{ !cancelled\(\) && steps\.breaks\.outputs\.run == 'true' \}\}/);
  const control = step("Install check, from GitHub");
  assert.doesNotMatch(control, /^\s+if:/m, "the real install has no condition: it runs on every change to the plugin");
  // The test job runs its steps through tools/check/check ghost-protocol/test, the command a builder runs: the commands are there.
  const unit = text.slice(text.indexOf("\n  test:\n"), text.indexOf("\n  fake-docker-macos:\n"));
  assert.match(unit, /^ +run: tools\/check\/check ghost-protocol\/test$/m, "the test job runs tools/check/check ghost-protocol/test");
  const check = readFileSync(join(repo, "tools/check/check"), "utf8");
  const job = check.slice(check.indexOf("\n    ghost-protocol/test)"), check.indexOf("\n    ghostty-terminal/test)"));
  assert.match(job, /node test\/install\/make-breaks\.mjs \. /, "the test job makes the broken copies on every change, so a break that no longer applies to plugin.js fails there");
  assert.match(job, /node --test test\/install\/breaks-inputs\.test\.mjs/);
});

// ---- the choice, in made-up repositories ----

const repository = () => {
  const dir = mkdtempSync(join(tmpdir(), "breaks-inputs-repo-"));
  const git = (...args) => {
    const result = spawnSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd: dir, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  git("init", "-q", "--initial-branch=main");
  const commit = (files = {}, deleted = []) => {
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      writeFileSync(join(dir, name), text);
    }
    for (const name of deleted) git("rm", "-q", "--", name);
    git("add", "-A");
    git("commit", "-q", "--allow-empty", "-m", "change");
    return git("rev-parse", "HEAD");
  };
  return { dir, git, commit, done: () => rmSync(dir, { recursive: true, force: true }) };
};
const choose = (dir, EVENT, BASE, HEAD) => {
  const out = `${dir}.output`;
  writeFileSync(out, "");
  const result = spawnSync("bash", [script], { cwd: dir, encoding: "utf8", env: { PATH: process.env.PATH, HOME: process.env.HOME, EVENT, BASE, HEAD, GITHUB_OUTPUT: out } });
  const written = readFileSync(out, "utf8");
  rmSync(out, { force: true });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(written, /^run=(true|false)\n$/);
  return { run: written === "run=true\n", log: result.stdout };
};
const start = Object.fromEntries([...inputs().filter((input) => !input.endsWith("/")), `${HARNESS}run.sh`, `${PLUGIN}src/index.ts`, `${PLUGIN}plugin.js`, "CONTRIBUTING.md"].map((file) => [file, "start\n"]));
const pullRequest = (files, deleted = []) => {
  const repo = repository();
  try {
    const before = repo.commit(start);
    const after = repo.commit(files, deleted);
    return choose(repo.dir, "pull_request", before, after);
  } finally {
    repo.done();
  }
};

test("a pull request that changes the plugin's source (and its build) only, or nothing they read, skips the broken copies", () => {
  const src = pullRequest({ [`${PLUGIN}src/index.ts`]: "changed\n", [`${PLUGIN}plugin.js`]: "rebuilt\n" });
  assert.equal(src.run, false);
  assert.match(src.log, /skipped, none of their inputs changed/);
  assert.equal(pullRequest({ "CONTRIBUTING.md": "changed\n", [`${PLUGIN}src/new.ts`]: "new\n" }).run, false);
  // A name that is an input with more after it is not that input.
  assert.equal(pullRequest({ [`${PLUGIN}manifest.json.bak`]: "x\n", [`${PLUGIN}test/installer/x`]: "x\n" }).run, false);
});

test("a pull request that changes, adds or deletes any input runs them, and says which file", () => {
  for (const input of inputs()) {
    const file = input.endsWith("/") ? `${input}run.sh` : input;
    const changed = pullRequest({ [file]: "changed\n" });
    assert.equal(changed.run, true, input);
    assert.match(changed.log, new RegExp(`run, ${file.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} changed`));
    assert.equal(pullRequest({}, [file]).run, true, `${input} deleted`);
  }
  assert.equal(pullRequest({ [`${HARNESS}new-helper.mjs`]: "new\n" }).run, true, "a new file of the harness");
});

test("a pull request that is behind main reads only its own changes: main's later change to an input does not run them", () => {
  const repo = repository();
  try {
    const fork = repo.commit(start);
    repo.git("checkout", "-q", "-b", "change");
    const head = repo.commit({ [`${PLUGIN}src/index.ts`]: "changed\n", [`${PLUGIN}plugin.js`]: "rebuilt\n" });
    repo.git("checkout", "-q", "main");
    const main = repo.commit({ [`${PLUGIN}manifest.json`]: "main moved on\n", [`${HARNESS}run.sh`]: "main moved on\n" });
    assert.notEqual(repo.git("merge-base", main, head), main, "the pull request is behind main");
    assert.equal(repo.git("merge-base", main, head), fork);
    assert.equal(choose(repo.dir, "pull_request", main, head).run, false);
  } finally {
    repo.done();
  }
});

test("an input moved to a place that is not an input runs them: the old name counts as changed", () => {
  for (const [from, to] of [[`${HARNESS}run.sh`, `${PLUGIN}test/run-install.sh`], [`${PLUGIN}manifest.json`, `${PLUGIN}src/manifest.json`]]) {
    const repo = repository();
    try {
      const before = repo.commit(start);
      repo.git("mv", from, to);
      const after = repo.commit();
      const moved = choose(repo.dir, "pull_request", before, after);
      assert.equal(moved.run, true, `${from} moved to ${to}`);
      assert.match(moved.log, new RegExp(`run, ${from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} changed`));
    } finally {
      repo.done();
    }
  }
});

test("a push to main, a run by hand and a merge group with an input run them; a merge group without one does not", () => {
  const repo = repository();
  try {
    const before = repo.commit(start);
    const src = repo.commit({ [`${PLUGIN}src/index.ts`]: "changed\n" });
    const push = choose(repo.dir, "push", before, src);
    assert.equal(push.run, true);
    assert.match(push.log, /run, a push to main is always checked in full\.$/m);
    assert.match(choose(repo.dir, "workflow_dispatch", "", "").log, /run, run by hand \(workflow_dispatch\)\.$/m);
    assert.equal(choose(repo.dir, "", "", "").run, true);
    assert.equal(choose(repo.dir, "merge_group", before, src).run, false);
    const manifest = repo.commit({ [`${PLUGIN}manifest.json`]: "changed\n" });
    assert.equal(choose(repo.dir, "merge_group", src, manifest).run, true);
  } finally {
    repo.done();
  }
});

test("a pull request whose base is not in the history, or is zeros, runs them", () => {
  const repo = repository();
  try {
    repo.commit(start);
    const head = repo.commit({ [`${PLUGIN}src/index.ts`]: "changed\n" });
    assert.equal(choose(repo.dir, "pull_request", "1234567890123456789012345678901234567890", head).run, true);
    assert.equal(choose(repo.dir, "pull_request", "0".repeat(40), head).run, true);
    assert.equal(choose(repo.dir, "merge_group", "", head).run, true);
  } finally {
    repo.done();
  }
});
