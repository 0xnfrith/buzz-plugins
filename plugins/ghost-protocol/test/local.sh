#!/usr/bin/env bash
# Runs the GHOST Protocol plugin's tests on this machine, the way .github/workflows/ghost-protocol-tests.yml runs them in CI, in one command,
# on a machine that has `dev-env` (a command that brings up a local development stack with the Buzz web app built headless in Chromium).
#
#   plugins/ghost-protocol/test/local.sh [unit | browser | install | all]      (all is the default: unit, then browser, then install)
#
#   unit     the type check, the lint of React's hooks, the unit tests, the fake `docker` tests and the check that the committed plugin.js is the build of src/
#   browser  the browser suite (test/run.sh) in headless Chromium against block/buzz-app's production web build at BUZZ_APP_REF
#   install  the install check (test/install/run.sh) and the same check on broken copies (test/install/breaks.sh)
#
# What it needs: `dev-env` on the PATH (or DEV_ENV naming it), with its stack up (`dev-env up`) for a class that has the Buzz app; node 24
# with corepack; git; and for `install` and `all`, rustup with cargo (the app's rust-toolchain.toml names the toolchain, installed here when it
# is missing: into this machine's rustup folder when this user may write it, else into one of its own in $GHOST_PROTOCOL_LOCAL_STATE).
# Without them `install` and `all` refuse before anything runs (exit 3), and `unit` and `browser` still run.
# It reads `dev-env env` for the app's Chromium (DEV_ENV_APP_BROWSERS), which it copies once as the start of a browser folder of its own.
#
# Its own checkout of block/buzz-app: the suite copies its specs and a fixture into the app checkout it runs in, and the pin it must run at is
# BUZZ_APP_REF of the workflow, which need not be the commit dev-env builds. So it keeps a checkout of its own, in
# $GHOST_PROTOCOL_LOCAL_STATE (default ~/.cache/buzz-plugins-ghost-protocol), and never writes to dev-env's. Each run puts that checkout back at
# BUZZ_APP_REF with no change to a tracked file and no untracked file (its packages and build output, which git ignores, are kept), and
# installs its packages again only when the commit changed. Git runs with no global or system configuration, as for a public repository.
#
# The install check reads the plugin from GitHub, as a person adds it, only when this checkout's origin is the repository it reads
# (INSTALL_REPOSITORY, default the upstream one), the branch this checkout is on is pushed there and this folder is the pushed commit; then it
# runs exactly as CI does, broken copies included. Otherwise (a branch not pushed yet, or a fork) it installs the plugin from this
# folder (INSTALL_SOURCE=folder) and runs the broken copies that need no GitHub, and its last line says what did not run. INSTALL_SOURCE, set
# by the caller, is kept as given.
#
# Exit codes: 0 every part asked for passed; 1 a part failed (its own output says where); 2 usage; 3 this machine cannot run it (a line says why).
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
plugin=$(cd "$here/.." && pwd)
repo=$(cd "$plugin/../.." && pwd)
what=${1:-all}
[ $# -le 1 ] || { echo "usage: $0 [unit | browser | install | all]" >&2; exit 2; }
case $what in unit|browser|install|all) ;; *) echo "usage: $0 [unit | browser | install | all]" >&2; exit 2 ;; esac
say() { printf 'local.sh: %s\n' "$*"; }
cannot() { printf 'local.sh: %s\n' "$*" >&2; exit 3; }
step() { printf '\n==== %s\n' "$*"; }

command -v node >/dev/null 2>&1 || cannot "needs node 24 with corepack"
command -v corepack >/dev/null 2>&1 || cannot "needs corepack (it comes with node)"
command -v git >/dev/null 2>&1 || cannot "needs git"
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
# The pnpm that the plugin's CI job prepares (ghost-protocol-tests.yml, job `test`).
PLUGIN_PNPM=$(sed -n 's/^ *corepack prepare \(pnpm@[0-9][0-9.]*\) --activate$/\1/p' "$repo/.github/workflows/ghost-protocol-tests.yml" | head -n 1)
[ -n "$PLUGIN_PNPM" ] || cannot "the workflow names no pnpm version for the plugin"

# The install check builds bridge.rs with cargo, through rustup (the app's rust-toolchain.toml names the toolchain). Asked before anything runs,
# so a machine without them is told at once, not after the unit tests and the browser suite.
need_rust() {
  local missing=()
  command -v rustup >/dev/null 2>&1 || missing+=("no rustup")
  command -v cargo >/dev/null 2>&1 || missing+=("no cargo")
  if [ "${#missing[@]}" -gt 0 ]; then
    cannot "the install check builds bridge.rs with cargo through rustup, and this machine has ${missing[0]}${missing[1]:+ and ${missing[1]}}: install rustup (https://rustup.rs), or run 'local.sh unit' and 'local.sh browser', which need neither"
  fi
}
case $what in install|all) need_rust ;; esac

