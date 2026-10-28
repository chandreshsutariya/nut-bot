#!/usr/bin/env python3
"""
sung_lyrics.py — the lyrics as they are sung, made from the lyrics as written.

A kirtan's written lyrics hold each line once. The singer does not: the
refrain comes back after every verse, a line is sung twice, half a line is
taken up again, an opening phrase is sung on its own before the line it
belongs to. This listens to the recording and writes the lyrics in the order
they are actually sung — every repeat, every return, every fragment — laid
out as the sung lyrics made by hand here are, ready for stamper.html.

    python3 sung_lyrics.py song.mp3 original.txt
    python3 sung_lyrics.py song.mp3 original.txt --english original_en.txt
    python3 sung_lyrics.py song.mp3 original.txt --split-at-commas
    python3 sung_lyrics.py --self-test           # numpy alone: are the decoder and the reader sound?
    python3 sung_lyrics.py --version             # which version this is; --whats-new: what each brought

original.txt is the written lyrics as the book prints them, the refrain
first — any kirtan, from any book, as Unicode Gujarati text or a Word .docx
of the one kirtan — and the book's marks are read as such:
    ટેક                 ends the refrain (else the refrain is the first two lines;
                         --refrain N says otherwise)
    …૩  …સ્વા  …મુને…૧   a verse's end: back to the refrain — at the word
                         named, if one is — and the verse's number
    …વદત તમને……         the verse runs on into the refrain from these words
    બાલપણે૦  રે.૩        a word cut short with ૦ points back to the refrain;
                         a number after one dot is the verse's
    (૨)  ॥૨॥  a number alone on its line   not sung
    એ… માત તારી         dots followed by the line's own words are a held note
    કૃપાનાથ… એ વર મુને આપજો..ટેક
                        and so are dots followed by words not written before,
                        even before ટેક: those words are sung
    # a title           a line after # is not sung
book_lyrics.py writes a book set in the old Gujarati fonts out this way.
--english is the transliteration, one line per Gujarati line, word for word,
marks and all; without it gu_translit.py makes one. The words keep the
original's spelling (the hand-made copies here keep it 99 times in 100);
--spellings table.json writes chosen words another way, and
    python3 sung_lyrics.py --learn-spellings table.json ORIGINAL SUNG [ORIGINAL SUNG ...]
makes that table from originals and their hand-made sung lyrics.

Writes, next to the song (or into --out-dir):
    <song>_sung.txt      the Gujarati, one sung line a line
    <song>_sung_en.txt   its transliteration, line for line
    <song>_sung.json     both, in the kirtan-lyrics format, with when each
                         line and word is sung — "Load project / SRT" opens it

laid out the way the sung lyrics made by hand here are: a verse's number at
the end of its last line (…૧), each time it is sung; a few words of the
refrain on the verse's line when the verse runs on into it; a line started
again part-way kept on one line, unless the singer stopped at its comma; a
short line sung twice running, on one line, as the tune goes. --no-numbers
takes the verses' numbers off, as a last step after all the rest
(unnumbered: the lines are made with them all the same). Some
kirtans are written with each half of a line on a line of its own: that is
--split-at-commas. It prints which written lines were repeated, and which
sung lines are worth a listen, and why; the .json carries the same marks
("review" on a line), and the stamper shows them: ⚑ Review (or R) plays the
next marked line from a second before it, ✓ takes a mark off. A line is
marked where the tool came near to hearing it otherwise — sung twice, or
not sung — and where --second-opinion or --added-words changed it: on 140
kirtans a quarter of the lines are marked, and 40% of the lines that came
out unlike the hand-made copies are among them. Times in the .json are
where the words were heard — rough; Auto stamp or the stamper itself makes
them exact.

On Shree Harignanamrut Kavya — 142 kirtans with a recording and sung lyrics
made by hand — 70% of the sung lines and 92% of the words come out exactly
as made by hand, and 20 kirtans line for line; sung_lyrics_stages.json
holds every stage's measure and settings.

Words the original does not have it mostly does not hear. In the sung
lyrics made by hand for Shree Harignanamrut Kavya, one line in ten has one —
a હો, રે or બાપા added, a word sung differently — and those lines come out
as the book has them. --added-words has Meta's Gujarati model (a 4 GB
download, once; a minute more a song) listen for words sung where the
lyrics have none, and writes in those it is sure of, each listed with its
time to listen to: on 47 of those kirtans it added 5 words, 3 of them in
the hand-made copies. --second-opinion has the same model weigh, with the
aligner, where each sung phrase starts and ends, and lists what it changes:
on those 47 kirtans +0.2 points of lines and of words (93.8% → 94.0%).
--fillers listens for હો, રે, બાપા… with the aligner's letters; most of
what it hears is not there, so it is off.

How: Meta's MMS aligner (torchaudio MMS_FA, the one align_lyrics.py uses)
scores, every 20 ms, how likely each letter is. The written lyrics are made
into a path through their own letters, line after line, with jumps added —
back to any word of the same line or an earlier one, on to any later line,
into and out of a line part-way, out into the refrain after any line and
back — each at a cost, cheaper where the book's commas and cues say the
singer goes. The best path through the recording is the order the lines
were sung in: a jump is only taken where the singing pays for it.

The voice is first separated from the music with demucs — on the kirtans
made by hand that is the difference between one sung line in eight wrong
and one in seventeen — so a song takes a minute or two; --no-separate skips it.

It carries one version with gu_translit.py and book_lyrics.py, and a list of
what every version brought: sung_lyrics_versions.py. The .json it writes
names the version that made it ("madeWith"); the stamper shows the list in
What's new.

The stamper runs it as the first of two steps (the server's /api/sung, through
make_sung below); on its own it is the command line above.
Needs torch, torchaudio, uroman, numpy and demucs (requirements.txt), and ffmpeg.
"""

import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from collections import Counter, defaultdict
from pathlib import Path

import jobstop

import numpy as np

SR = 16000

# What each kind of jump costs, in the log-probability the model scores
# letters in (nats over the whole jump, unless "per frame"). Tuned on the
# kirtans whose sung lyrics were made by hand.
COSTS = {
    "repeat": 25.0,    # back to the start of the line just sung, or within the refrain
    "back": 60.0,      # back to an earlier written line
    "skip": 120.0,     # on past the next written line
    "detour": 30.0,    # out into the refrain after a line (coming back is free)
    "detour_cued": 30.0,  # …after a line the book marks as a verse's end
    "enter": 100.0,    # into a line part-way
    "enter_comma": 30.0,   # …just after one of its commas
    "cue_enter": 5.0,      # into the refrain where the book's cue says it goes on
    "exit": 40.0,      # out of a line before its end
    "exit_comma": 15.0,    # …at one of its commas
    "tail": 80.0,      # a line's last words again, straight after its end
    "start": 20.0,     # the first sung word is not the first written one
    "gap": 2.5,        # a frame of singing left unexplained (per frame)
    "sil": 3.0,        # a frame of silence inside a word (per frame)
    "hold": 3,         # the fewest frames (20 ms each) a letter is sung for
    "review_doubt": 116.0,  # (review) a line whose reading came this near another is marked
    "short": 0.5,      # (layout) a line sung twice running shares a line when each
                       # time is under this share of the time a line usually takes
}

# Every stage of this tool, measured the same way, with the settings above
# as they were then: `--costs NAME` decodes with a stage's settings.
STAGES = Path(__file__).with_name("sung_lyrics_stages.json")


def load_costs(spec=None):
    """The settings to decode with: the ones above; or a stage's, by its name
    in sung_lyrics_stages.json; or those in a .json file. What a stage or a
    file leaves out is as above."""
    if not spec:
        return dict(COSTS)
    if spec.endswith(".json") and Path(spec).exists():
        got = json.loads(Path(spec).read_text(encoding="utf-8"))
        got = got.get("settings", got)
    else:
        stages = json.loads(STAGES.read_text(encoding="utf-8"))["stages"] if STAGES.exists() else []
        hit = next((st for st in stages if st["name"] == spec), None)
        if hit is None:
            sys.exit(f"no stage {spec!r} in {STAGES.name}; there are: " + ", ".join(st["name"] for st in stages))
        got = hit["settings"]
    return dict(COSTS, **got)

# ----------------------------------------------------------------- the text

DOTS = re.compile(r"\.{2,}|…+")
VERSE = re.compile(r"(?:॥|।|>|\|)+\s*([૦-૯0-9]+)\s*(?:॥|।|>|\|)*")
END_NUM = re.compile(r"(?<!\S)([૦-૯0-9]+)[\s.।]*$")
TEK = re.compile(r"(?<![\u0A80-\u0AFF])\(?ટેક\)?[\s.]*$")
NUM = re.compile(r"[૦-૯0-9]+")
GU_ALPHA = re.compile(r"[\u0A80-\u0AE5\u0AF0-\u0AFF]")    # a Gujarati letter or sign; not a digit


class Written(list):
    """The written lines, each a list of words, with what a kirtan book
    prints around them: the commas inside a line; at a verse's end a cue
    back to the refrain — dots, then its first word or the verse's number
    (…સ્વા, …૩), the word of the refrain to go on from (…મુને…૧), or the
    refrain's own words before the dots, sung on into it (…વદત તમને……);
    ટેક after the refrain. `refrain` is how many lines it is; `src` is, for
    each line, which line of the file with letters it came from, so a
    transliteration can be paired with it."""


def _gu_words(text):
    return [x for x in re.split(r"[\s.…]+", NUM.sub(" ", text)) if GU_ALPHA.search(x) and _bare(x) != "ટેક"]


def _split_cue(raw, w):
    """The line and what follows its cue's dots: the first dots after which
    comes ટેક, a number, nothing but fillers, or a word or three of the
    refrain (of this line itself, on the refrain's first). Dots followed by
    other words are held notes inside the line (એ… માત…), and those words
    are sung."""
    for m in DOTS.finditer(raw):
        after = raw[m.end():]
        own = [_bare(x) for x in raw[:m.start()].split()]
        content = [x for x in _gu_words(after) if _bare(x) not in FILLERS]
        # before ટેક, the words a cue names are words already written — on
        # this line or one before it (…પાવ…ટેક); words not yet written are
        # sung (કૃપાનાથ… એ વર મુને આપજો..ટેક)
        back = "ટેક" in after
        if not content or (len(content) <= 3 and all(
                w.refrain_at([x]) or ((not w or back) and _bare(x) in own) or (back and _written(w, x))
                for x in content)):
            return raw[:m.start()], after, True
    return raw, "", False


