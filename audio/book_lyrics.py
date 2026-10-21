#!/usr/bin/env python3
"""
book_lyrics.py — a kirtan book's PDF, set in the old Gujarati fonts, as text.

Books like Shree Harignanamrut Kavya are set in fonts from before Unicode
(Gopika Two, Title Two, Adarsh Two, Shiva Two): what looks like Gujarati on
the page is Latin letters underneath, drawn as Gujarati shapes. This reads
the shapes back into Gujarati, splits the book into its kirtans, and writes
each one as it is printed — the refrain, the verses, the book's cues (…ટેક,
…સ્વા, …૩) — ready to be the written lyrics sung_lyrics.py starts from.

    python3 book_lyrics.py book.pdf --list               # the kirtans, in order
    python3 book_lyrics.py book.pdf --kirtan 41          # one, to the screen
    python3 book_lyrics.py book.pdf --out kirtans/       # every one, a file each
    python3 book_lyrics.py --version                     # the sung-lyrics tools' version; --whats-new

Text set in Kautilya, the family's Devanagari font (a Sanskrit verse in the
front matter), is left out: only the Gujarati fonts are read. Shree
Harignanamrut Kavya and Kirtan Niyamavali are both set this way.

Needs PyMuPDF (pip install pymupdf). The table from the old fonts to Unicode
was worked out from this book against the same kirtans typed in Unicode;
97% of the words it can be checked on come out letter for letter, and the
rest are where the book and the singing differ. A shape it does not know
is kept as it is, so it shows rather than vanishes.

It shares its version with sung_lyrics.py (sung_lyrics_versions.py).
"""

import argparse
import json
import re
import sys
from pathlib import Path

V, ZWNJ = "્", "‌"
I_SIGN = "િ"

# letters whose shape is complete
FULL = {
    "f": "ક", "¾": "ખ", "„": "ગ", "½": "ઘ", "[": "ચ", "A": "છ", "s": "જ", "Í": "ઝ",
    "x": "ટ", "X": "ઠ", "z": "ડ", "Z": "ઢ", "ý": "ણ", "‚": "ત", "Œ": "દ",
    "Ä": "ધ", "™": "ન", "…": "પ", "V": "ફ", "ƒ": "બ", "¼": "ભ", "{": "મ", "Þ": "ય",
    "h": "ર", "÷": "લ", "ð": "વ", "þ": "શ", "Ë": "સ", "n": "હ", "¤": "ળ", "¬": "થ",
    # whole conjuncts
    "«": "પ્ર", "©": "શ્ર", "î": "દ્વ", "ñ": "હ્મ", "ÿ": "દ્ર", "ü": "ષ્ટ", "ó": "પ્ત",
    "Ø": "દ્ધ", "§": "શ્ન", "ï": "શ્વ", "ù": "શ્ચ", "è": "ટ્ટ", "ã": "દ્ય", "¢": "ક્ર",
    "c": "ષ્ઠ", "ö": "હ્ન",
}
# letters drawn without their stem: with the stem (t) after them they are the
# letter, with a letter after them a conjunct
HALF = {
    "L": "ન", "B": "મ", "í": "ત", "Ô": "વ", "G": "ય", "Ã": "પ", "Õ": "લ", "Ï": "ખ",
    "Û": "ણ", "ø": "ગ", "ç": "બ", "Ç": "ભ", "æ": "ધ", "å": "ચ", "M": "સ", "~": "શ",
    "õ": "ક", "Ú": "થ", "Î": "ઘ", "é": "ળ", "»": "ષ", "ß": "જ", "&": "શ",
    "¥": "ત્ત", "û": "ક્ષ", "¿": "જ્ઞ", "Ì": "હ્ય", "º": "ત્ર",
}
# a letter and its sign in one shape
LETTER_SIGN = {"Á": ("ર", "ુ"), "Y": ("ર", "ૂ"), "S": ("જ", "ી"), "ò": ("જ", "ા"),
               "Ó": ("હ", "ૃ"), "á": ("દ", "ૃ")}
# joined under or after the letter before
SUB = {"â": "ય", "ú": "ર"}
SIGN = {"t": "ા", "e": "ી", "w": "ુ", "q": "ૂ", "u": "ે", "i": "ૈ", "k": "ં", "]": "ૃ",
        ":": "ઃ", "U": "ેં", "ª": "ીં", "I": "ૈં"}
