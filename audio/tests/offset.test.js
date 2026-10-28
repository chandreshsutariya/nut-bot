/*
 * The timing offset, out of the side panel: "⋮ → Timing offset…" opens a
 * small popup, and while the offset is not 0 a chip beside the clock says so
 * — a click on it opens the popup again. Kept with the project.
 *   cd audio/tests && node offset.test.js
 */
const puppeteer = require('puppeteer-core');
const path = require('path');
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const HTML = 'file://' + path.resolve(__dirname, '..', 'stamper.html');
let pass = 0, fail = 0;
const ck = (n, o) => { console.log((o ? '  PASS ' : '  FAIL ') + n); o ? pass++ : fail++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const L = ['આ પહેલી લીટી', 'બીજી લીટી'];
const P = { app: 'word-stamper', v: 1, lyrics: L.join('\n'),
  words: L.flatMap((t, l) => t.split(' ').map((w, k) => ({ t: w, l, s: 1 + l * 3 + k * 0.8 }))) };

(async () => {
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', defaultViewport: { width: 1400, height: 900 } });
  const page = await b.newPage(); const errs = [];
  page.on('pageerror', e => errs.push(e.message)); page.on('dialog', d => d.accept());
  const load = async p => {
    await page.evaluate(() => document.getElementById('menuBtn').click());
    await page.evaluate(() => document.getElementById('pasteDataBtn').click());
    await page.evaluate(x => { document.getElementById('dataText').value = JSON.stringify(x); }, p);
    await page.evaluate(() => [...document.querySelectorAll('#dataBtns button')].find(x => x.textContent.includes('Load now')).click());
    await sleep(600);
  };
  const state = () => page.evaluate(() => {
    const chip = document.getElementById('offsetChip');
    return { open: document.getElementById('offsetModal').classList.contains('show'),
      chip: !chip.hidden && getComputedStyle(chip).display !== 'none' ? chip.textContent : '',
      nearClock: chip.previousElementSibling && chip.previousElementSibling.id === 'clock',
      saved: (JSON.parse(localStorage.getItem('word-stamper-autosave') || '{}')).offset };
  });
  const type = v => page.evaluate(v => { const o = document.getElementById('offset'); o.value = v;
    o.dispatchEvent(new Event('input', { bubbles: true })); o.dispatchEvent(new Event('change', { bubbles: true })); }, v);

  try {
    await page.goto(HTML); await page.evaluate(() => localStorage.clear());
    await page.goto(HTML); await sleep(800);
    await load(P);

    console.log('\nout of the side panel');
    const side = await page.evaluate(() => ({
      section: [...document.querySelectorAll('#sidebar h2')].some(h => /Timing offset/.test(h.textContent)),
      inPopup: document.getElementById('offsetModal').contains(document.getElementById('offset')),
      item: !!document.getElementById('offsetBtn') && document.getElementById('menuPanel').contains(document.getElementById('offsetBtn')) }));
    ck('no Timing offset section in the side panel; the number is in its own popup', !side.section && side.inPopup);
    ck('"Timing offset…" is in the ⋮ menu', side.item);
    let s = await state();
    ck('at 0, nothing beside the clock', s.chip === '');

    console.log('\nsetting one');
    await page.click('#menuBtn'); await sleep(200);
    await page.click('#offsetBtn'); await sleep(300);
    s = await state();
    ck('the menu item opens the popup', s.open);
    await type('120');
    s = await state();
    ck('the chip shows it as it is typed (' + s.chip + '), beside the clock', s.chip === '+120 ms' && s.nearClock);
    await page.keyboard.press('Enter'); await sleep(300);
    s = await state();
    ck('Enter closes the popup, the chip stays, and the project keeps it (' + s.saved + ' s)',
      !s.open && s.chip === '+120 ms' && s.saved === 0.12);
    ck('its tooltip says what it does', /delayed by 120 ms/.test(await page.evaluate(() => document.getElementById('offsetChip').title)));

    console.log('\nchanging it from the chip');
    await page.click('#offsetChip'); await sleep(300);
    ck('a click on the chip opens the popup', (await state()).open);
    await type('-80');
    await page.keyboard.press('Escape'); await sleep(300);
    s = await state();
    ck('Escape closes it too, keeping the number (' + s.chip + ')', !s.open && s.chip === '-80 ms' && s.saved === -0.08);
    await page.click('#offsetChip'); await sleep(300);
    await page.click('#offsetZero'); await sleep(300);
    s = await state();
    ck('"Back to 0" closes it, and the chip goes', !s.open && s.chip === '' && s.saved === 0);

    console.log('\nwith a project');
    await load(Object.assign({}, P, { offset: 0.25 }));
    ck('a project with an offset shows it at once (' + (await state()).chip + ')', (await state()).chip === '+250 ms');
    await page.goto(HTML); await sleep(1000);
    ck('and so does the page reopened', (await state()).chip === '+250 ms');
  } catch (e) {
    ck('no errors: ' + e.message, false);
  }
  ck('no page errors' + (errs.length ? ': ' + errs[0] : ''), errs.length === 0);
  await Promise.race([b.close().catch(() => {}), sleep(5000)]);
  console.log(`\n${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
})();
