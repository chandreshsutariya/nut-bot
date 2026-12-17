#!/usr/bin/env python3
"""
stamper_versions.py — the stamper's versions, and what each brought.

The update log of the Word Stamper (stamper.html, the server, the aligner,
the desktop app and the copy to share). The server hands it — with the
sung-lyrics tools' (sung_lyrics_versions.py) and the English tools' — to
admins alone (/api/versions); the page shows it under the title and in
What's new. It is not in the page, so nobody else can read it there.

Newest first. With every change to the stamper, small or large, add an entry
at the top: a small change takes the next minor number (v4.3 → v4.4), a large
one the next major (v4.x → v5.0). Every change is a note of its own, in plain
words — what it does, where it is, its key or button, what it fixed — under a
heading for what it touches.

    python3 stamper_versions.py              # what's new, every version
    python3 stamper_versions.py --version    # this version
    python3 stamper_versions.py --json       # the list, as the server sends it
"""

import json
import sys
import textwrap

VERSIONS = [
    {"v": "7.6", "date": "17 December 2026", "title": "The timing offset in the video panel, and the offline app to download",
     "notes": [
         "Video, Video tab → Timing offset: the project's one timing offset, kept in step with ⋮ → Timing offset… "
         "and the chip by the clock — change it in either place and both change. The preview and every export of "
         "the video follow it, as the highlighting on the page does.",
         "⋮ → Download the offline app (HTML) (U), on the hosted app: word-stamper.html, built by the server from "
         "the version it is running (tools/make-share.js --stdout, which needs Node — pm2 brings it), to hand to "
         "anyone who wants to work offline. Without Node it sends the copy kept in the repo.",
     ]},
    {"v": "7.5", "date": "17 December 2026", "title": "Sizes in pixels, the title and text blocks moved on their own, saving back to the file",
     "notes": [
         "Video: dragging the title or a text block on the preview moves it alone — it used to move the lyrics. "
         "The lyrics move only when neither is under the pointer.",
         "Video: sizes and places are in pixels of the exported frame — text sizes, glows, shadows, outlines, "
         "line widths, gaps, the logo and watermark, and each text's centre (across from the left, down from "
         "the top). Hovering or dragging the title, a text block or the lyrics shows where it is in pixels. "
         "Projects keep their look; the numbers follow the resolution.",
         "Video: every group of settings opens and closes on its heading, only the main ones open at first; "
         "what is left open is remembered.",
         "Video: an Opacity (%) for the Gujarati, the English, the surrounding lines, the title and each text "
         "block (the watermark had one).",
         "Video: the title and each text block can be written in a full-screen box, and placed on the "
         "full-screen preview at a moment they show.",
         "Video: extra time (now up to ten minutes each) and text block times are minutes:seconds.",
         "An Export video button at the top of the side panel.",
         "Save project writes back to the project file it was opened from (Chrome and Edge), with Save as… "
         "(⇧↵) for somewhere else; saved for the first time, it asks where. Other browsers download it.",
     ]},
    {"v": "7.4", "date": "15 December 2026", "title": "Choose where a video is made, and the highlighted words' glow and shadow",
     "notes": [
         "Export video now asks where it is made, with the bitrate: on the server, in this browser frame by "
         "frame, or recorded in real time — only what the page can do is offered. The Format tab's export list "
         "has \"in this browser\" too, so a server that could make the video need not.",
         "Text → Highlighted words — glow & shadow: the glow's strength on the words being sung; Glow behind the "
         "shadow, so the shadow keeps its own colour instead of being tinted by the glow; and a shadow of their "
         "own (size, darkness, colour) for the highlighted words alone. Projects made before look as they did.",
         "The last word of the song (and the last English word) stayed lit only 0.4 s with the soft highlight; "
         "it is lit until the song ends again, in the preview and in every export.",
         "The background video played during the extra time in the exports but stood still on its first frame "
         "in the preview; the preview now runs it on the video's clock too.",
     ]},
    {"v": "7.3", "date": "14 December 2026", "title": "Extra time before and after the song, and text blocks",
     "notes": [
         "Video, Extras → Extra time: the video can run longer than the song — up to a minute of silence "
         "before it starts and after it ends — for a kirtan that starts or ends at once. The title, a text "
         "block or the background fill it. The preview plays it, its scrub bar and clock cover it, and the "
         "server's and the browser's exports have it (the sound padded with silence); a real-time recording is "
         "the song's length only. The file size the export offers counts it.",
         "Video, Extras → Text blocks (T): text of your own in the video, each block with its own font, weight, "
         "size, colour, place (across and down) and fade in and out, shown from and to the times given — as "
         "many times as wanted (Add a time), each time's start and end taken from the preview with Now. Times "
         "are on the video's clock, the extra time included. Saved with the project.",
         "The server decodes the song padded with the extra time (stamper_render.py); restart it after "
         "updating.",
     ]},
    {"v": "7.2", "date": "14 December 2026", "title": "Widths for the Gujarati and the English, the title's full look, a fade at the end",
     "notes": [
         "Video, Lines → Line width: how wide every line's Gujarati and every line's English may run, each its "
         "own slider (20–100%, 90 as before). On the preview the Gujarati and the English of a line each have "
         "their own handles (white and blue) for widths of that line alone; a line of a group is sized on its "
         "own. \"Line N's widths for every line\" (⇧W) makes the line last dragged the width of all; \"Every "
         "line to the widths above\" (W) clears every line's own.",
         "The title (Extras → Title text) has every text setting the lyrics have: besides font, weight, size, "
         "colours, glow, place and width, now glow spread, shadow (size, darkness, offset, colour), outline "
         "(thickness, colour) and rotation. Projects saved before take them from the lyrics' settings.",
         "The title no longer fades out by default: it is there until the singing starts, then gone. \"Fade the "
         "title out\" brings back the half-second fade.",
         "Extras → Ending: no fade, the words fade out, or everything fades to black, over the video's last "
         "seconds (0.5–10, 2 unless changed) — in the preview and every export.",
         "The watermark's text has its own font, weight, size, colour and strength (Extras → Watermark & logo); "
         "projects saved before keep the look they had.",
         "Export video… is in the left panel too (Video), not only in the ⋮ menu; V as before.",
         "Auto stamp asks which model: the MMS aligner (as before, recommended) or Whisper large-v3, medium, "
         "small, base or tiny. The server takes \"aligner\" with /api/align; restart it after updating.",
         "Making the words smaller (the A slider beside the lyrics) now shows more lines: the space around "
         "each line and its buttons shrink with the words, and the words go down to 12 px.",
         "The highlight moves softly from word to word: it fades in and out with the song (about 0.2 s, less on "
         "short syllables) instead of jumping — on the stamping page, in the full preview and in the video, "
         "every export the same.",
     ]},
    {"v": "7.1", "commit": "d11813d", "date": "10 December 2026", "title": "The title's own settings, and each line's own width",
     "notes": [
         "The video's title has settings of its own (Extras → Title text): font, weight, size, colour, glow "
         "colour, glow, position (centre, top, bottom or custom), sideways and width. Before, it took all of "
         "them from the lyrics, so changing the lyrics changed the title. A project saved before keeps the "
         "title it had: its settings are set from the lyrics' when it opens.",
         "Each line can have a width of its own, 20–100% of the frame (90% unless changed); a line wider "
         "wraps. Point at a line on the preview, or touch it, and a handle shows at either side: drag one with "
         "the mouse or a finger. Double-click a handle for 90% again; Lines → Every line back to 90% (W) does "
         "every line. A group has one width for its lines. The widths are saved with the project, follow the "
         "lines when the lyrics are edited, and are used by every export, the server's too.",
         "While a video is being made, the text on the preview cannot be dragged — to place it, or to change a "
         "line's width — and the handles are never drawn into a video.",
         "Tapping the preview no longer switches Position on screen to Custom; only a drag does.",
     ]},
    {"v": "7.0", "commit": "0d6b45b", "date": "3 November 2026", "title": "A line stamped too fast is marked worth a listen",
     "notes": [
         "A line whose words are stamped in under half the time the same line takes elsewhere in the song is "
         "marked worth a listen (⚑ Review, R), saying both times. It is the soft repeat by the group that Auto "
         "stamp can miss and squeeze in beside the lead's line: 024 line 20 (1.4 s, about 3.1 s elsewhere), "
         "028 lines 2 and 24 (2.5 and 1.3 s, about 6.3 s).",
         "Only marked: no stamp moves, and Auto stamp itself is as it was. It judges every stamping — Auto stamp, "
         "stamping by hand, a loaded project — once a line's last word is stamped; a line with no copy in the "
         "song is never judged.",
         "Ticked off, a mark stays off, after a reload too, until that line is stamped again; a mark the lyrics "
         "tool wrote on the same line is kept as it is. On the kirtans measured before, it marks nothing on five; "
         "on 014 it marks two lines the accepted stamps show really are sung fast, and one Auto stamp placed "
         "wrong.",
     ]},
    {"v": "6.9", "commit": "3956d58", "date": "29 October 2026", "title": "Every button: what it is, and its key",
     "notes": [
         "Hovering any button says what it does and, on a line under it, \"Shortcut:\" and its key — the "
         "same way everywhere, in the popups too. Before, many showed only a name, or nothing, and few said "
         "their key.",
         "Buttons that had no key now have one. Main screen: A Auto stamp / Make sung lyrics (⇧A stops it), "
         "K the ⋮ menu, X Export…, V Export video…, ⌘S / Ctrl+S Save project, C Copy data, ⇧V Paste & load, "
         "O Timing offset, H Help, ⇧H How to stamp, N What's new, ⇧N Reset project and ⇧⌫ Clear all stamps "
         "(both still ask first), ⇧Q Logout, S the settings panel, L the timeline (⇧L how it works), "
         "[ ] \\ zoom out / in / fit, P Full preview, Home back to the start, F / ⇧F the lyrics full screen, "
         "B the book's lyrics again, G Make English, ⌘↵ / Ctrl+Enter Load words (from inside the lyrics box "
         "too).",
         "A line's own buttons work on the line the cursor is on: ⇧Space stamps it, D deletes its stamps, "
         "J groups it with the next, ⇧R takes the review mark off the line R played (E edits it, as before).",
         "In the popups: the video panel's tabs on 1–4, F full screen, ⌫ removes the background or logo, "
         "⌘↵ Export video, then Enter starts it and Esc goes back to the panel, S stops an export; the edit "
         "screen's ±100 ms on ⌥/Alt with the arrows; Export's Copy on C; Timing offset back to 0 on Z; "
         "What's new's tabs on ← →; ⌘↵ in the full-screen lyrics and the pasted-data box.",
         "Keys never act while you type in a box (except ⌘S and ⌘↵), and a key whose button is out of sight "
         "does nothing. The keyboard shortcuts list (?) names them all.",
     ]},
    {"v": "6.8", "commit": "fbf62b5", "date": "28 October 2026", "title": "Stop a job part-way",
     "notes": [
         "Make sung lyrics and Auto stamp can be stopped while they run: a ■ in the job's chip in the top bar "
         "(beside its progress and time). Before, a job once started had to be left to finish, a wrong input "
         "and all.",
         "Stopping is at once while demucs separates the voice or Music Flamingo listens — the program is ended "
         "(on the server here: 0.2–0.4 s, nothing left running) — and otherwise at the job's next step; a job "
         "still waiting its turn leaves the queue, and an upload still going is cut off.",
         "Nothing is loaded from a stopped job: the lyrics and the stamps stay as they were, and the page says so "
         "(\"Stopped — nothing was changed\"), not as an error. The ■ is there only while a job runs; the chip "
         "keeps its size.",
         "The server: POST /api/job/<id>/stop; jobstop.py ends the programs a job runs. The desktop app carries "
         "the new file.",
     ]},

    {"v": "6.7", "commit": "7a5122d", "date": "28 October 2026", "title": "More glow: up to 100, a spread, a colour",
     "notes": [
         "Every glow in the video — the Gujarati line's, the English line's, the surrounding lines' — goes up to "
         "100; it stopped at 40.",
         "Past 40 the glow is drawn again in proportion, so it keeps its strength as it widens: a wider blur alone "
         "is the same light spread further, and looked fainter at 100 than at 40.",
         "Glow spread, new (Text → Gujarati line): how solid the glow stays around the letters before it fades — "
         "0 is the soft glow as before, more makes it fuller and stronger. It works in every highlight: the "
         "coloured text, the filled box, the line filled as it is sung, the English line and the title.",
         "Glow colour, new: \"Glow in the active colour\" is on to start (as before); turned off, a colour picker "
         "appears and every line's glow takes that colour. A very strong spread in the word's own colour melts "
         "the word into its glow; a colour of its own keeps it readable.",
         "At their starting values nothing changes: the video's frames at glows up to 40 came out identical, "
         "pixel for pixel, before and after (36 frames: every highlight, with and without the English line).",
     ]},

    {"v": "6.6", "commit": "b6b0e10", "date": "28 October 2026", "title": "Timeline lines that no longer overlap",
     "notes": [
         "Dragging a line on the timeline stops at its neighbours. Before, nothing held it: moving a line to the "
         "right always ran its end into the next line (its end was written where the drag left it), and either "
         "edge could be trimmed into the line beside it. Now its start stays after the line before — after its "
         "last word, and its end where that is set — and its end and its words stay before the next line starts.",
         "Zoomed out, a line too short to see grows to a sliver only as far as the next line; it used to be "
         "widened over it.",
         "Lines whose times do overlap already — stamped out of order, or an end set past the next line's start — "
         "are drawn one under the other, edged in red, instead of on top of each other: the exported SRT and the "
         "video overlap there too. Their tooltip says so. Such a line can be dragged clear, never further in; "
         "nothing jumps when it is picked up.",
     ]},

    {"v": "6.5", "commit": "8c24cc9", "date": "28 October 2026", "title": "Reset clears it all; Highlight under Lines",
     "notes": {
         "Reset project": [
             "Reset now clears everything kept beside the lyrics too. After Make sung lyrics, \"The book's lyrics — "
             "kept\" stayed on screen with the old book's lyrics, and the switch stayed on \"As sung\"; only "
             "reopening the page showed it clean. Now Reset empties the book's lyrics and English, goes back to "
             "\"As in the book\", drops the lines marked to review and the last job's status, and forgets the "
             "lyrics boxes' undo.",
         ],
         "Export video": [
             "Highlight (filled box, coloured text, or fill the line as it is sung) moved from the Text tab to the "
             "Lines tab, after how the lyrics move.",
         ],
     }},

    {"v": "6.4", "commit": "f90ca8e", "date": "28 October 2026", "title": "How to stamp, while it is needed",
     "notes": [
         "The Stamping section's how-to (\"Hit Space (or M) when the word / line is sung…\") shows in full only "
         "until the first stamp. Then it folds into a \"How to stamp\" link beside Undo, which shows it again "
         "(and hides it). With every stamp cleared, it is back in full.",
         "Clear all stamps moved to the ⋮ menu, beside Reset project — it still asks first. Undo stays in the "
         "panel.",
         "With these and the last three versions, the side panel went from about 1,200 px to about 520 with a "
         "song stamped: Lyrics and Stamping (and, with the server, the jobs' status).",
     ]},

    {"v": "6.3", "commit": "6bef75f", "date": "28 October 2026", "title": "No Playback section: each button where it is used",
     "notes": [
         "The side panel's Playback section is gone. Its Play / Pause and ±5 s were the player bar's already "
         "(it stays at the bottom even with the timeline folded); Enter still plays and pauses.",
         "Restart (back to the start, and play) is in the player bar, first, before back 5 s.",
         "Full preview is in the player bar too, after the speed — an icon, its name on hover.",
         "Export video… is in the ⋮ menu, after Export…; Keyboard shortcuts under Help there — the ? key opens "
         "them as before.",
         "They were meant for the top bar, but it has no room left: even as icons they made it two rows on a "
         "laptop (1000, 1181 and 1461–1500 px wide). It is as it was.",
     ]},

    {"v": "6.2", "commit": "b5d89b1", "date": "28 October 2026", "title": "The timing offset out of the side panel",
     "notes": [
         "The Timing offset section left the side panel: \"⋮ → Timing offset…\" opens a small popup with the "
         "number (milliseconds), Back to 0 and Done; Enter or Escape closes it, keeping the number.",
         "While the offset is not 0, a chip beside the clock shows it (\"+120 ms\") — easy to forget otherwise; "
         "a click on it opens the popup. At 0 there is nothing there.",
         "The offset works as before — in the highlighting, the previews and the video, and in the exported files "
         "when the Export popup's switch says so — and is kept with the project as before.",
     ]},

    {"v": "6.1", "commit": "d717f49", "date": "28 October 2026", "title": "One Export, asking what to write",
     "notes": {
         "The ⋮ menu": [
             "Its eight export buttons and \"Copy SRT — line by line\" are one \"Export…\", which opens a popup "
             "asking what to write: SRT, LRC, the kirtan .json, or everything in a folder (.zip); word by word or "
             "line by line; in which language.",
             "A row shows only where the file has a choice: an SRT line by line comes as Gujarati + English or "
             "Gujarati only (no English-only SRT, as asked before), an LRC word by word as Gujarati only or English "
             "only; the .json and the folder ask nothing more.",
             "The popup names the file it will write and says what it is for. Each choice writes exactly what its "
             "old button did — the same file name, the same bytes (checked on all eight, and the copy, with the "
             "timing offset in the files and without).",
             "Copy shows the chosen file's text, to copy (not for the folder). Enter exports, Escape closes; the "
             "popup opens as last used in this browser.",
             "With nothing stamped yet, Export… says so and opens nothing.",
             "The menu's section is called Project now: Export…, Save project, Copy data / Paste & load, Reset "
             "project.",
         ],
         "The timing offset": [
             "\"Apply offset to exported SRT too\" left the side panel for the Export popup, where it shows only "
             "when the offset is not 0, with its value: \"Shift the times by the timing offset (+120 ms)\".",
             "Turning it on or off is kept with the project at once; before, only when something else was changed "
             "after it.",
         ],
     }},

    {"v": "6.0", "commit": "a02e05f", "date": "28 October 2026", "title": "The options of Make sung lyrics and Auto stamp, in a popup",
     "notes": {
         "Make sung lyrics and Auto stamp": [
             "✨ Make sung lyrics and ✨ Auto stamp first open a popup with their options; its button starts the "
             "job, Cancel (or Escape) leaves everything as it was, Enter starts it.",
             "Make sung lyrics' options: Hear the chorus with Music Flamingo, Remove verse numbers, Separate vocals "
             "first. Auto stamp's: Separate vocals first.",
             "The options left the side panel: the Music Flamingo switch is no longer under \"These lyrics are\", "
             "nor Separate vocals first under Auto stamping (AI) — that section keeps what the jobs say, and a line "
             "on the two steps.",
             "Music Flamingo is on unless turned off. On a server without it the switch stays off and greyed out, "
             "and says what the server needs.",
             "Remove verse numbers, new, on unless turned off: the server takes the verses' numbers off the lyrics "
             "as sung (…૧, and …1 in their English) as the very last step, after all the rest (sung lyrics v4.5). "
             "Off, they stay, as before.",
             "The page remembers the options in this browser: each popup opens as last used. A switch this server "
             "cannot use (Music Flamingo where it is not installed) keeps the choice made where it could.",
             "What the step would replace is said in the popup (\"This replaces the current stamps.\") rather "
             "than asked in a browser dialog.",
         ],
         "Messages": [
             "A message left from before closes when a popup opens, rather than sit over the popup's buttons; "
             "a message from the popup itself still shows above it.",
         ],
         "Server": [
             "After git pull, restart the server (pm2 restart): the page and the server go together.",
         ],
     }},

    {"v": "5.9", "commit": "ab07bfe", "date": "28 October 2026", "title": "Make sung lyrics without verse numbers",
     "notes": [
         "✨ Make sung lyrics gives the lyrics as sung without the verses' numbers — no …૧ at the end of a verse's "
         "last line, no …1 in its English. The server takes them off as the very last step, after the English is "
         "made (sung lyrics v4.4); the lines, words, times, English and review marks it gives are otherwise the "
         "same as before. After git pull, restart the server.",
     ]},

    {"v": "5.8", "commit": "c698568", "date": "28 October 2026", "title": "Messages long enough to read",
     "notes": {
         "Messages": [
             "Every message the stamper shows at the foot of the page stays up long enough to read: 5 s at least, "
             "more for a longer one (60 ms a letter), and an error 15 s at least (80 ms a letter). Before, all of "
             "them went after 2.6 s, a long error before it could be read.",
             "The pointer on a message holds it there; taken off, the message has the time it had left (2 s at "
             "least). A click closes it — the ✕ at its end says so.",
         ],
         "Make sung lyrics and Auto stamp": [
             "When the server stops answering while it works, the page says so in words: a web page in place of the "
             "job's state (the server stopped mid-job — out of memory, or restarted — and something in front of it "
             "answered) with its HTTP code, and that the server's log says why. Before, it showed \"Unexpected "
             "token '<', \"<!DOCTYPE\"... is not valid JSON\".",
             "A job the server no longer knows (it restarted, and lost it) ends the wait with that said; before, the "
             "page waited for ever. Signed out: says to sign in again.",
             "A short break in the connection is tried again for 10 s before the job is given up.",
         ],
     }},

    {"v": "5.7", "commit": "c183d46", "date": "26 October 2026", "title": "The Music Flamingo switch where Make sung lyrics is",
     "notes": {
         "Lyrics": [
             "Hear the chorus with Music Flamingo moved from Auto stamping, at the foot of the panel, to the "
             "Lyrics section, under \"These lyrics are\": it shows while the lyrics are as in the book — when "
             "the top bar's button makes the lyrics as sung — and is out of the way when they are as sung.",
             "Where the server cannot run it yet, it says to run tools/get-flamingo.sh there once; what exactly "
             "is missing shows when the pointer rests on it.",
         ],
     }},

    {"v": "5.6", "commit": "b59297d", "date": "26 October 2026", "title": "Music Flamingo on a Linux server",
     "notes": {
         "Setting it up": [
             "tools/get-flamingo.sh builds llama.cpp from its source on Linux, where there is no Homebrew — "
             "v0.7.0, the version tried on the Mac — beside the model in ~/.cache/flamingo; it needs git, cmake "
             "and a C++ compiler, and says so (sudo apt install git cmake build-essential) when one is missing.",
             "The server finds that build by itself: git pull, run the script, restart the server, turn the "
             "switch on.",
             "README: what it takes on a server's CPU — about 6 GB of memory while it listens, besides the "
             "aligner's 2 GB, and every core it is given (SL_FLAMINGO_THREADS) — and how to time one kirtan there.",
         ],
     }},

    {"v": "5.5", "commit": "42f05df", "date": "26 October 2026", "title": "Hear the chorus with Music Flamingo",
     "notes": {
         "Make sung lyrics": [
             "Under Auto stamping, a new switch: Hear the chorus with Music Flamingo. With it on, Make sung "
             "lyrics has NVIDIA's Music Flamingo write out what is sung — the group's refrain too, which the "
             "aligner hears next to nothing of — and takes the lines sung from it (sung lyrics v4.0).",
             "The lines where Music Flamingo and the aligner part are marked to review, with which way; "
             "⚑ Review, or R, goes through them.",
             "A minute or two more a song on a Mac's GPU. Off by default: with it off, Make sung lyrics is as before.",
         ],
         "The server": [
             "It says whether Music Flamingo can listen on its machine (/api/health: flamingo, flamingoWhy). "
             "Where it cannot, the switch is off and greyed out, and says what is missing — llama.cpp, or the "
             "model — and the server refuses the switch at once rather than after the aligner has listened.",
             "tools/get-flamingo.sh installs llama.cpp (Homebrew) and fetches the model (5.4 GB) into "
             "~/.cache/flamingo; a running server sees them at once.",
             "SL_FLAMINGO_CPU=1 has it listen on the CPU instead, leaving the GPU's memory free (about three "
             "times the song's length).",
         ],
         "The desktop app": [
             "Carries sung_flamingo.py; Music Flamingo listens there only where llama.cpp and the model are "
             "installed on that machine.",
         ],
     }},

    {"v": "5.4", "commit": "c768acd", "date": "26 October 2026", "title": "Line starts where the singing starts",
     "notes": {
         "Auto stamp": [
             "A line now starts where the aligner (MMS) hears its first letter. The step after it pulled every "
             "line's start to the nearest place the voice grew loud — up to 1.5 s back or 1 s on. That was made "
             "for Whisper, whose times come late; MMS's do not, and the nearest rise in loudness was often a dip "
             "between two syllables of singing that goes on. In 010 two lines started 0.9 s into their first "
             "word, and in Jay Divya Murti seven જય lines started on દિવ્ય.",
             "A start still moves back, at most 0.4 s, to where the voice comes in again after a real pause "
             "(160 ms of quiet): there MMS's first letter can come a little after the voice. It never moves "
             "forward, and never to a dip inside singing that goes on.",
             "Lines Whisper timed — when MMS loses a line and its transcription places it — snap as before.",
         ],
         "Measured": [
             "On the stamping benchmark (stamping_stages.json, which keeps every stage tried): of the 80 words "
             "corrected by hand in 010 and 017, 47 now come out within 0.2 s of where the hand put them (42 "
             "before); of the 228 it left alone, 224 stay within 0.2 s.",
             "030, tapped by hand: words within 0.3 s 73.0% → 74.8%; line starts 242 → 233 ms off (median). "
             "Misses over 1 s are unchanged (11), in a chorus MMS hears next to nothing of.",
             "Tried and left out, each kept in the ledger: Meta's newer Omnilingual ASR (300M and 1B) as the "
             "aligner, or as a second opinion — it fixes 030's chorus but drifts up to 8 s in 014, where MMS is "
             "right, and neither model's confidence tells which is right; a cleaner voice from BS-RoFormer "
             "(MMS got worse: misses over 1 s 11 → 16); no snap at all; the old snap only ever back; longer "
             "windows; overlapping pieces of the song.",
         ],
     }},

    {"v": "5.3", "date": "22 October 2026", "title": "chandreshjsutariya and nsswami, admins always",
     "notes": {
         "Admins": [
             "Signed in as chandreshjsutariya or nsswami, a version opens What's new: both are admins always, "
             "with nothing to tick. Before, nsswami alone was put on the list, so chandreshjsutariya was told the "
             "logs are for admins.",
             "The admin panel shows them as \"✓ Admin, always\", with no switch: neither can be taken off, there "
             "or by asking the server (it says so).",
             "Anyone else is still made an admin, or not, with the panel's switch; the admin login still is one.",
             "A server that already kept a list of admins keeps it: the two are added to whatever it holds.",
         ],
     }},

    {"v": "5.2", "date": "22 October 2026", "title": "A version always answers",
     "notes": {
         "Clicking a version": [
             "A version clicked by an admin opens What's new, as before; clicked by anyone else it no longer "
             "comes to nothing, but says why the logs do not open.",
             "Opened from the disk or as the shareable copy: the logs are on the stamper server, for its admins.",
             "Signed in, not an admin: the logs are for admins, and who you are signed in as.",
             "A server still running its code from before an update: restart stamper_server.py, then reload — "
             "the page is read fresh on every visit, the server's code only when it starts.",
             "A server with logins off: it cannot tell who is an admin; start it with --local-admin (run-local "
             "does) to be one at its machine.",
             "Each message stays up long enough to read.",
         ],
     }},

    {"v": "5.1", "date": "22 October 2026", "title": "The version for everyone, the logs for admins",
     "notes": {
         "Which version": [
             "Everyone sees which version this is: the stamper's under the title — in the shareable copy and the "
             "desktop app too — the sung-lyrics tools' under the \"These lyrics are\" switch, and the English "
             "tools' under ✨ Make English from the Gujarati.",
             "For anyone but an admin a version is only a label; for an admin it opens What's new, the update "
             "logs, on its system's tab.",
             "The stamper's version is in the page itself (APP_VERSION, kept the same as this log's newest — a "
             "test checks); the tools' come from the server, which now says every system's version to everyone "
             "(/api/health) and the logs still to admins alone.",
         ],
         "Admins": [
             "The admins are as before: the admin login at /admin, nsswami, and anyone ticked Make admin there.",
             "Run on your own machine with run-local, the person at that machine is the admin and sees the logs "
             "(--local-admin: logins are off there, so a request from the machine itself counts — never one "
             "passed on by a proxy). The desktop app, which is handed to others, does not do this.",
         ],
         "Updating the server": [
             "The server reads the page fresh for every visit but its own code only when it starts: after a git "
             "pull, restart stamper_server.py, or the new page talks to the old server — which is why the "
             "version and its log could vanish after an update. README says so.",
         ],
     }},

    {"v": "5.0", "date": "21 October 2026", "title": "The English tools in the stamper",
     "notes": {
         "The English of the lyrics as sung": [
             "✨ Make sung lyrics gives the lyrics as sung their English from the English tools "
             "(english_lyrics.py): the book's English, where you gave it, word for word; every other word "
             "spelt the way kirtan 010 is written.",
             "The words those tools are not sure of are marked for review (⚑ Review, or R) — \"English: "
             "ghanshyām — the a after its n left out\" — beside the marks the sung step makes.",
         ],
         "✨ Make English from the Gujarati": [
             "A new button in the English lyrics section: the English of the Gujarati lyrics in the box, line "
             "for line — for lyrics pasted as sung, or changed since.",
             "Every English line already in the box is kept where it fits its Gujarati line; the empty ones, "
             "and the ones that no longer fit, are written; the words to check are marked.",
             "Pressed again it adds no mark twice, and a mark stays until it is ticked off.",
             "It loads the words first when they are not loaded yet, so the marks have lines to go on.",
         ],
         "The server": [
             "POST /api/english: the English of Gujarati lines, answered at once — the English tools are "
             "light — and /api/sung fills the lyrics as sung with it.",
             "The desktop app carries the English tools and the words they know.",
         ],
         "Checks": [
             "tests/english-step.test.js (13) runs the real server: /api/english, and the button in the "
             "page it serves — the English line for line, a line made by hand kept, the mark on its line, "
             "never doubled.",
         ],
     }},

    {"v": "4.5", "date": "21 October 2026", "title": "A waveform true to the time, and a playhead to drag",
     "notes": {
         "The waveform": [
             "The waveform lies under the ruler the whole song long. It was cut into buckets of a whole number "
             "of samples — 239 where 1/200 s at 48 kHz is 240 — so it ran late and drifted further the longer "
             "the song: 0.25 s at one minute, 0.8 s at 3:17 of Murtima Rasbas Banvane. Each bucket is now cut at "
             "its own moment.",
             "It shows every channel, not the left alone: a sound in the right ear only shows too.",
         ],
         "The playhead": [
             "Take hold of the red playhead anywhere along it and drag: the song moves with it.",
             "Dragging along the ruler or the waveform scrubs the same way; a click still jumps there.",
             "The help guide's page on the timeline says how: drag the red playhead, or along the ruler or the "
             "waveform.",
         ],
         "Checks": [
             "tests/waveform.test.js: a three-minute stereo song with bursts at known moments — each drawn "
             "within a hundredth of a second of its time, one in the right ear only too — and the playhead, "
             "ruler and waveform dragged. Against the page before, 7 of its 9 checks fail.",
         ],
     }},

    {"v": "4.4", "date": "21 October 2026", "title": "The English tools' log",
     "notes": [
         "What's new has a third tab for admins: the English tools (english_lyrics.py), with their own "
         "versions, from v1.0 — how each measured, and the stage to go back to.",
         "The desktop app carries that log too (english_lyrics_versions.py).",
     ]},

    {"v": "4.3", "date": "21 October 2026", "title": "Update logs, for admins only",
     "notes": {
         "Only admins see them": [
             "The version under the title and What's new — the update logs of every system — show "
             "only to admins. Everyone else sees neither, and the server hands the logs to no one "
             "else.",
             "The admins: nsswami from the start, anyone ticked Admin in the admin panel (/admin) —"
             " a new switch beside each user — and the admin login itself.",
             "The sung-lyrics version under the lyrics switch shows to admins only, too.",
             "The shareable copy, which has no accounts, has no version label and no What's new.",
         ],
         "Where the logs live": [
             "The stamper's log left the page for the server (stamper_versions.py), beside the "
             "sung-lyrics tools' (sung_lyrics_versions.py) and the English tools'; the server sends"
             " them to an admin alone (/api/versions).",
             "What's new has a tab for every system the server has a log for, each with its own "
             "version.",
             "With the log out of the page, notes about what only the hosted app does are kept in "
             "it whole.",
         ],
     }},

    {"v": "4.2", "date": "21 October 2026", "title": "The book's lyrics beside the lyrics as sung",
     "notes": {
         "Full screen": [
             "With the book's lyrics kept — the lyrics as sung were made from them — Full screen "
             "shows three columns side by side: the book's lyrics, the lyrics as sung, and their "
             "English.",
             "The book's lyrics are read only there, and scroll on their own: the lyrics as sung "
             "repeat lines, so a row there is not the same line of the book. The lyrics as sung and"
             " the English still scroll together, with the line numbers between them.",
             "Each column says how many lines it has; the window widens to fit three, and on a "
             "narrow screen they stack.",
             "Every column heading stays on one line, so the line numbers stay level with the rows "
             "however narrow the columns get.",
         ],
         "Sung lyrics": [
             "With the lyrics as in the book, the full-screen Gujarati column says so, and that "
             "Make sung lyrics writes them out as sung.",
         ],
         "Fixed": [
             "Full screen opened from the English section starts in the English column, as it was "
             "meant to; a dialog no longer starts in a box that can't be typed in.",
         ],
     }},

    {"v": "4.1", "date": "21 October 2026", "title": "What's new, in full",
     "notes": {
         "What's new": [
             "Every version lists each change it brought, one note a change, under a heading for "
             "what it touches — not a summary.",
             "Older versions are folded: click one to open it. This version opens by itself, and "
             "each says how many changes it brought.",
         ],
         "Sung lyrics": [
             "What's new has a second tab for the sung-lyrics tool (sung_lyrics.py, with "
             "gu_translit.py and book_lyrics.py): its own versions from v1.0 on 16 October, each "
             "change listed, and how each version measured.",
             "Its version shows under the switch that says which lyrics these are, as the stamper's"
             " shows under its title; clicking it opens that tab.",
         ],
     }},

    {"v": "4.0", "date": "21 October 2026", "title": "From the book's lyrics to a stamped kirtan",
     "notes": {
         "Two steps": [
             "Above the lyrics box, a switch says which lyrics these are: as in the book, or as "
             "sung.",
             "With the book's lyrics, ✨ Make sung lyrics in the top bar writes them out the way "
             "they are sung — every repeat, every return to the refrain — with rough times, and the"
             " English along with them.",
             "The lines worth a listen come marked (⚑ Review, or R). Check them before stamping: "
             "the stamps can only be as right as the lyrics.",
             "The book's lyrics are kept below the box, with Use the book's lyrics again to go back"
             " to them.",
             "Then the switch says as sung, and ✨ Auto stamp stamps every word as before — using "
             "the voice the first step already separated, without asking about the rough stamps, "
             "and keeping the marks not yet listened to.",
             "Lyrics already as sung go straight to Auto stamp; pasting a new song sets the switch "
             "back to the book's.",
             "The switch, the book's lyrics and the marks are kept in the project and the autosave.",
         ],
         "The server": [
             "The lyrics as sung are made on the server (/api/sung), on the same queue as auto "
             "stamping, with the stage and the time taken shown beside the button.",
             "The voice separated in the first step is kept for 12 hours, so the second step does "
             "not separate it again; the aligner's model is let go after each song.",
             "The desktop app carries the sung-lyrics tool.",
         ],
         "Also": [
             "Load words clears the review marks along with the lines they were on.",
         ],
     }},

    {"v": "3.0", "date": "21 October 2026", "title": "Lyrics as sung, and lines to review",
     "notes": {
         "Lines to review": [
             "Lyrics made by sung_lyrics.py come with the lines worth a listen marked, and why: "
             "where it nearly heard a line sung twice, or not sung, and where a second opinion or "
             "an added word changed it.",
             "A marked line has ⚑ Listen, which plays it from a second before to a second after, "
             "with its reasons, and ✓, which takes the mark off.",
             "⚑ Review in the top bar, or R, goes to the next marked line after where the song is, "
             "and plays it.",
             "The marks are kept in the project and the autosave, and written into an exported "
             "kirtan-lyrics file.",
             "The marks follow their lines through edits; an edited line counts as listened to. A "
             "file without marks shows none of it.",
         ],
         "Versions": [
             "The version under the title; clicking it opens What's new — this list. Esc or × "
             "closes it.",
         ],
         "Beside the app": [
             "sung_lyrics.py writes a kirtan's lyrics the way they are sung — every repeat, every "
             "return to the refrain — from its original lyrics and its recording, laid out the way "
             "the hand-made sung lyrics are.",
             "gu_translit.py writes Gujarati in English letters the way the transliterations here "
             "are written.",
             "book_lyrics.py reads a kirtan book set in the old Gujarati fonts back into Unicode, a"
             " kirtan a file.",
         ],
         "Fixed": [
             "The Review button no longer shows \"Review 0\" when there is nothing to review.",
         ],
     }},

    {"v": "2.4", "date": "16 October 2026", "title": "LRC, a Mac look, and better videos",
     "notes": {
         "Export": [
             "Export LRC — word by word: enhanced LRC, every line and every word timed, for music "
             "players and karaoke apps that light word by word.",
             "Export LRC — line by line: one time per line, each Gujarati line followed by its "
             "English at the same time, the way players show a translation.",
             "LRC — English, word by word, on a button of its own.",
             "In an LRC a line that ends before the next begins clears the lyric for the gap, as "
             "the SRT does, and the export offset applies as it does to the SRTs.",
             "The folder export carries every LRC: word by word and line by line, in both "
             "languages, and each language line by line on its own.",
             "Load project / SRT heads the ⋯ menu.",
         ],
         "The video": [
             "Export first asks for the bitrate: Best quality (one quality throughout, the size "
             "following the picture), High, Standard, Small, or a number of your own — each saying "
             "how big the file can get. The choice is kept with the project.",
             "Text that runs off the frame is warned of, under the preview and before exporting, "
             "with Show to jump to it.",
             "The sound is in step with the picture to the sample; before, every word lit 44 ms "
             "before it was heard.",
             "The lyrics glide a third of a pixel a frame, instead of standing still and then "
             "jumping a whole pixel.",
             "One quality in every frame, so the picture no longer sharpens every 2 seconds; the "
             "sound at 320 kbps AAC at the song's own rate; 4K at 60 fps at the H.264 level that "
             "can hold it.",
             "A background video is stepped frame by frame, exact across its loop, and the preview "
             "runs it in step with the song; H.265 is made frame by frame too.",
             "Long 4K videos are written as they are made, past 4 GB, without running out of "
             "memory.",
             "A failed render says why and offers the real-time recorder, instead of quietly "
             "starting one.",
             "Lines read together take the room of all their lines, so a couplet no longer runs "
             "into the lines either side of it.",
             "A single word wider than the frame breaks to fit; drag the lyrics on the preview to "
             "place them.",
             "The fill arrives with a soft edge, about half a letter wide; the stamping mode moves "
             "to the Text tab.",
             "Videos made on an iPad have their sound.",
         ],
         "Made on the server": [
             "The hosted app makes its videos on the server: the same video from a phone, an iPad "
             "or a laptop, drawn by the code the preview uses and encoded with x264.",
             "The fonts come from the server too, so nothing installed on a device can change the "
             "letters.",
             "A video being made can be stopped at will; closing the page stops it, and so does a "
             "memory ceiling (--render-max-memory). One video at a time for each account.",
             "The export button says where the video will be made, and the panel says why when it "
             "cannot be made on the server.",
         ],
         "English": [
             "An English word is placed by its sound: lined up letter by letter with the Gujarati "
             "word it is sung in, instead of by its position.",
             "A word that starts part-way through a Gujarati word lights on the letter where it is "
             "sung, from the aligner's letter times where a song has them.",
             "An English word lights on its own stamp on the stamping page and in the full preview;"
             " in the video only the line being sung lights one.",
         ],
         "Editing": [
             "Line numbers down the middle of the full-screen editor, marking the row being edited.",
             "⌘Z / Ctrl+Z in the lyrics boxes, a word or a line at a time, and ⇧ to redo; the "
             "Gujarati and the English keep separate histories.",
             "An English word added after another gets a moment of its own, in the gap after it.",
         ],
         "Look": [
             "The app looks and behaves like a Mac app: a grey sidebar of grouped cards beside a "
             "white page, the system typeface, and one blue for everything that can be pressed.",
             "Line icons in place of emoji; switches for on/off settings, pop-up menus, a segmented"
             " control for the video tabs, key caps, and a welcome screen.",
             "The timeline's ruler and waveform are sharp on Retina screens.",
             "The theme button sits in the top-right corner: sun, moon, or both for \"match my "
             "system\".",
         ],
         "Sharing": [
             "A shared project opens on someone else's machine exactly as it was saved: the folder "
             "export now packs the custom fonts, logo and background, as Save project does.",
             "The lyrics .json keeps the timing offset, so its times no longer come back with the "
             "offset added twice.",
         ],
         "Fixed": [
             "Tab can no longer leave a dialog; a message no longer wraps at half the window; the ⋯"
             " menu is no longer clipped under the dock.",
         ],
     }},

    {"v": "2.3", "date": "8 October 2026", "title": "English, groups, and the kirtan format",
     "notes": {
         "English": [
             "English words are words of their own, with their own stamps: English word 1 takes "
             "Gujarati word 1's time, straight down the line, and a word past the end takes the "
             "last one's.",
             "A 🌐 row in the timeline, under the Gujarati words, to place an English word by hand: "
             "move a word, or the seam it shares with the next.",
             "A word placed by hand is pinned — an amber edge in the timeline, a blue underline in "
             "the editor — and stays where it was put through a restamp, a save and a reload; "
             "double-click hands it back. ⌘Z covers it.",
             "A word added or split in the English leaves the rest of the line where it was.",
             "The English-only SRT and the two-language SRT take the English words' own times.",
             "The English is set at the same size as the Gujarati, word under word.",
         ],
         "The full-screen editor": [
             "The Gujarati and English columns scroll together and never wrap, so a row is the same"
             " line on both sides.",
             "Each heading carries its line count, and the English one says so when the two differ.",
         ],
         "Editing on the page": [
             "Edit the words on the page (W, or the button in the bar): type over a word to change "
             "it, or put a space in it to split it; Esc stops.",
             "An edit on the page writes its line back to the lyrics box, so the two never drift "
             "apart.",
             "Splitting a word keeps every stamp after it where it was; both pieces keep the stamp "
             "they came from.",
         ],
         "Groups": [
             "⛓ Group with next joins a line to the one below it; a run of joins is one group. "
             "Lines in a group come on screen together in the preview and the video, and move on "
             "together.",
             "Each group has a colour of its own — in the editor, and as a band in the timeline — a"
             " badge saying how many lines are shown together, and a gap before the next group.",
             "Hovering ⛓ outlines the two lines it would join; the line being worked on keeps its "
             "group's colour.",
         ],
         "The kirtan format": [
             "Lyrics .json in the ⋮ menu writes the kirtan-lyrics format: one object per line, with"
             " its Gujarati, transliteration, span, word timings and display groups.",
             "Load project / SRT and Paste & load read it back, and the folder export carries one.",
         ],
         "The video": [
             "In a group, each line carries its own English directly under it.",
             "🌊 Fill the line as it is sung: the colour creeps through the line with the words, "
             "karaoke style, rather than jumping from word to word.",
             "Word by word is the default everywhere; a project with every word stamped opens word "
             "by word.",
         ],
         "Saving": [
             "A shared project carries every setting: \"apply the offset to exported SRT\" and re-"
             "stamp mode were left behind before.",
         ],
         "Auto stamping": [
             "Auto stamping shows what it is doing beside its button — the stage, and how long it "
             "has been going — and ends with a tick, a warning naming the lines to look at, or the "
             "error.",
             "Fixed: auto stamping wiped the English lyrics.",
         ],
         "The desktop app": [
             "The whole app as one installable desktop app for Windows and macOS; if its engine "
             "fails to start, it opens as the plain app and says so.",
             "Auto stamping included: the app runs the alignment server on the machine itself.",
             "run-local.sh and run-local.bat run the server on your own machine, with "
             "requirements.txt for its Python packages, so losing the hosted one costs nothing.",
         ],
     }},

    {"v": "2.2", "date": "20 September 2026", "title": "A copy to share",
     "notes": {
         "A copy to share": [
             "word-stamper.html: the app in one file to hand to others — save it anywhere, double-"
             "click it, and it runs, with no server, no install, and nothing uploaded.",
             "Everything that needs no server is in it: stamping, the timeline, the SRTs, the "
             "video, both themes. It is made from this app each time, so it never falls behind.",
         ],
         "The top bar": [
             "⏱ STAMP moves to the top left, beside the file name, and stays there whatever the "
             "settings panel is doing.",
             "🤖 Auto stamp moves there too.",
             "Stamped out of total, with a progress bar, at the top right.",
             "The audio's file name shows once.",
             "⏱ Word times (or T) shows each stamped word's time under it, and is remembered.",
             "The bar stays one row down to 1024 px wide, giving up labels as the window narrows.",
         ],
         "Stamping": [
             "Clicking a word moves the cursor and leaves the song where it is; double-click plays "
             "from it.",
             "⇧← ⇧→ move the cursor a word, ⇧↑ ⇧↓ a line; the plain arrows still move the song.",
             "The word size on a rail down the right edge, biggest at the top; double-click resets "
             "it, and it survives a reload.",
         ],
         "The timeline": [
             "Dragging the seam between two words moves just the seam, and both words stay flush; a"
             " word can no longer be dragged past its neighbours.",
             "Folding the timeline keeps the player docked: play, speed and the scrubber stay along"
             " the bottom. ⌄ folds it, ⌃ brings it back.",
         ],
         "The menu": [
             "The menu's buttons wrap their labels instead of running off the edge.",
             "The English-only SRT button goes; the folder export still carries the English SRT.",
         ],
         "Fixed": [
             "On a phone, the size rail no longer covers the ⋮ button and the lyrics box.",
         ],
     }},

    {"v": "2.1", "date": "3 September 2026", "title": "The timeline, a light theme, and polish",
     "notes": {
         "Stamping": [
             "Word by word is the default mode again; Reset returns to it, and a mode saved with a "
             "project is still honoured.",
             "M stamps as well as Space, for when a click has left the focus on a button.",
             "⌘Z / Ctrl+Z undoes, as Backspace does; in a lyrics box they undo the typing instead.",
         ],
         "The timeline": [
             "A timeline editor along the bottom, open by default: a ruler, a block for each "
             "stamped line over the waveform, and a playhead.",
             "Drag a block to move its line — its words go with it — or an edge to move where it "
             "starts or ends; double-click opens the line editor. Every change can be undone.",
             "A row of word blocks under each line, to drag one word on its own; it can wait until "
             "the view is zoomed in far enough to read the words.",
             "Click the ruler or the waveform to jump; zoom with the buttons or ⌘/Ctrl + scroll "
             "around the pointer; Fit shows the whole song; the view follows the playhead.",
             "The player and the speed live in the bar along the bottom; ☰ hides the settings panel"
             " to give the lyrics the full width.",
             "Blocks with depth, a filled waveform, and an amber playhead that glows.",
         ],
         "The video": [
             "One tick makes the English line take every Gujarati text setting; the lines around "
             "the sung one can have their own font, size, glow and position.",
             "The full-screen preview lights the word being sung, with its English, even while "
             "paused or scrubbing.",
         ],
         "Appearance": [
             "A light theme beside the dark one, or follow the system — chosen under ⋮, kept per "
             "device, light by default.",
             "Every colour checked for contrast in both themes; a focus ring on every control; the "
             "audio player and the scrollbars follow the theme.",
             "A scale for type, spacing and shadows; buttons in three weights, the main action of "
             "each section standing out; Clear all looks as dangerous as it is.",
             "The lyrics come first: word numbers and line buttons appear on hover, the current "
             "line is tinted, and lines sit as quiet cards.",
             "The Gujarati is set in Gujarati fonts first, with room for its vowel signs.",
             "Motion that confirms and never delays, and none while stamping; it is off when the "
             "system asks for less motion.",
         ],
         "Keyboard and access": [
             "The shortcuts list (?) has every key the app handles, grouped by where it applies.",
             "Every icon button is named for screen readers, and messages are announced.",
             "Focus stays inside an open dialog, and returns to what opened it when it closes.",
         ],
         "Fixed": [
             "Loading a project or an SRT over work asks first, naming how many stamps would be "
             "lost.",
             "A held key no longer stamps the rest of the song.",
             "Stamping past the end of the song is refused, instead of piling words onto one time.",
             "Pasting the next song no longer gives it the last song's timings.",
             "Messages raised inside a dialog are no longer hidden behind it.",
             "While stamping, the view jumps with the cursor instead of trailing behind it.",
         ],
     }},

    {"v": "2.0", "date": "25 August 2026", "title": "Lyrics videos",
     "notes": {
         "The video": [
             "🎬 Export video: a lyrics video drawn from the stamps, upright (1080×1920) or wide "
             "(1920×1080), with the song's sound — word by word or line by line, the English under "
             "each line.",
             "The lyrics scroll like a songbook page: continuously, at the pace of the stamps, "
             "several lines on screen and the sung one lit, so a congregation singing along never "
             "loses its place. Lines on screen sets how many (1–9).",
             "Or one line at a time — slide, crossfade or cut — for reels.",
             "A title card until the singing starts.",
             "The scroll speed and the space between lines (0–250%) are yours to set; lines ahead "
             "fade with distance.",
         ],
         "Text": [
             "Fonts: the Gujarati-capable fonts on the machine, or your own (.ttf, .otf, .woff2), "
             "kept in the browser; a weight for each line.",
             "The English line has its own font, weight, size, gap, glow and colours.",
             "Colours, glow, a box or text highlight, a shadow (blur, darkness, offset, colour) and"
             " an outline — the same on the lyrics, the title and the watermark.",
             "Each line can be moved sideways and turned through a full circle, the Gujarati and "
             "the English apart.",
             "Positions from presets, or your own.",
         ],
         "Background and logo": [
             "A background picture or video, fitted to cover, or black, or a green screen.",
             "A logo — a frame-shaped picture fills the whole frame — and watermark text, each "
             "placed freely and kept apart.",
         ],
         "Quality": [
             "60 frames a second (or 30 for smaller files), 4K as well as 1080p, and H.265 where "
             "the browser can.",
             "Made frame by frame rather than recorded as it plays: exactly 60 fps even at 4K, no "
             "dropped frames, faster than the song, with AAC sound that Apple players play.",
             "It keeps going with the window hidden or minimised.",
             "The result says what really came out — container, codecs, size, frame rate — and "
             "warns when something fell short.",
         ],
         "The panel": [
             "Settings in tabs — Video, Text, Lines, Extras — with Record & export pinned at the "
             "bottom.",
             "The preview keeps its shape, with play, restart, a scrubber and a clock under it, and"
             " goes full screen.",
             "Every slider has a number box to read and type into; the stamping mode can be set in "
             "the panel.",
             "On a phone: the video at the top, the settings scrolling under it, the record button "
             "at the bottom.",
             "Help covers the fonts, the tabs, the animation styles and the project bundle.",
         ],
         "Saving": [
             "Save project asks what to pack — audio, fonts, logo, background — with their sizes; "
             "whatever is left out is named when the project is opened elsewhere.",
             "The video settings are kept with the project; the fonts, background and logo survive "
             "a reload.",
             "Gujarati-only and English-only SRTs beside the combined one; the folder export "
             "carries both.",
         ],
         "Fixed": [
             "A long export no longer throws away a finished video past about 17 minutes, and long "
             "exports need half the memory.",
             "A custom font stays chosen after a reload, and in a project opened elsewhere.",
             "The preview no longer disturbs a video being made; closing the panel stops a render.",
             "A second tab no longer leaves the fonts and pictures loading forever.",
         ],
         "The server": [
             "setup_https.sh: one command sets up HTTPS for the server with a free certificate "
             "(nginx and certbot), with a certbot of its own when the system's is broken.",
         ],
     }},

    {"v": "1.3", "date": "14 August 2026", "title": "The timing offset, and sign-in",
     "notes": [
         "The timing offset is set in milliseconds.",
         "The offset has a section of its own in the sidebar, out of the ⋮ menu.",
         "Picking an action closes the ⋮ menu; changing a setting in it keeps it open.",
         "Sign-in for the hosted app: an account needs a one-time invite code, made in an admin "
         "panel that also lists the users and has a logout button.",
         "HTTPS served by the app itself (--cert, --key), with secure cookies, and a clear error "
         "when a certificate file is missing.",
         "The sign-in and admin pages carry the panel's name.",
     ]},

    {"v": "1.2", "date": "3 August 2026", "title": "Editing, and English",
     "notes": {
         "Stamping": [
             "Click a stamped word to play from it.",
             "A third mode, line start + end: a stamp where each line begins and one where it ends.",
             "A button on each line deletes its stamps.",
             "In word-by-word mode, Edit edits word by word.",
             "In line mode the highlight follows the line SRT exactly, and moving a line's start "
             "moves its words' stamps with it.",
             "Re-stamping a line's start trims an older end that would now overlap it.",
         ],
         "Editing": [
             "Edit a line's text in the Edit dialog without losing its stamps.",
             "Split a line with / in the Edit dialog: each new line starts at its first word's own "
             "stamp, or a fair estimate where that stamp is missing.",
             "The end set in the Edit dialog carries to the next line's start.",
             "Editing the lyrics box keeps the stamps: lines split or joined there keep the right "
             "times.",
         ],
         "English": [
             "Optional English lyrics, one line per Gujarati line, in the line SRT and the preview.",
             "The English words get stamps of their own in the word SRT, and light with the "
             "Gujarati.",
             "The full-screen editor shows the Gujarati and the English side by side.",
         ],
         "Layout": [
             "The audio at the top: a wide bar above the words, with the player on a row of its "
             "own.",
             "Export and settings move into a ⋮ menu, and the instructions into Help.",
             "Drop audio, lyrics (.txt), a project (.json) or an SRT anywhere on the page.",
             "The speed dropdown goes; the ± steps cover it.",
         ],
         "Auto stamping": [
             "Clearer errors: a missing ffmpeg says so, and the server prints the whole trace.",
             "The server deletes the separated voice after each job; it was filling the disk.",
         ],
     }},

    {"v": "1.1", "date": "13 July 2026", "title": "Auto stamping, and re-stamping",
     "notes": {
         "Auto stamping": [
             "🤖 Auto stamp: the server times every word of the lyrics to the song, and the result "
             "opens as an ordinary project to fine-tune; the audio stays in the browser.",
             "Meta's MMS aligner does the timing — about ten times faster than Whisper, and clean "
             "on every line of the songs it was checked on; Whisper stays as the fallback.",
             "The voice can be separated from the music first (demucs), for sung kirtans.",
             "Silence and music between lines are skipped, a sung word's length is capped, and "
             "lines that came out wrong are named, with what to do.",
             "A line smeared across the song is found again by transcribing the song and matching "
             "the line to it; lines out of order are caught too.",
             "Every line is checked against the transcription and re-timed when the two disagree by"
             " more than 2 s; line starts snap to where the voice begins.",
             "align_lyrics.py does the same from the command line, writing a complete project with "
             "the audio inside.",
         ],
         "Stamping": [
             "Re-stamp mode: the highlight stops following the song, so Space overwrites the word "
             "or line at the cursor and moves on — for correcting stamps by ear.",
             "A full-screen lyrics editor (⛶ beside Load words), with bigger type for long kirtans.",
             "The audio player and the clock sit beside the stamping controls.",
         ],
         "Saving and export": [
             "The folder export carries the project as well, audio inside, so the one .zip both "
             "delivers the subtitles and reopens the work.",
             "A project without its audio picks up the audio the browser remembers when the file "
             "name matches, and otherwise says which file to load.",
         ],
     }},

    {"v": "1.0", "date": "6 July 2026", "title": "Word Stamper",
     "notes": {
         "Stamping": [
             "Stamp each word as the song plays: Space stamps the word at the cursor and moves on; "
             "Backspace undoes the last stamp and rewinds a little.",
             "Or stamp line by line: one stamp where each line starts.",
             "Stamped words light up karaoke-style as the song plays, to check the timing; the "
             "offset box shifts every stamp at once.",
             "Each line has its own Stamp and Edit buttons, with its time beside it.",
             "The Edit dialog fine-tunes a line's start and end by ±50 or ±100 ms, and plays the "
             "lines either side.",
         ],
         "Playback": [
             "Play one line and stop at its end.",
             "A full-screen live preview of the lyrics as they are sung.",
             "A clock to the millisecond, with the track's name; the speed in steps of 0.1×; "
             "Restart from the top.",
         ],
         "Keyboard": [
             "E edits the line at the cursor; − = 0 step the speed down, up, and back to 1×; ? "
             "lists every key.",
             "In the Edit dialog: I and O set the start and end from the playing time; ← → nudge "
             "the start (⇧ the end) and play it again; ↑ ↓ go to the line before or after; Space "
             "plays; Enter saves.",
         ],
         "Saving and export": [
             "SRT subtitles, line by line and word by word; a line given its own end time ends its "
             "subtitle there.",
             "Save project keeps the audio inside the file, and Load project brings everything "
             "back.",
             "The browser keeps the work and the audio, so the autosave comes back whole after a "
             "reload.",
             "Copy data and Paste & load move a project as text, without the audio.",
             "Export folder (.zip): both SRTs and the audio, ready to unzip.",
             "Reset project starts again: it clears the work and unloads the audio, so nothing "
             "comes back after a reload.",
         ],
     }},
]


