/*
 * The English word lights on its own stamp everywhere it is shown: on the
 * stamping page, in the full preview, and in the video.
 *   cd audio/tests && node highlight.test.js
 *
 * "aparam pār" is one Gujarati word, અપરંપાર, so "pār" starts part way
 * through it. The page and the full preview only looked again when the
 * Gujarati word changed, and never lit it. The video lit it, but lit the last
 * English word of every line already sung as well — each one's stamps are all
 * in the past.
 */
const puppeteer = require('puppeteer-core');
const path = require('path');
const fs = require('fs');
const os = require('os');

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const HTML = 'file://' + path.resolve(__dirname, '..', 'stamper.html');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'stamper-hl-'));
const WAV = path.join(TMP, 'tone.wav');
(function () {
  const sr = 8000, n = sr * 12, d = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) d.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 440 * i / sr) * 7000), i * 2);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + d.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(sr, 24);
  h.writeUInt32LE(sr * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(d.length, 40);
  fs.writeFileSync(WAV, Buffer.concat([h, d]));
})();

let pass = 0, fail = 0;
const ck = (n, o) => { console.log((o ? '  PASS ' : '  FAIL ') + n); o ? pass++ : fail++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

// lines 1 and 2 are a couplet, shown together; line 3 comes after
const P = {
  app: 'word-stamper', v: 1, mode: 'word',
  lyrics: 'આપ મહિમા છે અપરંપાર,\nહરિ પ્રભુ\nતેમાંથી આવે',
  english: 'Āp mahimā chhe aparam pār,\nhari prabhu\ntema thi aave',
  joins: [0],
  words: [{ t: 'આપ', l: 0, s: 1.0 }, { t: 'મહિમા', l: 0, s: 1.6 }, { t: 'છે', l: 0, s: 2.2 },
          { t: 'અપરંપાર,', l: 0, s: 2.8 },
          { t: 'હરિ', l: 1, s: 5.0 }, { t: 'પ્રભુ', l: 1, s: 5.8 },
          { t: 'તેમાંથી', l: 2, s: 8.0 }, { t: 'આવે', l: 2, s: 9.0 }],
  ends: { '0': 4.8, '1': 7.0, '2': 10.5 }
};

(async () => {
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new',
    args: ['--autoplay-policy=no-user-gesture-required'],
    defaultViewport: { width: 1512, height: 980 } });
  const page = await b.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push(e.message));
  page.on('dialog', d => d.accept());
  await page.goto(HTML);
  await page.evaluate(() => localStorage.clear());
  await page.evaluate(() => new Promise(r => {
    const q = indexedDB.deleteDatabase('stamper-db'); q.onsuccess = q.onerror = q.onblocked = () => r();
  }));
  await page.goto(HTML);
  await page.evaluate(() => document.getElementById('menuBtn').click());
  await page.evaluate(() => document.getElementById('pasteDataBtn').click());
  await page.evaluate(p => { document.getElementById('dataText').value = JSON.stringify(p); }, P);
  await page.evaluate(() => [...document.querySelectorAll('#dataBtns button')]
    .find(x => x.textContent.includes('Load now')).click());
  await sleep(500);
  await (await page.$('#audioFile')).uploadFile(WAV);
  await sleep(1300);

  const pār = await page.evaluate(() =>
    [...document.querySelectorAll('#wordsArea .enw')].find(e => e.firstChild.textContent === 'pār,')
      .querySelector('.time').textContent);
  ck('"pār" starts part way through અપરંપાર (2.80s), at ' + pār, parseFloat(pār) > 3.2 && parseFloat(pār) < 4.5);
  const pārAt = parseFloat(pār);

  // play from `from` until the clock passes `until`, then read what is lit
  const playThrough = async (from, until, read) => {
    await page.evaluate(x => { const p = document.getElementById('player'); p.currentTime = x; p.play(); }, from);
    for (let i = 0; i < 60; i++) {
      await sleep(60);
      if (await page.evaluate(u => document.getElementById('player').currentTime >= u, until)) break;
    }
    await sleep(120);                      // a frame or two to show it
    const got = await page.evaluate(read);
    await page.evaluate(() => document.getElementById('player').pause());
    return got;
  };

  console.log('\nthe stamping page');
  const pageLit = () => [...document.querySelectorAll('#wordsArea .enw.active')].map(e => e.firstChild.textContent);
  let lit = await playThrough(3.3, 3.45, pageLit);
  ck('"aparam" lights with અપરંપાર (' + lit.join(',') + ')', lit.join(',') === 'aparam');
  lit = await playThrough(pārAt - 0.35, pārAt + 0.15, pageLit);
  ck('playing on, "pār" lights part way through it (' + lit.join(',') + ')', lit.join(',') === 'pār,');
  lit = await playThrough(5.9, 6.05, pageLit);
  ck('one English word at a time — the couplet\'s second line (' + lit.join(',') + ')',
     lit.join(',') === 'prabhu');

  console.log('\nthe full preview');
  await page.evaluate(() => document.getElementById('previewBtn').click());
  await sleep(400);
  const prevLit = () => [...document.querySelectorAll('#previewTextEn .pw.on')].map(e => e.textContent);
  lit = await playThrough(3.3, 3.45, prevLit);
  ck('"aparam" lights with અપરંપાર (' + lit.join(',') + ')', lit.join(',') === 'aparam');
  lit = await playThrough(pārAt - 0.35, pārAt + 0.15, prevLit);
  ck('playing on, "pār" lights part way through it (' + lit.join(',') + ')', lit.join(',') === 'pār,');
  lit = await playThrough(5.9, 6.05, prevLit);
  ck('in the couplet, only the line being sung lights (' + lit.join(',') + ')', lit.join(',') === 'prabhu');
  await page.evaluate(() => document.getElementById('previewClose').click());
  await sleep(300);

  console.log('\nthe video');
  await page.evaluate(() => document.getElementById('videoBtn').click());
  await sleep(1400);
  // the English lights in a colour nothing else uses, so the lit English
  // words can be counted, and found, by it
  await page.evaluate(() => {
    const set = (id, v) => { const e = document.getElementById(id); if (!e) return;
      if (e.type === 'checkbox') e.checked = v; else e.value = v;
      e.dispatchEvent(new Event('input', { bubbles: true }));
      e.dispatchEvent(new Event('change', { bubbles: true })); };
    set('vidStyle', 'text'); set('vidMotion', 'scroll'); set('vidNextLine', true);
    set('vidEnglish', true); set('vidEnMatch', false); set('vidEnSameColor', false);
    set('vidActiveColor', '#ff0000'); set('vidEnActiveColor', '#00ff00');
    set('vidGlow', 0); set('vidEnGlow', 0);
  });
  await sleep(600);
  // bands of rows holding the English highlight colour: one per lit word's line
  const green = t => page.evaluate(async tt => {
    document.getElementById('player').currentTime = tt;
    await new Promise(r => setTimeout(r, 650));
    const c = document.getElementById('videoCanvas');
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    const rows = new Int32Array(c.height);
    let sx = 0, n = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 1] > 170 && d[i] < 90 && d[i + 2] < 90) {
        const p = i / 4; rows[Math.floor(p / c.width)]++; sx += p % c.width; n++;
      }
    }
    // a band is one line of text: rows of colour with no gap taller than a
    // few rows — the macron of "pār" sits a little above its letters
    const spans = [];
    let y0 = -1, last = -99;
    for (let y = 0; y < c.height; y++) {
      if (rows[y] <= 2) continue;
      if (y - last > 12) { if (y0 >= 0) spans.push([y0, last]); y0 = y; }
      last = y;
    }
    if (y0 >= 0) spans.push([y0, last]);
    return { bands: spans.length, spans, x: n ? Math.round(sx / n) : -1, n };
  }, t);
  const a = await green(3.3), p = await green(pārAt + 0.3);
  ck('within અપરંપાર the light moves from "aparam" to "pār" (x ' + a.x + ' -> ' + p.x +
     ', ' + a.bands + ' and ' + p.bands + ' lit)',
     a.bands === 1 && p.bands === 1 && p.x > a.x + 40);
  const two = await green(6.2);
  ck('in the couplet, only the line being sung lights an English word (' + two.bands + ' lit)',
     two.bands === 1);
  const next = await green(9.6);
  ck('the lines already sung, still on screen above, light nothing (' + next.bands + ' lit)',
     next.bands === 1);

  ck('no page errors' + (errs.length ? ': ' + errs[0] : ''), errs.length === 0);
  console.log(`\n${pass} passed, ${fail} failed\n`);
  await Promise.race([b.close().catch(() => {}), sleep(5000)]);
  try { const pr = b.process(); if (pr) pr.kill('SIGKILL'); } catch (e) {}
  fs.rmSync(TMP, { recursive: true, force: true });
  // exitCode, not exit(): console.log to a pipe is async, and exiting
  // outright can drop the summary line run-all.js reads
  process.exitCode = fail ? 1 : 0;
})();
