/*
 * Editing the words on the page. The lyrics boxes stay the one source of
 * truth, so the same edit made in either place must land in the same state.
 *   cd audio/tests && node edit.test.js
 */
const puppeteer = require('puppeteer-core');
const path = require('path');

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const HTML = 'file://' + path.resolve(__dirname, '..', 'stamper.html');

let pass = 0, fail = 0;
const ck = (n, o) => { console.log((o ? '  PASS ' : '  FAIL ') + n); o ? pass++ : fail++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const P = { app: 'word-stamper', v: 1,
  lyrics: 'શુભ સ્વામિનારાયણ નામ\nહરિ પ્રભુ',
  english: 'shubh Swaminarayan nam\nhari prabhu',
  words: [{ t: 'શુભ', l: 0, s: 1.0 }, { t: 'સ્વામિનારાયણ', l: 0, s: 2.0 }, { t: 'નામ', l: 0, s: 3.0 },
          { t: 'હરિ', l: 1, s: 4.0 }, { t: 'પ્રભુ', l: 1, s: 5.0 }],
  ends: { '1': 6.0 } };

const state = page => page.evaluate(() => ({
  gj: [...document.querySelectorAll('#wordsArea .word')].map(e =>
    e.querySelector('.txt').textContent + '@' + (e.querySelector('.time').textContent || '-')),
  en: [...document.querySelectorAll('#wordsArea .enw')].map(e =>
    e.querySelector('.en-txt').textContent + '@' + (e.querySelector('.time').textContent || '-') +
    (e.classList.contains('pinned') ? '*' : '')),
  gjBox: document.getElementById('lyrics').value,
  enBox: document.getElementById('lyricsEn').value }));

const load = async (page, proj) => {
  await page.evaluate(() => document.getElementById('menuPanel').classList.remove('open'));
  await page.evaluate(() => document.getElementById('menuBtn').click());
  await page.evaluate(() => document.getElementById('pasteDataBtn').click());
  await page.evaluate(p => { document.getElementById('dataText').value = JSON.stringify(p); }, proj);
  await page.evaluate(() => [...document.querySelectorAll('#dataBtns button')]
    .find(x => x.textContent.includes('Load now')).click());
  await sleep(700);
};

// the button toggles, so set the mode rather than flipping it blind
const setEdit = async (page, on) => {
  const now = await page.evaluate(() => document.body.classList.contains('editing-text'));
  if (now !== on) await page.evaluate(() => document.getElementById('editTextBtn').click());
  await sleep(400);
};

// retype one word on the page, exactly as a person would
const retype = async (page, sel, n, text) => {
  await page.evaluate((s, i, t) => {
    const el = document.querySelectorAll(s)[i];
    el.focus();
    el.textContent = t;
  }, sel, n, text);
  await page.evaluate(() => document.activeElement.blur());
  await sleep(700);
};

(async () => {
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new',
    defaultViewport: { width: 1512, height: 900 } });
  const page = await b.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push(e.message));
  page.on('dialog', d => d.accept());
  await page.goto(HTML);
  await page.evaluate(() => localStorage.clear());
  await page.goto(HTML);
  await load(page, P);

  console.log('\nthe English is set at the same size as the Gujarati');
  const sizes = await page.evaluate(() => {
    const w = getComputedStyle(document.querySelector('#wordsArea .word .txt')).fontSize;
    const e = getComputedStyle(document.querySelector('#wordsArea .enw')).fontSize;
    const row = getComputedStyle(document.querySelector('#wordsArea .line-en'));
    return { w, e, display: row.display, gap: row.columnGap,
             lineGap: getComputedStyle(document.querySelector('#wordsArea .line')).columnGap };
  });
  ck('same font size (' + sizes.w + ' / ' + sizes.e + ')', sizes.w === sizes.e);
  ck('and laid out as a row of words on the same gaps (' + sizes.display + ', ' +
     sizes.gap + ' vs ' + sizes.lineGap + ')',
     sizes.display === 'flex' && sizes.gap === sizes.lineGap);

  console.log('\nediting words on the page');
  let st = await state(page);
  ck('nothing is editable until you turn it on', await page.evaluate(() =>
    !document.querySelector('#wordsArea .word .txt').hasAttribute('contenteditable')));
  await setEdit(page, true);
  ck('✏ Edit words makes the words editable', await page.evaluate(() =>
    document.querySelector('#wordsArea .word .txt').getAttribute('contenteditable') === 'plaintext-only' &&
    document.querySelector('#wordsArea .enw .en-txt').hasAttribute('contenteditable')));

  // split an English word in two, on the page
  await retype(page, '#wordsArea .enw .en-txt', 1, 'Swami narayan');
  st = await state(page);
  ck('a space splits the word in two (' + st.en.join(' ') + ')',
     st.en.length === 6 && st.en[1].startsWith('Swami@') && st.en[2].startsWith('narayan@'));
  // The word it was split from keeps its stamp; the new piece sings after it.
  // Sharing one would mean the first never lights — the highlight takes the
  // last word at any given moment.
  ck('the word it was split from keeps its stamp (' + st.en[1] + ')',
     st.en[1].split('@')[1] === '2.00s');
  ck('and the new piece sings after it, not at the same instant (' + st.en[2] + ')',
     parseFloat(st.en[2].split('@')[1]) > 2.0 &&
     parseFloat(st.en[2].split('@')[1]) < parseFloat(st.en[3].split('@')[1]));
  ck('and the words around it do not move (' + st.en[0] + ', ' + st.en[3] + ')',
     st.en[0] === 'shubh@1.00s' && st.en[3] === 'nam@3.00s');
  ck('the change is written back to the lyrics box (' + JSON.stringify(st.enBox.split('\n')[0]) + ')',
     st.enBox.split('\n')[0] === 'shubh Swami narayan nam');

  console.log('\nthe box and the page are the same edit');
  const viaPage = st.en.join(' ');
  await load(page, P);
  await page.evaluate(t => { const e = document.getElementById('lyricsEn');
    e.value = t; e.dispatchEvent(new Event('input', { bubbles: true })); },
    'shubh Swami narayan nam\nhari prabhu');
  await sleep(800);
  ck('typing the same split into the box lands in the same state',
     (await state(page)).en.join(' ') === viaPage);

  console.log('\nthe Gujarati behaves the same way');
  await load(page, P);
  await setEdit(page, true);
  await retype(page, '#wordsArea .word .txt', 1, 'સ્વામિ નારાયણ');
  st = await state(page);
  ck('splitting a Gujarati word gives both pieces its stamp (' + st.gj.join(' ') + ')',
     st.gj.length === 6 && st.gj[1] === 'સ્વામિ@2.00s' && st.gj[2] === 'નારાયણ@2.00s');
  ck('and the words after it stay put (' + st.gj[3] + ')', st.gj[3] === 'નામ@3.00s');
  ck('written back to the Gujarati box',
     st.gjBox.split('\n')[0] === 'શુભ સ્વામિ નારાયણ નામ');

  console.log('\nthe mode keeps out of the way of stamping');
  const sp = await page.evaluate(() => {
    const read = () => JSON.parse(localStorage.getItem('word-stamper-autosave') || '{}')
      .words.map(w => w.s).join(',');
    const before = read();
    const el = document.querySelector('#wordsArea .word .txt');
    el.focus();
    document.getElementById('player').currentTime = 2.9;
    el.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', key: ' ', bubbles: true }));
    el.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyM', key: 'm', bubbles: true }));
    return { before, after: read() };
  });
  await sleep(300);
  ck('Space and M inside a word type rather than stamping (' + sp.after + ')',
     sp.after === sp.before);
  await page.evaluate(() => document.activeElement.blur());
  await setEdit(page, false);
  ck('turning it off makes the words plain again', await page.evaluate(() =>
    !document.querySelector('#wordsArea .word .txt').hasAttribute('contenteditable')));
  await page.evaluate(() => document.body.focus());
  await page.keyboard.press('KeyW'); await sleep(400);
  ck('W turns it on from the keyboard', await page.evaluate(() =>
    document.body.classList.contains('editing-text')));
  await page.keyboard.press('Escape'); await sleep(400);

  ck('no page errors' + (errs.length ? ': ' + errs[0] : ''), errs.length === 0);
  console.log(`\n${pass} passed, ${fail} failed\n`);
  await Promise.race([b.close().catch(() => {}), sleep(5000)]);
  try { const pr = b.process(); if (pr) pr.kill('SIGKILL'); } catch (e) {}
  // exitCode, not exit(): console.log to a pipe is async, and exiting
  // outright can drop the summary line run-all.js reads
  process.exitCode = fail ? 1 : 0;
})();
