#!/usr/bin/env python3
"""
english_lyrics_versions.py — the English-lyrics tools' versions, and what each brought.

The English of the lyrics as sung (english_lyrics.py) carries a version of its
own, as the stamper and the sung-lyrics tools carry theirs. This list is the
one source: the tool's --version and --whats-new read it, the files it fills
name the version that made them, and the server hands it to admins alone
(/api/versions), for What's new.

Newest first. With every change to the tool, small or large, add an entry at
the top: a small change takes the next minor number (v1.0 → v1.1), a large one
the next major (v2.0). Every change is a note of its own, in plain words,
grouped under a heading when there are several kinds; "measured" says how the
version did against English written by hand (english_lyrics_stages.json has
every stage's measure), "stage" its name there, "commit" where it can be
checked out (the newest has none until it is committed: the next entry fills
it in).

    python3 english_lyrics_versions.py              # what's new, every version
    python3 english_lyrics_versions.py --version    # this version
    python3 english_lyrics_versions.py --json       # the list, as the server sends it
"""

import json
import sys
import textwrap

VERSIONS = [
    {"v": "1.1", "date": "21 October 2026", "title": "In the stamper",
     "notes": {
         "For the stamper": [
             "fill_kirtan(): the lyrics as sung that the stamper's Make sung lyrics makes get their English "
             "here — the book's English, where it was given, word for word; every other word from the words "
             "file and the rules — line and word, with the words to check marked for review.",
             "english_for(): the English of Gujarati lines, for the stamper's ✨ Make English from the "
             "Gujarati — every English line already there kept where it fits its line — with the review marks it "
             "brings, how many words it wrote, and its version.",
             "review_marks(): the marks, line by line — each word to check on the first line it is on, and a "
             "line whose given English would not lie over its words, said so.",
         ],
     },
     "measured": "as v1.0 — the English it writes is unchanged"},

    {"v": "1.0", "date": "21 October 2026", "title": "The English of the lyrics as sung", "stage": "first",
     "commit": "597e364",
     "notes": {
         "What it does": [
             "english_lyrics.py writes the English — Gujarati in English letters — of the lyrics as sung: every "
             "sung line its line of English, every Gujarati word its English, nothing added or left out.",
             "It takes the lyrics as sung as text (one sung line a line), as the .json sung_lyrics.py writes, or "
             "as a stamper project; a .json gets its English filled in, line and word, and names the version "
             "that wrote it (\"englishWith\").",
             "The verse numbers and the punctuation are carried across (…૧ → …1, ॥ → .).",
             "A system of its own: it imports nothing of the sung-lyrics tools and they import nothing of it; "
             "gu_translit.py, which the sung-lyrics step uses, is left as it was.",
         ],
         "English already made is used": [
             "--given: an English already made for these very lines is used as it is — its spelling, its "
             "capitals — and a word of it whose letters do not fit its Gujarati is reported (avṭāḍi for અવતારી), "
             "never changed.",
             "A given line that cannot be laid over its words is said, and written by the rules instead.",
             "--book and --book-english: the book's English, for the book's lines the lyrics as sung were made "
             "from; every sung word takes the book's English for it, a name's capital too (Ghanashyām).",
             "--as-010 writes a given or book English that uses other letters (ṣh, ṛu, ḷ, ī, ū) in kirtan 010's.",
             "english_lyrics_words.json: the words already written in kirtan 010's way — 73, from kirtan 010 — "
             "used before the rules. learn makes such a list from any English written by hand, leaving out a word "
             "whose letters do not fit (maramāḍi for મરમાળી); --as-010 converts another hand's letters first.",
         ],
         "The rules, as kirtan 010 is written": [
             "ā for the long a; i and u for both lengths of i and u; ṭ ṭh ḍ ḍh ṇ; l̥ for ળ; sh for શ and ષ; ch "
             "and chh; ru for ૃ (Krupā); sw for સ્વ; ksh for ક્ષ; gn for જ્ઞ; Shree for શ્રી.",
             "The nasal dot as m before p, ph, b, bh and m, as n before the other consonants, and unwritten "
             "before a vowel and at the end of a word (kāi, mā); the visarga unwritten inside a word (dukhaḍā).",
             "The a a consonant carries is dropped at the end of a word (avtār) — but kept after a cluster "
             "(manushya, mukta) and in a word of one letter (ja).",
             "Inside a word the a is dropped between two single consonants that each have a vowel said on their "
             "far side (avtār, sarkhā, bal̥vant, ghanshyām) — never in the first syllable, after a nasal or "
             "before a cluster, never before -ḍā, -vā, -nār (sukhaḍā, tāravā, pāmanār), and never where its "
             "going would join a consonant to an r or a y (aparampār, samaye).",
             "-kāri and -nidhi after a hyphen (sukh-kāri, guṇ-nidhi). The endings ne and mā written apart after "
             "a word that ends in a vowel (kari ne, jano ne, murti mā), but not after -vā (banavāne) nor in a "
             "word like mune or tamane; every other ending joined, as the Gujarati is written (avtārnā).",
             "Each line starts with a capital, except a line whose English was given.",
         ],
         "Words to check": [
             "Every word the rules are not sure of — an a inside it left out, a letter written more than one "
             "way — is listed once, with every line it is on.",
             "Given the .json, the first line each such word is on is marked for review (\"English: …\"), "
             "beside the sung step's own marks, so the stamper's ⚑ Review comes to it.",
             "On the three kirtans with English made by hand, about one word in ten is listed, and 16 of the 25 "
             "words that come out unlike the hand-made English are among them.",
         ],
         "Measuring": [
             "check measures it against English made by hand: words and lines exactly as written; --folded sets "
             "aside the marks and where the endings go, for English written another way.",
             "--self-test checks the rules on words whose English is known; tests/english-lyrics.test.js checks "
             "the tool itself (22 checks).",
         ],
     },
     "measured": "rules alone, against English made by hand — kirtan 010 (written this way): 97.7% of words, 30 "
                 "of 32 lines (gu_translit.py, before it: 89.3%, 21); 063 and Jay Divya Murti, written another "
                 "way, marks aside: 92.9% and 95.0% of words (before: 90.5%, 91.6%). The rules were shaped on "
                 "these three; the measure that counts comes with more English made by hand"},
]


def current():
    """The newest version: {"v", "date", "title", ...}."""
    return VERSIONS[0]


def label():
    """How the tool names itself: "english lyrics v1.0 (21 October 2026)"."""
    return f"english lyrics v{VERSIONS[0]['v']} ({VERSIONS[0]['date']})"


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
        if ver.get("measured"):
            out.append(wrap("measured: " + ver["measured"], "  "))
        ref = ", ".join(x for x in (ver.get("stage") and "stage " + ver["stage"],
                                    ver.get("commit") and "commit " + ver["commit"]) if x)
        if ref:
            out.append("  " + ref)
        out.append("")
    return "\n".join(out)


def cli(argv):
    """--version or --whats-new: True when it was one of them."""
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
