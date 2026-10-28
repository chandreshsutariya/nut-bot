/*
 * Line blocks on the timeline never sit on top of each other: a line too
 * short to see when zoomed out grows only as far as the next line; lines
 * whose times do overlap (stamped out of order, or an end set past the next
 * line's start) go on lanes of their own, marked; and a line dragged, or
 * trimmed at either edge, stops at its neighbours — one that overlaps already
 * can be dragged clear, not further in.
 *   cd audio/tests && node tloverlap.test.js
 */
const puppeteer = require('puppeteer-core');
const path = require('path'); const fs = require('fs'); const os = require('os');
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const HTML = 'file://' + path.resolve(__dirname, '..', 'stamper.html');
let pass = 0, fail = 0;
const ck = (n, o) => { console.log((o ? '  PASS ' : '  FAIL ') + n); o ? pass++ : fail++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const WAV = path.join(os.tmpdir(), 'tloverlap-300s.wav');
{ const sr = 8000, n = sr * 300, d = Buffer.alloc(n * 2); const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + d.length, 4); h.write('WAVE', 8); h.write('fmt ', 12); h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(sr, 24); h.writeUInt32LE(sr * 2, 28); h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(d.length, 40); fs.writeFileSync(WAV, Buffer.concat([h, d])); }

// line 1 ends at 33 s, past line 2's 30 s; line 3 is short (line 4 half a second
// after); line 6 is stamped at 55 s, before line 5's 60 s
const L = ['aa bb', 'cc dd', 'ee ff', 'gg', 'hh ii', 'jj kk', 'll mm', 'nn oo'];
const S = [[10, 12], [20, 22], [30, 32], [40.5], [41, 43], [60, 62], [55, 57], [80, 82]];
const P = (ends) => ({ app: 'word-stamper', v: 1, lyrics: L.join('\n'), ends,
  words: L.flatMap((t, l) => t.split(' ').map((w, k) => ({ t: w, l, s: S[l][k] }))) });

