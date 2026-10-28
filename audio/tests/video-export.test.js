/*
 * Regression suite for stamper.html — run it after changing the video export.
 *
 *   cd audio/tests
 *   npm install puppeteer-core        # once
 *   node video-export.test.js
 *
 * It drives a real Chrome, renders real videos and inspects the pixels, so it
 * catches things a unit test cannot: a frame that renders black, a scroll that
 * jumps, a font that silently falls back.
 */
const puppeteer = require('puppeteer-core');
const path = require('path');
const fs = require('fs');

const CHROME = process.env.CHROME ||
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const HTML = 'file://' + path.resolve(__dirname, '..', 'stamper.html');
const TMP = fs.mkdtempSync(path.join(require('os').tmpdir(), 'stamper-test-'));

let pass = 0, fail = 0;
const ck = (name, ok) => { console.log((ok ? '  PASS ' : '  FAIL ') + name); ok ? pass++ : fail++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

// a 3-second tone, so the tests never depend on a real audio file
function makeWav(file, secs) {
  const sr = 8000, n = sr * secs, d = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) d.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 440 * i / sr) * 8000), i * 2);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + d.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(sr, 24);
  h.writeUInt32LE(sr * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(d.length, 40);
  fs.writeFileSync(file, Buffer.concat([h, d]));
}
const WAV = path.join(TMP, 'tone.wav');
makeWav(WAV, 3);

const LINES = ['aaa bbb', 'ccc ddd', 'eee fff', 'ggg hhh'];
const PROJECT = {
  app: 'word-stamper', v: 1,
  lyrics: LINES.join('\n'),
  english: LINES.map((_, i) => 'ee' + (i + 1) + ' ff' + (i + 1)).join('\n'),
  words: LINES.flatMap((t, l) => t.split(' ').map((w, k) => ({ t: w, l, s: 0.3 + l * 0.8 + k * 0.35 })))
};

const setv = (p, id, v) => p.evaluate((i, val) => {
  const e = document.getElementById(i); e.value = String(val);
  e.dispatchEvent(new Event('input', { bubbles: true }));
}, id, v);
const tick = (p, id, on) => p.evaluate((i, v) => {
  const e = document.getElementById(i); e.checked = v;
  e.dispatchEvent(new Event('change', { bubbles: true }));
}, id, on);
const tab = (p, pane) => p.evaluate(x => {
  const t = [...document.querySelectorAll('#vidTabs .vid-tab')].find(b => b.dataset.pane === x);
  if (t) t.click();
  document.querySelectorAll('#vidSettingsCol details').forEach(d => d.open = true);
}, pane).then(() => sleep(150));

// bounding box + amount of drawn ink on the export canvas
const ink = p => p.evaluate(() => {
  const c = document.getElementById('videoCanvas');
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let x0 = 1e9, x1 = -1, n = 0, sx = 0;
  for (let y = 0; y < c.height; y += 3) for (let x = 0; x < c.width; x += 3) {
    const i = (y * c.width + x) * 4;
    if (d[i] > 45 || d[i + 1] > 45 || d[i + 2] > 45) {
      if (x < x0) x0 = x; if (x > x1) x1 = x; sx += x; n++;
    }
  }
  return { w: n ? x1 - x0 : 0, n, cx: n ? sx / n / c.width : 0 };
});

async function load(page, project) {
  await page.goto(HTML);
  await page.evaluate(() => localStorage.clear());
  await page.evaluate(() => new Promise(r => {
    const q = indexedDB.deleteDatabase('stamper-db');
    q.onsuccess = q.onerror = q.onblocked = () => r();
  }));
  await page.goto(HTML);
  await page.click('#menuBtn');
  await page.click('#pasteDataBtn');
  await page.evaluate(p => { document.getElementById('dataText').value = JSON.stringify(p); }, project || PROJECT);
  await page.evaluate(() => {
    [...document.querySelectorAll('#dataBtns button')].find(b => b.textContent.includes('Load now')).click();
  });
  await sleep(250);
  await (await page.$('#audioFile')).uploadFile(WAV);
  await sleep(500);
}

