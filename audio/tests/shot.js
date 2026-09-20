/*
 * Screenshots stamper.html with a real project loaded, in both themes.
 *   cd audio/tests && node shot.js [tag] [outDir]
 * Not a test — a look-at-it tool for design work. Writes <tag>_light.png,
 * <tag>_dark.png and <tag>_panel.png (the video export panel).
 */
const puppeteer = require('puppeteer-core');
const path = require('path');
const fs = require('fs');
const os = require('os');

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
// PAGE=word-stamper.html to shoot the shared build instead
const HTML = 'file://' + path.resolve(__dirname, '..', process.env.PAGE || 'stamper.html');
const TAG = process.argv[2] || 'now';
const OUT = process.argv[3] ||
  (process.env.CLAUDE_JOB_DIR ? path.join(process.env.CLAUDE_JOB_DIR, 'tmp') : os.tmpdir());

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'stamper-shot-'));
const WAV = path.join(TMP, 'tone.wav');
(function () {
  const sr = 8000, n = sr * 12, d = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) d.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 440 * i / sr) * 7000 * (0.4 + 0.6 * Math.abs(Math.sin(i / 6000)))), i * 2);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + d.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(sr, 24);
  h.writeUInt32LE(sr * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(d.length, 40);
  fs.writeFileSync(WAV, Buffer.concat([h, d]));
})();

const L = ['રમી રહી મૂર્તિ માં તમારી', 'પ્રિતમ સુખે કર કરી સુખ વારી',
           'અતિ મ રમાળી રસિલું', 'સર્વાંગ સુખાડી મૂર્તિ નિ'];
const EN = ['rami rahi murti ma tamari', 'pritam sukhe kar kari sukh vari',
            'ati ma ramali rasilu', 'sarvang sukhadi murti ni'];
const P = { app: 'word-stamper', v: 1, lyrics: L.join('\n'), english: EN.join('\n'),
  words: L.flatMap((t, l) => t.split(' ').map((w, k) => ({ t: w, l, s: 0.15 + l * 0.65 + k * 0.12 }))) };

const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new',
    args: ['--autoplay-policy=no-user-gesture-required'],
    defaultViewport: { width: 1512, height: 900, deviceScaleFactor: 2 } });
  const page = await b.newPage();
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
  await sleep(350);
  await (await page.$('#audioFile')).uploadFile(WAV);
  await sleep(1600);
  await page.evaluate(() => { document.getElementById('player').currentTime = 1.4; });
  await sleep(700);
  for (const th of ['light', 'dark']) {
    await page.evaluate(t => { const s = document.getElementById('themeSel');
      s.value = t; s.dispatchEvent(new Event('change', { bubbles: true })); }, th);
    await sleep(500);
    await page.screenshot({ path: path.join(OUT, `${TAG}_${th}.png`) });
  }
  await page.evaluate(() => { const s = document.getElementById('themeSel');
    s.value = 'light'; s.dispatchEvent(new Event('change', { bubbles: true })); });
  await page.evaluate(() => document.getElementById('videoBtn').click());
  await sleep(900);
  await page.screenshot({ path: path.join(OUT, `${TAG}_panel.png`) });
  await b.close();
  console.log('shots in ' + OUT + ': ' + TAG);
})();
