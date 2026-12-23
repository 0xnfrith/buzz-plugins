// Tests of the image pin tool (.github/gp-pin/pin.mjs) and the shape of .github/workflows/gp-pin.yml. node:test, no network, no key.
//   node --test .github/gp-pin/
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, cpSync, writeFileSync, mkdirSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import {
  ROOT, RULES, PIN_FILES, parseRef, compareVersions, moveTexts, pinOfManifest, pinOfGetSh, pickTarget, decide, prText, holdTitle, readyTitle,
} from "./pin.mjs";

const PIN = join(dirname(new URL(import.meta.url).pathname), "pin.mjs");
const read = (f) => readFileSync(join(ROOT, f), "utf8");
const files = [...new Set(RULES.map((r) => r.file))];
const tree = () => Object.fromEntries(files.map((f) => [f, read(f)]));
const MAIN = pinOfManifest(read("plugins/ghost-protocol/manifest.json"));
const main = parseRef(MAIN);
const bump = (v) => v.split(".").map((n, i) => (i === 1 ? Number(n) + 1 : i === 2 ? 0 : Number(n))).join(".");
const NEXT = `ghcr.io/0xnfrith/ghost-protocol:${bump(main.version)}@sha256:${"ab".repeat(32)}`;

test("every rule finds its place exactly once in this tree, so a rewording that loses one is red here", () => {
  const texts = tree();
  for (const rule of RULES) {
    const needle = rule.find(main);
    assert.equal(texts[rule.file].split(needle).length - 1, 1, `${rule.file}: ${needle}`);
  }
});

test("the manifest's pin is a full reference, and the rules cover the files the hand moves changed", () => {
  assert.match(MAIN, /^ghcr\.io\/0xnfrith\/ghost-protocol:\d+\.\d+\.\d+@sha256:[0-9a-f]{64}$/);
  assert.deepEqual(PIN_FILES, [
    "README.md",
    "plugins/ghost-protocol/README.md",
    "plugins/ghost-protocol/manifest.json",
    "plugins/ghost-protocol/plugin.js",
    "plugins/ghost-protocol/src/gp/constants.ts",
    "plugins/ghost-protocol/test/unit/image.test.ts",
    "plugins/ghost-protocol/test/unit/manifest.test.ts",
  ]);
});

test("a move changes every rule's file, leaves no trace of the old pin in a rule's place, and moving back gives the tree back", () => {
  const before = tree();
  const moved = moveTexts(before, MAIN, NEXT);
  for (const f of files) assert.notEqual(moved[f], before[f], f);
  assert.equal(pinOfManifest(moved["plugins/ghost-protocol/manifest.json"]), NEXT);
  for (const rule of RULES) assert.equal(moved[rule.file].split(rule.find(parseRef(NEXT))).length - 1, 1, rule.file);
  assert.deepEqual(moveTexts(moved, NEXT, MAIN), before);
  for (const f of files) assert.ok(!moved[f].includes(MAIN), `${f} still names the old reference`);
});

test("a rule that does not match once stops the whole move, naming it", () => {
  const texts = tree();
  texts["plugins/ghost-protocol/README.md"] = texts["plugins/ghost-protocol/README.md"].replace(`and not a placeholder`, `and no placeholder`);
  assert.throws(() => moveTexts(texts, MAIN, NEXT), /plugins\/ghost-protocol\/README\.md: .* is there 0 times, not once[\s\S]*nothing changed|nothing changed[\s\S]*README/);
  const twice = tree();
  twice["README.md"] += `\nnames the public v${main.version} image, the one that release's`;
  assert.throws(() => moveTexts(twice, MAIN, NEXT), /README\.md: .* is there 2 times/);
  assert.throws(() => moveTexts(tree(), MAIN, MAIN), /already/);
});

test("references: only the public image, a three-part version and a full digest", () => {
  for (const bad of ["", "ghcr.io/0xnfrith/ghost-protocol:0.22.0", `ghcr.io/0xnfrith/ghost-protocol@sha256:${"a".repeat(64)}`, `ghcr.io/other/ghost-protocol:1.0.0@sha256:${"a".repeat(64)}`,
    `ghcr.io/0xnfrith/ghost-protocol:1.0@sha256:${"a".repeat(64)}`, `ghcr.io/0xnfrith/ghost-protocol:1.0.0@sha256:${"A".repeat(64)}`, `${NEXT}\n`]) {
    assert.throws(() => parseRef(bad), /not a pinned/, JSON.stringify(bad));
  }
  assert.equal(compareVersions("0.22.0", "0.9.10"), 1);
  assert.equal(compareVersions("1.0.0", "1.0.0"), 0);
  assert.equal(compareVersions("0.22.1", "0.23.0"), -1);
});

