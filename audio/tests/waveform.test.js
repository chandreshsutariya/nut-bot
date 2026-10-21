/*
 * The timeline's waveform lies under its ruler, the whole song long, and
 * shows every channel; the red playhead — and the ruler and the waveform —
 * can be dragged to move the song.
 * A three-minute stereo song, silent but for short bursts at known moments
 * (one in the right ear only), whose length is not a whole number of the
 * waveform's 1/200 s buckets — the case where whole-sample buckets drifted
 * the drawing 0.8 s late by three minutes.
 *   cd audio/tests && node waveform.test.js
 */
const puppeteer = require('puppeteer-core'); const path = require('path'); const fs = require('fs'); const os = require('os');
const HTML = 'file://' + path.resolve(__dirname, '..', 'stamper.html');
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'stamper-wave-'));
const WAV = path.join(TMP, 'bursts.wav');
const BURSTS = [{ t: 20, both: true }, { t: 100, both: false }, { t: 170, both: true }];
const SECS = 180.0213;
(function () {
  const sr = 8000, n = Math.round(sr * SECS), d = Buffer.alloc(n * 4);
  for (const { t, both } of BURSTS) {
    for (let i = Math.round(t * sr); i < Math.round((t + 0.05) * sr); i++) {
      const v = Math.round(Math.sin(2 * Math.PI * 440 * i / sr) * 24000);
      if (both) d.writeInt16LE(v, i * 4);           // left
      d.writeInt16LE(v, i * 4 + 2);                 // right
    }
  }
  const h = Buffer.alloc(44); h.write('RIFF', 0); h.writeUInt32LE(36 + d.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(2, 22); h.writeUInt32LE(sr, 24);
  h.writeUInt32LE(sr * 4, 28); h.writeUInt16LE(4, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(d.length, 40);
  fs.writeFileSync(WAV, Buffer.concat([h, d]));
})();
let pass = 0, fail = 0;
const ck = (n, o) => { console.log((o ? '  PASS ' : '  FAIL ') + n); o ? pass++ : fail++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', defaultViewport: { width: 1400, height: 900, deviceScaleFactor: 1 } });
  const page = await b.newPage(); const errs = [];
  page.on('pageerror', e => errs.push(e.message)); page.on('dialog', d => d.accept());
  await page.goto(HTML); await page.evaluate(() => localStorage.clear());
  await page.evaluate(() => new Promise(r => { const q = indexedDB.deleteDatabase('stamper-db'); q.onsuccess = q.onerror = q.onblocked = () => r(); }));
  await page.goto(HTML);
  await (await page.$('#audioFile')).uploadFile(WAV);
  for (let i = 0; i < 40 && !(await page.evaluate(() => document.getElementById('timelinePanel').classList.contains('show'))); i++) await sleep(200);
  await sleep(1500);
  // zoom in so that a tenth of a second is many pixels
  for (let i = 0; i < 6; i++) { await page.evaluate(() => document.getElementById('tlZoomIn').click()); await sleep(120); }
  await sleep(500);
  const scale = await page.evaluate(() => parseFloat(document.getElementById('tlInner').style.width) / document.getElementById('player').duration);
  console.log('\nthe waveform, at ' + Math.round(scale) + ' px a second');

  // where the waveform draws each burst: the columns with ink well above and below the middle
  const findBurst = t => page.evaluate(async (t, scale) => {
    const sc = document.getElementById('tlScroll');
    sc.scrollLeft = Math.max(0, t * scale - 300);
    sc.dispatchEvent(new Event('scroll'));
    await new Promise(r => setTimeout(r, 400));
    const c = document.getElementById('tlWave'), ctx = c.getContext('2d');
    const w = c.width, h = c.height, img = ctx.getImageData(0, 0, w, h).data;
    const bg = img.slice(0, 4);                      // the top-left corner is ground
    const ink = [];
    for (let x = 0; x < w; x++) {
      let n = 0;
      for (let y = 0; y < h; y++) {
        const i = (y * w + x) * 4;
        if (Math.abs(img[i] - bg[0]) + Math.abs(img[i + 1] - bg[1]) + Math.abs(img[i + 2] - bg[2]) > 60) n++;
      }
      ink.push(n);
    }
    const tall = ink.map((n, x) => [n, x]).filter(([n]) => n > h * 0.4).map(([, x]) => x);
    if (!tall.length) return null;
    return (sc.scrollLeft + tall[0] / (window.devicePixelRatio || 1)) / scale;   // where the burst starts
  }, t, scale);

  for (const { t, both } of BURSTS) {
    const at = await findBurst(t);
    ck('the burst at ' + t + ' s' + (both ? '' : ', in the right ear only,') + ' is drawn at ' +
       (at === null ? 'nowhere' : at.toFixed(3) + ' s') + ' (within a hundredth)', at !== null && Math.abs(at - t) <= 0.01);
  }

  console.log('\ndragging moves the song');
  const playheadAt = () => page.evaluate(() => document.getElementById('player').currentTime);
  const geo = () => page.evaluate(() => {
    const r = document.getElementById('tlScroll').getBoundingClientRect(), p = document.getElementById('tlPlayhead').getBoundingClientRect();
    const ru = document.getElementById('tlRuler').getBoundingClientRect(), wv = document.getElementById('tlWave').getBoundingClientRect();
    return { left: r.left, scroll: document.getElementById('tlScroll').scrollLeft, px: p.left + 1, mid: (r.top + r.bottom) / 2,
             ruler: ru.top + ru.height / 2, wave: wv.top + wv.height / 2 };
  });
  // put the song at 170 s, on screen
  await page.evaluate(() => { document.getElementById('player').currentTime = 170; });
  await sleep(400);
  let g = await geo();
  const timeAt = x => (g.scroll + x - g.left) / scale;
  await page.mouse.move(g.px, g.mid); await page.mouse.down();
  await page.mouse.move(g.px + 120, g.mid, { steps: 6 });
  const during = await playheadAt();
  await page.mouse.move(g.px + 240, g.mid, { steps: 6 }); await page.mouse.up();
  await sleep(300);
  let got = await playheadAt();
  ck('taking hold of the red line and dragging it moves the song with it (170 → ' + got.toFixed(2) + ' s)',
     Math.abs(got - timeAt(g.px + 240)) < 0.05 && Math.abs(during - timeAt(g.px + 120)) < 0.05);
  const moved = await page.evaluate(() => document.getElementById('tlPlayhead').getBoundingClientRect().left);
  ck('and the line goes with it', Math.abs(moved + 1 - (g.px + 240)) < 3);
  g = await geo();
  await page.mouse.move(g.left + 200, g.ruler); await page.mouse.down();
  await page.mouse.move(g.left + 500, g.ruler, { steps: 8 }); await page.mouse.up();
  await sleep(300);
  got = await playheadAt();
  ck('dragging along the ruler scrubs (' + got.toFixed(2) + ' s)', Math.abs(got - (g.scroll + 500) / scale) < 0.05);
  g = await geo();
  await page.mouse.move(g.left + 600, g.wave); await page.mouse.down();
  await page.mouse.move(g.left + 300, g.wave, { steps: 8 }); await page.mouse.up();
  await sleep(300);
  got = await playheadAt();
  ck('and along the waveform, either way (' + got.toFixed(2) + ' s)', Math.abs(got - (g.scroll + 300) / scale) < 0.05);
  await page.mouse.click(g.left + 400, g.ruler); await sleep(300);
  ck('a click on the ruler still jumps there', Math.abs((await playheadAt()) - (g.scroll + 400) / scale) < 0.05);

  ck('no page errors' + (errs.length ? ': ' + errs[0] : ''), errs.length === 0);
  console.log(`\n${pass} passed, ${fail} failed\n`);
  await Promise.race([b.close().catch(() => {}), sleep(5000)]);
  try { const pr = b.process(); if (pr) pr.kill('SIGKILL'); } catch (e) {}
  fs.rmSync(TMP, { recursive: true, force: true });
  process.exitCode = fail ? 1 : 0;
})();
