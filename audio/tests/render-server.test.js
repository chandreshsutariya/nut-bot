/*
 * The real thing: stamper_server.py makes a video, and the video is perfect —
 * every frame there, the sound in step to the sample, the lyrics gliding, the
 * picture as drawn, a background video frame-exact — and a cancelled job stops.
 *   cd audio/tests && node render-server.test.js
 *
 * Needs what the server needs to make videos: ffmpeg with libx264, and a
 * Python with Playwright and its Chromium. Point it at that Python with
 *   STAMPER_PYTHON=/path/to/venv/bin/python node render-server.test.js
 * Without them it says what is missing and skips.
 */
const puppeteer = require('puppeteer-core');
const http = require('http');
const net = require('net');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { execFileSync, spawn } = require('child_process');

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const ROOT = path.resolve(__dirname, '..');
const PY = process.env.STAMPER_PYTHON || 'python3';
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'stamper-rendersrv-'));
const TAP = path.join(TMP, 'tap');
fs.mkdirSync(TAP);

let pass = 0, fail = 0;
const ck = (n, o) => { console.log((o ? '  PASS ' : '  FAIL ') + n); o ? pass++ : fail++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const done = () => {
  console.log(`\n${pass} passed, ${fail} failed\n`);
  fs.rmSync(TMP, { recursive: true, force: true });
  process.exitCode = fail ? 1 : 0;
};
const skip = why => { console.log('  SKIP ' + why); done(); };

// ---- test media: a tone with clicks, and the same slow scroll as export.test.js
function makeWav(file, secs, sr) {
  const n = Math.round(sr * secs), d = Buffer.alloc(n * 4);
  let seed = 7;
  for (let i = 0; i < n; i++) {
    let v = Math.sin(2 * Math.PI * 220 * i / sr) * 0.15;
    for (const c of [1.0, 2.5, 4.0]) if (i / sr >= c && i / sr < c + 0.02) {
      seed = (seed * 1103515245 + 12345) >>> 0;
      v += ((seed >>> 8) / 16777216 - 0.5) * 1.2;
    }
    const s = Math.max(-32767, Math.min(32767, Math.round(v * 32767)));
    d.writeInt16LE(s, i * 4); d.writeInt16LE(s, i * 4 + 2);
  }
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + d.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(2, 22); h.writeUInt32LE(sr, 24);
  h.writeUInt32LE(sr * 4, 28); h.writeUInt16LE(4, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(d.length, 40);
  fs.writeFileSync(file, Buffer.concat([h, d]));
}
const WAV = path.join(TMP, 'clicks.wav');
makeWav(WAV, 6, 44100);
const LETTERS = ['ક', 'ખ', 'ગ', 'ઘ', 'ચ', 'જ', 'ત', 'દ', 'ન', 'પ'];
const LINES = [0, 1, 2, 3].map(l => [0, 1, 2].map(k => LETTERS[(l * 3 + k) % 10] + 'ા' + LETTERS[(l + k * 3) % 10]).join(' '));
const PROJECT = {
  app: 'word-stamper', v: 1, mode: 'word', lyrics: LINES.join('\n'),
  words: LINES.flatMap((t, l) => t.split(' ').map((w, k) => ({ t: w, l, s: 0.5 + l * 14 + k * 4 }))),
  ends: { '0': 13, '1': 27, '2': 41, '3': 55 }
};

const pcm = f => {
  const r = execFileSync('ffmpeg', ['-v', 'error', '-i', f, '-map', '0:a:0', '-ac', '1', '-ar', '44100', '-f', 'f32le', '-'],
                         { maxBuffer: 1 << 28 });
  return new Float32Array(r.buffer, r.byteOffset, r.length / 4);
};
const probe = f => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-of', 'json', '-show_entries',
  'stream=codec_type,codec_name,profile,level,width,height,r_frame_rate,nb_frames,has_b_frames,' +
  'color_primaries,color_transfer,color_space,sample_rate,bit_rate', f], { encoding: 'utf8' })).streams;