def _written(w, word):
    """Whether a word (or the start of one, cut short) is in a line already read."""
    b = _bare(word)
    like = lambda a: a == b or (len(b) >= 2 and a.startswith(b))
    return bool(b) and any(like(_bare(x)) for line in w for x in line)


# a word cut short with the abbreviation sign (બાલપણે૦) points back to the
# refrain, as dots do; a verse's number after a single dot (રે.૬) is one
ABBREV = re.compile(r"(?<=[\u0A80-\u0AE5\u0AF0-\u0AFF])[૦°॰](?![૦-૯0-9])")
DOT_NUM = re.compile(r"(?<=[\u0A80-\u0AE5\u0AF0-\u0AFF])\.\s*([૦-૯0-9]+)\s*$")


def parse_written(text, refrain=None):
    w = Written()
    w.commas, w.cues, w.src, w.cut = [], [], [], []
    src = -1
    for raw in text.splitlines():
        raw = DOT_NUM.sub(r"...\1", ABBREV.sub("…", raw))
        if raw.lstrip().startswith("#"):          # a title or a note, not sung
            continue
        if GU_ALPHA.search(raw):
            src += 1
        elif not NUM.search(raw):                 # nothing to read: no word, no verse number
            continue
        line, after, dots = _split_cue(raw, w)
        line = DOTS.sub(" ", line)
        tek = not dots and bool(TEK.search(line))
        if tek:
            line = TEK.sub(" ", line)
        vm = VERSE.search(line) or END_NUM.search(line)
        num = vm.group(1) if vm else None
        line = END_NUM.sub(" ", VERSE.sub(" ", line))
        cue = None
        if tek or "ટેક" in after:
            cue = {"kind": "tek"}
        elif dots or num:
            an = NUM.search(after)
            n = an.group(0) if an else num
            if _gu_words(after):
                cue = {"kind": "words", "words": _gu_words(after), "num": n}
            else:
                cue = {"kind": "num", "num": n} if n else {"kind": "dots"}
        words = [x for x in line.split() if GU_ALPHA.search(x)]
        # a cue on a line of its own (…૧, તેજના…૧, the refrain's opening
        # words and dots) belongs to the line before: the refrain comes back
        if cue and w and (not words or (dots and w.refrain_like(words))):
            if w.cues[-1] is None or w.cues[-1]["kind"] == "dots":
                w.cues[-1] = cue
            continue
        if not words:
            continue
        w.append(words)
        w.commas.append({i for i, x in enumerate(words[:-1]) if re.search(r"[,;]$", x)})
        w.cues.append(cue)
        w.src.append(src)
        w.cut.append(dots or tek)
    w.sources = src + 1
    t = next((i for i, c in enumerate(w.cues) if c and c["kind"] == "tek"), None)
    w.refrain = refrain or (t + 1 if t is not None else 2)
    return w


def _bare(word):
    """A word's letters and signs alone: no punctuation, no digits."""
    return re.sub(r"[^\u0A80-\u0AE5\u0AF0-\u0AFF]", "", word)


def _refrain_at(self, words, start_only=False):
    """Where these words are in the first lines (the refrain), as (line,
    word); a word may be cut short (…સ્વા for સ્વામિનારાયણ). None if they are
    not there."""
    bare = [_bare(x) for x in words if _bare(x)]
    if not bare:
        return None
    like = lambda a, b: a == b or (len(a) >= 2 and b.startswith(a)) or (len(b) >= 2 and a.startswith(b))
    for r, line in enumerate(self[:3]):
        lb = [_bare(x) for x in line]
        for s in ([0] if start_only else range(len(lb))):
            seg = lb[s:s + len(bare)]
            if len(seg) == len(bare) and all(like(a, b) for a, b in zip(bare, seg)):
                return (r, s)
    return None


Written.refrain_at = _refrain_at
Written.refrain_like = lambda self, words: self.refrain_at(words, start_only=True) is not None


def read_lines(path, refrain=None):
    """The written lines of a file — text, or a Word document (.docx) — the
    book's marks read as such."""
    return parse_written(read_text(path), refrain)


def read_text(path):
    """A text file's text, or a Word document's: its paragraphs one a line."""
    path = Path(path)
    if path.suffix.lower() != ".docx":
        return path.read_text(encoding="utf-8")
    import zipfile
    from xml.etree import ElementTree as ET
    ns = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
    root = ET.fromstring(zipfile.ZipFile(path).read("word/document.xml"))
    lines = []
    for para in root.iter(ns + "p"):
        bits = []
        for el in para.iter():
            if el.tag == ns + "t":
                bits.append(el.text or "")
            elif el.tag in (ns + "br", ns + "cr"):
                bits.append("\n")
            elif el.tag == ns + "tab":
                bits.append(" ")
        lines.append("".join(bits))
    return "\n".join(lines)


def read_english(path, written):
    """The transliteration, paired with the written lines: the file's lines
    with a letter in them, one for each line of the Gujarati with one, in
    order (# lines left out of both). What the book prints around a line —
    the cue at its end, ટેક, the verse's number — comes off as it does from
    the Gujarati."""
    return parse_english(read_text(path), written)


def parse_english(text, written):
    raw = [l.strip() for l in text.splitlines()
           if not l.lstrip().startswith("#") and re.search(r"[A-Za-z]", l)]
    if len(raw) != written.sources:
        print(f"note: {len(raw)} English lines for {written.sources} Gujarati lines — "
              "paired in order as far as they go", file=sys.stderr)
    out = []
    for i in range(len(written)):
        e = raw[written.src[i]] if written.src[i] < len(raw) else None
        if e and written.cut[i]:
            e = re.sub(r"(?:\.{2,}|…+).*$", "", e)
            e = re.sub(r"[\s(]*[ṭt]ek[\s).]*$", "", e, flags=re.I)
        if e:
            # held notes (E… mat) lose their dots, as in the Gujarati
            e = " ".join(t for t in DOTS.sub(" ", e).split() if re.search(r"[^\W\d_]", t)) or None
        out.append(e)
    return out


_uroman = None


def letters_of(word):
    """A word's letters, as the aligner knows them: uroman's romanisation,
    a–z and the apostrophe only."""
    global _uroman
    if _uroman is None:
        import uroman
        _uroman = uroman.Uroman()
    r = re.sub(r"[^a-z']", "", _uroman.romanize_string(word).lower())
    return r or "a"


# what a model hears that is not a letter: its blank, its star, its marks
NOT_LETTERS = ("-", "*", "<pad>", "<s>", "</s>", "<unk>", "|")


# ------------------------------------------------------------- the spelling

# How the sung lyrics made by hand spell the original's words, where the two
# differ: learned with --learn-spellings, used unless --spellings none.
SPELLINGS = Path(__file__).with_name("sung_lyrics_spellings.json")
_FOLD = str.maketrans({"ી": "િ", "ૂ": "ુ", "ઈ": "ઇ", "ઊ": "ઉ", "ં": None, "ઁ": None, "઼": None})
_VSIGN = "[\u0ABE-\u0AC5\u0AC7-\u0AC9\u0ACB\u0ACC]"


def _spelling_key(word):
    """A word with the marks spellers differ on made one: long and short i
    and u, the nasal dot."""
    return re.sub("(" + _VSIGN + ")\\1+", r"\1", _bare(word).translate(_FOLD))


def learn_spellings(pairs):
    """How the sung lyrics made by hand spell the original's words. pairs:
    (original text, sung text), a kirtan each. Every word of a copy that
    differs from a word of its original only in those marks is counted as
    a spelling of it; where the copies spell a word another way more often
    than the original does, that way is kept. Returns {original: copies'}."""
    seen = defaultdict(Counter)
    for orig, sung in pairs:
        own = defaultdict(set)
        for line in parse_written(orig):
            for w in line:
                if _bare(w):
                    own[_spelling_key(w)].add(_bare(w))
        for w in sung.split():
            mine = own.get(_spelling_key(w)) if _bare(w) else None
            if mine and len(mine) == 1:
                seen[next(iter(mine))][_bare(w)] += 1
    table = {}
    for b, hs in sorted(seen.items()):
        h, c = hs.most_common(1)[0]
        # a sign written twice, or the nasal dot before its vowel, is a slip
        if h != b and c > hs.get(b, 0) and not re.search("(" + _VSIGN + ")\\1|ં" + _VSIGN, h):
            table[b] = h
    return table


def load_spellings(spec=None):
    """The table of spellings to write the original's words in: the one
    beside this file, or a .json given; none keeps the original's own."""
    if spec == "none":
        return {}
    p = Path(spec) if spec else SPELLINGS
    if not p.exists():
        if spec:
            sys.exit(f"no spellings file {spec}")
        return {}
    d = json.loads(p.read_text(encoding="utf-8"))
    return d.get("spellings", d)


def respell(word, table):
    """A word as the copies spell it, its punctuation kept."""
    core = _bare(word)
    new = table.get(core) if core else None
    return word.replace(core, new, 1) if new and core in word else word


# ---------------------------------------------------------------- the sound

def load_audio(path):
    """16 kHz mono float32, through ffmpeg."""
    cmd = ["ffmpeg", "-nostdin", "-v", "error", "-i", str(path), "-ac", "1", "-ar", str(SR),
           "-f", "f32le", "-"]
    try:
        raw = jobstop.run(cmd, capture_output=True, check=True).stdout
    except FileNotFoundError:
        sys.exit("ffmpeg is not installed (brew install ffmpeg / sudo apt install ffmpeg)")
    except subprocess.CalledProcessError as e:
        sys.exit("ffmpeg could not read the song: " + e.stderr.decode(errors="replace").strip())
    return np.frombuffer(raw, dtype=np.float32).copy()


def device():
    """The fastest place to run the models: a CUDA card, Apple's GPU, or the CPU."""
    import torch
    if torch.cuda.is_available():
        return "cuda"
    if getattr(torch.backends, "mps", None) and torch.backends.mps.is_available():
        return "mps"
    return "cpu"


def isolate_vocals(path, notify):
    """The voice alone, through demucs. Returns a path in a temp directory."""
    tmp = Path(tempfile.mkdtemp(prefix="sung_vocals_"))
    notify("separating the voice with demucs…")
    env = dict(os.environ, PYTORCH_ENABLE_MPS_FALLBACK="1")
    try:
        jobstop.run([sys.executable, "-m", "demucs", "--two-stems", "vocals", "--mp3",
                        "-d", device(), "-o", str(tmp), str(path)], check=True, capture_output=True, env=env)
    except FileNotFoundError:
        sys.exit("demucs is not installed: python3 -m pip install demucs")
    except subprocess.CalledProcessError as e:
        sys.exit("demucs failed: " + (e.stderr.decode(errors="replace").strip().splitlines() or ["?"])[-1])
    hits = sorted(tmp.glob("**/vocals.*"))
    if not hits:
        sys.exit("demucs made no vocals track")
    return hits[0], tmp


