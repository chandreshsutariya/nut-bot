#!/usr/bin/env python3
"""
english_lyrics.py — the English of the lyrics as sung: Gujarati in English letters.

The lyrics as sung come in (sung_lyrics.py writes them, or they are made by
hand), one sung line a line; their English comes out the same way. Every line
gets its line of English and every Gujarati word its English — nothing added,
nothing left out — with the verse numbers and the punctuation carried across
(…૧ → …1). Each word is spelt from its own Gujarati letters, so the English
says exactly what the lyrics say.

Where an English is given, it is used: --given for these very lines (made by
hand), --book-english for the book's lines the lyrics as sung were made from
(every word as the book's English writes it), the words file for words already
written in other kirtans. A given word whose letters do not fit its Gujarati
is listed, not changed. Only what is given nowhere is written by the rules,
the way kirtan 010 (Vhala Vinanti Suni Amari) is written:

    ā for the long a; i and u for both lengths of i and u; ṭ ṭh ḍ ḍh ṇ for the
    retroflex letters; l̥ for ળ; sh for શ and ષ; ch and chh; ru for ૃ; sw for
    સ્વ; Shree for શ્રી; the nasal dot as m before p ph b bh m, as n before
    the other consonants, unwritten at the end of a word; the a a consonant
    carries dropped at the end of a word, and inside it where it is not said
    (avtār, sarkhā), but kept before -ḍā, -vā, -nār (sukhaḍā, tāravā,
    pāmanār); -kāri and -nidhi after a hyphen (sukh-kāri, guṇ-nidhi); an
    ending (ne, mā, nā, thi…) after a word that ends in a vowel written as a
    word of its own (kari ne, murti mā), joined to one that ends in a
    consonant (avtārnā).

Every word the rules are not sure of — an a inside it that may or may not be
said, an ending, a letter written more than one way — is listed with its line,
to be checked. Given the lyrics as sung as a .json, those lines are marked for
review in it ("review", which the stamper shows), and the English is filled
in, line and word.

    python3 english_lyrics.py song_sung.txt                   # → song_sung_en.txt
    python3 english_lyrics.py song_sung.json                  # its English, line and word, filled in
    python3 english_lyrics.py song_sung.txt --given made.txt  # an English made already: used, and checked
    python3 english_lyrics.py song_sung.txt --book book.txt --book-english book_en.txt [--as-010]
    python3 english_lyrics.py learn words.json KIRTAN...      # the words already written, for --words
    python3 english_lyrics.py check KIRTAN...                 # how near it comes to them
    python3 english_lyrics.py --self-test                     # the rules, on words whose English is known
    python3 english_lyrics.py --version | --whats-new

A KIRTAN pairs Gujarati lines with their English: a kirtan-lyrics .json, a
stamper project (.json with lyrics and english), a pair of text files given as
GUJARATI.txt=ENGLISH.txt, or a folder of .json files.

A system of its own: it imports nothing of the sung-lyrics tools and they
import nothing of it. Its versions are english_lyrics_versions.py, its
measures english_lyrics_stages.json, the words it knows english_lyrics_words.json.
"""

import argparse
import json
import re
import sys
import unicodedata
from collections import Counter, defaultdict
from pathlib import Path

HERE = Path(__file__).resolve().parent
WORDS = HERE / "english_lyrics_words.json"

# --------------------------------------------------------------- the letters

VOWELS = {                     # standing alone
    "અ": "a", "આ": "ā", "ઇ": "i", "ઈ": "i", "ઉ": "u", "ઊ": "u", "ઋ": "ru",
    "એ": "e", "ઐ": "ai", "ઓ": "o", "ઔ": "au", "ઍ": "e", "ઑ": "o",
}
SIGNS = {                      # the vowel a consonant takes
    "ા": "ā", "િ": "i", "ી": "i", "ુ": "u", "ૂ": "u", "ૃ": "ru", "ૄ": "ru",
    "ે": "e", "ૈ": "ai", "ો": "o", "ૌ": "au", "ૅ": "e", "ૉ": "o",
}
CONS = {
    "ક": "k", "ખ": "kh", "ગ": "g", "ઘ": "gh", "ઙ": "n",
    "ચ": "ch", "છ": "chh", "જ": "j", "ઝ": "jh", "ઞ": "n",
    "ટ": "ṭ", "ઠ": "ṭh", "ડ": "ḍ", "ઢ": "ḍh", "ણ": "ṇ",
    "ત": "t", "થ": "th", "દ": "d", "ધ": "dh", "ન": "n",
    "પ": "p", "ફ": "ph", "બ": "b", "ભ": "bh", "મ": "m",
    "ય": "y", "ર": "r", "લ": "l", "વ": "v", "શ": "sh", "ષ": "sh",
    "સ": "s", "હ": "h", "ળ": "l̥",
}
VIRAMA, ANUSVARA, CANDRA, VISARGA, NUKTA = "્", "ં", "ઁ", "ઃ", "઼"
LABIAL = set("પફબભમ")
GU = re.compile(r"[઀-૿]")
DIGITS = {chr(0x0AE6 + i): str(i) for i in range(10)}
# letters written more than one way in the kirtans' English: the rules choose,
# and say so
RARE = {"ઙ", "ઞ", "ઋ", "ૃ", "ૄ", "ઍ", "ઑ", "ૅ", "ૉ", CANDRA, NUKTA}

