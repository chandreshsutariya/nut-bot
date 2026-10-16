/*
 * Opened from the server, the page has the server make its videos, and draws
 * its preview with the fonts the server hands out — so a phone, an iPad and a
 * laptop see, and get, the same video.
 *   cd audio/tests && node server-export.test.js
 *
 * Stands up a stand-in for stamper_server.py, as autostamp.test.js does, and
 * walks an export through upload, queue, progress, result, failure and
 * cancel. render-server.test.js runs the real thing end to end.
 */
const puppeteer = require('puppeteer-core');
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const ROOT = path.resolve(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'stamper-srvexp-'));

let pass = 0, fail = 0;
const ck = (n, o) => { console.log((o ? '  PASS ' : '  FAIL ') + n); o ? pass++ : fail++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

// a short tone to upload
const WAV = path.join(TMP, 'song.wav');
(function () {
  const sr = 8000, n = sr * 4, d = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) d.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 330 * i / sr) * 6000), i * 2);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + d.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(sr, 24);
  h.writeUInt32LE(sr * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(d.length, 40);
  fs.writeFileSync(WAV, Buffer.concat([h, d]));
})();
const sha = b => crypto.createHash('sha1').update(b).digest('hex');

const L = ['aaa bbb', 'ccc ddd'];
const P = { app: 'word-stamper', v: 1, mode: 'word', lyrics: L.join('\n'), english: 'one two\nthree four',
  words: L.flatMap((t, l) => t.split(' ').map((w, k) => ({ t: w, l, s: 0.4 + l * 1.5 + k * 0.6 }))) };

