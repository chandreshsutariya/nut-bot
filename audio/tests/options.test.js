/*
 * The options of Make sung lyrics and Auto stamp: not in the side panel but
 * in a popup each opens when clicked — Music Flamingo, Remove verse numbers
 * and Separate vocals first for Make sung lyrics, Separate vocals first for
 * Auto stamp — on unless turned off, remembered in the browser, sent with the
 * job; Cancel and Escape leave everything as it was, Enter goes; what would
 * be replaced is said in the popup, not asked in a browser dialog. A
 * stand-in server plays stamper_server.py.
 *   cd audio/tests && node options.test.js
 */
const puppeteer = require('puppeteer-core'); const http = require('http');
const path = require('path'); const fs = require('fs'); const os = require('os');
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const ROOT = path.resolve(__dirname, '..');
let pass = 0, fail = 0;
const ck = (n, o) => { console.log((o ? '  PASS ' : '  FAIL ') + n); o ? pass++ : fail++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const BOOK = 'કખ ગઘ, ચછ જઝ...ટેક\nપફ બભ મય રલ...૧';
const line = (id, gu, s) => ({ id, start: s, end: s + 2, gujarati: gu.join(' '), transliteration: gu.join(' '),
  meaning: '', words: gu.map((g, k) => ({ gu: g, tr: g, start: s + k * 0.5 })) });
const SUNG = { format: 'kirtan-lyrics', version: 2, title: 'tone', timingUnit: 'seconds',
  lines: [line(1, ['કખ', 'ગઘ,', 'ચછ', 'જઝ'], 0.2), line(2, ['પફ', 'બભ', 'મય', 'રલ'], 2.4)], displayGroups: [[1], [2]] };
const STAMPED = { app: 'word-stamper', v: 1, lyrics: SUNG.lines.map(l => l.gujarati).join('\n'), mode: 'word',
  words: SUNG.lines.flatMap((l, i) => l.words.map((w, k) => ({ t: w.gu, l: i, s: 0.3 + i * 2 + k * 0.4 }))) };

function tone() {
  const WAV = path.join(os.tmpdir(), 'options-tone.wav');
  const sr = 8000, n = sr * 5, d = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) d.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 440 * i / sr) * 8000), i * 2);
  const h = Buffer.alloc(44); h.write('RIFF', 0); h.writeUInt32LE(36 + d.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(sr, 24);
  h.writeUInt32LE(sr * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(d.length, 40);
  fs.writeFileSync(WAV, Buffer.concat([h, d]));
  return WAV;
}

(async () => {
  const html = fs.readFileSync(path.join(ROOT, 'stamper.html'), 'utf8');
  const posted = [];
  let health = { ok: true, flamingo: true, flamingoWhy: '' };
  const srv = http.createServer((rq, rs) => {
    const json = o => { rs.writeHead(200, { 'Content-Type': 'application/json' }); rs.end(JSON.stringify(o)); };
    if (rq.url.startsWith('/api/health')) return json(health);
    if (rq.url === '/api/sung' || rq.url === '/api/align') {
      let body = ''; rq.on('data', c => body += c);
      rq.on('end', () => { posted.push({ url: rq.url, body: JSON.parse(body) });
        json({ job: rq.url === '/api/sung' ? 's1' : 'a1' }); });
      return;
    }
    if (rq.url.startsWith('/api/job/')) {
      if (rq.url.endsWith('s1')) return json({ status: 'done', result: { kirtan: SUNG, lines: 2, marked: 0 } });
      return json({ status: 'done', result: { project: STAMPED, warnings: [] } });
    }
    rs.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); rs.end(html);
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const URL = 'http://127.0.0.1:' + srv.address().port + '/';
  const WAV = tone();
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', defaultViewport: { width: 1400, height: 900 } });
  const page = await b.newPage(); const errs = [], dialogs = [];
  page.on('pageerror', e => errs.push(e.message)); page.on('dialog', d => { dialogs.push(d.message()); d.accept(); });

  const popup = () => page.evaluate(() => {
    const m = document.getElementById('runModal'), shown = id => getComputedStyle(document.getElementById(id)).display !== 'none';
    const sw = id => ({ on: document.getElementById(id).checked, off: document.getElementById(id).disabled,
                        inPopup: m.contains(document.getElementById(id)) });
    return { open: m.classList.contains('show'), title: document.getElementById('runTitle').textContent,
      go: document.getElementById('runGoText').textContent, about: document.getElementById('runAbout').textContent,
      flamingoRow: shown('autoFlamingoRow'), numbersRow: shown('autoNoNumbersRow'),
      flamingo: sw('autoFlamingo'), numbers: sw('autoNoNumbers'), vocals: sw('autoVocals'),
      warn: shown('runWarn') ? document.getElementById('runWarn').textContent : '',
      note: document.getElementById('autoFlamingoNote').textContent, focus: document.activeElement.id };
  });
  const busy = () => page.evaluate(() => document.getElementById('autoStampBtn').disabled);
  const settle = async () => { await sleep(300); for (let i = 0; i < 30 && await busy(); i++) await sleep(300); await sleep(300); };
  const open = async () => { await page.click('#autoStampBtn'); await sleep(350); };
  const load = async () => {
    await page.evaluate(t => { document.getElementById('lyrics').value = t; }, BOOK);
    await page.click('#loadWordsBtn'); await sleep(300);
    await (await page.$('#audioFile')).uploadFile(WAV); await sleep(900);
  };

  try {
    await page.goto(URL); await page.evaluate(() => localStorage.clear());
    await page.goto(URL); await sleep(900);

    console.log('\nthe side panel');
    const side = await page.evaluate(() => ({
      inPanel: ['autoFlamingo', 'autoNoNumbers', 'autoVocals'].filter(id =>
        !document.getElementById('runModal').contains(document.getElementById(id))),
      section: getComputedStyle(document.getElementById('autoSection')).display !== 'none',
      status: !!document.getElementById('autoSection').contains(document.getElementById('autoStatus')) }));
    ck('the switches are in the popup, none left in the side panel (' + JSON.stringify(side.inPanel) + ')',
      side.inPanel.length === 0);
    ck('the side panel keeps what the jobs say (Auto stamping, its status)', side.section && side.status);

    console.log('\nnothing to make yet');
    await open();
    ck('with no song loaded, Make sung lyrics says so and opens nothing', !(await popup()).open &&
      /Load an audio file first/.test(await page.evaluate(() => document.getElementById('toast').textContent)));

    console.log('\nMake sung lyrics');
    await load();
    const said = await page.evaluate(() => document.getElementById('toast').classList.contains('show'));
    await open();
    let s = await popup();
    ck('its options open first: "' + s.title + '"', s.open && s.title === 'Make sung lyrics' && s.go === 'Make sung lyrics' &&
      /as they are sung/.test(s.about));
    ck('Music Flamingo, Remove verse numbers and Separate vocals first — all on to start',
      s.flamingoRow && s.numbersRow && s.flamingo.on && !s.flamingo.off && s.numbers.on && s.vocals.on);
    ck('the message left from loading (' + said + ') goes, rather than cover the popup',
      !(await page.evaluate(() => document.getElementById('toast').classList.contains('show'))));
    ck('nothing would be replaced, so nothing is said of it', s.warn === '');
    ck('the first switch has the focus (' + s.focus + ')', s.focus === 'autoFlamingo');
    await page.click('#runCancel'); await sleep(300);
    ck('Cancel closes it, and nothing is sent', !(await popup()).open && posted.length === 0 && !(await busy()));
    await open();
    await page.keyboard.press('Escape'); await sleep(300);
    ck('Escape too', !(await popup()).open && posted.length === 0);
    await open();
    await page.click('#autoNoNumbers'); await sleep(150);
    await page.click('#runGo'); await settle();
    let p = posted[0] || { body: {} };
    ck('Make sung lyrics sends what was chosen: Flamingo on, the numbers kept, the voice separated',
      p.url === '/api/sung' && p.body.flamingo === true && p.body.noNumbers === false && p.body.separateVocals === true);

    console.log('\nremembered');
    await page.goto(URL); await sleep(1200);
    await page.click('#lyricsKind input[value="book"]'); await sleep(200);
    await open();
    s = await popup();
    ck('after a reload, as last chosen: the numbers kept, the others on',
      s.open && !s.numbers.on && s.flamingo.on && s.vocals.on);
    await page.click('#autoNoNumbers'); await sleep(150);
    await page.keyboard.press('Enter'); await settle();
    p = posted[1] || { body: {} };
    ck('Enter goes — with the numbers off again', !(await popup()).open && p.url === '/api/sung' && p.body.noNumbers === true);
    ck('no browser dialog was asked anywhere', dialogs.length === 0);

    console.log('\nAuto stamp');
    await open();
    s = await popup();
    ck('its own popup: "' + s.title + '", only Separate vocals first', s.open && s.title === 'Auto stamp' &&
      s.go === 'Auto stamp' && !s.flamingoRow && !s.numbersRow && /every word/.test(s.about));
    ck('the rough times the sung step gave are not called stamps to lose', s.warn === '');
    await page.click('#autoVocals'); await sleep(150);
    await page.click('#runGo'); await settle();
    p = posted[2] || { body: {} };
    ck('Auto stamp sends the lyrics as sung, the voice not separated, as chosen',
      p.url === '/api/align' && p.body.separateVocals === false && p.body.flamingo === undefined);
    await open();
    s = await popup();
    ck('with stamps made, it says they will be replaced (' + s.warn + ')', s.open && /replaces the current stamps/.test(s.warn));
    ck('and Separate vocals first is as last chosen (off)', !s.vocals.on);
    await page.click('#runCancel'); await sleep(300);
    ck('Cancel keeps the stamps (' + posted.length + ' jobs)', posted.length === 3);

    console.log('\na server without Music Flamingo');
    health = { ok: true, flamingo: false, flamingoWhy: "Music Flamingo needs llama.cpp's llama-mtmd-cli" };
    await page.goto(URL); await sleep(1200);
    await page.click('#lyricsKind input[value="book"]'); await sleep(200);
    await open();
    s = await popup();
    ck('its switch is off and greyed out, and says what to do', s.open && !s.flamingo.on && s.flamingo.off &&
      /^Not on this server yet/.test(s.note));
    await page.click('#runGo'); await settle();
    p = posted[3] || { body: {} };
    ck('Make sung lyrics does not ask for it', p.url === '/api/sung' && p.body.flamingo === false);
    ck('and the choice made where it can listen is kept for when it can',
      await page.evaluate(() => JSON.parse(localStorage.getItem('word-stamper-run-options')).autoFlamingo === true));
  } catch (e) {
    ck('no errors: ' + e.message, false);
  }
  ck('no page errors' + (errs.length ? ': ' + errs[0] : ''), errs.length === 0);
  await Promise.race([b.close().catch(() => {}), sleep(5000)]);
  srv.close(); fs.rmSync(WAV, { force: true });
  console.log(`\n${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
})();