// the luma plane as coded — video range, not stretched to full the way gray would be
// every process running under `pid` (the drawing browser, ffmpeg…), by name
function under(pid) {
  const rows = execFileSync('ps', ['-A', '-o', 'pid=,ppid=,comm='], { encoding: 'utf8' }).trim().split('\n')
    .map(l => l.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/)).filter(Boolean).map(m => ({ pid: +m[1], ppid: +m[2], name: m[3] }));
  const out = [], todo = [pid];
  while (todo.length) {
    const p = todo.pop();
    for (const r of rows) if (r.ppid === p) { out.push(path.basename(r.name)); todo.push(r.pid); }
  }
  return out;
}
const frameY = (f, n, w, h) => execFileSync('ffmpeg', ['-v', 'error', '-i', f, '-vf', `select=eq(n\\,${n})`,
  '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'yuv420p', '-'], { maxBuffer: 1 << 26 }).subarray(0, w * h);

(async () => {
  // ---- what this machine has
  try { execFileSync(PY, ['-c', 'import playwright'], { stdio: 'ignore' }); }
  catch (e) { return skip('no Playwright in ' + PY + ' — set STAMPER_PYTHON to a Python that has it'); }
  let x264 = '';
  try { x264 = execFileSync('ffmpeg', ['-hide_banner', '-encoders'], { encoding: 'utf8' }); } catch (e) {}
  if (!/libx264/.test(x264)) return skip('no ffmpeg with libx264');

  const servers = [];
  process.on('exit', () => servers.forEach(x => x.stop()));
  async function startServer(extra, env) {
    const port = await new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
    const proc = spawn(PY, ['stamper_server.py', '--no-auth', '--host', '127.0.0.1', '--port', String(port), ...extra], {
      cwd: ROOT, env: { ...process.env, PYTHONUNBUFFERED: '1', ...env }, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    const srv = { proc, log: '', base: 'http://127.0.0.1:' + port,
                  stop: () => { try { process.kill(-proc.pid, 'SIGKILL'); } catch (e) {} } };
    proc.stdout.on('data', d => { srv.log += d; });
    proc.stderr.on('data', d => { srv.log += d; });
    servers.push(srv);
    srv.get = (u, asBuf) => new Promise((res, rej) => http.get(srv.base + u, r => {
      const c = []; r.on('data', d => c.push(d)); r.on('end', () => res(asBuf ? Buffer.concat(c) : JSON.parse(Buffer.concat(c))));
    }).on('error', rej));
    srv.post = (u, o) => new Promise((res, rej) => {
      const b = Buffer.from(JSON.stringify(o));
      const rq = http.request(srv.base + u, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': b.length } }, r => {
        const c = []; r.on('data', d => c.push(d)); r.on('end', () => res({ status: r.statusCode, body: JSON.parse(Buffer.concat(c) || '{}') }));
      });
      rq.on('error', rej); rq.end(b);
    });
    for (let i = 0; i < 120; i++) {
      await sleep(1000);
      if (/video rendering/.test(srv.log)) { try { srv.health = await srv.get('/api/health'); } catch (e) {} break; }
    }
    return srv;
  }
  const main = await startServer([], { STAMPER_RENDER_TAP: TAP + ':120-180' });
  if (!main.health || !main.health.render) {
    servers.forEach(x => x.stop());
    return skip('the server cannot make videos here: ' + ((main.health && main.health.renderWhy) || main.log.slice(-300)));
  }
  let BASE = main.base, get = main.get;
  const stop = () => servers.forEach(x => x.stop());

  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new',
    args: ['--autoplay-policy=no-user-gesture-required'], defaultViewport: { width: 1512, height: 980 } });
  const errs = [];
  const open = async (bg) => {
    const page = await b.newPage();
    page.on('pageerror', e => errs.push(e.message));
    page.on('dialog', d => d.accept());
    const cdp = await page.target().createCDPSession();
    await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: TMP });
    await page.goto(BASE + '/');
    await page.evaluate(() => localStorage.clear());
    await page.evaluate(() => new Promise(r => {
      const q = indexedDB.deleteDatabase('stamper-db'); q.onsuccess = q.onerror = q.onblocked = () => r();
    }));
    await page.goto(BASE + '/');
    await sleep(800);
    await page.evaluate(() => document.getElementById('menuBtn').click());
    await page.evaluate(() => document.getElementById('pasteDataBtn').click());
    await page.evaluate(p => { document.getElementById('dataText').value = JSON.stringify(p); }, PROJECT);
    await page.evaluate(() => [...document.querySelectorAll('#dataBtns button')]
      .find(x => x.textContent.includes('Load now')).click());
    await sleep(500);
    await (await page.$('#audioFile')).uploadFile(WAV);
    await page.waitForFunction(() => document.getElementById('player').duration > 0);
    await page.evaluate(() => document.getElementById('videoBtn').click());
    await sleep(900);
    if (bg) { await (await page.$('#vidBgFile')).uploadFile(bg); await sleep(1500); }
    return page;
  };
  // export, and bring the finished file back from the server
  const exportIt = async (page, cancelAfterMs) => {
    let job = null;
    page.on('request', rq => { const m = rq.url().match(/\/api\/render\/(\w+)\/start/); if (m) job = m[1]; });
    await page.evaluate(() => (document.getElementById('vidRecordBtn').click(), document.getElementById('vidSheetGo').click()));
    if (cancelAfterMs) {
      for (let i = 0; i < 100 && !job; i++) await sleep(100);
      await sleep(cancelAfterMs);
      await page.evaluate(() => document.getElementById('vidCancelBtn').click());
      return job;
    }
    for (let i = 0; i < 600; i++) {
      await sleep(500);
      const st = await page.evaluate(() => ({ href: (document.querySelector('#vidResult a') || {}).href || null,
        warn: (document.querySelector('#vidResult .warn') || {}).textContent || '' }));
      if (st.warn) { console.log('       ' + st.warn); return null; }
      if (st.href) {
        const f = path.join(TMP, 'out-' + job + '.mp4');
        fs.writeFileSync(f, await get(new URL(st.href).pathname + '?download=1', true));
        return f;
      }
    }
    return null;
  };

  console.log('\nmade on the server');
  let page = await open(null);
  const mp4 = await exportIt(page);
  ck('a video comes back', !!mp4 && fs.statSync(mp4).size > 10000);
  if (mp4) {
    const s = probe(mp4), v = s.find(x => x.codec_type === 'video'), a = s.find(x => x.codec_type === 'audio');
    ck('every frame of the 6 s, at 60 fps (' + v.nb_frames + ' at ' + v.r_frame_rate + ')',
       +v.nb_frames === 360 && v.r_frame_rate === '60/1');
    ck('H.264 High at level 4.2, no B-frames', v.codec_name === 'h264' && v.profile === 'High' && v.level === 42 &&
       v.has_b_frames === 0);
    ck('colours labelled BT.709 / sRGB (' + v.color_primaries + '/' + v.color_transfer + '/' + v.color_space + ')',
       v.color_primaries === 'bt709' && v.color_transfer === 'iec61966-2-1' && v.color_space === 'bt709');
    ck('the song\'s own 44.1 kHz, as AAC', a.codec_name === 'aac' && a.sample_rate === '44100');
    const s0 = pcm(WAV), s1 = pcm(mp4);
    let best = -Infinity, lag = 0;
    for (let k = -3000; k <= 3000; k++) {
      let c = 0;
      for (let i = 40000; i < 200000; i += 2) c += s0[i] * (s1[i + k] || 0);
      if (c > best) { best = c; lag = k; }
    }
    ck('decoded, the sound lines up with the song to the sample (lag ' + lag + ')', lag === 0);
    // the frames as drawn, exactly as ffmpeg took them
    const W = 1080, H = 1920;
    const tapped = fs.readdirSync(TAP).filter(f => f.endsWith('.rgba')).sort();
    ck('the drawn frames were kept (' + tapped.length + ')', tapped.length === 61);
    const prof = f => {
      const d = fs.readFileSync(path.join(TAP, f)), p = new Float64Array(H - 1150 - 70);
      for (let y = 1150; y < H - 70; y++) { let s2 = 0; for (let x = 0; x < W; x++) { const i = (y * W + x) * 4; s2 += d[i] + d[i + 1] + d[i + 2]; } p[y - 1150] = s2; }
      return p;
    };
    const shift = (p, q) => {
      const up = 20, P2 = [], Q2 = [];
      for (let x = 0; x < p.length - 1; x += 1 / up) {
        const i = Math.floor(x), fr = x - i;
        P2.push(p[i] * (1 - fr) + p[i + 1] * fr); Q2.push(q[i] * (1 - fr) + q[i + 1] * fr);
      }
      let bst = -Infinity, bk = 0;
      for (let k = -2 * up; k <= 2 * up; k++) {
        let c = 0;
        for (let i = Math.max(0, -k); i < P2.length && i + k < Q2.length; i++) c += P2[i] * Q2[i + k];
        if (c > bst) { bst = c; bk = k; }
      }
      return bk / up;
    };
    const ps = tapped.slice(0, 31).map(prof), steps = [];
    for (let i = 0; i + 1 < ps.length; i++) steps.push(shift(ps[i], ps[i + 1]));
    const still = steps.filter(x => Math.abs(x) < 0.05).length;
    const mean = steps.reduce((q, x) => q + x, 0) / steps.length;
    ck('the server\'s lyrics glide: every frame moves (' + still + ' of ' + steps.length + ' still, ' +
       mean.toFixed(2) + ' px a frame)', still === 0 && Math.abs(mean) > 0.15 && Math.abs(mean) < 0.6);
    // the encoded picture against the drawn one
    const raw = fs.readFileSync(path.join(TAP, tapped[30]));
    const Y = frameY(mp4, 150, W, H);
    let se = 0;
    for (let i = 0; i < W * H; i++) {
      const r = raw[i * 4] / 255, g = raw[i * 4 + 1] / 255, bl = raw[i * 4 + 2] / 255;
      const y = Math.round(16 + 219 * (0.2126 * r + 0.7152 * g + 0.0722 * bl));
      se += (y - Y[i]) * (y - Y[i]);
    }
    const psnr = 10 * Math.log10(255 * 255 / Math.max(se / (W * H), 1e-9));
    ck('the picture is the one drawn, past what an eye can tell (' + psnr.toFixed(1) + ' dB)', psnr > 50);
    const peak = (main.log.match(/peaked at ([\d.]+) GB/) || [])[1];
    ck('the server reports what it used at its peak (' + peak + ' GB) — far under its 12 GB limit',
       !!peak && +peak > 0 && +peak < 12);
  }
  await page.close();

  console.log('\ncancelled');
  page = await open(null);
  let busy = null;
  page.on('request', async rq => {
    // while it is being made, the same account cannot start another
    if (!busy && /\/api\/render\/\w+\/start/.test(rq.url())) {
      await sleep(800);
      busy = await main.post('/api/render', { project: PROJECT, audioName: 'x.wav' });
    }
  });
  const cj = await exportIt(page, 2500);
  ck('one video at a time for each account (' + (busy && busy.status) + ', busy with ' + (busy && busy.body.busy) + ')',
     !!busy && busy.status === 409 && busy.body.busy === cj);
  let cst = null;
  for (let i = 0; i < 30; i++) {
    await sleep(500);
    try { cst = (await get('/api/render/' + cj)).status; } catch (e) {}
    if (cst === 'cancelled' || cst === undefined) break;
  }
  ck('a cancelled job stops (' + cst + ')', cst === 'cancelled' || cst === undefined);
  await sleep(1500);
  const left = under(main.proc.pid).filter(n => /chrom|headless|ffmpeg|node/i.test(n));
  ck('and nothing it started is left running (' + (left.join(', ') || 'none') + ')', left.length === 0);
  await page.close();

  console.log('\nover a background video');
  const bgv = path.join(TMP, 'bg.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=gray:s=1080x1920:r=30:d=3',
    '-vf', "geq=lum='if(lt(Y\\,120)\\, 255*mod(floor(N/pow(2\\,floor(X/90)))\\,2)\\, 70)':cb=128:cr=128",
    '-c:v', 'libx264', '-preset', 'ultrafast', '-qp', '0', '-g', '30', '-pix_fmt', 'yuv420p', bgv]);
  page = await open(bgv);
  const vb = await exportIt(page);
  ck('after a cancel, the next one is made', !!vb);
  if (vb) {
    const want = n => Math.floor(((n / 60) % 3 + 1e-4) * 30);
    const wrong = [];
    for (const n of [0, 1, 2, 59, 60, 61, 179, 180, 181, 182, 299, 300, 301, 359]) {
      const y = frameY(vb, n, 1080, 1920);
      let code = 0;
      for (let k = 0; k < 12; k++) if (y[60 * 1080 + k * 90 + 45] > 128) code |= 1 << k;
      if (code !== want(n)) wrong.push(n + '→' + code);
    }
    ck('every frame shows the background frame of its moment, across the loop (' +
       (wrong.length ? 'wrong ' + wrong.join(' ') : '14 checked') + ')', wrong.length === 0);
  }
  await page.close();

  console.log('\nat a bitrate asked for');
  page = await open(null);
  await page.evaluate(() => document.querySelector('input[name="vidRate"][value="small"]').click());
  const sm = await exportIt(page);
  if (sm) {
    const v = probe(sm).find(x => x.codec_type === 'video');
    const said = await page.evaluate(() => [...document.querySelectorAll('#vidResult .hint')].map(h => h.textContent).join(' '));
    ck('the server makes it at that bitrate, and says so (' + Math.round(v.bit_rate / 1e3) + ' kbit/s; ' +
       ((said.match(/x264 at [\d.]+ Mbps/) || ['nothing said'])[0]) + ')',
       /x264 at 5 Mbps/.test(said) && +v.bit_rate > 0 && +v.bit_rate < 5e6 * 1.6);
  } else ck('the server makes it at that bitrate', false);
  await page.close();

  console.log('\nover the memory limit');
  const tight = await startServer(['--render-max-memory', '0.2'], {});
  BASE = tight.base; get = tight.get;
  page = await open(null);
  await page.evaluate(() => (document.getElementById('vidRecordBtn').click(), document.getElementById('vidSheetGo').click()));
  let why = '';
  for (let i = 0; i < 120 && !why; i++) {
    await sleep(500);
    why = await page.evaluate(() => (document.querySelector('#vidResult .warn') || {}).textContent || '');
  }
  ck('a video that takes the application past its limit is stopped, and says why (' + why.trim() + ')',
     /memory/.test(why) && /limit/.test(why));
  await sleep(1500);
  const left2 = under(tight.proc.pid).filter(n => /chrom|headless|ffmpeg|node/i.test(n));
  ck('and leaves nothing running (' + (left2.join(', ') || 'none') + ')', left2.length === 0);
  await page.close();

  ck('no page errors' + (errs.length ? ': ' + errs[0] : ''), errs.length === 0);
  await Promise.race([b.close().catch(() => {}), sleep(5000)]);
  try { const pr = b.process(); if (pr) pr.kill('SIGKILL'); } catch (e) {}
  stop();
  done();
})();