# Whole words written by convention rather than by their letters
FIXED = {"શ્રી": "Shree", "શ્રીજી": "Shreeji", "તમને": "tamane", "અમને": "amane"}
SHREE = "શ્રી"

# The a before these is said, whatever the word around it: sukhaḍā, tāravā, pāmanār
KEEP_BEFORE = ("ડા", "ડી", "ડું", "ડો", "ડાં", "ડીઓ", "વા", "વી", "વું", "વો", "વાં", "વાને", "વાનું", "વાની",
               "વાના", "નાર", "નારા", "નારી", "નારો")
# The endings written as words of their own after a word that ends in a vowel
# (kari ne, jano ne, murti mā), as the kirtans write them; every other ending
# stays joined, as the Gujarati is written (avtārnā, sharaṇāgatnā).
SPLIT_ENDINGS = ("ને", "માં")
# Words that end like that but are not a word and an ending
NOT_ENDING = {"મને", "તને", "મુને", "તેને", "એને", "જેને", "કોને", "સૌને", "આને", "તમને", "અમને"}
# compounds whose second part comes after a hyphen
HYPHEN_AFTER = ("કારી", "નિધિ")


def _units(word):
    """The word as syllables: [consonants, vowel or None for the a they
    carry or '' when written dead, nasal, visarga]; a standing vowel is a
    syllable with no consonants."""
    units, i, n = [], 0, len(word)
    while i < n:
        ch = word[i]
        if ch in VOWELS:
            units.append([[], VOWELS[ch], False, False])
            i += 1
        elif ch in CONS:
            cl = [ch]
            i += 1
            while i < n and word[i] == NUKTA:
                i += 1
            while i + 1 < n and word[i] == VIRAMA and word[i + 1] in CONS:
                cl.append(word[i + 1])
                i += 2
                while i < n and word[i] == NUKTA:
                    i += 1
            vowel = None
            if i < n and word[i] in SIGNS:
                vowel = SIGNS[word[i]]
                i += 1
            elif i < n and word[i] == VIRAMA:
                vowel = ""
                i += 1
            units.append([cl, vowel, False, False])
        elif ch in (ANUSVARA, CANDRA):
            if units:
                units[-1][2] = True
            i += 1
        elif ch == VISARGA:
            if units:
                units[-1][3] = True
            i += 1
        else:
            i += 1
    return units


def _cluster(cl):
    out = ""
    for k, c in enumerate(cl):
        if c == "વ" and k and cl[k - 1] == "સ":     # સ્વ is sw: Swāmi
            out += "w"
        elif c == "ક" and k + 1 < len(cl) and cl[k + 1] == "ષ":
            out += "k"                               # ક્ષ is ksh
        elif c == "જ" and k + 1 < len(cl) and cl[k + 1] == "ઞ":
            out += "g"                               # જ્ઞ is gn: gnān
        elif c == "ઞ" and k and cl[k - 1] == "જ":
            out += "n"
        else:
            out += CONS[c]
    return out


