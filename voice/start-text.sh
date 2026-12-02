#!/bin/sh
set -eu
cd "$(dirname "$0")"
: "${MSMD_VOICE_TOKEN:?Set MSMD_VOICE_TOKEN to a long random secret}"
[ "${#MSMD_VOICE_TOKEN}" -ge 24 ] || { echo 'MSMD_VOICE_TOKEN must be at least 24 characters' >&2; exit 1; }
command -v llama-server >/dev/null || { echo 'llama-server is not installed' >&2; exit 1; }
MODEL="$PWD/.models/text/LFM2.5-2.6B-Q4_K_M.gguf"
[ -r "$MODEL" ] || { echo 'Run ./setup-text.sh first' >&2; exit 1; }
echo 'Starting local Liquid text model; check its /health endpoint for readiness' >&2
exec llama-server -m "$MODEL" --alias liquid-local --host 127.0.0.1 --port 41802 --api-key "$MSMD_VOICE_TOKEN" --ctx-size 4096 --parallel 1 --n-gpu-layers 99 --log-disable "$@"
