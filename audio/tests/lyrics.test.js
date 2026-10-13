/*
 * The full-screen lyrics editor: the two columns are read across, line by
 * line, so they must stay level and must say when they disagree.
 *   cd audio/tests && node lyrics.test.js
 */
const puppeteer = require('puppeteer-core');
const path = require('path');

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const HTML = 'file://' + path.resolve(__dirname, '..', 'stamper.html');

let pass = 0, fail = 0;
const ck = (n, o) => { console.log((o ? '  PASS ' : '  FAIL ') + n); o ? pass++ : fail++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const GU = Array.from({ length: 40 }, (_, i) => 'ગુજરાતી લીટી ' + (i + 1)).join('\n');
const EN = Array.from({ length: 40 }, (_, i) => 'english line ' + (i + 1)).join('\n');

(async () => {
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new',
    defaultViewport: { width: 1400, height: 820 } });
  const page = await b.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push(e.message));
  page.on('dialog', d => d.accept());
  await page.goto(HTML);
  await page.evaluate(() => localStorage.clear());
  await page.goto(HTML);

  const type = (id, v) => page.evaluate((i, t) => {
    const e = document.getElementById(i);
    e.value = t; e.dispatchEvent(new Event('input', { bubbles: true }));
  }, id, v);

  await page.evaluate(() => document.getElementById('lyricsFullBtn').click());
  await sleep(400);
  ck('the editor opens', await page.evaluate(() =>
    document.getElementById('lyricsModal').classList.contains('show')));

  await type('lyricsBig', GU);
  await type('lyricsEnBig', EN);
  await sleep(700);

  console.log('\nscrolling');
  const tops = () => page.evaluate(() => ({
    g: Math.round(document.getElementById('lyricsBig').scrollTop),
    e: Math.round(document.getElementById('lyricsEnBig').scrollTop),
    gh: document.getElementById('lyricsBig').scrollHeight,
    eh: document.getElementById('lyricsEnBig').scrollHeight }));
  const at0 = await tops();
  ck('both columns are the same height, so a row is a line on both sides (' +
     at0.gh + ' / ' + at0.eh + ')', at0.gh === at0.eh && at0.gh > 820);

  await page.evaluate(() => { document.getElementById('lyricsBig').scrollTop = 300; });
  await sleep(250);
  let t = await tops();
  ck('scrolling the Gujarati column scrolls the English one (' + t.g + ' / ' + t.e + ')',
     t.g === 300 && t.e === 300);

  await page.evaluate(() => { document.getElementById('lyricsEnBig').scrollTop = 120; });
  await sleep(250);
  t = await tops();
  ck('and the other way round (' + t.g + ' / ' + t.e + ')', t.g === 120 && t.e === 120);

  // a feedback loop would leave them drifting or juddering after a settle
  await sleep(500);
  t = await tops();
  ck('they settle, rather than echoing each other', t.g === 120 && t.e === 120);

  // the real test of "level": a long line must not wrap on one side only
  await type('lyricsBig', 'ગુજરાતી ' + 'લાંબી '.repeat(40) + 'લીટી\n' + GU);
  await sleep(500);
  const rows = await page.evaluate(() => {
    const g = document.getElementById('lyricsBig'), e = document.getElementById('lyricsEnBig');
    return { g: g.scrollHeight, e: e.scrollHeight, wrap: getComputedStyle(g).whiteSpace };
  });
  ck('a very long line does not wrap and knock the columns out of step (' + rows.wrap + ')',
     rows.wrap === 'pre');

  console.log('\nthe line counts');
  const counts = () => page.evaluate(() => ({
    g: document.getElementById('lyricsBigN').textContent,
    e: document.getElementById('lyricsEnBigN').textContent,
    warn: document.getElementById('lyricsEnBigN').classList.contains('mismatch') }));
  await type('lyricsBig', GU);
  await sleep(400);
  let c = await counts();
  ck('both columns are counted (' + c.g + ' | ' + c.e + ')',
     /40 lines/.test(c.g) && /40 lines/.test(c.e) && !c.warn);

  await type('lyricsEnBig', EN.split('\n').slice(0, 38).join('\n'));
  await sleep(400);
  c = await counts();
  ck('a mismatch is called out (' + c.e + ')', /38 lines/.test(c.e) && /40/.test(c.e) && c.warn);

  await type('lyricsEnBig', EN);
  await sleep(400);
  ck('and clears when they match again', !(await counts()).warn);

  console.log('\nline numbers down the middle');
  const nums = await page.evaluate(() => {
    const ds = [...document.querySelectorAll('#lyricsNumsInner div')];
    const g = document.getElementById('lyricsBig').getBoundingClientRect();
    const e = document.getElementById('lyricsEnBig').getBoundingClientRect();
    const n = document.getElementById('lyricsNums').getBoundingClientRect();
    return { count: ds.length, first: ds[0] && ds[0].textContent,
             last: ds[ds.length - 1] && ds[ds.length - 1].textContent,
             between: n.left >= g.right - 2 && n.right <= e.left + 2 };
  });
  ck('one number per line (' + nums.count + ', ' + nums.first + '…' + nums.last + ')',
     nums.count === 40 && nums.first === '1' && nums.last === '40');
  ck('and they sit between the two columns', nums.between);
  await page.evaluate(() => { document.getElementById('lyricsBig').scrollTop = 300; });
  await sleep(300);
  ck('the gutter scrolls with them', await page.evaluate(() =>
    Math.round(document.getElementById('lyricsNumsInner').scrollTop) === 300));
  await page.evaluate(() => { document.getElementById('lyricsBig').scrollTop = 0; });
  await sleep(250);

  console.log('\nundo in the lyrics boxes');
  // The browser cannot undo here — mirroring the text into the other box by
  // assigning .value wipes its native stack — so the text keeps its own.
  const z = async (shift) => {
    await page.keyboard.down('Meta');
    if (shift) await page.keyboard.down('Shift');
    await page.keyboard.press('KeyZ');
    if (shift) await page.keyboard.up('Shift');
    await page.keyboard.up('Meta');
    await sleep(450);
  };
  const vals = () => page.evaluate(() => ({
    gj: document.getElementById('lyricsBig').value,
    gjSide: document.getElementById('lyrics').value,
    en: document.getElementById('lyricsEnBig').value,
  }));
  await type('lyricsBig', 'one\ntwo');
  await sleep(700);
  await page.click('#lyricsBig');
  await page.keyboard.press('End');
  await page.keyboard.type('\nthree');
  await sleep(700);
  await page.keyboard.type('\nfour');
  await sleep(700);
  ck('typing builds up', (await vals()).gj === 'one\ntwo\nthree\nfour');
  await z();
  ck('⌘Z takes back the last thing typed (' + JSON.stringify((await vals()).gj) + ')',
     (await vals()).gj === 'one\ntwo\nthree');
  await z();
  ck('and again, a step at a time', (await vals()).gj === 'one\ntwo');
  ck('the sidebar box follows it', (await vals()).gjSide === 'one\ntwo');
  await z(true);
  ck('⌘⇧Z puts it back', (await vals()).gj === 'one\ntwo\nthree');

  // the English has a history of its own
  await page.click('#lyricsEnBig');
  await page.keyboard.press('End');
  await page.keyboard.type('\nEXTRA');
  await sleep(700);
  const before = (await vals()).gj;
  await z();
  const after = await vals();
  ck('English undo leaves the Gujarati alone', after.gj === before && !/EXTRA/.test(after.en));

  ck('no page errors' + (errs.length ? ': ' + errs[0] : ''), errs.length === 0);
  console.log(`\n${pass} passed, ${fail} failed\n`);
  await Promise.race([b.close().catch(() => {}), sleep(5000)]);
  try { const pr = b.process(); if (pr) pr.kill('SIGKILL'); } catch (e) {}
  // exitCode, not exit(): console.log to a pipe is async, and exiting
  // outright can drop the summary line run-all.js reads
  process.exitCode = fail ? 1 : 0;
})();
