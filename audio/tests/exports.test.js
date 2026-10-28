/*
 * Export: one "Export…" in the ⋮ menu, opening a popup that asks what to
 * write — SRT, LRC, the kirtan .json or all of it in a folder; word by word or
 * line by line; which language — a row only where the file has a choice, the
 * timing offset only when there is one, as last chosen in this browser.
 * Export downloads the file under the name the menu's button gave it, Copy
 * shows its text; no English-only SRT (asked to go).
 *   cd audio/tests && node exports.test.js
 */
const puppeteer = require('puppeteer-core');
const path = require('path'); const fs = require('fs'); const os = require('os');
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const HTML = 'file://' + path.resolve(__dirname, '..', 'stamper.html');
let pass = 0, fail = 0;
const ck = (n, o) => { console.log((o ? '  PASS ' : '  FAIL ') + n); o ? pass++ : fail++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const L = ['આ પહેલી લીટી', 'બીજી લીટી'];
const P = { app: 'word-stamper', v: 1, lyrics: L.join('\n'), english: 'Ā paheli liṭi\nBiji liṭi',
  words: L.flatMap((t, l) => t.split(' ').map((w, k) => ({ t: w, l, s: 1 + l * 3 + k * 0.8 }))) };

(async () => {
  const DL = fs.mkdtempSync(path.join(os.tmpdir(), 'stamper-exports-'));
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', defaultViewport: { width: 1400, height: 900 } });
  const page = await b.newPage(); const errs = [];
  page.on('pageerror', e => errs.push(e.message)); page.on('dialog', d => d.accept());
  const cdp = await page.target().createCDPSession();
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL, eventsEnabled: true });
  const load = async p => {
    await page.evaluate(() => document.getElementById('menuBtn').click());
    await page.evaluate(() => document.getElementById('pasteDataBtn').click());
    await page.evaluate(x => { document.getElementById('dataText').value = JSON.stringify(x); }, p);
    await page.evaluate(() => [...document.querySelectorAll('#dataBtns button')].find(x => x.textContent.includes('Load now')).click());
    await sleep(600);
  };
  const state = () => page.evaluate(() => {
    const m = document.getElementById('exportModal'), shown = id => getComputedStyle(document.getElementById(id)).display !== 'none';
    const val = n => (m.querySelector('input[name="' + n + '"]:checked') || {}).value;
    return { open: m.classList.contains('show'), file: val('exFile'), timing: val('exTiming'), lang: val('exLang'),
      timingRow: shown('exTimingRow'), langRow: shown('exLangRow'),
      langs: [...m.querySelectorAll('input[name="exLang"]')].filter(r => !r.closest('label').hidden).map(r => r.value),
      offsetRow: shown('exOffsetRow'), offsetText: document.getElementById('exOffsetText').textContent,
      what: document.getElementById('exportWhat').textContent, copyOff: document.getElementById('exportCopy').disabled };
  });
  const pick = (n, v) => page.click('#exportModal input[name="' + n + '"][value="' + v + '"]').catch(() =>
    page.evaluate((n, v) => document.querySelector('#exportModal input[name="' + n + '"][value="' + v + '"]').click(), n, v));
  const pickLabel = async (n, v) => {
    await page.evaluate((n, v) => document.querySelector('#exportModal input[name="' + n + '"][value="' + v + '"]').closest('label').click(), n, v);
    await sleep(120);
  };
  const file = async ext => {
    for (let i = 0; i < 40; i++) {
      await sleep(150);
      const f = fs.readdirSync(DL).find(x => x.endsWith(ext) && !x.endsWith('.crdownload'));
      if (f) { await sleep(200); return f; }
    }
    return null;
  };
  const clearDL = () => fs.readdirSync(DL).forEach(f => fs.rmSync(path.join(DL, f), { force: true }));

  try {
    await page.goto(HTML); await page.evaluate(() => localStorage.clear());
    await page.goto(HTML); await sleep(800);

    console.log('\nthe menu');
    const menu = await page.evaluate(() => ({
      one: !!document.getElementById('exportBtn'),
      old: ['exportWordSrt', 'exportLineSrt', 'exportSrtGj', 'exportLrc', 'exportLrcLine', 'exportLrcEn', 'exportKirtan',
            'exportZip', 'copySrtBtn'].filter(id => document.getElementById(id)) }));
    ck('one Export… in place of the nine export buttons (left: ' + JSON.stringify(menu.old) + ')', menu.one && !menu.old.length);
    await page.evaluate(() => document.getElementById('exportBtn').click()); await sleep(300);
    ck('with nothing stamped it says so, and opens nothing', !(await state()).open &&
      /No stamped words yet/.test(await page.evaluate(() => document.getElementById('toast').textContent)));

    console.log('\nthe choices, only where a file has them');
    await load(P);
    await page.evaluate(() => document.getElementById('menuBtn').click()); await sleep(200);
    await page.click('#exportBtn'); await sleep(400);
    let s = await state();
    ck('it opens as an SRT, line by line, in both languages', s.open && s.file === 'srt' && s.timing === 'line' && s.lang === 'both');
    ck('naming the file and what it is (' + s.what + ')', /_lines\.srt — one subtitle a line, its English under it/.test(s.what));
    ck('an SRT line by line: Gujarati + English or Gujarati only — no English-only SRT',
      s.langRow && JSON.stringify(s.langs) === '["both","gj"]');
    await pickLabel('exTiming', 'word');
    s = await state();
    ck('word by word: one way only, so no language row', !s.langRow && s.timingRow && /_word_by_word\.srt/.test(s.what));
    await pickLabel('exFile', 'lrc');
    s = await state();
    ck('an LRC word by word: Gujarati only or English only', s.langRow && JSON.stringify(s.langs) === '["gj","en"]' &&
      /\.lrc — every line and every word timed/.test(s.what));
    await pickLabel('exTiming', 'line');
    s = await state();
    ck('an LRC line by line: both, together — no language row', !s.langRow && /_lines\.lrc/.test(s.what));
    await pickLabel('exFile', 'json');
    s = await state();
    ck('the kirtan .json: no timing, no language', !s.timingRow && !s.langRow && /\.json — line by line/.test(s.what));
    await pickLabel('exFile', 'zip');
    s = await state();
    ck('the folder: no timing, no language, nothing to copy', !s.timingRow && !s.langRow && s.copyOff &&
      /\.zip — a folder/.test(s.what));
    ck('no timing offset, so nothing asked of it', !s.offsetRow);
    await page.keyboard.press('Escape'); await sleep(300);
    ck('Escape closes it, writing nothing', !(await state()).open && !fs.readdirSync(DL).length);

    console.log('\nthe timing offset, when there is one');
    await page.evaluate(() => { const o = document.getElementById('offset'); o.value = '120';
                                o.dispatchEvent(new Event('change', { bubbles: true })); });
    await page.evaluate(() => document.getElementById('exportBtn').click()); await sleep(300);
    s = await state();
    ck('asked, with its value (' + s.offsetText + ')', s.offsetRow && /\+120 ms/.test(s.offsetText));

    console.log('\nwriting');
    await pickLabel('exFile', 'srt'); await pickLabel('exTiming', 'line'); await pickLabel('exLang', 'gj');
    clearDL();
    await page.click('#exportGo');
    let f = await file('.srt');
    ck('Export writes the file under the name the menu gave it (' + f + ')', f === 'subtitles_gujarati.srt' && !(await state()).open);
    await page.evaluate(() => document.getElementById('exportBtn').click()); await sleep(300);
    s = await state();
    ck('and it opens as last left: an SRT, line by line, Gujarati only', s.file === 'srt' && s.timing === 'line' && s.lang === 'gj');
    await pickLabel('exLang', 'both');
    await page.click('#exportCopy'); await sleep(400);
    const copied = await page.evaluate(() => ({ text: document.getElementById('dataText').value,
      open: document.getElementById('dataModal').classList.contains('show') }));
    ck('Copy shows the file\'s text instead (' + JSON.stringify(copied.text.slice(0, 30)) + '…)',
      copied.open && /^1\n00:00:01,000 --> 00:00:04,000\nઆ પહેલી લીટી\nĀ paheli liṭi/.test(copied.text));
    await page.keyboard.press('Escape'); await sleep(300);
    clearDL();
    await page.evaluate(() => document.getElementById('exportBtn').click()); await sleep(300);
    await pickLabel('exFile', 'lrc'); await pickLabel('exTiming', 'word'); await pickLabel('exLang', 'en');
    await page.keyboard.press('Enter');
    f = await file('.lrc');
    ck('Enter exports — the English LRC (' + f + ')', f === 'subtitles_english.lrc');

    console.log('\nremembered');
    await page.goto(HTML); await sleep(1000);
    await page.evaluate(() => document.getElementById('exportBtn').click()); await sleep(300);
    s = await state();
    ck('after a reload it opens as last used: an LRC, word by word, English only',
      s.open && s.file === 'lrc' && s.timing === 'word' && s.lang === 'en');
    await page.keyboard.press('Escape'); await sleep(200);

    console.log('\na song with no English');
    await load(Object.assign({}, P, { english: '' }));
    clearDL();
    await page.evaluate(() => document.getElementById('exportBtn').click()); await sleep(300);
    await page.click('#exportGo'); await sleep(600);
    ck('the English LRC says so instead of writing an empty file', !fs.readdirSync(DL).length &&
      /no English lines/.test(await page.evaluate(() => document.getElementById('toast').textContent)));
  } catch (e) {
    ck('no errors: ' + e.message, false);
  }
  ck('no page errors' + (errs.length ? ': ' + errs[0] : ''), errs.length === 0);
  await Promise.race([b.close().catch(() => {}), sleep(5000)]);
  fs.rmSync(DL, { recursive: true, force: true });
  console.log(`\n${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
})();
