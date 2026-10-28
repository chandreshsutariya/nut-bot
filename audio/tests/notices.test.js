/*
 * The popups the page shows (toast): up long enough to read — 5 s at least,
 * more for a longer message, an error 15 s at least — held while the pointer
 * is on one, closed by a click. And a job the server stops answering for
 * while it works (a web page in place of its state, a job it no longer
 * knows) is said in words, not as "Unexpected token '<'". A stand-in server
 * plays stamper_server.py.
 *   cd audio/tests && node notices.test.js
 */
const puppeteer = require('puppeteer-core'); const http = require('http');
const path = require('path'); const fs = require('fs'); const os = require('os');
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const ROOT = path.resolve(__dirname, '..');
let pass = 0, fail = 0;
const ck = (n, o) => { console.log((o ? '  PASS ' : '  FAIL ') + n); o ? pass++ : fail++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

function tone() {
  const WAV = path.join(os.tmpdir(), 'notices-tone.wav');
  const sr = 8000, n = sr * 3, d = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) d.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 440 * i / sr) * 8000), i * 2);
  const h = Buffer.alloc(44); h.write('RIFF', 0); h.writeUInt32LE(36 + d.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(sr, 24);
  h.writeUInt32LE(sr * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(d.length, 40);
  fs.writeFileSync(WAV, Buffer.concat([h, d]));
  return WAV;
}

(async () => {
  const html = fs.readFileSync(path.join(ROOT, 'stamper.html'), 'utf8');
  let jobAnswer = 'page';                      // what /api/job/… says: 'page' (HTML, 502) or 'unknown' (404)
  const srv = http.createServer((rq, rs) => {
    const json = (o, code = 200) => { rs.writeHead(code, { 'Content-Type': 'application/json' }); rs.end(JSON.stringify(o)); };
    if (rq.url.startsWith('/api/health')) return json({ ok: true, flamingo: false, flamingoWhy: 'x', user: 'someone',
                                                        admin: false, versions: { stamper: '9.9', sung: '9.9' } });
    if (rq.url === '/api/sung') { rq.resume(); rq.on('end', () => json({ job: 'j1' })); return; }
    if (rq.url.startsWith('/api/job/')) {
      if (jobAnswer === 'unknown') return json({ error: 'unknown job' }, 404);
      rs.writeHead(502, { 'Content-Type': 'text/html' });
      return rs.end('<!DOCTYPE html><html><body><h1>502 Bad Gateway</h1></body></html>');
    }
    rs.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); rs.end(html);
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const URL = 'http://127.0.0.1:' + srv.address().port + '/';
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', defaultViewport: { width: 1400, height: 900 } });
  const page = await b.newPage();
  page.on('dialog', d => d.accept());
  await page.goto(URL); await page.evaluate(() => localStorage.clear());
  await page.goto(URL); await sleep(900);
  const shown = () => page.evaluate(() => document.getElementById('toast').classList.contains('show'));
  // a message as the page shows one: the version, clicked by someone not an
  // admin ("…for admins — you are signed in as someone"); an error: Make
  // sung lyrics with no song loaded ("Load an audio file first")
  const info = () => page.click('#versionBtn');
  const error = () => page.click('#autoStampBtn');

  try {
    console.log('\nhow long a popup stays');
    await info();
    const said = await page.evaluate(() => document.getElementById('toast').textContent);
    await sleep(5600);
    ck('a message is still up after 5.5 s (it went at 5 s, most at 2.6 s): ' + said, await shown());
    await sleep(2400);
    ck('and gone at 8 s — 60 ms a letter, 5 s at least', !(await shown()));
    await error();
    await sleep(12000);
    ck('an error is still up after 12 s (' + await page.evaluate(() => document.getElementById('toast').textContent) + ')',
      await shown());
    await page.click('#toast'); await sleep(400);
    ck('a click on it closes it', !(await shown()));

    console.log('\nreading one at leisure');
    await info();
    await sleep(5000);                         // 2 s of its 7 left
    await page.hover('#toast');
    await sleep(4000);
    ck('the pointer on it holds it past its time', await shown());
    await page.mouse.move(5, 5);
    await sleep(1000);
    ck('off it, it stays a moment more (the 2 s it had left)', await shown());
    await sleep(2000);
    ck('and then goes', !(await shown()));
    ck('the ✕ that says a click closes it is not part of its text',
      await page.evaluate(() => !document.getElementById('toast').textContent.includes('✕')));

    console.log('\na job the server stops answering for');
    await page.evaluate(() => { document.getElementById('lyrics').value = 'કખ ગઘ...ટેક\nપફ બભ...૧'; });
    await page.click('#loadWordsBtn'); await sleep(300);
    await (await page.$('#audioFile')).uploadFile(tone()); await sleep(900);
    const run = async () => {
      await page.click('#autoStampBtn'); await sleep(300);
      await page.click('#runGo');                // its options, as they are
      for (let i = 0; i < 40; i++) {
        await sleep(500);
        if (!(await page.evaluate(() => document.getElementById('autoStampBtn').disabled))) break;
      }
      return page.evaluate(() => ({ status: document.getElementById('autoStatus').textContent,
                                    toast: document.getElementById('toast').textContent }));
    };
    let r = await run();
    ck('a web page in place of its state is said in words (' + r.status.slice(0, 90) + '…)',
      /stopped answering while it worked/.test(r.status) && /HTTP 502/.test(r.status) && !/Unexpected token/.test(r.status));
    ck('in the popup too', /stopped answering/.test(r.toast));
    jobAnswer = 'unknown';
    r = await run();
    ck('a job the server no longer knows ends the wait, said in words (' + r.status.slice(0, 80) + '…)',
      /no longer knows this job/.test(r.status));
  } catch (e) {
    ck('no errors: ' + e.message, false);
  }
  await b.close(); srv.close();
  console.log(`\n${pass} passed, ${fail} failed\n`);
  process.exitCode = fail ? 1 : 0;
})();
