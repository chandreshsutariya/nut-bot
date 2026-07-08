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
                            every word pre-stamped, line end times filled in.
                            Open with "Load project / SRT"; it loads the audio
                            too. (--no-embed-audio for a small, audio-less file)

One-time setup:
    python3 -m pip install stable-ts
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
  - The default model is 'medium'; 'large-v3' aligns noticeably better if you
    can wait. The model downloads once (~1.5 GB / ~3 GB) and is cached.
  - Expect ROUGH timestamps, not perfection — singing stretches words. Do the
    final polish in stamper.html: E to edit a line, I/O to set in/out points,
    arrow keys to nudge with instant replay.
"""

import argparse
import base64
import json
import mimetypes
import re
import subprocess
import sys
import tempfile
from pathlib import Path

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


def sanity_report(lines, matched):
    """Flag lines whose timings look wrong so the user knows where to fix."""
    bad = []
    for li, text, start, end in line_spans(lines, matched):
        n = sum(1 for m in matched if m["line"] == li)
        dur = end - start
        if n > 1 and dur < 0.2:
            bad.append((li, "all its words landed on the same instant"))
        elif dur > 40:
            bad.append((li, f"stretched across {dur:.0f}s — probably absorbed an instrumental gap"))
    return bad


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


def build_project_json(lines, matched, audio_name, audio_url=None):
    """A stamper.html project: every word stamped, line ends filled in."""
    ends = {str(li): round(end, 3) for li, _, _, end in line_spans(lines, matched)}
    proj = {
        "app": "word-stamper",
        "v": 1,
        "audioName": audio_name,
        "lyrics": "\n".join(lines),
        "offset": 0,
        "mode": "line",
        "ends": ends,
        "words": [
            {"t": m["token"], "l": m["line"], "s": round(m["start"], 3)}
            for m in matched
        ],
    }
    if audio_url:
        proj["audio"] = audio_url  # stamper loads this straight into the player
    return json.dumps(proj, ensure_ascii=False, indent=2)


# ---------------------------------------------------------------- pipeline

def separate_vocals(audio_path):
    """Run demucs to isolate the voice; returns the vocals audio path."""
    tmp = Path(tempfile.mkdtemp(prefix="align_vocals_"))
    print("separating vocals with demucs (this takes a while)…")
    # --mp3 makes demucs encode with its own bundled encoder (lameenc);
    # saving wav goes through torchaudio, whose save backend is broken/absent
    # in recent versions ("Couldn't find appropriate backend").
    try:
        subprocess.run(
            [sys.executable, "-m", "demucs", "--two-stems", "vocals", "--mp3",
             "-o", str(tmp), str(audio_path)],
            check=True,
        )
    except FileNotFoundError:
        sys.exit("demucs is not installed. Run: python3 -m pip install demucs")
    except subprocess.CalledProcessError as e:
        sys.exit(
            f"demucs failed (exit {e.returncode}).\n"
            "If the traceback mentions 'Couldn't find appropriate backend',\n"
            "run: python3 -m pip install soundfile   and try again."
        )
    hits = sorted(tmp.glob("**/vocals.*"))
    if not hits:
        sys.exit("demucs finished but produced no vocals track.")
    return hits[0]


def align(audio_path, lines, model_name, language, device, vad=False):
    try:
        import stable_whisper
    except ImportError:
        sys.exit(
            "stable-ts is not installed. Run:\n"
            "    python3 -m pip install stable-ts\n"
            "(and `brew install ffmpeg` if you don't have ffmpeg)"
        )
    print(f"loading whisper model '{model_name}' (downloads once, then cached)…")
    model = stable_whisper.load_model(model_name, device=device)
    print("aligning transcript to audio…")
    kwargs = {}
    if vad:
        kwargs["vad"] = True  # silero VAD: skip instrumental/non-speech gaps
    result = model.align(
        str(audio_path),
        "\n".join(lines),
        language=language,
        suppress_silence=True,
        nonspeech_skip=1.0,   # jump over non-vocal stretches instead of smearing
        max_word_dur=4.0,     # a sung word can be long, but not interlude-long
        **kwargs,
    )
    words = [
        {"word": w.word, "start": float(w.start), "end": float(w.end)}
        for w in result.all_words()
    ]
    if not words:
        sys.exit("Alignment produced no words — is the audio readable by ffmpeg?")
    return words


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

    align_input = separate_vocals(audio) if args.separate_vocals else audio
    words = align(align_input, lines, args.model, args.language, args.device, vad=args.vad)
    matched = match_tokens(lines, words)

    bad = sanity_report(lines, matched)
    if bad:
        print("\n⚠ some lines look misaligned:", file=sys.stderr)
        for li, why in bad:
            print(f"   line {li + 1} ({lines[li][:30]}…): {why}", file=sys.stderr)
        print(
            "   likely causes and fixes, in order of impact:\n"
            "   1. the transcript must contain EVERY sung repetition — if the\n"
            "      singer repeats a line 4x, put it 4x in the lyrics file\n"
            "   2. re-run with --separate-vocals (pip install demucs) so\n"
            "      instrumental interludes don't get absorbed into lines\n"
            "   3. re-run with --model large-v3 and/or --vad\n"
            "   the files were still written — fix the flagged lines in\n"
            "   stamper.html (E to edit, I/O to set in/out).",
            file=sys.stderr,
        )

    base = audio.stem
    (out_dir / f"{base}_word_by_word.srt").write_text(build_word_srt(matched), encoding="utf-8")
    (out_dir / f"{base}_lines.srt").write_text(build_line_srt(lines, matched), encoding="utf-8")
    # embed the ORIGINAL audio (not the separated vocals) so the project is complete
    audio_url = None if args.no_embed_audio else audio_data_url(audio)
    (out_dir / f"{base}_project.json").write_text(
        build_project_json(lines, matched, audio.name, audio_url), encoding="utf-8"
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
