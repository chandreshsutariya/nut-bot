/*
 * How to stamp: in full in the Stamping section only until the first stamp,
 * then a "How to stamp" link that shows it again (and hides it); Clear all
 * stamps in the ⋮ menu, beside Reset project, rather than in the panel.
 *   cd audio/tests && node stamphow.test.js
 */
const puppeteer = require('puppeteer-core');
const path = require('path');
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const HTML = 'file://' + path.resolve(__dirname, '..', 'stamper.html');
let pass = 0, fail = 0;
const ck = (n, o) => { console.log((o ? '  PASS ' : '  FAIL ') + n); o ? pass++ : fail++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const L = ['આ પહેલી લીટી', 'બીજી લીટી'];
const proj = stamped => ({ app: 'word-stamper', v: 1, lyrics: L.join('\n'),
  words: L.flatMap((t, l) => t.split(' ').map((w, k) => ({ t: w, l, s: stamped ? 1 + l * 3 + k * 0.8 : null }))) });

(async () => {
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', defaultViewport: { width: 1400, height: 900 } });
  const page = await b.newPage(); const errs = [], dialogs = [];
  page.on('pageerror', e => errs.push(e.message)); page.on('dialog', d => { dialogs.push(d.message()); d.accept(); });
  const load = async p => {
    await page.evaluate(() => document.getElementById('menuBtn').click());
    await page.evaluate(() => document.getElementById('pasteDataBtn').click());
    await page.evaluate(x => { document.getElementById('dataText').value = JSON.stringify(x); }, p);
    await page.evaluate(() => [...document.querySelectorAll('#dataBtns button')].find(x => x.textContent.includes('Load now')).click());
    await sleep(600);
  };
  const state = () => page.evaluate(() => {
    const shown = id => { const e = document.getElementById(id); return !e.hidden && getComputedStyle(e).display !== 'none'; };
    return { hint: shown('stampHint'), how: shown('stampHowBtn'), howText: document.getElementById('stampHowBtn').textContent,
      stamped: document.getElementById('statStamped').textContent };
  });
  try {
    await page.goto(HTML); await page.evaluate(() => localStorage.clear());
    await page.goto(HTML); await sleep(800);

    console.log('\nbefore the first stamp');
    await load(proj(false));
    let s = await state();
    ck('the how-to is there in full, and no link for it', s.hint && !s.how);

    console.log('\nonce there are stamps');
    await load(proj(true));
    s = await state();
    ck('it folds into a "How to stamp" link (' + s.stamped + ' stamped)', !s.hint && s.how && s.howText === 'How to stamp');
    await page.click('#stampHowBtn'); await sleep(200);
    s = await state();
    ck('the link shows it again, and offers to hide it', s.hint && s.how && s.howText === 'Hide how to stamp');
    await page.click('#stampHowBtn'); await sleep(200);
    ck('and hides it', !(await state()).hint);

    console.log('\nClear all stamps, from the menu');
    const where = await page.evaluate(() => ({
      menu: document.getElementById('menuPanel').contains(document.getElementById('clearBtn')),
      beforeReset: document.getElementById('clearBtn').nextElementSibling.id === 'resetBtn',
      undo: document.getElementById('sidebar').contains(document.getElementById('undoBtn')) &&
            !document.getElementById('menuPanel').contains(document.getElementById('undoBtn')) }));
    ck('it is in the ⋮ menu, beside Reset project; Undo stays in the panel', where.menu && where.beforeReset && where.undo);
    await page.click('#menuBtn'); await sleep(200);
    await page.click('#clearBtn'); await sleep(400);
    s = await state();
    const menuOpen = await page.evaluate(() => document.getElementById('menuPanel').classList.contains('open'));
    ck('it asks, clears every stamp, and the menu closes (' + s.stamped + ' stamped)',
      dialogs.some(d => /Clear ALL stamps/.test(d)) && s.stamped === '0' && !menuOpen);
    ck('with nothing stamped, the how-to is back in full', s.hint && !s.how);
  } catch (e) {
    ck('no errors: ' + e.message, false);
  }
  ck('no page errors' + (errs.length ? ': ' + errs[0] : ''), errs.length === 0);
  await Promise.race([b.close().catch(() => {}), sleep(5000)]);
  console.log(`\n${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
})();
