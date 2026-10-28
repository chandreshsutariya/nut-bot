#!/usr/bin/env bash
# Music Flamingo for Make sung lyrics (sung_flamingo.py, sung_lyrics.py --flamingo):
# llama.cpp's llama-mtmd-cli and the model in 4 bits (5.4 GB), once.
#
#   tools/get-flamingo.sh                 into ~/.cache/flamingo
#   SL_FLAMINGO_DIR=/elsewhere tools/get-flamingo.sh
#
# On a Mac llama.cpp comes from Homebrew; on Linux it is built from its
# source beside the model (needs git, cmake and a C++ compiler:
# sudo apt install git cmake build-essential), where sung_flamingo.py finds
# it by itself. A server already running sees them at once (no restart).
set -euo pipefail
cd "$(dirname "$0")/.."

DIR="${SL_FLAMINGO_DIR:-$HOME/.cache/flamingo}"
REPO=mradermacher/music-flamingo-hf-GGUF
FILES=(music-flamingo-hf.Q4_K_M.gguf music-flamingo-hf.mmproj-Q8_0.gguf)
LLAMA_TAG=v0.7.0                       # the llama.cpp these were tried with
BUILT="$DIR/llama.cpp/build/bin/llama-mtmd-cli"

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
die() { printf '\n\033[31m%s\033[0m\n' "$*" >&2; exit 1; }

if [ -z "${SL_LLAMA_MTMD:-}" ] && ! command -v llama-mtmd-cli >/dev/null && [ ! -x "$BUILT" ]; then
  if command -v brew >/dev/null; then
    say "Installing llama.cpp (Homebrew)…"
    brew install llama.cpp
  elif [ "$(uname -s)" = Linux ]; then
    for t in git cmake c++; do
      command -v "$t" >/dev/null || die "Building llama.cpp needs $t:  sudo apt install git cmake build-essential"
    done
    say "Building llama.cpp $LLAMA_TAG (a few minutes, once)…"
    mkdir -p "$DIR"
    [ -d "$DIR/llama.cpp/.git" ] || git clone --depth 1 --branch "$LLAMA_TAG" https://github.com/ggml-org/llama.cpp "$DIR/llama.cpp"
    cmake -S "$DIR/llama.cpp" -B "$DIR/llama.cpp/build" -DCMAKE_BUILD_TYPE=Release -DLLAMA_CURL=OFF >/dev/null
    cmake --build "$DIR/llama.cpp/build" -j"$(nproc)" --target llama-mtmd-cli
    [ -x "$BUILT" ] || die "the build did not make $BUILT"
  else
    die "llama-mtmd-cli is not on PATH. Install llama.cpp $LLAMA_TAG or later (https://github.com/ggml-org/llama.cpp),
then put its build/bin on PATH, or set SL_LLAMA_MTMD to its llama-mtmd-cli"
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
echo "  Make sung lyrics uses it unless its options say otherwise (\"Hear the chorus with Music Flamingo\"), or: python3 sung_lyrics.py song.mp3 lyrics.txt --flamingo"
