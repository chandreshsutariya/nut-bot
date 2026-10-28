/*
 * eLRC — enhanced LRC, the word-timed lyrics music players and karaoke apps
 * read — comes out exactly right, on its own and inside the folder export.
 *   cd audio/tests && node lrc.test.js
 *
 * Each line opens with its time in [brackets], each word is led by its own
 * in <angle brackets>, the line closes with the moment it ends, and a line
 * given an end before the next begins is followed by an empty line that
 * clears the lyric. Checked byte for byte against a project whose every
 * time is known.
 */
const puppeteer = require('puppeteer-core');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { execFileSync } = require('child_process');

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const HTML = 'file://' + path.resolve(__dirname, '..', 'stamper.html');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'stamper-lrc-'));
const DL = path.join(TMP, 'dl');
fs.mkdirSync(DL);

let pass = 0, fail = 0;
const ck = (n, o) => { console.log((o ? '  PASS ' : '  FAIL ') + n); o ? pass++ : fail++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
// the Export popup, as the menu's export buttons were: what to write (file,
// timing, language), then Export — or Copy
const exportAs = (pg, c, go = 'exportGo') => pg.evaluate((c, go) => {
  document.getElementById('exportBtn').click();
  for (const [n, v] of [['exFile', c[0]], ['exTiming', c[1]], ['exLang', c[2]]]) {
    const r = v && document.querySelector('#exportModal input[name="' + n + '"][value="' + v + '"]');
    if (r) { r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })); }
  }
  document.getElementById(go).click();
}, c, go);

// 64 s of quiet tone, so the song has a length to cap the last line at
const WAV = path.join(TMP, 'song.wav');
(function () {
  const sr = 8000, n = sr * 64, d = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) d.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 220 * i / sr) * 3000), i * 2);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + d.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(sr, 24);
  h.writeUInt32LE(sr * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(d.length, 40);
  fs.writeFileSync(WAV, Buffer.concat([h, d]));
})();

// three lines: one with a word that has no stamp and a set end before a gap;
// times that round up across a second (5.997) and across a minute (59.996)
const PROJECT = {
  app: 'word-stamper', v: 1, mode: 'word',
  lyrics: 'aaa bbb ccc\nddd eee\nfff ggg',
  english: 'one two three\nfour five\nsix seven',
  ends: { '0': 3.2 },
  words: [{ t: 'aaa', l: 0, s: 1.0 }, { t: 'bbb', l: 0, s: 1.5 }, { t: 'ccc', l: 0, s: null },
          { t: 'ddd', l: 1, s: 5.0 }, { t: 'eee', l: 1, s: 5.997 },
          { t: 'fff', l: 2, s: 59.996 }, { t: 'ggg', l: 2, s: 61.25 }],
  // the English placed by hand, so every one of its times is known
  enPins: [['one', 0, 1.0], ['two', 0, 1.6], ['three', 0, 2.4], ['four', 1, 5.0], ['five', 1, 5.5],
           ['six', 2, 60.0], ['seven', 2, 61.3]].map(([t, l, s], i) => ({ i, l, t, s }))
};
const HEAD = '[ti:song]\n[length:01:04.00]\n[re:Word Stamper]\n\n';
const WANT_GJ = HEAD +
  '[00:01.00] <00:01.00> aaa <00:01.50> bbb ccc <00:03.20>\n' +
  '[00:03.20]\n' +
  '[00:05.00] <00:05.00> ddd <00:06.00> eee <01:00.00>\n' +
  '[01:00.00] <01:00.00> fff <01:01.25> ggg <01:03.75>\n';
const WANT_EN = HEAD +
  '[00:01.00] <00:01.00> one <00:01.60> two <00:02.40> three <00:03.20>\n' +
  '[00:03.20]\n' +
  '[00:05.00] <00:05.00> four <00:05.50> five <01:00.00>\n' +
  '[01:00.00] <01:00.00> six <01:01.30> seven <01:03.75>\n';

// the plain kind: one time per line, the same cleared gap, no word times —
// each Gujarati line with its English at the same time
const WANT_LINES = HEAD +
  '[00:01.00]aaa bbb ccc\n' +
  '[00:01.00]one two three\n' +
  '[00:03.20]\n' +
  '[00:05.00]ddd eee\n' +
  '[00:05.00]four five\n' +
  '[01:00.00]fff ggg\n' +
  '[01:00.00]six seven\n';