def _spell(word, doubts):
    """A word with no ending or compound to see to: its letters, and the a it
    carries where it is said. Adds to doubts what it is not sure of."""
    units = _units(word)
    if not units:
        return ""
    n = len(units)
    v = [u[1] for u in units]
    # the end of the word: the a goes, except after a cluster (manushya) and
    # in a word of one letter (ja)
    if v[-1] is None:
        v[-1] = "a" if (len(units[-1][0]) > 1 or n == 1) else ""
    # Inside: an a between two single consonants, each with a vowel said on
    # its far side, is not said (a·va·tār → avtār, sa·ra·khā → sarkhā) —
    # looking from the end, never in the first syllable, never before a
    # cluster or after a nasal, never before -ḍā, -vā, -nār, and never where
    # its going would join a consonant to an r or a y (aparampār, samaye).
    for k in range(n - 2, 0, -1):
        if v[k] is not None:
            continue
        cl, nasal, vis = units[k][0], units[k][2], units[k][3]
        left_ok = v[k - 1] != "" and not units[k - 1][2] and not units[k - 1][3]
        right = units[k + 1]
        right_ok = len(right[0]) == 1 and v[k + 1] != ""
        rest = word[_offset(word, k + 1):]
        # before a consonant and y, r or v the a goes too (ghan·shyām)
        glide = len(right[0]) == 2 and right[0][1] in "યરવ" and v[k + 1] != ""
        joins = right[0][0] in "રય" if right[0] else False
        if len(cl) == 1 and not nasal and not vis and left_ok and (right_ok or glide) and not joins:
            if rest in KEEP_BEFORE:
                v[k] = "a"
            else:
                v[k] = ""
                doubts.append("the a after its " + CONS[cl[0]] + " left out")
        else:
            v[k] = "a"
    out = ""
    for k, (cl, _, nasal, vis) in enumerate(units):
        out += _cluster(cl) + ("a" if v[k] is None else v[k])
        if nasal and k + 1 < n and units[k + 1][0]:
            # before a consonant; before a vowel, or at the end, it is not written (kāi, mā)
            out += "m" if units[k + 1][0][0] in LABIAL else "n"
        if vis:
            out += "" if k + 1 < n else "h"       # dukh, but namah
    if any(c in RARE for c in word):
        doubts.append("a letter written more than one way")
    return out


def _offset(word, unit):
    """Where in the word its unit-th syllable starts."""
    i, k, n = 0, 0, len(word)
    while i < n and k < unit:
        ch = word[i]
        if ch in VOWELS:
            i += 1
        elif ch in CONS:
            i += 1
            while i < n and word[i] == NUKTA:
                i += 1
            while i + 1 < n and word[i] == VIRAMA and word[i + 1] in CONS:
                i += 2
            if i < n and (word[i] in SIGNS or word[i] == VIRAMA):
                i += 1
        else:
            i += 1
            continue
        while i < n and word[i] in (ANUSVARA, CANDRA, VISARGA, NUKTA):
            i += 1
        k += 1
    return i


def _ends_in_vowel(word):
    """Whether the word, said, ends in a vowel: a vowel sign or a standing
    vowel last, or a cluster carrying its a (manushya)."""
    units = _units(word)
    if not units:
        return False
    last = units[-1]
    return last[1] not in (None, "") or (last[1] is None and (len(last[0]) > 1 or len(units) == 1))


def rules(word, doubts=None):
    """One Gujarati word (no punctuation) in English letters, by the rules."""
    doubts = [] if doubts is None else doubts
    if word in FIXED:
        return FIXED[word]
    if SHREE in word and word != SHREE:
        a, b = word.split(SHREE, 1)
        head = rules(a, doubts) if a else ""
        return head + ("shree" if head else "Shree") + (rules(b, doubts) if b else "")
    for tail in HYPHEN_AFTER:
        if word.endswith(tail) and len(_units(word[:-len(tail)])) >= 1 and word != tail:
            return rules(word[:-len(tail)], doubts) + "-" + _spell(tail, [])
    if word not in NOT_ENDING:
        for e in SPLIT_ENDINGS:
            stem = word[:-len(e)]
            # not after -vā: banavāne is one word (to make)
            if word.endswith(e) and len(_units(stem)) >= 2 and _ends_in_vowel(stem) and not stem.endswith("વા"):
                return rules(stem, doubts) + " " + _spell(e, [])
    return _spell(word, doubts)


# --------------------------------------------------------------- words given

def _key(word):
    """A word with its punctuation taken off, for looking it up."""
    return "".join(ch for ch in word if GU.match(ch))


def _fold(s):
    """Letters only, accents and length aside: for telling words apart."""
    s = unicodedata.normalize("NFD", s.lower().replace("l̥", "l"))
    return re.sub(r"[^a-z]", "", s)


def _sim(a, b):
    a, b = _fold(a), _fold(b)
    if not a or not b:
        return 0.0
    d = list(range(len(b) + 1))
    for i in range(1, len(a) + 1):
        p, d[0] = d[0], i
        for j in range(1, len(b) + 1):
            p, d[j] = d[j], min(d[j] + 1, d[j - 1] + 1, p + (a[i - 1] != b[j - 1]))
    return 1 - d[len(b)] / max(len(a), len(b))


