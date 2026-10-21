/*
 * english_lyrics.py — the English of the lyrics as sung, a system of its own.
 * Every sung line gets its line of English and every Gujarati word its
 * English; an English given is used as it is, and a word of it whose letters
 * do not fit its Gujarati is reported, not changed; the book's English is
 * carried onto the sung lines word for word; a sung-lyrics .json is filled in,
 * line and word, with the words to check marked once each.
 *   cd audio/tests && node english-lyrics.test.js
 */
const { execFileSync, spawnSync } = require('child_process');
const path = require('path'); const fs = require('fs'); const os = require('os');
const ROOT = path.resolve(__dirname, '..');
const TOOL = path.join(ROOT, 'english_lyrics.py');
let pass = 0, fail = 0;
const ck = (n, o) => { console.log((o ? '  PASS ' : '  FAIL ') + n); o ? pass++ : fail++; };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'english-lyrics-'));
const put = (name, text) => { fs.writeFileSync(path.join(tmp, name), text); return path.join(tmp, name); };
const read = name => fs.readFileSync(path.join(tmp, name), 'utf8');
const run = (...args) => spawnSync('python3', [TOOL, ...args], { cwd: tmp, encoding: 'utf8' });

console.log('\nthe tool');
const st = run('--self-test');
ck('its self-test passes (' + st.stdout.trim() + ')', st.status === 0);
const ver = execFileSync('python3', [path.join(ROOT, 'english_lyrics_versions.py'), '--json'], { encoding: 'utf8' });
const v0 = JSON.parse(ver).versions[0].v;
ck('it says its version (' + run('--version').stdout.trim() + ')', run('--version').stdout.trim().startsWith('english lyrics v' + v0));
ck('and what every version brought', /v1\.0/.test(run('--whats-new').stdout));
const src = fs.readFileSync(TOOL, 'utf8');
ck('a system of its own: it imports nothing of the sung-lyrics tools', !/import (sung_lyrics|gu_translit|book_lyrics)/.test(src));

console.log('\nthe lyrics as sung, as text');
const SUNG = ['શ્રી ઘનશ્યામ સુખકારી પધાર્યા, શ્રી ઘનશ્યામ સુખકારી...૧', 'અવતારના અવતારી પધાર્યા,',
  'કૃપા કરીને સુખડાં આપો,', 'મુને આપો મૂર્તિમાં ઠેઠ ઠેરાવી રે;…૨'];
put('sung.txt', SUNG.join('\n') + '\n');
const r1 = run('sung.txt', '--words', 'none');
const out = read('sung_en.txt').trimEnd().split('\n');
ck('every sung line has its line of English (' + out.length + ' of ' + SUNG.length + ')', out.length === SUNG.length);
const gu = SUNG.map(l => l.split(' ').length), en = out.map(l => l.split(' ').length);
ck('and every Gujarati word its English (a split ending is two English words)', en.every((n, i) => n >= gu[i] && n <= gu[i] + 2));
ck('the verse numbers carried across (…૧ → …1)', /\.\.\.1$/.test(out[0]) && /…2$/.test(out[3]));
ck('written the way kirtan 010 is: ' + out[1] + ' / ' + out[2],
  out[1] === 'Avtārnā avtāri padhāryā,' && out[2] === 'Krupā kari ne sukhaḍā āpo,' && out[0].startsWith('Shree ghanshyām sukh-kāri'));
ck('the words it cannot be sure of are listed, each once with its lines', /ઘનશ્યામ → ghanshyām .*line 1\b/.test(r1.stderr) &&
  (r1.stderr.match(/ઘનશ્યામ →/g) || []).length === 1);

console.log('\nan English given for these lines');
put('given.txt', ['Shree Ghanashyām sukhakāri padhāryā, Shree Ghanashyām sukhakāri...1', 'avtārnā avtāri padhāryā,',
  'Krupā kari ne sukhaḍā āpo,', 'mune āpo murti mā ṭheṭh ṭherāvi re;…2'].join('\n') + '\n');
