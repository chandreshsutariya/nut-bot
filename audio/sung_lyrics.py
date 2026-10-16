#!/usr/bin/env python3
"""
sung_lyrics.py — the lyrics as they are sung, made from the lyrics as written.

A kirtan's written lyrics hold each line once. The singer does not: the
refrain comes back after every verse, a line is sung twice, half a line is
taken up again, an opening phrase is sung on its own before the line it
belongs to. This listens to the recording and writes the lyrics in the order
they are actually sung — every repeat, every return, every fragment — one
sung phrase to a line, ready for stamper.html.

    python3 sung_lyrics.py song.mp3 original.txt
    python3 sung_lyrics.py song.mp3 original.txt --english original_en.txt
    python3 sung_lyrics.py song.mp3 original.txt --refrain 1     # the refrain is one line
    python3 sung_lyrics.py --self-test                           # numpy alone: is the decoder sound?

original.txt is the written lyrics, one line per line, the refrain first;
blank lines and verse numbers (૧, ॥૨॥, 3.) are ignored. A sung line is a
written line, or the part of one the singer sang on its own: to have shorter
lines, break the written ones there. --english is the transliteration, one
line per Gujarati line, word for word; without it gu_translit.py makes one.

Writes, next to the song (or into --out-dir):
    <song>_sung.txt      the Gujarati, one sung line a line
    <song>_sung_en.txt   its transliteration, line for line
    <song>_sung.json     both, in the kirtan-lyrics format, with when each
                         line and word is sung — "Load project / SRT" opens it

and prints which written lines were repeated, and which sung lines are
worth a listen. Times in the .json are where the words were heard — rough;
Auto stamp or the stamper itself makes them exact.

How: Meta's MMS aligner (torchaudio MMS_FA, the one align_lyrics.py uses)
scores, every 20 ms, how likely each letter is. The written lyrics are made
into a path through their own letters, line after line, with jumps added —
back to any word of the same line or an earlier one, on to any later line,
into and out of a line part-way — each at a cost. The best path through the
recording is the order the lines were sung in: a jump is only taken where
the singing pays for it.

The voice is first separated from the music with demucs — on the kirtans
made by hand that is the difference between one sung line in eight wrong
and one in seventeen — so a song takes a minute or two; --no-separate skips it.

Nothing else changes: align_lyrics.py, the server and the page are untouched.
Needs torch, torchaudio, uroman, numpy and demucs (requirements.txt), and ffmpeg.
"""

import argparse
import hashlib
import json
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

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
    "enter": 100.0,    # into a line part-way
    "exit": 40.0,      # out of a line before its end
    "start": 20.0,     # the first sung word is not the first written one
    "gap": 2.5,        # a frame of singing left unexplained (per frame)
    "sil": 3.0,        # a frame of silence inside a word (per frame)
    "hold": 3,         # the fewest frames (20 ms each) a letter is sung for
}

GU_LETTER = re.compile(r"[઀-૿]")


# ----------------------------------------------------------------- the text

def read_lines(path):
    """The written lines, each a list of words as written. Lines without a
    Gujarati letter — verse numbers, markers — are dropped, and so are words
    without one (a lone ॥૨॥)."""
    out = []
    for raw in Path(path).read_text(encoding="utf-8").splitlines():
        words = [w for w in raw.split() if GU_LETTER.search(w)]
        if words:
            out.append(words)
    return out


def read_english(path, count):
    """The transliteration, one line per Gujarati line, as text. Lines
    without a letter (a verse number) are dropped, as they are from the
    Gujarati."""
    raw = [l.strip() for l in Path(path).read_text(encoding="utf-8").splitlines()
           if re.search(r"[^\W\d_]", l)]
    if len(raw) != count:
        print(f"note: {len(raw)} English lines for {count} Gujarati lines — "
              "paired in order as far as they go", file=sys.stderr)
    return [raw[i] if i < len(raw) else None for i in range(count)]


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


# ---------------------------------------------------------------- the sound

def load_audio(path):
    """16 kHz mono float32, through ffmpeg."""
    cmd = ["ffmpeg", "-nostdin", "-v", "error", "-i", str(path), "-ac", "1", "-ar", str(SR),
           "-f", "f32le", "-"]
    try:
        raw = subprocess.run(cmd, capture_output=True, check=True).stdout
    except FileNotFoundError:
        sys.exit("ffmpeg is not installed (brew install ffmpeg / sudo apt install ffmpeg)")
    except subprocess.CalledProcessError as e:
        sys.exit("ffmpeg could not read the song: " + e.stderr.decode(errors="replace").strip())
    return np.frombuffer(raw, dtype=np.float32).copy()


