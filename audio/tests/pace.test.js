/*
 * Pace: a line stamped in under half the time the same line takes elsewhere
 * in the song is marked worth a listen — whoever stamped it, Auto stamp or a
 * hand — and nothing moves. A line with no copies, or not yet stamped to its
 * last word, is never judged. Ticked off, the mark stays off (after a reload
 * too) until the line's stamps change; a mark the lyrics tool wrote on the
 * same line is kept as it is.
 *   cd audio/tests && node pace.test.js
 */
const puppeteer = require('puppeteer-core');
const path = require('path'); const fs = require('fs'); const os = require('os');
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const HTML = 'file://' + path.resolve(__dirname, '..', 'stamper.html');
let pass = 0, fail = 0;
const ck = (n, o) => { console.log((o ? '  PASS ' : '  FAIL ') + n); o ? pass++ : fail++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const A = ['કખ', 'ગઘ', 'ચછ', 'જઝ'], B = ['પફ', 'બભ', 'મય'];
const at = (l, ws, times) => ws.map((t, k) => ({ t, l, s: times[k] }));
// line 2 is line 1 again, squeezed into 0.9 s where 1 and 4 take 4.5 s;
// line 3 is quick too, but has no copy to be measured against
const PROJECT = (review) => ({ app: 'word-stamper', v: 1, mode: 'word',
  lyrics: [A, A, B, A].map(x => x.join(' ')).join('\n'),
  words: [...at(0, A, [1, 2.5, 4, 5.5]), ...at(1, A, [6, 6.3, 6.6, 6.9]), ...at(2, B, [8, 8.2, 8.4]),
          ...at(3, A, [10, 11.5, 13, 14.5])],
  ...(review ? { review } : {}) });

function tone() {
  const WAV = path.join(os.tmpdir(), 'pace-tone.wav');
  const sr = 8000, n = sr * 20, d = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) d.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 440 * i / sr) * 8000), i * 2);
  const h = Buffer.alloc(44); h.write('RIFF', 0); h.writeUInt32LE(36 + d.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(sr, 24);
  h.writeUInt32LE(sr * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(d.length, 40);
  fs.writeFileSync(WAV, Buffer.concat([h, d]));
  return WAV;
}

(async () => {
  const WAV = tone();
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', defaultViewport: { width: 1400, height: 900 } });
  const page = await b.newPage(); const errs = [];
  page.on('pageerror', e => errs.push(e.message)); page.on('dialog', d => d.accept());
  const load = async data => {
    await page.evaluate(() => document.getElementById('menuPanel').classList.remove('open'));
    await page.click('#menuBtn'); await page.click('#pasteDataBtn');
    await page.evaluate(p => { document.getElementById('dataText').value = JSON.stringify(p); }, data);
    await page.evaluate(() => [...document.querySelectorAll('#dataBtns button')].find(x => x.textContent.includes('Load now')).click());
    await sleep(500);
  };
  const look = () => page.evaluate(() => ({
    marked: [...document.querySelectorAll('#wordsArea .line')].map(l => l.classList.contains('review')),
    count: document.getElementById('reviewBtn').hidden ? 0 : +document.querySelector('#reviewBtn b').textContent,
    why: [...document.querySelectorAll('#wordsArea .reviewline')].map(x => x.title),
    saved: JSON.parse(localStorage.getItem('word-stamper-autosave') || '{}') }));
  // stamp line 2's words by hand, at these times
  const handStamp = async times => {
    await page.evaluate(() => document.querySelectorAll('#wordsArea .line')[1].querySelector('.word').click());
    await page.evaluate(() => document.activeElement && document.activeElement.blur());
    await page.keyboard.press('KeyD'); await sleep(200);
    await page.evaluate(() => document.querySelectorAll('#wordsArea .line')[1].querySelector('.word').click());
    await page.evaluate(() => document.activeElement && document.activeElement.blur());
    const seen = [];
    for (const t of times) {
      await page.evaluate(t => { document.getElementById('player').currentTime = t; }, t);
      await sleep(120);
      await page.keyboard.press('KeyM'); await sleep(200);
      seen.push((await look()).marked[1]);
    }
    return seen;
  };

  try {
    await page.goto(HTML); await page.evaluate(() => localStorage.clear());
    await page.goto(HTML); await sleep(800);
    await (await page.$('#audioFile')).uploadFile(WAV); await sleep(800);

    console.log('\na squeezed line is marked, nothing moves');
    await load(PROJECT());
    let s = await look();
    ck('only line 2 is marked (' + JSON.stringify(s.marked) + '), Review counts 1',
      JSON.stringify(s.marked) === '[false,true,false,false]' && s.count === 1);
    ck('it says why (' + s.why[0] + ')', /0\.9 s here, about 4\.5 s elsewhere/.test(s.why[0] || ''));
    ck('the quick line with no copy is not judged', !s.marked[2]);
    ck('no stamp moved', JSON.stringify(s.saved.words.map(w => w.s)) === JSON.stringify(PROJECT().words.map(w => w.s)));

    console.log('\nticked off, it stays off');
    await page.evaluate(() => document.querySelector('#wordsArea .reviewdone').click()); await sleep(300);
    ck('the mark is off', !(await look()).marked[1]);
    await page.goto(HTML); await sleep(1200);
    s = await look();
    ck('still off after a reload (' + JSON.stringify(s.saved.reviewHeard) + ')', !s.marked[1] && s.count === 0);

    console.log('\nstamped by hand');
    await (await page.$('#audioFile')).uploadFile(WAV); await sleep(800);
    const seen = await handStamp([6, 6.2, 6.4, 6.6]);
    ck('not judged until its last word is stamped, then marked again (' + JSON.stringify(seen) + ')',
      JSON.stringify(seen) === '[false,false,false,true]');
    const seen2 = await handStamp([5.6, 6.6, 7.2, 7.9]);
    ck('stamped at its pace, no mark (' + JSON.stringify(seen2) + ')', JSON.stringify(seen2) === '[false,false,false,false]');

    console.log('\nbeside a mark the lyrics tool wrote');
    await load(PROJECT({ 1: ['nearly heard as sung twice'] }));
    s = await look();
    ck('both reasons on line 2 (' + s.why[0] + ')', /nearly heard/.test(s.why[0]) && /faster than the same line/.test(s.why[0]));
    await handStamp([5.6, 6.6, 7.2, 7.9]);
    s = await look();
    ck('restamped at its pace: the tool\'s own mark stays (' + s.why[0] + ')',
      s.marked[1] && /nearly heard/.test(s.why[0]) && !/faster/.test(s.why[0]));
  } catch (e) {
    ck('no errors: ' + e.message, false);
  }
  ck('no page errors' + (errs.length ? ': ' + errs[0] : ''), errs.length === 0);
  await Promise.race([b.close().catch(() => {}), sleep(5000)]);
  fs.rmSync(WAV, { force: true });
  console.log(`\n${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
})();