VOWEL = {"y": "અ", "E": "ઈ", "W": "ઉ", "R": "ઇ", "Q": "ઊ", "É": "ઋ", "ô": "ઉં", "Ÿ": "ઊં"}
PRE_I = {"r", "Â"}                 # the short i, drawn before its letter
OTHER = {">": "।", **{str(d): "૦૧૨૩૪૫૬૭૮૯"[d] for d in range(10)}}


def to_unicode(s):
    """A line in the old fonts as Unicode Gujarati, syllable by syllable: the
    short i put back after the letters it was drawn before, the r drawn on
    top (o, Š, O) put back before them, half letters joined to the next."""
    sy = []
    pend = {"i": False, "reph": False, "dot": False}
    i, n = 0, len(s)

    def new(cons=None, vowel=""):
        d = {"cons": [cons] if cons else [], "vowel": vowel, "signs": [], "open": False, **pend}
        pend.update(i=False, reph=False, dot=False)
        sy.append(d)
        return d

    def letter(u, half_open):
        if sy and sy[-1]["open"]:
            sy[-1]["cons"].append(u)
            sy[-1]["open"] = half_open
        else:
            new(u)["open"] = half_open

    def syllable():                # the last one, if it is a letter or a vowel
        return sy[-1] if sy and (sy[-1]["cons"] or sy[-1]["vowel"] in VOWEL.values()) else None

    while i < n:
        ch = s[i]
        if ch in HALF:
            if i + 1 < n and s[i + 1] == "t":
                letter(HALF[ch], False); i += 2
            else:
                letter(HALF[ch], True); i += 1
        elif ch in FULL:
            letter(FULL[ch], False); i += 1
        elif ch in LETTER_SIGN:
            c, sg = LETTER_SIGN[ch]
            letter(c, False); sy[-1]["signs"].append(sg); i += 1
        elif ch in SUB and sy and sy[-1]["cons"]:
            sy[-1]["cons"].append(SUB[ch]); sy[-1]["open"] = False; i += 1
        elif ch in PRE_I:
            pend["i"] = True; i += 1
        elif ch == "®":
            pend["i"] = pend["dot"] = True; i += 1
        elif ch == "Š":
            pend["i"] = pend["reph"] = True; i += 1
        elif ch in ("o", "O") and syllable():
            syllable()["reph"] = True
            if ch == "O":
                syllable()["signs"].append("ં")
            i += 1
        elif ch == "T" and syllable():
            syllable()["signs"].append(V + ZWNJ); i += 1
        elif ch in SIGN and syllable() and not syllable()["open"]:
            syllable()["signs"].append(SIGN[ch]); i += 1
        elif ch in VOWEL:
            new(None, VOWEL[ch]); i += 1
        else:
            new(None, OTHER.get(ch, ch)); i += 1
    out = []
    for d in sy:
        if d["cons"]:
            core = V.join(d["cons"]) + (V if d["open"] else "")
            if d["reph"]:
                core = "ર" + V + core
            if d["i"]:
                core += I_SIGN
            if d["dot"]:
                core += "ં"
        else:
            core = d["vowel"]
        # signs drawn as two: ા+ે is ો, ા+ૈ is ૌ
        signs = "".join(d["signs"]).replace("ાે", "ો").replace("ાૈ", "ૌ")
        text = core + signs
        if not d["cons"] and d["vowel"] == "અ":
            for a, b in (("અો", "ઓ"), ("અૌ", "ઔ"), ("અા", "આ"), ("અે", "એ"), ("અૈ", "ઐ")):
                if text.startswith(a):
                    text = b + text[len(a):]
                    break
        out.append(text)
    return _tidy("".join(out).replace("।।", "॥"))


_SIGN = "[\u0ABE-\u0AC5\u0AC7-\u0AC9\u0ACB\u0ACC]"


def _tidy(s):
    """Signs in the order Unicode keeps them: the nasal dot after the vowel
    sign it was drawn before (ઘંુ is ઘું), and a vowel sign drawn twice once."""
    s = re.sub("ં(" + _SIGN + ")", r"\1ં", s)
    return re.sub("(" + _SIGN + ")\\1+", r"\1", s)


# ------------------------------------------------------------------ the book

