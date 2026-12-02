#!/bin/sh
set -eu
cd "$(dirname "$0")"
export UV_CACHE_DIR="$PWD/.models/uv"
export HF_HOME="$PWD/.models/hf"
[ -x .venv/bin/hf ] || { echo 'Run ./setup.sh first' >&2; exit 1; }
mkdir -p .models/text
.venv/bin/hf download LiquidAI/LFM2.5-2.6B-GGUF LFM2.5-2.6B-Q4_K_M.gguf --local-dir .models/text