def current():
    """The newest version: {"v", "date", "title", "notes"}."""
    return VERSIONS[0]


def label():
    """How it names itself: "Word Stamper v4.3 (21 October 2026)"."""
    return f"Word Stamper v{VERSIONS[0]['v']} ({VERSIONS[0]['date']})"


def whats_new(width=78):
    """Every version, newest first, with each change it brought — for a terminal."""
    out, wrap = [], lambda s, lead: textwrap.fill(s, width, initial_indent=lead,
                                                  subsequent_indent=" " * len(lead))
    for k, ver in enumerate(VERSIONS):
        out += [f"v{ver['v']}  {ver['date']}" + ("  — this version" if k == 0 else ""), wrap(ver["title"], "  ")]
        groups = ver["notes"].items() if isinstance(ver["notes"], dict) else [("", ver["notes"])]
        for name, notes in groups:
            if name:
                out.append("  " + name)
            out += [wrap(n, "    - " if name else "  - ") for n in notes]
        out.append("")
    return "\n".join(out)


if __name__ == "__main__":
    args = sys.argv[1:]
    if args[:1] == ["--json"]:
        print(json.dumps({"versions": VERSIONS}, ensure_ascii=False, indent=1))
    elif args[:1] == ["--version"]:
        print(label())
    else:
        print(whats_new())
