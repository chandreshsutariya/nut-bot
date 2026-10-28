/*
 * The glow in the video: up to 100 (it stopped at 40), a spread — how solid
 * it stays before it fades, 0 as before — and a colour of its own when "Glow
 * in the active colour" is off (the colour picker shows only then). Measured
 * on the preview frame: the glow's pixels around a lit word.
 *   cd audio/tests && node glow.test.js
 */
const puppeteer = require('puppeteer-core');
const path = require('path'); const fs = require('fs'); const os = require('os');
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const HTML = 'file://' + path.resolve(__dirname, '..', 'stamper.html');
let pass = 0, fail = 0;
const ck = (n, o) => { console.log((o ? '  PASS ' : '  FAIL ') + n); o ? pass++ : fail++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const WAV = path.join(os.tmpdir(), 'glow-tone.wav');
{ const sr = 8000, n = sr * 6, d = Buffer.alloc(n * 2); const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + d.length, 4); h.write('WAVE', 8); h.write('fmt ', 12); h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(sr, 24); h.writeUInt32LE(sr * 2, 28); h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(d.length, 40); fs.writeFileSync(WAV, Buffer.concat([h, d])); }
const L = ['આ પહેલી લીટી', 'બીજી લીટી અહીં'];
const P = { app: 'word-stamper', v: 1, lyrics: L.join('\n'),
  words: L.flatMap((t, l) => t.split(' ').map((w, k) => ({ t: w, l, s: 0.5 + l * 2.5 + k * 0.7 }))) };

(async () => {
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', defaultViewport: { width: 1400, height: 900 } });
  const page = await b.newPage(); const errs = [];
  page.on('pageerror', e => errs.push(e.message)); page.on('dialog', d => d.accept());
  const setv = (id, v) => page.evaluate((i, val) => { const e = document.getElementById(i);
    if (e.type === 'checkbox') e.checked = val; else e.value = val;
    e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }, id, v);
  // the glow around the lit word: pixels with colour in them, outside the
  // letters themselves — as many of them, and how strongly, as there are
  const glow = (r, g, bl) => page.evaluate((r, g, bl) => {
    const c = document.getElementById('videoCanvas');
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let n = 0, sum = 0, hue = 0;
    for (let i = 0; i < d.length; i += 8) {
      const R = d[i], G = d[i + 1], B = d[i + 2];
      const tint = r * R + g * G + bl * B - (R + G + B) * (r + g + bl) / 3;
      if (R + G + B > 30 && R + G + B < 600 && tint > 8) { n++; sum += tint; }
    }
    return { n, sum: Math.round(sum) };
  }, r, g, bl);

  try {
    await page.goto(HTML); await page.evaluate(() => localStorage.clear());
    await page.goto(HTML); await sleep(700);
    await (await page.$('#audioFile')).uploadFile(WAV); await sleep(900);
    await page.evaluate(() => document.getElementById('menuBtn').click());
    await page.evaluate(() => document.getElementById('pasteDataBtn').click());
    await page.evaluate(x => { document.getElementById('dataText').value = JSON.stringify(x); }, P);
    await page.evaluate(() => [...document.querySelectorAll('#dataBtns button')].find(x => x.textContent.includes('Load now')).click());
    await sleep(700);
    await page.evaluate(() => document.getElementById('videoBtn').click()); await sleep(1200);
    await setv('vidStyle', 'text'); await setv('vidMotion', 'cut');
    await page.evaluate(() => { document.getElementById('player').currentTime = 1.3; }); await sleep(900);

    console.log('\nthe controls');
    const ui = await page.evaluate(() => ({ max: [+document.getElementById('vidGlow').max, +document.getElementById('vidEnGlow').max,
      +document.getElementById('vidOtherGlow').max], spread: document.getElementById('vidGlowSpread').value,
      same: document.getElementById('vidGlowSame').checked,
      row: getComputedStyle(document.getElementById('vidGlowColorRow')).display }));
    ck('every glow goes up to 100 (' + ui.max.join(', ') + ')', ui.max.every(m => m === 100));
    ck('the spread starts at 0, the glow in the active colour, no colour picker', ui.spread === '0' && ui.same && ui.row === 'none');
    await setv('vidGlowSame', false); await sleep(200);
    ck('turned off, the glow\'s own colour shows', await page.evaluate(() => getComputedStyle(document.getElementById('vidGlowColorRow')).display !== 'none'));
    await setv('vidGlowSame', true); await sleep(200);

    console.log('\nthe glow, measured on the frame (green: the active colour)');
    const at = async (g, sp) => { await setv('vidGlow', g); await setv('vidGlowSpread', sp); await sleep(700); return glow(0, 1, 0); };
    const none = await at(0, 0), g14 = await at(14, 0), g40 = await at(40, 0), g100 = await at(100, 0);
    ck('more glow, more of it: 0 → 14 → 40 → 100 (' + [none.sum, g14.sum, g40.sum, g100.sum].join(' → ') + ')',
      none.sum < g14.sum && g14.sum < g40.sum && g40.sum < g100.sum);
    const s0 = await at(30, 0), s50 = await at(30, 50), s100 = await at(30, 100);
    ck('the spread makes it fuller: 0% → 50% → 100% (' + [s0.sum, s50.sum, s100.sum].join(' → ') + ')',
      s0.sum < s50.sum && s50.sum < s100.sum);
    const back = await at(30, 0);
    ck('and back at 0 it is exactly as it was', back.sum === s0.sum && back.n === s0.n);

    console.log('\nits own colour');
    await setv('vidGlowSpread', 40); await setv('vidGlow', 40);
    await setv('vidGlowSame', false); await setv('vidGlowColor', '#ff0000'); await sleep(700);
    const red = await glow(1, 0, 0), greenNow = await glow(0, 1, 0);
    await setv('vidGlowSame', true); await sleep(700);
    const redBefore = await glow(1, 0, 0), greenBefore = await glow(0, 1, 0);
    ck('a red glow colours the glow red (red ' + redBefore.sum + ' → ' + red.sum + ', green ' + greenBefore.sum + ' → ' + greenNow.sum + ')',
      red.sum > redBefore.sum * 3 && greenNow.sum < greenBefore.sum);
    for (const style of ['box', 'fill']) {
      await setv('vidStyle', style); await setv('vidGlowSame', false); await sleep(700);
      const r1 = await glow(1, 0, 0);
      await setv('vidGlowSame', true); await sleep(700);
      const r0 = await glow(1, 0, 0);
      ck('in the "' + style + '" highlight too (red ' + r0.sum + ' → ' + r1.sum + ')', r1.sum > r0.sum * 2);
    }
  } catch (e) {
    ck('no errors: ' + e.message, false);
  }
  ck('no page errors' + (errs.length ? ': ' + errs[0] : ''), errs.length === 0);
  await Promise.race([b.close().catch(() => {}), sleep(5000)]);
  fs.rmSync(WAV, { force: true });
  console.log(`\n${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
})();