# the consonants as the English writes them, longest first
_CONS_EN = sorted({"kh", "gh", "chh", "ch", "jh", "ṭh", "ḍh", "th", "dh", "ph", "bh", "sh", "l̥", "k", "g", "j",
                   "ṭ", "ḍ", "ṇ", "t", "d", "n", "p", "b", "m", "y", "r", "l", "v", "w", "s", "h", "f", "z"},
                  key=len, reverse=True)
_SAME = {"w": "v", "f": "ph", "z": "j", "ṅ": "n", "ñ": "n", "ṛ": "r"}


def _skeleton(en):
    """The consonants of an English word, in order: what must agree with the
    Gujarati, whatever is made of the vowels."""
    s = unicodedata.normalize("NFC", en.lower())
    s = s.replace("ṛ", "r").replace("ṅ", "n").replace("ñ", "n")
    out, i = [], 0
    while i < len(s):
        for c in _CONS_EN:
            if s.startswith(c, i):
                out.append(_SAME.get(c, c))
                i += len(c)
                break
        else:
            i += 1
    return out


def fits(gu, en):
    """Whether a given English word writes this Gujarati word: the same
    consonants, in the same order (the vowels and their length are style)."""
    if not GU.search(gu):
        return True
    want = _skeleton(rules(_key(gu)))
    got = _skeleton(re.sub(r"[^\w̥̃\-]", "", en))
    return want == got


def pair_words(gu_line, en_line):
    """The Gujarati words of a line with the English that writes each one — a
    word, or two or three when one Gujarati word is written as more (કરીને →
    kari ne). None when the line's English cannot be laid over its words."""
    gw = [w for w in gu_line.split() if GU.search(w)]
    ew = en_line.split()
    if not gw:
        return []
    if not ew:
        return None
    G, E = len(gw), len(ew)
    guess = [rules(_key(w)) for w in gw]
    NEG = -1e9
    best = [[NEG] * (E + 1) for _ in range(G + 1)]
    back = [[None] * (E + 1) for _ in range(G + 1)]
    best[0][0] = 0
    for i in range(G):
        for j in range(E):
            if best[i][j] == NEG:
                continue
            for take in (1, 2, 3):
                if j + take > E:
                    break
                s = best[i][j] + _sim(guess[i], "".join(ew[j:j + take])) - 0.15 * (take - 1)
                if s > best[i + 1][j + take]:
                    best[i + 1][j + take], back[i + 1][j + take] = s, (i, j, take)
    if best[G][E] == NEG or best[G][E] < 0.4 * G:
        return None
    out, i, j = [], G, E
    while i:
        pi, pj, take = back[i][j]
        out.append((gw[pi], " ".join(ew[pj:pj + take])))
        i, j = pi, pj
    out.reverse()
    return out


def _bare(en):
    """An English word with the punctuation round it taken off (the Gujarati
    word's own is put back)."""
    return re.sub(r"^[^\w]+|[^\w̥̃]+$", "", en)


def _letters(text):
    """The letters of an English word, its punctuation and verse number aside."""
    return _bare(re.sub(r"[0-9.…,;:!?|]+", " ", text)).strip()


def _word_key(gu):
    """A Gujarati word's letters, its punctuation and verse number aside."""
    return re.sub(r"[૦-૯]", "", _key(gu))


class Words:
    """Gujarati words and how they have been written in English."""

    def __init__(self, entries=None):
        self.words = entries or {}

    @classmethod
    def load(cls, path):
        d = json.loads(Path(path).read_text(encoding="utf-8"))
        d = d.get("words", d)
        return cls({k: v["en"] if isinstance(v, dict) else v for k, v in d.items()})

    def get(self, word):
        return self.words.get(_key(word))


def as_010(en):
    """English written with other letters, in kirtan 010's: sh for ṣh, ru for
    ṛu, l̥ for ḷ, i and u for ī and ū, no nasal mark. Where the a is said and
    where an ending goes stay as they were written."""
    s = unicodedata.normalize("NFC", en)
    for a, b in (("ṣh", "sh"), ("Ṣh", "Sh"), ("ṣ", "sh"), ("ṛu", "ru"), ("Ṛu", "Ru"), ("ṛ", "r"), ("ḷ", "l̥"),
                 ("Ḷ", "L̥"), ("ī", "i"), ("Ī", "I"), ("ū", "u"), ("Ū", "U")):
        s = s.replace(a, b)
    return unicodedata.normalize("NFC", unicodedata.normalize("NFD", s).replace("\u0303", ""))


