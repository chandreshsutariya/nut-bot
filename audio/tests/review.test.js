/*
 * Lines worth a listen: the marks the lyrics tool writes into a kirtan-lyrics
 * file ("review" on a line) show on their lines, R and the Review button go to
 * the next one and play it from a second before, a tick takes a mark off, and
 * the marks survive saving and exporting. A file without them changes nothing.
 *   cd audio/tests && node review.test.js
 */
const puppeteer = require('puppeteer-core'); const path = require('path'); const fs = require('fs'); const os = require('os');
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const HTML = 'file://' + path.resolve(__dirname, '..', 'stamper.html');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'stamper-rv-'));
const WAV = path.join(TMP, 'tone.wav');
(function () {
  const sr = 8000, n = sr * 12, d = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) d.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 440 * i / sr) * 8000), i * 2);
  const h = Buffer.alloc(44); h.write('RIFF', 0); h.writeUInt32LE(36 + d.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(sr, 24);
  h.writeUInt32LE(sr * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(d.length, 40);
  fs.writeFileSync(WAV, Buffer.concat([h, d]));
})();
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
const line = (id, gu, s, review) => Object.assign({
  id, start: s, end: s + 2, gujarati: gu.join(' '), transliteration: '', meaning: '',
  words: gu.map((g, k) => ({ gu: g, tr: '', start: s + k * 0.5 }))
}, review ? { review } : {});
const K = { format: 'kirtan-lyrics', version: 2, title: 'review test', timingUnit: 'seconds',
  lines: [line(1, ['કખ', 'ગઘ'], 1, null), line(2, ['ચછ', 'જઝ'], 4, ['nearly heard as sung twice']),
          line(3, ['ટઠ', 'ડઢ'], 7, null), line(4, ['તથ', 'દધ'], 9, ['changed by the second opinion'])],
  displayGroups: [[1], [2], [3], [4]] };
const PLAIN = JSON.parse(JSON.stringify(K)); PLAIN.lines.forEach(l => delete l.review);

const load = async (page, data) => {
  await page.evaluate(() => document.getElementById('menuPanel').classList.remove('open'));
  await page.click('#menuBtn'); await page.click('#pasteDataBtn');
  await page.evaluate(p => { document.getElementById('dataText').value = JSON.stringify(p); }, data);
  await page.evaluate(() => [...document.querySelectorAll('#dataBtns button')].find(x => x.textContent.includes('Load now')).click());
  await sleep(500);
};

