// The plugin is tested against two commits of block/buzz-app: the one every workflow that builds the app names, as BUZZ_APP_REF (the shared
// guard, .github/check-app-ref.sh, keeps it the same everywhere), and a newer release, under a name of the plugin's own. This checks what is
// specific to this workflow: each is one full commit, each job checks the app out at its own, and NOTES.md says the same two.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const workflow = readFileSync(join(root, ".github", "workflows", "megatech-ui-tests.yml"), "utf8");
const notes = readFileSync(join(root, "plugins", "megatech-ui", "NOTES.md"), "utf8");
const NAMES = ["BUZZ_APP_REF", "MEGATECH_UI_NEWEST_REF"];
const commit = (name) => {
  const definitions = [...workflow.matchAll(new RegExp(`^ {2}${name}: (\\S+)(?: .*)?$`, "gm"))];
  assert.equal(definitions.length, 1, `${name} is defined once`);
  assert.match(definitions[0][1], /^[0-9a-f]{40}$/, `${name} is a 40-character commit, not a branch or a short name`);
  return definitions[0][1];
};

test("the workflow names two full commits for the app, and one job uses each", () => {
  assert.notEqual(...NAMES.map(commit));
  for (const name of NAMES) assert.equal(workflow.split(`          ref: \${{ env.${name} }}\n`).length, 2, `one checkout at ${name}`);
});

test("the job at the shared commit runs the shared guard before it checks the app out", () => {
  const guard = workflow.indexOf("run: .github/check-app-ref.sh");
  assert.ok(guard > 0, "the browser job runs the guard");
  assert.ok(guard < workflow.indexOf("repository: block/buzz-app"), "and runs it first");
});

test("NOTES.md says the plugin was tested against the commits the workflow runs", () => {
  const tested = notes.split("\n").filter((line) => line.startsWith("**Tested against**"));
  assert.equal(tested.length, 1, "NOTES.md has one 'Tested against' line");
  for (const name of NAMES) assert.ok(tested[0].includes(`\`${commit(name)}\``), `${name}'s commit is not in it`);
});
