/*
 * Light / dark theme regression for stamper.html.
 *   cd audio/tests && node theme.test.js
 *
 * Checks that the chrome really changes, that text stays legible in both
 * themes (measured contrast, not eyeballed), and — importantly — that the
 * theme does NOT leak into the exported video, which must look the same
 * whichever theme the editor happens to be in.
 */
const puppeteer = require('puppeteer-core');
const path = require('path');
const fs = require('fs');
const os = require('os');

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const HTML = 'file://' + path.resolve(__dirname, '..', 'stamper.html');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'stamper-theme-'));
const WAV = path.join(TMP, 'tone.wav');
(function () {
  const sr = 8000, n = sr * 3, d = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) d.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 440 * i / sr) * 8000), i * 2);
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

const LINES = ['aaa bbb', 'ccc ddd', 'eee fff'];
const PROJECT = {
  app: 'word-stamper', v: 1, lyrics: LINES.join('\n'),
  english: LINES.map((_, i) => 'en' + (i + 1)).join('\n'),
  words: LINES.flatMap((t, l) => t.split(' ').map((w, k) => ({ t: w, l, s: 0.3 + l * 0.8 + k * 0.3 })))
};

// WCAG relative luminance + contrast, run inside the page against real
// computed styles so it reflects what a person would actually see
const CONTRAST_FN = `
  window.__lum = css => {
    const m = css.match(/[\\d.]+/g) || [0,0,0];
    const [r,g,b] = m.slice(0,3).map(v => {
      v = parseFloat(v)/255;
      return v <= 0.03928 ? v/12.92 : Math.pow((v+0.055)/1.055, 2.4);
    });
    return 0.2126*r + 0.7152*g + 0.0722*b;
  };
  window.__onColour = el => {
    // walk up for the first non-transparent background
    let n = el;
    while (n && n !== document.documentElement) {
      const bg = getComputedStyle(n).backgroundColor;
      if (bg && !/rgba\\(0, 0, 0, 0\\)|transparent/.test(bg)) return bg;
      n = n.parentElement;
    }
    return getComputedStyle(document.body).backgroundColor;
  };
  window.__contrast = sel => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const fg = window.__lum(getComputedStyle(el).color);
    const bg = window.__lum(window.__onColour(el));
    const hi = Math.max(fg,bg), lo = Math.min(fg,bg);
    return Math.round(((hi+0.05)/(lo+0.05)) * 100) / 100;
  };
`;

async function boot(page) {
  await page.goto(HTML);
  await page.evaluate(() => localStorage.clear());
  await page.evaluate(() => new Promise(r => {
    const q = indexedDB.deleteDatabase('stamper-db');
    q.onsuccess = q.onerror = q.onblocked = () => r();
  }));
  await page.goto(HTML);
  await page.click('#menuBtn');
  await page.click('#pasteDataBtn');
  await page.evaluate(p => { document.getElementById('dataText').value = JSON.stringify(p); }, PROJECT);
  await page.evaluate(() => {
    [...document.querySelectorAll('#dataBtns button')].find(b => b.textContent.includes('Load now')).click();
  });
  await sleep(250);
  await (await page.$('#audioFile')).uploadFile(WAV);
  await sleep(600);
  await page.evaluate(CONTRAST_FN);
}

const setTheme = (page, v) => page.evaluate(t => {
  const s = document.getElementById('themeSel');
  s.value = t; s.dispatchEvent(new Event('change', { bubbles: true }));
}, v).then(() => sleep(300));

// average luminance of a canvas, to tell a dark chrome from a light one
const canvasLum = (page, id) => page.evaluate(i => {
  const c = document.getElementById(i);
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let sum = 0, n = 0;
  for (let k = 0; k < d.length; k += 64) { sum += (d[k] + d[k + 1] + d[k + 2]) / 3; n++; }
  return n ? sum / n : -1;
}, id);


// the timeline is open by default, so ensure rather than toggle
const ensureTimeline = async page => {
  const open = await page.evaluate(() =>
    document.getElementById('timelinePanel').classList.contains('show'));
  if (!open) await page.evaluate(() => document.getElementById('timelineBtn').click());
  await new Promise(r => setTimeout(r, 900));
};