def isolate_vocals(path, notify):
    """The voice alone, through demucs. Returns a path in a temp directory."""
    tmp = Path(tempfile.mkdtemp(prefix="sung_vocals_"))
    notify("separating the voice with demucs (a few minutes)…")
    try:
        subprocess.run([sys.executable, "-m", "demucs", "--two-stems", "vocals", "--mp3",
                        "-o", str(tmp), str(path)], check=True, capture_output=True)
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
        _mms.update(model=model, dict=bundle.get_dict(star="*"))
    model = _mms["model"]
    wav = torch.from_numpy(audio).unsqueeze(0)
    # in 30 s pieces — attention grows with the square of the length — and
    # the emissions are frame by frame, so the pieces join as they are
    chunk, out = 30 * SR, []
    with torch.inference_mode():
        for off in range(0, wav.size(1), chunk):
            piece = wav[:, off:off + chunk]
            if piece.size(1) < 400:
                break
            em, _ = model(piece)
            out.append(em[0])
    em = torch.cat(out, 0).numpy().astype(np.float32)
    return em, _mms["dict"], wav.size(1) / SR / em.shape[0]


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
                        A[a, b] = -c["detour"]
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
        blank, star = tokdict["-"], tokdict.get("*")
        self.c = costs
        keep = [i for i in range(em.shape[1]) if i not in (blank, star)]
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
    exit_cost = np.where(lyr.last_in_line, 0, -c["exit"]).astype(np.float32)
    enter_cost = np.where(lyr.pos_of > 0, -c["enter"], 0).astype(np.float32)
    table = lyr.table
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
        jump = np.maximum(cross, same)
        src = np.where(cross >= same, cross_src, same_src)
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
    for w, a, b in sung:
        n = int(lyr.inst_of[w])
        if out and out[-1]["inst"] == n and out[-1]["words"][-1] == w - 1:
            out[-1]["words"].append(w)
            out[-1]["times"].append(a)
            out[-1]["end"] = b
        else:
            out.append({"inst": n, "line": lyr.inst[n][1], "words": [w], "times": [a], "start": a, "end": b})
    return out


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
        made = [gt.word(w, lexicon, style) for w in ws]
        made[0] = _capital(made[0])               # a written line starts with a capital
        out.append(made)
    return out


def _capital(text):
    m = re.search(r"[^\W\d_]", text)
    return text[:m.start()] + text[m.start()].upper() + text[m.start() + 1:] if m else text


