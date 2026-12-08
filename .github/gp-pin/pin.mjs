#!/usr/bin/env node
// The GHOST Protocol image pin, moved by itself (.github/workflows/gp-pin.yml). Node 22 or later, no dependencies.
//
//   pin.mjs look  [--outputs FILE]   decide: is there a release whose image the plugin does not pin yet, and that the standing pull request
//                                   does not hold yet? Prints the decision; with --outputs, appends it as GitHub step outputs.
//   pin.mjs current                  print the pin manifest.json names.
//   pin.mjs move  --to REF           move the pin in the working tree from the one manifest.json names to REF, by the rules below. plugin.js
//                                   is not touched: the workflow rebuilds it (pnpm run build) after the move.
//   pin.mjs files --base REV         check that the files changed since REV are exactly the pin's files (the rules' files and plugin.js).
//   pin.mjs text  --to REF --prerelease true|false --kind title|body
//                                   print the standing pull request's title or body for REF.
//
// THE TARGET is the highest GHOST Protocol release (vX.Y.Z) of the public repository that is not a draft and not withdrawn (its notes lead with
// `WITHDRAWN:`). It is either promoted (not a pre-release, and its notes' first line carries the line `mark promote` writes), or a pre-release
// that is higher than every promoted one. The reference is the one the release's own get.sh pins, `<image>:<version>@sha256:<64 hex>`, with
// <version> the tag's; the registry must hold that digest as an index with linux/amd64 and linux/arm64. A pre-release is pinned by its digest
// before the plain tag exists (Docker pulls by the digest), so the plugin's full CI runs against it before it is promoted; its pull request is
// held (`HOLD:` in the title) until then, and the next look after the promotion takes the hold off.
//
// THE STANDING PULL REQUEST is the one open pull request from the branch `gp-pin/standing` into main. The look reads its title and the pin its
// head's manifest.json names. It answers `needed` when the target is not main's pin and the standing pull request does not hold it exactly
// (the same reference, and the title this workflow writes for it: held exactly when the target is a pre-release); otherwise `none`, with the
// reason. A standing pull request that main has moved past (`standing_behind`) is brought up to main: the move is made again on main and
// committed as a merge of main into the branch, never a force push, so a conflict cannot stop its checks without a word.
// A standing pull request held by a person (a `HOLD:` title this workflow did not write) is left exactly as it is. A target lower than main's pin is
// never pinned (`none`, reason `lower`): a withdrawn release is replaced by the next one, not by an older one.
//
// THE RULES name every place the pin is written, as the hand moves did: the manifest's `pull` entry, the code's comment and the tests that hold
// it, and the two READMEs. Each rule must match exactly once in its file, or the move stops and changes nothing, so a rewording that a rule no
// longer finds is a red check on main (the `gp-pin` tests), not a quiet half move. Places that tell what was checked by hand at an older
// version are history and are not rules.
//
// Environment of `look`: GITHUB_REPOSITORY (owner/name of this repository), GH_TOKEN (optional, for the API's rate limit; read-only is
// enough). GP_PIN_SOURCE overrides the released repository (default 0xnfrith/ghost-protocol), for a test.

import { readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const BRANCH = "gp-pin/standing";
export const SOURCE = "0xnfrith/ghost-protocol";
export const IMAGE_NAME = "ghcr.io/0xnfrith/ghost-protocol";
const MANIFEST = "plugins/ghost-protocol/manifest.json";
const BUILT = "plugins/ghost-protocol/plugin.js";

export const REF = /^(ghcr\.io\/0xnfrith\/ghost-protocol):(\d+\.\d+\.\d+)@(sha256:[0-9a-f]{64})$/;

export function parseRef(ref) {
  const m = REF.exec(String(ref ?? ""));
  if (!m) throw new Error(`not a pinned GHOST Protocol image (${IMAGE_NAME}:<x.y.z>@sha256:<64 hex>): ${JSON.stringify(ref)}`);
  return { image: m[1], version: m[2], digest: m[3], ref: m[0] };
}

export function compareVersions(a, b) {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  return 0;
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Each rule: a file, and a pattern made from the old pin (`from`) that must match exactly once; the replacement is made from the new pin (`to`).
// `v` is a version, `r` the whole reference.
export const RULES = [
  { file: MANIFEST, find: (f) => `"pull", "${f.ref}"`, put: (t) => `"pull", "${t.ref}"` },
  { file: "plugins/ghost-protocol/src/gp/constants.ts", find: (f) => `at version\n * ${f.version} by the digest`, put: (t) => `at version\n * ${t.version} by the digest` },
  { file: "plugins/ghost-protocol/src/gp/constants.ts", find: (f) => `so the plain \`${f.version}\` tag`, put: (t) => `so the plain \`${t.version}\` tag` },
  { file: "plugins/ghost-protocol/test/unit/image.test.ts", find: (f) => `is the public image at v${f.version}, by the digest`, put: (t) => `is the public image at v${t.version}, by the digest` },
  { file: "plugins/ghost-protocol/test/unit/image.test.ts", find: (f) => `toBe("${f.ref}")`, put: (t) => `toBe("${t.ref}")` },
  { file: "plugins/ghost-protocol/test/unit/manifest.test.ts", find: (f) => `const REAL = "${f.ref}"`, put: (t) => `const REAL = "${t.ref}"` },
  { file: "plugins/ghost-protocol/test/unit/manifest.test.ts", find: (f) => `REAL.replace(":${f.version}@", ":0.0.0@")`, put: (t) => `REAL.replace(":${t.version}@", ":0.0.0@")` },
  { file: "plugins/ghost-protocol/README.md", find: (f) => `\`ghcr.io/0xnfrith/ghost-protocol\`, at v${f.version} by its digest`, put: (t) => `\`ghcr.io/0xnfrith/ghost-protocol\`, at v${t.version} by its digest` },
  { file: "plugins/ghost-protocol/README.md", find: (f) => `\`docker pull ${f.ref}\``, put: (t) => `\`docker pull ${t.ref}\`` },
  { file: "plugins/ghost-protocol/README.md", find: (f) => `public image at v${f.version}, with the digest that release's \`get.sh\` pins; the pin is made once the release is promoted, so the plain \`${f.version}\` tag`, put: (t) => `public image at v${t.version}, with the digest that release's \`get.sh\` pins; the pin is made once the release is promoted, so the plain \`${t.version}\` tag` },
  { file: "plugins/ghost-protocol/README.md", find: (f) => `it is the public image at v${f.version} and not a placeholder`, put: (t) => `it is the public image at v${t.version} and not a placeholder` },
  { file: "plugins/ghost-protocol/README.md", find: (f) => `names the public image at v${f.version}, but nothing in CI`, put: (t) => `names the public image at v${t.version}, but nothing in CI` },
  { file: "README.md", find: (f) => `names the public v${f.version} image, the one that release's`, put: (t) => `names the public v${t.version} image, the one that release's` },
  { file: "README.md", find: (f) => `names its public v${f.version} image, the one that release's`, put: (t) => `names its public v${t.version} image, the one that release's` },
];

export const PIN_FILES = [...new Set([...RULES.map((r) => r.file), BUILT])].sort();

const count = (text, needle) => text.split(needle).length - 1;

// Moves the pin in the given texts ({file: text}); returns the new texts, or throws naming every rule that did not match exactly once.
export function moveTexts(texts, fromRef, toRef) {
  const from = parseRef(fromRef);
  const to = parseRef(toRef);
  if (from.ref === to.ref) throw new Error(`the pin is already ${to.ref}`);
  const out = { ...texts };
  const problems = [];
  for (const rule of RULES) {
    const text = out[rule.file];
    if (text === undefined) { problems.push(`${rule.file}: not read`); continue; }
    const needle = rule.find(from);
    const n = count(text, needle);
    if (n !== 1) { problems.push(`${rule.file}: ${JSON.stringify(needle.slice(0, 80))} is there ${n} times, not once`); continue; }
    out[rule.file] = text.replace(needle, () => rule.put(to));
  }
  if (problems.length) throw new Error(`the pin was not moved, nothing changed:\n  ${problems.join("\n  ")}`);
  return out;
}

export function pinOfManifest(text) {
  const manifest = JSON.parse(text);
  const pull = (manifest?.host?.processes ?? []).find((p) => p.id === "pull");
  if (!pull || pull.args?.[0] !== "pull") throw new Error("manifest.json has no `pull` process");
  return parseRef(pull.args[1]).ref;
}

// get.sh's one pin line: IMAGE="${GP_IMAGE:-<ref>}". Exactly one reference to the image, and it must carry the tag's version.
export function pinOfGetSh(text, tag) {
  const refs = [...new Set(text.match(/ghcr\.io\/0xnfrith\/ghost-protocol:[0-9.]+@sha256:[0-9a-f]{64}/g) ?? [])];
  if (refs.length !== 1) throw new Error(`get.sh of ${tag} names ${refs.length} image references, not one`);
  const pin = parseRef(refs[0]);
  if (`v${pin.version}` !== tag) throw new Error(`get.sh of ${tag} pins version ${pin.version}`);
  return pin.ref;
}

// The line tools/release/mark promote writes first in a promoted release's notes. Both wordings are read: the older one ("one of our own
// agents"), which v0.22.0 and the releases before it carry, and the one the release check writes ("the release check ... on GitHub's runner").
const PROMOTED = /Promoted on [0-9]{4}-[0-9]{2}-[0-9]{2}, after (one of our own agents had run it cleanly for|the release check had run it cleanly on GitHub's runner for) [0-9]/;

// The release to pin, from the API's list of releases, or null when there is none.
export function pickTarget(releases) {
  const usable = [];
  for (const r of releases) {
    const m = /^v(\d+\.\d+\.\d+)$/.exec(r.tag_name ?? "");
    if (!m || r.draft) continue;
    const body = r.body ?? "";
    if (/^\s*WITHDRAWN:/.test(body)) continue;
    const first = body.split("\n")[0];
    const promoted = r.prerelease === false && PROMOTED.test(first);
    if (r.prerelease === false && !promoted) continue; // a full release without the promotion line is not ours to pin
    usable.push({ tag: r.tag_name, version: m[1], prerelease: !promoted, release: r });
  }
  usable.sort((a, b) => compareVersions(b.version, a.version));
  const best = usable[0];
  if (!best) return null;
  const topPromoted = usable.find((u) => !u.prerelease);
  if (best.prerelease && topPromoted && compareVersions(best.version, topPromoted.version) <= 0) return topPromoted;
  return best;
}

export const holdTitle = (version) => `HOLD: GHOST Protocol: pin the v${version} image (a pre-release, not promoted yet)`;
export const readyTitle = (version) => `GHOST Protocol: pin the v${version} image`;
const isHeld = (title) => /^\s*hold:/i.test(title ?? "");

// The decision, from what was read: main's pin, the target ({ref, prerelease}) or null, and the standing pull request ({title, pin, behind}) or null;
// `behind` is true when main has a commit the pull request's head does not.
export function decide({ mainPin, target, standing }) {
  if (!target) return { result: "none", reason: "no_release" };
  const main = parseRef(mainPin);
  const want = parseRef(target.ref);
  const heldByAPerson = (s) => isHeld(s.title) && ![holdTitle(want.version), holdTitle(parseRef(s.pin).version)].includes(s.title);
  if (standing && heldByAPerson(standing)) return { result: "none", reason: "held_by_a_person" };
  if (main.ref === want.ref) {
    return standing ? { result: "needed", reason: "standing_stale" } : { result: "none", reason: "pinned" };
  }
  if (compareVersions(want.version, main.version) < 0) return { result: "none", reason: "lower" };
  if (compareVersions(want.version, main.version) === 0) return { result: "none", reason: "same_version_other_digest" };
  if (!standing) return { result: "needed", reason: "no_standing" };
  const title = target.prerelease ? holdTitle(want.version) : readyTitle(want.version);
  if (standing.pin !== want.ref || standing.title !== title) return { result: "needed", reason: "standing_differs" };
  // Main moved on since the branch was made: a conflict would stop its checks without a word, and a held pull request's checks would be of an old main.
  if (standing.behind) return { result: "needed", reason: "standing_behind" };
  return { result: "none", reason: "standing_holds_it" };
}

export function prText({ to, prerelease, kind }) {
  const pin = parseRef(to);
  if (kind === "title") return prerelease ? holdTitle(pin.version) : readyTitle(pin.version);
  const lines = [
    "Origin: automated, by the image pin workflow (.github/workflows/gp-pin.yml).",
    "",
    `Moves the GHOST Protocol image this plugin pulls to \`${pin.ref}\`, the reference the v${pin.version} release's own \`get.sh\` pins, in every place the pin is written (\`.github/gp-pin/pin.mjs\`, its rules), and rebuilds \`plugin.js\`.`,
    "",
  ];
  if (prerelease) lines.push(`v${pin.version} is a pre-release: this pull request is held, and the full CI runs against its image by digest. The workflow takes the hold off once the release is promoted.`, "");
  lines.push(
    "It merges by policy like any other pull request: a reviewer on `MERGE_REVIEWER_LOGINS` approves this head, `all-tests` is green, nothing holds it. The App that opens it is never counted as an approver.",
    "",
    "Pipeline: yes (tests.yml, ghost-protocol-tests.yml)",
  );
  return lines.join("\n");
}

// ---------------------------------------------------------------- I/O, used by the workflow

async function getJson(url, token) {
  const headers = { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "gp-pin" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(url, { headers, redirect: "follow", signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`GET ${url}: HTTP ${res.status}`);
  return res.json();
}

async function getText(url) {
  const res = await fetch(url, { headers: { "User-Agent": "gp-pin" }, redirect: "follow", signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`GET ${url}: HTTP ${res.status}`);
  return res.text();
}

export async function registryHas(ref) {
  const pin = parseRef(ref);
  const repo = pin.image.replace(/^ghcr\.io\//, "");
  const tok = await (await fetch(`https://ghcr.io/token?scope=repository:${repo}:pull`, { signal: AbortSignal.timeout(30000) })).json();
  const res = await fetch(`https://ghcr.io/v2/${repo}/manifests/${pin.digest}`, {
    headers: { Authorization: `Bearer ${tok.token}`, Accept: "application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json" },
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`the registry has no ${pin.digest} for ${pin.image} (HTTP ${res.status})`);
  if (res.headers.get("docker-content-digest") !== pin.digest) throw new Error(`the registry answered another digest for ${pin.digest}`);
  const platforms = ((await res.json()).manifests ?? []).map((m) => `${m.platform?.os}/${m.platform?.architecture}`);
  for (const p of ["linux/amd64", "linux/arm64"]) if (!platforms.includes(p)) throw new Error(`${pin.ref} has no ${p} image`);
}

async function look(env) {
  const token = env.GH_TOKEN || "";
  const source = env.GP_PIN_SOURCE || SOURCE;
  const repo = env.GITHUB_REPOSITORY;
  if (!/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(repo ?? "")) throw new Error("GITHUB_REPOSITORY is not owner/name");
  const mainPin = pinOfManifest(readFileSync(join(ROOT, MANIFEST), "utf8"));
  const picked = pickTarget(await getJson(`https://api.github.com/repos/${source}/releases?per_page=30`, token));
  let target = null;
  if (picked) {
    const asset = (picked.release.assets ?? []).find((a) => a.name === "get.sh");
    if (!asset) throw new Error(`${picked.tag} has no get.sh`);
    const ref = pinOfGetSh(await getText(asset.browser_download_url), picked.tag);
    await registryHas(ref);
    target = { ref, prerelease: picked.prerelease, tag: picked.tag };
  }
  const [owner] = repo.split("/");
  const pulls = await getJson(`https://api.github.com/repos/${repo}/pulls?state=open&base=main&head=${owner}:${encodeURIComponent(BRANCH)}`, token);
  if (pulls.length > 1) throw new Error(`${pulls.length} open pull requests from ${BRANCH}`);
  let standing = null;
  if (pulls.length === 1) {
    const pr = pulls[0];
    const file = await getJson(`https://api.github.com/repos/${repo}/contents/${MANIFEST}?ref=${pr.head.sha}`, token);
    const cmp = await getJson(`https://api.github.com/repos/${repo}/compare/${pr.head.sha}...main`, token);
    if (!Number.isInteger(cmp.ahead_by)) throw new Error("the comparison of the standing pull request with main is unreadable");
    standing = { number: pr.number, title: pr.title, pin: pinOfManifest(Buffer.from(file.content, "base64").toString("utf8")), behind: cmp.ahead_by > 0 };
  }
  return { ...decide({ mainPin, target, standing }), main: mainPin, to: target?.ref ?? "", prerelease: String(Boolean(target?.prerelease)), standing: standing ? String(standing.number) : "" };
}

function arg(argv, name) {
  const i = argv.indexOf(name);
  if (i < 0 || i + 1 >= argv.length) return undefined;
  return argv[i + 1];
}

async function main(argv, env) {
  const cmd = argv[0];
  if (cmd === "look") {
    const d = await look(env);
    const lines = Object.entries(d).map(([k, v]) => `${k}=${v}`);
    console.log(lines.join("\n"));
    const out = arg(argv, "--outputs");
    if (out) appendFileSync(out, lines.join("\n") + "\n");
    return 0;
  }
  if (cmd === "current") {
    console.log(pinOfManifest(readFileSync(join(arg(argv, "--root") ?? ROOT, MANIFEST), "utf8")));
    return 0;
  }
  if (cmd === "move") {
    const to = arg(argv, "--to");
    const root = arg(argv, "--root") ?? ROOT;
    const files = [...new Set(RULES.map((r) => r.file))];
    const texts = Object.fromEntries(files.map((f) => [f, readFileSync(join(root, f), "utf8")]));
    const from = pinOfManifest(texts[MANIFEST]);
    if (compareVersions(parseRef(to).version, parseRef(from).version) <= 0) throw new Error(`${to} is not newer than the pin ${from}`);
    const moved = moveTexts(texts, from, to);
    for (const f of files) writeFileSync(join(root, f), moved[f]);
    console.log(`moved the pin from ${from} to ${to} in ${files.length} files`);
    return 0;
  }
  if (cmd === "files") {
    const base = arg(argv, "--base");
    if (!base) throw new Error("--base is required");
    const root = arg(argv, "--root") ?? ROOT;
    const changed = execFileSync("git", ["-C", root, "diff", "--name-only", base, "--"], { encoding: "utf8" }).split("\n").filter(Boolean).sort();
    const untracked = execFileSync("git", ["-C", root, "ls-files", "--others", "--exclude-standard"], { encoding: "utf8" }).split("\n").filter(Boolean);
    const want = PIN_FILES;
    const extra = [...changed.filter((f) => !want.includes(f)), ...untracked];
    const missing = want.filter((f) => !changed.includes(f));
    if (extra.length || missing.length) {
      throw new Error(`the move does not change exactly the pin's files.${extra.length ? `\n  also changed: ${extra.join(", ")}` : ""}${missing.length ? `\n  not changed: ${missing.join(", ")}` : ""}`);
    }
    console.log(`the move changes exactly the pin's ${want.length} files`);
    return 0;
  }
  if (cmd === "text") {
    const kind = arg(argv, "--kind");
    const pre = arg(argv, "--prerelease");
    if (!["title", "body"].includes(kind) || !["true", "false"].includes(pre)) throw new Error("usage: text --to REF --prerelease true|false --kind title|body");
    console.log(prText({ to: arg(argv, "--to"), prerelease: pre === "true", kind }));
    return 0;
  }
  console.error("usage: pin.mjs look [--outputs FILE] | current | move --to REF | files --base REV | text --to REF --prerelease true|false --kind title|body");
  return 2;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2), process.env).then(
    (code) => process.exit(code),
    (err) => { console.error(`gp-pin: ${err.message}`); process.exit(1); },
  );
}
