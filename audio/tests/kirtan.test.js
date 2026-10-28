/*
 * The kirtan-lyrics interchange format: export, and read back.
 *   cd audio/tests && node kirtan.test.js
 *
 * Also loads the real jay-divya-murti-ghanshyam.json from the repo, which is
 * what the format has to agree with.
 */
const puppeteer = require('puppeteer-core');
const path = require('path');
const fs = require('fs');
const os = require('os');

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const ROOT = path.resolve(__dirname, '..');
const HTML = 'file://' + path.join(ROOT, 'stamper.html');
const REF = path.join(ROOT, 'jay-divya-murti-ghanshyam.json');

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

const L = ['તેમાંથી આવે', 'હરિ પ્રભુ', 'જય જય'];
const P = { app: 'word-stamper', v: 1, lyrics: L.join('\n'),
  english: 'tema thi aave\nhari prabhu\njay jay',
  joins: [0],
  words: [{ t: 'તેમાંથી', l: 0, s: 1.0 }, { t: 'આવે', l: 0, s: 2.0 },
          { t: 'હરિ', l: 1, s: 3.0 }, { t: 'પ્રભુ', l: 1, s: 4.0 },
          { t: 'જય', l: 2, s: 5.0 }, { t: 'જય', l: 2, s: 6.0 }],
  ends: { '2': 7.0 } };

const load = async (page, proj) => {
  await page.evaluate(() => document.getElementById('menuPanel').classList.remove('open'));
  await page.evaluate(() => document.getElementById('menuBtn').click());
  await page.evaluate(() => document.getElementById('pasteDataBtn').click());
  await page.evaluate(p => { document.getElementById('dataText').value = JSON.stringify(p); }, proj);
  await page.evaluate(() => [...document.querySelectorAll('#dataBtns button')]
    .find(x => x.textContent.includes('Load now')).click());
  await sleep(600);
};

