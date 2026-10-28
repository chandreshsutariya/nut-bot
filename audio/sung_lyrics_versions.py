#!/usr/bin/env python3
"""
sung_lyrics_versions.py — the sung-lyrics tools' versions, and what each brought.

The tools that make a kirtan's lyrics as sung — sung_lyrics.py, with
gu_translit.py and book_lyrics.py beside it — carry one version between
them, as the stamper carries its own. This list is the one source: each
tool's --version and --whats-new read it, the kirtan-lyrics file
sung_lyrics.py writes names the version that made it, and the stamper shows
it to admins alone (the server hands it over at /api/versions, with the
other systems' logs, to an admin and nobody else).

Newest first. With every change to the tools, small or large, add an entry
at the top: a small change takes the next minor number (v3.1 → v3.2), a
large one the next major (v3.x → v4.0). Every change is a note of its own,
in plain words — what it does, the option or file it is in, and what it
fixed — grouped under a heading when there are several kinds. "measured"
says how the version did on Shree Harignanamrut Kavya, measured as
sung_lyrics_stages.json says; "stage" is its name there, and "commit" where
it can be checked out (the newest has none until it is committed: the next
entry fills it in).

    python3 sung_lyrics_versions.py              # what's new, every version
    python3 sung_lyrics_versions.py --version    # this version
    python3 sung_lyrics_versions.py --json       # the list, as the server sends it
"""

import json
import sys
import textwrap