_mms = {}


def emissions(audio, notify):
    """Per 20 ms frame, the log-probability of each of the aligner's tokens.
    Returns (frames × tokens, token index, seconds per frame)."""
    import torch
    from torchaudio.pipelines import MMS_FA as bundle
    if not _mms:
        notify("loading the MMS aligner (downloads ~1.2 GB once)…")
        model = bundle.get_model(with_star=True)
        model.eval()
        dev = device()
        try:
            model = model.to(dev)
        except Exception:
            dev = "cpu"
        _mms.update(model=model, dict=bundle.get_dict(star="*"), dev=dev)
    model = _mms["model"]
    wav = torch.from_numpy(audio).unsqueeze(0).to(_mms["dev"])
    # in 30 s pieces — attention grows with the square of the length — and
    # the emissions are frame by frame, so the pieces join as they are
    chunk, out = 30 * SR, []
    with torch.inference_mode():
        for off in range(0, wav.size(1), chunk):
            piece = wav[:, off:off + chunk]
            if piece.size(1) < 400:
                break
            em, _ = model(piece)
            out.append(em[0].float().cpu())
    em = torch.cat(out, 0).numpy().astype(np.float32)
    seconds = wav.size(1) / SR / em.shape[0]
    del wav, out
    if _mms["dev"] == "mps":
        torch.mps.empty_cache()                 # give back what the GPU kept for this song
    elif _mms["dev"] == "cuda":
        torch.cuda.empty_cache()
    return em, _mms["dict"], seconds


GUJARATI_MODEL = "facebook/mms-1b-all"


def emissions_gujarati(audio, notify):
    """As emissions(), from Meta's MMS-1B model with its Gujarati adapter,
    which was taught Gujarati speech in Gujarati letters: every 20 ms, how
    likely each letter is (ક, ા, ્, ં…). It reads the singing well, but hears
    each letter in a frame or two, too briefly to follow the lyrics by: as
    the listener it got 66% of the words right where the aligner gets 94%.
    So it only listens for words the lyrics do not have (--added-words)."""
    import torch
    if "guj" not in _mms:
        notify("loading Meta's Gujarati model (downloads ~4 GB once)…")
        from transformers import AutoProcessor, Wav2Vec2ForCTC
        proc = AutoProcessor.from_pretrained(GUJARATI_MODEL, target_lang="guj")
        model = Wav2Vec2ForCTC.from_pretrained(GUJARATI_MODEL, target_lang="guj", ignore_mismatched_sizes=True)
        model.eval()
        dev = device()
        try:
            model = model.to(dev)
        except Exception:
            dev = "cpu"
        _mms["guj"] = (model, proc, dict(proc.tokenizer.get_vocab()), dev)
    model, proc, vocab, dev = _mms["guj"]
    chunk, out = 30 * SR, []
    with torch.inference_mode():
        for off in range(0, len(audio), chunk):
            piece = audio[off:off + chunk]
            if len(piece) < 400:
                break
            x = proc(piece, sampling_rate=SR, return_tensors="pt").input_values.to(dev)
            out.append(torch.log_softmax(model(x).logits[0].float(), dim=-1).cpu())
    em = torch.cat(out, 0).numpy().astype(np.float32)
    if dev == "mps":
        torch.mps.empty_cache()
    elif dev == "cuda":
        torch.cuda.empty_cache()
    return em, vocab, len(audio) / SR / em.shape[0]


# ---------------------------------------------------- the path through the lyrics

class Lyrics:
    """The written words laid out as states the decoder walks.

    The written lines run once, in order: the main path. After every line
    sits a copy of the refrain — the first `refrain` written lines — that the
    singer can step out into, sing any of, repeat within, and come back from
    to the line after the one left. A refrain sung after each verse is then
    one detour each time, rather than a jump back and another one forward;
    with only jumps, singing the verse again came out cheaper than that.

    Each word is a gap (silence, or singing that is not the lyrics) and then
    its letters, each lasting as long as it is sung."""

    def __init__(self, lines, tokdict, refrain=2, min_frames=3):
        self.lines = lines
        commas = getattr(lines, "commas", None) or [set() for _ in lines]
        cues = getattr(lines, "cues", None) or [None for _ in lines]
        L = len(lines)
        K = max(0, min(refrain, L - 1))
        self.K = K
        # the line instances: (main or ref, written line, block, after which written line)
        inst = [("main", i, 0, i) for i in range(L)]
        for i in range(L):
            for r in range(K):
                inst.append(("ref", r, 1 + i, i))
        self.inst = inst
        self.N = len(inst)
        self.words = []                           # (instance, position in it, word)
        for n, (_, li, _, _) in enumerate(inst):
            for q, w in enumerate(lines[li]):
                self.words.append((n, q, w))
        W = len(self.words)
        memo = {}
        self.letters = [memo.setdefault(w, letters_of(w)) for _, _, w in self.words]
        self.word_ids = [[tokdict.get(ch, tokdict["a"]) for ch in lt] for lt in self.letters]
        kind, tok, word, m0, m1, m2 = [], [], [], [], [], []
        self.G = np.zeros(W, dtype=np.int64)      # each word's gap state
        self.E = np.zeros(W, dtype=np.int64)      # each word's last letter
        self.G_end = -1
        # a letter lasts at least min_frames (20 ms each): without that a
        # whole line could be passed through in a few frames, squeezed in
        # where it was not sung
        hold = max(1, min_frames)
        prev_block = None
        for wi, lt in enumerate(self.letters):
            block = inst[self.words[wi][0]][2]
            if prev_block == 0 and block != 0:
                # the end of the main path: a last gap for whatever the song ends with
                self.G_end = len(kind)
                kind.append(0); tok.append(0); word.append(W); m0.append(True); m1.append(True); m2.append(False)
            flows = prev_block == block               # a word runs on from the one before it
            self.G[wi] = len(kind)
            kind.append(0); tok.append(0); word.append(wi)
            m0.append(True); m1.append(flows); m2.append(False)
            for k, ch in enumerate(lt):
                for h in range(hold):
                    kind.append(1); tok.append(tokdict.get(ch, tokdict["a"])); word.append(wi)
                    m0.append(h == hold - 1)      # only the last frame of a letter repeats
                    m1.append(True)
                    # a word's first letter can follow the last word's last
                    # letter straight on, past the gap between them
                    m2.append(not h and not k and flows)
            self.E[wi] = len(kind) - 1
            prev_block = block
        if self.G_end < 0:
            self.G_end = len(kind)
            kind.append(0); tok.append(0); word.append(W); m0.append(True); m1.append(True); m2.append(False)
        self.kind = np.array(kind, dtype=np.int8)
        self.tok = np.array(tok, dtype=np.int64)
        self.word = np.array(word, dtype=np.int64)
        self.m0 = np.array(m0, dtype=bool)
        self.m1 = np.array(m1, dtype=bool)
        self.m2 = np.array(m2, dtype=bool)
        self.S = len(kind)
        self.W = W
        self.L = L
        self.inst_of = np.array([n for n, _, _ in self.words], dtype=np.int64)
        self.pos_of = np.array([q for _, q, _ in self.words], dtype=np.int64)
        self.last_in_line = np.array([q == len(lines[inst[n][1]]) - 1 for n, q, _ in self.words])
        self.main = np.array([inst[n][0] == "main" for n, _, _ in self.words])
        # where a line may be left or entered part-way: at its commas
        self.comma_after = np.array([q in commas[inst[n][1]] for n, q, _ in self.words])
        self.comma_before = np.array([q > 0 and (q - 1) in commas[inst[n][1]] for n, q, _ in self.words])
        # a verse's end, as the book marks it; and where its cue sends the
        # singer on into the refrain: the word after the refrain's words that
        # end this line (…વદત તમને…… goes on with what follows તમને)
        self.cued = [bool(cues[i]) and cues[i]["kind"] != "tek" for i in range(L)]
        self.cues = cues
        self.cue_entry = np.zeros(W, dtype=bool)
        self.cue_into = {}                       # written line → (refrain line, word) it goes on with
        for i in range(L):
            if not self.cued[i]:
                continue
            # the cue names the word to go on from (…મુને…૧, …એ વર…)
            at = None
            if cues[i]["kind"] == "words" and hasattr(lines, "refrain_at"):
                named = [x for x in cues[i]["words"] if _bare(x) not in FILLERS] or cues[i]["words"]
                at = lines.refrain_at(named) or lines.refrain_at(named[:1])
                # a filler the cue names first (…એ વર…) is sung too, where the
                # refrain has it just before: go on from there
                lead = [_bare(x) for x in cues[i]["words"][:len(cues[i]["words"]) - len(named)]]
                while at and lead and at[1] > 0 and _bare(lines[at[0]][at[1] - 1]) == lead[-1]:
                    lead.pop(); at = (at[0], at[1] - 1)
            if at and at[1] > 0 and at[0] < K:
                self.cue_into[i] = at
                continue
            tail = [_bare(x) for x in lines[i]]
            for r in range(K):
                ref = [_bare(x) for x in lines[r]]
                for k in range(min(3, len(tail)), 0, -1):
                    hit = next((s for s in range(len(ref) - k) if ref[s:s + k] == tail[-k:]), None)
                    if hit is not None:
                        self.cue_into[i] = (r, hit + k)
                        break
                if i in self.cue_into:
                    break
        for wi, (n, q, _) in enumerate(self.words):
            kn, ln, bn, pn = inst[n]
            if kn == "ref" and self.cue_into.get(pn) == (ln, q):
                self.cue_entry[wi] = True
        # the words of each instance as rows of one table, padded with a word
        # that can never be reached
        maxlen = max(len(ws) for ws in lines)
        self.table = np.full((self.N, maxlen), W, dtype=np.int64)
        for wi, (n, q, _) in enumerate(self.words):
            self.table[n, q] = wi

    def transitions(self, c):
        """Instance to instance, from the end of one to the start of another
        (the same instance again is reckoned word by word, in decode)."""
        N, NEG = self.N, np.float32(-1e30)
        A = np.full((N, N), NEG, dtype=np.float32)
        for a, (ka, la, ba, pa) in enumerate(self.inst):
            for b, (kb, lb, bb, pb) in enumerate(self.inst):
                if a == b:
                    continue
                if ka == "main" and kb == "main":
                    A[a, b] = 0 if lb == la + 1 else -c["back"] if lb < la else -c["skip"]
                elif ka == "main":
                    if pb == la:                  # out into the refrain after this line
                        A[a, b] = -(c["detour_cued"] if self.cued[la] else c["detour"])
                elif kb == "ref":
                    if bb == ba:                  # within one visit to the refrain
                        A[a, b] = 0 if lb == la + 1 else -c["repeat"] if lb < la else NEG
                else:
                    # back from the refrain: on with the next line, or the one left again
                    A[a, b] = 0 if lb == pa + 1 else -c["repeat"] if lb == pa else NEG
        return A


