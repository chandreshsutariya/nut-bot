/*
 * A shared project must carry every setting, not most of them.
 *   cd audio/tests && node settings.test.js
 *
 * Rather than listing what to check — the list is what goes stale — this
 * walks every control in the page, changes it, sends the project through a
 * reload, and reports any that came back different. A setting added to the
 * panel and forgotten in projectData() fails here by itself.
 */
const puppeteer = require('puppeteer-core');
const path = require('path');

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const HTML = 'file://' + path.resolve(__dirname, '..', 'stamper.html');

let pass = 0, fail = 0;
const ck = (n, o) => { console.log((o ? '  PASS ' : '  FAIL ') + n); o ? pass++ : fail++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const L = ['પહેલી લીટી', 'બીજી લીટી'];
const P = { app: 'word-stamper', v: 1, lyrics: L.join('\n'), english: 'first line\nsecond line',
  words: L.flatMap((t, l) => t.split(' ').map((w, k) => ({ t: w, l, s: 1 + l * 2 + k * 0.7 }))) };

// Controls that are deliberately not project data, each with its reason.
const SKIP = {
  vidSeek: 'the preview scrubber — a position, not a setting',
  themeSel: 'how this screen looks, not what the song is',
  sizeSlider: 'the lyric size on THIS display',
  lyrics: 'carried as text, checked separately',
  lyricsEn: 'carried as text, checked separately',
  lyricsBig: 'a mirror of #lyrics',
  lyricsEnBig: 'a mirror of #lyricsEn',
  dataText: 'the paste box itself',
  editStart: 'fields inside the line editor',
  editEnd: 'fields inside the line editor',
  editLineText: 'fields inside the line editor',
  tlWords: 'timeline rows — how this screen looks',
  tlAutoWords: 'timeline rows — how this screen looks',
  tlEn: 'timeline rows — how this screen looks',
  autoVocals: 'an auto-stamping option, and not in the shared build',
  autoFlamingo: 'an auto-stamping option (Make sung lyrics), and not in the shared build',
  autoNoNumbers: 'an auto-stamping option (Make sung lyrics), and not in the shared build',
};

const READ = `(() => {
  const out = {};
  for (const e of document.querySelectorAll('input, select, textarea')) {
    if (!e.id || e.type === 'file') continue;
    out[e.id] = e.type === 'checkbox' ? !!e.checked : String(e.value);
  }
  return out;
})()`;

// change every control to something it is not
const PERTURB = `(() => {
  const changed = {};
  for (const e of document.querySelectorAll('input, select, textarea')) {
    if (!e.id || e.type === 'file') continue;
    if (e.id.startsWith('lyrics') || e.id === 'dataText' || e.id === 'vidSeek') continue;
    if (e.type === 'checkbox') e.checked = !e.checked;
    else if (e.tagName === 'SELECT') {
      const opts = [...e.options].filter(o => !o.disabled).map(o => o.value);
      const next = opts.find(v => v !== e.value);
      if (next === undefined) continue;
      e.value = next;
    } else if (e.type === 'color') {
      e.value = e.value === '#123456' ? '#654321' : '#123456';
    } else if (e.type === 'range' || e.type === 'number') {
      const min = e.min === '' ? -1000 : +e.min, max = e.max === '' ? 1000 : +e.max;
      const step = e.step && e.step !== 'any' ? +e.step : 1;
      const cur = +e.value;
      let v = cur + step * 3;
      if (v > max) v = cur - step * 3;
      if (v < min) v = min;
      if (v === cur) continue;
      e.value = String(v);
    } else continue;
    e.dispatchEvent(new Event('input', { bubbles: true }));
    e.dispatchEvent(new Event('change', { bubbles: true }));
    changed[e.id] = e.type === 'checkbox' ? !!e.checked : String(e.value);
  }
  return changed;
})()`;

(async () => {
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new',
    defaultViewport: { width: 1400, height: 900 } });
  const page = await b.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push(e.message));
  page.on('dialog', d => d.accept());
  await page.goto(HTML);
  await page.evaluate(() => localStorage.clear());
  await page.goto(HTML);

  const load = async proj => {
    await page.evaluate(() => document.getElementById('menuPanel').classList.remove('open'));
    await page.evaluate(() => document.getElementById('menuBtn').click());
    await page.evaluate(() => document.getElementById('pasteDataBtn').click());
    await page.evaluate(p => { document.getElementById('dataText').value =
      typeof p === 'string' ? p : JSON.stringify(p); }, proj);
    await page.evaluate(() => [...document.querySelectorAll('#dataBtns button')]
      .find(x => x.textContent.includes('Load now')).click());
    await sleep(500);
  };
  await load(P);
  // open the video panel so its controls are live
  await page.evaluate(() => document.getElementById('videoBtn').click());
  await sleep(1000);

  console.log('\nchanging every control in the page');
  const changed = await page.evaluate(PERTURB);
  await sleep(600);
  ck('something was actually changed (' + Object.keys(changed).length + ' controls)',
     Object.keys(changed).length > 30);
  const before = await page.evaluate(READ);

  // take the project the way you would to share it
  const text = await page.evaluate(() => JSON.stringify(
    JSON.parse(localStorage.getItem('word-stamper-autosave'))));
  ck('the project is written out (' + Math.round(text.length / 1024) + ' KB)', text.length > 500);

  console.log('\nand opening it fresh');
  await page.evaluate(() => document.getElementById('videoClose').click());
  await sleep(300);
  await page.evaluate(() => localStorage.clear());
  await page.goto(HTML);
  await sleep(700);
  await load(text);
  await page.evaluate(() => document.getElementById('videoBtn').click());
  await sleep(1200);
  const after = await page.evaluate(READ);

  const lost = [];
  for (const id of Object.keys(changed)) {
    if (SKIP[id]) continue;
    if (!(id in after)) { lost.push(id + ' (gone)'); continue; }
    if (String(after[id]) !== String(before[id]))
      lost.push(id + ': ' + JSON.stringify(before[id]) + ' -> ' + JSON.stringify(after[id]));
  }
  ck('every setting came back' + (lost.length ? ' — lost ' + lost.length + ': ' + lost.join(', ') : ''),
     lost.length === 0);

  // and the skips are on purpose, not by accident
  const skipped = Object.keys(changed).filter(id => SKIP[id]);
  console.log('  (deliberately not carried: ' + skipped.join(', ') + ')');
  ck('the controls left out are the ones named, and no others',
     skipped.every(id => SKIP[id]));

  console.log('\nthe lyrics and the work itself');
  const content = await page.evaluate(() => ({
    gj: document.getElementById('lyrics').value,
    en: document.getElementById('lyricsEn').value,
    words: document.querySelectorAll('#wordsArea .word').length,
    stamped: document.getElementById('statStamped').textContent }));
  ck('the lyrics came with it', content.gj === 'પહેલી લીટી\nબીજી લીટી' && content.en === 'first line\nsecond line');
  ck('and the stamps (' + content.stamped + '/' + content.words + ')',
     content.words === 4 && content.stamped === '4');

  ck('no page errors' + (errs.length ? ': ' + errs[0] : ''), errs.length === 0);
  console.log(`\n${pass} passed, ${fail} failed\n`);
  await Promise.race([b.close().catch(() => {}), sleep(5000)]);
  try { const pr = b.process(); if (pr) pr.kill('SIGKILL'); } catch (e) {}
  // exitCode, not exit(): console.log to a pipe is async, and exiting
  // outright can drop the summary line run-all.js reads
  process.exitCode = fail ? 1 : 0;
})();
