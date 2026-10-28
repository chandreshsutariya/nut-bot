/*
 * Stop: Make sung lyrics or Auto stamp can be stopped part-way, from the ■ in
 * the job's chip in the top bar. The page asks the server to stop the job
 * (POST /api/job/<id>/stop), or cuts off the upload still going; nothing is
 * loaded — the lyrics and the stamps stay as they were — and it says so,
 * not as an error. The ■ is there only while a job runs. jobstop.py's own
 * self-test: a stopped job's program ends at once. A stand-in server plays
 * stamper_server.py.
 *   cd audio/tests && node stop.test.js
 */
const puppeteer = require('puppeteer-core'); const http = require('http');
const path = require('path'); const fs = require('fs'); const os = require('os');
const { execFileSync } = require('child_process');
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const ROOT = path.resolve(__dirname, '..');
let pass = 0, fail = 0;
const ck = (n, o) => { console.log((o ? '  PASS ' : '  FAIL ') + n); o ? pass++ : fail++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const BOOK = 'કખ ગઘ, ચછ જઝ...ટેક\nપફ બભ મય રલ...૧';
const SUNG = ['કખ ગઘ ચછ', 'પફ બભ મય'];
const STAMPED = { app: 'word-stamper', v: 1, lyrics: SUNG.join('\n'), mode: 'word',
  words: SUNG.flatMap((t, l) => t.split(' ').map((w, k) => ({ t: w, l, s: 0.3 + l * 2 + k * 0.5 }))) };

function tone() {
  const WAV = path.join(os.tmpdir(), 'stop-tone.wav');
  const sr = 8000, n = sr * 5, d = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) d.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 440 * i / sr) * 8000), i * 2);
  const h = Buffer.alloc(44); h.write('RIFF', 0); h.writeUInt32LE(36 + d.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(sr, 24);
  h.writeUInt32LE(sr * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(d.length, 40);
  fs.writeFileSync(WAV, Buffer.concat([h, d]));
  return WAV;
}

(async () => {
  console.log('\njobstop.py');
  let out = '';
  try { out = execFileSync('python3', [path.join(ROOT, 'jobstop.py')], { encoding: 'utf8' }); }
  catch (e) { out = (e.stdout || '') + (e.stderr || ''); }
  ck('a stopped job\'s program ends at once; otherwise run() is subprocess.run() (' + out.trim() + ')',
    /ends at once/.test(out));

  const html = fs.readFileSync(path.join(ROOT, 'stamper.html'), 'utf8');
  const stops = [], posted = [];
  const state = {};                       // job id -> 'running' | 'stopped'
  let slowUpload = false;
  const srv = http.createServer((rq, rs) => {
    const json = o => { rs.writeHead(200, { 'Content-Type': 'application/json' }); rs.end(JSON.stringify(o)); };
    if (rq.url.startsWith('/api/health')) return json({ ok: true, flamingo: true, flamingoWhy: '' });
    if (rq.url === '/api/sung' || rq.url === '/api/align') {
      const id = (rq.url === '/api/sung' ? 's' : 'a') + (posted.length + 1);
      let body = ''; rq.on('data', c => body += c);
      rq.on('end', () => {
        posted.push(rq.url);
        state[id] = 'running';
        if (slowUpload) setTimeout(() => { try { json({ job: id }); } catch (e) {} }, 4000);
        else json({ job: id });
      });
      return;
    }
    const m = rq.url.match(/^\/api\/job\/(\w+)(\/stop)?$/);
    if (m && m[2]) { rq.resume(); stops.push(m[1]); state[m[1]] = 'stopped'; return json({ ok: true, status: 'stopped' }); }
    if (m) return json(state[m[1]] === 'stopped' ? { status: 'stopped', progress: 'stopped' }
                                                  : { status: 'running', progress: 'separating the voice with demucs…' });
    rs.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); rs.end(html);
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const URL = 'http://127.0.0.1:' + srv.address().port + '/';
  const WAV = tone();
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', defaultViewport: { width: 1400, height: 900 } });
  const page = await b.newPage(); const errs = [];
  page.on('pageerror', e => errs.push(e.message)); page.on('dialog', d => d.accept());
  const look = () => page.evaluate(() => {
    const stop = document.getElementById('autoStopBtn'), chip = document.getElementById('autoLive');
    return { stop: !stop.hidden && getComputedStyle(stop).display !== 'none' && !chip.hidden,
      chip: !chip.hidden, chipText: document.getElementById('autoLiveText').textContent,
      btn: document.getElementById('autoStampBtn').textContent.trim(), busy: document.getElementById('autoStampBtn').disabled,
      status: document.getElementById('autoStatus').textContent, lyrics: document.getElementById('lyrics').value,
      toast: document.getElementById('toast').textContent, toastErr: document.getElementById('toast').classList.contains('err'),
      first: (JSON.parse(localStorage.getItem('word-stamper-autosave') || '{}').words || [])[0] };
  });
  const go = async () => { await page.click('#autoStampBtn'); await sleep(300); await page.click('#runGo'); await sleep(900); };

  try {
    await page.goto(URL); await page.evaluate(() => localStorage.clear());
    await page.goto(URL); await sleep(900);
    ck('no ■ while nothing runs', !(await look()).stop);

    console.log('\nMake sung lyrics, stopped');
    await page.evaluate(t => { document.getElementById('lyrics').value = t; }, BOOK);
    await page.click('#loadWordsBtn'); await sleep(300);
    await (await page.$('#audioFile')).uploadFile(WAV); await sleep(900);
    await go();
    let s = await look();
    ck('while it runs, its chip has a ■ (' + s.chipText + ')', s.stop && s.busy);
    const t0 = Date.now();
    await page.click('#autoStopBtn');
    for (let i = 0; i < 30 && (await look()).busy; i++) await sleep(100);
    s = await look();
    ck('the server is asked to stop that job (' + JSON.stringify(stops) + ')', stops.includes('s1'));
    ck('it stops at once (' + (Date.now() - t0) + ' ms), the button free again', !s.busy && Date.now() - t0 < 1500 &&
      /Make sung lyrics/.test(s.btn));
    ck('the book\'s lyrics are as they were, nothing made', s.lyrics === BOOK);
    ck('it says so, not as an error (' + s.status + ' / ' + s.toast + ')',
      /^Stopped/.test(s.status) && /Stopped — nothing was changed/.test(s.toast) && !s.toastErr);
    ck('the chip and its ■ are gone', !s.chip && !s.stop);

    console.log('\nAuto stamp, stopped');
    await page.evaluate(() => document.getElementById('menuBtn').click());
    await page.evaluate(() => document.getElementById('pasteDataBtn').click());
    await page.evaluate(x => { document.getElementById('dataText').value = JSON.stringify(x); }, STAMPED);
    await page.evaluate(() => [...document.querySelectorAll('#dataBtns button')].find(x => x.textContent.includes('Load now')).click());
    await sleep(600);
    await page.click('#lyricsKind input[value="sung"]'); await sleep(200);
    const before = (await look()).first;
    await go();
    ck('Auto stamp\'s chip has its ■ too', (await look()).stop);
    await page.click('#autoStopBtn'); await sleep(800);
    s = await look();
    ck('stopped (' + JSON.stringify(stops) + '), the stamps as they were (' + JSON.stringify(s.first) + ')',
      stops.includes('a2') && !s.busy && JSON.stringify(s.first) === JSON.stringify(before) && /Auto stamp/.test(s.btn));

    console.log('\nstopped while the song is still uploading');
    slowUpload = true;
    await go();
    await page.click('#autoStopBtn'); await sleep(600);
    s = await look();
    ck('the upload is cut off, and nothing changes (' + s.status + ')', !s.busy && /^Stopped/.test(s.status) && !s.toastErr &&
      JSON.stringify(s.first) === JSON.stringify(before));
    slowUpload = false;
  } catch (e) {
    ck('no errors: ' + e.message, false);
  }
  ck('no page errors' + (errs.length ? ': ' + errs[0] : ''), errs.length === 0);
  await Promise.race([b.close().catch(() => {}), sleep(5000)]);
  srv.close(); fs.rmSync(WAV, { force: true });
  console.log(`\n${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
})();
