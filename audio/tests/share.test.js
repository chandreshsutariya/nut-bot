/*
 * word-stamper.html — the shareable build, with AI auto stamping stripped out.
 *   cd audio/tests && node share.test.js
 *
 * Two jobs: prove the feature is really gone (including the branch that only
 * fires when a server is answering), and prove that taking it out did not
 * break the app around it — it is the file that gets handed to other people,
 * so "it opens" is not enough.
 */
const puppeteer = require('puppeteer-core');
const { execFileSync } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const ROOT = path.resolve(__dirname, '..');
const FILE = path.join(ROOT, 'word-stamper.html');
const HTML = 'file://' + FILE;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'stamper-share-'));
const WAV = path.join(TMP, 'tone.wav');
(function () {
  const sr = 8000, n = sr * 4, d = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) d.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 440 * i / sr) * 8000), i * 2);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + d.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(sr, 24);
  h.writeUInt32LE(sr * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(d.length, 40);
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

const L = ['aaa bbb ccc', 'ddd eee'];
const P = { app: 'word-stamper', v: 1, lyrics: L.join('\n'),
  english: ['one two three', 'four five'].join('\n'),
  words: L.flatMap((t, l) => t.split(' ').map((w, k) => ({ t: w, l, s: 0.3 + l * 1.2 + k * 0.3 }))) };

const loadProject = async page => {
  await page.evaluate(() => document.getElementById('menuBtn').click());
  await page.evaluate(() => document.getElementById('pasteDataBtn').click());
  await page.evaluate(p => { document.getElementById('dataText').value = JSON.stringify(p); }, P);
  await page.evaluate(() => [...document.querySelectorAll('#dataBtns button')]
    .find(x => x.textContent.includes('Load now')).click());
  await sleep(400);
};

(async () => {
  console.log('\nthe file on disk matches stamper.html');
  let fresh = true, why = '';
  try {
    execFileSync(process.execPath, [path.join(ROOT, 'tools', 'make-share.js'), '--check'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) { fresh = false; why = (e.stdout || '') + (e.stderr || ''); }
  ck('the shared build is up to date' + (fresh ? '' : ': ' + why.trim()), fresh);

  const text = fs.readFileSync(FILE, 'utf8');
  ck('it is one self-contained file (' + Math.round(text.length / 1024) + ' KB)',
     !/<script[^>]+\bsrc=/i.test(text) && !/<link[^>]+stylesheet/i.test(text));
  ck('it says where it came from', /Generated from stamper\.html/.test(text));

  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new',
    args: ['--autoplay-policy=no-user-gesture-required'],
    defaultViewport: { width: 1400, height: 900 } });
  const page = await b.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push(e.message));
  page.on('dialog', d => d.accept());
  await page.goto(HTML);
  await page.evaluate(() => localStorage.clear());
  await page.evaluate(() => new Promise(r => {
    const q = indexedDB.deleteDatabase('stamper-db'); q.onsuccess = q.onerror = q.onblocked = () => r();
  }));
  await page.goto(HTML);

  console.log('\nauto stamping is gone');
  const gone = await page.evaluate(() => ['autoStampBtn', 'autoSection', 'autoVocals', 'autoStatus', 'runModal', 'autoFlamingo', 'autoNoNumbers']
    .filter(id => document.getElementById(id)));
  ck('none of its elements exist' + (gone.length ? ': ' + gone.join(',') : ''), gone.length === 0);
  const helpText = await page.evaluate(() => {
    document.getElementById('menuBtn').click();
    document.getElementById('helpBtn').click();
    return document.getElementById('helpBody').innerText;
  });
  await sleep(300);
  ck('the help guide does not mention it', !/auto.?stamp/i.test(helpText));
  ck('but the rest of the guide is still there (' + helpText.length + ' chars)',
     /Getting started/.test(helpText) && /Timeline/.test(helpText) && helpText.length > 2000);
  await page.keyboard.press('Escape'); await sleep(250);

  console.log('\nthe app still works');
  await loadProject(page);
  await (await page.$('#audioFile')).uploadFile(WAV);
  await sleep(1200);
  const built = await page.evaluate(() => ({
    words: document.querySelectorAll('#wordsArea .word').length,
    lines: document.querySelectorAll('#wordsArea .line').length,
    en: document.querySelectorAll('.line-en').length,
    blocks: document.querySelectorAll('#tlBlocks .tl-block').length,
    stamped: document.getElementById('statStamped').textContent }));
  ck('the lyrics load (' + built.words + ' words, ' + built.lines + ' lines)',
     built.words === 5 && built.lines === 2 && built.en === 2);
  ck('the timeline draws them (' + built.blocks + ' blocks)', built.blocks === 2);
  ck('the header counts them (' + built.stamped + ')', built.stamped === '5');

  // the export everyone actually wants out of it — checked before anything
  // below disturbs the stamps
  await exportAs(page, ['srt', 'line', 'both'], 'exportCopy');
  const srt = await page.evaluate(() => document.getElementById('dataText').value);
  await sleep(250);
  ck('it exports a real SRT (' + JSON.stringify(srt.slice(0, 46)) + ' …)',
     /^1\r?\n00:00:00,300 --> 00:00:01,500\r?\naaa bbb ccc\r?\none two three/.test(srt) &&
     /\n2\r?\n00:00:01,500 --> 00:00:04,000\r?\nddd eee/.test(srt));
  await page.keyboard.press('Escape'); await sleep(250);

  // a real stamp, by hand, the way the file is meant to be used
  await page.evaluate(() => {
    document.querySelectorAll('#wordsArea .delline')[0].click();
    document.getElementById('player').currentTime = 0.8;
    document.body.focus();
  });
  await sleep(350);
  await page.keyboard.press('Space'); await sleep(300);
  const st = await page.evaluate(() => {
    const d = JSON.parse(localStorage.getItem('word-stamper-autosave') || '{}');
    return (d.words || []).map(w => w.s);
  });
  ck('Space stamps the word under the cursor (' + st[0] + 's)', st[0] > 0.7 && st[0] < 0.95);

  console.log('\nand it stays gone when a server is answering');
  // the /api/health call is still there — it is what greets a logged-in user —
  // so this is the check that its auto-stamping branch really went with it
  const srv = http.createServer((rq, rs) => {
    if (rq.url.startsWith('/api/health')) {
      rs.writeHead(200, { 'Content-Type': 'application/json' });
      rs.end(JSON.stringify({ ok: true, user: 'someone@example.com' }));
    } else {
      rs.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      rs.end(text);
    }
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  await page.goto('http://127.0.0.1:' + srv.address().port + '/');
  await sleep(1000);
  const served = await page.evaluate(() => ({
    auto: !!document.getElementById('autoStampBtn') || !!document.getElementById('autoSection'),
    logout: getComputedStyle(document.getElementById('logoutBtn')).display !== 'none',
    label: document.getElementById('logoutBtn').textContent }));
  ck('no auto stamping appears', !served.auto);
  ck('the logout button still works, so the health check survived intact',
     served.logout && /someone@example\.com/.test(served.label));
  srv.close();

  console.log('\na project that kept the book\'s lyrics');
  // made from the book's lyrics on the hosted app, opened here: the book's
  // lyrics are part of the project, so full screen shows them beside the rest
  const BOOK = 'aaa bbb ccc...ટેક';
  await page.evaluate(() => document.getElementById('menuPanel').classList.remove('open'));
  await page.evaluate(() => document.getElementById('menuBtn').click());
  await page.evaluate(() => document.getElementById('pasteDataBtn').click());
  await page.evaluate(p => { document.getElementById('dataText').value = JSON.stringify(p); },
    Object.assign({}, P, { lyricsKind: 'sung', bookLyrics: BOOK, bookEnglish: 'one two three' }));
  await page.evaluate(() => [...document.querySelectorAll('#dataBtns button')]
    .find(x => x.textContent.includes('Load now')).click());
  await sleep(400);
  await page.evaluate(() => document.getElementById('lyricsFullBtn').click());
  await sleep(300);
  const kept = await page.evaluate(() => ({
    shown: !document.getElementById('bookCol').hidden,
    book: document.getElementById('bookBig').value, ro: document.getElementById('bookBig').readOnly,
    label: document.getElementById('lyricsBigLabel').textContent }));
  ck('full screen shows them, read only, beside the lyrics and the English',
     kept.shown && kept.book === BOOK && kept.ro && /^As sung/.test(kept.label));
  await page.evaluate(() => document.getElementById('lyricsFullDone').click());
  await sleep(200);

  ck('no page errors' + (errs.length ? ': ' + errs[0] : ''), errs.length === 0);
  console.log(`\n${pass} passed, ${fail} failed\n`);
  await Promise.race([b.close().catch(() => {}), sleep(5000)]);
  try { const pr = b.process(); if (pr) pr.kill('SIGKILL'); } catch (e) {}
  fs.rmSync(TMP, { recursive: true, force: true });
  // exitCode, not exit(): console.log to a pipe is async, and exiting
  // outright can drop the summary line run-all.js reads
  process.exitCode = fail ? 1 : 0;
})();
