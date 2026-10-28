/*
 * Auto stamping runs on the server for minutes. You must be able to tell,
 * from the page, whether it is working or stuck.
 *   cd audio/tests && node autostamp.test.js
 *
 * Stands up a real HTTP server that plays the part of stamper_server.py and
 * walks a job through its stages.
 */
const puppeteer = require('puppeteer-core');
const http = require('http');
const path = require('path');
const fs = require('fs');

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const ROOT = path.resolve(__dirname, '..');

let pass = 0, fail = 0;
const ck = (n, o) => { console.log((o ? '  PASS ' : '  FAIL ') + n); o ? pass++ : fail++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const L = ['aaa bbb', 'ccc ddd'];
const P = { app: 'word-stamper', v: 1, lyrics: L.join('\n'), english: 'one two\nthree four',
  words: L.flatMap((t, l) => t.split(' ').map(w => ({ t: w, l, s: null }))) };
const RESULT = { project: { app: 'word-stamper', v: 1, lyrics: L.join('\n'), mode: 'line',
  ends: { '0': 1.9 }, words: [{ t: 'aaa', l: 0, s: 0.4 }, { t: 'bbb', l: 0, s: 0.9 },
                              { t: 'ccc', l: 1, s: 1.9 }, { t: 'ddd', l: 1, s: 2.4 }] } };

(async () => {
  const html = fs.readFileSync(path.join(ROOT, 'stamper.html'), 'utf8');
  // the job's stages, handed out one poll at a time
  let stage = 0, warnings = [], failWith = null;
  const STAGES = ['separating vocals with demucs…', 'aligning lyrics…', 'done'];
  const srv = http.createServer((rq, rs) => {
    const json = o => { rs.writeHead(200, { 'Content-Type': 'application/json' }); rs.end(JSON.stringify(o)); };
    if (rq.url.startsWith('/api/health')) return json({ ok: true, user: 'tester@example.com' });
    if (rq.url.startsWith('/api/align')) { rq.resume(); rq.on('end', () => json({ job: 'j1' })); return; }
    if (rq.url.startsWith('/api/job/')) {
      if (failWith) return json({ status: 'error', error: failWith });
      const s = STAGES[Math.min(stage, STAGES.length - 1)];
      stage++;
      if (s === 'done') return json({ status: 'done', result: { ...RESULT, warnings } });
      return json({ status: 'working', progress: s });
    }
    rs.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    rs.end(html);
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const URL = 'http://127.0.0.1:' + srv.address().port + '/';

  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new',
    defaultViewport: { width: 1512, height: 900 } });
  const page = await b.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push(e.message));
  page.on('dialog', d => d.accept());
  await page.goto(URL);
  await page.evaluate(() => localStorage.clear());
  await page.goto(URL);
  await sleep(900);

  const live = () => page.evaluate(() => {
    const e = document.getElementById('autoLive');
    return { shown: !e.hidden, text: document.getElementById('autoLiveText').textContent,
             time: document.getElementById('autoLiveTime').textContent,
             done: e.classList.contains('done'), warn: e.classList.contains('warn'),
             spinning: !e.classList.contains('done') && !e.classList.contains('warn'),
             btn: document.getElementById('autoStampBtn').textContent,
             busy: document.getElementById('autoStampBtn').disabled };
  });

  console.log('\nbefore it starts');
  ck('the auto stamp button is there, served by a server', await page.evaluate(() =>
    getComputedStyle(document.getElementById('autoStampBtn')).display !== 'none'));
  ck('and no status is showing', !(await live()).shown);

  // load a project and some audio so the job can start
  await page.evaluate(() => document.getElementById('menuBtn').click());
  await page.evaluate(() => document.getElementById('pasteDataBtn').click());
  await page.evaluate(p => { document.getElementById('dataText').value = JSON.stringify(p); }, P);
  await page.evaluate(() => [...document.querySelectorAll('#dataBtns button')]
    .find(x => x.textContent.includes('Load now')).click());
  await sleep(500);
  const WAV = path.join(require('os').tmpdir(), 'as-tone.wav');
  (function () {
    const sr = 8000, n = sr * 3, d = Buffer.alloc(n * 2);
    for (let i = 0; i < n; i++) d.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 440 * i / sr) * 8000), i * 2);
    const h = Buffer.alloc(44);
    h.write('RIFF', 0); h.writeUInt32LE(36 + d.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
    h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(sr, 24);
    h.writeUInt32LE(sr * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
    h.write('data', 36); h.writeUInt32LE(d.length, 40);
    fs.writeFileSync(WAV, Buffer.concat([h, d]));
  })();
  await (await page.$('#audioFile')).uploadFile(WAV);
  await sleep(900);

  console.log('\nwhile it runs');
  await page.evaluate(() => { document.getElementById('autoStampBtn').click(); document.getElementById('runGo').click(); });
  await sleep(600);
  let s = await live();
  ck('the status appears beside the button (' + JSON.stringify(s.text) + ')', s.shown && !!s.text);
  ck('the button says it is working and cannot be pressed again (' + s.btn.trim() + ')',
     /stamping/i.test(s.btn) && s.busy);
  ck('it is spinning, not finished', s.spinning);

  // it must report which stage, not just "working"
  const seen = new Set();
  for (let i = 0; i < 14; i++) {
    const t = (await live()).text;
    if (t) seen.add(t);
    if ((await live()).done || (await live()).warn) break;
    await sleep(500);
  }
  ck('it names the stage it is in (' + [...seen].join(' → ') + ')',
     [...seen].some(t => /demucs|vocals/i.test(t)) && [...seen].some(t => /align/i.test(t)));

  s = await live();
  ck('and it finishes with a tick (' + JSON.stringify(s.text) + ')', s.done && /every line/i.test(s.text));
  ck('the button goes back to normal (' + s.btn.trim() + ')', !s.busy && /auto stamp/i.test(s.btn));
  ck('the stamps really arrived', await page.evaluate(() =>
    JSON.parse(localStorage.getItem('word-stamper-autosave')).words[0].s === 0.4));

  console.log('\nthe clock keeps moving, so a slow stage is not a hung one');
  stage = 0; warnings = [];
  const SLOW = STAGES.slice();
  STAGES.length = 0; STAGES.push('separating vocals with demucs…', 'separating vocals with demucs…',
    'separating vocals with demucs…', 'separating vocals with demucs…', 'done');
  await page.evaluate(() => { document.getElementById('autoStampBtn').click(); document.getElementById('runGo').click(); });
  await sleep(1400);
  const t1 = (await live()).time;
  await sleep(2200);
  const t2 = (await live()).time;
  ck('the elapsed time counts up (' + t1 + ' → ' + t2 + ')', !!t1 && !!t2 && t1 !== t2);
  for (let i = 0; i < 12 && !(await live()).done; i++) await sleep(400);
  STAGES.length = 0; SLOW.forEach(x => STAGES.push(x));

  console.log('\nwhen it comes back with warnings');
  stage = 0; warnings = ['line 2 is a guess', 'line 7 is a guess'];
  await page.evaluate(() => { document.getElementById('autoStampBtn').click(); document.getElementById('runGo').click(); });
  for (let i = 0; i < 18 && (await live()).spinning; i++) await sleep(400);
  s = await live();
  ck('the status says how many need a look (' + JSON.stringify(s.text) + ')',
     s.warn && /2 line/.test(s.text));
  ck('and the detail is in the panel', await page.evaluate(() =>
    /line 2 is a guess/.test(document.getElementById('autoStatus').textContent)));

  console.log('\nwhen the server fails');
  stage = 0; warnings = []; failWith = 'no vocals found';
  await page.evaluate(() => { document.getElementById('autoStampBtn').click(); document.getElementById('runGo').click(); });
  for (let i = 0; i < 18 && (await live()).spinning; i++) await sleep(400);
  s = await live();
  ck('it says so, and stops spinning (' + JSON.stringify(s.text) + ')',
     s.warn && /no vocals found/.test(s.text));
  ck('and the button is usable again', !(await live()).busy);

  srv.close();
  fs.rmSync(WAV, { force: true });
  ck('no page errors' + (errs.length ? ': ' + errs[0] : ''), errs.length === 0);
  console.log(`\n${pass} passed, ${fail} failed\n`);
  await Promise.race([b.close().catch(() => {}), sleep(5000)]);
  try { const pr = b.process(); if (pr) pr.kill('SIGKILL'); } catch (e) {}
  // exitCode, not exit(): console.log to a pipe is async, and exiting
  // outright can drop the summary line run-all.js reads
  process.exitCode = fail ? 1 : 0;
})();