def learn(pairs, letters=None):
    """Every Gujarati word with how it has been written, the most common way
    first; only words written in a way their letters bear out. A capital that
    only ever starts a line is the line's, not the word's; one written inside
    a line (Ghanashyām) is the word's. letters: a function writing each
    English word in the letters wanted (as_010)."""
    seen, inside = defaultdict(Counter), defaultdict(Counter)
    for g, e in pairs:
        for j, (gw, ew) in enumerate(pair_words(g, e) or []):
            k, tr = _word_key(gw), _letters(letters(ew) if letters else ew)
            if k and tr and fits(gw, tr):
                seen[k][tr.lower()] += 1
                if j:
                    inside[k][tr] += 1
    out = {}
    for k, c in seen.items():
        low = c.most_common(1)[0][0]
        cased = [t for t, _ in inside[k].most_common() if t.lower() == low]
        out[k] = {"en": cased[0] if cased else low, "n": sum(c.values()),
                  "other": [t for t, _ in c.most_common()[1:4]]}
    return out


# ------------------------------------------------------------ the lyrics' English

def _with_punct(gu, en):
    """The English, with the Gujarati word's punctuation and numbers round it."""
    lead = re.match(r"^[^઀-૥૰-૿]*", gu).group(0)
    tail = re.search(r"[^઀-૥૰-૿]*$", gu).group(0)
    conv = lambda s: "".join(DIGITS.get(c, c) for c in s).replace("॥", ".").replace("।", ".")
    return conv(lead) + en + conv(tail)


def english_word(gu, given=None, book=None, words=None):
    """One Gujarati word's English: (english, where it came from, doubts)."""
    if not GU.search(re.sub(r"[૦-૯]", "", gu)):
        return "".join(DIGITS.get(c, c) for c in gu).replace("॥", ".").replace("।", "."), "number", []
    k = _key(gu)
    k_letters = re.sub(r"[૦-૯]", "", k)
    for src, en in (("given", given), ("book", book.get(k_letters) if book else None),
                    ("words", words.get(k_letters) if words else None)):
        if en:
            en = _bare(en) if src != "given" else en
            doubts = [] if fits(k_letters, _bare(en)) else ["its letters say " + rules(k_letters)]
            return (_with_punct(gu, en) if src != "given" else en), src, doubts
    doubts = []
    return _with_punct(gu, rules(k_letters, doubts)), "rules", doubts


def english_line(gu_line, given_line=None, book=None, words=None):
    """A sung line's English, word for word: (line, [(gu, en, from, doubts)])."""
    gw = gu_line.split()
    given = {}
    if given_line is not None and given_line.strip():
        pairs = pair_words(gu_line, given_line)
        if pairs:
            it = iter(pairs)
            nxt = next(it, None)
            for idx, w in enumerate(gw):
                if nxt and GU.search(w) and nxt[0] == w:
                    given[idx] = nxt[1]
                    nxt = next(it, None)
    out = []
    for idx, w in enumerate(gw):
        en, src, doubts = english_word(w, given.get(idx), book, words)
        out.append((w, en, src, doubts))
    words_en = [e for _, e, _, _ in out]
    # a line starts with a capital, as the lines here do — unless its English
    # was given, which is used as it is
    for i, e in enumerate(words_en):
        m = re.search(r"[^\W\d_]", e)
        if m:
            if out[i][2] != "given":
                words_en[i] = e[:m.start()] + e[m.start()].upper() + e[m.start() + 1:]
                out[i] = (out[i][0], words_en[i], out[i][2], out[i][3])
            break
    return " ".join(words_en), out


def make_english(lines, given=None, book=None, book_english=None, words=None):
    """The English of the lyrics as sung, line for line. lines: the sung
    Gujarati lines; given: an English for those very lines; book and
    book_english: the book's lines and their English, as lists. Returns
    {"lines": [English], "words": [[(gu, en, from, doubts)]], "doubts":
    [(lines, gu, en, why)] — each word to check once, with every line it is
    on — "unpaired": [line numbers whose given English would not lie over
    their words]}."""
    book_words = None
    if book and book_english:
        book_words = Words({k: v["en"] for k, v in learn(zip(book, book_english)).items()})
    if words is None and WORDS.exists():
        words = Words.load(WORDS)
    out_lines, out_words, unpaired = [], [], []
    doubts = {}                        # (word, its English) → [lines, why]
    for n, gl in enumerate(lines):
        gline = given[n] if given and n < len(given) else None
        if gline and gline.strip() and not pair_words(gl, gline):
            unpaired.append(n + 1)
            gline = None
        en, ws = english_line(gl, gline, book_words, words)
        out_lines.append(en)
        out_words.append(ws)
        for g, e, src, why in ws:
            if why:
                key = (_word_key(g), _letters(e).lower())
                doubts.setdefault(key, [[], "; ".join(why) + ("" if src == "rules" else " (" + src + ")"), g, e])
                if n + 1 not in doubts[key][0]:
                    doubts[key][0].append(n + 1)
    return {"lines": out_lines, "words": out_words, "unpaired": unpaired,
            "doubts": [(ls, g, e, why) for ls, why, g, e in doubts.values()]}


