#!/usr/bin/env bash
# Fetch the game at the pinned commit into night/game, if it is not there yet.
# Used by CI before the tests; locally it does nothing when the clone exists.
set -euo pipefail

REPO="https://github.com/vdimarco/neon-shift"
COMMIT="1df3b88"
DEST="${1:-night/game}"

if [[ -f "$DEST/src/sim/game.ts" ]]; then
  echo "game already at $DEST ($(git -C "$DEST" rev-parse --short=7 HEAD 2>/dev/null || echo 'not a git folder'))"
  exit 0
fi

mkdir -p "$DEST"
git -C "$DEST" init --quiet
git -C "$DEST" remote add origin "$REPO" 2>/dev/null || git -C "$DEST" remote set-url origin "$REPO"
# A short hash cannot be fetched by itself, so fetch the branch it is on and check it out.
git -C "$DEST" fetch --quiet origin claude/endless-city
git -C "$DEST" -c advice.detachedHead=false checkout --quiet "$COMMIT"
echo "game fetched to $DEST at $(git -C "$DEST" rev-parse --short=7 HEAD)"
