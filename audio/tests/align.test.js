/*
 * The alignment engine keeps the time it heard each letter, and hands it to
 * the page with the project.
 *   cd audio/tests && node align.test.js
 *
 * Runs align_lyrics.py's own functions in python3. They need nothing beyond
 * the standard library — the model is only loaded inside mms_align, which is
 * checked by running it on a real song, not here — save the line-start snap,
 * which reads a made-up song with numpy and whisper's loader (ffmpeg).
 */
const { execFileSync } = require('child_process');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
let pass = 0, fail = 0;
const ck = (n, o) => { console.log((o ? '  PASS ' : '  FAIL ') + n); o ? pass++ : fail++; };

const PY = String.raw`
import json, sys
sys.path.insert(0, sys.argv[1])
import align_lyrics as al

class Span:                       # what torchaudio's aligner hands back per letter
    def __init__(self, start): self.start = start

ratio = 0.02                      # seconds per frame
out = {}
out["letters"] = al.letter_times("tamane", [Span(f) for f in (100, 105, 113, 117, 126, 132)], ratio)
out["empty"] = al.letter_times("", [Span(100)], ratio)              # uroman gave nothing
out["mismatch"] = al.letter_times("tamane", [Span(100)], ratio)     # spans do not fit

m = {"token": "તમને", "line": 0, "start": 2.0001, "end": 2.7}
m.update(out["letters"])
out["word"] = al.project_word(m)
out["plain"] = al.project_word({"token": "તમને", "line": 0, "start": 2.0})

# a line the aligner lost is re-timed from the transcription; its letters,
# from the same failed alignment, go with it
lines = ["અ બ", "ક ડ"]
matched = []
for li, line in enumerate(lines):
    for k, tok in enumerate(line.split()):
        t = 1.0 + li * 4 + k
        matched.append({"line": li, "token": tok, "start": t, "end": t + 0.8,
                        "letters": "a", "onsets": [t]})
al.apply_fallback(lines, matched, {1}, {1: (20.0, 22.0, 0.9)})
out["fallback"] = [{"line": m["line"], "start": m["start"], "has": "onsets" in m} for m in matched]

proj = json.loads(al.build_project_json(lines, matched, "song.mp3"))
out["project"] = proj["words"]

# line starts and the voice: a made-up song, quiet and a tone by turns —
# the voice is back at 1.0 s after a pause, sings on with a 60 ms dip at
# 3.0 s, stops at 5.0 s and is back at 5.5 s
import math, os, struct, tempfile, wave
sr = 16000
def voiced_at(t):
    return (1.0 <= t < 3.0) or (3.06 <= t < 5.0) or (5.5 <= t < 8.0)
wav = os.path.join(tempfile.mkdtemp(), "voice.wav")
with wave.open(wav, "wb") as f:
    f.setnchannels(1); f.setsampwidth(2); f.setframerate(sr)
    f.writeframes(b"".join(struct.pack("<h", int(12000 * math.sin(2 * math.pi * 220 * i / sr)) if voiced_at(i / sr) else 0)
                           for i in range(8 * sr)))
def starts(firsts, **kw):
    ls = [f"l{i}" for i in range(len(firsts))]
    mt = [{"line": i, "token": "w", "start": t, "end": t + 0.4} for i, t in enumerate(firsts)]
    al.snap_line_starts(ls, mt, wav, **kw)
    return [round(m["start"], 2) for m in mt]
MMS = dict(max_back=0.4, max_fwd=0.0, quiet=8)
out["snap_pause"] = starts([1.3], **MMS)          # 0.3 s after the voice is back: to it
out["snap_far"] = starts([1.6], **MMS)            # 0.6 s after: too far, stays
out["snap_dip"] = starts([3.2], **MMS)            # just after a dip in singing that goes on: stays
out["snap_fwd"] = starts([5.2], **MMS)            # before the voice is back: never forward
out["snap_whisper"] = starts([5.2, 3.2])          # whisper's times: the nearest onset, as before
print(json.dumps(out, ensure_ascii=False))
`;

let r = null;
try {
  r = JSON.parse(execFileSync('python3', ['-c', PY, ROOT], { encoding: 'utf8' }));
} catch (e) {
  console.log('  python3 failed: ' + (e.stderr || e.message));
}

console.log('\nthe engine keeps each letter\'s time');
ck('one time per letter, from the aligner\'s frames (' + (r && JSON.stringify(r.letters)) + ')',
   r && r.letters.letters === 'tamane' && r.letters.onsets.length === 6 &&
   Math.abs(r.letters.onsets[0] - 2.0) < 1e-9 && Math.abs(r.letters.onsets[5] - 2.64) < 1e-9);
ck('nothing for a word uroman had no letters for', r && Object.keys(r.empty).length === 0);
ck('nothing when the spans do not fit the letters', r && Object.keys(r.mismatch).length === 0);

console.log('\nand writes it into the project');
ck('the word carries r and o, in hundredths (' + (r && JSON.stringify(r.word)) + ')',
   r && r.word.r === 'tamane' && r.word.s === 2.0 &&
   JSON.stringify(r.word.o) === JSON.stringify([2, 2.1, 2.26, 2.34, 2.52, 2.64]));
ck('a word without letters is written as before', r && JSON.stringify(Object.keys(r.plain)) === '["t","l","s"]');

console.log('\na line re-timed from the transcription drops them');
ck('its words move (' + (r && r.fallback.map(x => x.start).join(', ')) + ')',
   r && r.fallback[2].start === 20 && r.fallback[3].start === 21);
ck('and lose their letters, while the other line keeps its own',
   r && r.fallback[0].has && r.fallback[1].has && !r.fallback[2].has && !r.fallback[3].has);
ck('so the project has letters only where they still hold',
   r && r.project[0].o && r.project[1].o && !r.project[2].o && !r.project[3].o);

console.log('\na line\'s start and the voice (MMS: back only, to the voice after a pause)');
ck('a start just after the voice comes back from a pause moves back to it (' + (r && r.snap_pause) + ')',
   r && Math.abs(r.snap_pause[0] - 1.0) <= 0.021);
ck('but not from further than 0.4 s (' + (r && r.snap_far) + ')', r && r.snap_far[0] === 1.6);
ck('nor to a dip inside singing that goes on (' + (r && r.snap_dip) + ')', r && r.snap_dip[0] === 3.2);
ck('nor ever forward (' + (r && r.snap_fwd) + ')', r && r.snap_fwd[0] === 5.2);
ck('lines whisper timed snap to the nearest onset, as before (' + (r && r.snap_whisper) + ')',
   r && Math.abs(r.snap_whisper[0] - 5.5) <= 0.021 && Math.abs(r.snap_whisper[1] - 3.06) <= 0.021);

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exitCode = fail ? 1 : 0;