test("get.sh: exactly one reference, of the tag's own version", () => {
  const d = "c".repeat(64);
  assert.equal(pinOfGetSh(`IMAGE="\${GP_IMAGE:-ghcr.io/0xnfrith/ghost-protocol:0.23.0@sha256:${d}}"\n`, "v0.23.0"), `ghcr.io/0xnfrith/ghost-protocol:0.23.0@sha256:${d}`);
  assert.throws(() => pinOfGetSh(`ghcr.io/0xnfrith/ghost-protocol:0.22.0@sha256:${d}`, "v0.23.0"), /pins version 0\.22\.0/);
  assert.throws(() => pinOfGetSh(`ghcr.io/0xnfrith/ghost-protocol:0.23.0@sha256:${d} ghcr.io/0xnfrith/ghost-protocol:0.23.0@sha256:${"e".repeat(64)}`, "v0.23.0"), /2 image references/);
  assert.throws(() => pinOfGetSh("no pin", "v0.23.0"), /0 image references/);
});

const promoted = (v) => ({ tag_name: `v${v}`, draft: false, prerelease: false, body: `GHOST Protocol v${v}. Promoted on 2026-12-08, after one of our own agents had run it cleanly for 1 h 2 min.\n\nnotes` });
const pre = (v) => ({ tag_name: `v${v}`, draft: false, prerelease: true, body: `GHOST Protocol v${v}. A pre-release until one of our own agents has run it cleanly.` });

test("the target: the highest promoted release, or a pre-release above it; never a draft, a withdrawn one, or a full one without the promotion line", () => {
  assert.equal(pickTarget([]), null);
  assert.equal(pickTarget([promoted("0.22.0"), pre("0.21.0"), pre("0.20.0")]).tag, "v0.22.0");
  const t = pickTarget([pre("0.23.0"), promoted("0.22.0")]);
  assert.equal(t.tag, "v0.23.0");
  assert.equal(t.prerelease, true);
  assert.equal(pickTarget([{ ...pre("0.24.0"), body: "WITHDRAWN: broke sign-in\n" }, promoted("0.22.0")]).tag, "v0.22.0");
  assert.equal(pickTarget([{ ...promoted("0.24.0"), draft: true }, promoted("0.22.0")]).tag, "v0.22.0");
  assert.equal(pickTarget([{ ...promoted("0.24.0"), body: "published as full by hand" }, promoted("0.22.0")]).tag, "v0.22.0");
  assert.equal(pickTarget([{ ...promoted("0.24.0"), tag_name: "v0.24.0-rc1" }, promoted("0.22.0")]).tag, "v0.22.0");
  assert.equal(pickTarget([promoted("0.9.0"), promoted("0.10.0")]).tag, "v0.10.0");
});

test("the promotion line: both wordings mark promote has written are read, and a line that only looks like one is not", () => {
  const body = (line) => ({ tag_name: "v0.24.0", draft: false, prerelease: false, body: `${line}\n\nNotes.` });
  const old = "GHOST Protocol v0.24.0. Promoted on 2026-12-08, after one of our own agents had run it cleanly for 2 hours.";
  const check = "GHOST Protocol v0.24.0. Promoted on 2026-12-09, after the release check had run it cleanly on GitHub's runner for 10 minutes.";
  const checkNoClaude = "GHOST Protocol v0.24.0. Promoted on 2026-12-09, after the release check had run it cleanly on GitHub's runner for 10 minutes; Claude and the channel were not checked.";
  for (const line of [old, check, checkNoClaude]) assert.equal(pickTarget([body(line), promoted("0.22.0")]).tag, "v0.24.0", line);
  for (const line of [
    "GHOST Protocol v0.24.0. Promoted on 2026-12-09, after the release check had run it on GitHub's runner for 10 minutes.",
    "GHOST Protocol v0.24.0. Promoted on 2026-12-09, after the release check had run it cleanly for 10 minutes.",
    "GHOST Protocol v0.24.0. Promoted on 12/09/2026, after the release check had run it cleanly on GitHub's runner for 10 minutes.",
    "GHOST Protocol v0.24.0. Promoted on 2026-12-09, after a person said the release check had run it cleanly on GitHub's runner for 10 minutes.",
    "GHOST Protocol v0.24.0. Promoted on 2026-12-09, after a person said one of our own agents had run it cleanly for 2 hours.",
  ]) assert.equal(pickTarget([body(line), promoted("0.22.0")]).tag, "v0.22.0", line);
  // Only the first line counts: the promotion line further down a full release's notes does not make it promoted.
  assert.equal(pickTarget([body(`Published by hand.\n${check}`), promoted("0.22.0")]).tag, "v0.22.0");
});