class Scorer:
    """How well each state fits each frame.

    The aligner's letters, with its blank taken out: at every frame, which
    letter is being sung, given that one is. As a CTC model it says "blank"
    on nine frames in ten even mid-song, each letter a short spike, so as it
    stands, singing costs almost nothing to call silence and a line can go
    unsung. Without the blank a held vowel is that vowel, and a word
    stretched over singing that is not it pays for every frame of it.
    Whether anyone is singing at all comes from the voice's loudness
    instead: a gap is free in silence and costs `gap` a frame while someone
    sings; a letter costs `sil` a frame in silence."""

    def __init__(self, em, tokdict, voiced, costs):
        self.c = costs
        self.tok_of = tokdict
        skip = {tokdict[k] for k in NOT_LETTERS if k in tokdict}
        keep = [i for i in range(em.shape[1]) if i not in skip]
        lp = np.full_like(em, -1e4)
        sub = em[:, keep]
        m = sub.max(axis=1, keepdims=True)
        lp[:, keep] = sub - (m + np.log(np.exp(sub - m).sum(axis=1, keepdims=True)))
        self.lp = lp.astype(np.float32)
        v = voiced[:em.shape[0]]
        if v.shape[0] < em.shape[0]:
            v = np.pad(v, (0, em.shape[0] - v.shape[0]))
        self.v = v.astype(np.float32)
        self._lyr = None

    def emit(self, lyr, t):
        if self._lyr is not lyr:
            self._lyr = lyr
            self._is_c, self._is_g = lyr.kind == 1, lyr.kind == 0
            self._tok = lyr.tok[self._is_c]
        e = np.empty(lyr.S, dtype=np.float32)
        v = self.v[t]
        e[self._is_c] = self.lp[t][self._tok] - self.c["sil"] * (1 - v)
        e[self._is_g] = -self.c["gap"] * v
        return e


def decode(lyr, scorer, costs):
    """The best path through the recording. Returns, frame by frame, the state
    it is in."""
    T, S, W, N = scorer.lp.shape[0], lyr.S, lyr.W, lyr.N
    NEG = np.float32(-1e30)
    c = {k: np.float32(v) for k, v in costs.items()}
    is_g = lyr.kind == 0
    A = lyr.transitions(c)
    exit_cost = np.where(lyr.last_in_line, 0, np.where(lyr.comma_after, -c["exit_comma"], -c["exit"])).astype(np.float32)
    enter_cost = np.where(lyr.pos_of == 0, 0, np.where(lyr.comma_before, -c["enter_comma"], -c["enter"]))
    enter_cost = np.where(lyr.cue_entry, -c["cue_enter"], enter_cost).astype(np.float32)
    table = lyr.table
    # a line's last words sung again straight after its end: from its last
    # word back into it part-way
    last_of = np.array([table[n][table[n] < W][-1] for n in range(N)], dtype=np.int64)
    tail = c.get("tail", c["repeat"] + c["enter"])
    tail_cost = np.where(lyr.pos_of == 0, NEG, -np.where(
        lyr.comma_before, np.minimum(tail, c["repeat"] + c["enter_comma"]), tail)).astype(np.float32)
    bp = np.zeros((T, S), dtype=np.uint8)
    jsrc = np.zeros((T, W), dtype=np.int32)
    # start in the gap before a word of the main path, the first one free
    cur = np.full(S, NEG, dtype=np.float32)
    start = np.where(lyr.main, -c["start"] + enter_cost, NEG).astype(np.float32)
    start[0] = 0
    cur[lyr.G] = start
    emit = lambda t: scorer.emit(lyr, t)
    cur += emit(0)
    sh1 = np.empty(S, dtype=np.float32)
    sh2 = np.empty(S, dtype=np.float32)
    rows = np.arange(N)
    for t in range(1, T):
        sh1[0] = NEG; sh1[1:] = cur[:-1]
        sh1[~lyr.m1] = NEG
        sh2[:2] = NEG; sh2[2:] = cur[:-2]
        sh2[~lyr.m2] = NEG
        stack = np.stack((np.where(lyr.m0, cur, NEG), sh1, sh2))
        code = np.argmax(stack, axis=0).astype(np.uint8)
        best = stack[code, np.arange(S)]
        # the jumps, from the end of every word into the gap before another
        ends = np.append(cur[lyr.E] + exit_cost, NEG)        # the padding word is never reached
        grid = ends[table]                                    # instances × words
        lbest = grid.max(axis=1)
        larg = table[rows, grid.argmax(axis=1)]
        # to another instance: the best one to come from, for every one
        via = lbest[:, None] + A
        jfrom = via.argmax(axis=0)
        jline = via[jfrom, rows]
        cross = jline[lyr.inst_of] + enter_cost
        cross_src = larg[jfrom][lyr.inst_of]
        # within the instance: back to word q from the end of word q or a later one
        suf = _suffix_argmax(grid)
        col = suf[lyr.inst_of, lyr.pos_of]
        same = grid[lyr.inst_of, col] - c["repeat"] + enter_cost
        same_src = table[lyr.inst_of, col]
        again = cur[lyr.E[last_of]][lyr.inst_of] + tail_cost
        inside = np.maximum(same, again)
        jump = np.maximum(cross, inside)
        src = np.where(cross >= inside, cross_src, np.where(same >= again, same_src, last_of[lyr.inst_of]))
        g = lyr.G
        take = jump > best[g]
        best[g[take]] = jump[take]
        code[g[take]] = 3
        jsrc[t] = src
        bp[t] = code
        cur = best + emit(t)
    # end in a gap, or at the end of a word
    fin = np.full(S, NEG, dtype=np.float32)
    fin[is_g] = cur[is_g]
    fin[lyr.E] = cur[lyr.E]
    s = int(np.argmax(fin))
    path = np.empty(T, dtype=np.int64)
    for t in range(T - 1, -1, -1):
        path[t] = s
        if t == 0:
            break
        k = bp[t, s]
        if k == 0:
            pass
        elif k == 1:
            s -= 1
        elif k == 2:
            s -= 2
        else:
            s = int(lyr.E[jsrc[t, lyr.word[s]]])
    return path


def _suffix_argmax(grid):
    """For every cell, the column of the largest value at or after it in its row."""
    L, n = grid.shape
    out = np.empty((L, n), dtype=np.int64)
    best_v = np.full(L, -np.inf, dtype=np.float64)
    best_i = np.full(L, n - 1, dtype=np.int64)
    for q in range(n - 1, -1, -1):
        better = grid[:, q] >= best_v
        best_v = np.where(better, grid[:, q], best_v)
        best_i = np.where(better, q, best_i)
        out[:, q] = best_i
    return out


# --------------------------------------------------------- what was sung

def sung_words(lyr, path, sec):
    """The words the path sings, in order: (word, start s, end s). A word
    counts only when the path went into it at its first letter and through
    to its last."""
    out, cur = [], None                 # cur: [word, first frame, last frame, reached its end]
    for t, s in enumerate(path):
        w = int(lyr.word[s]) if lyr.kind[s] != 0 else -1
        if cur is not None and w != cur[0]:
            if cur[3]:
                out.append((cur[0], cur[1] * sec, (cur[2] + 1) * sec))
            cur = None
        if w < 0:
            continue
        if cur is None:
            if s != lyr.G[w] + 1:
                continue
            cur = [w, t, t, False]
        cur[2] = t
        if s == lyr.E[w]:
            cur[3] = True
    if cur is not None and cur[3]:
        out.append((cur[0], cur[1] * sec, (cur[2] + 1) * sec))
    return out


def phrases(lyr, sung):
    """The sung words grouped into sung lines: a line ends where the written
    line does, and wherever the singer jumps."""
    out = []
    for k, (w, a, b) in enumerate(sung):
        n = int(lyr.inst_of[w])
        if out and out[-1]["inst"] == n and out[-1]["words"][-1] == w - 1:
            out[-1]["words"].append(w)
            out[-1]["times"].append(a)
            out[-1]["ends"].append(b)
            out[-1]["sung"].append(k)
            out[-1]["end"] = b
        else:
            out.append({"inst": n, "line": lyr.inst[n][1], "words": [w], "times": [a], "ends": [b], "sung": [k],
                        "start": a, "end": b})
    return out


# What singers add between the written words, and where it goes when it
# falls between two lines: રે and હો close the line before, the rest open
# the line after.
FILLERS = ["હો", "રે", "જી", "બાપા", "કે", "હાં", "એ", "ઓ", "હે", "રાજ"]
CLOSES = {"રે", "હો", "હાં"}


def find_fillers(scorer, lyr, sung, sec, costs, fillers=FILLERS, gain=None):
    """The fillers sung between the written words. At every join of two sung
    words — and before the first, after the last — the two words and the
    singing they cover are fitted again with each filler between them, the
    words free to give it room; a filler that fits the singing better than
    the two words alone, by at least `gain`, was sung. Returns {k: (filler,
    when)}: heard between sung word k-1 and sung word k (k = 0 before the
    first, k = len(sung) after the last)."""
    gain = costs.get("filler_gain", 30.0) if gain is None else gain
    hold = int(costs.get("hold", 3))
    tok = scorer.tok_of
    cands = [(f, [tok[ch] for ch in letters_of(f) if ch in tok]) for f in fillers]
    T = scorer.lp.shape[0]
    found = {}
    for k in range(len(sung) + 1):
        head = [lyr.word_ids[sung[k - 1][0]]] if k else []
        tail = [lyr.word_ids[sung[k][0]]] if k < len(sung) else []
        t0 = sung[k - 1][1] if k else max(0.0, sung[0][1] - 3.0)
        t1 = sung[k][2] if k < len(sung) else min(T * sec, sung[-1][2] + 3.0)
        f0, f1 = int(t0 / sec), min(T, int(round(t1 / sec)))
        if f1 - f0 < 2:
            continue
        ends = (not head, not tail)
        base = _fit_words(scorer, f0, f1, head + tail, hold, costs, *ends)
        best = None
        for f, ids in cands:
            sc = _fit_words(scorer, f0, f1, head + [ids] + tail, hold, costs, *ends) - base
            if sc > gain and (best is None or sc > best[0]):
                best = (sc, f)
        if best:
            at = sung[k - 1][2] if k else max(0.0, sung[0][1] - 1.0)
            found[k] = (best[1], at)
    return found


