#!/usr/bin/env bash
# post.sh --check: gets the pinned program and checks that its `messages send` takes the four options the post uses, and sends nothing (CI runs
# it, so the call is proved before the first real post).
# post.sh <file>: posts the file's text as one reply in the release thread, as the pin workflow's own chat identity, mentioning the keys in
# GP_PIN_MENTIONS. The `buzz` command-line program comes from Buzz's public desktop release for Linux, pinned below by version and sha256, and
# is unpacked into the run's own folder (nothing is installed on the runner).
#
# Environment (the workflow's step sets them; this script never prints them): BUZZ_PRIVATE_KEY and BUZZ_RELAY_URL, which `buzz` reads itself;
# ROOM (a uuid), THREAD (the thread's root event, 64 hex) and MENTIONS (64-hex keys, space- or comma-separated). A post that cannot be sent is
# a failure (exit 1), so that a silent thread is never a green run; a malformed name stops it before anything is sent (exit 2).
set -Eeuo pipefail
umask 077
export LC_ALL=C

BUZZ_VERSION=0.5.26
BUZZ_ASSET=Buzz_0.5.26_amd64.deb
BUZZ_SHA256=9c64119401e8d8cd56535fdb66eef8a944a4aece233b5c7ddf7dcd6ed3bb6697

check=0
file=${1:-}
if [ "$file" = --check ]; then
  check=1
else
  [ -n "$file" ] && [ -s "$file" ] || { echo "post.sh: nothing to post" >&2; exit 2; }
fi
[ "$check" = 1 ] || [[ ${ROOM:-} =~ ^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$ ]] || { echo "post.sh: the room is not a uuid: nothing was posted" >&2; exit 2; }
[ "$check" = 1 ] || [[ ${THREAD:-} =~ ^[0-9a-f]{64}$ ]] || { echo "post.sh: the thread is not 64 lowercase hex characters: nothing was posted" >&2; exit 2; }
mentions=()
list=${MENTIONS:-}
for m in ${list//,/ }; do
  [[ $m =~ ^[0-9a-f]{64}$ ]] || { echo "post.sh: a mention is not 64 lowercase hex characters: nothing was posted" >&2; exit 2; }
  mentions+=(--mention "$m")
done

work=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/gp-pin-buzz.XXXXXX")
trap 'rm -rf -- "$work"' EXIT
curl -fsSL --retry 3 --proto '=https' --connect-timeout 30 --max-time 300 -o "$work/buzz.deb" \
  "https://github.com/block/buzz/releases/download/desktop-v$BUZZ_VERSION/$BUZZ_ASSET" || { echo "post.sh: the download of buzz failed" >&2; exit 1; }
[ "$(sha256sum "$work/buzz.deb" | cut -d' ' -f1)" = "$BUZZ_SHA256" ] || { echo "post.sh: $BUZZ_ASSET is not the pinned file" >&2; exit 1; }
dpkg-deb -x "$work/buzz.deb" "$work/deb"
buzz=$work/deb/usr/bin/buzz
[ -x "$buzz" ] || { echo "post.sh: the package holds no usr/bin/buzz" >&2; exit 1; }

help=$("$buzz" messages send --help 2>&1) || { echo "post.sh: buzz messages send --help failed" >&2; exit 1; }
for option in --channel --reply-to --mention --content; do
  grep -q -- "$option" <<<"$help" || { echo "post.sh: buzz $BUZZ_VERSION's messages send has no $option" >&2; exit 1; }
done
if [ "$check" = 1 ]; then echo "post.sh: buzz $BUZZ_VERSION is the pinned file and its messages send takes --channel, --reply-to, --mention and --content"; exit 0; fi

# Nothing the program prints reaches the log, which is public. The log hides a secret only where its exact text stands, and an error can name the
# relay in another form: a proxy's error page, which the program prints whole, holds the bare host. Its exit code says what kind of failure it was.
code=0
"$buzz" messages send --channel "$ROOM" --reply-to "$THREAD" "${mentions[@]}" --content - <"$file" >/dev/null 2>&1 || code=$?
[ "$code" = 0 ] || { echo "post.sh: the post could not be sent (buzz ended with $code; 1: bad input, 2: the relay or the network, 3: the key or its rights)" >&2; exit 1; }
echo "post.sh: posted to the release thread"