# ------------------------------------------------------------ reading and writing

def read_lines(path):
    """The Gujarati lines of a text file, a kirtan-lyrics .json, or a stamper
    project; and the .json itself when it is one."""
    p = Path(path)
    text = p.read_text(encoding="utf-8")
    if p.suffix.lower() == ".json":
        d = json.loads(text)
        if isinstance(d.get("lines"), list):
            return [l.get("gujarati", "") for l in d["lines"]], d
        if isinstance(d.get("lyrics"), str):
            return d["lyrics"].split("\n"), d
        raise ValueError(f"{path}: neither a kirtan-lyrics file nor a stamper project")
    return text.splitlines(), None


def read_pairs(path):
    """(Gujarati line, English line) pairs: a kirtan .json, a stamper project,
    GUJARATI.txt=ENGLISH.txt, or every .json in a folder."""
    if "=" in str(path) and not Path(path).exists():
        g, e = str(path).split("=", 1)
        gl = Path(g).read_text(encoding="utf-8").splitlines()
        el = Path(e).read_text(encoding="utf-8").splitlines()
        return [(a, b) for a, b in zip(gl, el) if a.strip() and b.strip()]
    p = Path(path)
    if p.is_dir():
        return [x for f in sorted(p.rglob("*.json")) for x in read_pairs(f)]
    try:
        d = json.loads(p.read_text(encoding="utf-8"))
    except (ValueError, UnicodeDecodeError):
        return []
    if isinstance(d, dict) and isinstance(d.get("lines"), list):
        return [(l.get("gujarati", ""), l.get("transliteration", "")) for l in d["lines"]
                if l.get("gujarati") and l.get("transliteration")]
    if isinstance(d, dict) and isinstance(d.get("lyrics"), str) and isinstance(d.get("english"), str):
        return [(a, b) for a, b in zip(d["lyrics"].split("\n"), d["english"].split("\n")) if a.strip() and b.strip()]
    return []


def review_marks(result):
    """The review marks the English brings, by line (from 0): each word to
    check on the first line it is on, and a line whose given English would not
    lie over its words."""
    marks = defaultdict(list)
    for ls, g, e, why in result["doubts"]:
        marks[ls[0] - 1].append(f"English: {_letters(e)} — {why}" +
                                (f" (written so on {len(ls)} lines)" if len(ls) > 1 else ""))
    for n in result["unpaired"]:
        marks[n - 1].append("English: the English given for this line did not fit its words — written by the rules")
    return dict(marks)


def fill_json(d, result, label):
    """The kirtan-lyrics file with its English filled in, line and word, and
    the lines with a word to check marked for review."""
    marks = review_marks(result)
    for n, line in enumerate(d.get("lines", [])):
        line["transliteration"] = result["lines"][n]
        # a line's words are its Gujarati, word by word (sung_lyrics.py writes them so)
        for w, (_, en, _, _) in zip(line.get("words", []), result["words"][n]):
            w["tr"] = en
        if marks.get(n):
            line["review"] = list(line.get("review", [])) + marks[n]
    d["englishWith"] = label
    return d


# ------------------------------------------------------------------ for the stamper

def _label():
    import english_lyrics_versions as elv
    return "english_lyrics.py v" + elv.current()["v"]


def fill_kirtan(kj, book=None, book_english=None, words=None):
    """The kirtan-lyrics file of the lyrics as sung (sung_lyrics.make_sung's)
    with its English made here — the book's English, where it was given, word
    for word — line and word, and the words to check marked for review. What
    the stamper's server does with the lyrics as sung."""
    lines = [l.get("gujarati", "") for l in kj.get("lines", [])]
    return fill_json(kj, make_english(lines, None, book, book_english, words), _label())


