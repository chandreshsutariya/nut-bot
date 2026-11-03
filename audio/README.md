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
| SRT and eLRC export (word, line, per language) | **No** |
| Video export, up to 4K / 60fps / H.265 | **No** — but the hosted app has the server make it, so it is the same from any device |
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
| `stamper_render.py` | makes the videos on the server: headless Chromium draws, x264 encodes |
| `fonts/` | the fonts the server hands every device (all SIL Open Font License) |
| `stamper_auth.py` | accounts, invite codes, sessions, who the admins are |
| `setup_https.sh` | one-time nginx + certbot setup on a public host |
| `requirements.txt` | the Python side; ffmpeg must also be on PATH |
| `tests/` | browser regression suite — `cd tests && node run-all.js` |
| `desktop/` | the Electron app: `main.js` starts the engine, `build-engine.js` freezes it |
| `run-local.sh` / `.bat` | run the server on your own machine, no packaging |
| `sung_lyrics.py` | the lyrics as sung, from the lyrics as written and the recording |
| `sung_flamingo.py` | Music Flamingo's transcript read as the lines sung (`sung_lyrics.py --flamingo`) |
| `jobstop.py` | Stop: a server job ended part-way — the programs it runs (demucs, ffmpeg, llama.cpp) at once |
| `tools/get-flamingo.sh` | installs llama.cpp and fetches the Music Flamingo model, once |
| `stamping_stages.json` | every stage of auto stamping tried: its settings and measured accuracy |
| `book_lyrics.py` | a kirtan book's PDF in the old Gujarati fonts, as text |
| `sung_lyrics_stages.json` | every stage of `sung_lyrics.py`: its commit, settings and measured accuracy |
| `sung_lyrics_versions.py` | the sung-lyrics tools' version, and what each of their versions brought |
| `stamper_versions.py` | the stamper's version, and what each of its versions brought (admins see it) |
| `english_lyrics.py` | the English (transliteration) of the lyrics as sung — a system of its own |
| `english_lyrics_versions.py` | its version, and what each of its versions brought |
| `english_lyrics_words.json` | the words already written in English, used before the rules |
| `english_lyrics_stages.json` | every stage of `english_lyrics.py`: its commit and measured accuracy |
| `gu_translit.py` | Gujarati in English letters, the way the transliterations here write it |

## Running it as a server

    python3 stamper_server.py                 # port 8080, login on
    python3 stamper_server.py --no-auth       # trusted network
    python3 stamper_server.py --model large-v3 --language gu

The admin password is generated and printed on the **first** run. Invite codes
are created at `/admin`, and users made admins there (they see the update logs;
chandreshjsutariya and nsswami always are). Behind nginx with a certificate, see
`setup_https.sh`.

