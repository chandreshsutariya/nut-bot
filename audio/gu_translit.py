#!/usr/bin/env python3
"""
gu_translit.py — Gujarati lyrics in English letters, the way they are written here.

The transliterations already made for the kirtans are the guide: ā for the
long a, ṭ ṭh ḍ ḍh ṇ for the retroflex letters, l̥ for ળ, sh for શ and ષ, ch
and chh, ṛu for ૃ, Shree for શ્રી, and the a every consonant carries kept
inside a word and dropped at its end. Words those transliterations already
hold are written exactly as they were; the rules are for the rest.

They are not all written one way. Some mark the long ī and ū and some do
not; some write an ending as a word of its own (Murti mā, jiv ne) and some
do not (Mūrtithī). The default is the way most of them are written — plain
i and u, endings joined; --long-vowels and --split-endings write the others.

    python3 gu_translit.py lyrics.txt                     # one English line per Gujarati line
    python3 gu_translit.py lyrics.txt --lexicon words.json
    python3 gu_translit.py lyrics.txt --long-vowels --split-endings
    python3 gu_translit.py learn words.json KIRTAN...      # learn the words already written
    python3 gu_translit.py check KIRTAN...                 # how close it comes to them
    python3 gu_translit.py --version                       # the sung-lyrics tools' version; --whats-new

A KIRTAN is anything that pairs Gujarati with its transliteration: a lyrics
.json in the kirtan format, a stamper project (.json with lyrics and english),
or a folder of them. When a transliteration is given, use it — this is only
for lyrics that have none.

Nothing imports it but sung_lyrics.py, whose version it shares
(sung_lyrics_versions.py).
"""

import argparse
import json
import re
import sys
import unicodedata
from collections import Counter, defaultdict
from pathlib import Path

# --------------------------------------------------------------- the letters

VOWELS = {                     # standing alone, at the start of a syllable
    "અ": "a", "આ": "ā", "ઇ": "i", "ઈ": "i", "ઉ": "u", "ઊ": "u", "ઋ": "ṛu",
    "એ": "e", "ઐ": "ai", "ઓ": "o", "ઔ": "au", "ઍ": "e", "ઑ": "o",
}
SIGNS = {                      # the vowel a consonant takes
    "ા": "ā", "િ": "i", "ી": "i", "ુ": "u", "ૂ": "u", "ૃ": "ṛu", "ૄ": "ṛu",
    "ે": "e", "ૈ": "ai", "ો": "o", "ૌ": "au", "ૅ": "e", "ૉ": "o",
}
CONS = {
    "ક": "k", "ખ": "kh", "ગ": "g", "ઘ": "gh", "ઙ": "ṅ",
    "ચ": "ch", "છ": "chh", "જ": "j", "ઝ": "jh", "ઞ": "ñ",
    "ટ": "ṭ", "ઠ": "ṭh", "ડ": "ḍ", "ઢ": "ḍh", "ણ": "ṇ",
    "ત": "t", "થ": "th", "દ": "d", "ધ": "dh", "ન": "n",
    "પ": "p", "ફ": "ph", "બ": "b", "ભ": "bh", "મ": "m",
    "ય": "y", "ર": "r", "લ": "l", "વ": "v", "શ": "sh", "ષ": "sh",
    "સ": "s", "હ": "h", "ળ": "l̥",
}
VIRAMA, ANUSVARA, CANDRA, VISARGA, NUKTA, AVAGRAHA = "્", "ં", "ઁ", "ઃ", "઼", "ઽ"
LABIAL = set("પફબભમ")
GU = re.compile(r"[઀-૿]")
DIGITS = {chr(0x0AE6 + i): str(i) for i in range(10)}

# Whole words written by convention rather than by letter
FIXED = {"શ્રી": "Shree", "શ્રીજી": "Shreeji", "તમને": "tamane", "અમને": "amane"}
SHREE = "શ્રી"