def clock(t):
    return "%d:%04.1f" % (t // 60, t % 60)


def margins(lyr, scorer, path, sec, ph):
    """For each sung line, how much better it fits the singing than calling
    it singing that is not the lyrics, per frame. Lines that only just win
    are the ones worth a listen."""
    out = []
    for p in ph:
        a, b = int(p["start"] / sec), min(len(path), int(p["end"] / sec) + 1)
        fit = np.mean([scorer.emit(lyr, t)[path[t]] for t in range(a, b)])
        gap = np.mean([-COSTS["gap"] * scorer.v[t] for t in range(a, b)])
        out.append(float(fit - gap))
    return out


def build(lyr, ph, en_words, margin, title):
    """The sung lines: text, English, times, and a kirtan-lyrics file."""
    lines, jl = [], []
    for k, p in enumerate(ph):
        li = p["line"]
        qs = [int(lyr.pos_of[w]) for w in p["words"]]
        gu = [lyr.lines[li][q] for q in qs]
        en = [en_words[li][q] for q in qs]
        whole = len(qs) == len(lyr.lines[li])
        lines.append({"gu": " ".join(gu), "en": " ".join(en), "line": li, "whole": whole,
                      "start": p["start"], "end": p["end"], "margin": margin[k],
                      "refrain": lyr.inst[p["inst"]][0] == "ref"})
        jl.append({
            "id": k + 1, "start": round(p["start"], 3), "end": round(p["end"], 3),
            "gujarati": " ".join(gu), "transliteration": " ".join(en), "meaning": "",
            "words": [{"gu": g, "tr": e, "start": round(t, 3)} for g, e, t in zip(gu, en, p["times"])],
        })
    kj = {"format": "kirtan-lyrics", "version": 2, "title": title, "timingUnit": "seconds",
          "lines": jl, "displayGroups": [[k + 1] for k in range(len(jl))]}
    return lines, kj


def report(lines, written, notify, unsure_below=0.7):
    """Which written lines were sung how often, and what is worth a listen."""
    count = [0] * len(written)
    parts = [0] * len(written)
    for l in lines:
        (count if l["whole"] else parts)[l["line"]] += 1
    notify(f"{len(written)} written lines → {len(lines)} sung lines")
    for li, ws in enumerate(written):
        bits = []
        if count[li] != 1:
            bits.append("sung %d times" % count[li] if count[li] else "not sung")
        if parts[li]:
            bits.append("%d part%s sung on %s own" % (parts[li], "s" if parts[li] > 1 else "", "their" if parts[li] > 1 else "its"))
        if bits:
            notify(f"  line {li + 1}: " + ", ".join(bits))
    unsure = [(k, l) for k, l in enumerate(lines) if l["margin"] < unsure_below]
    if unsure:
        notify("worth a listen — these only just won over singing that is not the lyrics:")
        for k, l in unsure:
            notify(f"  {clock(l['start'])}  sung line {k + 1} (written line {l['line'] + 1}"
                   f"{'' if l['whole'] else ', part'})")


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
    return ok


def main(argv=None):
    if (sys.argv[1:] if argv is None else argv) == ["--self-test"]:
        sys.exit(0 if self_test() else 1)
    ap = argparse.ArgumentParser(
        description="The lyrics as they are sung, from the lyrics as written and the recording.")
    ap.add_argument("song", help="the recording (mp3, m4a, wav…)")
    ap.add_argument("lyrics", help="the written lyrics, one line per line")
    ap.add_argument("--english", help="their transliteration, one line per Gujarati line "
                                      "(without it, gu_translit.py makes one)")
    ap.add_argument("--lexicon", help="words already transliterated (gu_translit.py learn)")
    ap.add_argument("--long-vowels", action="store_true", help="transliterate the long ī and ū")
    ap.add_argument("--split-endings", action="store_true", help="transliterate endings as words (murti mā)")
    ap.add_argument("--refrain", type=int, default=2, help="how many written lines the refrain is (default 2)")
    ap.add_argument("--no-separate", action="store_true",
                    help="listen to the mix as it is, without separating the voice (faster, less accurate)")
    ap.add_argument("--out-dir", help="where to write (default: next to the song)")
    ap.add_argument("--cache-dir", help="keep what the aligner heard here, to run again without it")
    args = ap.parse_args(argv)
    notify = lambda m: print(m, file=sys.stderr)
    lines = read_lines(args.lyrics)
    if not lines:
        sys.exit("no Gujarati lines in " + args.lyrics)
    english = read_english(args.english, len(lines)) if args.english else None
    import gu_translit as gt
    lexicon = gt.Lexicon.load(args.lexicon) if args.lexicon else None
    style = gt.Style(args.long_vowels, args.split_endings)
    en_words = transliterate(lines, english, lexicon, style)

    em, tokdict, sec, voiced = song_emissions(args.song, not args.no_separate, args.cache_dir, notify)
    lyr = Lyrics(lines, tokdict, refrain=args.refrain, min_frames=int(COSTS["hold"]))
    notify(f"finding how the {len(lines)} written lines were sung…")
    scorer = Scorer(em, tokdict, voiced, COSTS)
    path = decode(lyr, scorer, COSTS)
    sung = sung_words(lyr, path, sec)
    ph = phrases(lyr, sung)
    title = Path(args.song).stem
    out, kj = build(lyr, ph, en_words, margins(lyr, scorer, path, sec, ph), title)

    folder = Path(args.out_dir) if args.out_dir else Path(args.song).parent
    folder.mkdir(parents=True, exist_ok=True)
    (folder / f"{title}_sung.txt").write_text("\n".join(l["gu"] for l in out) + "\n", encoding="utf-8")
    (folder / f"{title}_sung_en.txt").write_text("\n".join(l["en"] for l in out) + "\n", encoding="utf-8")
    (folder / f"{title}_sung.json").write_text(json.dumps(kj, ensure_ascii=False, indent=2), encoding="utf-8")
    report(out, lines, notify)
    notify(f"wrote {title}_sung.txt, {title}_sung_en.txt and {title}_sung.json in {folder}")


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


def song_emissions(song, separate, cache_dir, notify):
    key = None
    if cache_dir:
        h = hashlib.sha1(Path(song).read_bytes()).hexdigest()[:16]
        key = Path(cache_dir) / f"{h}{'-v' if separate else ''}.npz"
        if key.exists():
            z = np.load(key, allow_pickle=True)
            return z["em"], z["dict"].item(), float(z["sec"]), z["voiced"]
    src, tmp = song, None
    if separate:
        src, tmp = isolate_vocals(song, notify)
    try:
        audio = load_audio(src)
    finally:
        if tmp:
            shutil.rmtree(tmp, ignore_errors=True)
    notify("listening…")
    em, tokdict, sec = emissions(audio, notify)
    voiced = voicing(audio, em.shape[0])
    if key:
        key.parent.mkdir(parents=True, exist_ok=True)
        np.savez(key, em=em, dict=np.array(tokdict, dtype=object), sec=sec, voiced=voiced)
    return em, tokdict, sec, voiced


if __name__ == "__main__":
    main()
