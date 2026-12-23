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
#   no_standing        main, the move, plugin.js rebuilt, the files checked; gp-pin/standing put at main (made, or moved: no open pull
#                      request reads it, and a closed one's branch is replaced), then GitHub makes one commit of the move on it; the pull
#                      request opened.
#   standing_differs   main merged into the standing branch by GitHub (its head first, then main) when main is not in it yet, then GitHub
#   standing_behind    makes one commit of the move on top: the branch only moves forward, never forced, what a reviewer read stays, GitHub
#                      drops the approval of the old head, and a branch main moved past is brought up to it, so a conflict cannot stop its
#                      checks without a word. When the tree is the branch's and main is already in it, nothing is made. Then its title and
#                      body are made again (taking `HOLD:` off once the release is promoted, which wakes merge-by-policy).
# Every commit is GitHub's (createCommitOnBranch and the merges endpoint), so GitHub signs it: the pin policy takes no other.
# A main the move cannot apply to (a rule that no longer matches there) fails the run, which says so in the thread.
# A step that fails inside $(...) stops the run too: without inherit_errexit bash turns `set -e` off there, and a failed move, build or file
# check in moved_tree would be committed all the same.
set -Eeuo pipefail
shopt -s inherit_errexit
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

# The token reaches git as a header in git's own environment, never on a command line or in .git/config. git only reads: every commit is
# made by GitHub (below), so none is pushed from here.
auth=$(printf 'x-access-token:%s' "$GH_TOKEN" | base64 -w0)
export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0="http.https://github.com/.extraheader" GIT_CONFIG_VALUE_0="AUTHORIZATION: basic $auth"
git config user.name 0xnfrith
git config user.email 1100287+0xnfrith@users.noreply.github.com

# GitHub makes every commit of the branch, so GitHub signs each one (committer web-flow): the pin policy that approves a pin bot's pull
# request takes only commits GitHub made. A commit is made with createCommitOnBranch, on top of the branch's head as read, with the files
# that differ between that head and the tree the move made; main is brought in with the merges endpoint. After each, the branch is read
# back: its head must be the commit GitHub said, on the head it was made on, with the tree expected, or the run stops.
commit_on_branch() { # <head> <tree> <headline> <body>
  local head=$1 tree=$2 work adds dels input oid
  work=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/gp-pin-commit.XXXXXX")
  echo '[]' >"$work/adds"
  echo '[]' >"$work/dels"
  while IFS=$'\t' read -r st path; do
    if [ "$st" = D ]; then
      jq -c --arg p "$path" '. + [{path: $p}]' "$work/dels" >"$work/next" && mv "$work/next" "$work/dels"
    else
      git cat-file blob "$tree:$path" | base64 -w0 >"$work/blob"
      jq -c --arg p "$path" --rawfile c "$work/blob" '. + [{path: $p, contents: $c}]' "$work/adds" >"$work/next" && mv "$work/next" "$work/adds"
    fi
  done < <(git diff --name-status --no-renames "$head" "$tree")
  jq -n --arg repo "$GH_REPO" --arg branch "$BRANCH" --arg head "$head" --arg h "$3" --arg b "$4" --slurpfile adds "$work/adds" --slurpfile dels "$work/dels" \
    '{query: "mutation($input: CreateCommitOnBranchInput!) { createCommitOnBranch(input: $input) { commit { oid } } }",
      variables: {input: {branch: {repositoryNameWithOwner: $repo, branchName: $branch}, expectedHeadOid: $head, message: {headline: $h, body: $b},
        fileChanges: {additions: $adds[0], deletions: $dels[0]}}}}' >"$work/input"
  oid=$(api graphql --input "$work/input" --jq '.data.createCommitOnBranch.commit.oid') || { rm -rf "$work"; die "GitHub did not make the commit on $BRANCH"; }
  rm -rf "$work"
  [[ $oid =~ ^[0-9a-f]{40}$ ]] || die "GitHub did not answer with the commit it made on $BRANCH"
  read_back "$oid" "$head" "$tree"
}
# The branch as GitHub has it now. The `+` takes it even when it does not follow from the copy this clone holds: a merged pull request's
# branch stays, the checkout brings it, and the next release puts it at main again.
fetch_branch() { git fetch -q origin "+refs/heads/$BRANCH:refs/remotes/origin/$BRANCH" || die "$BRANCH could not be read from GitHub"; }
read_back() { # <commit> <parent> [<tree>]: the branch's head is that commit, on that parent, with that tree
  fetch_branch
  [ "$(git rev-parse "origin/$BRANCH")" = "$1" ] && [ "$(git rev-parse "origin/$BRANCH^")" = "$2" ] || die "$BRANCH is not the commit GitHub made"
  [ -z "${3:-}" ] || [ "$(git rev-parse "origin/$BRANCH^{tree}")" = "$3" ] || die "the commit GitHub made on $BRANCH is not the move checked here"
}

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
# Prints the tree, or stops the run. With no standing pull request it is committed on main; with one, it is committed as a MERGE of main into the
# standing branch (parents: the branch's head, then main), so the branch is brought up to main and only ever moves forward.
moved_tree() {
  git checkout -q -f --detach origin/main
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
  main=$(git rev-parse origin/main)
  # The branch is put at main (no open pull request reads it: a closed one's branch is replaced), then GitHub makes the one commit on it.
  if git ls-remote --exit-code origin "refs/heads/$BRANCH" >/dev/null 2>&1; then
    api -X PATCH "repos/$GH_REPO/git/refs/heads/$BRANCH" -f sha="$main" -F force=true >/dev/null
  else
    api -X POST "repos/$GH_REPO/git/refs" -f ref="refs/heads/$BRANCH" -f sha="$main" >/dev/null
  fi
  commit_on_branch "$main" "$tree" "$message" "Moved by .github/workflows/gp-pin.yml to $TO."
  number=$(api -X POST "repos/$GH_REPO/pulls" -f title="$title" -f body="$body" -f head="$BRANCH" -f base=main --jq .number)
  say "opened pin pull request #$number: $title. It needs a reviewer's approval on its head once its checks are green. https://github.com/$GH_REPO/pull/$number"
  exit 0
fi

fetch_branch
head=$(git rev-parse "origin/$BRANCH")
tree=$(moved_tree)
what="made its title and body again"
if [ "$tree" != "$(git rev-parse "$head^{tree}")" ] || ! git merge-base --is-ancestor origin/main "$head"; then
  # main merged in first, by GitHub (a merge on top of the head: the branch only moves forward, never forced), then the pin's files moved
  # by one commit of GitHub's, when the merge's tree is not already the move's.
  if ! git merge-base --is-ancestor origin/main "$head"; then
    merged=$(api -X POST "repos/$GH_REPO/merges" -f base="$BRANCH" -f head=main -f commit_message="Merge main into $BRANCH (gp-pin)" --jq .sha) ||
      die "main could not be merged into $BRANCH"
    [[ $merged =~ ^[0-9a-f]{40}$ ]] || die "the merge of main into $BRANCH did not answer with a commit"
    read_back "$merged" "$head"
    head=$merged
  fi
  [ "$tree" = "$(git rev-parse "$head^{tree}")" ] || commit_on_branch "$head" "$tree" "$message" "The pin moved by .github/workflows/gp-pin.yml to $TO."
  what="brought it up to main at v$version (a new head: it needs a new approval)"
fi
api -X PATCH "repos/$GH_REPO/pulls/$STANDING" -f title="$title" -f body="$body" >/dev/null
say "pin pull request #$STANDING: $what. $title. https://github.com/$GH_REPO/pull/$STANDING"