def heard_words(em, tok, sec):
    """What a model that hears Gujarati letters reads in the song, word by
    word: (text, start s, end s, how sure: its least sure letter). Read off
    its best letter every 20 ms, a word ending at its word mark (|) or at a
    pause of half a second."""
    names = {i: ch for ch, i in tok.items()}
    best = em.argmax(axis=1)
    sure = np.exp(em[np.arange(len(best)), best] - np.logaddexp.reduce(em, axis=1))
    out, cur, prev, quiet = [], None, None, 0
    for f, i in enumerate(best):
        ch = names.get(int(i))
        if ch in NOT_LETTERS:
            quiet = quiet + 1 if ch == "<pad>" else 0
            if cur and (ch == "|" or quiet * sec >= 0.5):
                out.append(cur)
                cur = None
        elif i != prev:
            quiet = 0
            if cur is None:
                cur = ["", f * sec, f * sec, 1.0]
            cur[0] += ch
            cur[2] = (f + 1) * sec
            cur[3] = min(cur[3], float(sure[f]))
        prev = i
    if cur:
        out.append(cur)
    return [tuple(c) for c in out]


def _edits(a, b):
    """Letters to change to make one word the other."""
    d = list(range(len(b) + 1))
    for i in range(1, len(a) + 1):
        p, d[0] = d[0], i
        for j in range(1, len(b) + 1):
            p, d[j] = d[j], min(d[j] + 1, d[j - 1] + 1, p + (a[i - 1] != b[j - 1]))
    return d[len(b)]


