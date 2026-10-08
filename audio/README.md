# Word Stamper

Time Gujarati kirtan lyrics against an MP3 and export SRT subtitles or a
lyrics video that a congregation can sing from.

## If the server disappears tomorrow

Nothing is lost. **The server is not infrastructure — it is a script in this
repo.** `stamper_server.py` is a plain Python standard-library HTTP server; no
framework, no database service, no cloud anything. Everything that runs on the
hosted machine is a file you are reading right now.

| What | Needs the server? |
|---|---|
| Stamping by hand, editing, the timeline | **No** |
| SRT export (word, line, per language) | **No** |
| Video export, up to 4K / 60fps / H.265 | **No** |
| Saving and loading projects, fonts, backgrounds | **No** |
| 🤖 Auto stamp | **Yes** — Whisper and demucs cannot run in a browser |

So there are two levels of recovery, and you want both:

**1. Open the file.** Double-click `stamper.html` — or `word-stamper.html`, the
build with auto stamping taken out, which is the one to hand to other people.
It is a single self-contained file. Use **Chrome**: video export needs
WebCodecs, which Safari and Firefox do not fully have.

**2. Get auto stamping back.** On any machine, with this repo:

    ./run-local.sh            # macOS / Linux
    run-local.bat             # Windows

That builds a virtualenv, installs the alignment stack and starts the same
server on `http://localhost:8080`, with the login system off because it is
your own machine. The first run downloads several GB of models; after that it
works with no network at all.

The only thing that lives *only* on the hosted machine is `stamper_auth.db` —
the accounts, invite codes and sessions. Copy it if you want to keep them;
recreate them if you do not. No lyrics, stamps or projects are in it.

## As a desktop app (auto stamping included, nothing to install)

`desktop/` wraps the whole thing — the page **and** the alignment engine — as
a double-clickable application. It needs no Python, no server and no browser
on the machine it runs on.

It works because the app already talks to a local HTTP API: the desktop build
starts that same server as a child process on a loopback port, waits for it to
answer, and points its window at it. `stamper.html` is not modified at all.
If the engine ever fails to start, the window falls back to loading the file
and says so — stamping, the timeline, SRT and video export all still work.

    cd desktop
    npm install
    npm start          # run it against your local Python, for development
    npm run dist       # build an installer for this platform

Building needs several GB and a while; **GitHub Actions → desktop** builds
Windows and macOS for you instead, because PyInstaller cannot cross-compile.

Neither installer is code-signed, so Windows SmartScreen and macOS Gatekeeper
warn on first launch ("More info → Run anyway", or right-click → Open).
Signing needs a paid certificate: roughly $100–400/year for Windows, $99/year
for Apple.

### Seeding the models offline

Model weights are not inside the installer — they download on first use, which
keeps it near a gigabyte rather than five. The first auto stamp therefore needs
internet once. For a machine that will never have any, copy these folders from
a machine that has already run it:

    macOS / Linux   ~/.cache/whisper, ~/.cache/torch
    Windows         %USERPROFILE%\.cache\whisper, %USERPROFILE%\.cache\torch

## The files

| File | |
|---|---|
| `stamper.html` | the application — one file, no dependencies |
| `word-stamper.html` | generated copy without auto stamping, for sharing |
| `tools/make-share.js` | builds that copy; never edit it by hand |
| `align_lyrics.py` | forced alignment (Whisper + MMS, optional demucs) |
| `stamper_server.py` | serves the app and exposes the alignment API |
| `stamper_auth.py` | accounts, invite codes, sessions |
| `setup_https.sh` | one-time nginx + certbot setup on a public host |
| `requirements.txt` | the Python side; ffmpeg must also be on PATH |
| `tests/` | browser regression suite — `cd tests && node run-all.js` |
| `desktop/` | the Electron app: `main.js` starts the engine, `build-engine.js` freezes it |
| `run-local.sh` / `.bat` | run the server on your own machine, no packaging |

## Running it as a server

    python3 stamper_server.py                 # port 8080, login on
    python3 stamper_server.py --no-auth       # trusted network
    python3 stamper_server.py --model large-v3 --language gu

The admin password is generated and printed on the **first** run. Invite codes
are created at `/admin`. Behind nginx with a certificate, see `setup_https.sh`.

## Tests

    cd tests
    npm install puppeteer-core     # once
    node run-all.js

Drives a real Chrome, renders real video and checks the pixels. Exit code is
non-zero if anything fails.
