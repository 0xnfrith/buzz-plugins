#!/usr/bin/env bash
# The pin job of .github/workflows/gp-pin.yml: makes the one standing pull request hold the pin `pin.mjs look` decided, from the branch
# gp-pin/standing into main. Run from the root of a full clone of main (fetch-depth 0), with node and pnpm on the PATH.
#
# Environment: GH_TOKEN (the pin App's token: Contents write and Pull requests write on this repository), GH_REPO (owner/name), and the
# look's outputs RESULT, REASON, TO, PRERELEASE, STANDING (the standing pull request's number, or empty). POST, if set, is a file this script
# writes the room's line to, when it opened, updated or closed a pull request; nothing is written when there was nothing to do.
#
# What it does, by the look's reason:
#   standing_stale     main already pins the target (a person moved it, or the release the pull request pinned was withdrawn): the standing
#                      pull request is closed with a comment.
#   no_standing        main, the move, plugin.js rebuilt, the files checked, one commit on main pushed to gp-pin/standing (forced: no open
#                      pull request reads the branch, and a closed one's branch is replaced), and the pull request opened.
#   standing_differs   the same move made on main, committed as a merge of main into the standing branch (its head first, then main), pushed
#   standing_behind    as a fast-forward, never forced: what a reviewer read stays, GitHub drops the approval of the old head, and a branch main
#                      moved past is brought up to it, so a conflict cannot stop its checks without a word. When the tree is the branch's and main
#                      is already in it, nothing is pushed. Then its title and body are made again (taking `HOLD:` off once the release is
#                      promoted, which wakes merge-by-policy).
# A main the move cannot apply to (a rule that no longer matches there) fails the run, which says so in the thread.
set -Eeuo pipefail
umask 077

die() { echo "::error title=gp-pin::$*"; exit 1; }
[ "${RESULT:-}" = needed ] || { echo "gp-pin: nothing to do (${REASON:-})"; exit 0; }
[[ ${GH_REPO:-} =~ ^[A-Za-z0-9-]+/[A-Za-z0-9._-]+$ ]] || die "GH_REPO is not owner/name"
[ -n "${GH_TOKEN:-}" ] || die "no token"
[[ ${STANDING:-} =~ ^[0-9]*$ ]] || die "STANDING is not a number"
[[ ${PRERELEASE:-} =~ ^(true|false)$ ]] || die "PRERELEASE is not true or false"

BRANCH=gp-pin/standing
# The tool is copied out of main's checkout first: the move checks out other trees, and the tool that runs is main's.
tool=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/gp-pin-tool.XXXXXX")
cp "$(dirname "$0")/pin.mjs" "$tool/pin.mjs"
pin() { node "$tool/pin.mjs" "$@"; }
api() { gh api -H 'Accept: application/vnd.github+json' -H 'X-GitHub-Api-Version: 2022-11-28' "$@"; }
say() { [ -z "${POST:-}" ] || printf '%s\n' "$*" >"$POST"; }

# The token reaches git as a header in git's own environment, never on a command line or in .git/config.
auth=$(printf 'x-access-token:%s' "$GH_TOKEN" | base64 -w0)
export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0="http.https://github.com/.extraheader" GIT_CONFIG_VALUE_0="AUTHORIZATION: basic $auth"
git config user.name 0xnfrith
git config user.email 1100287+0xnfrith@users.noreply.github.com

if [ "$REASON" = standing_stale ]; then
  [ -n "$STANDING" ] || die "standing_stale without a standing pull request"
  api -X POST "repos/$GH_REPO/issues/$STANDING/comments" -f body="This pull request no longer pins the newest release: main already pins it, or the release it pinned was withdrawn. Closed by the pin workflow." >/dev/null
  api -X PATCH "repos/$GH_REPO/pulls/$STANDING" -f state=closed >/dev/null
  say "closed the standing pin pull request #$STANDING: main already pins the newest release, or its release was withdrawn."
  exit 0
fi

parseRef() { [[ $1 =~ ^ghcr\.io/0xnfrith/ghost-protocol:([0-9]+\.[0-9]+\.[0-9]+)@sha256:[0-9a-f]{64}$ ]] || die "not a pinned reference: $1"; }
parseRef "$TO"
version=${BASH_REMATCH[1]}

# The move is always made on main's tree: main, then the move, then plugin.js rebuilt, then the check that exactly the pin's files changed.
# Prints the tree. With no standing pull request it is committed on main; with one, it is committed as a MERGE of main into the
# standing branch (parents: the branch's head, then main), so the branch is brought up to main and only ever moves forward.
moved_tree() {
  git checkout -q --detach origin/main
  pin move --root "$PWD" --to "$TO" >&2
  (cd plugins/ghost-protocol && pnpm install --frozen-lockfile && pnpm run build) >&2
  pin files --root "$PWD" --base origin/main >&2
  git add -A
  git write-tree
}

title=$(pin text --to "$TO" --prerelease "$PRERELEASE" --kind title)
body=$(pin text --to "$TO" --prerelease "$PRERELEASE" --kind body)
message="GHOST Protocol: pin the v$version image"

if [ -z "$STANDING" ]; then
  tree=$(moved_tree)
  commit=$(git commit-tree "$tree" -p origin/main -m "$message" -m "Moved by .github/workflows/gp-pin.yml to $TO.")
  git push -q --force origin "$commit:refs/heads/$BRANCH"
  number=$(api -X POST "repos/$GH_REPO/pulls" -f title="$title" -f body="$body" -f head="$BRANCH" -f base=main --jq .number)
  say "opened pin pull request #$number: $title. It needs a reviewer's approval on its head once its checks are green. https://github.com/$GH_REPO/pull/$number"
  exit 0
fi

git fetch -q origin "refs/heads/$BRANCH:refs/remotes/origin/$BRANCH"
head=$(git rev-parse "origin/$BRANCH")
tree=$(moved_tree)
what="made its title and body again"
if [ "$tree" != "$(git rev-parse "$head^{tree}")" ] || ! git merge-base --is-ancestor origin/main "$head"; then
  commit=$(git commit-tree "$tree" -p "$head" -p origin/main -m "$message" -m "Main merged in, and the pin moved by .github/workflows/gp-pin.yml to $TO.")
  git push -q origin "$commit:refs/heads/$BRANCH" # a fast-forward: the branch's head is the first parent; never forced
  what="brought it up to main at v$version (a new head: it needs a new approval)"
fi
api -X PATCH "repos/$GH_REPO/pulls/$STANDING" -f title="$title" -f body="$body" >/dev/null
say "pin pull request #$STANDING: $what. $title. https://github.com/$GH_REPO/pull/$STANDING"
