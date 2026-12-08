#!/usr/bin/env bash
# Whether the install check's broken copies (breaks.sh) run for a change. They are nine more runs of the install check, most of the `install`
# job's time, and what they prove is that the check itself fails where it should: their answer changes only when what they read changes. So
# they run when the change touches one of INPUTS below, and always for a push to main, a run by hand and anything this script cannot read. The
# install check of the plugin itself (run.sh, from GitHub) runs on every change to the plugin, whatever this says.
#
#   plugins/ghost-protocol/test/install/breaks-inputs.sh           reads EVENT, BASE and HEAD, appends run=true|false to $GITHUB_OUTPUT
#   plugins/ghost-protocol/test/install/breaks-inputs.sh --list    prints INPUTS, one a line (breaks-inputs.test.mjs reads them)
#
# Run from the repository's root. EVENT is the event's name; BASE and HEAD are commits:
#   pull_request   the files GitHub lists as changed: `git diff BASE...HEAD`, from their merge base
#   merge_group    `git diff BASE HEAD`, the group's base and the group's commit
#   push           always (tests.yml runs on a push to main only): every merge is checked in full
#   anything else  always (a run by hand)
# A BASE or HEAD that is not in the history also runs them. Writes a line to $GITHUB_STEP_SUMMARY when that is set.
set -euo pipefail

# What the broken copies read, from the repository's root. A folder ends in /. breaks-inputs.test.mjs holds this list to the files that
# make-breaks.mjs and the check read, so a new input cannot be left out, and an old one cannot stay:
#   - test/install/: breaks.sh, make-breaks.mjs, run.sh, build-bridge.sh, bridge.rs and install.spec.mjs, the harness itself;
#   - manifest.json, README.md, icon.png and LICENSE: make-breaks.mjs copies them into every copy, and the spec holds the review to manifest.json;
#   - the workflow: the job's steps, and BUZZ_APP_REF, the commit of block/buzz-app the check runs in.
# Not plugin.js, on purpose: it is the build of src/, so it changes with nearly every change to the plugin, and the breaks are edits of it at
# fixed places. The `test` job runs make-breaks.mjs on every change, which fails when one of those places is gone or is there twice; a change
# that keeps the places but changes what a break does is caught by the full run on main after the merge.
INPUTS=(
  plugins/ghost-protocol/test/install/
  plugins/ghost-protocol/manifest.json
  plugins/ghost-protocol/README.md
  plugins/ghost-protocol/icon.png
  plugins/ghost-protocol/LICENSE
  .github/workflows/ghost-protocol-tests.yml
)

if [ "${1:-}" = "--list" ]; then
  printf '%s\n' "${INPUTS[@]}"
  exit 0
fi
[ $# -eq 0 ] || { echo "usage: $0 [--list]" >&2; exit 2; }
: "${GITHUB_OUTPUT:?GITHUB_OUTPUT is not set}"

zero=0000000000000000000000000000000000000000
have() { [ -n "$1" ] && [ "$1" != "$zero" ] && git cat-file -e "$1^{commit}" 2>/dev/null; }

why=""
range=()
case "${EVENT:-}" in
  pull_request)
    if have "${BASE:-}" && have "${HEAD:-}" && git merge-base "$BASE" "$HEAD" >/dev/null 2>&1; then range=("$BASE...$HEAD"); else why="the base or the head of the pull request is not in the history"; fi ;;
  merge_group)
    if have "${BASE:-}" && have "${HEAD:-}"; then range=("$BASE" "$HEAD"); else why="the base of the merge group is not in the history"; fi ;;
  push) why="a push to main is always checked in full" ;;
  *) why="run by hand (${EVENT:-no event})" ;;
esac

if [ ${#range[@]} -gt 0 ]; then
  # NUL-separated, so no name is quoted; --no-renames lists a moved file at both its old and its new place.
  list=$(mktemp)
  trap 'rm -f "$list"' EXIT
  git diff -z --no-renames --name-only "${range[@]}" >"$list"
  while IFS= read -r -d '' file; do
    for input in "${INPUTS[@]}"; do
      if [[ $input == */ && $file == "$input"* ]] || [ "$file" = "$input" ]; then
        why="${file//$'\n'/ } changed"
        break 2
      fi
    done
  done <"$list"
fi

if [ -n "$why" ]; then run=true; else run=false; why="none of their inputs changed"; fi
echo "run=$run" >>"$GITHUB_OUTPUT"
echo "Broken copies of the plugin: $([ "$run" = true ] && echo run || echo skipped), $why."
echo "Broken copies of the plugin: $([ "$run" = true ] && echo run || echo skipped), $why." >>"${GITHUB_STEP_SUMMARY:-/dev/null}"