def english_for(lines, english=None, words=None):
    """For the stamper's Make English: the English of these Gujarati lines,
    each English line already there used where it fits its line (english: a
    list, line for line). Returns {"english": [a line each], "review": {line
    from 0: [why]}, "unpaired": [...], "doubts": how many words to check,
    "made": how many words it wrote (from its words or its rules, not given),
    "version"}."""
    r = make_english(lines, english or None, None, None, words)
    made = sum(1 for ws in r["words"] for _, _, src, _ in ws if src not in ("given", "number"))
    return {"english": r["lines"], "review": review_marks(r), "unpaired": r["unpaired"],
            "doubts": len(r["doubts"]), "made": made, "version": _label()}


# ------------------------------------------------------------------ measuring

def check(paths, words=None, folded=False):
    """How many words come out exactly as they were written by hand, case and
    punctuation aside (folded: long vowels, nasal marks, hyphens and where the
    endings are written aside too, for English written another way), the
    lines that do, and the words that do not."""
    def norm(s):
        s = _bare(s).lower()
        if folded:
            # another way of writing: every mark but the long a's aside (ṣh, ṛu, ḷ, ī, ū,
            # the nasal ~), w as v, f as ph, hyphens and where the endings go aside
            s = unicodedata.normalize("NFD", s.replace("ā", "\0"))
            s = re.sub(r"[\u0300-\u036f]", "", s).replace("\0", "ā")
            s = s.replace("w", "v").replace("f", "ph").replace("-", "").replace(" ", "")
        return s
    ok = tot = lines_ok = lines = 0
    misses = Counter()
    for path in paths:
        for g, e in read_pairs(path):
            pairs = pair_words(g, e)
            if not pairs:
                continue
            lines += 1
            line_ok = True
            for gw, ew in pairs:
                en, _, _ = english_word(gw, None, None, words)
                tot += 1
                if norm(en) == norm(ew):
                    ok += 1
                else:
                    line_ok = False
                    misses[(_key(gw), _bare(en), _bare(ew))] += 1
            lines_ok += line_ok
    return {"words": ok, "of_words": tot, "lines": lines_ok, "of_lines": lines, "misses": misses}


# ------------------------------------------------------------------ self-test

SELF = {   # words whose English is known, from the kirtans written this way
    "અવતાર": "avtār", "અવતારના": "avtārnā", "સરખા": "sarkhā", "બળવંત": "bal̥vant", "પામનાર": "pāmanār",
    "તારવા": "tāravā", "સુખડાં": "sukhaḍā", "દુઃખડાં": "dukhaḍā", "સુખકારી": "sukh-kāri",
    "ગુણનિધિ": "guṇ-nidhi", "કરીને": "kari ne", "જનોને": "jano ne", "મૂર્તિમાં": "murti mā", "મુને": "mune",
    "અક્ષરાદિકના": "aksharādiknā", "અપરંપાર": "aparampār", "વિનંતી": "vinanti", "ભંડાર": "bhanḍār",
    "કૃપા": "krupā", "મનુષ્ય": "manushya", "નિયંતા": "niyantā", "રક્ષા": "rakshā", "વ્હાલા": "vhālā",
    "સ્વામી": "swāmi", "ઘનશ્યામ": "ghanshyām", "બનવાને": "banavāne", "પ્રાર્થના": "prārthanā",
    "અભિમાની": "abhimāni",
}


def self_test():
    bad = [(g, rules(g), want) for g, want in SELF.items() if rules(g) != want]
    for g, got, want in bad:
        print(f"  {g}: {got} (want {want})")
    line, ws = english_line("કરીને સુખડાં આપો,…૧")
    shape = line == "Kari ne sukhaḍā āpo,…1" and len(ws) == 3
    if not shape:
        print("  line:", line)
    print("self-test:", "the rules write the known words as written" if not bad and shape else "FAILED")
    return not bad and shape


# ------------------------------------------------------------------ main