def kirtans(pdf):
    """The book's kirtans in order: {title, tune, page, lines}. A kirtan starts
    at its title (or its tune, in brackets) and ends at the ornament under it;
    the running head, the footer and the letter index at the top are left out."""
    import fitz
    doc = fitz.open(pdf)
    spans = []
    for pno in range(doc.page_count):
        for b in doc[pno].get_text("dict")["blocks"]:
            for l in b.get("lines", []):
                for s in l["spans"]:
                    spans.append((pno, round(l["bbox"][1]), round(l["bbox"][0]), s["font"].split("+")[-1], s["size"], s["text"]))
    keep = [s for s in spans if not (s[1] < 36 or s[1] > 490 or (s[3] == "GopikaTwo" and s[4] <= 12.5 and s[1] < 50))]
    keep.sort(key=lambda s: (s[0], s[1], s[2]))
    lines = []
    for p, y, x, font, size, text in keep:
        if font.startswith("Kautilya"):      # Devanagari, in a font of its own: not read here
            continue
        kind = "title" if font.startswith(("TitleTwo", "AdarshTwo")) else \
               "mark" if font.startswith("ZapfDingbats") else "text" if font.startswith(("GopikaTwo", "ShivaTwo")) else None
        if kind is None:
            continue
        if lines and lines[-1]["p"] == p and abs(lines[-1]["y"] - y) <= 3 and lines[-1]["kind"] == kind:
            lines[-1]["raw"] += ("" if lines[-1]["raw"].endswith(" ") else " ") + text
        else:
            lines.append({"p": p, "y": y, "kind": kind, "size": size, "raw": text})
    out, cur = [], None
    for l in lines:
        raw = l["raw"].strip()
        if not raw:
            continue
        if l["kind"] == "mark":
            cur = None
        elif l["kind"] == "title":
            if cur is None or cur["lines"]:
                cur = {"title": "", "tune": "", "page": l["p"] + 1, "lines": []}
                out.append(cur)
            t = to_unicode(raw)
            if raw.startswith("("):
                cur["tune"] = (cur["tune"] + " " + t).strip()
            else:
                cur["title"] = (cur["title"] + " " + t).strip()
        elif l["size"] >= 13:
            if cur is None:
                cur = {"title": "", "tune": "", "page": l["p"] + 1, "lines": []}
                out.append(cur)
            cur["lines"].append(to_unicode(raw))
    return [k for k in out if k["lines"]]


def as_text(k):
    """A kirtan as a text file: its title and tune on a first line after #
    (sung_lyrics.py passes over it), then its lines as printed."""
    head = " ".join(x for x in (k["title"], k["tune"]) if x)
    return (f"# {head}\n" if head else "") + "\n".join(k["lines"]) + "\n"


def main(argv=None):
    import sung_lyrics_versions as slv
    if slv.cli(sys.argv[1:] if argv is None else list(argv)):
        return
    ap = argparse.ArgumentParser(description="A kirtan book's PDF in the old Gujarati fonts, as text.")
    ap.add_argument("pdf")
    ap.add_argument("--list", action="store_true", help="the kirtans found, in order")
    ap.add_argument("--kirtan", type=int, help="write this one (its number in --list) to the screen")
    ap.add_argument("--out", help="write every kirtan as a file in this folder")
    ap.add_argument("--json", help="write them all to one .json")
    a = ap.parse_args(argv)
    ks = kirtans(a.pdf)
    if a.list or not (a.kirtan or a.out or a.json):
        for i, k in enumerate(ks, 1):
            first = k["lines"][0][:40]
            print(f"{i:4d}  page {k['page']:3d}  {len(k['lines']):3d} lines  {k['title'] or first}")
    if a.kirtan:
        sys.stdout.write(as_text(ks[a.kirtan - 1]))
    if a.out:
        folder = Path(a.out)
        folder.mkdir(parents=True, exist_ok=True)
        for i, k in enumerate(ks, 1):
            name = re.sub(r"[^\w઀-૿ ]+", "", k["title"] or k["lines"][0]).strip()[:40] or "kirtan"
            (folder / f"{i:03d} {name}.txt").write_text(as_text(k), encoding="utf-8")
        print(f"{len(ks)} kirtans written to {folder}", file=sys.stderr)
    if a.json:
        Path(a.json).write_text(json.dumps(ks, ensure_ascii=False, indent=1), encoding="utf-8")


if __name__ == "__main__":
    main()
