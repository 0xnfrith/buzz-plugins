#!/usr/bin/env bash
# Runs test/web/megatech-ui.spec.mjs against the real Buzz web build (headless Chromium, fixture relay).
#
#   plugins/megatech-ui/test/run.sh /path/to/block/buzz-app/checkout [extra playwright args]
#
# The checkout needs `pnpm install --frozen-lockfile` and `pnpm exec playwright install chromium` done once, and must be at one of the two
# commits the workflow names (.github/workflows/megatech-ui-tests.yml). The script copies the plugin, a small wrapper and the spec into the
# checkout (a scratch clone, not a place to commit) and adds the plugin to the harness's installed-fixture list, so it goes through the same
# registration code as a bundled one. Screenshots land in $SHOTS if set. It works with the bash and the tools of macOS as well as of Linux.
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
app=$(cd "$1" && pwd); shift
mkdir -p "$app/tests/fixtures/megatech-ui"
cp "$here/plugin.js" "$here/manifest.json" "$here/test/web/fixture.tsx" "$app/tests/fixtures/megatech-ui/"
cp "$here/test/web/megatech-ui.spec.mjs" "$app/tests/browser/megatech-ui.spec.mjs"
(cd "$app" && git checkout -- tests/browser/plugin-fixtures.tsx)
node - "$app/tests/browser/plugin-fixtures.tsx" <<'JS'
const fs = require("node:fs");
const file = process.argv[2];
let text = fs.readFileSync(file, "utf8");
const after = (line, added) => {
  if (!line.test(text)) throw new Error(`the harness's fixture list was not found (${line}); the plugin was not registered`);
  text = text.replace(line, (found) => `${found}\n${added}`);
};
after(/^import shortcutManifest .*$/m, 'import { megatechUiFixture } from "../fixtures/megatech-ui/fixture";');
after(/^ {2}\{ manifest: \{ \.\.\.shortcutManifest, apiVersion: 1 \}, module: shortcutCounter \},$/m, "  megatechUiFixture,");
fs.writeFileSync(file, text);
JS
cd "$app"
exec nice -n 10 pnpm exec playwright test --config tests/browser/playwright.config.mjs \
  tests/browser/megatech-ui.spec.mjs --project chromium --no-deps --workers=1 "$@"
