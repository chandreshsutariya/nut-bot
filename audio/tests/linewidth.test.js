/*
 * v7.1: each line's own width, dragged on the preview by the handle at its
 * side (double-click: back to 90%), saved with the project; a tap does not
 * switch Position to Custom; and the title's own settings — an old project's
 * title is set from its lyrics' settings, and changing the title's colour
 * leaves the lyrics' alone.
 *   cd audio/tests && node linewidth.test.js
 */
const puppeteer = require('puppeteer-core');
const path = require('path');
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const HTML = 'file://' + path.resolve(__dirname, '..', 'stamper.html');
let pass = 0, fail = 0;
const ck = (n, o) => { console.log((o ? '  PASS ' : '  FAIL ') + n); o ? pass++ : fail++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const LONG = 'આ ઘણી લાંબી લીટી છે જેમાં ઘણા બધા શબ્દો છે અને તે વીંટળાય';
const proj = (extra, start) => Object.assign({ app: 'word-stamper', v: 1, lyrics: LONG + '\nબીજી લીટી',
  words: [LONG, 'બીજી લીટી'].flatMap((t, l) => t.split(' ').map((w, k) => ({ t: w, l, s: start + l * 5 + k * 0.3 }))) }, extra);

(async () => {
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', defaultViewport: { width: 1400, height: 900 } });
  const page = await b.newPage(); const errs = [];
  page.on('pageerror', e => errs.push(e.message)); page.on('dialog', d => d.accept());
  const load = async p => {
    await page.evaluate(x => {
      const v = document.getElementById('videoModal');
      if (v.classList.contains('show')) document.getElementById('videoClose').click();
      document.getElementById('menuBtn').click(); document.getElementById('pasteDataBtn').click();
      document.getElementById('dataText').value = JSON.stringify(x);
      [...document.querySelectorAll('#dataBtns button')].find(e => e.textContent.includes('Load now')).click();
    }, p);
    await sleep(600);
    await page.evaluate(() => document.getElementById('videoBtn').click()); await sleep(1200);
  };
  const saved = () => page.evaluate(() => {
    const k = Object.keys(localStorage).find(k => /stamp/i.test(k));
    return JSON.parse(localStorage.getItem(k));
  });
  const box = u => page.evaluate(u => (window.__vidDebug.boxes || []).find(x => x.u === u), u);
  const red = () => page.evaluate(() => {
    const c = document.getElementById('videoCanvas'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 180 && d[i + 1] < 60 && d[i + 2] < 60) n++; return n;
  });

  try {
    await page.goto(HTML); await page.evaluate(() => localStorage.clear());
    await page.goto(HTML); await sleep(700);

    console.log('\na line\'s own width');
    await load(proj({ video: { motion: 'cut', style: 'text' } }, 0));
    const wide = await box(0);
    await load(proj({ widths: { 0: 30 }, video: { motion: 'cut', style: 'text' } }, 0));
    const narrow = await box(0);
    ck('at 30% the line wraps onto more rows (' + (wide.bottom - wide.top) + ' → ' + (narrow.bottom - narrow.top) + ' px)',
      narrow.bottom - narrow.top > wide.bottom - wide.top);
    ck('saved with the project', JSON.stringify((await saved()).widths) === '{"0":30}');

    console.log('\ndragged on the preview');
    await load(proj({ video: { motion: 'cut', style: 'text' } }, 0));
    const g = await page.evaluate(() => {
      const c = document.getElementById('videoCanvas'), r = c.getBoundingClientRect();
      const b = window.__vidDebug.boxes.find(x => x.u === 1), k = c.width / r.width;
      return { y: r.top + (b.top + b.bottom) / 2 / k, edge: r.left + c.width * 0.95 / k, half: r.left + c.width * 0.75 / k,
               mid: r.left + r.width / 2 };
    });
    await page.mouse.move(g.edge, g.y); await sleep(150);
    ck('the cursor says the handle can be dragged', await page.evaluate(() => document.getElementById('videoCanvas').style.cursor) === 'ew-resize');
    await page.mouse.down(); await page.mouse.move(g.half, g.y, { steps: 6 }); await page.mouse.up(); await sleep(300);
    ck('dragged to the middle of its half: 50%', (await saved()).widths['1'] === 50);
    ck('the text did not move', await page.evaluate(() => document.getElementById('vidPos').value === 'center' &&
      +document.getElementById('vidPosX').value === 0));
    await page.mouse.click(g.half, g.y, { clickCount: 2 }); await sleep(300);
    ck('double-click: back to 90%', !(await saved()).widths['1']);
    await page.mouse.click(g.mid, g.y + 300); await sleep(200);
    ck('a tap leaves Position on screen as it was', await page.evaluate(() => document.getElementById('vidPos').value) === 'center');

    console.log('\nthe title\'s own settings');
    await load(proj({ video: { motion: 'cut', title: 'શીર્ષક', active: '#ff0000', size: 120 } }, 5));
    const t = await page.evaluate(() => ['vidTitleColor', 'vidTitleSize', 'vidTitlePos'].map(i => document.getElementById(i).value).join(','));
    ck('an older project\'s title is set from its lyrics\' settings (' + t + ')', t === '#ff0000,132,center');
    ck('…and drawn in that colour', (await red()) > 1000);
    await page.evaluate(() => { const e = document.getElementById('vidTitleColor'); e.value = '#00ff00';
      e.dispatchEvent(new Event('input', { bubbles: true })); });
    await sleep(500);
    ck('its own colour changes the title alone', (await red()) === 0 &&
      await page.evaluate(() => document.getElementById('vidActiveColor').value) === '#ff0000');
    ck('and is saved', (await saved()).video.titleColor === '#00ff00');

    ck('no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''), !errs.length);
  } catch (e) { ck('ran: ' + e.message, false); }
  await b.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
