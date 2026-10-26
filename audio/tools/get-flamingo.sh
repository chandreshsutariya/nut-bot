#!/usr/bin/env bash
# Music Flamingo for Make sung lyrics (sung_flamingo.py, sung_lyrics.py --flamingo):
# llama.cpp's llama-mtmd-cli and the model in 4 bits (5.4 GB), once.
#
#   tools/get-flamingo.sh                 into ~/.cache/flamingo
#   SL_FLAMINGO_DIR=/elsewhere tools/get-flamingo.sh
#
# A server already running sees them at once (no restart).
set -euo pipefail
cd "$(dirname "$0")/.."

DIR="${SL_FLAMINGO_DIR:-$HOME/.cache/flamingo}"
REPO=mradermacher/music-flamingo-hf-GGUF
FILES=(music-flamingo-hf.Q4_K_M.gguf music-flamingo-hf.mmproj-Q8_0.gguf)

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
die() { printf '\n\033[31m%s\033[0m\n' "$*" >&2; exit 1; }

if ! command -v llama-mtmd-cli >/dev/null; then
  if command -v brew >/dev/null; then
    say "Installing llama.cpp (Homebrew)…"
    brew install llama.cpp
  else
    die "llama-mtmd-cli is not on PATH. Install llama.cpp 0.7 or later:
  macOS    brew install llama.cpp
  Linux    build it: https://github.com/ggml-org/llama.cpp (cmake -B build && cmake --build build -j)
           then put build/bin on PATH, or set SL_LLAMA_MTMD to build/bin/llama-mtmd-cli"
  fi
fi

# the Hugging Face downloader fetches in parallel pieces (a plain download
# of these files can crawl at a few hundred KB a second)
PY=python3
[ -x .venv/bin/python ] && PY=.venv/bin/python
if ! "$PY" -c "import huggingface_hub" 2>/dev/null; then
  say "Installing the Hugging Face downloader…"
  "$PY" -m pip install --quiet "huggingface_hub[hf_xet]"
fi

mkdir -p "$DIR"
for f in "${FILES[@]}"; do
  if [ -s "$DIR/$f" ]; then
    echo "  $f is there"
  else
    say "Downloading $f…"
    "$PY" -c "
import sys
from huggingface_hub import hf_hub_download
print(hf_hub_download(sys.argv[1], sys.argv[2], local_dir=sys.argv[3]))" "$REPO" "$f" "$DIR"
  fi
done

say "Music Flamingo is ready:"
"$PY" sung_flamingo.py --self-test
echo "  Turn on \"Hear the chorus with Music Flamingo\" under Auto stamping, or: python3 sung_lyrics.py song.mp3 lyrics.txt --flamingo"