(async () => {
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new',
    defaultViewport: { width: 1400, height: 900 } });
  const page = await b.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push(e.message));
  page.on('dialog', d => d.accept());
  await page.goto(HTML);
  await page.evaluate(() => localStorage.clear());
  await page.goto(HTML);
  await load(page, P);

  console.log('\nthe exported shape');
  const DL = fs.mkdtempSync(path.join(os.tmpdir(), 'stamper-k-'));
  const cdp = await page.target().createCDPSession();
  await cdp.send('Browser.setDownloadBehavior',
    { behavior: 'allow', downloadPath: DL, eventsEnabled: true });
  await page.evaluate(() => document.getElementById('menuBtn').click());
  await exportAs(page, ['json']);
  let out = null;
  for (let i = 0; i < 30 && !out; i++) {
    await sleep(200);
    const f = fs.readdirSync(DL).filter(x => x.endsWith('.json'));
    if (f.length) { const t = fs.readFileSync(path.join(DL, f[0]), 'utf8');
      if (t.length > 50) { try { out = JSON.parse(t); } catch (e) {} } }
  }
  ck('a .json is written', !!out);
  ck('it declares the format (' + (out && out.format) + ' v' + (out && out.version) + ')',
     out.format === 'kirtan-lyrics' && out.version === 2 && out.timingUnit === 'seconds');
  ck('one object per line, ids from 1 (' + out.lines.length + ')',
     out.lines.length === 3 && out.lines[0].id === 1 && out.lines[2].id === 3);
  ck('each line carries its text, its span and its words',
     out.lines[0].gujarati === 'તેમાંથી આવે' && out.lines[0].start === 1 &&
     out.lines[0].end === 3 && out.lines[0].words.length === 2 &&
     out.lines[0].words[0].gu === 'તેમાંથી' && out.lines[0].words[0].start === 1);
  ck('a line whose counts match gets a one-to-one tr',
     out.lines[1].words[0].tr === 'hari' && out.lines[1].words[1].tr === 'prabhu');
  // તેમાંથી is sung as "tema thi", so both go under it and aave under આવે
  ck('where they differ, tr holds what is sung over that word (' +
     JSON.stringify(out.lines[0].words.map(w => w.tr)) + ')',
     out.lines[0].words[0].tr === 'tema thi' && out.lines[0].words[1].tr === 'aave');
  ck('and english[] carries the exact words and times (' +
     JSON.stringify(out.lines[0].english.map(e => e.t + '@' + e.start)) + ')',
     out.lines[0].english.length === 3 && out.lines[0].english[0].start === 1 &&
     out.lines[0].english[1].start === 1.526 && out.lines[0].english[2].start === 2);
  ck('displayGroups records the grouping (' + JSON.stringify(out.displayGroups) + ')',
     JSON.stringify(out.displayGroups) === JSON.stringify([[1, 2], [3]]));

  console.log('\nreading one back');
  await load(page, out);
  const back = await page.evaluate(() => ({
    lyrics: document.getElementById('lyrics').value,
    english: document.getElementById('lyricsEn').value,
    d: JSON.parse(localStorage.getItem('word-stamper-autosave') || '{}'),
    en: [...document.querySelectorAll('#wordsArea .enw')].map(e => e.firstChild.textContent)
  }));
  ck('the lyrics come back', back.lyrics === L.join('\n'));
  ck('the English comes back, word for word',
     back.en.join(' ') === 'tema thi aave hari prabhu jay jay');
  ck('the word stamps come back', back.d.words.map(w => w.s).join(',') === '1,2,3,4,5,6');
  ck('the line ends come back', +back.d.ends['2'] === 7);
  ck('the grouping comes back', JSON.stringify(back.d.joins) === '[0]');

  console.log('\nthe real file from the repo');
  const ref = JSON.parse(fs.readFileSync(REF, 'utf8'));
  await load(page, ref);
  const real = await page.evaluate(() => ({
    lines: document.querySelectorAll('#wordsArea .line').length,
    words: document.querySelectorAll('#wordsArea .word').length,
    first: document.querySelector('#wordsArea .word .txt').textContent,
    en: document.querySelector('#wordsArea .enw') &&
        document.querySelector('#wordsArea .enw').firstChild.textContent,
    d: JSON.parse(localStorage.getItem('word-stamper-autosave') || '{}')
  }));
  ck('all 48 lines load (' + real.lines + ' lines, ' + real.words + ' words)',
     real.lines === 48 && real.words > 150);
  ck('with their Gujarati (' + real.first + ')', real.first === 'જય');
  ck('and their transliteration as English (' + real.en + ')', real.en === 'Jay');
  ck('its first stamp is kept exactly (' + real.d.words[0].s + 's)', real.d.words[0].s === 8.78);
  ck('its 24 couplets become 24 groups (' + real.d.joins.length + ' joins)',
     real.d.joins.length === 24);
  // Every line of this song has as many English words as Gujarati ones, so
  // matching them by sound must come out exactly as pairing by position did:
  // each English word on the stamp of the Gujarati word above it.
  const pairs = await page.evaluate(() => {
    const bad = [];
    let seen = 0;
    document.querySelectorAll('#wordsArea .line').forEach((ln, i) => {
      const gu = [...ln.querySelectorAll('.word .time')].map(t => t.textContent);
      const en = [...ln.querySelectorAll('.enw')].map(e =>
        e.firstChild.textContent + '@' + e.querySelector('.time').textContent);
      en.forEach((x, k) => {
        seen++;
        if (x.split('@')[1] !== gu[k]) bad.push((i + 1) + ':' + x + '≠' + gu[k]);
      });
    });
    return { bad, seen };
  });
  ck('each English word sits on the stamp of its Gujarati word (' + pairs.seen +
     ' compared' + (pairs.bad.length ? ' — off: ' + pairs.bad.slice(0, 4).join(' ') : '') + ')',
     pairs.seen === real.words && pairs.bad.length === 0);
  fs.rmSync(DL, { recursive: true, force: true });

  ck('no page errors' + (errs.length ? ': ' + errs[0] : ''), errs.length === 0);
  console.log(`\n${pass} passed, ${fail} failed\n`);
  await Promise.race([b.close().catch(() => {}), sleep(5000)]);
  try { const pr = b.process(); if (pr) pr.kill('SIGKILL'); } catch (e) {}
  // exitCode, not exit(): console.log to a pipe is async, and exiting
  // outright can drop the summary line run-all.js reads
  process.exitCode = fail ? 1 : 0;
})();