def main(argv=None):
    args = list(sys.argv[1:] if argv is None else argv)
    import english_lyrics_versions as elv
    if elv.cli(args):
        return
    if args == ["--self-test"]:
        sys.exit(0 if self_test() else 1)
    if args[:1] == ["learn"]:
        ap = argparse.ArgumentParser(prog="english_lyrics.py learn")
        ap.add_argument("out")
        ap.add_argument("kirtans", nargs="+")
        ap.add_argument("--as-010", action="store_true",
                        help="English written with other letters (ṣh, ṛu, ḷ, ī, ū) in kirtan 010's")
        a = ap.parse_args(args[1:])
        got = learn([x for k in a.kirtans for x in read_pairs(k)], as_010 if a.as_010 else None)
        Path(a.out).write_text(json.dumps({"words": got}, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
        print(f"{len(got)} words → {a.out}", file=sys.stderr)
        return
    if args[:1] == ["check"]:
        ap = argparse.ArgumentParser(prog="english_lyrics.py check")
        ap.add_argument("kirtans", nargs="+")
        ap.add_argument("--words", help="the words file to use (default: none, the rules alone)")
        ap.add_argument("--folded", action="store_true",
                        help="long vowels, nasal marks, hyphens and split endings aside (English written another way)")
        a = ap.parse_args(args[1:])
        r = check(a.kirtans, Words.load(a.words) if a.words else Words(), a.folded)
        print(f"{r['words']} of {r['of_words']} words as written ({100 * r['words'] / max(1, r['of_words']):.1f}%), "
              f"{r['lines']} of {r['of_lines']} lines")
        for (g, got, want), n in r["misses"].most_common(60):
            print(f"  {g}: {got}  (written {want}{', ×%d' % n if n > 1 else ''})")
        return
    ap = argparse.ArgumentParser(description="The English (transliteration) of the lyrics as sung. "
                                             f"This is {elv.label()}: --version, --whats-new.")
    ap.add_argument("lyrics", help="the lyrics as sung: a text file, one sung line a line, or the .json "
                                   "sung_lyrics.py writes, or a stamper project")
    ap.add_argument("--given", help="an English already made for these very lines, one line per line: used, and checked")
    ap.add_argument("--book", help="the book's lyrics the lyrics as sung were made from (with --book-english)")
    ap.add_argument("--book-english", help="the book's English, one line per book line: each word written as it writes it")
    ap.add_argument("--as-010", action="store_true",
                    help="a given or book English written with other letters (ṣh, ṛu, ḷ, ī, ū): in kirtan 010's")
    ap.add_argument("--words", help="the words already written (english_lyrics.py learn); default: "
                                    "english_lyrics_words.json beside this file; 'none' for the rules alone")
    ap.add_argument("--out", help="where to write (default: beside the lyrics, _en.txt; a .json is filled in)")
    a = ap.parse_args(args)
    lines, d = read_lines(a.lyrics)
    given = Path(a.given).read_text(encoding="utf-8").splitlines() if a.given else None
    book = Path(a.book).read_text(encoding="utf-8").splitlines() if a.book else None
    book_en = Path(a.book_english).read_text(encoding="utf-8").splitlines() if a.book_english else None
    if bool(book) != bool(book_en):
        sys.exit("--book and --book-english go together")
    if a.as_010:
        given = [as_010(x) for x in given] if given else given
        book_en = [as_010(x) for x in book_en] if book_en else book_en
    if book:
        bl = [(g, e) for g, e in zip(book, book_en)]
        book, book_en = [g for g, _ in bl], [e for _, e in bl]
    words = None if not a.words else (Words() if a.words == "none" else Words.load(a.words))
    print(elv.label(), file=sys.stderr)
    r = make_english(lines, given, book, book_en, words)
    src = Path(a.lyrics)
    if d is not None and isinstance(d.get("lines"), list):
        out = Path(a.out) if a.out else src
        out.write_text(json.dumps(fill_json(d, r, _label()),
                                  ensure_ascii=False, indent=2), encoding="utf-8")
    else:
        out = Path(a.out) if a.out else src.with_name(src.stem + "_en.txt")
        out.write_text("\n".join(r["lines"]) + "\n", encoding="utf-8")
    came = Counter(s for ws in r["words"] for _, _, s, _ in ws if s != "number")
    print(f"{len(lines)} lines, {sum(came.values())} words: " +
          ", ".join(f"{n} {s}" for s, n in came.most_common()), file=sys.stderr)
    if r["unpaired"]:
        print("the given English would not lie over the words of line(s) " +
              ", ".join(map(str, r["unpaired"])) + " — written by the rules instead", file=sys.stderr)
    if r["doubts"]:
        print(f"{len(r['doubts'])} word(s) to check:", file=sys.stderr)
        for ls, g, e, why in r["doubts"]:
            at = ", ".join(map(str, ls[:8])) + (f" and {len(ls) - 8} more" if len(ls) > 8 else "")
            print(f"  {_word_key(g)} → {_letters(e)}  ({why}) — line{'s' if len(ls) > 1 else ''} {at}", file=sys.stderr)
    print(f"wrote {out}", file=sys.stderr)


if __name__ == "__main__":
    main()
