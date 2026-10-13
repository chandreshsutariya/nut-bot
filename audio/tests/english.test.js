/*
 * The English track: its words are their own tokens with their own stamps.
 *   cd audio/tests && node english.test.js
 *
 * One Gujarati word is often two English ones, so the old pairing by position
 * captioned the wrong word from the first mismatch to the end of the line.
 */
const puppeteer = require('puppeteer-core');
const path = require('path');
const fs = require('fs');
const os = require('os');

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const HTML = 'file://' + path.resolve(__dirname, '..', 'stamper.html');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'stamper-en-'));
const WAV = path.join(TMP, 'tone.wav');
(function () {
  const sr = 8000, n = sr * 8, d = Buffer.alloc(n * 2);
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

// line 0: 2 Gujarati words, 3 English — the તેમાંથી / "tema thi" case
// line 1: 2 and 2, which must keep pairing exactly as before
const P = {
  app: 'word-stamper', v: 1,
  lyrics: 'તેમાંથી આવે\nહરિ પ્રભુ',
  english: 'tema thi aave\nhari prabhu',
  words: [{ t: 'તેમાંથી', l: 0, s: 1.0 }, { t: 'આવે', l: 0, s: 2.0 },
          { t: 'હરિ', l: 1, s: 3.0 }, { t: 'પ્રભુ', l: 1, s: 4.0 }],
  ends: { '1': 5.0 }
};

const enState = page => page.evaluate(() =>
  [...document.querySelectorAll('#wordsArea .enw')].map(e => ({
    t: e.firstChild.textContent, line: +e.dataset.line, k: +e.dataset.k,
    time: e.querySelector('.time').textContent,
    pinned: e.classList.contains('pinned') })));

(async () => {
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new',
    args: ['--autoplay-policy=no-user-gesture-required'],
    defaultViewport: { width: 1400, height: 900 } });
  const page = await b.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push(e.message));
  page.on('dialog', d => d.accept());
  await page.goto(HTML);
  await page.evaluate(() => localStorage.clear());
  await page.evaluate(() => new Promise(r => {
    const q = indexedDB.deleteDatabase('stamper-db'); q.onsuccess = q.onerror = q.onblocked = () => r();
  }));
  await page.goto(HTML);
  await page.evaluate(() => document.getElementById('menuBtn').click());
  await page.evaluate(() => document.getElementById('pasteDataBtn').click());
  await page.evaluate(p => { document.getElementById('dataText').value = JSON.stringify(p); }, P);
  await page.evaluate(() => [...document.querySelectorAll('#dataBtns button')]
    .find(x => x.textContent.includes('Load now')).click());
  await sleep(500);
  await (await page.$('#audioFile')).uploadFile(WAV);
  await sleep(1200);

  console.log('\nthe stamps the English gets on its own');
  let en = await enState(page);
  ck('every English word is its own token (' + en.length + ')', en.length === 5);
  ck('a line with matching counts pairs exactly, as it always did (' +
     en[3].time + ' / ' + en[4].time + ')',
     en[3].time === '3.00s' && en[4].time === '4.00s');
  // 3 English under 2 Gujarati: positions 0, 2/3, 4/3 across [1.0, 2.0, 5.0]
  // English word 1 is Gujarati word 1. Past the end of the Gujarati, each
  // extra word repeats the last stamp — the same rule an added word follows.
  ck('three English under two Gujarati pair off, then repeat the last (' +
     en.slice(0, 3).map(x => x.time).join(', ') + ')',
     en[0].time === '1.00s' && en[1].time === '2.00s' && en[2].time === '2.00s');
  ck('none of them is pinned yet', en.every(x => !x.pinned));

  console.log('\nadding and removing English words');
  const setEn = v => page.evaluate(t => {
    const e = document.getElementById('lyricsEn');
    e.value = t; e.dispatchEvent(new Event('input', { bubbles: true }));
  }, v);
  await setEn('tema thi aave chhe\nhari prabhu');
  await sleep(700);
  en = await enState(page);
  ck('a word added to a line becomes a token with its own stamp (' + en.length + ')',
     en.length === 6 && en[3].t === 'chhe' && en[3].time !== '');
  await setEn('tema aave\nhari prabhu');
  await sleep(700);
  en = await enState(page);
  ck('removing words works too, and the rest pair off again (' +
     en.slice(0, 2).map(x => x.time).join(', ') + ')',
     en.length === 4 && en[0].time === '1.00s' && en[1].time === '2.00s');

  console.log('\nadding a word must not shift the rest of the line');
  // the real case: one Gujarati word, one English word under it, split in two
  await setEn('tema thi aave\nhari prabhu');
  await sleep(700);
  const was = (await enState(page)).map(x => x.time);
  await setEn('tema thi aa ve\nhari prabhu');
  await sleep(700);
  en = await enState(page);
  ck('splitting a word leaves the others exactly where they were (' +
     en.slice(0, 2).map(x => x.time).join(', ') + ')',
     en[0].time === was[0] && en[1].time === was[1]);
  // The piece it was split from keeps its stamp; the new piece goes after it,
  // not on top of it. Sharing a stamp would mean the first one never lights —
  // the highlight takes the last word at any moment.
  ck('the word it was split from keeps its stamp (' + en[2].time + ')', en[2].time === was[2]);
  ck('and the piece split off sings after it, not at the same instant (' +
     en[2].time + ' then ' + en[3].time + ')',
     parseFloat(en[3].time) > parseFloat(en[2].time));
  ck('the split piece carries its own stamp from then on', en[3].pinned && !en[2].pinned);
  ck('and the next line is untouched (' + en[4].time + ')', en[4].time === was[3]);

  // and a word simply typed in between
  await setEn('tema thi aave\nhari NEW prabhu');
  await sleep(700);
  en = await enState(page);
  ck('a word typed in gets a moment of its own, between its neighbours (' +
     en.slice(3, 6).map(x => x.t + '@' + x.time).join(' ') + ')',
     en[4].t === 'NEW' &&
     parseFloat(en[4].time) > parseFloat(en[3].time) &&
     parseFloat(en[4].time) < parseFloat(en[5].time) &&
     en[3].time === '3.00s' && en[5].time === '4.00s');

  await setEn('tema thi aave\nhari prabhu');
  await sleep(700);

  console.log('\nthe English follows the Gujarati unless you pin it');
  await setEn('tema thi aave\nhari prabhu');
  await sleep(700);
  // move the Gujarati stamp; the derived English must come along
  await page.evaluate(() => {
    const d = document.querySelectorAll('#wordsArea .word')[0];
    d.click();
  });
  await page.evaluate(() => { document.getElementById('player').currentTime = 1.5; });
  await sleep(300);
  await page.evaluate(() => {
    document.getElementById('restampMode').checked = true;
    document.getElementById('restampMode').dispatchEvent(new Event('change', { bubbles: true }));
    document.body.focus();
  });
  await page.keyboard.press('KeyM'); await sleep(400);
  const gu0 = await page.evaluate(() => {
    const d = JSON.parse(localStorage.getItem('word-stamper-autosave') || '{}');
    return d.words[0].s;
  });
  ck('the Gujarati word really restamped (' + gu0 + 's)', gu0 > 1.4 && gu0 < 1.6);
  en = await enState(page);
  ck('and the English derived from it came along (' + en[0].time + ')',
     en[0].time === gu0.toFixed(2) + 's');

  console.log('\nthe exported SRTs');
  const srt = k => page.evaluate(kind => {
    // reach the builders the way the buttons do
    document.getElementById('menuPanel').classList.remove('open');
    document.getElementById('menuBtn').click();
    document.getElementById(kind).click();
    return document.getElementById('dataText') ? '' : '';
  }, k);
  const both = await page.evaluate(() => {
    document.getElementById('menuBtn').click();
    document.getElementById('copySrtBtn').click();
    return document.getElementById('dataText').value;
  });
  await sleep(200);
  ck('the line SRT still carries both languages',
     /તેમાંથી આવે\n/.test(both) && /tema thi aave/.test(both));
  await page.keyboard.press('Escape'); await sleep(250);

  console.log('\nplacing an English stamp by hand');
  // start from the project again: the edits above deleted and retyped words,
  // and a retyped word is an added one, so it carries its own stamp now
  await page.evaluate(() => document.getElementById('menuPanel').classList.remove('open'));
  await page.evaluate(() => document.getElementById('menuBtn').click());
  await page.evaluate(() => document.getElementById('pasteDataBtn').click());
  await page.evaluate(p => { document.getElementById('dataText').value = JSON.stringify(p); }, P);
  await page.evaluate(() => [...document.querySelectorAll('#dataBtns button')]
    .find(x => x.textContent.includes('Load now')).click());
  await sleep(700);
  const open = await page.evaluate(() =>
    document.getElementById('timelinePanel').classList.contains('show'));
  if (!open) await page.evaluate(() => document.getElementById('timelineBtn').click());
  await sleep(900);
  await page.evaluate(() => document.getElementById('tlFit').click());
  await sleep(500);
  const enBlocks = () => page.evaluate(() =>
    [...document.querySelectorAll('#tlBlocks .tl-enw')].map(e => ({
      j: +e.dataset.en, text: e.textContent, left: parseFloat(e.style.left),
      pinned: e.classList.contains('pinned') })));
  let tb = await enBlocks();
  console.log('  [state] ' + (await enState(page)).map(x => x.t + '@' + x.time + (x.pinned ? '*' : '')).join(' '));
  ck('the English gets its own row in the timeline (' + tb.length + ' blocks)', tb.length === 5);
  ck('none is pinned to start with (' + tb.filter(x => x.pinned).map(x => x.text).join(',') + ')',
     tb.every(x => !x.pinned));
  // under the Gujarati row, not on top of it
  const rows = await page.evaluate(() => {
    const w = document.querySelector('#tlBlocks .tl-word').getBoundingClientRect();
    const e = document.querySelector('#tlBlocks .tl-enw').getBoundingClientRect();
    return e.top >= w.bottom - 2;
  });
  ck('the English row sits under the word row', rows);

  await page.evaluate(() => document.getElementById('timelinePanel').scrollIntoView({ block: 'center' }));
  await sleep(400);
  const before = (await enBlocks())[0];
  const box = await page.evaluate(() => {
    const e = document.querySelectorAll('#tlBlocks .tl-enw')[0].getBoundingClientRect();
    return { x: e.x + e.width / 2, y: e.y + e.height / 2 };
  });
  await page.mouse.move(box.x, box.y); await page.mouse.down();
  await page.mouse.move(box.x + 25, box.y, { steps: 8 }); await page.mouse.up();
  await sleep(600);
  tb = await enBlocks();
  ck('dragging one moves it (' + before.left + ' -> ' + tb[0].left + 'px)', tb[0].left > before.left + 10);
  ck('and pins it, so it stops following the Gujarati', tb[0].pinned);
  const pinnedAt = (await enState(page))[0].time;

  // a pinned word must survive the Gujarati moving under it
  await page.evaluate(() => { document.getElementById('player').currentTime = 1.1; document.body.focus(); });
  await sleep(250);
  await page.evaluate(() => document.querySelectorAll('#wordsArea .word')[0].click());
  await sleep(250);
  await page.evaluate(() => document.body.focus());
  await page.keyboard.press('KeyM'); await sleep(500);
  en = await enState(page);
  ck('restamping the Gujarati leaves a pinned English word alone (' + en[0].time + ')',
     en[0].time === pinnedAt);
  ck('a word placed by hand still takes up its Gujarati word, so the rest of ' +
     'the line does not shift (' + en[1].time + ')', en[1].time === '2.00s');

  // double-click hands a pinned word back
  await page.evaluate(() => {
    document.querySelectorAll('#tlBlocks .tl-enw')[0]
      .dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  });
  await sleep(500);
  tb = await enBlocks();
  ck('double-clicking hands it back to the Gujarati', !tb[0].pinned);
  ck('and it picks up the Gujarati time again (' + (await enState(page))[0].time + ')',
     (await enState(page))[0].time === '1.10s');

  console.log('\nit survives a save and reload');
  const box2 = await page.evaluate(() => {
    const e = document.querySelectorAll('#tlBlocks .tl-enw')[3].getBoundingClientRect();
    return { x: e.x + e.width / 2, y: e.y + e.height / 2 };
  });
  await page.mouse.move(box2.x, box2.y); await page.mouse.down();
  await page.mouse.move(box2.x + 20, box2.y, { steps: 6 }); await page.mouse.up();
  await sleep(600);
  const want = (await enState(page))[3];
  ck('a second word is pinned (' + want.time + ')', want.pinned);
  await page.reload(); await sleep(1400);
  const after = (await enState(page))[3];
  ck('the pin and its time come back after a reload (' + after.time + ')',
     after.pinned && after.time === want.time);

  ck('no page errors' + (errs.length ? ': ' + errs[0] : ''), errs.length === 0);
  console.log(`\n${pass} passed, ${fail} failed\n`);
  await Promise.race([b.close().catch(() => {}), sleep(5000)]);
  try { const pr = b.process(); if (pr) pr.kill('SIGKILL'); } catch (e) {}
  fs.rmSync(TMP, { recursive: true, force: true });
  // exitCode, not exit(): console.log to a pipe is async, and exiting
  // outright can drop the summary line run-all.js reads
  process.exitCode = fail ? 1 : 0;
})();