# plugin.js as it was before the build (run_unit): put back on every exit, the build's failure and an interrupt included, so a run never
# leaves this folder changed.
PLUGIN_JS_KEPT=""
restore_plugin_js() {
  [ -n "$PLUGIN_JS_KEPT" ] || return 0
  cmp -s "$PLUGIN_JS_KEPT" "$plugin/plugin.js" || cp "$PLUGIN_JS_KEPT" "$plugin/plugin.js"
  rm -f "$PLUGIN_JS_KEPT"
  PLUGIN_JS_KEPT=""
}
trap restore_plugin_js EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

run_unit() {
  step "unit: install, type check, lint, unit tests, fake docker tests, plugin.js is the build of src/"
  (cd "$plugin" && corepack "$PLUGIN_PNPM" install --frozen-lockfile)
  (cd "$plugin" && corepack "$PLUGIN_PNPM" exec tsc)
  (cd "$plugin" && corepack "$PLUGIN_PNPM" run lint)
  (cd "$plugin" && corepack "$PLUGIN_PNPM" exec vitest run)
  "$here/fake-docker-tests.sh"
  # As CI: the committed plugin.js is what the build writes. The build writes plugin.js itself; the copy kept here is put back on exit
  # (restore_plugin_js), whether the build wrote the same, wrote something else or failed.
  PLUGIN_JS_KEPT=$(mktemp)
  cp "$plugin/plugin.js" "$PLUGIN_JS_KEPT"
  (cd "$plugin" && corepack "$PLUGIN_PNPM" run build)
  cmp -s "$PLUGIN_JS_KEPT" "$plugin/plugin.js" || { say "plugin.js is not the build of src/: run 'corepack $PLUGIN_PNPM run build' in plugins/ghost-protocol and commit it"; return 1; }
}

# --- the app: dev-env's stack, and a checkout of block/buzz-app of this script's own ------------------------------------------------------
STATE=${GHOST_PROTOCOL_LOCAL_STATE:-$HOME/.cache/buzz-plugins-ghost-protocol}
APP=$STATE/buzz-app
BROWSERS=$STATE/browsers
prepare_app() {
  local devenv=${DEV_ENV:-dev-env} envlines dev_browsers ref pm
  command -v "$devenv" >/dev/null 2>&1 || cannot "needs dev-env on the PATH (or DEV_ENV naming it): it brings up the stack with the Buzz app that these tests run in"
  "$devenv" status >/dev/null 2>&1 || cannot "dev-env's stack is not up: run 'dev-env up' first, then this again ('dev-env status' says what answers)"
  envlines=$("$devenv" env) || cannot "'dev-env env' failed"
  dev_browsers=$(printf '%s\n' "$envlines" | sed -n 's/^DEV_ENV_APP_BROWSERS=\(.*\)$/\1/p' | head -n 1)
  [ -n "$dev_browsers" ] || cannot "dev-env's stack on this machine has no Buzz app (its class does not build one), so it has no Chromium for these tests"
  ref=$(sed -n 's/^  BUZZ_APP_REF: \([0-9a-f]\{40\}\)$/\1/p' "$repo/.github/workflows/ghost-protocol-tests.yml" | head -n 1)
  [ -n "$ref" ] || cannot "the workflow names no BUZZ_APP_REF"
  "$repo/.github/check-app-ref.sh" >/dev/null || cannot "BUZZ_APP_REF differs between the workflows (.github/check-app-ref.sh)"

  step "the app: block/buzz-app at $ref, in $APP"
  mkdir -p "$STATE"
  local git=(env GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null GIT_TERMINAL_PROMPT=0 git)
  if [ ! -d "$APP/.git" ]; then
    rm -rf "$APP"
    "${git[@]}" clone --quiet --filter=blob:none --no-checkout https://github.com/block/buzz-app.git "$APP"
  fi
  if ! "${git[@]}" -C "$APP" cat-file -e "$ref^{commit}" 2>/dev/null; then "${git[@]}" -C "$APP" fetch --quiet origin "$ref"; fi
  "${git[@]}" -C "$APP" checkout --quiet --detach --force "$ref"
  # Back to the commit as it is: a run before this one left its specs and fixture here. Ignored files (packages, build output) stay.
  "${git[@]}" -C "$APP" clean -fdq
  [ -z "$("${git[@]}" -C "$APP" status --porcelain)" ] || cannot "$APP could not be put back at $ref"

  # pnpm as the app pins it (package.json's packageManager), through corepack, first on the PATH for the suite's own `pnpm exec`.
  pm=$(node -p "require('$APP/package.json').packageManager")
  [[ "$pm" =~ ^pnpm@[0-9][0-9.]*(\+sha[0-9]+\.[0-9a-f]+)?$ ]] || cannot "the app's packageManager is '$pm', not a pnpm version"
  mkdir -p "$STATE/bin"
  printf '#!/bin/sh\nexec corepack %s "$@"\n' "$pm" >"$STATE/bin/pnpm"
  chmod 0755 "$STATE/bin/pnpm"
  export PATH="$STATE/bin:$PATH"
  if [ "$(cat "$STATE/installed" 2>/dev/null || true)" != "$ref" ] || [ ! -d "$APP/node_modules" ]; then
    (cd "$APP" && pnpm install --frozen-lockfile)
    echo "$ref" >"$STATE/installed"
  fi
  # Chromium: dev-env's copy is the start of this script's own folder (hard links where the disk allows), and Playwright adds a build the
  # app at this commit wants when it is not there. dev-env's folder is never written.
  export PLAYWRIGHT_BROWSERS_PATH=$BROWSERS
  if [ ! -d "$BROWSERS" ] && [ -d "$dev_browsers" ]; then cp -al "$dev_browsers" "$BROWSERS" 2>/dev/null || cp -a "$dev_browsers" "$BROWSERS"; fi
  (cd "$APP" && pnpm exec playwright install chromium)
}

