#!/bin/sh
set -eu
cd "$(dirname "$0")"
: "${MSMD_VOICE_TOKEN:?Set MSMD_VOICE_TOKEN to a long random secret}"
export HF_HOME="$PWD/.models/hf"
export PYTORCH_ENABLE_MPS_FALLBACK="${PYTORCH_ENABLE_MPS_FALLBACK:-1}"
export MSMD_VOICE_DEVICE="${MSMD_VOICE_DEVICE:-mps}"
exec .venv/bin/python service.py --load-model "$@"
