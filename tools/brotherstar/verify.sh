#!/usr/bin/env bash
# Run against the finished package in a fresh AddOns folder.
set -euo pipefail
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
python3 -m zipfile -e "$1" "$out"
export POLESTAR_ADDON_DIR="$out"
# Polestar used to bundle Arcade. Its games are now an optional separate download.
if [[ ! -f "$out/Polestar_Arcade/Polestar_Arcade.toc" ]]; then
    # Exercise the chess-only install first, then test interoperability with the pinned Arcade.
    node --test --test-name-pattern='without loading Arcade' tests/chess-arcade.test.js
    git submodule update --init --depth=1 addon/Polestar_Arcade
    cp -R addon/Polestar_Arcade "$out/"
fi
node --test tests/chess-arcade.test.js tests/gamepad-arcade.test.js
