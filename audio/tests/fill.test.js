/*
 * The fill style: the line arrives in one colour and the other creeps through
 * it as the words are sung.
 *   cd audio/tests && node fill.test.js
 *
 * One line, five widely spaced stamps, and two colours nothing else uses — so
 * counting pixels measures the fill and nothing but the fill. (The export
 * suite's fixture has several lines on screen at once, which mixes them.)
 */
const puppeteer = require('puppeteer-core');
const path = require('path');
const fs = require('fs');
const os = require('os');

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const HTML = 'file://' + path.resolve(__dirname, '..', 'stamper.html');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'stamper-fill-'));
const WAV = path.join(TMP, 'tone.wav');
(function () {
  const sr = 8000, n = sr * 22, d = Buffer.alloc(n * 2);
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

const LINE = 'જય દિવ્ય મૂર્તિ ઘનશ્યામ તમને';
const P = { app: 'word-stamper', v: 1, lyrics: LINE, english: 'Jay divya murti Ghanshyam tamane',
  words: LINE.split(' ').map((w, k) => ({ t: w, l: 0, s: 1 + k * 2 })) };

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
  await page.evaluate(() => document.getElementById('videoBtn').click());
  await sleep(1400);

  ck('the style list offers it', await page.evaluate(() =>
    [...document.getElementById('vidStyle').options].some(o => o.value === 'fill')));
  ck('Highlight is in the Lines tab, after how the lyrics move', await page.evaluate(() =>
    document.getElementById('vidPaneLines').contains(document.getElementById('vidStyle')) &&
    !document.getElementById('vidPaneText').contains(document.getElementById('vidStyle'))));

  await page.evaluate(() => {
    const set = (id, v) => { const e = document.getElementById(id); if (!e) return;
      e.value = v; e.dispatchEvent(new Event('input', { bubbles: true }));
      e.dispatchEvent(new Event('change', { bubbles: true })); };
    set('vidStyle', 'fill'); set('vidActiveColor', '#ff0000'); set('vidBaseColor', '#0000ff');
    const en = document.getElementById('vidEnglish');
    if (en && en.checked) { en.checked = false; en.dispatchEvent(new Event('change', { bubbles: true })); }
  });
  await sleep(700);

  const at = t => page.evaluate(async tt => {
    document.getElementById('player').currentTime = tt;
    await new Promise(r => setTimeout(r, 480));
    const c = document.getElementById('videoCanvas');
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let red = 0, blue = 0, edge = -1, from = 1e9, lineL = 1e9;
    for (let i = 0; i < d.length; i += 4) {
      const x = (i / 4) % c.width;
      if (d[i] > 150 && d[i + 1] < 90 && d[i + 2] < 90) {
        red++; if (x > edge) edge = x; if (x < from) from = x;
        if (x < lineL) lineL = x;
      } else if (d[i + 2] > 150 && d[i] < 90 && d[i + 1] < 90) {
        blue++; if (x < lineL) lineL = x;
      }
    }
    return { red, blue, edge, from, lineL };
  }, t);

  console.log('\nthe colour creeping through one line');
  const s0 = await at(0.4), s1 = await at(1.5), s2 = await at(5.5), s3 = await at(9.5);
  console.log('       ' + [s0, s1, s2, s3]
    .map(s => `red=${s.red} blue=${s.blue} edge=${s.edge}`).join('\n       '));
  ck('before the first word, the line is not up yet', s0.red === 0 && s0.blue === 0);
  ck('it arrives in the base colour (' + s1.blue + ' base px)', s1.blue > 1000);
  ck('the second colour spreads as the words are sung (' +
     s1.red + ' -> ' + s2.red + ' -> ' + s3.red + ')', s2.red > s1.red && s3.red > s2.red);
  ck('its edge travels along the line (' + s1.edge + ' -> ' + s2.edge + ' -> ' + s3.edge + 'px)',
     s2.edge > s1.edge + 50 && s3.edge > s2.edge + 50);
  ck('by the last word the line has filled (' + s3.blue + ' base px left)', s3.blue < 200);

  // The leading edge is a band, not a blade: sample a strip of the row and
  // count how many columns hold a blend of the two colours rather than one or
  // the other. A hard cut gives almost none.
  const softness = await page.evaluate(async () => {
    document.getElementById('player').currentTime = 5.5;
    await new Promise(r => setTimeout(r, 480));
    const c = document.getElementById('videoCanvas');
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let blend = 0, pure = 0;
    for (let x = 0; x < c.width; x++) {
      let sawBlend = false, sawPure = false;
      for (let y = 0; y < c.height; y += 2) {
        const i = (y * c.width + x) * 4;
        const r = d[i], g = d[i + 1], b = d[i + 2];
        if (r + g + b < 60) continue;                 // background
        if (r > 150 && b < 90) sawPure = true;        // all the way red
        else if (b > 150 && r < 90) sawPure = true;   // all the way blue
        else if (r > 40 && b > 40) sawBlend = true;   // part way between
      }
      if (sawBlend) blend++; else if (sawPure) pure++;
    }
    return { blend, pure };
  });
  ck('the colour arrives over a band rather than a hard cut (' +
     softness.blend + ' blended columns)', softness.blend > 10);

  // it creeps rather than stepping: the edge moves while a single word is held
  const a = await at(5.2), c2 = await at(6.4);
  ck('and it moves between one word and the next (' + a.edge + ' -> ' + c2.edge + 'px)',
     c2.edge > a.edge && c2.edge - a.edge < 450);

  // What tells the fill apart from the other two is WHERE the colour starts.
  // Filling runs from the beginning of the line; the others colour only the
  // word being sung, which at this moment is the third of five. Counting
  // pixels cannot separate them — a filled box is a solid block, so it has
  // MORE coloured pixels than a half-finished wipe.
  ck('the fill runs from the start of the line (colour from ' + s2.from +
     ', line starts at ' + s2.lineL + ')', s2.from - s2.lineL < 60);

  console.log('\nthe other styles are untouched');
  for (const [style, label] of [['text', 'coloured text'], ['box', 'filled box']]) {
    await page.evaluate(v => { const e = document.getElementById('vidStyle');
      e.value = v; e.dispatchEvent(new Event('change', { bubbles: true })); }, style);
    await sleep(600);
    const s = await at(5.5);
    ck(label + ' colours only the word being sung, part-way along (colour from ' +
       s.from + ', line starts at ' + s.lineL + ')',
       s.red > 0 && s.from - s.lineL > 150);
  }

  await page.evaluate(() => { const e = document.getElementById('vidStyle');
    e.value = 'fill'; e.dispatchEvent(new Event('change', { bubbles: true })); });
  await sleep(500);
  await page.reload(); await sleep(1500);
  ck('the choice is saved with the project', await page.evaluate(() =>
    document.getElementById('vidStyle').value === 'fill'));

  ck('no page errors' + (errs.length ? ': ' + errs[0] : ''), errs.length === 0);
  console.log(`\n${pass} passed, ${fail} failed\n`);
  await Promise.race([b.close().catch(() => {}), sleep(5000)]);
  try { const pr = b.process(); if (pr) pr.kill('SIGKILL'); } catch (e) {}
  fs.rmSync(TMP, { recursive: true, force: true });
  // exitCode, not exit(): console.log to a pipe is async, and exiting
  // outright can drop the summary line run-all.js reads
  process.exitCode = fail ? 1 : 0;
})();