# the endings that some transliterations write as words of their own
ENDINGS = ["માંથી", "માંહી", "થકી", "માં", "થી", "નું", "નાં", "ના", "ની", "નો", "ને"]


class Style:
    """How the lyrics are written where the transliterations differ."""

    def __init__(self, long_vowels=False, split_endings=False):
        self.long_vowels = long_vowels
        self.split_endings = split_endings


PLAIN = Style()


def _units(word, style=PLAIN):
    """The word as consonant clusters and vowels: a list of
    (consonants, vowel sign or None for the inherent a, nasal, visarga),
    a standing vowel being a unit with no consonants."""
    units = []
    i, n = 0, len(word)
    while i < n:
        ch = word[i]
        if ch in VOWELS:
            v = VOWELS[ch]
            if style.long_vowels and ch in "ઈઊ":
                v = "ī" if ch == "ઈ" else "ū"
            units.append([[], v, False, False])
            i += 1
        elif ch in CONS:
            cl = [ch]
            i += 1
            while i < n and word[i] == NUKTA:
                i += 1
            # a cluster: consonant, virama, consonant…
            while i + 1 < n and word[i] == VIRAMA and word[i + 1] in CONS:
                cl.append(word[i + 1])
                i += 2
                while i < n and word[i] == NUKTA:
                    i += 1
            vowel = None
            if i < n and word[i] in SIGNS:
                vowel = SIGNS[word[i]]
                if style.long_vowels and word[i] in "ીૂ":
                    vowel = "ī" if word[i] == "ી" else "ū"
                i += 1
            elif i < n and word[i] == VIRAMA:
                vowel = ""                    # written dead: no vowel at all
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
            i += 1                            # nukta, avagraha, anything else
    return units


def _cluster(cl):
    out = ""
    for k, c in enumerate(cl):
        r = CONS[c]
        if c == "વ" and k:                    # સ્વ, દ્વ, ત્વ: the v is a w
            r = "w"
        if c == "ક" and k + 1 < len(cl) and cl[k + 1] == "ષ":
            out += "k"                        # ક્ષ is ksh
            continue
        out += r
    return out


def rules(word, style=PLAIN):
    """A word by the rules: its letters, the a it ends on dropped."""
    if word in FIXED:
        return FIXED[word]
    if style.split_endings:
        for e in ENDINGS:
            if word.endswith(e) and len(_units(word[:-len(e)])) >= 2:
                return rules(word[:-len(e)], style) + " " + rules(e, Style(style.long_vowels))
    if SHREE in word and word != SHREE:
        a, b = word.split(SHREE, 1)
        head = rules(a, style) if a else ""
        tail = rules(b, style) if b else ""
        return head + ("shree" if head else "Shree") + tail
    units = _units(word, style)
    if not units:
        return ""
    vowels = [u[1] for u in units]            # None: the inherent a
    n = len(units)
    # The inherent a goes at the end of a word — not after a cluster
    # (manushya), and not when the word is that one letter (chha).
    if vowels[-1] is None and n > 1 and len(units[-1][0]) == 1:
        vowels[-1] = ""
    elif vowels[-1] is None:
        vowels[-1] = "a"
    # Inside a word the a stays (aparampār, samajavāne) — the transliterations
    # here keep it far more often than they drop it — except before the
    # endings nā, nī, nu, no, ne, nā̃, which take it away: sukh·nā, kāraṇ·nā,
    # avtār·nā, Sharaṇāgat·nā.
    if n >= 3 and len(units[-1][0]) == 1 and units[-1][0][0] == "ન" and vowels[-1] in ("ā", "i", "u", "o", "e") \
            and vowels[-2] is None and len(units[-2][0]) == 1 and not units[-2][2] and vowels[-3] != "":
        vowels[-2] = ""
    out = ""
    for k, (cl, _, nasal, vis) in enumerate(units):
        v = vowels[k]
        if v is None:
            v = "a"
        out += _cluster(cl) + v
        if nasal:
            nxt = units[k + 1][0] if k + 1 < n else None
            if nxt:
                out += "m" if nxt[0] in LABIAL else "n"
            # at the end of a word the nasal is not written (mā, nā)
        if vis:
            out += "h"
    return out


