/*
 * From the book's lyrics to a stamped kirtan, in two steps. With the lyrics
 * "as in the book", the top-bar button makes the lyrics as sung (the server's
 * /api/sung) and shows them with the lines worth a listen marked; then, "as
 * sung", Auto stamp stamps them (/api/align) — keeping the marks and the
 * book's lyrics. A stand-in server plays stamper_server.py.
 *   cd audio/tests && node sung.test.js
 */
const puppeteer = require('puppeteer-core'); const http = require('http');
const path = require('path'); const fs = require('fs'); const os = require('os');
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const ROOT = path.resolve(__dirname, '..');
let pass = 0, fail = 0;
const ck = (n, o) => { console.log((o ? '  PASS ' : '  FAIL ') + n); o ? pass++ : fail++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const BOOK = 'કખ ગઘ, ચછ જઝ...ટેક\nપફ બભ મય રલ...૧';
const BOOK_EN = 'Kakh gagh, chachh jajh\nPaph babh may ral';
const line = (id, gu, en, s, review) => Object.assign({ id, start: s, end: s + 2, gujarati: gu.join(' '),
  transliteration: en.join(' '), meaning: '', words: gu.map((g, k) => ({ gu: g, tr: en[k], start: s + k * 0.5 })) },
  review ? { review } : {});
const SUNG = { format: 'kirtan-lyrics', version: 2, title: 'tone', timingUnit: 'seconds', lines: [
  line(1, ['કખ', 'ગઘ,', 'ચછ', 'જઝ'], ['Kakh', 'gagh,', 'chachh', 'jajh'], 0.2, null),
  line(2, ['કખ', 'ગઘ,', 'ચછ', 'જઝ'], ['Kakh', 'gagh,', 'chachh', 'jajh'], 2.4, ['nearly heard as sung twice — a repeat missed or added?']),
  line(3, ['પફ', 'બભ', 'મય', 'રલ...૧'], ['Paph', 'babh', 'may', 'ral...1'], 4.6, null)],
  displayGroups: [[1], [2], [3]] };
const SUNG_TEXT = SUNG.lines.map(l => l.gujarati).join('\n');
const STAMPED = { app: 'word-stamper', v: 1, lyrics: SUNG_TEXT, mode: 'word',
  words: SUNG.lines.flatMap((l, i) => l.words.map((w, k) => ({ t: w.gu, l: i, s: 0.3 + i * 2 + k * 0.4 }))) };

(async () => {
  const html = fs.readFileSync(path.join(ROOT, 'stamper.html'), 'utf8');
  const posted = [];
  let stage = 0;
  const srv = http.createServer((rq, rs) => {
    const json = o => { rs.writeHead(200, { 'Content-Type': 'application/json' }); rs.end(JSON.stringify(o)); };
    if (rq.url.startsWith('/api/health')) return json({ ok: true });
    if (rq.url === '/api/sung' || rq.url === '/api/align') {
      let body = ''; rq.on('data', c => body += c);
      rq.on('end', () => { posted.push({ url: rq.url, body: JSON.parse(body) }); stage = 0;
        json({ job: rq.url === '/api/sung' ? 's1' : 'a1' }); });
      return;
    }
    if (rq.url.startsWith('/api/job/')) {
      stage++;
      if (stage < 2) return json({ status: 'running', progress: rq.url.endsWith('s1') ? 'finding how the 2 written lines were sung…' : 'aligning lyrics…' });
      if (rq.url.endsWith('s1')) return json({ status: 'done', result: { kirtan: SUNG, lines: 3, marked: 1 } });
      return json({ status: 'done', result: { project: STAMPED, warnings: [] } });
    }
    rs.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); rs.end(html);
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const URL = 'http://127.0.0.1:' + srv.address().port + '/';
  const WAV = path.join(os.tmpdir(), 'sung-tone.wav');
  (function () {
    const sr = 8000, n = sr * 8, d = Buffer.alloc(n * 2);
    for (let i = 0; i < n; i++) d.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 440 * i / sr) * 8000), i * 2);
    const h = Buffer.alloc(44); h.write('RIFF', 0); h.writeUInt32LE(36 + d.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
    h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(sr, 24);
    h.writeUInt32LE(sr * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(d.length, 40);
    fs.writeFileSync(WAV, Buffer.concat([h, d]));
  })();

  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', defaultViewport: { width: 1512, height: 900 } });
  const page = await b.newPage(); const errs = []; const dialogs = [];
  page.on('pageerror', e => errs.push(e.message)); page.on('dialog', d => { dialogs.push(d.message()); d.accept(); });
  await page.goto(URL); await page.evaluate(() => localStorage.clear());
  await page.goto(URL); await sleep(900);
  const state = () => page.evaluate(() => ({
    kind: (document.querySelector('#lyricsKind input:checked') || {}).value,
    switchShown: getComputedStyle(document.getElementById('lyricsKind')).display !== 'none',
    btn: document.getElementById('autoStampBtn').textContent.trim(),
    busy: document.getElementById('autoStampBtn').disabled,
    lyrics: document.getElementById('lyrics').value, english: document.getElementById('lyricsEn').value,
    book: document.getElementById('bookLyrics').value,
    bookShown: getComputedStyle(document.getElementById('bookDetails')).display !== 'none',
    marked: [...document.querySelectorAll('#wordsArea .line')].map(l => l.classList.contains('review')),
    first: (JSON.parse(localStorage.getItem('word-stamper-autosave') || '{}').words || [])[0] }));
  const finish = async () => { for (let i = 0; i < 30 && (await state()).busy; i++) await sleep(300); await sleep(300); };

  console.log('\nthe switch');
  let s = await state();
  ck('with a server, the switch shows above the lyrics, on "as in the book"', s.switchShown && s.kind === 'book');
  ck('and the top-bar button reads Make sung lyrics (' + s.btn + ')', /Make sung lyrics/.test(s.btn));

  console.log('\nstep one: the lyrics as sung, from the book\'s');
  await page.evaluate((t, e) => { document.getElementById('lyrics').value = t; document.getElementById('lyricsEn').value = e; }, BOOK, BOOK_EN);
  await page.click('#loadWordsBtn'); await sleep(300);
  await (await page.$('#audioFile')).uploadFile(WAV); await sleep(900);
  await page.click('#autoStampBtn'); await sleep(300);
  const warned1 = await page.evaluate(() => getComputedStyle(document.getElementById('runWarn')).display !== 'none');
  await page.click('#runGo'); await sleep(400);
  ck('it works, and says so (' + (await state()).btn + ')', (await state()).busy && /Making/.test((await state()).btn));
  await finish();
  const p1 = posted[0] || { body: {} };
  ck('it asked the server for the lyrics as sung, with the book\'s lyrics and English', p1.url === '/api/sung' &&
    p1.body.lyrics === BOOK && p1.body.english === BOOK_EN && /^data:/.test(p1.body.audio || ''));
  s = await state();
  ck('the box now holds the lyrics as sung', s.lyrics.trim() === SUNG_TEXT);
  ck('their English came with them', s.english.split('\n')[2] === 'Paph babh may ral...1');
  ck('the line worth a listen is marked (line 2)', JSON.stringify(s.marked) === '[false,true,false]');
  ck('the switch moved to "as sung", the button to Auto stamp (' + s.btn + ')', s.kind === 'sung' && /Auto stamp/.test(s.btn));
  ck('the book\'s lyrics are kept, shown below the box', s.bookShown && s.book === BOOK);
  ck('it warned of nothing, there being no stamps to lose', !warned1 && dialogs.length === 0);

  console.log('\nstep two: stamped');
  await page.click('#autoStampBtn'); await sleep(300);
  const warned2 = await page.evaluate(() => getComputedStyle(document.getElementById('runWarn')).display !== 'none');
  await page.click('#runGo'); await finish();
  const p2 = posted[1] || { body: {} };
  ck('Auto stamp sent the lyrics as sung', p2.url === '/api/align' && p2.body.lyrics.trim() === SUNG_TEXT);
  ck('without warning of replacing the rough stamps', !warned2 && dialogs.length === 0);
  s = await state();
  ck('the stamps arrived', s.first && s.first.s === 0.3);
  ck('the mark not yet listened to is still there', JSON.stringify(s.marked) === '[false,true,false]');
  ck('and so are the book\'s lyrics', s.bookShown && s.book === BOOK && s.kind === 'sung');

  console.log('\nkept with the project');
  await page.goto(URL); await sleep(1400);
  s = await state();
  ck('after a reload: "as sung", the book\'s lyrics, the mark', s.kind === 'sung' && s.book === BOOK && JSON.stringify(s.marked) === '[false,true,false]');

  console.log('\nfull screen: the book\'s lyrics, the lyrics as sung and their English, side by side');
  await page.click('#lyricsFullBtn'); await sleep(400);
  const three = await page.evaluate(() => {
    const r = id => document.getElementById(id).getBoundingClientRect();
    const b = r('bookBig'), g = r('lyricsBig'), e = r('lyricsEnBig');
    const heads = [...document.querySelectorAll('#bigCols .bigcol')].filter(c => !c.hidden).map(c => c.querySelector('label'));
    return {
      open: document.getElementById('lyricsModal').classList.contains('show'),
      shown: !document.getElementById('bookCol').hidden && b.width > 100,
      inRow: b.right <= g.left && g.right <= e.left && Math.abs(b.top - g.top) < 2 && Math.abs(g.top - e.top) < 2,
      book: document.getElementById('bookBig').value, ro: document.getElementById('bookBig').readOnly,
      gu: document.getElementById('lyricsBig').value, en: document.getElementById('lyricsEnBig').value,
      label: document.getElementById('lyricsBigLabel').textContent,
      bookN: document.getElementById('bookBigN').textContent, guN: document.getElementById('lyricsBigN').textContent,
      wide: document.querySelector('#lyricsModal .modal').getBoundingClientRect().width,
      oneLine: heads.length === 3 && heads.every(h => h.getBoundingClientRect().height <= 20),
      focus: document.activeElement && document.activeElement.id,
    };
  });
  ck('Full screen shows three columns side by side: the book\'s lyrics, the lyrics as sung, the English',
    three.open && three.shown && three.inRow);
  ck('the book\'s lyrics as they were given, read only', three.book === BOOK && three.ro);
  ck('the lyrics as sung and their English beside them',
    three.gu.trim() === SUNG_TEXT && three.en.split('\n')[2] === 'Paph babh may ral...1');
  ck('each says what it is and how many lines it has (' + three.bookN + ', ' + three.guN + ')',
    /^As sung/.test(three.label) && /2 lines/.test(three.bookN) && /3 lines/.test(three.guN));
  ck('the window widens for three (' + Math.round(three.wide) + ' px), each heading one line', three.wide > 1150 && three.oneLine);
  ck('it opens with the caret in the lyrics as sung, not in the book\'s (' + three.focus + ')', three.focus === 'lyricsBig');
  await page.click('#lyricsFullDone'); await sleep(300);
  // from the English section's own button, the English column
  await page.evaluate(() => document.getElementById('lyricsEnFullBtn').click()); await sleep(400);
  ck('opened from the English, it starts in the English column',
    await page.evaluate(() => document.activeElement && document.activeElement.id === 'lyricsEnBig'));
  await page.click('#lyricsFullDone'); await sleep(300);
  s = await state();
  ck('closing it leaves all three as they were', s.book === BOOK && s.lyrics.trim() === SUNG_TEXT && s.kind === 'sung');

  console.log('\nback to the book');
  await page.click('#bookDetails summary'); await sleep(200);
  await page.click('#backToBookBtn'); await sleep(600);
  s = await state();
  ck('the book\'s lyrics and English are back, on "as in the book"', s.lyrics.trim() === BOOK && s.english === BOOK_EN && s.kind === 'book' && !s.bookShown);
  ck('the button is Make sung lyrics again', /Make sung lyrics/.test(s.btn));
  await page.click('#lyricsFullBtn'); await sleep(300);
  const two = await page.evaluate(() => ({
    hidden: document.getElementById('bookCol').hidden, gu: document.getElementById('lyricsBig').value,
    label: document.getElementById('lyricsBigLabel').textContent,
    wide: document.querySelector('#lyricsModal .modal').getBoundingClientRect().width }));
  ck('full screen is two columns again, the Gujarati said to be as in the book (' + two.label + ')',
    two.hidden && two.gu.trim() === BOOK && /^As in the book/.test(two.label) && two.wide <= 1100);
  await page.click('#lyricsFullDone'); await sleep(300);

  console.log('\nlyrics already as sung go straight to stamping');
  await page.evaluate(() => { const r = document.querySelector('#lyricsKind input[value="sung"]'); r.click(); });
  await sleep(200);
  await page.click('#autoStampBtn'); await sleep(300); await page.click('#runGo'); await finish();
  ck('"as sung" sends them to be stamped, not made', (posted[posted.length - 1] || {}).url === '/api/align' &&
    posted.filter(p => p.url === '/api/sung').length === 1);

  ck('no page errors' + (errs.length ? ': ' + errs[0] : ''), errs.length === 0);
  console.log(`\n${pass} passed, ${fail} failed\n`);
  await Promise.race([b.close().catch(() => {}), sleep(5000)]);
  try { const pr = b.process(); if (pr) pr.kill('SIGKILL'); } catch (e) {}
  srv.close(); fs.rmSync(WAV, { force: true });
  process.exit(fail ? 1 : 0);
})();