def find_new_words(heard, sung, lyr, sure=0.9, room=0.1):
    """Words the singer sang that the lyrics do not have: words the Gujarati
    model heard, every letter of it at least `sure`, where no sung word of
    the lyrics is (`room` seconds of give at either side). Not kept: a piece
    of a word (beginning with a vowel sign), or a word a letter or so from
    the word sung just before or after — that word, heard a little off its
    time or spelled otherwise. A word a letter from one of the usual fillers
    is that filler (બપા is બાપા). Cautious on purpose: lined up word by word
    with the lyrics instead, the model's readings of ornaments came out as
    added words nineteen times in twenty. Returns {k: (words, when)}, as
    find_fillers does: between sung words k-1 and k."""
    starts = [a for _, a, _ in sung]
    spans = sorted((a, b) for _, a, b in sung)
    found = {}
    for text, a, b, how in heard:
        word = _bare(text)
        if how < sure or not re.match(r"[\u0A85-\u0AB9]", word) or len(word) < 2:
            continue                                    # unsure, or a piece of a word
        if any(x - room < b and a < y + room for x, y in spans):
            continue                                    # a word of the lyrics is sung there
        k = sum(1 for s in starts if s < a)
        near = [_spelling_key(lyr.words[sung[j][0]][2]) for j in (k - 1, k) if 0 <= j < len(sung)]
        key = _spelling_key(word)
        if any(n.startswith(key) or n.endswith(key) or _edits(key, n) <= max(1, len(key) // 3) for n in near):
            continue                                    # the word before or after, heard again
        word = next((f for f in FILLERS if _edits(key, _spelling_key(f)) <= 1 and len(f) > 1), word)
        found[k] = ((found[k][0] + " " if k in found else "") + word, found[k][1] if k in found else a)
    return found


def ctc_likelihood(em, tok, words):
    """How likely, to a model that hears Gujarati letters, these words are as
    what is sung over these frames: all the ways of placing the letters,
    summed (CTC). With the number of letters, for an allowance per letter
    (the sum likes fewer letters)."""
    import torch
    ids = []
    for k, w in enumerate(words):
        if k and "|" in tok:
            ids.append(tok["|"])
        ids += [tok[ch] for ch in w if ch in tok and ch not in NOT_LETTERS]
    if not ids or len(ids) > em.shape[0]:
        return -1e9, len(ids)
    loss = torch.nn.functional.ctc_loss(torch.from_numpy(np.ascontiguousarray(em)).unsqueeze(1), torch.tensor([ids]),
                                        torch.tensor([em.shape[0]]), torch.tensor([len(ids)]),
                                        blank=tok["<pad>"], reduction="sum", zero_infinity=True)
    return -float(loss), len(ids)


def second_opinion(ph, lyr, scorer, gem, gtok, sec, costs, allowance=6.0, weight=0.5, margin=5.0, shift=2):
    """The Gujarati model's second opinion on where each sung phrase starts
    and ends: the phrase's first and last word moved up to `shift` words
    either way within its line, each reading weighed over the same frames
    (the word before to the word after) by both models — the Gujarati
    model's likelihood, with `allowance` a letter, less `weight` times what
    the aligner loses (its fit, and the costs of going into and out of the
    line there). A reading that gains `margin` replaces the tool's. On 47
    kirtans it changed 17 phrases, for +0.2 points of lines and of words:
    it helps where the aligner struggles, and costs a little where it does
    well. Returns the phrases, and the places of those it changed."""
    c = costs
    out, changed = [dict(p) for p in ph], []

    def edge(row, a, b):
        wa, wb = row[a], row[b]
        enter = 0.0 if a == 0 else c["cue_enter"] if lyr.cue_entry[wa] else c["enter_comma"] if lyr.comma_before[wa] else c["enter"]
        leave = 0.0 if lyr.last_in_line[wb] else c["exit_comma"] if lyr.comma_after[wb] else c["exit"]
        return enter + leave

    def text(ids):
        return [_bare(lyr.words[i][2]) for i in ids if _bare(lyr.words[i][2])]

    for k in range(1, len(ph) - 1):
        p = ph[k]
        row = [int(x) for x in lyr.table[p["inst"]] if x < lyr.W]
        q0, q1 = int(lyr.pos_of[p["words"][0]]), int(lyr.pos_of[p["words"][-1]])
        before, after = ph[k - 1]["words"][-1], ph[k + 1]["words"][0]
        f0 = int(ph[k - 1]["times"][-1] / sec)
        f1 = min(gem.shape[0], scorer.lp.shape[0], int(ph[k + 1]["ends"][0] / sec) + 1)
        if f1 - f0 < 10 or (f1 - f0) * sec > 40:
            continue

        def weigh(a, b):
            ids = row[a:b + 1]
            g, n = ctc_likelihood(gem[f0:f1], gtok, text([before]) + text(ids) + text([after]))
            fit = _fit_words(scorer, f0, f1, [lyr.word_ids[before]] + [lyr.word_ids[i] for i in ids] + [lyr.word_ids[after]],
                             int(c["hold"]), c)
            return g + allowance * n, fit - edge(row, a, b)

        g0, a0 = weigh(q0, q1)
        best, pick = margin, None
        for a in range(max(0, q0 - shift), min(len(row), q0 + shift + 1)):
            for b in range(max(a, q1 - shift), min(len(row), q1 + shift + 1)):
                if (a, b) != (q0, q1):
                    g, al = weigh(a, b)
                    gain = (g - g0) - weight * max(0.0, a0 - al)
                    if gain > best:
                        best, pick = gain, (a, b)
        if pick:
            ids = row[pick[0]:pick[1] + 1]
            step = (p["end"] - p["start"]) / max(1, len(ids))
            out[k] = dict(p, words=ids, times=[p["start"] + i * step for i in range(len(ids))],
                          ends=[p["start"] + (i + 1) * step for i in range(len(ids))], sung=[None] * len(ids))
            changed.append(k)
    return out, changed


def _fit_words(scorer, f0, f1, words, hold, costs, open_start=False, open_end=False):
    """The best score of these words sung one after another over frames
    f0..f1 — each letter held `hold` frames or more, a pause allowed between
    two words — from the first letter at f0 to the last at f1 (or with a
    pause before or after, where open). A word that cannot fit scores -1e30."""
    NEG = np.float32(-1e30)
    lp, v = scorer.lp, scorer.v
    tok, is_gap, stay, skip = [], [], [], []
    if open_start:
        tok.append(0); is_gap.append(True); stay.append(True); skip.append(False)
    for j, ids in enumerate(words):
        if j:
            tok.append(0); is_gap.append(True); stay.append(True); skip.append(False)
        for q, i in enumerate(ids):
            for h in range(hold):
                tok.append(i); is_gap.append(False); stay.append(h == hold - 1)
                # a word's first letter may follow the last word's straight on
                skip.append(h == 0 and q == 0 and (j > 0 or open_start))
    if open_end:
        tok.append(0); is_gap.append(True); stay.append(True); skip.append(False)
    S = len(tok)
    if S == 0 or f1 - f0 < S - sum(is_gap):
        return float(NEG)
    tok = np.array(tok); is_gap = np.array(is_gap); stay = np.array(stay); skip = np.array(skip)
    gap, sil = np.float32(costs["gap"]), np.float32(costs["sil"])

    def emit(t):
        e = lp[t][tok] - sil * (1 - v[t])
        return np.where(is_gap, -gap * v[t], e).astype(np.float32)

    cur = np.full(S, NEG, dtype=np.float32)
    cur[0] = 0
    if open_start and S > 1:
        cur[1] = 0
    cur += emit(f0)
    for t in range(f0 + 1, f1):
        a = np.where(stay, cur, NEG)
        b = np.concatenate(([NEG], cur[:-1]))
        c = np.where(skip, np.concatenate(([NEG, NEG], cur[:-2])), NEG)
        cur = np.maximum(np.maximum(a, b), c) + emit(t)
    last = cur[-1]
    if open_end and S > 1:
        last = max(last, cur[-2])
    return float(last)


def format_lines(lyr, ph, numbers=True, split_at_commas=False, fillers=None, short=0.5):
    """The sung lines as they are written by hand. Two phrases share a line
    where a verse's last line runs on into the refrain at the book's cue for
    a word or three (…વદત તમને અનંત પ્રણામ); where the singer stops part-way
    and starts the same line again (હો… હો રાજ), unless the stop is at a
    comma — a half-line sung on its own is a line of its own; and where a
    short line is sung twice running, each time in under `short` of the time
    a line usually takes, so that the two make one line of the tune. A
    verse's number ends its last line each time it is sung through (…૧).
    split_at_commas puts each part between commas on a line of its own, as
    some kirtans are written. fillers, from find_fillers, go in where they
    were heard.

    Returns, for each line: its text; its words as (Gujarati, written word
    or None for a filler, start, end in seconds); its number; the phrases
    in it."""
    out = []
    whole = [p["end"] - p["start"] for p in ph if len(p["words"]) == len(lyr.lines[p["line"]])]
    usual = float(np.median(whole)) if whole else 0.0
    for k, p in enumerate(ph):
        kind, li, _, pos = lyr.inst[p["inst"]]
        q0 = int(lyr.pos_of[p["words"][0]])
        if k:
            pk, pli, _, _ = lyr.inst[ph[k - 1]["inst"]]
            pend = int(lyr.pos_of[ph[k - 1]["words"][-1]])
            runs_on = (kind == "ref" and lyr.cue_into.get(pos) == (li, q0) and (pk, pli) == ("main", pos)
                       and pend == len(lyr.lines[pos]) - 1 and len(p["words"]) <= 3)
            restarts = (pli == li and pend < len(lyr.lines[li]) - 1 and q0 <= pend
                        and not lyr.comma_after[ph[k - 1]["words"][-1]])
            # the same few words sung twice running, each in less time than
            # a line usually takes: the two make one line of the tune
            twice = (p["inst"] == ph[k - 1]["inst"] and p["words"] == ph[k - 1]["words"]
                     and len(out[-1]["parts"]) == 1 and max(p["end"] - p["start"],
                     ph[k - 1]["end"] - ph[k - 1]["start"]) < short * usual)
            if runs_on or restarts or twice:
                out[-1]["parts"].append(k)
                continue
        out.append({"parts": [k], "line": li, "main": kind == "main"})
    # a filler inside a line goes between its words; between two lines, at
    # the end of the one before (રે, હો, હાં) or the start of the one after
    line_of = {si: i for i, o in enumerate(out) for k in o["parts"] for si in ph[k]["sung"]}
    place = {}
    for k, (f, t) in (fillers or {}).items():
        a, b = line_of.get(k - 1), line_of.get(k)
        if a is not None and (a == b or b is None or f in CLOSES):
            place[("after", k - 1)] = (f, t)
        elif b is not None:
            place[("before", k)] = (f, t)
    cued = [i for i in range(lyr.L) if lyr.cued[i]]
    for o in out:
        items, number = [], None
        for k in o["parts"]:
            p = ph[k]
            for w, t, e, si in zip(p["words"], p["times"], p["ends"], p["sung"]):
                if ("before", si) in place:
                    f, ft = place[("before", si)]
                    items.append((f, None, ft, ft))
                items.append((lyr.words[w][2], w, t, e))
                if ("after", si) in place:
                    f, ft = place[("after", si)]
                    items.append((f, None, ft, ft))
            kind, li, _, _ = lyr.inst[p["inst"]]
            # a verse's last line, sung through to its end
            if numbers and kind == "main" and lyr.cued[li] and \
                    int(lyr.pos_of[p["words"][-1]]) == len(lyr.lines[li]) - 1:
                n = lyr.cues[li].get("num")
                number = _gu_digits(n) if n else _gu_digits(str(cued.index(li) + 1))
        o["items"], o["number"] = items, number
    if split_at_commas:
        cut = []
        for o in out:
            piece = []
            for j, it in enumerate(o["items"]):
                piece.append(it)
                if j < len(o["items"]) - 1 and re.search(r"[,;]$", it[0]):
                    cut.append(dict(o, items=piece, number=None))
                    piece = []
            cut.append(dict(o, items=piece))
        out = cut
    for o in out:
        gu = [it[0] for it in o["items"]]
        if o["number"]:
            gu[-1] += "..." + o["number"]
        o["text"] = " ".join(gu)
    return out


def _gu_digits(n):
    return "".join("૦૧૨૩૪૫૬૭૮૯"[int(ch)] if ch.isascii() and ch.isdigit() else ch for ch in str(n))


# ------------------------------------------------------------ what is written

def transliterate(lines, english, lexicon, style):
    """For each written line, the English for each of its words: from the
    transliteration given, paired word for word (a Gujarati word written as
    two English ones keeps both); else made by gu_translit.py."""
    import gu_translit as gt
    out = []
    for li, ws in enumerate(lines):
        given = english[li] if english else None
        if given:
            pairs = gt.pair_words(" ".join(ws), given, keep_all=True)
            if len(pairs) == len(ws):
                out.append([e for _, e in pairs])
                continue
            print(f"note: line {li + 1}'s transliteration does not pair with its words; "
                  "made one instead", file=sys.stderr)
        out.append([gt.word(w, lexicon, style) for w in ws])
    return out


def _capital(text):
    m = re.search(r"[^\W\d_]", text)
    return text[:m.start()] + text[m.start()].upper() + text[m.start() + 1:] if m else text


def clock(t):
    return "%d:%04.1f" % (t // 60, t % 60)


def doubts(lyr, scorer, ph, sec, costs=COSTS):
    """For each sung phrase, how near the tool came to deciding otherwise:
    the aligner's fit of the phrase and the next as decoded, against the
    phrase sung twice (less what a repeat costs), and against the phrase
    left out. Returns {phrase: (how much better the decoded reading fits,
    which other reading came nearest: "twice" or "without")}. On 140
    kirtans the quarter of lines nearest to another reading held 40% of
    the lines that came out unlike the hand-made copies."""
    c, hold, out = costs, int(costs["hold"]), {}
    ids = lambda k: [lyr.word_ids[x] for x in ph[k]["words"]]
    for k in range(len(ph) - 1):
        f0 = int(ph[k]["start"] / sec)
        f1 = min(scorer.lp.shape[0], int(ph[k + 1]["end"] / sec) + 1)
        if f1 - f0 < 10 or (f1 - f0) * sec > 40:
            continue
        base = _fit_words(scorer, f0, f1, ids(k) + ids(k + 1), hold, c)
        twice = _fit_words(scorer, f0, f1, ids(k) + ids(k) + ids(k + 1), hold, c) - c["repeat"]
        without = _fit_words(scorer, f0, f1, ids(k + 1), hold, c, open_start=True)
        out[k] = (base - max(twice, without), "twice" if twice >= without else "without")
    return out


def build(lyr, ph, out, en_words, filler_en, doubt, title, spellings=None, revised=(), costs=COSTS,
          notes=None, listener=None):
    """The sung lines in Gujarati and in English, with when each word is
    sung, and the same as a kirtan-lyrics file; each line the reviewer
    should listen to again carries why ("review"). notes: more reasons, by
    phrase (where Music Flamingo and the aligner part); listener: who read
    the lines sung, when not the aligner alone."""
    lines, jl = [], []
    for k, o in enumerate(out):
        gu, en, ts = [], [], []
        for g, w, t, _ in o["items"]:
            gu.append(respell(g, spellings or {}))
            ts.append(t)
            en.append(filler_en(g) if w is None else en_words[lyr.inst[lyr.inst_of[w]][1]][int(lyr.pos_of[w])])
        en[0] = _capital(en[0])                   # a sung line starts with a capital
        if o["number"]:
            gu[-1] += "..." + o["number"]
            en[-1] += "..." + _ascii_digits(o["number"])
        parts = [ph[q] for q in o["parts"]]
        start, end = ts[0], max(it[3] for it in o["items"])
        why = []
        near = [doubt[q] for q in o["parts"] if q in doubt and doubt[q][0] < costs["review_doubt"]]
        if near:
            other = min(near)[1]
            why.append("nearly heard as sung twice — a repeat missed or added?" if other == "twice" else
                       "nearly heard as not sung here — sung, or not?")
        if any(q in revised for q in o["parts"]):
            why.append("changed by the second opinion")
        for q in o["parts"]:
            if notes and q in notes and notes[q] not in why:
                why.append(notes[q])
        new_words = [g for g, w, _, _ in o["items"] if w is None]
        if new_words:
            why.append("a word the lyrics do not have: " + " ".join(new_words))
        lines.append({"gu": " ".join(gu), "en": " ".join(en), "line": o["line"], "start": start, "end": end,
                      "whole": len(parts) == 1 and len(parts[0]["words"]) == len(lyr.lines[o["line"]]),
                      "review": why})
        jl.append(dict({
            "id": k + 1, "start": round(start, 3), "end": round(end, 3),
            "gujarati": " ".join(gu), "transliteration": " ".join(en), "meaning": "",
            "words": [{"gu": g, "tr": e, "start": round(t, 3)} for g, e, t in zip(gu, en, ts)],
        }, **({"review": why} if why else {})))
    import sung_lyrics_versions as slv
    kj = {"format": "kirtan-lyrics", "version": 2, "title": title, "timingUnit": "seconds",
          "madeWith": "sung_lyrics.py v" + slv.current()["v"] + (" with " + listener if listener else ""),
          "lines": jl, "displayGroups": [[k + 1] for k in range(len(jl))]}
    return lines, kj


def _ascii_digits(n):
    return "".join(str("૦૧૨૩૪૫૬૭૮૯".index(ch)) if ch in "૦૧૨૩૪૫૬૭૮૯" else ch for ch in str(n))


# a verse's number as build() ends the verse's last line with it: …૧ in the
# Gujarati, …1 in its English
NUMBERED = re.compile(r"\.\.\.(?:[૦-૯]+|[0-9]+)$")


def unnumbered(kj, out=()):
    """The last step when asked (--no-numbers; the stamper's Remove verse
    numbers), after all the rest — the English too: the verses'
    numbers (…૧, …1 in the English) off the lyrics as sung, off the
    kirtan-lyrics file's lines and their last words, and off out (build()'s
    lines). Nothing else changes: the words, the lines, when each is sung and
    the review marks stay as they were made. The book's numbers are still
    read (parse_written), to know where each verse ends."""
    def off(s):
        return NUMBERED.sub("", s) if isinstance(s, str) else s
    for line in kj.get("lines", []):
        for k in ("gujarati", "transliteration"):
            if k in line:
                line[k] = off(line[k])
        for w in line.get("words", []):
            for k in ("gu", "tr"):
                if k in w:
                    w[k] = off(w[k])
    for line in out:
        for k in ("gu", "en"):
            if k in line:
                line[k] = off(line[k])
    return kj


def report(lyr, ph, lines, notify):
    """Which written lines were sung how often, and what is worth a listen."""
    written = lyr.lines
    count = [0] * len(written)
    parts = [0] * len(written)
    for p in ph:
        whole = len(p["words"]) == len(written[p["line"]])
        (count if whole else parts)[p["line"]] += 1
    notify(f"{len(written)} written lines (the refrain {lyr.K}) → {len(lines)} sung lines")
    for li, ws in enumerate(written):
        bits = []
        if count[li] != 1:
            bits.append("sung %d times" % count[li] if count[li] else "not sung")
        if parts[li]:
            bits.append("%d part%s sung on %s own" % (parts[li], "s" if parts[li] > 1 else "", "their" if parts[li] > 1 else "its"))
        if bits:
            notify(f"  line {li + 1}: " + ", ".join(bits))
    unsure = [(k, l) for k, l in enumerate(lines) if l["review"]]
    if unsure:
        notify(f"worth a listen — {len(unsure)} of the {len(lines)} sung lines (marked in the stamper; R goes to the next):")
        for k, l in unsure:
            notify(f"  {clock(l['start'])}  sung line {k + 1}: " + "; ".join(l["review"]))


def self_test():
    """The decoder on a made-up song whose order is known: the refrain, the
    refrain again, a verse with the refrain's second line after it, a line
    sung twice, the last three words of a verse line sung on their own. Letters
    stand in for the aligner: each sung letter is clear for 160 ms, the pace of
    singing. Needs numpy only — not the aligner, not uroman.

    (A part of a line missing only a short first word can come out as the
    whole line: fitting that word into the breath before costs less than
    starting a line part-way. The parts here leave out a longer one.)"""
    global letters_of
    real = letters_of
    letters_of = lambda w: w
    try:
        tokdict = {"-": 0, **{ch: i + 1 for i, ch in enumerate("abcdefghijklmnopqrstuvwxyz")}, "'": 27, "*": 28}
        written = [["sare", "gama"], ["padha", "nisa"], ["rega", "mapa"], ["dhani", "sare", "gaga"],
                   ["mama", "pada"], ["ninidha", "rere", "papa", "dhadha"]]
        sung = [(0, 0, 2), (1, 0, 2), (0, 0, 2), (1, 0, 2), (2, 0, 2), (3, 0, 3), (1, 0, 2),
                (4, 0, 2), (4, 0, 2), (5, 0, 4), (5, 1, 4), (1, 0, 2)]
        frames, voiced = [], []
        def put(row, n, v):
            for _ in range(n):
                frames.append(row); voiced.append(v)
        quiet = np.full(29, -8.0, dtype=np.float32); quiet[0] = -0.05
        put(quiet, 30, 0.0)
        for li, a, b in sung:
            for w in written[li][a:b]:
                for ch in w:
                    row = np.full(29, -8.0, dtype=np.float32); row[tokdict[ch]] = -0.1; row[0] = -3.0
                    put(row, 8, 1.0)
                put(quiet, 3, 0.0)
            put(quiet, 25, 0.0)
        em = np.stack(frames)
        lyr = Lyrics(written, tokdict, min_frames=int(COSTS["hold"]))
        path = decode(lyr, Scorer(em, tokdict, np.array(voiced), COSTS), COSTS)
        got = [(p["line"], int(lyr.pos_of[p["words"][0]]), int(lyr.pos_of[p["words"][-1]]) + 1)
               for p in phrases(lyr, sung_words(lyr, path, 0.02))]
    finally:
        letters_of = real
    ok = got == sung
    print("self-test:", "the order sung comes back exactly" if ok else f"expected {sung}, got {got}")
    parsed, numbers = parse_test(), numbers_test()
    return parsed and numbers and ok


def numbers_test():
    """The last step on a made-up kirtan-lyrics file: the verses' numbers
    come off the lines and their last words, Gujarati and English — one
    number or two, after a semicolon, on a filler — and nothing else does:
    not a held note (એ…), not dots without a number, not a time or a mark."""
    import copy
    def line(gu, tr, starts, review=None):
        d = {"id": 1, "start": starts[0], "end": starts[-1] + 1, "gujarati": gu, "transliteration": tr,
             "meaning": "", "words": [{"gu": g, "tr": e, "start": t} for g, e, t in zip(gu.split(), tr.split(), starts)]}
        return dict(d, review=review) if review else d
    made = {"format": "kirtan-lyrics", "lines": [
        line("કખ ગઘ ચછ...૧", "Kakh gagh chachh...1", [1.0, 1.5, 2.0], ["nearly heard as sung twice"]),
        line("જઝ; ટઠ;...૧૨", "Jaz; ṭaṭh;...12", [3.0, 3.25]),
        line("ડઢ તથ રે...૩", "Ḍaḍh tath re...3", [4.0, 4.5, 5.0]),
        line("એ… પફ બભ...", "E… paph babh...", [6.0, 6.5, 7.0]),
        line("મય ૨ રલ", "May 2 ral", [8.0, 8.5, 9.0])]}
    want = copy.deepcopy(made)
    for ln, (gu, tr) in zip(want["lines"][:3], [("કખ ગઘ ચછ", "Kakh gagh chachh"), ("જઝ; ટઠ;", "Jaz; ṭaṭh;"),
                                                 ("ડઢ તથ રે", "Ḍaḍh tath re")]):
        ln["gujarati"], ln["transliteration"] = gu, tr
        ln["words"][-1]["gu"], ln["words"][-1]["tr"] = gu.split()[-1], tr.split()[-1]
    out = [{"gu": l["gujarati"], "en": l["transliteration"], "start": l["start"]} for l in made["lines"]]
    out_want = [{"gu": l["gujarati"], "en": l["transliteration"], "start": l["start"]} for l in want["lines"]]
    unnumbered(made, out)
    ok = made == want and out == out_want
    print("numbers test:", "the verses' numbers come off, and nothing else" if ok else
          f"expected {want['lines']}, got {made['lines']}")
    return ok


def parse_test():
    """The book's marks, read on made-up lines: a title, the refrain to ટેક,
    a cue naming the refrain's word (…કખ…૧), a held note inside a line
    (એ…), a repeat mark (૨) and a verse's number on a line of its own; and
    the transliteration paired through all of it. Then the marks of another
    book: the refrain's word cut short (ટઠ૦), a number after one dot (રે.૩).
    Then a held note inside the refrain with the words after it sung (…એ વર
    મુને..ટેક), a verse going back into it at a filler and a word (…એ વર..૧),
    the filler sung too, and a cue before ટેક naming a word from further back
    (…વશ…ટેક)."""
    gu = ("# a title\nકખ ગઘ, ચછ જઝ;\nટઠ ડઢ તથ...ટેક\nપફ બભ, મય રલ;\nવશ ષસ હળ.....કખ...૧\n"
          "એ... નમ ધપ, તક;\nગમ ચલ સર (૨)\n........ ૨\n")
    en = ("# a title\nKakh gagh, chachh jajh;\nṭaṭh ḍaḍh tath...Ṭek\nPaph babh, may ral;\n"
          "vash shas haḷ.....Kakh...1\nE... nam dhap, tak;\ngam chal sar (2)\n........ 2\n")
    w = parse_written(gu)
    want = [["કખ", "ગઘ,", "ચછ", "જઝ;"], ["ટઠ", "ડઢ", "તથ"], ["પફ", "બભ,", "મય", "રલ;"], ["વશ", "ષસ", "હળ"],
            ["એ", "નમ", "ધપ,", "તક;"], ["ગમ", "ચલ", "સર"]]
    kinds = [c and (c["kind"], c.get("num")) for c in w.cues]
    e = parse_english(en, w)
    ok = (list(w) == want and w.refrain == 2 and w.commas[0] == {1} and
          kinds == [None, ("tek", None), None, ("words", "૧"), None, ("num", "૨")] and
          e == ["Kakh gagh, chachh jajh;", "ṭaṭh ḍaḍh tath", "Paph babh, may ral;", "vash shas haḷ",
                "E nam dhap, tak;", "gam chal sar"])
    # as Kirtan Niyamavali prints them: the refrain's word cut short (ટઠ૦) and
    # a verse's number after a single dot (રે.૩)
    w2 = parse_written("ટઠ ડઢ તથ...\nટઠ૦ ટેક\nપફ બભ મય રે.૩\nવશ ષસ હળ........ટઠ૦ ૪\n")
    ok = ok and list(w2) == [["ટઠ", "ડઢ", "તથ"], ["પફ", "બભ", "મય", "રે"], ["વશ", "ષસ", "હળ"]] and \
        w2.refrain == 1 and [c and (c["kind"], c.get("num")) for c in w2.cues] == [("tek", None), ("num", "૩"), ("words", "૪")]
    w3 = parse_written("કખ ગઘ;\nટઠ ડઢ... એ વર મુને..ટેક\nપફ બભ;\nવશ ષસ.....એ વર..૧\nમય રલ.....વશ...ટેક\n")
    global letters_of
    real = letters_of
    letters_of = lambda w: "a"
    try:
        into = Lyrics(w3, {"a": 1}, refrain=w3.refrain).cue_into
    finally:
        letters_of = real
    ok = ok and list(w3) == [["કખ", "ગઘ;"], ["ટઠ", "ડઢ", "એ", "વર", "મુને"], ["પફ", "બભ;"], ["વશ", "ષસ"], ["મય", "રલ"]] and \
        [c and c["kind"] for c in w3.cues] == [None, "tek", None, "words", "tek"] and into.get(3) == (1, 2)
    print("self-test:", "the book's marks are read as such" if ok else
          f"marks misread: {list(w)} {kinds} {e} {list(w2)} {list(w3)} {into}")
    return ok


def main(argv=None):
    args = sys.argv[1:] if argv is None else argv
    import sung_lyrics_versions as slv
    if slv.cli(args):
        return
    if args == ["--self-test"]:
        sys.exit(0 if self_test() else 1)
    if args[:1] == ["--learn-spellings"]:
        # --learn-spellings OUT.json ORIGINAL SUNG [ORIGINAL SUNG ...]
        if len(args) < 4 or len(args) % 2:
            sys.exit("usage: sung_lyrics.py --learn-spellings OUT.json ORIGINAL SUNG [ORIGINAL SUNG ...]")
        files = [Path(f).read_text(encoding="utf-8") for f in args[2:]]
        table = learn_spellings(list(zip(files[0::2], files[1::2])))
        Path(args[1]).write_text(json.dumps({"spellings": table}, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
        print(f"{len(table)} words spelled as the copies spell them, written to {args[1]}", file=sys.stderr)
        return
    ap = argparse.ArgumentParser(
        description="The lyrics as they are sung, from the lyrics as written and the recording. "
                    f"This is {slv.label()}: --version, and --whats-new for what every version brought.")
    ap.add_argument("song", help="the recording (mp3, m4a, wav…)")
    ap.add_argument("lyrics", help="the written lyrics, one line per line, as the book prints them "
                                   "(a text file, or a Word .docx of the one kirtan)")
    ap.add_argument("--english", help="their transliteration, one line per Gujarati line "
                                      "(without it, gu_translit.py makes one)")
    ap.add_argument("--lexicon", help="words already transliterated (gu_translit.py learn)")
    ap.add_argument("--long-vowels", action="store_true", help="transliterate the long ī and ū")
    ap.add_argument("--split-endings", action="store_true", help="transliterate endings as words (murti mā)")
    ap.add_argument("--refrain", type=int,
                    help="how many written lines the refrain is (default: through the line marked ટેક, else 2)")
    ap.add_argument("--split-at-commas", action="store_true",
                    help="each part of a line between commas on a line of its own, as some kirtans are written")
    ap.add_argument("--no-numbers", action="store_true",
                    help="take the verses' numbers (…૧) off the lyrics as sung: a last step, after all the rest")
    ap.add_argument("--fillers", action="store_true",
                    help="also listen for the words singers add between the written ones (હો, રે, જી, બાપા…)")
    ap.add_argument("--second-opinion", action="store_true",
                    help="have Meta's Gujarati model (downloads ~4 GB once) weigh where each sung phrase "
                         "starts and ends, with the aligner; each phrase it changes is listed with its time")
    ap.add_argument("--added-words", action="store_true",
                    help="have Meta's Gujarati model (downloads ~4 GB once) listen for words sung that the "
                         "lyrics do not have, and write in those it is sure of; each is listed with its time")
    ap.add_argument("--flamingo", action="store_true",
                    help="have NVIDIA's Music Flamingo (llama.cpp, a 5.4 GB model; see sung_flamingo.py) write "
                         "out what is sung, and take the lines sung from it, the chorus included; slower")
    ap.add_argument("--flamingo-cpu", action="store_true",
                    help="Music Flamingo on the CPU: about three times the song's length, the GPU's memory free")
    ap.add_argument("--spellings", help="spell the original's words as in this table (default: "
                                         "sung_lyrics_spellings.json beside this file; 'none' keeps the original's)")
    ap.add_argument("--costs", help="decode with a stored stage's settings (its name in sung_lyrics_stages.json) "
                                     "or those in a .json file; default: the best stage's, as in this file")
    ap.add_argument("--no-separate", action="store_true",
                    help="listen to the mix as it is, without separating the voice (faster, less accurate)")
    ap.add_argument("--out-dir", help="where to write (default: next to the song)")
    ap.add_argument("--cache-dir", help="keep what the aligner heard here, to run again without it")
    args = ap.parse_args(args)
    notify = lambda m: print(m, file=sys.stderr)
    notify(slv.label())
    import gu_translit as gt
    try:
        r = make_sung(args.song, read_text(args.lyrics), read_text(args.english) if args.english else None,
                      separate=not args.no_separate, cache_dir=args.cache_dir, notify=notify,
                      refrain=args.refrain, split_at_commas=args.split_at_commas, costs=load_costs(args.costs),
                      spellings=load_spellings(args.spellings),
                      lexicon=gt.Lexicon.load(args.lexicon) if args.lexicon else None,
                      style=gt.Style(args.long_vowels, args.split_endings), fillers=args.fillers,
                      added_words=args.added_words, opinion=args.second_opinion,
                      flamingo=args.flamingo or args.flamingo_cpu, flamingo_cpu=args.flamingo_cpu)
    except ValueError as e:
        sys.exit(f"{e} in {args.lyrics}")
    out, kj, title = r["out"], r["kirtan"], r["title"]
    if args.no_numbers:
        unnumbered(kj, out)                 # the last step: the verses' numbers (…૧) off
    folder = Path(args.out_dir) if args.out_dir else Path(args.song).parent
    folder.mkdir(parents=True, exist_ok=True)
    (folder / f"{title}_sung.txt").write_text("\n".join(l["gu"] for l in out) + "\n", encoding="utf-8")
    (folder / f"{title}_sung_en.txt").write_text("\n".join(l["en"] for l in out) + "\n", encoding="utf-8")
    (folder / f"{title}_sung.json").write_text(json.dumps(kj, ensure_ascii=False, indent=2), encoding="utf-8")
    report(r["lyr"], r["ph"], out, notify)
    notify(f"wrote {title}_sung.txt, {title}_sung_en.txt and {title}_sung.json in {folder}")


def make_sung(song, lyrics, english=None, separate=True, cache_dir=None, notify=None, refrain=None,
              split_at_commas=False, costs=None, spellings=None, lexicon=None, style=None, fillers=False,
              added_words=False, opinion=False, title=None, flamingo=False, flamingo_cpu=False):
    """The whole of it, for whoever calls: the lyrics as written (text, as the
    book prints them) and the recording in; the lyrics as sung out. english is
    the transliteration of the written lines, if there is one. Returns
    {"out": the sung lines, "kirtan": the kirtan-lyrics file (with each line
    worth a listen marked), "lyr", "ph", "title"}. opinion is --second-opinion;
    flamingo takes the lines sung from Music Flamingo's transcript
    (sung_flamingo.py) instead of the decoder, which then only says where
    the two part. Raises ValueError when the lyrics have no Gujarati lines."""
    import gu_translit as gt
    notify = notify or (lambda m: None)
    if flamingo:
        import sung_flamingo
        sung_flamingo.runtime()             # not there: say so now, not after the aligner has listened
    costs = dict(COSTS, **(costs or {}))
    lines = parse_written(lyrics, refrain)
    if not lines:
        raise ValueError("no Gujarati lines")
    written_en = parse_english(english, lines) if english and english.strip() else None
    style = style or gt.Style(False, False)
    en_words = transliterate(lines, written_en, lexicon, style)

    em, tokdict, sec, voiced = song_emissions(song, separate, cache_dir, notify)
    lyr = Lyrics(lines, tokdict, refrain=lines.refrain, min_frames=int(costs["hold"]))
    notify(f"finding how the {len(lines)} written lines were sung…")
    scorer = Scorer(em, tokdict, voiced, costs)
    path = decode(lyr, scorer, costs)
    sung = sung_words(lyr, path, sec)
    ph = phrases(lyr, sung)
    notes, heard_fill, listener = {}, {}, None
    if flamingo:
        import sung_flamingo as sf
        text = sf.transcribe(song, cache_dir, notify, cpu=flamingo_cpu)
        runs, _ = sf.walk(sf.heard_words(text), [list(l) for l in lines])
        heard, heard_fill = sf.phrases(lyr, runs, em, sec) if runs else ([], {})
        if heard:
            notes = sf.differences(lyr, heard, ph)
            ph, listener = heard, "Music Flamingo"
            # the words as sung, in the order Music Flamingo heard them
            sung = [(w, t, e) for p in ph for w, t, e in zip(p["words"], p["times"], p["ends"])]
            notify(f"Music Flamingo: {len(ph)} sung lines; where it and the aligner part is marked "
                   f"({len(notes)})")
        else:
            notify("Music Flamingo's transcript matched none of the lines; the aligner's reading is kept")
    fill = find_fillers(scorer, lyr, sung, sec, costs) if fillers else {}
    fill = {**heard_fill, **fill}
    added, revised = {}, []
    if opinion and listener:
        notify("--second-opinion is for the aligner's own reading; with Music Flamingo it is left out")
        opinion = False
    if added_words or opinion:
        notify("listening again, with Meta's Gujarati model…")
        gem, gtok, gsec, _ = song_emissions(song, separate, cache_dir, notify, "gujarati")
        if opinion:
            ph, revised = second_opinion(ph, lyr, scorer, gem, gtok, sec, costs)
        if added_words:
            added = find_new_words(heard_words(gem, gtok, gsec), sung, lyr, sure=costs.get("new_word_sure", 0.9))
            fill = {**fill, **added}
    shaped = format_lines(lyr, ph, split_at_commas=split_at_commas, fillers=fill or None, short=costs["short"])
    title = title or Path(song).stem
    out, kj = build(lyr, ph, shaped, en_words, lambda f: gt.word(f, lexicon, style),
                    doubts(lyr, scorer, ph, sec, costs), title, spellings,
                    revised=set(revised), costs=costs, notes=notes, listener=listener)
    return {"out": out, "kirtan": kj, "lyr": lyr, "ph": ph, "title": title, "added": added}


def voicing(audio, frames):
    """For each aligner frame, how likely it is that someone is singing,
    from the loudness of the (separated) voice: 0 well below the song's
    singing level, 1 at it."""
    hop = len(audio) / max(1, frames)
    idx = (np.arange(frames) * hop).astype(np.int64)
    win = 400
    sq = np.concatenate(([0.0], np.cumsum(audio.astype(np.float64) ** 2)))
    a = np.clip(idx, 0, len(audio))
    b = np.clip(idx + win, 0, len(audio))
    rms = np.sqrt((sq[b] - sq[a]) / np.maximum(1, b - a))
    db = 20 * np.log10(rms + 1e-7)
    loud = np.percentile(db, 90)
    # singing sits within 25 dB of the song's loud parts; a soft edge either side
    return 1 / (1 + np.exp(-(db - (loud - 25)) / 3))


def song_emissions(song, separate, cache_dir, notify, model="aligner"):
    """What the listening model hears in the song (voice separated first,
    unless not), kept in cache_dir to run again without it: the model's
    letters frame by frame, and the separated voice itself, so that another
    model can listen without separating it again."""
    key = voice = None
    if cache_dir:
        h = hashlib.sha1(Path(song).read_bytes()).hexdigest()[:16]
        key = Path(cache_dir) / f"{h}{'-v' if separate else ''}{'-guj' if model == 'gujarati' else ''}.npz"
        voice = Path(cache_dir) / f"{h}-voice.flac" if separate else None
        if key.exists():
            z = np.load(key, allow_pickle=True)
            return z["em"], z["dict"].item(), float(z["sec"]), z["voiced"]
    if voice is not None and voice.exists():
        import soundfile
        audio = soundfile.read(str(voice), dtype="float32")[0]
    else:
        src, tmp = song, None
        if separate:
            src, tmp = isolate_vocals(song, notify)
        try:
            audio = load_audio(src)
        finally:
            if tmp:
                shutil.rmtree(tmp, ignore_errors=True)
        if voice is not None:
            try:
                import soundfile
                voice.parent.mkdir(parents=True, exist_ok=True)
                soundfile.write(str(voice), audio, SR, subtype="PCM_16")
            except ImportError:
                pass
    notify("listening…")
    em, tokdict, sec = (emissions_gujarati if model == "gujarati" else emissions)(audio, notify)
    voiced = voicing(audio, em.shape[0])
    if key:
        key.parent.mkdir(parents=True, exist_ok=True)
        np.savez(key, em=em, dict=np.array(tokdict, dtype=object), sec=sec, voiced=voiced)
    return em, tokdict, sec, voiced


if __name__ == "__main__":
    main()