test("the decision", () => {
  const S = (pin, title) => ({ number: 7, pin, title });
  const ready = { ref: NEXT, prerelease: false };
  const held = { ref: NEXT, prerelease: true };
  assert.deepEqual(decide({ mainPin: MAIN, target: null, standing: null }), { result: "none", reason: "no_release" });
  assert.deepEqual(decide({ mainPin: MAIN, target: { ref: MAIN, prerelease: false }, standing: null }), { result: "none", reason: "pinned" });
  assert.deepEqual(decide({ mainPin: MAIN, target: { ref: MAIN, prerelease: false }, standing: S(NEXT, "x") }), { result: "needed", reason: "standing_stale" });
  assert.deepEqual(decide({ mainPin: MAIN, target: ready, standing: null }), { result: "needed", reason: "no_standing" });
  const v = parseRef(NEXT).version;
  assert.deepEqual(decide({ mainPin: MAIN, target: ready, standing: S(NEXT, readyTitle(v)) }), { result: "none", reason: "standing_holds_it" });
  assert.deepEqual(decide({ mainPin: MAIN, target: ready, standing: { ...S(NEXT, readyTitle(v)), behind: true } }), { result: "needed", reason: "standing_behind" }, "main moved on: the branch is brought up to it");
  assert.deepEqual(decide({ mainPin: MAIN, target: held, standing: { ...S(NEXT, holdTitle(v)), behind: true } }), { result: "needed", reason: "standing_behind" }, "a held pre-release's checks follow main");
  assert.deepEqual(decide({ mainPin: MAIN, target: held, standing: { ...S(NEXT, "HOLD: a person's"), behind: true } }), { result: "none", reason: "held_by_a_person" });
  assert.deepEqual(decide({ mainPin: MAIN, target: ready, standing: S(NEXT, holdTitle(v)) }), { result: "needed", reason: "standing_differs" }, "promoted: the hold comes off");
  assert.deepEqual(decide({ mainPin: MAIN, target: held, standing: S(NEXT, holdTitle(v)) }), { result: "none", reason: "standing_holds_it" });
  assert.deepEqual(decide({ mainPin: MAIN, target: held, standing: S(NEXT, readyTitle(v)) }), { result: "needed", reason: "standing_differs" });
  assert.deepEqual(decide({ mainPin: MAIN, target: ready, standing: S(MAIN, readyTitle(main.version)) }), { result: "needed", reason: "standing_differs" });
  assert.deepEqual(decide({ mainPin: MAIN, target: ready, standing: S(NEXT, "HOLD: wait for the docs") }), { result: "none", reason: "held_by_a_person" });
  assert.deepEqual(decide({ mainPin: MAIN, target: ready, standing: S(MAIN, "hold: a person's") }), { result: "none", reason: "held_by_a_person" });
  assert.deepEqual(decide({ mainPin: MAIN, target: { ref: MAIN, prerelease: false }, standing: S(NEXT, "HOLD: a person's") }), { result: "none", reason: "held_by_a_person" });
  assert.deepEqual(decide({ mainPin: MAIN, target: ready, standing: S(NEXT, "GHOST Protocol: retitled by a person") }), { result: "needed", reason: "standing_differs" }, "a title without a hold is made again");
  const lower = `ghcr.io/0xnfrith/ghost-protocol:0.1.0@sha256:${"ab".repeat(32)}`;
  assert.deepEqual(decide({ mainPin: MAIN, target: { ref: lower, prerelease: false }, standing: null }), { result: "none", reason: "lower" });
  const sameVersion = MAIN.replace(/sha256:.*/, `sha256:${"cd".repeat(32)}`);
  assert.deepEqual(decide({ mainPin: MAIN, target: { ref: sameVersion, prerelease: false }, standing: null }), { result: "none", reason: "same_version_other_digest" });
});