VERSIONS = [
    {"v": "4.6", "date": "28 October 2026", "title": "Stoppable on the server",
     "notes": [
         "The programs the tools run — ffmpeg reading the song, demucs separating the voice, llama.cpp for Music "
         "Flamingo — go through jobstop.run: on the stamper's server a stopped job's program is ended at once "
         "(the stamper's Stop). From the command line nothing changes: there it is subprocess.run itself.",
         "What they give is the same: the same programs with the same arguments, their whole output read (its "
         "self-test reads 200,000 bytes through it); the server ran a whole Make sung lyrics to the end after "
         "three stopped ones.",
     ],
     "stage": "verse-numbers-optional",
     "measured": "as v4.3 — nothing the tools give changed"},

    {"v": "4.5", "commit": "a02e05f", "date": "28 October 2026", "title": "Verse numbers off when asked",
     "notes": [
         "The verses' numbers (…૧) come off only when asked: sung_lyrics.py --no-numbers, or the stamper's "
         "\"Remove verse numbers\" in the options Make sung lyrics opens with (on unless turned off). Without it "
         "the lyrics as sung keep them, as before v4.4. The step itself is v4.4's: the last, after all the rest.",
         "Checked on 148 kirtans (the 142 with a recording, and the six with Music Flamingo): without the step the "
         "lyrics as sung are v4.3's letter for letter, with it v4.4's. The stamper's server and sung_lyrics.py do "
         "the same both ways (kirtan 17: the number on 13 lines, or on none, and nothing else different).",
     ],
     "stage": "verse-numbers-optional",
     "measured": "as v4.3 — the measure leaves verse numbers aside"},

    {"v": "4.4", "commit": "ab07bfe", "date": "28 October 2026", "title": "The lyrics as sung without verse numbers",
     "notes": [
         "The lyrics as sung come out without the verses' numbers: \"…તવ બાળ એ વર મુને આપજો...૮\" is now "
         "\"…તવ બાળ એ વર મુને આપજો\" — in the Gujarati and in its English (\"...8\"), on the line and on its last "
         "word, in the stamper's Make sung lyrics and in the files sung_lyrics.py writes.",
         "A last step of its own takes them off (unnumbered in sung_lyrics.py), after all the rest — on the "
         "stamper's server, after the English tools too. The lines are still made with their numbers, exactly as "
         "before, so which words are sung, how the lines are laid out, when each word is sung, the English and the "
         "review marks are all as they were. The book's numbers are still read, to know where each verse ends.",
         "Checked before and after on 148 kirtans — the 142 with a recording, with the aligner alone, and the six "
         "with Music Flamingo: the number came off 1,174 lines and nothing else changed (4,874 lines, 26,086 words: "
         "every word, time, English word and review mark the same). Auto stamp on kirtan 17's lines with the "
         "numbers and without stamps all 182 words at the same times.",
         "--self-test checks the step: a number of one figure or two, after a semicolon or on a filler, comes off; "
         "a held એ…, dots with no number after them and a number inside a line stay.",
     ],
     "stage": "verse-numbers-off",
     "measured": "as v4.3 — the measure leaves verse numbers aside: 6 kirtans with --flamingo words 92.9%, lines 64.9%"},

    {"v": "4.3", "commit": "5acf36a", "date": "27 October 2026", "title": "Music Flamingo's lines sung to their end",
     "notes": {
         "Reading its transcript": [
             "A line's last words, heard a little unlike the book's spelling, are the line's again, not a filler "
             "after it. Kirtan 17 came out \"મારાં માતા પિતા સગાં\" without \"આપ છો\", \"પાત્ર કરીને સુખડાં\" "
             "without \"આપજો\", and \"…તવ બાળ એ વર મુને\" without its \"આપજો\" — though Music Flamingo had "
             "written them (\"saga aapcho\", \"sukhda aapjo\"): the walk through the lines found putting them down "
             "as a filler and leaving the line as cheap as finishing it.",
             "Leaving a line before its last word now costs a little more (LEAVE in sung_flamingo.py) — lines are "
             "sung to their end — so the walk finishes the line where it heard the words.",
             "--self-test reads a line whose last two words were heard as one, spelt otherwise, as the whole line.",
         ],
         "Measured": [
             "The six kirtans: words right 92.8% → 92.9%, lines laid out exactly 59.7% → 64.9% (the aligner alone: "
             "84.5% and 64.4%); kirtan 17: 97.8% → 100% of words, 85.7% → 95.2% of lines; kirtan 84: 30.6% → 47.2% "
             "of lines.",
             "Tried and left out: the same words matched by their sounds with the nasal dot at a word's end and the "
             "short a dropped — it helped kirtan 17 as much but took kirtan 50 from 89.8% to 82.0% of words.",
         ],
     },
     "stage": "music-flamingo-line-ends",
     "measured": "6 kirtans with --flamingo: words 92.9%, lines 64.9% (the aligner alone 84.5%, 64.4%)"},

    {"v": "4.2", "commit": "84e84fc", "date": "26 October 2026", "title": "Music Flamingo without soundfile",
     "notes": [
         "Music Flamingo no longer needs the soundfile package: the song goes to llama.cpp as a WAV written with "
         "Python's own wave module. On a server without soundfile, Make sung lyrics with the switch on failed "
         "with \"ModuleNotFoundError: No module named 'soundfile'\".",
         "What llama.cpp prints is read even when it stops in the middle of a letter (a Gujarati or Devanagari "
         "letter is several bytes): that stopped the listening with a UnicodeDecodeError.",
     ],
     "measured": "as v4.0 — what it writes is unchanged"},

    {"v": "4.1", "commit": "b59297d", "date": "26 October 2026", "title": "Music Flamingo on a server",
     "notes": {
         "Where it runs": [
             "sung_flamingo.py finds the llama.cpp that tools/get-flamingo.sh builds on Linux, beside the model "
             "(~/.cache/flamingo/llama.cpp/build/bin/llama-mtmd-cli), when there is none on the PATH and "
             "SL_LLAMA_MTMD is not set — so on a server nothing needs setting.",
             "SL_FLAMINGO_THREADS says how many of the CPU's cores it may take (default up to 8); fewer leaves "
             "the rest of a shared server answering.",
             "Without llama.cpp it now says to run tools/get-flamingo.sh.",
         ],
         "Measured": [
             "On the CPU alone, Music Flamingo held 6.0 GB at its peak on a 2½-minute kirtan (84), and took "
             "17.7 minutes on a Mac's 8 cores that were short of memory — 2½ to 3½ times a song's length when "
             "they were not.",
         ],
     },
     "measured": "as v4.0 — what it writes is unchanged"},

    {"v": "4.0", "commit": "42f05df", "date": "26 October 2026", "title": "Music Flamingo hears the chorus",
     "notes": {
         "A second listener": [
             "--flamingo: NVIDIA's Music Flamingo, a model that listens to music, writes out what is sung, line "
             "by line, the chorus included — which the aligner hears next to nothing of. The lines sung are "
             "then read from what it wrote, not from the aligner's decoding.",
             "Its transcript comes in Devanagari or Latin letters, spelt as heard, with no times. Each word is "
             "brought to its sounds and the whole walked through the written lines letter by letter; the walk's "
             "runs are the lines as sung, each written in the book's own words and spelling.",
             "The aligner then times them on the song, and they are laid out as the tool lays out its own: the "
             "verse numbers, the refrain's words on the verse's line, a short line sung twice on one line.",
             "Fillers it hears between lines (હાં, રે, હો…) go in where it heard them.",
             "The lines where it and the aligner part are marked to review, with which way: \"Music Flamingo "
             "heard this line here; the aligner did not\", or \"heard this part differently\".",
             "Off unless asked. It runs llama.cpp (llama-mtmd-cli) with the model in 4 bits (5.4 GB, in "
             "~/.cache/flamingo, or SL_FLAMINGO_DIR): about a minute and a half for a 3-minute kirtan on a "
             "Mac's GPU; --flamingo-cpu (or SL_FLAMINGO_CPU=1) on the CPU, about three times the song's length. "
             "tools/get-flamingo.sh fetches both.",
             "What it wrote is kept in --cache-dir by the song's fingerprint, so making the lyrics again does "
             "not listen again.",
             "Without llama.cpp or the model it says so at once — before the aligner listens — and what to install.",
             "sung_flamingo.py on its own prints the transcript; --self-test checks the reading on made-up lines.",
         ],
         "How it listens": [
             "The whole song at once (up to 8 minutes; longer songs in pieces cut where the singing pauses), "
             "asked plainly for the lyrics. Asked to write every line each time it is sung, it went round and "
             "round on a whole song and stopped after a line on a minute of one; a minute at a time it lost "
             "whole verses.",
             "A line it marks \"(2)\" counts as sung twice; verse numbers it writes are dropped.",
             "When it goes round and round, what it writes on is cut: no more words than 2 a second of song, and "
             "a block of lines written three times running (or one line five times) cut back to what could have "
             "been sung.",
         ],
         "Measured": [
             "Six kirtans of Shree Harignanamrut Kavya with sung lyrics made by hand (10, 17, 24, 44, 50, 84): "
             "words right 84.5% → 92.8%; kirtan 84, whose refrain the chorus sings after every verse, 72.4% → "
             "91.9%; 44 71.4% → 86.4%; where the aligner was already right about the same (10: 98.5% → 100%, "
             "17: 98.9% → 97.8%). Lines laid out exactly as by hand: 64.4% → 59.7%.",
             "Not yet measured on more kirtans. On one other (15) it wrote a lyrics sheet — each line once — and "
             "came out far worse than the aligner: check the marked lines.",
             "Tried and left out: Music Flamingo's lines added to the aligner's instead of replacing them "
             "(85.3% of words on the six); the lyrics a minute at a time; asking for every line each time sung.",
         ],
     },
     "measured": "6 kirtans: words 84.5% → 92.8% with --flamingo; without it unchanged"},

    {"v": "3.4", "commit": "7cb5886", "date": "26 October 2026", "title": "The refrain's words after a held note",
     "stage": "held-refrain",
     "notes": {
         "The book's marks": [
             "A refrain printed with a held note in the middle and words after it — જાણી બિરદ તવ "
             "કૃપાનાથ... એ વર મુને આપજો..ટેક — keeps those words. They were taken for a pointer back to "
             "the refrain and thrown away, so \"મુને આપજો\" could never be written however often it was "
             "sung: kirtan 17 came out with \"એ વર...૧\" after every verse where the singer sings \"એ વર "
             "મુને આપજો\", and the stamper had no words, and no stamps, for \"મુને આપજો\".",
             "Dots before ટેક still point back when the word or three after them were written before — on "
             "the line itself or one before it (…પાવ…ટેક in kirtan 56) — and words not written before are "
             "sung.",
             "A verse going back into the refrain at a filler and a word (…એ વર..૧) goes back at the "
             "filler where the refrain has it just before the word: \"એ વર મુને આપજો\", not \"વર મુને "
             "આપજો\".",
             "--self-test reads made-up lines with all three.",
         ],
         "Measured": [
             "All 142 kirtans: lines 69.3% → 69.9%, words 92.1% → 92.2%, of the hand-made lines made only "
             "of the book's words 83.7% → 84.0%, 20 line for line (unchanged). Kirtan 17: 28 of its 42 "
             "lines unlike the hand-made copy → 4; 35 words → 2. Kirtans 33 and 48 better by a line; "
             "kirtan 21 one word worse (a fragment it already added wrongly now has its હો).",
             "The 31 kirtans the settings are tuned on: unchanged (75.8%, 92.9%).",
         ],
     },
     "measured": "all 142 kirtans: 69.9% of lines, 92.2% of words, 20 line for line"},

    {"v": "3.3", "commit": "fe1067c", "date": "21 October 2026", "title": "Its log, for admins only",
     "notes": [
         "The stamper shows this list to admins alone: the server sends it, with the stamper's own "
         "and the English tools', only to an admin (/api/versions, where /api/sung/versions was).",
         "Its version under the \"These lyrics are\" switch shows to admins only, too.",
     ],
     "measured": "as v3.0 — what it writes is unchanged"},

    {"v": "3.2", "commit": "9a9932b", "date": "21 October 2026", "title": "Its own version, and what each version brought",
     "notes": {
         "Versions": [
             "The tools that make the lyrics as sung — sung_lyrics.py, gu_translit.py and book_lyrics.py — "
             "carry a version of their own, and this list of what every version brought, back to the first "
             "on 16 October: each change its own note, and how the version measured.",
             "--version prints the version; --whats-new prints this list. All three tools take both, and "
             "sung_lyrics_versions.py prints it on its own.",
             "sung_lyrics.py says which version is running when it starts, and the kirtan-lyrics file it "
             "writes names the version that made it (\"madeWith\").",
             "sung_lyrics_stages.json names the version each stage went into, so a measure in the ledger "
             "and a version here can be matched up.",
         ],
         "In the stamper": [
             "The version shows under the switch that says which lyrics these are (\"These lyrics are\"), "
             "as the stamper's shows under its title; clicking it opens What's new on this list.",
             "What's new has a tab for these tools beside the stamper's own; the server hands the list "
             "over at /api/sung/versions.",
         ],
     },
     "measured": "as v3.0 — what it writes is unchanged"},

    {"v": "3.1", "date": "21 October 2026", "title": "A step of the stamper", "commit": "90ec8c8",
     "notes": {
         "For the stamper": [
             "make_sung(): the whole of it — the lyrics read, the voice separated, the song listened to, "
             "the lines laid out and the doubtful ones marked — for whoever calls. The command line runs "
             "through it too, so both make the same lyrics.",
             "The stamper's ✨ Make sung lyrics runs it on the server (/api/sung), on the same queue as "
             "auto stamping, and gets back the lyrics as sung with rough times and the lines worth a "
             "listen marked.",
             "The voice it separates is kept for 12 hours (the system's temp folder, stamper-voices), "
             "under a fingerprint of the song, so the auto stamping that follows does not separate it "
             "again.",
             "The aligner's model is let go after each song, giving its memory back until the next one.",
             "The desktop app carries sung_lyrics.py and gu_translit.py, and runs demucs from inside "
             "itself (not yet tried in a built app).",
         ],
         "Measured": [
             "Kirtan 57 end to end on the real server: the book's 20 lines became 45 sung lines, 11 of "
             "them marked, in 102 s; then 179 of its 179 words were stamped in 36 s, without separating "
             "the voice again.",
         ],
     },
     "measured": "as v3.0 — what it writes is unchanged"},

    {"v": "3.0", "date": "21 October 2026", "title": "The lines worth a listen, marked",
     "stage": "review", "commit": "dea7351",
     "notes": {
         "Review marks": [
             "Each sung line worth a listen is marked in the kirtan-lyrics file — \"review\" on the line, "
             "with why — and printed with its time.",
             "A line is marked where the tool came near to hearing it otherwise: the aligner's fit of the "
             "stretch as decoded is set against the same stretch heard sung twice, and heard not sung, "
             "and the line is marked when the other reading comes within 116 (review_doubt in the "
             "settings).",
             "Also marked: a line --second-opinion changed, and a line with a word --added-words wrote in.",
             "On 140 kirtans a quarter of the lines are marked, and 40% of the lines that came out unlike "
             "the hand-made copies are among them: 60% of the marked lines differ from the copies, against "
             "38% of all lines.",
         ],
         "In the stamper": [
             "A marked line has ⚑ Listen, which plays it from a second before to a second after, and ✓, "
             "which takes the mark off; ⚑ Review in the top bar, or R, goes to the next one.",
         ],
     },
     "measured": "all 142 kirtans: 69.3% of lines, 92.1% of words, 20 line for line (unchanged)"},

    {"v": "2.6", "date": "21 October 2026", "title": "A second opinion on where each phrase starts and ends",
     "stage": "second-opinion", "commit": "98f990f",
     "notes": [
         "--second-opinion: each sung phrase's first and last word is moved up to two words either way "
         "within its line, and every such reading is weighed over the same stretch of the song by both "
         "models — Meta's Gujarati model's likelihood (CTC, every way of placing the letters, with an "
         "allowance of 6 a letter), less half of what the aligner loses there.",
         "A reading that gains 5 or more replaces the tool's own, and each change is printed with its "
         "time, to listen to.",
         "Off unless asked: it helps where the aligner struggles and costs a little where it does well. "
         "Meta's model is a 4 GB download, once, and adds about a minute a song.",
         "Tried and left out: the Gujarati model on its own choosing where phrases start and end (86.5–92.2% "
         "of words on the 47 kirtans), and leaving out phrases it hears as not sung (it would have dropped "
         "50–350 right phrases for 3 wrong ones).",
     ],
     "measured": "47 kirtans: lines 67.4% → 67.5%, words 93.8% → 94.0% with --second-opinion; "
                 "all 142 without it unchanged (69.3%, 92.1%)"},

    {"v": "2.5", "date": "21 October 2026", "title": "Words sung where the lyrics have none",
     "stage": "added-words", "commit": "93e1608",
     "notes": [
         "--added-words: Meta's Gujarati speech model (mms-1b-all, with its Gujarati adapter) listens to "
         "the song as well, and writes in a word sung where the lyrics have none when it hears every letter "
         "of it at 0.9 or more, it is not a piece of a word nearby, and it is not the word before or after "
         "heard again. A word a letter away from a usual filler (હો, રે, બાપા…) is taken as that filler.",
         "Each word added is printed with its time, to listen to. Off unless asked.",
         "The voice separated from the music is kept in --cache-dir beside what was heard, so a second "
         "model listens without separating it again.",
         "Tried and left out (stage gujarati-tried, commit f78fb05): the Gujarati model as the listener, "
         "in place of the aligner. It hears each letter in a frame or two, and one misheard letter decides "
         "a word: on 47 kirtans 51.6% of lines and 65.5% of words, against 67.4% and 93.8%.",
     ],
     "measured": "47 kirtans: 5 words added, 3 of them in the hand-made copies (words 93.84% → 93.86%); "
                 "all 142 without it unchanged (69.3%, 92.1%)"},

    {"v": "2.4", "date": "21 October 2026", "title": "Kirtans from other books, and from Word files",
     "stage": "general", "commit": "aa901fa",
     "notes": [
         "Reads Kirtan Niyamavali's marks as well: a refrain's word cut short with the abbreviation sign "
         "(બાલપણે૦), alone on its line or after a verse, points back to the refrain; a verse's number may "
         "follow a single dot (રે.૬).",
         "Fixed: such a line was taken for a sung line, and the ૦ for the verse's number — 173 of that "
         "book's 355 pieces read differently now. Shree Harignanamrut Kavya reads exactly as before.",
         "The written lyrics may be a Word .docx of the one kirtan, as well as a text file.",
         "book_lyrics.py leaves out text set in Kautilya, the font family's Devanagari, instead of misreading "
         "it as Gujarati (front matter only, in both books).",
         "--self-test covers the new marks.",
     ],
     "measured": "all 142 kirtans: 69.3% of lines, 92.1% of words, 20 line for line (unchanged)"},

    {"v": "2.3", "date": "21 October 2026", "title": "Signs in Unicode's order; spellings only when asked",
     "stage": "tidy", "commit": "84e8f23",
     "notes": [
         "book_lyrics.py puts the nasal dot after the vowel sign it was drawn before (ઘંુ is ઘું), and writes "
         "a vowel sign drawn twice once — 3 words in Shree Harignanamrut Kavya.",
         "The words keep the book's spelling: the hand-made copies keep it 99 times in 100 (the ું ending "
         "kept 804 times, changed 12), and a table of the copies' spellings learned from half the kirtans "
         "made the other half worse (69.3% → 68.7% of lines).",
         "--spellings table.json writes chosen words another way ('none' keeps the book's); "
         "--learn-spellings makes such a table from originals and their hand-made copies.",
     ],
     "measured": "all 142 kirtans: 69.3% of lines, 92.1% of words, 20 line for line"},

    {"v": "2.2", "date": "20 October 2026", "title": "A short line joins its repeat only under half a line's time",
     "stage": "layout3", "commit": "2421098",
     "notes": [
         "A short line sung twice running shares a line only when each time is under half a line's usual "
         "time (short 0.5 in the settings): at 0.7 it cost lines elsewhere — 69.1% on all 142, against "
         "69.3%.",
         "Every stage measured again on all 142 kirtans that have a recording and hand-made sung lyrics — "
         "the measure the best stage is chosen by from here on.",
         "Tuning tried and kept aside (--costs tuned3-r1): tuned on every other kirtan through the book, "
         "those rose from 72.3% to 73.2% of lines while the rest fell from 65.8% to 64.4% — 69.1% on all "
         "142. With tuned-r1 and tuned2-r1 before it, three runs say the same: past this point the settings "
         "trade one kirtan for another.",
     ],
     "measured": "all 142 kirtans: 69.3% of lines (84% of the hand-made lines made only of the book's "
                 "words), 92.1% of words, 20 line for line"},

    {"v": "2.1", "date": "20 October 2026", "title": "A short line sung twice is one line; every stage kept",
     "stage": "layout2", "commit": "d74542b",
     "notes": {
         "The lines": [
             "A short line sung twice running (each time under 0.7 of a line's usual time) goes on one line, "
             "as the hand-made sung lyrics write it.",
             "A line's last words sung again straight after its end have a cost of their own (tail 80), "
             "instead of a repeat and an entry.",
             "The GPU's memory is given back after each song.",
         ],
         "Going back to a stage": [
             "sung_lyrics_stages.json: every stage — its commit, its settings and how it measured — so that "
             "any of them can be gone back to.",
             "--costs NAME decodes with a stored stage's settings; --costs file.json with those in a file.",
             "Tuning tried and kept aside: tuned-r1 (on the 31 kirtans 77.1% of lines and 93.7% of words, "
             "but 67.9% and 92.1% on all 142) and tuned2-r1 (tuned on 37 other kirtans; 73.5% and 92.8% on "
             "the 31).",
             "The measure now lays each kirtan out both ways — halves of lines on lines of their own, or "
             "not — and counts the nearer, as choosing --split-at-commas would; every stage was measured "
             "again.",
         ],
     },
     "measured": "31 kirtans: 77.9% of lines, 92.9% of words; all 142: 69.1%, 92.1%, 20 line for line"},

    {"v": "2.0", "date": "20 October 2026", "title": "The book's own marks, and lines laid out as made by hand",
     "stage": "marks", "commit": "df4cc66",
     "notes": {
         "Reading the book": [
             "Reads the lyrics as the book prints them: the refrain runs through the line marked ટેક (else "
             "the first two lines, or --refrain N), and a verse's cue goes back to the refrain — …૩, …સ્વા, "
             "and …મુને…૧, which names the refrain's word to go on from.",
             "A verse that runs on into the refrain (…વદત તમને……) goes on from those words.",
             "(૨) and ॥૨॥ are not sung, nor is a verse's number alone on its line.",
             "Dots inside a line are a held note, and the words after them are sung (એ… માત તારી).",
             "Fixed: some lines lost their words to a misread cue.",
         ],
         "Laying out the lines": [
             "The verse's number at the end of its last line, each time it is sung (…૧).",
             "A few words of the refrain on the verse's line, when the verse runs on into it.",
             "A line started again part-way stays on one line, unless the singer stopped at its comma.",
             "--split-at-commas, for kirtans written with each half of a line on a line of its own.",
         ],
         "Also": [
             "--english pairs the transliteration through the same marks.",
             "--fillers (off) listens for the words singers add — હો, રે, બાપા…",
             "The jump costs tuned on Shree Harignanamrut Kavya are the defaults; taking up a line just "
             "after one of its commas costs 30 where any other entry costs 100, as singers start again "
             "there.",
             "book_lyrics.py, new: a kirtan book set in the old Gujarati fonts (Gopika Two and its family) "
             "back into Unicode text — its kirtans listed (--list), one to the screen (--kirtan N), or every "
             "one a file (--out).",
             "--self-test checks the reader as well as the decoder.",
         ],
     },
     "measured": "31 kirtans: 74.8% of lines, 92.7% of words; all 142: 69.3% of lines (from 45.9%), "
                 "92.0% of words, 20 line for line"},

    {"v": "1.0", "date": "16 October 2026", "title": "The lyrics as sung, from the lyrics as written",
     "stage": "first", "commit": "63e4c9c",
     "notes": {
         "sung_lyrics.py": [
             "Listens to a kirtan and writes its lyrics in the order they are sung — the refrain after every "
             "verse, a line sung twice, part of a line sung on its own — from the written lyrics, which hold "
             "each line once.",
             "How: Meta's MMS aligner (the one auto stamping uses) says, every 20 ms, how likely each letter "
             "is. The written lines are laid out as one path through their letters, with a copy of the "
             "refrain after every line to step out into and come back from, and jumps back, on, and "
             "part-way into a line, each at a cost; the best path through the recording is the order the "
             "lines were sung in.",
             "The voice is separated from the music first (demucs); --no-separate skips it.",
             "Writes <song>_sung.txt (the Gujarati, a sung line a line), <song>_sung_en.txt (its "
             "transliteration — the one given, word for word, else one it makes) and <song>_sung.json "
             "(both, in the kirtan-lyrics format, with when each word is sung, for the stamper).",
             "Prints which written lines were repeated, and which sung lines are worth a listen.",
             "--english gives the transliteration; --refrain N says how many written lines the refrain is "
             "(2 unless told); --out-dir says where to write; --cache-dir keeps what the aligner heard, to "
             "run again without listening.",
             "--self-test checks the decoder on a made-up song, with numpy alone.",
         ],
         "gu_translit.py": [
             "Writes Gujarati in English letters the way the transliterations here do — ā, ṭ ḍ ṇ, l̥, sh, "
             "chh, ṛu, Shree — keeping the a inside a word and dropping it at the end and before the "
             "endings nā, nī, no and ne.",
             "learn collects the words already transliterated, which it then writes exactly as they were; "
             "check measures it against them.",
             "--long-vowels and --split-endings choose between the ways the kirtans here are written. From "
             "the rules alone it writes 89%, 88% and 76% of three kirtans' words exactly as written.",
         ],
     },
     "measured": "six kirtans made by hand (237 sung lines): 223 lines and 1,058 of 1,091 words as made by "
                 "hand, two kirtans line for line; all 142 (measured later): 45.9% of lines, 86.2% of words, "
                 "13 line for line"},
]