**After a `git pull`, restart the server.** It reads `stamper.html` fresh for
every visit, but its own code only when it starts: until it is restarted the
new page talks to the old server, and what the new page needs from it (the
admin's update logs, a new endpoint) is not there.

## Videos made on the server

When the app is opened from the server, **Export** sends the project there
instead of encoding in the visitor's browser. A phone, an iPad and a laptop
then get the very same video: the server opens `stamper.html` in a headless
Chromium, draws every frame with the code the preview uses, and encodes them
with x264. `word-stamper.html` has none of this and makes videos in the browser.

It needs ffmpeg with libx264 (the Debian/Ubuntu and Homebrew builds have it)
and Playwright's Chromium:

    pip install -r requirements.txt
    python -m playwright install --with-deps chromium     # Linux, as root
    python -m playwright install chromium                 # macOS, Windows

The server prints `video rendering: on` when it finds both. Without them it
says why, and the page makes videos in the browser as before.

What comes out, measured against exactly the frames that were drawn:

- every frame, at a constant 60 (or 30) fps, at its exact moment;
- the sound in step with the picture to the sample — ffmpeg writes the edit
  list that skips the AAC encoder's run-in;
- x264 at one constant quality (CRF 8, no B-frames): 55.8 dB and up for
  lyrics on black, 54 over a photo, 53 over a moving background video — or,
  when a bitrate is chosen as Export is pressed, held to that bitrate instead;
- the song as 320 kbps AAC at its own sample rate;
- a background video stepped frame for frame and looped from the song's start;
- the letters drawn from `fonts/`, which the server also hands every visitor's
  preview, so nothing installed on a device can change them.

It takes longer than the song: on an M4 Mac, 1080p60 runs at about 1.3× the
song's length and 4K at about 5×. Speed depends only on the server's CPU, never
on the device that asked, and never changes the result. Videos are made one at
a time and kept for 12 hours.

Keeping it in bounds:

- **✖ Stop** stops it on the server at once — the drawing browser and ffmpeg
  are killed and what they made is deleted. Closing the page does the same,
  and a job nobody has asked after for 30 minutes is stopped too.
- **One video at a time for each account.** Exporting from a second tab asks
  whether to stop the one already being made.
- **A memory ceiling.** While a video is made the server measures what the
  whole application uses — itself, the drawing browser and ffmpeg — and stops
  the video if it goes past `--render-max-memory` (12 GB unless you say
  otherwise; `0` turns it off). The page says why. A 1080p video peaked at
  1.7 GB in testing. Auto stamping runs inside the server itself, so it
  counts toward the total but cannot be stopped this way.

For a hard ceiling the operating system enforces as well, run the server
under one: `MemoryMax=12G` in a systemd unit, `docker run --memory=12g`, or
pm2's `max_memory_restart` (which restarts the whole server).

## From the book's lyrics to a stamped kirtan

With the server, the stamper takes a kirtan from the book's lyrics in two
steps. Above the lyrics box, say which lyrics these are:

1. **As in the book** — the top bar's **✨ Make sung lyrics** writes them out
   the way they are sung (every repeat, every return to the refrain), with
   their English — from the English tools (below): the
   book's English word for word where you gave it, the rest spelt by them —
   and marks the lines worth a listen, and the English words to check.
   Go through them with **⚑ Review** (or `R`), fix what is wrong, ✓ what is
   right: the stamps can only be as good as the lyrics. The book's lyrics
   are kept below the box, to go back to, and with the project; **Full
   screen** shows them beside the lyrics as sung and their English, three
   columns side by side, to read one against the other.
2. **As sung** — **✨ Auto stamp** stamps every word, as it always has. After
   step 1 it reuses the voice step 1 separated, and keeps the marks not yet
   listened to.

Each button opens its options first, in a popup — Make sung lyrics: **Hear
the chorus with Music Flamingo**, **Remove verse numbers** (…૧, taken off as
the very last step, after all the rest) and **Separate vocals first**; Auto
stamp: **Separate vocals first**. They are on unless turned off, and the
page remembers them in that browser. The popup says what the step would
replace; Cancel or Escape leaves everything as it was, Enter goes.

While either runs, the ■ in its chip in the top bar stops it: at once while demucs or Music Flamingo
works (the program is ended), otherwise at its next step, and an upload still going is cut off. The
lyrics and the stamps stay as they were.

Lyrics that are already as sung skip step 1. The server's `/api/sung` runs
`sung_lyrics.py` (below); the separated voice is kept for 12 hours in the
system's temp folder (`stamper-voices`). The shareable `word-stamper.html`
has neither step.

### How near auto stamping comes

Auto stamping separates the voice (demucs) and has Meta's MMS aligner place
every letter of the lyrics on the song, 20 ms at a time. A line starts where
its first letter is heard — or, after a real pause, where the voice comes
back, when that is up to 0.4 s before. On kirtans stamped by hand: of the
words corrected by hand in 010 and 017 after auto stamping, 47 of 80 now come
out within 0.2 s of the hand (and 224 of the 228 it left alone stay put); in
030, tapped by hand, 75% of the words are within 0.3 s.

What still goes wrong: lyrics that are not what is sung — a refrain's words
left out, a line sung twice but written once — so check the lyrics as sung
first; and a chorus the aligner hears next to nothing of. Tried and left out,
each measured: Meta's newer Omnilingual ASR (it hears some choruses better
but loses its place in other songs), a cleaner separated voice (BS-RoFormer),
overlapping pieces of the song, other ways of finding a line's start.
`stamping_stages.json` keeps every stage tried, its settings and its
measures, so any of them can be gone back to.

