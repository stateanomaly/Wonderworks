#!/bin/sh
set -eu
cd "$(dirname "$0")"
export UV_CACHE_DIR="$PWD/.models/uv"
export HF_HOME="$PWD/.models/hf"
command -v uv >/dev/null || { echo 'Install uv first: https://docs.astral.sh/uv/' >&2; exit 1; }
if ! [ -x .venv/bin/python ] || ! .venv/bin/python -c 'import sys; assert sys.version_info[:2] == (3, 12)' 2>/dev/null; then
  uv venv --python 3.12 --clear .venv
fi
uv pip install --python .venv/bin/python -r requirements.txt
if [ "${1:-}" = '--download-model' ]; then
  .venv/bin/python -c 'from huggingface_hub import snapshot_download; snapshot_download("LiquidAI/LFM2.5-Audio-1.5B", local_dir=".models/audio")'
fi