(async () => {
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new',
    args: ['--autoplay-policy=no-user-gesture-required'], defaultViewport: { width: 1400, height: 900 } });
  const page = await b.newPage(); const errs = [];
  page.on('pageerror', e => errs.push(e.message)); page.on('dialog', d => d.accept());
  await page.goto(HTML); await page.evaluate(() => localStorage.clear());
  await page.evaluate(() => new Promise(r => { const q = indexedDB.deleteDatabase('stamper-db'); q.onsuccess = q.onerror = q.onblocked = () => r(); }));
  await page.goto(HTML);

  console.log('\nwithout marks nothing shows');
  await load(page, PLAIN);
  ck('no Review button on the screen', await page.evaluate(() => {
    const el = document.getElementById('reviewBtn');
    return el.hidden && getComputedStyle(el).display === 'none' && el.getBoundingClientRect().width === 0;
  }));
  ck('no marked line', await page.evaluate(() => !document.querySelector('#wordsArea .line.review, #wordsArea .reviewline')));

  console.log('\nwith marks');
  await load(page, K);
  await (await page.$('#audioFile')).uploadFile(WAV);
  await sleep(1200);
  ck('the Review button shows, counting 2', await page.evaluate(() => {
    const el = document.getElementById('reviewBtn');
    return getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().width > 0 &&
      document.querySelector('#reviewBtn b').textContent === '2';
  }));
  const marked = await page.evaluate(() => [...document.querySelectorAll('#wordsArea .line')].map(l => l.classList.contains('review')));
  ck('lines 2 and 4 are marked, 1 and 3 not', JSON.stringify(marked) === JSON.stringify([false, true, false, true]));
  ck('the mark says why', await page.evaluate(() =>
    document.querySelectorAll('#wordsArea .line')[1].querySelector('.reviewline').title.includes('nearly heard as sung twice')));

  await page.evaluate(() => { const p = document.getElementById('player'); p.pause(); p.currentTime = 0; document.body.focus(); });
  await page.keyboard.press('KeyR'); await sleep(400);
  let t = await page.evaluate(() => document.getElementById('player').currentTime);
  ck('R plays the next marked line from a second before it (line 2 at 4s → ~3s): ' + t.toFixed(2), t > 2.9 && t < 3.6);
  await page.evaluate(() => { const p = document.getElementById('player'); p.pause(); p.currentTime = 5; document.body.focus(); });
  await page.keyboard.press('KeyR'); await sleep(400);
  t = await page.evaluate(() => document.getElementById('player').currentTime);
  ck('R again goes on to line 4 (at 9s → ~8s): ' + t.toFixed(2), t > 7.9 && t < 8.6);
  await page.evaluate(() => { const p = document.getElementById('player'); p.pause(); p.currentTime = 10; });
  await page.click('#reviewBtn'); await sleep(400);
  t = await page.evaluate(() => document.getElementById('player').currentTime);
  ck('past the last mark, the button goes round to the first: ' + t.toFixed(2), t > 2.9 && t < 3.6);

  await page.evaluate(() => document.getElementById('player').pause());
  await page.evaluate(() => document.querySelectorAll('#wordsArea .line')[1].querySelector('.reviewdone').click());
  await sleep(300);
  ck('the tick takes line 2\'s mark off; 1 left', await page.evaluate(() =>
    !document.querySelectorAll('#wordsArea .line')[1].classList.contains('review') &&
    document.querySelector('#reviewBtn b').textContent === '1'));

  console.log('\nthe marks are kept');
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem(Object.keys(localStorage).find(k => /autosave|stamper/i.test(k))) || '{}'));
  ck('the project keeps the mark left (line 4)', saved && saved.review && JSON.stringify(Object.keys(saved.review)) === '["3"]');
  const DL = fs.mkdtempSync(path.join(os.tmpdir(), 'stamper-rv-dl-'));
  const cdp = await page.target().createCDPSession();
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL, eventsEnabled: true });
  await page.evaluate(() => document.getElementById('menuPanel').classList.remove('open'));
  await page.click('#menuBtn');
  await exportAs(page, ['json']);
  let out = null;
  for (let i = 0; i < 40 && !out; i++) {
    await sleep(150);
    const f = fs.readdirSync(DL).find(x => x.endsWith('.json'));
    if (f) { try { out = JSON.parse(fs.readFileSync(path.join(DL, f), 'utf8')); } catch (e) {} }
  }
  ck('the exported kirtan-lyrics file carries line 4\'s reasons, and no others', !!out &&
    JSON.stringify(out.lines.map(l => l.review || null)) === JSON.stringify([null, null, null, ['changed by the second opinion']]));

  await load(page, out || K);
  ck('read back, line 4 is marked again', await page.evaluate(() =>
    document.querySelectorAll('#wordsArea .line')[3].classList.contains('review') && document.querySelector('#reviewBtn b').textContent === '1'));

  ck('no page errors' + (errs.length ? ': ' + errs[0] : ''), errs.length === 0);
  console.log(`\n${pass} passed, ${fail} failed\n`);
  await Promise.race([b.close().catch(() => {}), sleep(5000)]);
  try { const pr = b.process(); if (pr) pr.kill('SIGKILL'); } catch (e) {}
  fs.rmSync(TMP, { recursive: true, force: true }); fs.rmSync(DL, { recursive: true, force: true });
  process.exit(fail ? 1 : 0);
})();
