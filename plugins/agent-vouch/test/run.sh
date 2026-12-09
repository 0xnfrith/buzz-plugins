#!/usr/bin/env bash
# Runs test/web/vouch.spec.mjs against the real Buzz web build (headless Chromium, fixture relay).
#
#   plugins/agent-vouch/test/run.sh /path/to/block/buzz-app/checkout [extra playwright args]
#
# The checkout needs `pnpm install --frozen-lockfile` and `pnpm exec playwright install chromium` done once, and this folder needs
# `pnpm install` (the spec signs and checks Nostr signatures with @noble/curves). The script copies the built plugin, a small wrapper
# and the spec into the checkout (a scratch clone, not a place to commit) and adds the plugin to the harness's installed-fixture list.
# The plugin goes through the same registration code as a bundled one. Screenshots land in $SHOTS if set.
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
app=$(cd "$1" && pwd); shift
[ -d "$here/node_modules/@noble/curves" ] || { echo "run 'pnpm install' in $here first" >&2; exit 1; }
mkdir -p "$app/tests/fixtures/vouch-plugin"
cp "$here/plugin.js" "$here/manifest.json" "$app/tests/fixtures/vouch-plugin/"
cp "$here/test/web/fixture.tsx" "$app/tests/fixtures/vouch-plugin/fixture.tsx"
cp "$here/test/web/vouch.spec.mjs" "$app/tests/browser/vouch.spec.mjs"
fixtures="$app/tests/browser/plugin-fixtures.tsx"
(cd "$app" && git checkout -- tests/browser/plugin-fixtures.tsx)
sed -i \
  -e '/^import shortcutManifest /a import { vouchFixture } from "../fixtures/vouch-plugin/fixture";' \
  -e '/^  { manifest: { ...shortcutManifest, apiVersion: 1 }, module: shortcutCounter },/a \  vouchFixture,' \
  "$fixtures"
cd "$app"
export VOUCH_PLUGIN_DIR="$here"
exec nice -n 10 pnpm exec playwright test --config tests/browser/playwright.config.mjs \
  tests/browser/vouch.spec.mjs --project chromium --no-deps --workers=1 "$@"
