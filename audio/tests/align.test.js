/*
 * The alignment engine keeps the time it heard each letter, and hands it to
 * the page with the project.
 *   cd audio/tests && node align.test.js
 *
 * Runs align_lyrics.py's own functions in python3. They need nothing beyond
 * the standard library — the model is only loaded inside mms_align, which is
 * checked by running it on a real song, not here.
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

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exitCode = fail ? 1 : 0;
