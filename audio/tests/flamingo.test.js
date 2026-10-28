/*
 * Hear the chorus with Music Flamingo: the switch in the options Make sung
 * lyrics opens with (on unless turned off), the flag it sends with it, and the server saying whether Music
 * Flamingo can listen on its machine — and refusing the flag at once where it
 * cannot. The page against a stand-in server; the server itself with a model
 * folder that is empty, and one that has stand-ins for the two files (the
 * model is never run). sung_flamingo.py's own self-test reads a made-up
 * transcript as the lines sung.
 *   cd audio/tests && node flamingo.test.js
 */
const puppeteer = require('puppeteer-core'); const http = require('http'); const net = require('net');
const path = require('path'); const fs = require('fs'); const os = require('os');
const { spawn, execFileSync } = require('child_process');
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const ROOT = path.resolve(__dirname, '..');
let pass = 0, fail = 0;
const ck = (n, o) => { console.log((o ? '  PASS ' : '  FAIL ') + n); o ? pass++ : fail++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise(r => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });

const BOOK = 'કખ ગઘ, ચછ જઝ...ટેક\nપફ બભ મય રલ...૧';
const SUNG = { format: 'kirtan-lyrics', version: 2, title: 'tone', timingUnit: 'seconds', lines: [
  { id: 1, start: 0.2, end: 2, gujarati: 'કખ ગઘ, ચછ જઝ', transliteration: 'Kakh gagh, chachh jajh', meaning: '',
    words: [{ gu: 'કખ', tr: 'Kakh', start: 0.2 }, { gu: 'ગઘ,', tr: 'gagh,', start: 0.7 }, { gu: 'ચછ', tr: 'chachh', start: 1.2 },
            { gu: 'જઝ', tr: 'jajh', start: 1.6 }],
    review: ['Music Flamingo heard this line here; the aligner did not'] }],
  displayGroups: [[1]] };