(async () => {
  const browser = await puppeteer.launch({
    executablePath: CHROME, headless: 'new',
    args: ['--autoplay-policy=no-user-gesture-required'],
    defaultViewport: { width: 1400, height: 900 }
  });
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push(e.message));
  page.on('dialog', d => d.accept());
  await boot(page);

  console.log('\ndefault');
  // a first-time visitor, before any preference has been stored
  const fresh = await page.evaluate(() => ({
    stored: localStorage.getItem('word-stamper-theme'),
    attr: document.documentElement.getAttribute('data-theme'),
    picker: document.getElementById('themeSel').value,
    bg: getComputedStyle(document.body).backgroundColor
  }));
  ck('a fresh visitor gets light (' + fresh.bg + ')',
     fresh.attr === 'light' && fresh.picker === 'light' &&
     (await page.evaluate(b => window.__lum(b), fresh.bg)) > 0.6);
  // and the stylesheet itself falls back to light, so there is no dark flash
  // in the moment before the script runs
  const preScript = await page.evaluate(() => {
    const probe = document.createElement('div');
    probe.style.cssText = 'position:fixed;left:-9999px;background:var(--bg);';
    document.documentElement.removeAttribute('data-theme');
    document.body.appendChild(probe);
    const c = getComputedStyle(probe).backgroundColor;
    probe.remove();
    document.documentElement.setAttribute('data-theme', 'light');
    return c;
  });
  ck('with no data-theme the stylesheet is already light (' + preScript + ')',
     (await page.evaluate(b => window.__lum(b), preScript)) > 0.6);

  console.log('\nswitching');
  await setTheme(page, 'dark');
  const darkBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const darkLum = await page.evaluate(b => window.__lum(b), darkBg);
  ck('dark theme has a dark ground (' + darkBg + ')', darkLum < 0.1);

  await setTheme(page, 'light');
  const lightBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const lightLum = await page.evaluate(b => window.__lum(b), lightBg);
  ck('light theme has a light ground (' + lightBg + ')', lightLum > 0.6);
  ck('the root records the choice',
     await page.evaluate(() => document.documentElement.getAttribute('data-theme')) === 'light');

  await page.reload(); await sleep(700);
  await page.evaluate(CONTRAST_FN);
  ck('the choice survives a reload',
     await page.evaluate(() => document.documentElement.getAttribute('data-theme')) === 'light');

  console.log('\nlegibility in light');
  const targets = [
    ['#lyrics', 4.5], ['#sidebar h2', 3], ['.hint', 4.5],
    ['#stampBtn', 3], ['#loadWordsBtn', 3], ['#clock', 3]
  ];
  for (const [sel, min] of targets) {
    const c = await page.evaluate(s => window.__contrast(s), sel);
    ck(`${sel} contrast ${c} (needs ${min})`, c !== null && c >= min);
  }
  // faded text is still text: the shortcut hint inside STAMP is 13.5px body
  // copy at reduced opacity, which __contrast can't see through
  for (const t of ['light', 'dark']) {
    await setTheme(page, t); await sleep(250);
    await page.evaluate(CONTRAST_FN);
    const k = await page.evaluate(() => {
      const btn = document.getElementById('stampBtn'), cs = getComputedStyle(btn);
      const el = btn.querySelector('.k');
      if (!el) return null;
      const a = parseFloat(getComputedStyle(el).opacity);
      const n = c => (c.match(/[\d.]+/g) || [0, 0, 0]).slice(0, 3).map(Number);
      const f = n(cs.color), b = n(cs.backgroundColor);
      const mix = 'rgb(' + f.map((v, i) => Math.round(v * a + b[i] * (1 - a))).join(',') + ')';
      const L1 = Math.max(window.__lum(mix), window.__lum(cs.backgroundColor));
      const L2 = Math.min(window.__lum(mix), window.__lum(cs.backgroundColor));
      return +((L1 + 0.05) / (L2 + 0.05)).toFixed(2);
    });
    ck(`${t}: the STAMP key hint reads at its own opacity (${k})`, k !== null && k >= 4.5);
  }
  await setTheme(page, 'light'); await sleep(250);
  await page.evaluate(CONTRAST_FN);

  console.log('\nnative widgets and control edges');
  for (const t of ['dark', 'light']) {
    await setTheme(page, t);
    const cs = await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme);
    ck(`${t}: color-scheme is declared, so the audio player and scrollbars follow (${cs})`, cs === t);
    // WCAG 1.4.11 wants 3:1 for the edge of a control you can interact with
    const edge = await page.evaluate(() => {
      const side = getComputedStyle(document.getElementById('sidebar')).backgroundColor;
      const inp = getComputedStyle(document.getElementById('lyrics'));
      const f = window.__lum(inp.borderTopColor), b = window.__lum(side);
      const hi = Math.max(f, b), lo = Math.min(f, b);
      return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
    });
    ck(`${t}: the text box edge is visible (${edge}, needs 3)`, edge >= 3);
  }
  await setTheme(page, 'light');

  console.log('\ntimeline follows the theme');
  await ensureTimeline(page);
  const rulerLight = await canvasLum(page, 'tlRuler');
  const waveLight = await canvasLum(page, 'tlWave');
  await setTheme(page, 'dark'); await sleep(600);
  const rulerDark = await canvasLum(page, 'tlRuler');
  const waveDark = await canvasLum(page, 'tlWave');
  ck(`the ruler repaints for the theme (light ${rulerLight.toFixed(0)} vs dark ${rulerDark.toFixed(0)})`,
     rulerLight > rulerDark + 40);
  ck(`the waveform repaints too (light ${waveLight.toFixed(0)} vs dark ${waveDark.toFixed(0)})`,
     waveLight > waveDark + 40);
  const grip = await page.evaluate(() =>
    getComputedStyle(document.querySelector('.tl-grip')).backgroundImage);
  ck('the block grips stay light against the purple block', /255, 255, 255/.test(grip));

  console.log('\nthe exported video ignores the theme');
  await page.evaluate(() => document.getElementById('tlClose').click());
  await page.click('#menuBtn'); await sleep(200);
  await page.click('#videoBtn'); await sleep(400);
  await page.evaluate(() => { document.getElementById('player').currentTime = 1.15; });
  await sleep(900);
  // the scroll easing is still converging, so two captures are never bit-identical
  // even in one theme. Measure that jitter first, then check switching theme adds
  // nothing beyond it.
  const snap = () => page.evaluate(() => {
    const c = document.getElementById('videoCanvas');
    return Array.from(c.getContext('2d').getImageData(0, 0, c.width, c.height).data);
  });
  const diff = (a, b) => {
    let n = 0;
    for (let i = 0; i < a.length; i += 4) {
      if (Math.abs(a[i] - b[i]) > 8 || Math.abs(a[i + 1] - b[i + 1]) > 8 ||
          Math.abs(a[i + 2] - b[i + 2]) > 8) n++;
    }
    return n / (a.length / 4);
  };
  const a = await snap(); await sleep(900);
  const b = await snap();                       // same theme: pure animation jitter
  await setTheme(page, 'light'); await sleep(900);
  const c = await snap();                       // after switching
  const same = diff(a, b), cross = diff(a, c);
  ck(`switching theme changes the video no more than its own animation does ` +
     `(same-theme ${(same * 100).toFixed(2)}%, cross-theme ${(cross * 100).toFixed(2)}%)`,
     cross <= Math.max(same * 1.5, 0.002));

  ck('no page errors' + (errs.length ? ': ' + errs[0] : ''), errs.length === 0);

  console.log(`\n${pass} passed, ${fail} failed\n`);
  await Promise.race([browser.close().catch(() => {}), sleep(5000)]);
  try { const p = browser.process(); if (p) p.kill('SIGKILL'); } catch (e) {}
  fs.rmSync(TMP, { recursive: true, force: true });
  // exitCode, not exit(): console.log to a pipe is async, and exiting
  // outright can drop the summary line run-all.js reads
  process.exitCode = fail ? 1 : 0;
})();