(async () => {
  const html = fs.readFileSync(path.join(ROOT, 'stamper.html'), 'utf8');
  const fontMap = JSON.parse(fs.readFileSync(path.join(ROOT, 'fonts', 'fonts.json'), 'utf8'));
  // what the stand-in server saw, and how it answers
  let render = true;
  const seen = { projects: [], uploads: {}, starts: 0, cancels: 0, cancelIds: [], fonts: new Set(), renderPosts: 0 };
  let busyOnce = false;
  let checking = 0;                              // answer the next export with "already making one"
  let script = [];                                   // the statuses a job goes through, one a poll
  const srv = http.createServer((rq, rs) => {
    const json = (o, code = 200) => { rs.writeHead(code, { 'Content-Type': 'application/json' }); rs.end(JSON.stringify(o)); };
    const body = () => new Promise(r => { const c = []; rq.on('data', d => c.push(d)); rq.on('end', () => r(Buffer.concat(c))); });
    const u = rq.url.split('?')[0];
    if (u === '/api/health') {
      // `checking` answers "not checked yet" that many times before it is ready
      if (checking > 0) { checking--; return json({ ok: true, user: 'tester', render: false, renderWhy: 'not checked yet', fonts: fontMap }); }
      return json({ ok: true, user: 'tester', render, renderWhy: render ? '' : 'Playwright is not installed (pip install playwright)',
                    fonts: render ? fontMap : {} });
    }
    if (u.startsWith('/fonts/')) {
      const f = path.join(ROOT, 'fonts', path.basename(u));
      seen.fonts.add(path.basename(u));
      rs.writeHead(200, { 'Content-Type': 'font/woff2' });
      return rs.end(fs.readFileSync(f));
    }
    if (u === '/api/render' && rq.method === 'POST') {
      seen.renderPosts++;
      if (busyOnce) {
        busyOnce = false;
        return body().then(() => json({ error: 'a video you started is still being made', busy: 'j99' }, 409));
      }
      return body().then(b => { seen.projects.push(JSON.parse(b)); json({ job: 'j' + seen.projects.length }, 202); });
    }
    let m = u.match(/^\/api\/render\/(j\d+)\/(audio|bg)$/);
    if (m && rq.method === 'PUT') return body().then(b => { seen.uploads[m[1] + m[2]] = b; json({ ok: true }); });
    m = u.match(/^\/api\/render\/(j\d+)\/(start|cancel)$/);
    if (m) return body().then(() => {
      if (m[2] === 'start') seen.starts++; else { seen.cancels++; seen.cancelIds.push(m[1]); }
      json({ ok: true });
    });
    m = u.match(/^\/api\/render\/(j\d+)$/);
    if (m) return json(script.length > 1 ? script.shift() : script[0]);
    m = u.match(/^\/api\/render\/(j\d+)\/file$/);
    if (m) { rs.writeHead(200, { 'Content-Type': 'video/mp4' }); return rs.end(Buffer.alloc(16)); }
    rs.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    rs.end(html);
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const URL = 'http://127.0.0.1:' + srv.address().port + '/';

  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new',
    args: ['--autoplay-policy=no-user-gesture-required'], defaultViewport: { width: 1512, height: 980 } });
  const page = await b.newPage();
  const pageMain = page;
  const cdp = await page.target().createCDPSession();
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: TMP });
  const errs = [];
  page.on('pageerror', e => errs.push(e.message));
  let answer = true;                                 // how the next confirm() is answered
  page.on('dialog', d => (answer ? d.accept() : d.dismiss()));

  const open = async (pg) => {
    const page = pg || pageMain;
    await page.goto(URL);
    await page.evaluate(() => localStorage.clear());
    await page.evaluate(() => new Promise(r => {
      const q = indexedDB.deleteDatabase('stamper-db'); q.onsuccess = q.onerror = q.onblocked = () => r();
    }));
    await page.goto(URL);
    await sleep(700);
    await page.evaluate(() => document.getElementById('menuBtn').click());
    await page.evaluate(() => document.getElementById('pasteDataBtn').click());
    await page.evaluate(p => { document.getElementById('dataText').value = JSON.stringify(p); }, P);
    await page.evaluate(() => [...document.querySelectorAll('#dataBtns button')]
      .find(x => x.textContent.includes('Load now')).click());
    await sleep(400);
    await (await page.$('#audioFile')).uploadFile(WAV);
    await page.waitForFunction(() => document.getElementById('player').duration > 0);
    await page.evaluate(() => document.getElementById('videoBtn').click());
    await sleep(900);
  };
  const result = () => page.evaluate(() => ({
    video: (document.querySelector('#vidResult video') || {}).getAttribute ? document.querySelector('#vidResult video').getAttribute('src') : null,
    link: document.querySelector('#vidResult a') ? document.querySelector('#vidResult a').getAttribute('href') : null,
    name: document.querySelector('#vidResult a') ? document.querySelector('#vidResult a').download : null,
    text: document.getElementById('vidResult').innerText,
    status: document.getElementById('vidStatus').textContent,
    idle: document.getElementById('vidRecordBtn').style.display !== 'none'
  }));

  console.log('\nopened from the server');
  await open();
  const ui = await page.evaluate(() => ({
    engine: document.querySelector('#vidEngine option[value="auto"]').textContent,
    button: document.getElementById('vidRecordBtn').textContent,
    note: document.getElementById('vidQualityNote').textContent,
    fonts: [...document.getElementById('vidFont').options].map(o => o.textContent),
    faces: [...document.fonts].filter(f => f.family.replace(/"/g, '').startsWith('Stamper ')).length
  }));
  ck('export says it is made on the server (' + ui.engine + ')', /on the server/.test(ui.engine) && /server/.test(ui.note));
  ck('and so does the button itself (' + ui.button + ')', /made on the server/.test(ui.button));
  ck('the server\'s fonts are registered (' + ui.faces + ' faces)', ui.faces >= 6);
  ck('Automatic is the server\'s Mukta Vaani (' + ui.fonts[0] + ')', /Mukta Vaani/.test(ui.fonts[0]));
  ck('fonts only some devices have are not offered', !ui.fonts.some(f => /Sangam|Shruti|Nirmala|Kohinoor/.test(f)));
  await sleep(600);
  ck('the stop button says what it does (' + await page.$eval('#vidCancelBtn', e => e.textContent) + ')',
     /Stop/.test(await page.$eval('#vidCancelBtn', e => e.textContent)));
  ck('the preview draws with them — fetched from the server (' + [...seen.fonts].join(', ') + ')',
     [...seen.fonts].some(f => /MuktaVaani/.test(f)));

  console.log('\nan export');
  script = [{ status: 'queued', frames: 0, total: 240, ahead: 1 },
            { status: 'preparing', frames: 0, total: 240 },
            { status: 'drawing', frames: 60, total: 240, eta: 9 },
            { status: 'drawing', frames: 180, total: 240, eta: 3 },
            { status: 'finishing', frames: 240, total: 240 },
            { status: 'done', frames: 240, total: 240, name: 'song_karaoke.mp4', bytes: 3145728,
              width: 1080, height: 1920, fps: 60, video: 'H.264', audio: 'AAC', kbps: 320, rate: 48000,
              quality: 'x264 constant quality (CRF 8)', seconds: 12 }];
  await page.evaluate(() => (document.getElementById('vidRecordBtn').click(), document.getElementById('vidSheetGo').click()));
  const statuses = new Set();
  for (let i = 0; i < 40; i++) {
    await sleep(250);
    const r = await result();
    statuses.add(r.status);
    if (r.video) break;
  }
  const r1 = await result();
  const sent = seen.projects[0] || {};
  ck('the project goes up with its settings and stamps', !!sent.project && Array.isArray(sent.project.words) &&
     sent.project.words.length === 4 && !!sent.project.video);
  ck('at one constant quality, as nothing else was asked for',
     !!sent.project && sent.project.video.rate === 'auto' && sent.project.video.bitrate === 0);
  ck('but not the song inside it — that goes up as itself', !('audio' in (sent.project || {})) &&
     !!seen.uploads.j1audio && sha(seen.uploads.j1audio) === sha(fs.readFileSync(WAV)));
  ck('then the job is started', seen.starts === 1);
  const st = [...statuses].join(' | ');
  ck('the wait is shown: queued, progress, finishing (' + st + ')',
     /ahead/.test(st) && /%/.test(st) && /left/.test(st) && /finishing/.test(st));
  ck('the result plays from the server (' + r1.video + ')', r1.video === '/api/render/j1/file');
  ck('and downloads from it, under the song\'s name', r1.link === '/api/render/j1/file?download=1' &&
     r1.name === 'song_karaoke.mp4');
  ck('it says what it is (' + r1.text.split('\n').filter(x => x.includes('·'))[0] + ')',
     /made on the server/.test(r1.text) && /CRF 8/.test(r1.text) && /1080×1920/.test(r1.text));

  console.log('\nwhen the server fails');
  script = [{ status: 'queued', frames: 0, total: 240 }, { status: 'error', error: 'the encoder stopped: test' }];
  await page.evaluate(() => (document.getElementById('vidRecordBtn').click(), document.getElementById('vidSheetGo').click()));
  let f = null;
  for (let i = 0; i < 40 && !f; i++) {
    await sleep(250);
    f = await page.evaluate(() => (document.querySelector('#vidResult .warn') || {}).textContent || null);
  }
  ck('it says why (' + f + ')', !!f && /on the server failed/.test(f) && /encoder stopped/.test(f));
  const local = await page.evaluate(() => {
    const btn = [...document.querySelectorAll('#vidResult button')].find(x => /this browser/.test(x.textContent));
    if (btn) btn.click();
    return !!btn;
  });
  ck('and offers to make it in this browser instead', local);
  let made = null;
  for (let i = 0; i < 60 && !made; i++) {
    await sleep(500);
    made = await page.evaluate(() => {
      const v = document.querySelector('#vidResult video');
      return v && v.src.startsWith('blob:') ? v.src : null;
    });
  }
  ck('which it does, here', !!made);

  console.log('\ncancelling');
  script = [{ status: 'drawing', frames: 10, total: 240, eta: 30 }];
  const before = seen.cancels;
  // and asked for at a bitrate this time, which the server is told
  await page.evaluate(() => document.querySelector('input[name="vidRate"][value="small"]').click());
  await page.evaluate(() => (document.getElementById('vidRecordBtn').click(), document.getElementById('vidSheetGo').click()));
  await sleep(300);
  const asked = (seen.projects[seen.projects.length - 1] || {}).project || {};
  ck('a bitrate chosen at Export goes up with the project (' + (asked.video && asked.video.bitrate) + ' Mbps)',
     !!asked.video && asked.video.rate === 'small' && asked.video.bitrate === 5);
  await page.evaluate(() => document.querySelector('input[name="vidRate"][value="auto"]').click());
  await sleep(1800);
  await page.evaluate(() => document.getElementById('vidCancelBtn').click());
  await sleep(1800);
  const rc = await result();
  ck('the server is told to stop', seen.cancels === before + 1);
  ck('and the panel is ready for the next export', rc.idle && !rc.video);

  console.log('\none video at a time for each account');
  // another tab of the same account already has one going
  busyOnce = true; answer = true;
  script = [{ status: 'drawing', frames: 10, total: 240, eta: 30 }];
  let posts0 = seen.renderPosts;
  await page.evaluate(() => (document.getElementById('vidRecordBtn').click(), document.getElementById('vidSheetGo').click()));
  await sleep(2500);
  ck('asked, it stops the other one first', seen.cancelIds.includes('j99'));
  ck('then makes this one', seen.renderPosts === posts0 + 2);
  await page.evaluate(() => document.getElementById('vidCancelBtn').click());
  await sleep(1500);
  busyOnce = true; answer = false;
  const cancels0 = seen.cancels;
  posts0 = seen.renderPosts;
  await page.evaluate(() => (document.getElementById('vidRecordBtn').click(), document.getElementById('vidSheetGo').click()));
  await sleep(1500);
  const kept = await result();
  ck('told no, it leaves the other one alone', seen.cancels === cancels0 && seen.renderPosts === posts0 + 1 && kept.idle);

  console.log('\nclosing the page');
  answer = true;
  script = [{ status: 'drawing', frames: 10, total: 240, eta: 30 }];
  await page.evaluate(() => (document.getElementById('vidRecordBtn').click(), document.getElementById('vidSheetGo').click()));
  await sleep(2500);
  const ids0 = seen.cancelIds.length;
  const live = 'j' + seen.projects.length;
  await page.goto('about:blank');
  await sleep(1200);
  ck('stops the video on the server too (' + seen.cancelIds.slice(ids0).join(', ') + ')',
     seen.cancelIds.slice(ids0).includes(live));

  console.log('\nwhen the server cannot make videos');
  render = false;
  const posts = seen.renderPosts;
  await open();
  const ui2 = await page.evaluate(() => ({
    engine: document.querySelector('#vidEngine option[value="auto"]').textContent,
    button: document.getElementById('vidRecordBtn').textContent,
    fonts: [...document.getElementById('vidFont').options].map(o => o.textContent)
  }));
  ck('the page makes it itself (' + ui2.engine + ')', !/server/.test(ui2.engine));
  const note2 = await page.evaluate(() => document.getElementById('vidQualityNote').textContent);
  ck('and the panel gives the server\'s reason (' + note2.slice(note2.indexOf('The server')) + ')',
     /The server cannot make videos yet — Playwright is not installed/.test(note2));
  ck('and the button says so (' + ui2.button + ')', /made in this browser/.test(ui2.button));
  const rt = await page.evaluate(() => {
    // a real browser fires both when a different option is picked
    const pick = (e, v) => { e.value = v; for (const k of ['input', 'change']) e.dispatchEvent(new Event(k, { bubbles: true })); };
    const e = document.getElementById('vidEngine');
    pick(e, 'realtime');
    const t = document.getElementById('vidRecordBtn').textContent;
    pick(e, 'auto');
    return t;
  });
  ck('recording live says that instead (' + rt + ')', /real time/.test(rt));
  await page.evaluate(() => (document.getElementById('vidRecordBtn').click(), document.getElementById('vidSheetGo').click()));
  let made2 = null;
  for (let i = 0; i < 60 && !made2; i++) {
    await sleep(500);
    made2 = await page.evaluate(() => {
      const v = document.querySelector('#vidResult video');
      return v && v.src.startsWith('blob:') ? v.src : null;
    });
  }
  ck('and nothing is sent to the server', !!made2 && seen.renderPosts === posts);

  console.log('\na server still checking its tools');
  render = true; checking = 2;
  await open();
  const early = await page.evaluate(() => document.getElementById('vidRecordBtn').textContent);
  await sleep(7500);
  const later = await page.evaluate(() => document.getElementById('vidRecordBtn').textContent);
  ck('is asked again, and once ready the export goes there (' + early + ' → ' + later + ')',
     /made on the server/.test(later));

  console.log('\na browser that cannot make it frame by frame');
  render = false;
  const p3 = await b.newPage();
  p3.on('pageerror', e => errs.push(e.message));
  p3.on('dialog', d => d.accept());
  await p3.evaluateOnNewDocument(() => { delete window.AudioEncoder; });   // as in Safari
  await open(p3);
  const ui3 = await p3.evaluate(() => ({
    engine: document.querySelector('#vidEngine option[value="auto"]').textContent,
    button: document.getElementById('vidRecordBtn').textContent,
    note: document.getElementById('vidQualityNote').textContent
  }));
  ck('the choice says what it needs (' + ui3.engine + ')', /needs Chrome or Edge/.test(ui3.engine));
  ck('the button says it records live (' + ui3.button + ')', /real time/.test(ui3.button));
  ck('and the panel says why, and where it would be frame by frame',
     /cannot make it frame by frame/.test(ui3.note) && /Chrome or Edge/.test(ui3.note) &&
     /The server cannot make videos yet/.test(ui3.note));
  await p3.close();

  ck('no page errors' + (errs.length ? ': ' + errs[0] : ''), errs.length === 0);
  console.log(`\n${pass} passed, ${fail} failed\n`);
  await Promise.race([b.close().catch(() => {}), sleep(5000)]);
  try { const pr = b.process(); if (pr) pr.kill('SIGKILL'); } catch (e) {}
  srv.close();
  fs.rmSync(TMP, { recursive: true, force: true });
  process.exitCode = fail ? 1 : 0;
})();
