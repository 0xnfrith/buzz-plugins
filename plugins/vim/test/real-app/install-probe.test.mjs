// How plugin.sh installs the key probe: from a temporary folder that holds a plugin.js and a manifest.json while Buzz reads it, and nothing
// of either in the repository, where Buzz's install window would offer it to everybody. The desktop app is not here: `xdotool` is a stand-in
// that keeps a copy of the folder whose path is typed into the folder chooser. Run: node --test plugins/vim/test/real-app/install-probe.test.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const here = import.meta.dirname;
const inRepository = () => readdirSync(here).sort();

test("install-probe installs from a temporary folder with both files, removes it, and leaves neither in the repository", () => {
  const work = mkdtempSync(join(tmpdir(), "install-probe-"));
  try {
    const bin = join(work, "bin");
    const temp = join(work, "tmp");
    mkdirSync(bin);
    mkdirSync(temp);
    const program = (name, text) => {
      writeFileSync(join(bin, name), `#!/bin/bash\n${text}\n`);
      chmodSync(join(bin, name), 0o755);
    };
    program("sleep", ":");
    program("xdotool", `if [ "$1" = search ]; then echo 1; fi\nif [ "$1" = type ]; then printf '%s\\n' "\${@: -1}" >>"${work}/typed"; cp -r "\${@: -1}" "${work}/seen"; fi`);
    const before = inRepository();
    const result = spawnSync("bash", [join(here, "plugin.sh"), "install-probe"], { encoding: "utf8", env: { PATH: `${bin}:${process.env.PATH}`, HOME: work, TMPDIR: temp } });
    assert.equal(result.status, 0, result.stderr);

    const typed = readFileSync(join(work, "typed"), "utf8").trim().split("\n");
    assert.equal(typed.length, 1);
    assert.ok(typed[0].startsWith(`${temp}/`), `${typed[0]} is a temporary folder`);
    assert.deepEqual(readdirSync(join(work, "seen")).sort(), ["manifest.json", "plugin.js"]);
    assert.equal(readFileSync(join(work, "seen/plugin.js"), "utf8"), readFileSync(join(here, "key-probe.js"), "utf8"));
    const manifest = JSON.parse(readFileSync(join(work, "seen/manifest.json"), "utf8"));
    assert.equal(manifest.id, "megatech.key-probe", "the id check.sh looks for");
    assert.equal(manifest.apiVersion, 1);
    assert.match(manifest.name, /do not install/);

    assert.ok(!existsSync(typed[0]), "the temporary folder is gone");
    assert.deepEqual(readdirSync(temp), []);
    assert.deepEqual(inRepository(), before);
    assert.ok(!before.includes("manifest.json") && !before.includes("plugin.js"));
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});