function tone(secs = 4) {
  const WAV = path.join(os.tmpdir(), `flamingo-tone-${secs}.wav`);
  const sr = 8000, n = sr * secs, d = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) d.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 440 * i / sr) * 8000), i * 2);
  const h = Buffer.alloc(44); h.write('RIFF', 0); h.writeUInt32LE(36 + d.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(sr, 24);
  h.writeUInt32LE(sr * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(d.length, 40);
  fs.writeFileSync(WAV, Buffer.concat([h, d]));
  return WAV;
}

async function page(browser, health) {
  const html = fs.readFileSync(path.join(ROOT, 'stamper.html'), 'utf8');
  const posted = [];
  const srv = http.createServer((rq, rs) => {
    const json = o => { rs.writeHead(200, { 'Content-Type': 'application/json' }); rs.end(JSON.stringify(o)); };
    if (rq.url.startsWith('/api/health')) return json(health);
    if (rq.url === '/api/sung') {
      let body = ''; rq.on('data', c => body += c);
      rq.on('end', () => { posted.push(JSON.parse(body)); json({ job: 's1' }); });
      return;
    }
    if (rq.url.startsWith('/api/job/')) return json({ status: 'done', result: { kirtan: SUNG, lines: 1, marked: 1 } });
    rs.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); rs.end(html);
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const p = await browser.newPage();
  p.on('dialog', d => d.accept());
  const url = 'http://127.0.0.1:' + srv.address().port + '/';
  await p.goto(url); await p.evaluate(() => localStorage.clear());
  await p.goto(url); await sleep(900);
  return { p, posted, srv };
}

const sw = p => p.evaluate(() => {
  const s = document.getElementById('autoFlamingo');
  const row = document.getElementById('autoFlamingoRow'), popup = document.getElementById('runModal');
  return { shown: popup.classList.contains('show') && getComputedStyle(row).display !== 'none',
           inPopup: popup.contains(row),
           disabled: s.disabled, checked: s.checked, note: document.getElementById('autoFlamingoNote').textContent,
           why: row.title };
});

// the book's lyrics and a song loaded, and the top-bar button clicked: its options open
async function openOptions(p) {
  await p.evaluate(t => { document.getElementById('lyrics').value = t; }, BOOK);
  await p.click('#loadWordsBtn'); await sleep(300);
  await (await p.$('#audioFile')).uploadFile(tone()); await sleep(900);
  await p.click('#autoStampBtn'); await sleep(350);
}

async function makeSung(p) {
  await p.click('#runGo');
  for (let i = 0; i < 30; i++) {
    await sleep(400);
    if (!(await p.evaluate(() => document.getElementById('autoStampBtn').disabled))) break;
  }
}

(async () => {
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', defaultViewport: { width: 1512, height: 900 } });
  try {
    console.log('\na server without Music Flamingo');
    let { p, posted, srv } = await page(b, { ok: true, flamingo: false,
      flamingoWhy: "Music Flamingo needs llama.cpp's llama-mtmd-cli (brew install llama.cpp)" });
    await openOptions(p);
    let s = await sw(p);
    ck('the switch is there, in the options Make sung lyrics opens with', s.shown && s.inPopup);
    ck('but off, and greyed out', s.disabled && !s.checked);
    ck('and says what to do (' + s.note + ')', /^Not on this server yet — run tools\/get-flamingo\.sh/.test(s.note));
    ck('with exactly what is missing on hover', /^Music Flamingo needs llama\.cpp/.test(s.why));
    await makeSung(p);
    ck('Make sung lyrics does not ask for it', posted.length === 1 && posted[0].flamingo === false);
    await p.close(); srv.close();

    console.log('\na server with it');
    ({ p, posted, srv } = await page(b, { ok: true, flamingo: true, flamingoWhy: '' }));
    await openOptions(p);
    s = await sw(p);
    ck('the switch can be used, and says what it does', s.shown && !s.disabled && /writes out what is sung/.test(s.note));
    ck('on unless turned off', s.checked);
    await makeSung(p);
    ck('Make sung lyrics asks for it', posted.length === 1 && posted[0].flamingo === true);
    const marked = await p.evaluate(() => [...document.querySelectorAll('#wordsArea .line')].map(l => l.classList.contains('review')));
    ck('and the line Music Flamingo heard otherwise is marked to review', JSON.stringify(marked) === '[true]');
    await p.click('#autoStampBtn'); await sleep(350);
    ck('with the lyrics as sung there is nothing to make: Auto stamp\'s options leave it out', !(await sw(p)).shown);
    await p.keyboard.press('Escape'); await sleep(200);
    await p.click('#lyricsKind input[value="book"]'); await sleep(200);
    await p.click('#autoStampBtn'); await sleep(350);
    ck('as in the book, it is back', (await sw(p)).shown);
    await p.click('#autoFlamingo'); await sleep(150);
    await makeSung(p);
    ck('turned off, Make sung lyrics does not ask for it', posted.length === 2 && posted[1].flamingo === false);
    await p.close(); srv.close();
  } catch (e) {
    ck('no errors in the page: ' + e.message, false);
  }
  await b.close();

  console.log('\nthe server itself');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stamper-flamingo-'));
  const empty = path.join(tmp, 'empty'); fs.mkdirSync(empty);
  const fake = path.join(tmp, 'fake'); fs.mkdirSync(fake);
  for (const f of ['music-flamingo-hf.Q4_K_M.gguf', 'music-flamingo-hf.mmproj-Q8_0.gguf']) fs.writeFileSync(path.join(fake, f), 'x');
  // as tools/get-flamingo.sh leaves it on Linux: llama.cpp built beside the model, not on the PATH
  const built = path.join(tmp, 'built'); fs.mkdirSync(path.join(built, 'llama.cpp', 'build', 'bin'), { recursive: true });
  for (const f of ['music-flamingo-hf.Q4_K_M.gguf', 'music-flamingo-hf.mmproj-Q8_0.gguf']) fs.writeFileSync(path.join(built, f), 'x');
  fs.writeFileSync(path.join(built, 'llama.cpp', 'build', 'bin', 'llama-mtmd-cli'), '#!/bin/sh\n', { mode: 0o755 });
  const get = (port, url) => new Promise((res, rej) => http.get({ host: '127.0.0.1', port, path: url }, rs => {
    let t = ''; rs.on('data', c => t += c); rs.on('end', () => res({ status: rs.statusCode, json: JSON.parse(t || '{}') }));
  }).on('error', rej));
  const post = (port, url, body) => new Promise((res, rej) => {
    const data = Buffer.from(JSON.stringify(body));
    const rq = http.request({ host: '127.0.0.1', port, path: url, method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': data.length } }, rs => {
      let t = ''; rs.on('data', c => t += c); rs.on('end', () => res({ status: rs.statusCode, json: JSON.parse(t || '{}') }));
    });
    rq.on('error', rej); rq.write(data); rq.end();
  });
  for (const [dir, cli, name] of [[empty, '', 'the model folder empty'], [fake, '/usr/bin/true', 'llama.cpp and both files there'],
                                  [built, 'built', 'llama.cpp built beside the model, not on the PATH']]) {
    const port = await freePort();
    const env = Object.assign({}, process.env, { SL_FLAMINGO_DIR: dir });
    if (cli && cli !== 'built') env.SL_LLAMA_MTMD = cli; else { delete env.SL_LLAMA_MTMD; env.PATH = '/usr/bin:/bin'; }
    const srv = spawn('python3', [path.join(ROOT, 'stamper_server.py'), '--host', '127.0.0.1', '--port', String(port),
      '--no-auth', '--db', path.join(tmp, 'auth.db')], { env, stdio: 'ignore' });
    let h = null;
    for (let i = 0; i < 100 && !h; i++) { try { h = (await get(port, '/api/health')).json; } catch (e) { await sleep(150); } }
    if (!cli) {
      ck(name + ': the server says Music Flamingo cannot listen here, and why', h && h.flamingo === false &&
        /Music Flamingo needs/.test(h.flamingoWhy || '') && /hf download|get-flamingo|README/.test(h.flamingoWhy || ''));
      const r = await post(port, '/api/sung', { audioName: 'a.wav', audio: 'data:audio/wav;base64,UklGRg==',
        lyrics: BOOK, flamingo: true });
      ck('and refuses the switch at once, saying the same (' + r.status + ')', r.status === 400 && /Music Flamingo needs/.test(r.json.error || ''));
    } else {
      ck(name + ': the server says it can (' + (h && h.flamingo) + ')', h && h.flamingo === true && h.flamingoWhy === '');
    }
    srv.kill();
  }
  fs.rmSync(tmp, { recursive: true, force: true });

  console.log('\nlistening, with a stand-in for llama.cpp');
  {
    // what the server had: no soundfile. The stand-in answers only when it is
    // handed a WAV file, as llama-mtmd-cli is
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flamingo-listen-'));
    for (const f of ['music-flamingo-hf.Q4_K_M.gguf', 'music-flamingo-hf.mmproj-Q8_0.gguf']) fs.writeFileSync(path.join(dir, f), 'x');
    const cli = path.join(dir, 'llama-mtmd-cli');
    fs.writeFileSync(cli, '#!/bin/sh\nprev=""\nfor a; do [ "$prev" = "--audio" ] && f="$a"; prev="$a"; done\n' +
      'head -c 4 "$f" | grep -q RIFF && printf "Sare gama padha\\nNisa rega mapa (2)\\n"\n', { mode: 0o755 });
    let got = '';
    try {
      got = execFileSync('python3', ['-c', [
        'import sys',
        "sys.modules['soundfile'] = None",
        'sys.path.insert(0, sys.argv[1])',
        'import sung_flamingo as sf',
        'print(sf.transcribe(sys.argv[2]))'].join('\n'), ROOT, tone(10)],
        { encoding: 'utf8', env: Object.assign({}, process.env, { SL_FLAMINGO_DIR: dir, SL_LLAMA_MTMD: cli }) });
    } catch (e) { got = (e.stdout || '') + (e.stderr || ''); }
    ck('the song goes to it as a WAV, without soundfile, and its answer comes back (' + got.trim().replace(/\n/g, ' / ') + ')',
      got.trim() === 'Sare gama padha\nNisa rega mapa (2)');
    fs.rmSync(dir, { recursive: true, force: true });
  }

  console.log('\nreading a transcript');
  let out = '';
  try { out = execFileSync('python3', [path.join(ROOT, 'sung_flamingo.py'), '--self-test'], { encoding: 'utf8' }); }
  catch (e) { out = (e.stdout || '') + (e.stderr || ''); }
  ck('a made-up transcript is read as the lines sung, fillers and repeats too (' + out.trim() + ')',
    /read as the lines sung/.test(out));

  console.log(`\n${pass} passed, ${fail} failed\n`);
  process.exitCode = fail ? 1 : 0;
})();