## The lyrics as sung, and their transliteration

Three tools of their own, beside everything above; the server's step 1 is
`sung_lyrics.py`.

    python3 book_lyrics.py book.pdf --out kirtans/          # a book in the old fonts, as text
    python3 sung_lyrics.py song.mp3 original.txt            # the lyrics as sung
    python3 gu_translit.py lyrics.txt [--lexicon words.json]

`sung_lyrics.py` takes a kirtan's original lyrics — as the book prints them,
each line once, the refrain first, as Unicode text or a Word .docx — and its
recording, and writes the lyrics as they are sung: the refrain after every
verse, a line or half a line sung again, a verse running on into the
refrain. It is not tied to one book: it reads the marks kirtan books print
(ટેક, …૩, …સ્વા, બાલપણે૦, (૨), ॥૨॥, a held એ…) and lays the lines out the
way the sung lyrics made by hand here are, verse numbers included (`--no-numbers` takes them off, a
last step after all the rest). It separates the voice
(demucs), has the MMS aligner say which letter is sung every 20 ms, and
finds the order of written lines that fits the singing best. Out come
`<song>_sung.txt`, `<song>_sung_en.txt` and a kirtan-lyrics `<song>_sung.json`
the stamper opens, and a report of which lines repeat and which sung lines
are worth a listen. A minute or two a song. `--split-at-commas` is for the
kirtans written with each half of a line on a line of its own.
`python3 sung_lyrics.py --self-test` checks the decoder and the reader with
numpy alone.

Measured on Shree Harignanamrut Kavya — the 142 kirtans that have a
recording and sung lyrics made by hand, each given its lines as the book
prints them (and `--split-at-commas` where it is written that way) — 70% of
the sung lines and 92% of the words come out exactly as they were made by
hand, 20 kirtans line for line. Of the hand-made lines made only of the
book's words, 84% come out exactly; the first version got 46% of all lines.

It mostly reorders and repeats what the original has: a word the singer
adds or changes comes out as the book has it. In the sung lyrics made by hand
for Shree Harignanamrut Kavya, one line in ten has such a word.
`--added-words` has Meta's Gujarati model (a 4 GB download, once) listen
for words sung where the lyrics have none and write in those it is sure
of, each listed with its time: on 47 of those kirtans it added 5 words, 3
of them in the hand-made copies — sure, but rarely. `--second-opinion` has
the same model weigh, with the aligner, where each sung phrase starts and
ends: +0.2 points of lines and words on those 47 (93.8% → 94.0% of words).
Both list what they change, with its time, to listen to.

