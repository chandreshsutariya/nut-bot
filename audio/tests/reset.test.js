/*
 * Reset project clears the lyrics and everything kept beside them: after
 * Make sung lyrics, the book's lyrics and English ("The book's lyrics —
 * kept"), "as sung", the lines marked to review and the boxes' own undo —
 * not only the lyrics box. A stand-in server plays stamper_server.py.
 *   cd audio/tests && node reset.test.js
 */
const puppeteer = require('puppeteer-core');
let pass = 0, fail = 0;
const ck = (n, o) => { console.log((o ? '  PASS ' : '  FAIL ') + n); o ? pass++ : fail++; }; const http = require('http'); const path = require('path'); const fs = require('fs'); const os = require('os');
const ROOT = path.resolve(__dirname, '..'); const sleep = ms => new Promise(r => setTimeout(r, ms));
const SUNG = { format: 'kirtan-lyrics', version: 2, title: 'tone', timingUnit: 'seconds', lines: [
  { id: 1, start: 0.2, end: 2, gujarati: 'કખ ગઘ ચછ', transliteration: 'Kakh gagh chachh', meaning: '',
    words: [{ gu: 'કખ', tr: 'Kakh', start: 0.2 }, { gu: 'ગઘ', tr: 'gagh', start: 0.7 }, { gu: 'ચછ', tr: 'chachh', start: 1.2 }],
    review: ['x'] }], displayGroups: [[1]] };
(async () => {
  const html = fs.readFileSync(path.join(ROOT, 'stamper.html'), 'utf8');
  const srv = http.createServer((rq, rs) => {
    const json = o => { rs.writeHead(200, { 'Content-Type': 'application/json' }); rs.end(JSON.stringify(o)); };
    if (rq.url.startsWith('/api/health')) return json({ ok: true, flamingo: false });
    if (rq.url === '/api/sung') { rq.resume(); rq.on('end', () => json({ job: 's1' })); return; }
    if (rq.url.startsWith('/api/job/')) return json({ status: 'done', result: { kirtan: SUNG, lines: 1, marked: 1 } });
    rs.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); rs.end(html);
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const URL = 'http://127.0.0.1:' + srv.address().port + '/';
  const b = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new', defaultViewport: { width: 1400, height: 900 } });
  const page = await b.newPage(); page.on('dialog', d => d.accept()); const errs = []; page.on('pageerror', e => errs.push(e.message));
  await page.goto(URL); await page.evaluate(() => localStorage.clear()); await page.goto(URL); await sleep(900);
  const WAV = path.join(os.tmpdir(), 'reset-tone.wav');
  { const sr = 8000, n = sr * 3, d = Buffer.alloc(n * 2); const h = Buffer.alloc(44); h.write('RIFF', 0); h.writeUInt32LE(36 + d.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
    h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(sr, 24); h.writeUInt32LE(sr * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(d.length, 40);
    fs.writeFileSync(WAV, Buffer.concat([h, d])); }
  const look = label => page.evaluate(l => ({ l, lyrics: document.getElementById('lyrics').value, en: document.getElementById('lyricsEn').value,
    book: document.getElementById('bookLyrics').value, bookShown: getComputedStyle(document.getElementById('bookDetails')).display !== 'none',
    kind: (document.querySelector('#lyricsKind input:checked') || {}).value,
    words: document.getElementById('statWords').textContent,
    saved: (() => { try { const d = JSON.parse(localStorage.getItem('word-stamper-autosave') || 'null'); return d && { lyrics: d.lyrics, book: d.book || d.bookText, kind: d.lyricsKind || d.kind }; } catch (e) { return 'bad'; } })() }), label);
  await page.evaluate(() => { document.getElementById('lyrics').value = 'કખ ગઘ...ટેક\nચછ જઝ...૧'; document.getElementById('lyricsEn').value = 'Kakh gagh\nChachh jajh'; });
  await page.click('#loadWordsBtn'); await sleep(300);
  await (await page.$('#audioFile')).uploadFile(WAV); await sleep(900);
  await page.click('#autoStampBtn'); await sleep(300); await page.click('#runGo'); await sleep(3500);
  let s = await look('after Make sung lyrics');
  ck('before: the lyrics as sung, the book\'s lyrics kept beside them, "as sung"', s.lyrics && s.bookShown && s.book && s.kind === 'sung');
  await page.evaluate(() => document.getElementById('menuBtn').click());
  await page.evaluate(() => document.getElementById('resetBtn').click()); await sleep(800);
  s = await look('right after Reset');
  ck('Reset clears the lyrics and their English', s.lyrics === '' && s.en === '' && s.words === '0');
  ck('and the book\'s lyrics kept beside them, which no longer show (' + JSON.stringify(s.book) + ')', s.book === '' && !s.bookShown);
  ck('and goes back to "as in the book"', s.kind === 'book');
  ck('and leaves nothing saved', s.saved === null);
  ck('no line marked to review, no job status left', await page.evaluate(() =>
    !document.querySelector('#wordsArea .line.review') && document.getElementById('autoStatus').textContent === '' &&
    document.getElementById('autoLive').hidden));
  await page.focus('#lyrics'); await page.keyboard.down('Meta'); await page.keyboard.press('KeyZ'); await page.keyboard.up('Meta'); await sleep(300);
  s = await look('after ⌘Z in the lyrics box');
  ck('⌘Z in the empty box does not bring the old lyrics back', s.lyrics === '');
  await page.goto(URL); await sleep(1200);
  s = await look('after reopening the page');
  ck('reopened, the page is empty too', s.lyrics === '' && s.book === '' && s.kind === 'book');
  ck('no page errors' + (errs.length ? ': ' + errs[0] : ''), errs.length === 0);
  await b.close(); srv.close(); fs.rmSync(WAV, { force: true });
  console.log(`\n${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
})();