run_browser() {
  step "browser: the browser suite (test/run.sh)"
  "$here/run.sh" "$APP"
}

NOT_RUN=""
# A repository's URL as one form, so that the https, ssh and scp forms of the same GitHub repository, with or without .git, compare equal.
repo_id() {
  local u=${1%/}
  u=${u%.git}
  case $u in
    git@github.com:*) u=https://github.com/${u#git@github.com:} ;;
    ssh://git@github.com/*) u=https://github.com/${u#ssh://git@github.com/} ;;
  esac
  printf '%s' "$u"
}
run_install() {
  step "install: the install check (test/install/run.sh) and broken copies (test/install/breaks.sh)"
  local channel branch upstream origin reads why=""
  channel=$(sed -n 's/^channel *= *"\(.*\)"/\1/p' "$APP/rust-toolchain.toml")
  [ -n "$channel" ] || cannot "the app's rust-toolchain.toml names no channel"
  # The toolchain: the machine's own when it has the channel. When it lacks it and its rustup folder is not this user's to write (a
  # toolchain installed for every user, by root or by an image's build), the channel goes into a rustup folder of its own in $STATE.
  if ! rustup toolchain list 2>/dev/null | grep -q "^$channel-"; then
    local home=${RUSTUP_HOME:-$HOME/.rustup}
    if ! { [ -d "$home" ] && [ -w "$home" ] && [ -w "$home/toolchains" ]; } && ! { [ ! -e "$home" ] && [ -w "$(dirname "$home")" ]; }; then
      export RUSTUP_HOME=$STATE/rustup
      mkdir -p "$RUSTUP_HOME"
      say "this machine's rustup folder $home has no toolchain $channel and is not this user's to write: it goes in $RUSTUP_HOME"
    fi
    rustup toolchain list 2>/dev/null | grep -q "^$channel-" || rustup toolchain install "$channel" --profile minimal
  fi
  export RUSTUP_TOOLCHAIN=$channel
  INSTALL_BRIDGE=$("$here/install/build-bridge.sh" "$APP")
  export INSTALL_BRIDGE
  if [ -z "${INSTALL_SOURCE:-}" ]; then
    # From GitHub only when the repository the install check reads (install/run.sh's INSTALL_REPOSITORY) is this checkout's origin, and this
    # branch is pushed there at this commit. On a fork, origin is the fork, and the check would read a branch the other repository lacks.
    branch=$(git -C "$repo" symbolic-ref --short -q HEAD || true)
    upstream=$(git -C "$repo" rev-parse -q --verify "refs/remotes/origin/$branch" 2>/dev/null || true)
    origin=$(git -C "$repo" remote get-url origin 2>/dev/null || true)
    reads=${INSTALL_REPOSITORY:-https://github.com/0xnfrith/buzz-plugins}
    if [ "$(repo_id "$origin")" != "$(repo_id "$reads")" ]; then
      why="this checkout's origin (${origin:-none}) is not the repository the install check reads ($reads): set INSTALL_REPOSITORY to origin's https URL to read it"
    elif [ -z "$branch" ] || [ "$upstream" != "$(git -C "$repo" rev-parse HEAD)" ] || [ -n "$(git -C "$repo" status --porcelain --untracked-files=no -- plugins/ghost-protocol)" ]; then
      why="this branch is not pushed at this commit (push it and run 'local.sh install' again)"
    fi
    if [ -z "$why" ]; then
      export INSTALL_SOURCE=git INSTALL_REFERENCE=${INSTALL_REFERENCE:-$branch}
      say "the branch $branch is pushed at this commit: the plugin is installed from GitHub, as CI does"
    else
      export INSTALL_SOURCE=folder INSTALL_FOLDER=$plugin INSTALL_BREAKS_FROM_DISK_ONLY=1
      NOT_RUN="the install from GitHub and the two broken copies that read GitHub did not run: $why"
      say "the plugin is installed from this folder: $why"
    fi
  fi
  "$here/install/run.sh" "$APP"
  # breaks.sh runs every broken copy from disk itself; INSTALL_SOURCE is its own per copy.
  env -u INSTALL_SOURCE -u INSTALL_FOLDER "$here/install/breaks.sh" "$APP"
}

case $what in
  unit) run_unit ;;
  browser) prepare_app; run_browser ;;
  install) prepare_app; run_install ;;
  all) run_unit; prepare_app; run_browser; run_install ;;
esac
step "done: $what passed"
[ -z "$NOT_RUN" ] || say "not run: $NOT_RUN"
