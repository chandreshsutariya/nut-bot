#!/usr/bin/env python3
"""
align_lyrics.py — auto-timestamp lyrics against an audio file (forced alignment).

Made for Gujarati sung content (bhajan / kirtan) but works for any language
Whisper knows. You give it the song and the transcript you already have; it
figures out WHEN each word is sung and writes:

  <song>_word_by_word.srt   one cue per word — import into stamper.html via
                            "Load project / SRT" (maps timings onto loaded words)
  <song>_lines.srt          one cue per transcript line
  <song>_project.json       a complete stamper.html project — audio embedded,
                            every word pre-stamped, line end times filled in,
                            and (from the MMS aligner) when each letter of each
                            word is sung, which times an English word that
                            starts inside a Gujarati one ("Swami narayan").
                            Open with "Load project / SRT"; it loads the audio
                            too. (--no-embed-audio for a small, audio-less file)

One-time setup:
    python3 -m pip install stable-ts
    python3 -m pip install uroman            # enables the MMS aligner (recommended)
    brew install ffmpeg                      # if ffmpeg is missing

Usage:
    python3 align_lyrics.py song.mp3 lyrics.txt
    python3 align_lyrics.py song.mp3 lyrics.txt --model large-v3    # best, slower
    python3 align_lyrics.py song.mp3 lyrics.txt --separate-vocals   # needs demucs

Notes for sung content:
  - The transcript must contain EVERY sung repetition. Bhajans repeat lines —
    if a refrain is sung four times, it must appear four times in the lyrics
    file, or the aligner stretches lines to cover the extra audio.
  - Instruments confuse speech models. If lines get stretched across
    instrumental interludes or pile up at one timestamp, install demucs
    (python3 -m pip install demucs) and re-run with --separate-vocals: the
    alignment then runs on the isolated voice track. Add --vad for extra
    non-speech skipping.
  - The default model is 'medium' — on real sung bhajans it empirically beats
    'large-v3', which tends to smear whole songs into one line. Models
    download once and are cached.
  - Lines that forced alignment loses are automatically recovered by a second
    pass: transcribe the audio and fuzzy-match the transcript onto it.
  - Expect ROUGH timestamps, not perfection — singing stretches words. Do the
    final polish in stamper.html: E to edit a line, I/O to set in/out points,
    arrow keys to nudge with instant replay.
"""

import argparse
import base64
import functools
import json
import mimetypes
import re
import shutil
import subprocess
import sys
import tempfile
from difflib import SequenceMatcher
from pathlib import Path

import jobstop

# ---------------------------------------------------------------- helpers

def norm(s):
    """Word text as whisper may pad it -> comparable form (no spaces/zero-widths)."""
    return re.sub(r"[\s​‌‍﻿]+", "", s)