Review: each sung line worth a listen is marked in the `.json`, with why —
where the tool nearly heard it sung twice, or not sung, or where an option
changed it. Open the file in the stamper: **⚑ Review** in the top bar (or
`R`) plays the next marked line from a second before it, and ✓ on the line
takes its mark off. A quarter of the lines get marked; on 140 kirtans, 40%
of the lines that came out unlike the hand-made copies were among them. It keeps the
original's spelling, as those copies do 99 times in 100; `--spellings
table.json` writes chosen words another way, and `--learn-spellings` makes
such a table from originals and their hand-made copies.

Every stage of it is kept in `sung_lyrics_stages.json`, measured the same way
on the same kirtans: its commit, its settings, the version it went into, and
how many lines and words came out as made by hand. `--costs NAME` runs with a
stage's settings; `git checkout COMMIT -- audio/sung_lyrics.py` brings back
its code.

### Music Flamingo — hearing the chorus

The aligner hears a lead singer well and a group singing together next to
not at all, so a refrain the congregation sings after every verse is where
the tool most often misses a repeat. `--flamingo` (in the stamper: the
switch **Hear the chorus with Music Flamingo** in the options Make sung lyrics
opens with — on unless turned off) has
NVIDIA's Music Flamingo, a model that listens to music,
write out what is sung — every line, the chorus too — and takes the lines
sung from what it wrote: each in the book's words, timed by the aligner,
laid out as the tool lays out its own. It writes Gujarati in Devanagari or
Latin letters, spelt as heard; `sung_flamingo.py` reads that as the book's
lines by their sounds. The lines where it and the aligner part are marked
to review, with which way.

On six kirtans with sung lyrics made by hand it took the words right from
84.5% to 92.9%, and the lines laid out exactly as by hand from 64.4% to
64.9% — a kirtan whose refrain the chorus sings after every verse from 72% to
91% of its words — and was as good or better where the aligner was already
right (kirtan 17: every word). It has not been measured on more kirtans yet: now and then it writes
a lyrics sheet (each line once) rather than what is sung, and then comes out
worse than the aligner — the marked lines show where.

It needs llama.cpp and the model in 4 bits (5.4 GB), once:

    tools/get-flamingo.sh       # brew install llama.cpp, and the model into ~/.cache/flamingo

On a Mac's GPU a 3-minute kirtan takes about a minute and a half more;
`--flamingo-cpu` (or `SL_FLAMINGO_CPU=1` for the server) listens on the CPU —
about three times the song's length — and leaves the GPU's memory free.
`SL_FLAMINGO_DIR` and `SL_LLAMA_MTMD` say where the model and
`llama-mtmd-cli` are when not there. Without them the switch stays off and
says what is missing; a running server sees them as soon as they are
installed. `python3 sung_flamingo.py song.mp3` prints what it hears.

On a Linux server, where there is no Homebrew, the same script builds
llama.cpp from its source beside the model, and `sung_flamingo.py` finds that
build by itself — nothing to set:

    git pull
    sudo apt install git cmake build-essential     # what the build needs, if not there
    tools/get-flamingo.sh                          # builds llama.cpp (a few minutes), fetches the model (5.4 GB)
    # then restart stamper_server.py: Make sung lyrics uses it unless its options say otherwise

What it takes there, on the CPU alone: about **6 GB of memory** while it
listens (measured: 6.0 GB at its peak on a 2½-minute kirtan), on top of what
Make sung lyrics already holds — the aligner, about 2 GB — and every CPU core
it is given (`SL_FLAMINGO_THREADS`, default up to 8: fewer leaves the rest of
the server answering). Time depends on the CPU: on a Mac's 8 cores a kirtan
took 2½–3½ times its length (7 times while the machine was out of memory), and
a server's cores are often slower — `time python3 sung_flamingo.py song.mp3`
on one kirtan says how long there. With a GPU it is a minute or two. Jobs
run one at a time, so an Auto stamp asked for meanwhile waits its turn.

`book_lyrics.py` reads a book set in the old Gujarati fonts (Gopika Two and
its family — Shree Harignanamrut Kavya and Kirtan Niyamavali both are), where
what looks like Gujarati is Latin letters underneath, back into Unicode
Gujarati, and splits it into its kirtans, one text file each, ready for
`sung_lyrics.py`. Needs PyMuPDF. A book in Unicode needs no converting: copy
a kirtan's text into a file and give it to `sung_lyrics.py` as it is.

`gu_translit.py` writes Gujarati in English letters the way the
transliterations here do (ā, ṭ ḍ ṇ, l̥, sh, chh, Shree…). `learn` collects the
words already transliterated, so they come out exactly as written before;
`check` measures it against them. The kirtans here are written in more than
one way, so `--long-vowels` and `--split-endings` choose between them. When a
transliteration exists, use it — `sung_lyrics.py --english` does.

## The English of the lyrics as sung

A system of its own beside the sung-lyrics tools: from the lyrics as sung,
their English — Gujarati in English letters — every sung line its line of
English and every Gujarati word its English, nothing added or left out, the
verse numbers and punctuation carried across.

    python3 english_lyrics.py song_sung.txt                    # → song_sung_en.txt
    python3 english_lyrics.py song_sung.json                   # the .json sung_lyrics.py writes: filled in
    python3 english_lyrics.py song_sung.txt --given made.txt   # an English made already: used, and checked
    python3 english_lyrics.py song_sung.txt --book book.txt --book-english book_en.txt [--as-010]
    python3 english_lyrics.py learn english_lyrics_words.json KIRTAN... [--as-010]
    python3 english_lyrics.py check KIRTAN... [--folded]

An English already made is used as it is: for these very lines (`--given`),
or the book's (`--book-english`), word for word onto the sung lines; a given
word whose letters do not fit its Gujarati is reported, never changed. Only
what is given nowhere is written by the rules, the way kirtan 010 (Vhala
Vinanti Suni Amari) is written — ā marked, i and u plain, ṭ ḍ ṇ, l̥ for ળ, the
a dropped where it is not said (avtār, sarkhā) and kept before -ḍā, -vā, -nār
(sukhaḍā, tāravā, pāmanār), sukh-kāri, kari ne, avtārnā. The words already
written (`english_lyrics_words.json`) come before the rules; `learn` makes
that list from English written by hand, and `--as-010` converts another
hand's letters (ṣh, ṛu, ḷ, ī, ū) to these.

In the stamper (with the server) the English tools make the English of the
lyrics as sung in step 1, and **✨ Make English from the Gujarati** in the
English lyrics section makes it for whatever Gujarati is in the box — every
English line already there kept where it fits its line (`POST /api/english`).

Every word the rules are not sure of is listed once, with its lines; given the
`.json`, the first line each is on is marked for review ("English: …"), so the
stamper's ⚑ Review comes to it. The rules alone write kirtan 010's English
97.7% word for word (the transliteration before, `gu_translit.py`: 89.3%) and
30 of its 32 lines; 063 and Jay Divya Murti, written another way, 92.9% and
95.0% with the marks set aside. These rules were shaped on those three
kirtans: more English made by hand is the measure that counts, and the list of
words it adds. `--self-test` checks the rules; `tests/english-lyrics.test.js`
the tool.

## Versions — for everyone; the update logs, for admins

Each system here carries a version, with a log of what every one of its
versions brought — every change a note of its own, under a heading for what
it touches:

| System | Its log | Now |
|---|---|---|
| the stamper (page, server, aligner, desktop app, copy to share) | `stamper_versions.py` | v7.0 |
| the sung-lyrics tools (`sung_lyrics.py`, `sung_flamingo.py`, `gu_translit.py`, `book_lyrics.py`) | `sung_lyrics_versions.py` | v4.6 |
| the English tools (`english_lyrics.py`) | `english_lyrics_versions.py` | v1.1 |

**Everyone sees which version it is; only admins see the logs.** The
stamper's version is under the title for everyone — in the shareable copy and
the desktop app too — and the sung-lyrics and English tools' where they are
used (under the "These lyrics are" switch, under ✨ Make English); the server
tells everyone the versions (`/api/health`). The logs are not in the page: the
server sends them (`/api/versions`) to an admin alone, and for an admin alone a
version opens **What's new** — a tab per system, this version open and the
rest folded, back to v1.0. For anyone else a version is only a label.

The stamper's version is written in the page too (`APP_VERSION` in
`stamper.html`), so the copy to share knows it: keep it the newest entry of
`stamper_versions.py` — `version.test.js` fails when they differ.

The admins are the admin login (the admin password, at `/admin`),
chandreshjsutariya and nsswami — always, with nothing to tick (`OWNERS` in
`stamper_auth.py`) — and anyone ticked **Make admin** beside their name in the
admin panel, where they can be taken off again too. Who the panel made one is
kept in `stamper_auth.db`. With logins off nobody can be told apart, so nobody is
an admin — except with `--local-admin`, which `run-local` passes: there the
person at the machine itself is (never a request a proxy passed on). The
desktop app, which is handed to others, does not pass it.

With every change to a system, small or large, add an entry at the top of its
log: a small change the next minor number (v5.3 → v5.4), a large one the next
major (v6.0). The sung-lyrics tools' entries also say how the version measured,
and the stage and commit to go back to; their log prints on the command line:

    python3 sung_lyrics.py --version        # sung lyrics v3.3 (21 October 2026)
    python3 sung_lyrics.py --whats-new      # every version, every change (any of the three tools)
    python3 stamper_versions.py             # the stamper's

The `.json` `sung_lyrics.py` writes names the version that made it
(`"madeWith"`).

## Tests

    cd tests
    npm install puppeteer-core     # once
    node run-all.js

Drives a real Chrome, renders real video and checks the pixels. Exit code is
non-zero if anything fails.