test("the pull request's title and body: held for a pre-release, nothing private, the pipeline line", () => {
  const v = parseRef(NEXT).version;
  assert.equal(prText({ to: NEXT, prerelease: true, kind: "title" }), `HOLD: GHOST Protocol: pin the v${v} image (a pre-release, not promoted yet)`);
  assert.equal(prText({ to: NEXT, prerelease: false, kind: "title" }), `GHOST Protocol: pin the v${v} image`);
  const body = prText({ to: NEXT, prerelease: true, kind: "body" });
  assert.match(body, /^Origin: /);
  assert.match(body, /\nPipeline: yes \(/);
  assert.match(body, /held/);
  assert.doesNotMatch(prText({ to: NEXT, prerelease: false, kind: "body" }), /held/);
  assert.doesNotMatch(body, /MT-\d|linear\.app|buzz\.|relay|channel|room|section-9|s9-/i);
});

function scratchRepo() {
  const dir = mkdtempSync(join(tmpdir(), "gp-pin-"));
  for (const f of PIN_FILES) { mkdirSync(dirname(join(dir, f)), { recursive: true }); cpSync(join(ROOT, f), join(dir, f)); }
  const git = (...a) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8" });
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qm", "base");
  return { dir, git };
}
const run = (...a) => { try { return { code: 0, out: execFileSync(process.execPath, [PIN, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }) }; } catch (e) { return { code: e.status, out: `${e.stdout}${e.stderr}` }; } };

test("move and files, in a scratch repository: the move, plus the rebuilt plugin.js, is exactly the pin's files", () => {
  const { dir } = scratchRepo();
  assert.equal(run("move", "--root", dir, "--to", MAIN).code, 1, "not newer");
  let r = run("move", "--root", dir, "--to", NEXT);
  assert.equal(r.code, 0, r.out);
  r = run("files", "--root", dir, "--base", "HEAD");
  assert.equal(r.code, 1);
  assert.match(r.out, /not changed: plugins\/ghost-protocol\/plugin\.js/);
  writeFileSync(join(dir, "plugins/ghost-protocol/plugin.js"), "// rebuilt\n");
  r = run("files", "--root", dir, "--base", "HEAD");
  assert.equal(r.code, 0, r.out);
  writeFileSync(join(dir, "stray.txt"), "x");
  r = run("files", "--root", dir, "--base", "HEAD");
  assert.equal(r.code, 1);
  assert.match(r.out, /also changed: stray\.txt/);
});

// pr.sh against a local origin, with a stand-in `gh` (it records its calls) and a stand-in `pnpm` (its build writes plugin.js from the manifest's
// pin; BUILD=fails makes it exit 1, BUILD=stray makes it write a file the pin does not own as well).
function prSetup() {
  const { dir, git } = scratchRepo();
  mkdirSync(join(dir, ".github/gp-pin"), { recursive: true });
  cpSync(PIN, join(dir, ".github/gp-pin/pin.mjs"));
  cpSync(join(dirname(PIN), "pr.sh"), join(dir, ".github/gp-pin/pr.sh"));
  git("add", "-A");
  git("-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qm", "tools");
  const origin = mkdtempSync(join(tmpdir(), "gp-pin-origin-"));
  execFileSync("git", ["clone", "-q", "--bare", dir, origin]);
  // A fresh clone of the origin with every branch, as the workflow's checkout (fetch-depth 0) makes one for each run.
  const clone = () => { const work = mkdtempSync(join(tmpdir(), "gp-pin-work-")); execFileSync("git", ["clone", "-q", origin, work]); return work; };
  const bin = mkdtempSync(join(tmpdir(), "gp-pin-bin-"));
  const log = join(bin, "gh.log");
  // The stand-in gh does GitHub's part on the local origin: a ref made or moved (git/refs), createCommitOnBranch (graphql: on the branch's
  // head, which must be expectedHeadOid, the additions and deletions, GitHub's own committer), and the merges endpoint (main merged into the
  // branch, the branch's head first). Every other call with --jq answers 5, the pull request's number.
  writeFileSync(join(bin, "gh"), `#!/usr/bin/env bash
printf '%s\\n' "$*" >> ${JSON.stringify(log)}
O=${JSON.stringify(origin)}
val() { printf '%s\\n' "$@" | sed -n "s/^$1=//p" | head -1; }
input=""; prev=""; for a in "$@"; do [ "$prev" = --input ] && input=$a; prev=$a; done
case "$*" in
  *"git/refs"*)
    sha=$(val sha "$@"); ref=$(val ref "$@"); [ -n "$ref" ] || ref=refs/heads/gp-pin/standing
    git --git-dir="$O" update-ref "$ref" "$sha"; exit 0 ;;
  *graphql*)
    v() { jq -r "$1" "$input"; }
    b=$(v .variables.input.branch.branchName); h=$(v .variables.input.expectedHeadOid)
    [ "$(git --git-dir="$O" rev-parse "refs/heads/$b")" = "$h" ] || exit 1
    idx=$(mktemp); GIT_INDEX_FILE=$idx git --git-dir="$O" read-tree "$h"
    for i in $(seq 0 $(( $(v '.variables.input.fileChanges.additions | length') - 1 ))); do
      blob=$(v ".variables.input.fileChanges.additions[$i].contents" | base64 -d | git --git-dir="$O" hash-object -w --stdin)
      GIT_INDEX_FILE=$idx git --git-dir="$O" update-index --add --cacheinfo "100644,$blob,$(v ".variables.input.fileChanges.additions[$i].path")"
    done
    for i in $(seq 0 $(( $(v '.variables.input.fileChanges.deletions | length') - 1 ))); do
      GIT_INDEX_FILE=$idx git --git-dir="$O" update-index --force-remove "$(v ".variables.input.fileChanges.deletions[$i].path")"
    done
    t=$(GIT_INDEX_FILE=$idx git --git-dir="$O" write-tree); rm -f "$idx"
    c=$(GIT_AUTHOR_NAME=bot GIT_AUTHOR_EMAIL=bot@example.invalid GIT_COMMITTER_NAME=GitHub GIT_COMMITTER_EMAIL=github@example.invalid git --git-dir="$O" commit-tree "$t" -p "$h" -m "$(v .variables.input.message.headline)")
    git --git-dir="$O" update-ref "refs/heads/$b" "$c" "$h"; echo "$c"; exit 0 ;;
  *"/merges"*)
    b=$(val base "$@"); h=$(git --git-dir="$O" rev-parse "refs/heads/$b"); m=$(git --git-dir="$O" rev-parse refs/heads/main)
    t=$(git --git-dir="$O" merge-tree --write-tree "$h" "$m") || exit 1
    c=$(GIT_AUTHOR_NAME=bot GIT_AUTHOR_EMAIL=bot@example.invalid GIT_COMMITTER_NAME=GitHub GIT_COMMITTER_EMAIL=github@example.invalid git --git-dir="$O" commit-tree "$t" -p "$h" -p "$m" -m merge)
    git --git-dir="$O" update-ref "refs/heads/$b" "$c" "$h"; echo "$c"; exit 0 ;;
  *--jq*) echo 5 ;;
esac
`, { mode: 0o755 });
  writeFileSync(join(bin, "pnpm"), `#!/bin/sh\n[ "$1 $2" = "run build" ] || exit 0\n[ "$BUILD" != fails ] || exit 1\n[ "$BUILD" != stray ] || echo x > stray.txt\nnode -e 'const m=require("./manifest.json");require("fs").writeFileSync("plugin.js","// "+m.host.processes.find(p=>p.id==="pull").args[1]+"\\n")'\n`, { mode: 0o755 });
  const run = (work, extra) => execFileSync("bash", [".github/gp-pin/pr.sh"], { cwd: work, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
    env: { PATH: `${bin}:${process.env.PATH}`, HOME: process.env.HOME, GH_TOKEN: "t", GH_REPO: "o/r", RESULT: "needed", TO: NEXT, PRERELEASE: "true", POST: join(bin, "post"), ...extra } });
  const og = (...a) => execFileSync("git", ["-C", origin, ...a], { encoding: "utf8" }).trim();
  const commit = (message) => { git("add", "-A"); git("-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qm", message); git("push", "-q", origin, "main"); };
  return { dir, git, commit, origin, clone, bin, log, run, og };
}

test("pr.sh: opens the standing pull request from main, then brings it up to a main that moved, by a merge pushed as a fast-forward", () => {
  const { dir, git, commit, clone, bin, log, run, og } = prSetup();
  const work = clone();
  run(work, { REASON: "no_standing", STANDING: "" });
  const first = og("rev-parse", "gp-pin/standing");
  assert.equal(og("rev-parse", `${first}^`), og("rev-parse", "main"), "the first commit is on main");
  // every commit is GitHub's: made through its API, never pushed from the run
  assert.equal(og("log", "-1", "--format=%cn <%ce>", first), "GitHub <github@example.invalid>");
  assert.match(readFileSync(log, "utf8"), /graphql --input /);
  assert.doesNotMatch(readFileSync(log, "utf8"), /push/);
  assert.deepEqual(og("diff", "--name-only", "main", first).split("\n").sort(), PIN_FILES);
  assert.match(readFileSync(log, "utf8"), /pulls -f title=HOLD: GHOST Protocol: pin the v[0-9.]+ image \(a pre-release, not promoted yet\)/);
  assert.match(readFileSync(join(bin, "post"), "utf8"), /^opened pin pull request #5/);

  git("-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "--allow-empty", "-m", "main moves on");
  writeFileSync(join(dir, "other.txt"), "x\n");
  commit("another change");
  execFileSync("git", ["-C", work, "fetch", "-q"]);
  run(work, { REASON: "standing_behind", STANDING: "5", PRERELEASE: "false" });
  const second = og("rev-parse", "gp-pin/standing");
  // GitHub merged main in (the old head first, then main); the merge's tree is already the move's, so no commit is made after it
  assert.deepEqual(og("rev-list", "--parents", "-n", "1", second).split(" ").slice(1), [first, og("rev-parse", "main")], "a merge: the old head first, then main");
  assert.deepEqual(og("diff", "--name-only", "main", second).split("\n").sort(), PIN_FILES, "against the new main, the pin's files alone");
  assert.match(readFileSync(log, "utf8"), /pulls\/5 -f title=GHOST Protocol: pin the v[0-9.]+ image -f body=/);

  run(work, { REASON: "standing_differs", STANDING: "5", PRERELEASE: "false" });
  assert.equal(og("rev-parse", "gp-pin/standing"), second, "nothing to push when the tree is the branch's and main is in it");
  assert.equal(og("log", "-1", "--format=%cn <%ce>", second), "GitHub <github@example.invalid>", "the merge is GitHub's too");
});

test("pr.sh: a second release opens its pull request from a fresh clone while the merged one's branch is still there", () => {
  const { dir, commit, clone, bin, log, run, og } = prSetup();
  run(clone(), { REASON: "no_standing", STANDING: "", PRERELEASE: "false" });
  const old = og("rev-parse", "gp-pin/standing");
  // The first pin lands as a squash commit, and its branch stays: main is no descendant of it.
  for (const f of PIN_FILES) writeFileSync(join(dir, f), `${og("show", `${old}:${f}`)}\n`);
  commit("the first pin, squashed");
  assert.equal(og("rev-parse", "gp-pin/standing"), old);
  assert.throws(() => og("merge-base", "--is-ancestor", old, "main"));

  const v = bump(parseRef(NEXT).version);
  const calls = readFileSync(log, "utf8").length;
  run(clone(), { REASON: "no_standing", STANDING: "", PRERELEASE: "false", TO: `ghcr.io/0xnfrith/ghost-protocol:${v}@sha256:${"cd".repeat(32)}` });
  const head = og("rev-parse", "gp-pin/standing");
  assert.equal(og("rev-parse", `${head}^`), og("rev-parse", "main"), "one commit on the new main, not on the old branch");
  assert.deepEqual(og("diff", "--name-only", "main", head).split("\n").sort(), PIN_FILES);
  assert.ok(readFileSync(log, "utf8").slice(calls).includes(`pulls -f title=GHOST Protocol: pin the v${v} image`), "the pull request is opened");
  assert.match(readFileSync(join(bin, "post"), "utf8"), /^opened pin pull request #5/);
});

for (const [what, extra, says] of [
  ["move", { TO: MAIN }, /not newer|already/],
  ["build", { BUILD: "fails" }, null],
  ["check of the changed files", { BUILD: "stray" }, /also changed: plugins\/ghost-protocol\/stray\.txt/],
]) {
  test(`pr.sh: a failed ${what} stops the run before anything is committed, opened or edited`, () => {
    const { dir, commit, clone, bin, log, run, og } = prSetup();
    const stops = (work, more) => {
      const refs = og("for-each-ref");
      const calls = existsSync(log) ? readFileSync(log, "utf8") : "";
      rmSync(join(bin, "post"), { force: true });
      assert.throws(() => run(work, { PRERELEASE: "false", ...more, ...extra }), (e) => { assert.ok(e.status > 0); if (says) assert.match(`${e.stdout}${e.stderr}`, says); return true; });
      assert.equal(og("for-each-ref"), refs, "no branch moved");
      assert.equal(existsSync(log) ? readFileSync(log, "utf8") : "", calls, "GitHub was not called");
      assert.ok(!existsSync(join(bin, "post")), "nothing says it was done");
    };
    stops(clone(), { REASON: "no_standing", STANDING: "" });
    // The same with a standing pull request that main moved past.
    run(clone(), { REASON: "no_standing", STANDING: "", PRERELEASE: "false" });
    writeFileSync(join(dir, "other.txt"), "x\n");
    commit("another change");
    stops(clone(), { REASON: "standing_behind", STANDING: "5" });
  });
}

// post.sh with stand-ins for the download, its checksum and the unpacking, so no network and no key: the `buzz` it then runs is a script that
// prints a made-up relay in the forms an error can hold, on both outputs, and ends with the code it is given.
test("post.sh: nothing the chat program prints reaches the log, and a post that fails is said in the script's own words", () => {
  const POST = join(dirname(PIN), "post.sh");
  const sha = /^BUZZ_SHA256=([0-9a-f]{64})$/m.exec(readFileSync(POST, "utf8"))[1];
  const bin = mkdtempSync(join(tmpdir(), "gp-pin-post-"));
  const standIn = (name, body) => writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  standIn("curl", `while [ $# -gt 1 ]; do if [ "$1" = -o ]; then echo deb >"$2"; fi; shift; done`);
  standIn("sha256sum", `echo "${sha}  $1"`);
  standIn("dpkg-deb", `mkdir -p "$3/usr/bin" && cp ${JSON.stringify(join(bin, "chat"))} "$3/usr/bin/buzz"`);
  standIn("chat", `case "$*" in *--help*) echo "--channel --reply-to --mention --content"; exit 0 ;; esac
cat >/dev/null
for line in "error sending request for url (https://relay.example.test/query)" "wss://relay.example.test" "<title>relay.example.test | 502: Bad gateway</title>"; do
  echo "$line"
  echo "$line" >&2
done
exit "$STAND_IN_ENDS"`);
  const line = join(bin, "line.md");
  writeFileSync(line, "a line\n");
  const post = (ends) => {
    const r = spawnSync("bash", [POST, line], { encoding: "utf8", env: { PATH: `${bin}:${process.env.PATH}`, HOME: process.env.HOME, RUNNER_TEMP: bin, BUZZ_RELAY_URL: "https://relay.example.test",
      ROOM: "00000000-0000-4000-8000-000000000000", THREAD: "ab".repeat(32), MENTIONS: "cd".repeat(32), STAND_IN_ENDS: String(ends) } });
    return { code: r.status, log: r.stdout + r.stderr };
  };
  assert.deepEqual(post(0), { code: 0, log: "post.sh: posted to the release thread\n" });
  for (const ends of [1, 2, 3, 4]) {
    const r = post(ends);
    assert.equal(r.code, 1, `the program ended with ${ends}`);
    // the whole log is that one line: the program's text is not in it, in any form
    assert.match(r.log, new RegExp(`^post\\.sh: the post could not be sent \\(buzz ended with ${ends}; [^\\n]*\\)\\n$`));
  }
});

// ---------------------------------------------------------------- the workflow's shape

const WF = readFileSync(join(ROOT, ".github/workflows/gp-pin.yml"), "utf8");
const jobs = () => {
  const out = {};
  let name = null;
  let inJobs = false;
  for (const line of WF.split("\n")) {
    if (/^jobs:/.test(line)) { inJobs = true; continue; }
    if (!inJobs) continue;
    const m = /^  ([a-z-]+):\s*$/.exec(line);
    if (m) { name = m[1]; out[name] = ""; continue; }
    if (name) out[name] += line + "\n";
  }
  return out;
};

test("gp-pin.yml: dormant until its switch, every action pinned by sha, no expression inside a run block", () => {
  const j = jobs();
  assert.deepEqual(Object.keys(j).sort(), ["look", "look-failed", "pin", "report"]);
  for (const [name, body] of Object.entries(j)) assert.match(body.split("runs-on:")[0], /if: [\s\S]*vars\.GP_PIN_APP_ID != ''/, `${name} is not behind the switch`);
  for (const m of WF.matchAll(/uses: ([^\s]+)/g)) assert.match(m[1], /@[0-9a-f]{40}$/, m[1]);
  const lines = WF.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const run = /^(\s*)run: \|/.exec(lines[i]);
    if (run) {
      for (let k = i + 1; k < lines.length && (lines[k].trim() === "" || lines[k].search(/\S/) > run[1].length); k++) assert.doesNotMatch(lines[k], /\$\{\{/, `line ${k + 1}`);
    } else if (/^\s*run: /.test(lines[i])) {
      assert.doesNotMatch(lines[i], /\$\{\{/, `line ${i + 1}`);
    }
  }
});

test("gp-pin.yml: the App's key reaches the pin job alone, in the environment gp-pin; the look holds no secret and writes nothing", () => {
  const j = jobs();
  assert.match(WF, /^permissions:\s*\n\s+contents: read\s*$/m);
  assert.doesNotMatch(j.look, /secrets\./);
  assert.doesNotMatch(j.look, /environment:/);
  assert.match(j.pin, /environment: gp-pin\n/);
  assert.match(j.report, /environment: gp-pin\n/);
  assert.match(j.pin, /secrets\.GP_PIN_APP_KEY/);
  assert.doesNotMatch(j.report, /GP_PIN_APP_KEY/);
  assert.equal(WF.split("secrets.GP_PIN_APP_KEY").length - 1, 1);
  assert.match(j.pin, /needs: look/);
  assert.match(j.pin, /needs\.look\.outputs\.result == 'needed'/);
  assert.match(j.report, /github\.event\.workflow_run\.head_branch == 'gp-pin\/standing'/);
  assert.match(j.report, /contains\(fromJSON\('\["failure","timed_out","startup_failure"\]'\), github\.event\.workflow_run\.conclusion\)/, "every red end of Tests is said");
  assert.match(j["look-failed"], /needs: look\n/);
  assert.match(j["look-failed"], /if: \$\{\{ vars\.GP_PIN_APP_ID != '' && failure\(\) \}\}/, "a failed look is said");
  assert.match(j["look-failed"], /environment: gp-pin\n/);
  assert.match(j["look-failed"], /\.github\/gp-pin\/post\.sh/);
  assert.doesNotMatch(j["look-failed"], /GP_PIN_APP_KEY/);
  assert.match(WF, /persist-credentials: false/);
  assert.doesNotMatch(WF, /pull_request_target|issue_comment/);
});

test("gp-pin.yml: every step that posts reads the relay, the room, the thread and the mentions from secrets, and no variable but the switch is read", () => {
  const posts = WF.split(/^      - /m).filter((step) => /post\.sh "/.test(step));
  assert.equal(posts.length, 4);
  for (const step of posts) {
    for (const [name, secret] of [["BUZZ_PRIVATE_KEY", "BUZZ_KEY"], ["BUZZ_RELAY_URL", "RELAY_URL"], ["ROOM", "ROOM"], ["THREAD", "THREAD"], ["MENTIONS", "MENTIONS"]]) {
      assert.ok(step.includes(`          ${name}: \${{ secrets.GP_PIN_${secret} }}\n`), `${name} in: ${step.split("\n")[0]}`);
    }
  }
  assert.deepEqual([...new Set([...WF.matchAll(/\bvars\.(\w+)/g)].map((m) => m[1]))], ["GP_PIN_APP_ID"]);
});
