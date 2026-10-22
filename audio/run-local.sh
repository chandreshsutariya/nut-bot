#!/usr/bin/env bash
# Run the whole thing on this machine, with auto stamping, no hosting needed.
#
#   ./run-local.sh              http://localhost:8080, no login
#   ./run-local.sh --port 9000
#   ./run-local.sh --auth       keep the login/invite system on
#
# First run builds a virtualenv and downloads the models, which takes a while
# and a few GB. After that it starts in seconds and never touches the network.
#
# This script exists so that losing the hosted server costs nothing: clone the
# repo anywhere, run this, and you have the same application back.
set -euo pipefail
cd "$(dirname "$0")"

VENV=.venv
AUTH="--no-auth --local-admin"     # no logins; the person at this machine sees the update logs
ARGS=()
for a in "$@"; do
  if [ "$a" = "--auth" ]; then AUTH=""; else ARGS+=("$a"); fi
done

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
die() { printf '\n\033[31m%s\033[0m\n' "$*" >&2; exit 1; }

command -v python3 >/dev/null || die "python3 is not installed.
  macOS    brew install python
  Debian   sudo apt install python3 python3-venv
  Windows  use run-local.bat instead"

command -v ffmpeg >/dev/null || die "ffmpeg is not on PATH — the aligner cannot read audio without it.
  macOS    brew install ffmpeg
  Debian   sudo apt install ffmpeg
  Windows  winget install Gyan.FFmpeg"

if [ ! -d "$VENV" ]; then
  say "Creating $VENV (one time)…"
  python3 -m venv "$VENV"
fi
# shellcheck disable=SC1091
. "$VENV/bin/activate"

# Only reinstall when the requirements have actually changed.
STAMP="$VENV/.requirements-sha"
NOW=$(shasum requirements.txt | cut -d' ' -f1)
if [ ! -f "$STAMP" ] || [ "$(cat "$STAMP")" != "$NOW" ]; then
  say "Installing the alignment stack (several GB the first time)…"
  python3 -m pip install --upgrade pip >/dev/null
  python3 -m pip install -r requirements.txt
  echo "$NOW" > "$STAMP"
fi

# The Chromium that draws videos on this machine (see stamper_render.py).
if [ ! -f "$VENV/.chromium-done" ]; then
  say "Fetching the Chromium that draws the videos (one time)…"
  if python3 -m playwright install chromium; then
    touch "$VENV/.chromium-done"
  else
    echo "  No Chromium — videos will be made in the browser instead."
  fi
fi

say "Starting. Open the address below in Chrome."
echo "  Stamping, SRT and video export need no server at all — you can also"
echo "  just double-click stamper.html. This is here for 🤖 Auto stamp, and to"
echo "  make the videos with x264 here, the same from any device."
echo
exec python3 stamper_server.py $AUTH "${ARGS[@]}"