(async () => {
  const browser = await puppeteer.launch({
    executablePath: CHROME, headless: 'new',
    args: ['--autoplay-policy=no-user-gesture-required'],
    defaultViewport: { width: 1400, height: 900 }
  });
  const page = await browser.newPage();
  // the finished video downloads itself; keep it out of the real Downloads
  const cdp = await page.target().createCDPSession();
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: TMP });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => d.accept());

  console.log('\nstamping');
  await load(page);
  ck('word by word is the default mode',
     await page.evaluate(() => document.getElementById('stampMode').value) === 'word');
  await page.evaluate(() => { document.getElementById('player').currentTime = 1.0; document.body.focus(); });
  await page.keyboard.press('KeyM'); await sleep(200);
  ck('M stamps', await page.evaluate(() => document.querySelectorAll('#wordsArea .word.stamped').length) > 0);

  console.log('\nfull preview');
  await load(page);
  await page.evaluate(() => document.getElementById('previewBtn').click());
  await page.evaluate(() => { document.getElementById('player').currentTime = 1.15; });
  await sleep(600);
  const pv = await page.evaluate(() => ({
    words: document.querySelectorAll('#previewText .pw').length,
    on: document.querySelectorAll('#previewText .pw.on').length,
    enOn: document.querySelectorAll('#previewTextEn .pw.on').length
  }));
  ck('the sung word is highlighted (' + pv.on + '/' + pv.words + ')', pv.words > 1 && pv.on === 1);
  ck('its English counterpart is highlighted', pv.enOn === 1);
  await page.evaluate(() => document.getElementById('previewClose').click());

  console.log('\nexport panel');
  await page.click('#menuBtn'); await sleep(200);
  await page.click('#videoBtn'); await sleep(300);
  for (const [q, f, w, h] of [['hd', 'vertical', 1080, 1920], ['uhd', 'horizontal', 3840, 2160]]) {
    await setv(page, 'vidQuality', q); await setv(page, 'vidFormat', f); await sleep(200);
    ck(`badge reads ${w}x${h}`,
       (await page.evaluate(() => document.getElementById('vidResBadge').textContent)).replace(/\s/g, '') === w + '×' + h);
  }
  await setv(page, 'vidQuality', 'hd'); await setv(page, 'vidFormat', 'vertical'); await sleep(200);

  await page.evaluate(() => { document.getElementById('player').currentTime = 1.15; });
  await sleep(900);
  const base = await ink(page);
  ck('a frame is drawn (' + base.n + ' ink)', base.n > 500);

  await tab(page, 'vidPaneText');
  await tick(page, 'vidEnMatch', true); await sleep(700);
  ck('"use every Gujarati setting" enlarges the English line', (await ink(page)).n > base.n * 1.15);
  await tick(page, 'vidEnMatch', false); await sleep(500);

  await setv(page, 'vidPosX', 30); await sleep(700);
  const moved = await ink(page);
  ck(`the text can be moved sideways (${base.cx.toFixed(2)} -> ${moved.cx.toFixed(2)})`,
     moved.cx > base.cx + 0.1);
  await setv(page, 'vidPosX', 0); await sleep(400);
  await setv(page, 'vidRotate', 90); await sleep(800);
  const turned = await ink(page);
  ck(`the text can be rotated (width ${base.w} -> ${turned.w})`, turned.w < base.w * 0.6);
  await setv(page, 'vidRotate', 0); await sleep(400);

  await tab(page, 'vidPaneLines');
  await tick(page, 'vidOtherMatch', false);
  await setv(page, 'vidOtherSize', 40); await sleep(700);
  ck('the surrounding lines can be styled on their own', (await ink(page)).n < base.n * 0.9);
  await tick(page, 'vidOtherMatch', true); await sleep(400);

  console.log('\nscrolling');
  await setv(page, 'vidMotion', 'scroll');
  await page.evaluate(() => { document.getElementById('player').currentTime = 0; });
  await page.evaluate(() => document.getElementById('player').play());
  await sleep(300);
  const samples = await page.evaluate(async () => {
    const out = []; const t0 = performance.now();
    while (performance.now() - t0 < 1500) {
      const d = window.__vidDebug || {};
      out.push({ t: performance.now(), y: d.page || 0 });   // the page's position in pixels
      await new Promise(r => requestAnimationFrame(r));
    }
    return out;
  });
  await page.evaluate(() => document.getElementById('player').pause());
  const steps = [];
  for (let i = 1; i < samples.length; i++) {
    const dt = samples[i].t - samples[i - 1].t;
    if (dt > 0 && dt < 60) steps.push(Math.abs(samples[i].y - samples[i - 1].y) * (16 / dt));
  }
  steps.sort((a, b) => a - b);
  const med = steps[Math.floor(steps.length / 2)] || 0;
  const p95 = steps[Math.floor(steps.length * 0.95)] || 0;
  ck(`the page scrolls at a steady pace (p95/median ${(p95 / Math.max(med, 0.01)).toFixed(1)})`,
     med > 0.05 && p95 / Math.max(med, 0.01) < 3);

  console.log('\nexport');
  const t0 = Date.now();
  await page.click('#vidRecordBtn');
  await page.click('#vidSheetGo');
  let out = null;
  for (let i = 0; i < 60 && !out; i++) {
    await sleep(1000);
    out = await page.evaluate(async () => {
      const v = document.querySelector('#vidResult video');
      if (!v) return null;
      const blob = await fetch(v.src).then(r => r.blob());
      return { size: blob.size, type: blob.type,
               spec: [...document.querySelectorAll('#vidResult .hint')]
                 .map(h => h.textContent).find(t => t.includes('·')) || '' };
    });
  }
  ck('a video is produced in ' + ((Date.now() - t0) / 1000).toFixed(1) + 's', !!out && out.size > 10000);
  if (out) {
    console.log('       ' + out.spec);
    ck('it reports its real resolution and frame rate', /1080×1920/.test(out.spec) && /fps/.test(out.spec));
  }

  // The sound is in the file and plays: the video's own audio decodes back to
  // the song. Nothing checked this, and every video made on an iPad was silent.
  const heard = () => page.evaluate(async () => {
    const v = document.querySelector('#vidResult video');
    if (!v) return { error: 'no video' };
    try {
      const bytes = await fetch(v.src).then(r => r.arrayBuffer());
      const buf = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(bytes);
      const d = buf.getChannelData(0);
      let s = 0;
      for (let i = 0; i < d.length; i++) s += d[i] * d[i];
      return { secs: buf.duration, rms: Math.sqrt(s / d.length) };
    } catch (e) { return { error: (e && e.message) || String(e) }; }
  });
  const sounds = h => !h.error && Math.abs(h.secs - 3) < 0.15 && h.rms > 0.05;
  const say = h => h.error || h.secs.toFixed(2) + 's, rms ' + h.rms.toFixed(2);
  let snd = await heard();
  ck('its sound plays back as the song (' + say(snd) + ')', sounds(snd));

  // Safari's AudioEncoder — on an iPad, every browser's — hands back the whole
  // ES descriptor where Chrome's hands back the AudioSpecificConfig inside it.
  // Make Chrome's answer like Safari's, and then with that wrapped once more
  // in an esds box — a wrapping no browser is known to use — and the sound
  // must come through both times.
  for (const how of ['as Safari does', 'in a wrapping never seen']) {
    console.log('\nsound when the encoder hands back its config ' + how);
    await page.evaluate(boxed => {
      const Real = window.__RealAudioEncoder = window.__RealAudioEncoder || window.AudioEncoder;
      window.AudioEncoder = class extends Real {
        constructor(init) {
          super({ error: init.error, output: (chunk, meta) => {
            const d = meta && meta.decoderConfig && meta.decoderConfig.description;
            if (d) {
              const asc = [...new Uint8Array(d.buffer ? d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength) : d)];
              const dcd = [0x04, 0x80, 0x80, 0x80, 13 + 5 + asc.length,
                           0x40, 0x14, 0, 0x18, 0, 0, 0, 0, 0, 0, 0, 0, 0,
                           0x05, 0x80, 0x80, 0x80, asc.length, ...asc];
              let w = [0x03, 0x80, 0x80, 0x80, 3 + dcd.length + 6, 0, 0, 0, ...dcd,
                       0x06, 0x80, 0x80, 0x80, 1, 2];
              if (boxed) w = [0, 0, 0, 12 + w.length, 0x65, 0x73, 0x64, 0x73, 0, 0, 0, 0, ...w];
              meta = { ...meta, decoderConfig: { ...meta.decoderConfig, description: new Uint8Array(w) } };
            }
            init.output(chunk, meta);
          } });
        }
      };
    }, how !== 'as Safari does');
    await page.evaluate(() => (document.getElementById('vidRecordBtn').click(), document.getElementById('vidSheetGo').click()));
    let again = false;
    for (let i = 0; i < 60 && !again; i++) {
      await sleep(1000);
      again = await page.evaluate(() => !!document.querySelector('#vidResult video'));
    }
    snd = again ? await heard() : { error: 'no video' };
    ck('its sound still plays back as the song (' + say(snd) + ')', sounds(snd));
  }
  await page.evaluate(() => { window.AudioEncoder = window.__RealAudioEncoder; });

  console.log('\nwrapping');
  // A line wider than the frame wraps between words already; a single WORD
  // wider than the frame had nothing to break on and ran off both edges.
  await page.evaluate(() => {
    const e = document.getElementById('lyrics');
    e.value = 'અતિમહાસુખકારીમૂર્તિઘનશ્યામપ્રભુદયાળ';
    e.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await sleep(900);
  await page.evaluate(() => { document.querySelectorAll('#wordsArea .word')[0].click();
    document.getElementById('player').currentTime = 0.6; });
  await sleep(500);
  const edges = await page.evaluate(async () => {
    await new Promise(r => setTimeout(r, 450));
    const c = document.getElementById('videoCanvas');
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let minX = 1e9, maxX = -1, rows = 0, inb = false;
    for (let y = 0; y < c.height; y += 2) {
      let any = false;
      for (let x = 0; x < c.width; x++) {
        const i = (y * c.width + x) * 4;
        if (d[i] + d[i + 1] + d[i + 2] > 300) { any = true; if (x < minX) minX = x; if (x > maxX) maxX = x; }
      }
      if (any && !inb) rows++;
      inb = any;
    }
    return { w: c.width, minX, maxX, rows };
  });
  ck('a word wider than the frame is broken rather than clipped (' +
     edges.minX + '…' + edges.maxX + ' of ' + edges.w + ')',
     edges.minX > 2 && edges.maxX < edges.w - 2 && edges.rows >= 2);

  console.log('\nplacing the text by dragging it');
  const place = () => page.evaluate(() => ({
    pos: document.getElementById('vidPos').value,
    x: +document.getElementById('vidPosX').value,
    y: +document.getElementById('vidPosY').value,
  }));
  await page.evaluate(() => { const s = document.getElementById('vidPos');
    s.value = 'center'; s.dispatchEvent(new Event('change', { bubbles: true })); });
  await sleep(500);
  const p0 = await place();
  const canvasBox = await page.evaluate(() => {
    const r = document.getElementById('videoCanvas').getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  // a press with no movement must not shift the text: switching to Custom
  // reads the position off the last frame rather than guessing it
  const midY = await page.evaluate(async () => {
    await new Promise(r => setTimeout(r, 400));
    const c = document.getElementById('videoCanvas');
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let a = 1e9, b = -1;
    for (let y = 0; y < c.height; y += 2)
      for (let x = 0; x < c.width; x += 4) {
        const i = (y * c.width + x) * 4;
        if (d[i] + d[i + 1] + d[i + 2] > 300) { if (y < a) a = y; if (y > b) b = y; break; }
      }
    return Math.round((a + b) / 2);
  });
  await page.mouse.move(canvasBox.x, canvasBox.y);
  await page.mouse.down(); await page.mouse.up();
  await sleep(600);
  const p1 = await place();
  const midY2 = await page.evaluate(async () => {
    await new Promise(r => setTimeout(r, 400));
    const c = document.getElementById('videoCanvas');
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let a = 1e9, b = -1;
    for (let y = 0; y < c.height; y += 2)
      for (let x = 0; x < c.width; x += 4) {
        const i = (y * c.width + x) * 4;
        if (d[i] + d[i + 1] + d[i + 2] > 300) { if (y < a) a = y; if (y > b) b = y; break; }
      }
    return Math.round((a + b) / 2);
  });
  ck('a press switches to Custom', p0.pos === 'center' && p1.pos === 'custom');
  ck('and picking the text up does not move it (' + midY + ' → ' + midY2 + 'px)',
     Math.abs(midY2 - midY) <= 10);

  await page.mouse.move(canvasBox.x, canvasBox.y);
  await page.mouse.down();
  await page.mouse.move(canvasBox.x + 70, canvasBox.y - 90, { steps: 10 });
  await page.mouse.up();
  await sleep(600);
  const p2 = await place();
  ck('dragging moves it right and up (' + p1.x + ',' + p1.y + ' → ' + p2.x + ',' + p2.y + ')',
     p2.x > p1.x + 3 && p2.y < p1.y - 3);
  ck('which is the same setting the sliders write', await page.evaluate(() =>
    document.getElementById('vidPosX').value !== '0'));

  ck('no uncaught page errors' + (errors.length ? ': ' + errors[0] : ''), errors.length === 0);

  console.log(`\n${pass} passed, ${fail} failed\n`);
  // Chrome sometimes keeps the devtools pipe open after a capture, so give the
  // clean shutdown a moment and then stop waiting on it
  await Promise.race([browser.close().catch(() => {}), sleep(5000)]);
  try { const proc = browser.process(); if (proc) proc.kill('SIGKILL'); } catch (e) {}
  fs.rmSync(TMP, { recursive: true, force: true });
  // exitCode, not exit(): console.log to a pipe is async, and exiting
  // outright can drop the summary line run-all.js reads
  process.exitCode = fail ? 1 : 0;
})();