def current():
    """The newest version: {"v", "date", "title", ...}."""
    return VERSIONS[0]


def label():
    """How the tools name themselves: "sung lyrics v3.2 (21 October 2026)"."""
    return f"sung lyrics v{VERSIONS[0]['v']} ({VERSIONS[0]['date']})"


def whats_new(width=78):
    """Every version, newest first, with each change it brought — for a terminal."""
    out, wrap = [], lambda s, lead: textwrap.fill(s, width, initial_indent=lead,
                                                  subsequent_indent=" " * len(lead))
    for k, ver in enumerate(VERSIONS):
        head = f"v{ver['v']}  {ver['date']}" + ("  — this version" if k == 0 else "")
        out += [head, wrap(ver["title"], "  ")]
        groups = ver["notes"].items() if isinstance(ver["notes"], dict) else [("", ver["notes"])]
        for name, notes in groups:
            if name:
                out.append("  " + name)
            out += [wrap(n, "    - " if name else "  - ") for n in notes]
        if ver.get("measured"):
            out.append(wrap("measured: " + ver["measured"], "  "))
        ref = ", ".join(x for x in (ver.get("stage") and "stage " + ver["stage"],
                                    ver.get("commit") and "commit " + ver["commit"]) if x)
        if ref:
            out.append("  " + ref)
        out.append("")
    return "\n".join(out)


def cli(argv):
    """--version or --whats-new, for any of the three tools: True when it was one of them."""
    if argv[:1] == ["--version"]:
        print(label())
        return True
    if argv[:1] == ["--whats-new"]:
        print(whats_new())
        return True
    return False


if __name__ == "__main__":
    args = sys.argv[1:]
    if args[:1] == ["--json"]:
        print(json.dumps({"versions": VERSIONS}, ensure_ascii=False, indent=1))
    elif not cli(args):
        print(whats_new())