# --------------------------------------------------------------- the lexicon

def _key(word):
    """A word with its punctuation taken off, for looking it up."""
    return "".join(ch for ch in word if GU.match(ch))


class Lexicon:
    def __init__(self, entries=None):
        self.words = entries or {}            # Gujarati word → its transliteration

    @classmethod
    def load(cls, path):
        d = json.loads(Path(path).read_text(encoding="utf-8"))
        return cls({k: v["tr"] if isinstance(v, dict) else v for k, v in d.items()})

    def get(self, word):
        return self.words.get(_key(word))


def word(gu, lexicon=None, style=PLAIN):
    """One Gujarati word in English letters, its punctuation kept."""
    lead = re.match(r"^[^઀-૿]*", gu).group(0)
    tail = re.search(r"[^઀-૿]*$", gu).group(0)
    core = gu[len(lead):len(gu) - len(tail)] if tail else gu[len(lead):]
    if not GU.search(core):
        return "".join(DIGITS.get(c, c) for c in gu)
    tr = (lexicon.get(core) if lexicon else None) or rules(core, style)
    # a danda reads as a full stop; anything else is kept as it is
    tail = tail.replace("॥", ".").replace("।", ".")
    return lead + tr + tail


def line(gu_line, lexicon=None, style=PLAIN):
    """A Gujarati line in English letters, word for word; the first word
    starts with a capital, as the lines here do."""
    words = [word(w, lexicon, style) for w in gu_line.split()]
    for i, w in enumerate(words):
        m = re.search(r"[^\W\d_]", w)
        if m:
            words[i] = w[:m.start()] + w[m.start()].upper() + w[m.start() + 1:]
            break
    return " ".join(words)


# --------------------------------------------- learning from what is written

def _fold(s):
    s = unicodedata.normalize("NFD", s.lower())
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


def pair_words(gu_line, en_line, keep_all=False):
    """The Gujarati words of a line with the English that writes each one —
    one English word, or two when one Gujarati word is written as two
    (મૂર્તિમાં → Murti mā). Pairs the rules cannot vouch for are left out,
    unless keep_all: then every word has its English, or none do."""
    gw = [w for w in gu_line.split() if GU.search(w)]
    ew = en_line.split()
    if not gw or not ew:
        return []
    G, E = len(gw), len(ew)
    guess = [rules(_key(w)) for w in gw]
    NEG = -1e9
    best = [[NEG] * (E + 1) for _ in range(G + 1)]
    back = [[None] * (E + 1) for _ in range(G + 1)]
    best[0][0] = 0
    for i in range(G + 1):
        for j in range(E + 1):
            if best[i][j] == NEG:
                continue
            if i < G and j < E:
                for take in (1, 2, 3):
                    if j + take > E:
                        break
                    s = best[i][j] + _sim(guess[i], "".join(ew[j:j + take])) - 0.15 * (take - 1)
                    if s > best[i + 1][j + take]:
                        best[i + 1][j + take], back[i + 1][j + take] = s, (i, j, take)
    if best[G][E] == NEG:
        return []
    out, i, j = [], G, E
    while i:
        pi, pj, take = back[i][j]
        out.append((gw[pi], " ".join(ew[pj:pj + take])))
        i, j = pi, pj
    out.reverse()
    if keep_all:
        return out
    return [(g, e) for g, e in out if _sim(rules(_key(g)), e) >= 0.45]