const WANT_GJ_LINES = HEAD +
  '[00:01.00]aaa bbb ccc\n' +
  '[00:03.20]\n' +
  '[00:05.00]ddd eee\n' +
  '[01:00.00]fff ggg\n';
const WANT_EN_LINES = HEAD +
  '[00:01.00]one two three\n' +
  '[00:03.20]\n' +
  '[00:05.00]four five\n' +
  '[01:00.00]six seven\n';

(async () => {
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new',
    defaultViewport: { width: 1512, height: 980 } });
  const page = await b.newPage();
  const cdp = await page.target().createCDPSession();
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL });
  const errs = [];
  page.on('pageerror', e => errs.push(e.message));
  page.on('dialog', d => d.accept());

  const load = async p => {
    await page.goto(HTML);
    await page.evaluate(() => localStorage.clear());
    await page.evaluate(() => new Promise(r => {
      const q = indexedDB.deleteDatabase('stamper-db'); q.onsuccess = q.onerror = q.onblocked = () => r();
    }));
    await page.goto(HTML);
    await page.evaluate(() => document.getElementById('menuBtn').click());
    await page.evaluate(() => document.getElementById('pasteDataBtn').click());
    await page.evaluate(x => { document.getElementById('dataText').value = JSON.stringify(x); }, p);
    await page.evaluate(() => [...document.querySelectorAll('#dataBtns button')]
      .find(x => x.textContent.includes('Load now')).click());
    await sleep(400);
    await (await page.$('#audioFile')).uploadFile(WAV);
    await page.waitForFunction(() => document.getElementById('player').duration > 0);
  };
  // press a menu button and bring back the file it downloads
  const CHOICE = { exportLrc: ['lrc', 'word', 'gj'], exportLrcLine: ['lrc', 'line', 'both'],
                   exportLrcEn: ['lrc', 'word', 'en'], exportZip: ['zip'] };
  const grab = async (id, ext) => {
    for (const f of fs.readdirSync(DL)) fs.rmSync(path.join(DL, f), { recursive: true, force: true });
    await page.evaluate(() => { const m = document.getElementById('menuPanel'); if (m) m.classList.add('show'); });
    await exportAs(page, CHOICE[id]);
    for (let i = 0; i < 40; i++) {
      await sleep(250);
      const f = fs.readdirSync(DL).find(x => x.endsWith(ext));
      if (f) { await sleep(200); return { name: f, data: fs.readFileSync(path.join(DL, f)) }; }
    }
    return null;
  };

  console.log('\nthe eLRC button');
  await load(PROJECT);
  const g = await grab('exportLrc', '.lrc');
  ck('it downloads, named as the song is so a player finds it beside the audio (' + (g && g.name) + ')',
     !!g && g.name === 'song.lrc');
  const text = g ? g.data.toString('utf8') : '';
  ck('every line and every word timed, exactly', text === WANT_GJ);
  if (text !== WANT_GJ) console.log('       got:\n' + text.replace(/^/gm, '       '));
  ck('a word with no stamp rides with the one before it', /<00:01\.50> bbb ccc </.test(text));
  ck('a set end before a gap clears the lyric with an empty line', /\n\[00:03\.20\]\n/.test(text));
  ck('times round to hundredths and carry: 5.997 → 00:06.00, 59.996 → 01:00.00',
     /<00:06\.00> eee/.test(text) && /^\[01:00\.00\] <01:00\.00> fff/m.test(text));
  ck('the last line ends a moment after its last word', /ggg <01:03\.75>$/m.test(text));

  console.log('\nline by line');
  const ln = await grab('exportLrcLine', '.lrc');
  ck('the line-by-line button downloads its own file (' + (ln && ln.name) + ')', !!ln && ln.name === 'song_lines.lrc');
  const lnt = ln ? ln.data.toString('utf8') : '';
  ck('one time per line, the gap still cleared, no word times — exactly', lnt === WANT_LINES);
  const pairs = lnt.split('\n').filter(l => /^\[\d/.test(l) && l.length > 10);
  ck('both languages: each Gujarati line, then its English at the same time',
     pairs.length === 6 && [0, 2, 4].every(i => pairs[i].slice(0, 10) === pairs[i + 1].slice(0, 10)));
  if (lnt !== WANT_LINES) console.log('       got:\n' + lnt.replace(/^/gm, '       '));

  console.log('\ninside the folder export');
  const z = await grab('exportZip', '.zip');
  ck('the folder export downloads', !!z);
  if (z) {
    const zp = path.join(DL, z.name);
    const list = execFileSync('unzip', ['-Z1', zp], { encoding: 'utf8' }).split('\n');
    ck('it carries both kinds of LRC, in both languages (' + list.filter(x => x.endsWith('.lrc')).join(', ') + ')',
       ['song/song.lrc', 'song/song_lines.lrc', 'song/song_gujarati_lines.lrc', 'song/song_english.lrc',
        'song/song_english_lines.lrc'].every(f => list.includes(f)));
    ck('line by line with both, as the button gives it, and each language on its own',
       execFileSync('unzip', ['-p', zp, 'song/song_lines.lrc'], { encoding: 'utf8' }) === WANT_LINES &&
       execFileSync('unzip', ['-p', zp, 'song/song_gujarati_lines.lrc'], { encoding: 'utf8' }) === WANT_GJ_LINES &&
       execFileSync('unzip', ['-p', zp, 'song/song_english_lines.lrc'], { encoding: 'utf8' }) === WANT_EN_LINES);
    const gj = execFileSync('unzip', ['-p', zp, 'song/song.lrc'], { encoding: 'utf8' });
    const en = execFileSync('unzip', ['-p', zp, 'song/song_english.lrc'], { encoding: 'utf8' });
    ck('the same eLRC as the button gives', gj === WANT_GJ);
    ck('the English with its own words\' times', en === WANT_EN);
    if (en !== WANT_EN) console.log('       got:\n' + en.replace(/^/gm, '       '));
  }

  console.log('\nthe English button');
  const e = await grab('exportLrcEn', '.lrc');
  ck('it downloads the English on its own (' + (e && e.name) + ')', !!e && e.name === 'song_english.lrc');
  ck('the same English eLRC the folder export carries', !!e && e.data.toString('utf8') === WANT_EN);

  console.log('\nwith the offset applied to exports');
  await load({ ...PROJECT, offset: 0.2, offsetInExport: true });
  const o = await grab('exportLrc', '.lrc');
  const ot = o ? o.data.toString('utf8') : '';
  ck('every time moves by it — the song\'s length does not',
     /^\[00:01\.20\] <00:01\.20> aaa <00:01\.70> bbb ccc <00:03\.40>$/m.test(ot) &&
     /^\[01:00\.20\] <01:00\.20> fff <01:01\.45> ggg <01:03\.95>$/m.test(ot) && /\[length:01:04\.00\]/.test(ot));

  console.log('\nstamped line by line');
  await load({ ...PROJECT, mode: 'line', ends: {},
               words: PROJECT.words.map(w => ({ ...w, s: ['aaa', 'ddd', 'fff'].includes(w.t) ? w.s : null })) });
  const lm = await grab('exportLrc', '.lrc');
  const lt = lm ? lm.data.toString('utf8') : '';
  ck('each line is timed once, its words with it, and still closes with its end',
     /^\[00:01\.00\] <00:01\.00> aaa bbb ccc <00:05\.00>$/m.test(lt) &&
     /^\[00:05\.00\] <00:05\.00> ddd eee <01:00\.00>$/m.test(lt));

  console.log('\na song with no English');
  await load({ ...PROJECT, english: '', enPins: [] });
  const solo = await grab('exportLrcLine', '.lrc');
  ck('line by line is the Gujarati alone', !!solo && solo.data.toString('utf8') === WANT_GJ_LINES);
  const none = await grab('exportLrcEn', '.lrc');
  const said = await page.evaluate(() => document.getElementById('toast') ? document.getElementById('toast').textContent : '');
  ck('the English button says so instead of writing an empty file (' + said + ')', !none && /no English/.test(said));

  ck('no page errors' + (errs.length ? ': ' + errs[0] : ''), errs.length === 0);
  console.log(`\n${pass} passed, ${fail} failed\n`);
  await Promise.race([b.close().catch(() => {}), sleep(5000)]);
  try { const pr = b.process(); if (pr) pr.kill('SIGKILL'); } catch (e) {}
  fs.rmSync(TMP, { recursive: true, force: true });
  process.exitCode = fail ? 1 : 0;
})();