(async () => {
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', defaultViewport: { width: 1400, height: 900 } });
  const page = await b.newPage(); const errs = [];
  page.on('pageerror', e => errs.push(e.message)); page.on('dialog', d => d.accept());
  const load = async p => {
    await page.evaluate(() => document.getElementById('menuBtn').click());
    await page.evaluate(() => document.getElementById('pasteDataBtn').click());
    await page.evaluate(x => { document.getElementById('dataText').value = JSON.stringify(x); }, p);
    await page.evaluate(() => [...document.querySelectorAll('#dataBtns button')].find(x => x.textContent.includes('Load now')).click());
    await sleep(700);
  };
  const blocks = () => page.evaluate(() => [...document.querySelectorAll('#tlBlocks .tl-block')].map(e => {
    const q = e.getBoundingClientRect();
    return { line: +e.dataset.line, l: q.left, r: q.right, t: q.top, bt: q.bottom, overlap: e.classList.contains('overlap') };
  }));
  const onTop = bs => {
    const out = [];
    for (const a of bs) for (const c of bs)
      if (a.line < c.line && a.r > c.l + 0.5 && c.r > a.l + 0.5 && a.bt > c.t + 0.5 && c.bt > a.t + 0.5) out.push(a.line + '&' + c.line);
    return out;
  };
  const data = () => page.evaluate(() => JSON.parse(localStorage.getItem('word-stamper-autosave')));
  const lineStart = (d, l) => Math.min(...d.words.filter(w => w.l === l && w.s != null).map(w => w.s));
  const lineLast = (d, l) => Math.max(...d.words.filter(w => w.l === l && w.s != null).map(w => w.s));
  const drag = async (line, edge, dx) => {
    const at = await page.evaluate((line, edge) => {
      const e = document.querySelector('#tlBlocks .tl-block[data-line="' + line + '"]');
      const g = edge ? e.querySelector('.tl-grip.' + edge) : e;
      const r = g.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    }, line, edge);
    await page.mouse.move(at.x, at.y); await page.mouse.down();
    await page.mouse.move(at.x + dx, at.y, { steps: 10 }); await page.mouse.up();
    await sleep(500);
  };

  try {
    await page.goto(HTML); await page.evaluate(() => localStorage.clear());
    await page.goto(HTML); await sleep(700);
    await (await page.$('#audioFile')).uploadFile(WAV); await sleep(1500);
    await load(P({ 1: 33 }));
    if (!(await page.evaluate(() => document.getElementById('timelinePanel').classList.contains('show')))) await page.click('#timelineBtn');
    await sleep(500);
    await page.click('#tlFit'); await sleep(500);

    console.log('\nzoomed out, with lines that overlap in time');
    let bs = await blocks();
    ck('no block sits on top of another (' + JSON.stringify(onTop(bs)) + ')', onTop(bs).length === 0);
    const b3 = bs.find(x => x.line === 3), b4 = bs.find(x => x.line === 4);
    ck('the short line grows to a sliver, but not into the next line', b3.r <= b4.l + 0.5 && b3.r - b3.l > 1);
    const lanes = new Set(bs.map(x => Math.round(x.t)));
    ck('lines whose times overlap take a lane of their own (' + lanes.size + ' lanes)', lanes.size === 2);
    // line 4 runs to line 5, the next in the lyrics — after line 6 has started: its SRT overlaps too
    ck('and are marked: 1 and 2 (an end set past the next start), 4, 5 and 6 (6 stamped before 5)',
      JSON.stringify(bs.filter(x => x.overlap).map(x => x.line).sort()) === '[1,2,4,5,6]');

    console.log('\nzoomed in');
    for (let i = 0; i < 6; i++) await page.click('#tlZoomIn');
    await sleep(400);
    ck('still none on top of another', onTop(await blocks()).length === 0);
    await page.click('#tlFit'); await sleep(400);

    console.log('\ndragging stops at the neighbours');
    await load(P({}));
    await page.click('#tlFit'); await sleep(400);
    for (let i = 0; i < 3; i++) await page.click('#tlZoomIn');
    await sleep(400);
    await page.evaluate(() => document.querySelector('#tlBlocks .tl-block[data-line="2"]').scrollIntoView({ inline: 'center' }));
    await sleep(300);
    await drag(2, '', 2000);
    let d = await data();
    ck('a line dragged far right stops before the next: its words and its end (' + lineLast(d, 2).toFixed(2) + ' s, end ' +
      (d.ends[2] != null ? (+d.ends[2]).toFixed(2) : '-') + ' s, next at ' + lineStart(d, 3) + ' s)',
      lineLast(d, 2) < lineStart(d, 3) && (d.ends[2] == null || d.ends[2] <= lineStart(d, 3) + 1e-6));
    await page.evaluate(() => document.getElementById('undoBtn').click()); await sleep(400);
    await drag(1, 'r', 2000);
    d = await data();
    ck('its right edge stops at the next line\'s start (' + (+d.ends[1]).toFixed(2) + ' s)', Math.abs(d.ends[1] - lineStart(d, 2)) < 0.01);
    await page.evaluate(() => document.getElementById('undoBtn').click()); await sleep(400);
    await drag(2, 'l', -2000);
    d = await data();
    ck('its left edge stops after the line before it — after its last word (' + lineStart(d, 2).toFixed(2) + ' s > ' +
      lineLast(d, 1) + ' s)', lineStart(d, 2) > lineLast(d, 1) && lineStart(d, 2) < 30);
    ck('and none of the lines dragged overlaps another after all that', onTop(await blocks()).length === 0 &&
      !(await blocks()).filter(x => x.line <= 3).some(x => x.overlap));

    console.log('\nan overlap from before');
    await load(P({ 1: 33 }));
    await page.click('#tlFit'); await sleep(300);
    for (let i = 0; i < 3; i++) await page.click('#tlZoomIn');
    await sleep(300);
    await page.evaluate(() => document.querySelector('#tlBlocks .tl-block[data-line="1"]').scrollIntoView({ inline: 'center' }));
    await sleep(300);
    const before = (await data()).ends[1];
    await drag(1, 'r', 40);
    d = await data();
    ck('dragging further in does nothing (' + before + ' → ' + d.ends[1] + ')', d.ends[1] <= before + 1e-6);
    await drag(1, 'r', -400);
    d = await data();
    ck('dragged clear, it is clear (' + (+d.ends[1]).toFixed(2) + ' s ≤ ' + lineStart(d, 2) + ' s), and no longer marked',
      d.ends[1] <= lineStart(d, 2) + 1e-6 && !(await blocks()).find(x => x.line === 1).overlap);
  } catch (e) {
    ck('no errors: ' + e.message, false);
  }
  ck('no page errors' + (errs.length ? ': ' + errs[0] : ''), errs.length === 0);
  await Promise.race([b.close().catch(() => {}), sleep(5000)]);
  fs.rmSync(WAV, { force: true });
  console.log(`\n${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
})();