const r2 = run('sung.txt', '--given', 'given.txt', '--out', 'given_out.txt', '--words', 'none');
const g = read('given_out.txt').trimEnd().split('\n');
ck('is used as it is — its own spelling, its own small letters', g[0].startsWith('Shree Ghanashyām sukhakāri') && g[1].startsWith('avtārnā'));
put('given_bad.txt', ['Shree Ghanashyām sukhakāri padhāryā, Shree Ghanashyām sukhakāri...1', 'avtārnā avṭāḍi padhāryā,',
  'Krupā kari ne sukhaḍā āpo,', 'mune āpo murti mā ṭheṭh ṭherāvi re;…2'].join('\n') + '\n');
const r3 = run('sung.txt', '--given', 'given_bad.txt', '--out', 'bad_out.txt', '--words', 'none');
ck('a given word whose letters do not fit its Gujarati is reported, not changed',
  /અવતારી → avṭāḍi\s+\(its letters say avtāri/.test(r3.stderr) && read('bad_out.txt').includes('avṭāḍi'));
put('given_short.txt', ['Shree Ghanashyām sukhakāri padhāryā, Shree Ghanashyām sukhakāri...1', 'avtārnā', '', ''].join('\n') + '\n');
const r4 = run('sung.txt', '--given', 'given_short.txt', '--out', 'short_out.txt', '--words', 'none');
ck('a given line that cannot lie over its words is said, and written by the rules', /line\(s\) 2\b/.test(r4.stderr) &&
  read('short_out.txt').split('\n')[1] === 'Avtārnā avtāri padhāryā,');

console.log('\nthe book\'s English');
put('book.txt', 'શ્રી ઘનશ્યામ સુખકારી\nમુને આપો મૂર્તિ તમારી\n');
put('book_en.txt', 'Shree Ghanashyām sukhakāri\nmune āpo mūrti tamāri\n');
put('sung2.txt', 'શ્રી ઘનશ્યામ સુખકારી પધાર્યા,\nમૂર્તિ ઘનશ્યામ\n');
const r5 = run('sung2.txt', '--book', 'book.txt', '--book-english', 'book_en.txt', '--words', 'none');
const b = read('sung2_en.txt').trimEnd().split('\n');
ck('each sung word takes the book\'s English for it, a name\'s capital too (' + b.join(' / ') + ')', b[0] === 'Shree Ghanashyām sukhakāri padhāryā,' && b[1] === 'Mūrti Ghanashyām');
run('sung2.txt', '--book', 'book.txt', '--book-english', 'book_en.txt', '--as-010', '--out', 'sung2_010.txt', '--words', 'none');
ck('--as-010 writes it in kirtan 010\'s letters (Mūrti → Murti)', read('sung2_010.txt').split('\n')[1] === 'Murti Ghanashyām');

console.log('\nthe .json the sung-lyrics step writes');
const kj = { format: 'kirtan-lyrics', version: 2, title: 't', timingUnit: 'seconds', madeWith: 'sung_lyrics.py v3.3',
  lines: SUNG.map((l, i) => Object.assign({ id: i + 1, start: i * 2, end: i * 2 + 2, gujarati: l, transliteration: '', meaning: '',
    words: l.split(' ').map((w, k) => ({ gu: w, tr: '', start: i * 2 + k * 0.3 })) },
    i === 1 ? { review: ['nearly heard as sung twice — a repeat missed or added?'] } : {})),
  displayGroups: SUNG.map((_, i) => [i + 1]) };
put('song_sung.json', JSON.stringify(kj));
run('song_sung.json', '--words', 'none');
const d = JSON.parse(read('song_sung.json'));
ck('each line\'s English filled in', d.lines.every((l, i) => l.transliteration === out[i]));
ck('and each word\'s, one for one with its Gujarati', d.lines.every(l => l.words.every(w => w.tr && w.tr.length)) &&
  d.lines[2].words[1].tr === 'kari ne');
ck('the sung step\'s own review marks kept', d.lines[1].review[0].startsWith('nearly heard'));
const marks = d.lines.flatMap(l => (l.review || []).filter(x => x.startsWith('English:')));
ck('a word to check is marked once, on its first line (' + marks.length + ' marks)',
  marks.filter(m => m.includes('ghanshyām')).length === 1 && (d.lines[0].review || []).some(m => m.includes('ghanshyām')));
ck('the file names the version that made its English', d.englishWith === 'english_lyrics.py v' + v0 && d.madeWith === 'sung_lyrics.py v3.3');

console.log('\nwhat the stamper\'s server calls');
const fk = spawnSync('python3', ['-c', `
import sys, json; sys.path.insert(0, ${JSON.stringify(ROOT)})
import english_lyrics as el
mk = lambda g: {"gujarati": g, "transliteration": "", "words": [{"gu": w, "tr": ""} for w in g.split()]}
kj = {"lines": [mk("શ્રી ઘનશ્યામ સુખકારી પધાર્યા,"), mk("મુને આપો મૂર્તિ")]}
el.fill_kirtan(kj, ["શ્રી ઘનશ્યામ સુખકારી", "મુને આપો મૂર્તિ તમારી"], ["Shree Ghanashyām sukhakāri", "mune āpo mūrti tamāri"])
plain = {"lines": [mk("શ્રી ઘનશ્યામ સુખકારી પધાર્યા,")]}
el.fill_kirtan(plain)
r = el.english_for(["શ્રી ઘનશ્યામ પધાર્યા,", "અવતારના અવતારી"], ["Shree Ghanashyām padhāryā,", ""])
print(json.dumps({"kj": kj, "plain": plain, "r": r}, ensure_ascii=False))
`], { encoding: 'utf8' });
let fkj = null; try { fkj = JSON.parse(fk.stdout); } catch (e) { console.log(fk.stderr); }
ck('fill_kirtan: the lyrics as sung take the book\'s English, word for word (' + (fkj && fkj.kj.lines.map(l => l.transliteration).join(' / ')) + ')',
  fkj && fkj.kj.lines[0].transliteration === 'Shree Ghanashyām sukhakāri padhāryā,' && fkj.kj.lines[1].transliteration === 'Mune āpo mūrti' &&
  fkj.kj.lines[0].words[1].tr === 'Ghanashyām' && /^english_lyrics\.py v/.test(fkj.kj.englishWith));
ck('without the book\'s English, its own, with the words to check marked', fkj && fkj.plain.lines[0].transliteration.startsWith('Shree ghanshyām') &&
  (fkj.plain.lines[0].review || []).some(x => x.startsWith('English: ghanshyām')));
ck('english_for: an English line already there kept, the empty one made (' + (fkj && fkj.r.english.join(' / ')) + ')',
  fkj && fkj.r.english[0] === 'Shree Ghanashyām padhāryā,' && fkj.r.english[1] === 'Avtārnā avtāri' && fkj.r.made === 2);

console.log('\nlearning and measuring');
put('k.json', JSON.stringify({ format: 'kirtan-lyrics', lines: [{ gujarati: 'મુને આપો મૂર્તિ તમારી,', transliteration: 'mune āpo murti tamāri,' },
  { gujarati: 'અંગો અંગ અતિ મરમાળી,', transliteration: 'Ango anga ati maramāḍi,' }] }));
run('learn', 'w.json', 'k.json');
const w = JSON.parse(read('w.json')).words;
ck('learn keeps the words as written (અંગ → ' + (w['અંગ'] || {}).en + ')', (w['અંગ'] || {}).en === 'anga' && (w['મુને'] || {}).en === 'mune');
ck('but not one whose letters do not fit (મરમાળી written maramāḍi)', !w['મરમાળી']);
const c = run('check', 'k.json');
ck('check says how near the rules come (' + c.stdout.split('\n')[0] + ')', /\d+ of 8 words as written/.test(c.stdout));

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed\n`);
process.exitCode = fail ? 1 : 0;
