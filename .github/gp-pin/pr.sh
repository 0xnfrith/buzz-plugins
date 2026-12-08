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
#   no_standing        branch gp-pin/standing from main, move, rebuild, check the files, commit, push (forced: no open pull request reads the
#                      branch, and a closed one's branch is replaced), open the pull request.
#   standing_differs   the standing pull request's branch, as it is: when its pin is not the target, move, rebuild, check, commit on top and push
#                      (never forced: what a reviewer read stays, and GitHub drops the approval of the old head); then its title and body are
#                      made again (taking `HOLD:` off once the release is promoted, which wakes merge-by-policy).
# A branch the move cannot apply to (a rule that no longer matches there) fails the run, which says so in the room.
set -Eeuo pipefail
umask 077

die() { echo "::error title=gp-pin::$*"; exit 1; }
[ "${RESULT:-}" = needed ] || { echo "gp-pin: nothing to do (${REASON:-})"; exit 0; }
[[ ${GH_REPO:-} =~ ^[A-Za-z0-9-]+/[A-Za-z0-9._-]+$ ]] || die "GH_REPO is not owner/name"
[ -n "${GH_TOKEN:-}" ] || die "no token"
[[ ${STANDING:-} =~ ^[0-9]*$ ]] || die "STANDING is not a number"
[[ ${PRERELEASE:-} =~ ^(true|false)$ ]] || die "PRERELEASE is not true or false"

BRANCH=gp-pin/standing
here=$(cd "$(dirname "$0")" && pwd)
pin() { node "$here/pin.mjs" "$@"; }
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

move_build_commit() { # on the checked-out branch: move to $TO, rebuild plugin.js, hold the change to the pin's files, commit
  local base
  base=$(git rev-parse HEAD)
  pin move --to "$TO"
  (cd plugins/ghost-protocol && pnpm install --frozen-lockfile && pnpm run build)
  pin files --base "$base"
  git add -A
  git commit -q -m "GHOST Protocol: pin the v$version image" -m "Moved by .github/workflows/gp-pin.yml to $TO."
}

title=$(pin text --to "$TO" --prerelease "$PRERELEASE" --kind title)
body=$(pin text --to "$TO" --prerelease "$PRERELEASE" --kind body)

if [ -z "$STANDING" ]; then
  git checkout -q -B "$BRANCH" origin/main
  move_build_commit
  git push -q --force origin "HEAD:refs/heads/$BRANCH"
  number=$(api -X POST "repos/$GH_REPO/pulls" -f title="$title" -f body="$body" -f head="$BRANCH" -f base=main --jq .number)
  say "opened pin pull request #$number: $title. It needs a reviewer's approval on its head once its checks are green. https://github.com/$GH_REPO/pull/$number"
  exit 0
fi

git fetch -q origin "refs/heads/$BRANCH:refs/remotes/origin/$BRANCH"
git checkout -q -B "$BRANCH" "origin/$BRANCH"
current=$(pin current)
what="updated its title"
if [ "$current" != "$TO" ]; then
  move_build_commit
  git push -q origin "HEAD:refs/heads/$BRANCH"
  what="moved it to v$version (a new head: it needs a new approval)"
fi
api -X PATCH "repos/$GH_REPO/pulls/$STANDING" -f title="$title" -f body="$body" >/dev/null
say "pin pull request #$STANDING: $what. $title. https://github.com/$GH_REPO/pull/$STANDING"