def fmt_srt(t):
    t = max(0.0, float(t))
    h = int(t // 3600)
    m = int(t // 60) % 60
    s = int(t % 60)
    ms = int(round((t - int(t)) * 1000))
    if ms == 1000:  # rounding overflow
        ms = 0
        s += 1
    return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"


def read_transcript(path):
    """Non-empty lines of the transcript; each line = one subtitle line."""
    text = Path(path).read_text(encoding="utf-8")
    lines = [ln.strip() for ln in text.split("\n") if ln.strip()]
    if not lines:
        sys.exit("Transcript file is empty.")
    return lines


def match_tokens(lines, aligned_words):
    """
    Map whisper's aligned words back onto the transcript's whitespace tokens.

    Whisper may split or merge tokens differently than whitespace does, so we
    walk a per-character timing stream: every normalized character of an
    aligned word carries that word's (start, end). Each transcript token then
    consumes exactly len(norm(token)) characters and takes the first char's
    start and the last char's end.

    Returns [{line, token, start, end}] in transcript order.
    """
    chars = []  # (char, start, end)
    for w in aligned_words:
        for ch in norm(w["word"]):
            chars.append((ch, w["start"], w["end"]))

    flat = [(li, tok) for li, line in enumerate(lines) for tok in line.split()]
    want = sum(len(norm(tok)) for _, tok in flat)
    if want != len(chars):
        print(
            f"warning: transcript has {want} characters but alignment returned "
            f"{len(chars)} — timings may drift near the mismatch.",
            file=sys.stderr,
        )

    out = []
    pos = 0
    last_end = 0.0
    for li, tok in flat:
        n = len(norm(tok))
        seg = chars[pos : pos + n]
        pos += n
        if seg:
            start, end = seg[0][1], seg[-1][2]
        else:  # ran out of aligned chars — keep monotonic placeholders
            start = end = last_end
        if end < start:
            end = start
        last_end = end
        out.append({"line": li, "token": tok, "start": start, "end": end})
    return out


# --------------------------------------------- transcribe-then-match fallback
#
# Forced alignment (model.align) tracks clear singing well but can lose its
# grip mid-stanza on heavily ornamented vocals — it then smears one line
# across the rest of the song and dumps the remaining words at the end.
# Plain transcription usually still hears those stanzas with good times, so
# for lines that fail the sanity check we transcribe once and fuzzy-match the
# transcript lines onto the transcribed words.

def _translit(s):
    """Gujarati block -> Devanagari (fixed codepoint offset) so text matches
    whisper output regardless of which Indic script it chose."""
    return "".join(chr(ord(c) - 0x180) if 0x0A80 <= ord(c) <= 0x0AFF else c for c in s)


def _normtxt(s):
    return re.sub(r"[\s,।॥.!?\-–—'\"]+", "", _translit(s)).lower()


def transcribe_words(model, audio_path, language):
    result = model.transcribe(str(audio_path), language=language, verbose=None)
    return [
        {"word": w.word, "start": float(w.start), "end": float(w.end)}
        for w in result.all_words()
    ]


def dp_match(lines, twords):
    """Assign each transcript line a contiguous, in-order window of transcribed
    words (words may be skipped between lines). Returns {line: (start, end, sim)}."""
    LNORM = [_normtxt(l) for l in lines]
    WNORM = [_normtxt(w["word"]) for w in twords]
    L, W = len(lines), len(twords)
    NEG = -1e9

    @functools.lru_cache(maxsize=None)
    def best(i, j):
        if i == L:
            return 0.0
        if j >= W:
            return NEG
        score = best(i, j + 1)  # skip transcribed word j
        target = max(1, len(LNORM[i]))
        acc = ""
        for b in range(j, min(W, j + 60)):
            acc += WNORM[b]
            if len(acc) > 2.2 * target:
                break
            if len(acc) < 0.4 * target:
                continue
            rest = best(i + 1, b + 1)
            if rest <= NEG / 2 and i < L - 1:
                continue
            sc = SequenceMatcher(None, LNORM[i], acc).ratio() + max(rest, 0)
            score = max(score, sc)
        return score

    out, i, j = {}, 0, 0
    while i < L and j < W:
        target = max(1, len(LNORM[i]))
        acc, pick = "", None
        for b in range(j, min(W, j + 60)):
            acc += WNORM[b]
            if len(acc) > 2.2 * target:
                break
            if len(acc) < 0.4 * target:
                continue
            rest = best(i + 1, b + 1)
            if rest <= NEG / 2 and i < L - 1:
                continue
            sc = SequenceMatcher(None, LNORM[i], acc).ratio() + max(rest, 0)
            if pick is None or sc > pick[0]:
                pick = (sc, b, SequenceMatcher(None, LNORM[i], acc).ratio())
        if pick is not None and pick[0] >= best(i, j + 1):
            out[i] = (twords[j]["start"], twords[pick[1]]["end"], pick[2])
            i, j = i + 1, pick[1] + 1
        else:
            j += 1
    return out


def apply_fallback(lines, matched, bad_lines, dp, min_sim=0.5):
    """Overwrite the timings of failed lines with dp-matched spans, spreading
    word times across the span by character share. Returns lines still bad."""
    unfixed = []
    for li in sorted(bad_lines):
        got = dp.get(li)
        if not got or got[2] < min_sim:
            unfixed.append(li)
            continue
        start, end, _sim = got
        toks = [m for m in matched if m["line"] == li]
        total = sum(len(norm(t["token"])) for t in toks) or 1
        acc = 0
        for t in toks:
            t["start"] = start + (acc / total) * (end - start)
            acc += len(norm(t["token"]))
            t["end"] = start + (acc / total) * (end - start)
            # the letter times came from the alignment that failed here
            t.pop("letters", None)
            t.pop("onsets", None)
    return unfixed


def cross_check(lines, matched, dp, min_sim=0.65, max_diff=2.0):
    """Lines that passed the sanity checks can still be quietly wrong.
    When the transcription match is confident and disagrees with forced
    alignment by more than max_diff seconds, trust the transcription."""
    to_fix = []
    for li, _text, s, _e in line_spans(lines, matched):
        got = dp.get(li)
        if got and got[2] >= min_sim and abs(got[0] - s) > max_diff:
            to_fix.append(li)
    if to_fix:
        apply_fallback(lines, matched, to_fix, dp, min_sim=min_sim)
    return to_fix


def snap_line_starts(lines, matched, audio_path, max_back=1.5, max_fwd=1.0, only=None, quiet=3):
    """Pull each line's start to the nearest vocal onset (silence -> voice)
    in the audio. Whisper times the first word; singers usually open a beat
    earlier, so snapping to the energy onset reads much more accurately.
    only: the lines to snap (default: all); quiet: how many 20 ms frames of
    silence make the voice's coming in an onset. Returns how many lines moved."""
    try:
        import numpy as np
        import whisper
    except ImportError:
        return 0
    sr, hop_s = 16000, 0.02
    a = whisper.load_audio(str(audio_path))
    hop = int(hop_s * sr)
    n = len(a) // hop
    if n < 10:
        return 0
    rms = np.sqrt(np.mean(a[: n * hop].reshape(n, hop) ** 2, axis=1) + 1e-12)
    floor = np.percentile(rms, 15)
    thr = max(floor * 3.0, np.percentile(rms, 60) * 0.15)
    voiced = rms > thr

    moved = 0
    for li, _text, s, _e in line_spans(lines, matched):
        if only is not None and li not in only:
            continue
        fi = int(s / hop_s)
        lo = max(quiet, fi - int(max_back / hop_s))
        hi = min(n - 1, fi + int(max_fwd / hop_s))
        best = None
        for i in range(lo, hi + 1 if not max_fwd else hi):
            # an onset: voiced now, after `quiet` frames of silence (60 ms unless told)
            if voiced[i] and not voiced[i - quiet:i].any():
                t = i * hop_s
                if best is None or abs(t - s) < abs(best - s):
                    best = t
        if best is None or abs(best - s) < 0.06:
            continue
        toks = [m for m in matched if m["line"] == li]
        toks[0]["start"] = best
        for t in toks[1:]:  # keep the line's words monotonic
            if t["start"] < best:
                t["start"] = best
            if t["end"] < t["start"]:
                t["end"] = t["start"]
        if toks[0]["end"] < best:
            toks[0]["end"] = best
        moved += 1
    return moved


def sanity_report(lines, matched):
    """Flag lines whose timings look wrong so the user knows where to fix."""
    bad = []
    spans = line_spans(lines, matched)
    flagged = set()
    for li, text, start, end in spans:
        n = sum(1 for m in matched if m["line"] == li)
        dur = end - start
        if n > 1 and dur < 0.2:
            bad.append((li, "all its words landed on the same instant"))
            flagged.add(li)
        elif dur > 40:
            bad.append((li, f"stretched across {dur:.0f}s — probably absorbed an instrumental gap"))
            flagged.add(li)
    # lines must be in chronological order; flag the minority that break it
    # (longest non-decreasing subsequence of start times = the trusted lines)
    seq = [(li, start) for li, _, start, _ in spans if li not in flagged]
    if len(seq) > 2:
        n = len(seq)
        length = [1] * n
        prev = [-1] * n
        for i in range(n):
            for j in range(i):
                if seq[j][1] <= seq[i][1] and length[j] + 1 > length[i]:
                    length[i], prev[i] = length[j] + 1, j
        k = max(range(n), key=lambda i: length[i])
        keep = set()
        while k != -1:
            keep.add(seq[k][0])
            k = prev[k]
        for li, _start in seq:
            if li not in keep:
                bad.append((li, "out of chronological order with its neighbouring lines"))
    return sorted(bad)


def build_word_srt(matched):
    out = []
    for i, m in enumerate(matched):
        start = m["start"]
        end = m["end"]
        if i + 1 < len(matched):
            end = min(max(end, start + 0.05), matched[i + 1]["start"]) or end
            if end <= start:
                end = start + 0.3
        elif end <= start:
            end = start + 1.0
        out.append(f"{i + 1}\n{fmt_srt(start)} --> {fmt_srt(end)}\n{m['token']}\n")
    return "\n".join(out) + "\n"


def line_spans(lines, matched):
    """[(line_index, text, start, end)] for every line that got timings."""
    spans = []
    for li, line in enumerate(lines):
        toks = [m for m in matched if m["line"] == li]
        if toks:
            spans.append((li, line, toks[0]["start"], toks[-1]["end"]))
    return spans


def build_line_srt(lines, matched):
    spans = line_spans(lines, matched)
    out = []
    for k, (li, text, start, end) in enumerate(spans):
        if k + 1 < len(spans):
            end = min(max(end, start + 0.1), spans[k + 1][2])
        if end <= start:
            end = start + 0.5
        out.append(f"{k + 1}\n{fmt_srt(start)} --> {fmt_srt(end)}\n{text}\n")
    return "\n".join(out) + "\n"


def audio_data_url(path):
    """The audio file as a data URL, same format stamper.html saves itself."""
    mime = mimetypes.guess_type(str(path))[0] or "audio/mpeg"
    data = base64.b64encode(Path(path).read_bytes()).decode("ascii")
    return f"data:{mime};base64,{data}"


def project_word(m):
    """One word of a stamper.html project: text, line, stamp — and, from the
    MMS aligner, its romanised letters `r` with the time each is sung `o`.
    The aligner's frames are 20 ms, so hundredths lose nothing."""
    w = {"t": m["token"], "l": m["line"], "s": round(m["start"], 3)}
    if m.get("onsets"):
        w["r"] = m["letters"]
        w["o"] = [round(t, 2) for t in m["onsets"]]
    return w


def build_project_json(lines, matched, audio_name, audio_url=None):
    """A stamper.html project: every word stamped, line ends filled in."""
    ends = {str(li): round(end, 3) for li, _, _, end in line_spans(lines, matched)}
    proj = {
        "app": "word-stamper",
        "v": 1,
        "audioName": audio_name,
        "lyrics": "\n".join(lines),
        "offset": 0,
        "mode": "word",   # every token is stamped, so word by word is what this is
        "ends": ends,
        "words": [project_word(m) for m in matched],
    }
    if audio_url:
        proj["audio"] = audio_url  # stamper loads this straight into the player
    return json.dumps(proj, ensure_ascii=False, indent=2)


# ---------------------------------------------------------------- pipeline

def isolate_vocals(audio_path, notify=print):
    """Run demucs to isolate the voice; returns the vocals audio path."""
    tmp = Path(tempfile.mkdtemp(prefix="align_vocals_"))
    notify("separating vocals with demucs (this takes a while)…")
    # --mp3 makes demucs encode with its own bundled encoder (lameenc);
    # saving wav goes through torchaudio, whose save backend is broken/absent
    # in recent versions ("Couldn't find appropriate backend").
    try:
        jobstop.run(
            [sys.executable, "-m", "demucs", "--two-stems", "vocals", "--mp3",
             "-o", str(tmp), str(audio_path)],
            check=True,
        )
    except FileNotFoundError:
        shutil.rmtree(tmp, ignore_errors=True)
        sys.exit("demucs is not installed. Run: python3 -m pip install demucs")
    except subprocess.CalledProcessError as e:
        shutil.rmtree(tmp, ignore_errors=True)
        sys.exit(
            f"demucs failed (exit {e.returncode}).\n"
            "If the traceback mentions 'Couldn't find appropriate backend',\n"
            "run: python3 -m pip install soundfile   and try again."
        )
    hits = sorted(tmp.glob("**/vocals.*"))
    if not hits:
        shutil.rmtree(tmp, ignore_errors=True)
        sys.exit("demucs finished but produced no vocals track.")
    return hits[0]


# --------------------------------------------- MMS forced aligner (primary)
#
# Meta's MMS_FA (torchaudio) is a purpose-built CTC forced aligner covering
# Gujarati. On real bhajans it beats whisper alignment decisively: output is
# monotonic by construction and ~10x faster. Needs `pip install uroman` for
# romanization; when unavailable we fall back to whisper alignment.

_mms_cache = {}


def mms_available():
    try:
        import uroman                      # noqa: F401
        from torchaudio.pipelines import MMS_FA  # noqa: F401
        return True
    except ImportError:
        return False


def mms_align(audio_path, lines, notify=print):
    """Forced alignment with torchaudio's MMS_FA. Returns matched tokens."""
    import torch
    import uroman as ur
    import whisper  # load_audio via ffmpeg (torchaudio.load may lack an mp3 backend)
    from torchaudio.pipelines import MMS_FA as bundle

    if not _mms_cache:
        notify("loading MMS aligner (downloads ~1.2 GB once, then cached)…")
        model = bundle.get_model(with_star=False)
        model.eval()
        _mms_cache.update(model=model, tokenizer=bundle.get_tokenizer(),
                          aligner=bundle.get_aligner(), uroman=ur.Uroman())
    model = _mms_cache["model"]

    flat = [(li, tok) for li, line in enumerate(lines) for tok in line.split()]
    rom = _mms_cache["uroman"]
    rwords, real = [], []
    for _, tok in flat:
        r = re.sub(r"[^a-z']", "", rom.romanize_string(tok).lower())
        rwords.append(r or "a")   # the aligner needs something to place
        real.append(bool(r))

    notify("aligning transcript with MMS…")
    a = whisper.load_audio(str(audio_path))  # 16 kHz mono float32
    waveform = torch.from_numpy(a).unsqueeze(0)
    sr = bundle.sample_rate
    # chunk the acoustic forward pass (transformer attention is O(n^2));
    # CTC emissions are frame-wise, so concatenation is safe for alignment
    chunk = 30 * sr
    emissions = []
    with torch.inference_mode():
        for off in range(0, waveform.size(1), chunk):
            piece = waveform[:, off:off + chunk]
            if piece.size(1) < 400:  # too short for the conv frontend
                break
            em, _ = model(piece)
            emissions.append(em[0])
    emission = torch.cat(emissions, dim=0)
    ratio = waveform.size(1) / emission.size(0) / sr
    token_spans = _mms_cache["aligner"](emission, _mms_cache["tokenizer"](rwords))

    out = []
    for (li, tok), rw, ok, spans in zip(flat, rwords, real, token_spans):
        m = {"line": li, "token": tok,
             "start": spans[0].start * ratio, "end": spans[-1].end * ratio}
        m.update(letter_times(rw if ok else "", spans, ratio))
        out.append(m)
    return out


def letter_times(letters, spans, ratio):
    """When each letter of a word's romanisation is sung, from the aligner's
    per-letter spans — which it works out anyway, one span per letter.

    One Gujarati word is often two English ones ("purushottam rup" for
    પુરુષોત્તમરૂપ), and these say exactly where the second begins: stamper.html
    reads them for that. Nothing for a word uroman had no letters for (it was
    aligned as a stand-in) or where the spans do not line up with the letters.
    """
    if not letters or len(spans) != len(letters):
        return {}
    return {"letters": letters, "onsets": [s.start * ratio for s in spans]}


_model_cache = {}


def get_model(model_name, device=None):
    """Load a whisper model once and keep it for later calls (server mode)."""
    key = (model_name, device)
    if key not in _model_cache:
        try:
            import stable_whisper
        except ImportError:
            sys.exit(
                "stable-ts is not installed. Run:\n"
                "    python3 -m pip install stable-ts\n"
                "(and `brew install ffmpeg` if you don't have ffmpeg)"
            )
        _model_cache[key] = stable_whisper.load_model(model_name, device=device)
    return _model_cache[key]


def align(model, audio_path, lines, language, vad=False):
    kwargs = {"vad": True} if vad else {}
    result = model.align(str(audio_path), "\n".join(lines), language=language, **kwargs)
    words = [
        {"word": w.word, "start": float(w.start), "end": float(w.end)}
        for w in result.all_words()
    ]
    if not words:
        sys.exit("Alignment produced no words — is the audio readable by ffmpeg?")
    return words


def run_pipeline(audio_path, lines, model_name="medium", language="gu",
                 separate=False, vad=False, device=None, progress=None,
                 thorough=True, aligner="auto", vocals=None):
    """The full alignment pipeline, callable from the CLI or a server.

    aligner: "mms" (torchaudio MMS_FA, needs uroman), "whisper", or "auto"
    (MMS when available — it is decisively better on sung content).

    vocals: the voice already separated from this song (the server keeps the
    one its sung-lyrics step made); with it, separate is not run again.

    Returns {"matched", "bad", "word_srt", "line_srt", "project"} where
    project is a stamper.html project dict (no audio embedded — the caller
    decides whether to add it).
    """
    notify = progress or print
    if not shutil.which("ffmpeg"):
        raise RuntimeError(
            "ffmpeg was not found on PATH — it is required to decode the audio. "
            "Install it (Windows: `winget install ffmpeg`, Mac: `brew install ffmpeg`, "
            "Ubuntu: `apt install ffmpeg`), then reopen the terminal and restart."
        )
    audio_path = Path(audio_path)
    if vocals:
        notify("using the voice already separated from this song")
        align_input, separate = Path(vocals), False
    else:
        align_input = isolate_vocals(audio_path, notify) if separate else audio_path
    try:
        return _align_pipeline(audio_path, align_input, lines, model_name,
                               language, vad, device, notify, thorough, aligner)
    finally:
        # demucs writes into a throwaway temp dir; without this a server's disk
        # slowly fills with align_vocals_* folders (one per job) until ENOSPC
        if separate:
            for p in align_input.parents:
                if p.name.startswith("align_vocals_"):
                    shutil.rmtree(p, ignore_errors=True)
                    break


def _align_pipeline(audio_path, align_input, lines, model_name, language,
                    vad, device, notify, thorough, aligner):
    use_mms = aligner == "mms" or (aligner == "auto" and mms_available())
    model = None
    if use_mms:
        matched = mms_align(align_input, lines, notify)
    else:
        if aligner == "auto":
            notify("tip: `pip install uroman` enables the more accurate MMS aligner")
        notify(f"loading whisper model '{model_name}' (downloads once, then cached)…")
        model = get_model(model_name, device)
        notify("aligning transcript to audio…")
        words = align(model, align_input, lines, language, vad=vad)
        matched = match_tokens(lines, words)

    # alignment can lose its grip on some lines — recover them by
    # transcribing once and fuzzy-matching the transcript onto what was heard;
    # loop because fixing lines can expose others as out-of-order
    dp = None
    whispered = set()           # lines timed by whisper's transcription instead
    bad = sanity_report(lines, matched)
    for _ in range(3):
        if not bad:
            break
        if dp is None:
            notify(f"{len(bad)} line(s) misaligned — retrying them via transcription matching…")
            model = model or get_model(model_name, device)
            twords = transcribe_words(model, align_input, language)
            dp = dp_match(lines, twords)
        before = {li for li, _ in bad}
        unfixed = set(apply_fallback(lines, matched, before, dp))
        whispered |= before - unfixed
        bad = sanity_report(lines, matched)
        if {li for li, _ in bad} >= before and unfixed == before:
            break  # no progress
    if dp is not None:
        notify(f"{len(lines) - len(bad)}/{len(lines)} lines aligned after the transcription pass")

    # cross-check EVERY line against the transcription, not just flagged ones —
    # only for the whisper aligner: MMS is frame-accurate CTC, and whisper's
    # transcription (which drops sung repeats) is the weaker source there
    if not use_mms:
        if thorough and dp is None:
            notify("cross-checking line timings against a transcription pass…")
            model = model or get_model(model_name, device)
            twords = transcribe_words(model, align_input, language)
            dp = dp_match(lines, twords)
        if dp is not None:
            retimed = cross_check(lines, matched, dp)
            if retimed:
                notify(f"re-timed {len(retimed)} line(s) that disagreed with the transcription")
                bad = sanity_report(lines, matched)

    # nudge line starts onto actual vocal onsets (singers open before the
    # first word whisper hears). MMS puts each line's first letter where it
    # is sung, and the nearest rise in loudness was as often another one —
    # a dip between two syllables of singing that goes on, up to a second
    # either way. Its starts move only back to where the voice comes in
    # again after a real pause (160 ms of quiet), at most 0.4 s, where its
    # first letter can come a little after the voice: on 010 and 017,
    # corrected by hand, 47 of the 80 corrected words came out within 0.2 s
    # so, 42 with the nearest onset. Lines whisper timed snap as before.
    if use_mms:
        snapped = snap_line_starts(lines, matched, align_input, max_back=0.4, max_fwd=0.0, quiet=8,
                                   only=set(range(len(lines))) - whispered)
        if whispered:
            snapped += snap_line_starts(lines, matched, align_input, only=whispered)
    else:
        snapped = snap_line_starts(lines, matched, align_input)
    if snapped:
        notify(f"snapped {snapped} line start(s) to vocal onsets")

    return {
        "matched": matched,
        "bad": bad,
        "word_srt": build_word_srt(matched),
        "line_srt": build_line_srt(lines, matched),
        "project": json.loads(build_project_json(lines, matched, audio_path.name)),
    }


def main(argv=None):
    ap = argparse.ArgumentParser(
        description="Force-align a transcript to audio; outputs go straight into stamper.html.",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog="Example: python3 align_lyrics.py bhajan.mp3 lyrics.txt --model large-v3",
    )
    ap.add_argument("audio", help="audio file (mp3/wav/m4a/…)")
    ap.add_argument("transcript", help="text file with the lyrics; one subtitle line per text line")
    ap.add_argument("--model", default="medium",
                    help="whisper model: tiny/base/small/medium/large-v3 (default: medium)")
    ap.add_argument("--language", default="gu", help="language code (default: gu = Gujarati)")
    ap.add_argument("--device", default=None, help="torch device, e.g. cpu or mps (default: auto)")
    ap.add_argument("--separate-vocals", action="store_true",
                    help="isolate the voice with demucs first (better for songs; needs demucs)")
    ap.add_argument("--vad", action="store_true",
                    help="use voice-activity detection to skip instrumental sections (downloads a small VAD model once)")
    ap.add_argument("--fast", action="store_true",
                    help="skip the transcription cross-check when no line is flagged (faster, less accurate)")
    ap.add_argument("--aligner", default="auto", choices=["auto", "mms", "whisper"],
                    help="mms = torchaudio MMS_FA forced aligner (best; needs `pip install uroman`); default: auto")
    ap.add_argument("--no-embed-audio", action="store_true",
                    help="leave the audio out of the project .json (smaller file; you then load the audio manually in stamper)")
    ap.add_argument("--out", default=None, help="output directory (default: next to the audio)")
    args = ap.parse_args(argv)

    audio = Path(args.audio)
    if not audio.exists():
        sys.exit(f"Audio file not found: {audio}")
    lines = read_transcript(args.transcript)
    out_dir = Path(args.out) if args.out else audio.parent
    out_dir.mkdir(parents=True, exist_ok=True)

    r = run_pipeline(audio, lines, model_name=args.model, language=args.language,
                     separate=args.separate_vocals, vad=args.vad, device=args.device,
                     thorough=not args.fast, aligner=args.aligner)
    matched, bad = r["matched"], r["bad"]

    if bad:
        print("\n⚠ some lines still look misaligned:", file=sys.stderr)
        for li, why in bad:
            print(f"   line {li + 1} ({lines[li][:30]}…): {why}", file=sys.stderr)
        print(
            "   likely causes and fixes, in order of impact:\n"
            "   1. the transcript must contain EVERY sung repetition — if the\n"
            "      singer repeats a line 4x, put it 4x in the lyrics file\n"
            "   2. re-run with --separate-vocals (pip install demucs) so\n"
            "      instrumental interludes don't get absorbed into lines\n"
            "   3. try a different --model — for singing, 'medium' often\n"
            "      beats 'large-v3'; sometimes 'small' wins. --vad can help too\n"
            "   the files were still written — fix the flagged lines in\n"
            "   stamper.html (E to edit, I/O to set in/out).",
            file=sys.stderr,
        )

    base = audio.stem
    (out_dir / f"{base}_word_by_word.srt").write_text(r["word_srt"], encoding="utf-8")
    (out_dir / f"{base}_lines.srt").write_text(r["line_srt"], encoding="utf-8")
    # embed the ORIGINAL audio (not the separated vocals) so the project is complete
    audio_url = None if args.no_embed_audio else audio_data_url(audio)
    project = r["project"]
    if audio_url:
        project["audio"] = audio_url
    (out_dir / f"{base}_project.json").write_text(
        json.dumps(project, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    n_lines = len({m['line'] for m in matched})
    print(f"\ndone — {len(matched)} words / {n_lines} lines timed:")
    print(f"  {out_dir / (base + '_word_by_word.srt')}")
    print(f"  {out_dir / (base + '_lines.srt')}")
    print(f"  {out_dir / (base + '_project.json')}")
    if audio_url:
        print("\nnext: open stamper.html → 'Load project / SRT' → pick")
        print(f"{base}_project.json — it loads the audio too. Fine-tune with E / I / O.")
    else:
        print("\nnext: open stamper.html → Load audio → 'Load project / SRT' →")
        print(f"pick {base}_project.json, then fine-tune lines with E / I / O.")


if __name__ == "__main__":
    main()
