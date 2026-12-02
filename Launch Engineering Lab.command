#!/bin/zsh
set -eu
cd -- "${0:A:h}/companion"
exec ./node_modules/.bin/electron main/studio-entry.js "$@"
