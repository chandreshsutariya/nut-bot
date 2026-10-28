#!/usr/bin/env python3
"""
sung_flamingo.py — which written lines were sung, as Music Flamingo hears
them, for sung_lyrics.py --flamingo.

NVIDIA's Music Flamingo is a model that listens to music and writes about
it; asked for the lyrics, it writes out what is sung, line by line, every
time it is sung — the chorus too, which the aligner hears next to nothing
of. Sung Gujarati comes out in Devanagari or Latin letters, spelt as heard,
and with no times. This reads such a transcript as the book's lines: every
word brought to its sounds, the whole walked through the written lines
letter by letter — a letter matched, missed or put in, a jump from the end
of any word to the start of any word, and what is sung between lines that
no line has (હાં, રે, હો…) taken as a filler. The walk's runs are the lines
as sung, each in the book's own words; the aligner then times them on the
song, and sung_lyrics.py lays them out as it lays out its own.

On six kirtans with sung lyrics made by hand, the lines it read, laid out
by sung_lyrics.py, came to 92.9% of the words right, against 84.5% from the
aligner alone — 72% → 91% on a kirtan whose refrain the chorus sings after
every verse; where the aligner was already right it is as good or better.
Lines right, laid out exactly as by hand: 64.9% against 64.4%.

It runs llama.cpp's llama-mtmd-cli with the model in 4 bits (GGUF, about
5.4 GB), on the Mac's GPU — a 3-minute kirtan in about a minute and a half
— or, with --flamingo-cpu (or SL_FLAMINGO_CPU=1), on the CPU — about three
times the song's length, and the GPU's memory left free:
    brew install llama.cpp                     (or build llama.cpp, 0.7 or later)
    hf download mradermacher/music-flamingo-hf-GGUF \\
        music-flamingo-hf.Q4_K_M.gguf music-flamingo-hf.mmproj-Q8_0.gguf \\
        --local-dir ~/.cache/flamingo
SL_FLAMINGO_DIR says where the two files are, SL_LLAMA_MTMD where
llama-mtmd-cli is, when not ~/.cache/flamingo and the PATH (or the build
tools/get-flamingo.sh makes on Linux, in ~/.cache/flamingo/llama.cpp);
SL_FLAMINGO_THREADS how many of the CPU's cores it may take (default up to
8) — on a shared server, fewer leaves the rest answering.

    python3 sung_flamingo.py song.mp3          # the transcript alone
    python3 sung_flamingo.py --self-test       # the reading, on a made-up transcript
"""

import hashlib
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

import jobstop

MODEL_FILE = "music-flamingo-hf.Q4_K_M.gguf"
MMPROJ_FILE = "music-flamingo-hf.mmproj-Q8_0.gguf"
REPO = "mradermacher/music-flamingo-hf-GGUF"
# The plain question, on the whole song, read best on the kirtans measured:
# asked to write each line every time it is sung, it went round and round on
# a whole song, and stopped after a line on a minute of one; a minute at a
# time it also lost whole verses. It may mark a line sung twice "(2)", and on
# a few songs it writes a lyrics sheet instead (each line once, the verses
# numbered) — the lines worth a listen then show where it and the aligner part.
PROMPT = "Transcribe the lyrics of this song."
PART = 480                  # the song in one run up to 8 minutes (the model hears at most 10), else in
                            # pieces of about that, cut where the singing pauses
RATE = 2.0                  # words a second no kirtan is sung faster than: more is the model looping
METHOD = "whole-v1"         # how the transcript is made (in the cache's name)
JUMP = 2.5                  # the walk: leaving one place in the lines for another
FILL = 0.8                  # a letter sung between lines that no line has
LEAVE = 1.0                 # and leaving a line before its last word: lines are sung to their end


# ------------------------------------------------------------- the listening

def model_dir():
    return Path(os.environ.get("SL_FLAMINGO_DIR") or Path.home() / ".cache" / "flamingo")