def read_pairs(path):
    """(Gujarati line, English line) from a kirtan .json, a stamper project,
    or every such file in a folder."""
    p = Path(path)
    if p.is_dir():
        out = []
        for f in sorted(p.rglob("*.json")):
            out += read_pairs(f)
        return out
    try:
        d = json.loads(p.read_text(encoding="utf-8"))
    except (ValueError, UnicodeDecodeError):
        return []
    if not isinstance(d, dict):
        return []
    if isinstance(d.get("lines"), list):                       # the kirtan format
        return [(l.get("gujarati", ""), l.get("transliteration", "")) for l in d["lines"]
                if l.get("gujarati") and l.get("transliteration")]
    if isinstance(d.get("lyrics"), str) and isinstance(d.get("english"), str):   # a project
        g = d["lyrics"].split("\n")
        e = d["english"].split("\n")
        return [(a, b) for a, b in zip(g, e) if a.strip() and b.strip()]
    return []


def learn(paths):
    """Every Gujarati word with how it has been written, the most common way first."""
    seen = defaultdict(Counter)
    for path in paths:
        for g, e in read_pairs(path):
            for gw, ew in pair_words(g, e):
                k = _key(gw)
                tr = re.sub(r"^[^\w]+|[^\w]+$", "", ew)       # its punctuation is the Gujarati's own
                if k and tr:
                    seen[k][tr[0].lower() + tr[1:]] += 1
    out = {}
    for k, c in seen.items():
        tr, n = c.most_common(1)[0]
        out[k] = {"tr": tr, "n": sum(c.values()), "other": [t for t, _ in c.most_common()[1:4]]}
    return out


def check(paths, lexicon=None):
    """How many words come out exactly as they were written (case and
    punctuation aside), and the ones that do not."""
    ok = tot = 0
    misses = Counter()
    for path in paths:
        for g, e in read_pairs(path):
            for gw, ew in pair_words(g, e):
                want = re.sub(r"^[^\w]+|[^\w]+$", "", ew).lower()
                got = re.sub(r"^[^\w]+|[^\w]+$", "", word(gw, lexicon)).lower()
                tot += 1
                if got == want:
                    ok += 1
                else:
                    misses[(_key(gw), got, want)] += 1
    return ok, tot, misses


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    import sung_lyrics_versions as slv
    if slv.cli(argv):
        return
    if argv and argv[0] == "learn":
        ap = argparse.ArgumentParser(prog="gu_translit.py learn")
        ap.add_argument("out")
        ap.add_argument("kirtans", nargs="+")
        a = ap.parse_args(argv[1:])
        lex = learn(a.kirtans)
        Path(a.out).write_text(json.dumps(lex, ensure_ascii=False, indent=1), encoding="utf-8")
        print(f"{len(lex)} words learned → {a.out}", file=sys.stderr)
        return
    if argv and argv[0] == "check":
        ap = argparse.ArgumentParser(prog="gu_translit.py check")
        ap.add_argument("kirtans", nargs="+")
        ap.add_argument("--lexicon")
        a = ap.parse_args(argv[1:])
        lex = Lexicon.load(a.lexicon) if a.lexicon else None
        ok, tot, misses = check(a.kirtans, lex)
        print(f"{ok} of {tot} words as written ({100 * ok / max(1, tot):.1f}%)")
        for (g, got, want), n in misses.most_common(40):
            print(f"  {g}: {got}  (written {want}{', ×%d' % n if n > 1 else ''})")
        return
    ap = argparse.ArgumentParser(description="Gujarati lyrics in English letters.")
    ap.add_argument("lyrics", help="Gujarati lyrics, one line per line")
    ap.add_argument("--lexicon", help="words already written (from gu_translit.py learn)")
    ap.add_argument("--long-vowels", action="store_true", help="write ī and ū for the long i and u")
    ap.add_argument("--split-endings", action="store_true", help="write endings as words of their own (murti mā)")
    a = ap.parse_args(argv)
    lex = Lexicon.load(a.lexicon) if a.lexicon else None
    style = Style(a.long_vowels, a.split_endings)
    for l in Path(a.lyrics).read_text(encoding="utf-8").splitlines():
        print(line(l, lex, style) if l.strip() else "")


if __name__ == "__main__":
    main()