def runtime():
    """llama-mtmd-cli and the two model files, or why not. llama-mtmd-cli is
    SL_LLAMA_MTMD, else on the PATH, else the one tools/get-flamingo.sh
    builds beside the model (llama.cpp/build/bin, on Linux)."""
    d = model_dir()
    built = d / "llama.cpp" / "build" / "bin" / "llama-mtmd-cli"
    cli = os.environ.get("SL_LLAMA_MTMD") or shutil.which("llama-mtmd-cli") or (str(built) if built.exists() else None)
    model, mmproj = d / MODEL_FILE, d / MMPROJ_FILE
    missing = []
    if not cli:
        missing.append("llama.cpp's llama-mtmd-cli (tools/get-flamingo.sh, or brew install llama.cpp)")
    for f in (model, mmproj):
        if not f.exists():
            missing.append(f"{f} (hf download {REPO} {f.name} --local-dir {d})")
    if missing:
        raise RuntimeError("Music Flamingo needs " + "; and ".join(missing))
    return cli, model, mmproj


def available():
    try:
        runtime()
        return True
    except RuntimeError:
        return False


def transcribe(song, cache_dir=None, notify=None, cpu=False):
    """What Music Flamingo hears sung in the song (the recording as it is,
    music and all — it was taught on songs), kept in cache_dir by the song's
    fingerprint so a second run does not listen again."""
    notify = notify or (lambda m: None)
    cpu = cpu or os.environ.get("SL_FLAMINGO_CPU") == "1"
    key = None
    if cache_dir:
        h = hashlib.sha1(Path(song).read_bytes()).hexdigest()[:16]
        tag = hashlib.sha1((PROMPT + METHOD).encode()).hexdigest()[:6]
        key = Path(cache_dir) / f"{h}-flamingo-{tag}.txt"
        if key.exists():
            return key.read_text(encoding="utf-8")
    cli, model, mmproj = runtime()
    import sung_lyrics as sl
    audio = sl.load_audio(song)
    tmp = Path(tempfile.mkdtemp(prefix="flamingo_"))
    texts = []
    try:
        cuts = parts(audio, sl.SR)
        for k, (a, b) in enumerate(cuts):
            wav = tmp / f"part{k}.wav"
            write_wav(wav, audio[a:b], sl.SR)
            notify(f"Music Flamingo is listening ({k + 1} of {len(cuts)})…")
            secs = (b - a) / sl.SR
            n_out = int(6 * secs) + 64                         # room for every word, not for going round
            ctx = (int(25 * secs + n_out + 512) // 1024 + 1) * 1024   # its 25 audio tokens a second, and the answer
            r = jobstop.run([str(cli), "-m", str(model), "--mmproj", str(mmproj), "--audio", str(wav),
                                "-p", PROMPT, "-n", str(n_out), "-c", str(ctx), "--temp", "0",
                                "-ngl", "0" if cpu else "99", *(["--no-mmproj-offload"] if cpu else []),
                                "-t", str(threads())],
                               # a letter the model was cut off in the middle of is not UTF-8
                               capture_output=True, encoding="utf-8", errors="replace")
            if r.returncode:
                raise RuntimeError("llama-mtmd-cli failed: " + (r.stderr or r.stdout)[-400:])
            texts.append(unloop(answer(r.stdout), secs))
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    text = "\n".join(t for t in texts if t)
    if key:
        key.parent.mkdir(parents=True, exist_ok=True)
        key.write_text(text, encoding="utf-8")
    return text


def write_wav(path, samples, sr):
    """A piece of the song as 16-bit mono WAV, for llama-mtmd-cli — with
    Python's own wave module, so nothing more need be installed."""
    import wave
    import numpy as np
    pcm = (np.clip(samples, -1.0, 1.0) * 32767).astype("<i2").tobytes()
    with wave.open(str(path), "wb") as f:
        f.setnchannels(1)
        f.setsampwidth(2)
        f.setframerate(sr)
        f.writeframes(pcm)


def parts(audio, sr, every=PART, look=20.0):
    """Where to cut the song into pieces of about `every` seconds: at the
    quietest half second within `look` seconds of each mark, so that no word
    is cut in two. Returns [(first sample, end sample)]."""
    import numpy as np
    n = len(audio)
    if n <= (every + look) * sr:
        return [(0, n)]
    hop = sr // 50
    m = n // hop
    rms = np.sqrt(np.mean(audio[:m * hop].reshape(m, hop) ** 2, axis=1) + 1e-12)
    smooth = np.convolve(rms, np.ones(25) / 25, mode="same")            # half a second
    cuts, at = [0], 0
    while (n - at) > (every + look) * sr:
        lo, hi = (at + int((every - look) * sr)) // hop, min(m, (at + int((every + look) * sr)) // hop)
        at = (lo + int(np.argmin(smooth[lo:hi]))) * hop
        cuts.append(at)
    cuts.append(n)
    return list(zip(cuts[:-1], cuts[1:]))


def unloop(text, secs):
    """The transcript of a piece of `secs` seconds without what the model
    wrote on after the singing stopped making sense: no more words than
    RATE a second, and a block of lines written over and over cut back to
    what could have been sung."""
    lines = [l for l in text.splitlines() if l.strip()]
    cap, words, keep = RATE * secs, 0, []
    for l in lines:
        n = len(l.split()) * (2 if re.search(r"\(\s*2\s*\)\s*$", l) else 1)
        if words + n > cap:
            break
        words += n
        keep.append(l)
    # a block of lines written three times running, or one line five times:
    # the model going round — a refrain of several lines comes back after a
    # verse, and a line sung three times running is a kirtan's ending
    for size in range(1, 8):
        i = 0
        while i + 3 * size <= len(keep):
            block = keep[i:i + size]
            reps = 1
            while keep[i + reps * size:i + (reps + 1) * size] == block:
                reps += 1
            if (size >= 2 and reps >= 3) or reps >= 5:
                keep = keep[:i + (2 if size >= 2 else 3) * size] + keep[i + reps * size:]
            i += 1
    return "\n".join(keep)


def threads():
    """How many of the CPU's cores it may use: SL_FLAMINGO_THREADS, else up to 8."""
    try:
        return max(1, int(os.environ["SL_FLAMINGO_THREADS"]))
    except (KeyError, ValueError):
        return min(8, os.cpu_count() or 4)


def answer(out):
    """The model's answer from what llama-mtmd-cli prints (its own messages
    go to stderr; should any come here, what follows the last piece of audio
    it took in is the answer), without the program's own lines."""
    lines = out.splitlines()
    last = max((i for i, l in enumerate(lines) if "batch encoding done" in l), default=-1)
    keep = [l for l in lines[last + 1:]
            if l.strip() and not re.match(r"^\d+\.\d+\.\d+\.\d+ [IWE] |^llama_perf|^ggml_|^main:", l)]
    return "\n".join(keep).strip()


# -------------------------------------------------------------- the reading

_uroman = None


def skel(word):
    """A word's sounds, the same however it is spelt or in whichever letters:
    long and short vowels one, aspiration and doubled letters dropped, the
    retroflex as the dental, the nasal dot before a consonant an n."""
    global _uroman
    if re.search(r"[^\x00-\x7f]", word):
        if _uroman is None:
            import uroman
            _uroman = uroman.Uroman()
        r = _uroman.romanize_string(word).lower()
    else:
        r = word.lower()
    r = re.sub(r"[^a-z]", "", r)
    for a, b in (("ee", "i"), ("oo", "u"), ("aa", "a"), ("ii", "i"), ("uu", "u"), ("w", "v"), ("ph", "f"),
                 ("z", "j"), ("sh", "s"), ("ss", "s"), ("nn", "n"), ("ll", "l"), ("tt", "t"), ("dd", "d"),
                 ("rr", "r")):
        r = r.replace(a, b)
    r = re.sub(r"(?<=[^aeiou])h", "", r)
    r = re.sub(r"m(?=[^aeiou])", "n", r)
    r = re.sub(r"(.)\1+", r"\1", r)
    return r[:-1] if len(r) > 3 and r.endswith("a") else r


def heard_words(text):
    """The transcript's words in order; a line marked (2) is sung twice.
    Verse numbers (।।3।।) and punctuation go."""
    out = []
    for line in text.splitlines():
        line = line.strip()
        if not line:
            continue
        times = 1
        m = re.search(r"\(\s*x?\s*(\d)\s*x?\s*\)\s*$", line)
        if m:
            times, line = int(m.group(1)), line[:m.start()]
        line = re.sub(r"[।॥|]+\s*[\d०-९]*\s*[।॥|]*", " ", line)
        ws = [w for w in re.split(r"[\s,.;:!?\"'()\-–—…]+", line) if w and not w.isdigit()]
        for _ in range(times):
            out.extend(ws)
    return out


def walk(stream, book_words, fill=True):
    """The book's lines the stream of heard words sings, in order: runs
    (written line, first word, word after the last) and, between them,
    ("fill", [heard words]) for what no line has. Returns (runs, cost a
    letter) — the cost says how near the reading came: 0 is every letter."""
    sk = [skel(w) for w in stream]
    S, owner = "", []
    for k, x in enumerate(sk):
        S += x
        owner += [k] * len(x)
    lines = []
    for ws in book_words:
        parts = [skel(w) for w in ws]
        starts, acc = [], 0
        for x in parts:
            starts.append(acc)
            acc += len(x)
        lines.append(("".join(parts), starts, acc))
    INF = 1e18
    boundary = [set(st) | {tot} for _, st, tot in lines]
    G = ("G", 0)

    def fresh():
        d = {b: [INF] * (len(l[0]) + 1) for b, l in enumerate(lines)}
        d["G"] = INF
        return d

    def close(D, i, bp):
        # skipped letters of a line, then the jumps from a word's end
        for b, (L, st, tot) in enumerate(lines):
            row = D[b]
            for p in range(1, len(L) + 1):
                if row[p - 1] + 1 < row[p]:
                    row[p] = row[p - 1] + 1
                    bp[(b, p)] = ("del", i, b, p - 1)
        m, arg = INF, None
        for b, (L, st, tot) in enumerate(lines):
            for p in boundary[b]:
                # a line left before its last word costs a little more: with a
                # word heard a little unlike the book's (aapcho for આપ છો), the
                # walk would as soon put it down as a filler and leave the line
                v = D[b][p] + (0 if p == tot else LEAVE)
                if v < m:
                    m, arg = v, (b, p)
        if arg is None:
            return
        if fill and m + JUMP / 2 < D["G"]:
            D["G"] = m + JUMP / 2
            bp[G] = ("jump", i, arg[0], arg[1])
        for b, (L, st, tot) in enumerate(lines):
            for q in st:
                if m + JUMP < D[b][q]:
                    D[b][q] = m + JUMP
                    bp[(b, q)] = ("jump", i, arg[0], arg[1])
                if fill and D["G"] + JUMP / 2 < D[b][q]:
                    D[b][q] = D["G"] + JUMP / 2
                    bp[(b, q)] = ("jump", i, "G", 0)

    D = fresh()
    for b, (_, st, _) in enumerate(lines):
        for q in st:
            D[b][q] = JUMP
    if fill:
        D["G"] = JUMP / 2
    back = [{}]
    close(D, 0, back[0])
    for i, ch in enumerate(S):
        N, bp = fresh(), {}
        for b, (L, st, tot) in enumerate(lines):
            row, nrow = D[b], N[b]
            for p in range(len(L) + 1):
                v = row[p]
                if v >= INF:
                    continue
                if v + 1 < nrow[p]:                       # a letter heard that the line has not
                    nrow[p] = v + 1
                    bp[(b, p)] = ("ins", i, b, p)
                if p < len(L):
                    c = v + (0 if L[p] == ch else 1)      # the line's letter, or another heard for it
                    if c < nrow[p + 1]:
                        nrow[p + 1] = c
                        bp[(b, p + 1)] = ("sub", i, b, p)
        if fill and D["G"] + FILL < N["G"]:
            N["G"] = D["G"] + FILL
            bp[G] = ("eat", i, "G", 0)
        close(N, i + 1, bp)
        D = N
        back.append(bp)
    m, at = INF, None
    for b in range(len(lines)):
        for p in boundary[b]:
            if D[b][p] < m:
                m, at = D[b][p], (b, p)
    if fill and D["G"] < m:
        m, at = D["G"], G
    if at is None:
        return [], 0.0
    steps, i, node = [], len(S), at
    while True:
        st = back[i].get(node)
        if st is None:
            steps.append((node, None))
            break
        kind, i2, b2, p2 = st
        steps.append((node, i2 if kind == "eat" else None))
        if kind == "jump":
            steps.append(("JUMP", None))
        if kind in ("ins", "sub", "eat"):
            i = i2
        node = G if b2 == "G" else (b2, p2)
    steps.reverse()
    runs, cur, eaten = [], [], []

    def flush():
        nonlocal cur, eaten
        if cur:
            b = cur[0][0]
            ps = [p for _, p in cur]
            st = lines[b][1]
            if max(ps) > min(ps):
                w0 = max(k for k, s0 in enumerate(st) if s0 <= min(ps))
                w1 = max(k for k, s0 in enumerate(st) if s0 < max(ps))
                runs.append((b, w0, w1 + 1))
        if eaten:
            runs.append(("fill", [stream[k] for k in sorted(set(owner[j] for j in eaten))]))
        cur, eaten = [], []

    for node, ate in steps:
        if node == "JUMP":
            flush()
        elif node == G:
            if cur:
                flush()
            if ate is not None:
                eaten.append(ate)
        else:
            if eaten:
                flush()
            cur.append(node)
    flush()
    return runs, m / max(1, len(S))


# Fillers as Music Flamingo writes them in Latin letters (Devanagari ones are
# turned into Gujarati letter for letter); only what sung_lyrics.FILLERS has.
LATIN_FILLERS = {"ha": "હાં", "haa": "હાં", "han": "હાં", "haan": "હાં", "re": "રે", "ho": "હો", "hoo": "હો",
                 "ji": "જી", "jee": "જી", "bapa": "બાપા", "baapa": "બાપા", "he": "હે", "hey": "હે", "e": "એ",
                 "ae": "એ", "o": "ઓ", "oh": "ઓ", "raj": "રાજ", "raaj": "રાજ", "ke": "કે"}


def to_gujarati(word):
    """A Devanagari word in Gujarati letters — the two scripts' letters sit
    in the same order — or a Latin filler; None for anything else."""
    if re.search(r"[ऀ-ॿ]", word):
        g = "".join(chr(ord(c) + 0x180) if "ँ" <= c <= "ॣ" else c for c in word
                    if not "।" <= c <= "॥")
        return g.replace("ઁ", "ં")           # ઁ is written ં here
    return LATIN_FILLERS.get(re.sub(r"[^a-z]", "", word.lower()))


def fillers_of(words, known):
    """The fillers among words heard between lines, as the lyrics write them."""
    out = []
    for w in words:
        g = to_gujarati(w)
        if g and re.sub(r"[^઀-૿]", "", g) in known:
            out.append(re.sub(r"[^઀-૿]", "", g))
    return out


# --------------------------------------------------------- into sung lines

def instances(lyr, runs):
    """Each run as one of the decoder's line instances, as the decoder would
    have it: a verse line is the line itself; a refrain line is the line
    itself while the refrain is first sung (or sung again at once), and the
    refrain's copy after the last verse line sung when the singer goes back
    to it — and stays that copy for the rest of that return."""
    K, L = lyr.K, lyr.L
    j, detour, out = -1, False, []
    for r in runs:
        if r[0] == "fill":
            out.append(r)
            continue
        b, w0, w1 = r
        if b >= K:
            n, j, detour = b, b, False
        elif not detour and b >= j:
            n, j = b, b
        else:
            n, detour = L + max(j, 0) * K + b, True
        out.append((n, b, w0, w1))
    return out


def phrases(lyr, runs, em, sec):
    """The runs as sung phrases of lyr — the shape sung_lyrics.phrases()
    gives — timed by forced alignment of their letters on the aligner's
    emissions; and the fillers heard between them, as format_lines() takes
    them ({index of the sung word they come before: (filler, seconds)})."""
    import numpy as np
    import torch
    import torchaudio
    import sung_lyrics as sl
    known = set(sl.FILLERS)
    plan = []
    for r in instances(lyr, runs):
        if r[0] == "fill":
            plan.append(r)
            continue
        n, b, w0, w1 = r
        ws = [int(lyr.table[n, q]) for q in range(w0, w1) if int(lyr.table[n, q]) < len(lyr.words)]
        if ws:
            plan.append(("run", n, b, ws))
    flat = [wi for it in plan if it[0] == "run" for wi in it[3]]
    if not flat:
        return [], {}
    ids, owner = [], []
    for k, wi in enumerate(flat):
        for t in lyr.word_ids[wi]:
            ids.append(int(t))
            owner.append(k)
    lp = torch.log_softmax(torch.from_numpy(np.ascontiguousarray(em, dtype=np.float32)), dim=-1)
    if len(ids) * 2 > lp.shape[0]:
        raise RuntimeError("more letters heard than the song has room for")
    ali, sc = torchaudio.functional.forced_align(lp[None], torch.tensor([ids], dtype=torch.int32), blank=0)
    first, last = {}, {}
    for s, k in zip(torchaudio.functional.merge_tokens(ali[0], sc[0].exp()), owner):
        first.setdefault(k, s.start)
        last[k] = s.end
    ph, fills, k, pending = [], {}, 0, []
    for it in plan:
        if it[0] == "fill":
            pending += fillers_of(it[1], known)
            continue
        _, n, b, ws = it
        ts = [first[k + i] * sec for i in range(len(ws))]
        es = [(last[k + i] + 1) * sec for i in range(len(ws))]
        if pending:
            for f in pending[:-1]:
                fills.setdefault(k, (f, max(0.0, ts[0] - 0.3)))
            fills[k] = (" ".join(pending), max(0.0, ts[0] - 0.3)) if k not in fills else \
                (fills[k][0] + " " + pending[-1], fills[k][1])
            pending = []
        ph.append({"inst": n, "line": b, "words": ws, "times": ts, "ends": es,
                   "sung": list(range(k, k + len(ws))), "start": ts[0], "end": es[-1]})
        k += len(ws)
    if pending and ph:
        fills[k] = (" ".join(pending), ph[-1]["end"])
    return ph, fills


def decoded_runs(lyr, ph):
    """The decoder's sung phrases as runs, the shape walk() gives."""
    return [(p["line"], int(lyr.pos_of[p["words"][0]]), int(lyr.pos_of[p["words"][-1]]) + 1) for p in ph]


def union(decoded, heard):
    """The decoder's runs, with the runs Music Flamingo heard that the
    decoder did not put in where they were heard. A run of the same line
    over the same words, or most of them, is one run in both; the
    decoder's is kept. Fillers Music Flamingo heard go in too."""
    def same(a, b):
        if a[0] == "fill" or b[0] == "fill" or a[0] != b[0]:
            return False
        lo, hi = max(a[1], b[1]), min(a[2], b[2])
        return hi - lo >= 0.5 * min(a[2] - a[1], b[2] - b[1])
    D, M = decoded, heard
    n, m = len(D), len(M)
    INF = 10 ** 9
    cost = [[INF] * (m + 1) for _ in range(n + 1)]
    back = [[None] * (m + 1) for _ in range(n + 1)]
    cost[0][0] = 0
    for i in range(n + 1):
        for j in range(m + 1):
            c = cost[i][j]
            if c >= INF:
                continue
            if i < n and j < m and same(D[i], M[j]) and c < cost[i + 1][j + 1]:
                cost[i + 1][j + 1], back[i + 1][j + 1] = c, "both"
            if i < n and c + 1 < cost[i + 1][j]:
                cost[i + 1][j], back[i + 1][j] = c + 1, "decoded"
            if j < m and c + (0 if M[j][0] == "fill" else 1) < cost[i][j + 1]:
                cost[i][j + 1], back[i][j + 1] = c + (0 if M[j][0] == "fill" else 1), "heard"
    out, i, j = [], n, m
    while i or j:
        k = back[i][j]
        if k == "both":
            out.append(D[i - 1]); i -= 1; j -= 1
        elif k == "decoded":
            out.append(D[i - 1]); i -= 1
        else:
            out.append(M[j - 1]); j -= 1
    return out[::-1]


def differences(lyr, ph_heard, ph_decoded):
    """The phrases where Music Flamingo's reading and the aligner's part:
    {index in ph_heard: why}, for the reviewer."""
    import difflib
    lab = lambda p: (p["line"], int(lyr.pos_of[p["words"][0]]), int(lyr.pos_of[p["words"][-1]]))
    a, b = [lab(p) for p in ph_heard], [lab(p) for p in ph_decoded]
    notes = {}
    for tag, i1, i2, j1, j2 in difflib.SequenceMatcher(a=a, b=b, autojunk=False).get_opcodes():
        if tag == "equal":
            continue
        for i in range(i1, i2):
            notes[i] = ("Music Flamingo heard this line here; the aligner did not" if tag == "insert" or j1 == j2
                        else "Music Flamingo and the aligner heard this part differently")
        if i1 == i2 and i1 > 0:
            notes.setdefault(i1 - 1, "the aligner heard a line after this that Music Flamingo did not")
    return notes


# ------------------------------------------------------------------ checks

def self_test():
    """The reading on a made-up transcript of made-up lines: a refrain of two
    lines, two verses; the refrain sung twice, each verse followed by the
    refrain's second line, fillers between, a line marked (2), words run
    together and spelt as heard. And a line whose last two words were heard
    as one, spelt otherwise, is still the whole line, not a filler after it."""
    book = [["sare", "gama", "padha"], ["nisa", "rega", "mapa"],
            ["dhani", "sare", "gaga"], ["mama", "pada", "nini"]]
    text = ("sare gama padha\nnisaa regaa mapaa\nsaare gamaa padhaa\nnisa rega mapa\n"
            "dhani saregaga (2)\nhaan re\nnisa rega mapa\nmama paada nini\nho\nnisa rega mapa\n")
    runs, cost = walk(heard_words(text), book)
    got = [r if r[0] != "fill" else ("fill", tuple(r[1])) for r in runs]
    want = [(0, 0, 3), (1, 0, 3), (0, 0, 3), (1, 0, 3), (2, 0, 3), (2, 0, 3), ("fill", ("haan", "re")),
            (1, 0, 3), (3, 0, 3), ("fill", ("ho",)), (1, 0, 3)]
    # મારાં માતા પિતા સગાં આપ છો as uroman spells it, heard "...saga aapcho": still the whole line
    tail, _ = walk(["Mara", "mata", "pita", "saga", "aapcho", "Mune", "murti", "jaghar", "manay"],
                   [["maaraam", "maataa", "pitaa", "sagaam", "aapa", "cho"], ["mune", "muurti", "ja", "ghara", "manaaya"]])
    fill = fillers_of(["haan", "re", "हाँ", "xyz"], {"હાં", "રે"})
    ok = got == want and cost < 0.5 and fill == ["હાં", "રે", "હાં"] and tail == [(0, 0, 6), (1, 0, 5)]
    print("self-test:", "Music Flamingo's transcript is read as the lines sung" if ok else
          f"misread: {got} (cost {cost:.2f}), fillers {fill}, line ends {tail}")
    return ok


def main(argv=None):
    import argparse
    ap = argparse.ArgumentParser(description="What Music Flamingo hears sung in a song (its transcript).")
    ap.add_argument("song", nargs="?")
    ap.add_argument("--cpu", action="store_true", help="on the CPU (slower; keeps the GPU's memory free)")
    ap.add_argument("--cache-dir")
    ap.add_argument("--self-test", action="store_true")
    a = ap.parse_args(argv)
    if a.self_test:
        sys.exit(0 if self_test() else 1)
    if not a.song:
        ap.error("a song, or --self-test")
    print(transcribe(a.song, a.cache_dir, print, cpu=a.cpu))


if __name__ == "__main__":
    main()
