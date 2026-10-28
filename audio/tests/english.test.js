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
// the Export popup, as the menu's export buttons were: what to write (file,
// timing, language), then Export — or Copy
const exportAs = (pg, c, go = 'exportGo') => pg.evaluate((c, go) => {
  document.getElementById('exportBtn').click();
  for (const [n, v] of [['exFile', c[0]], ['exTiming', c[1]], ['exLang', c[2]]]) {
    const r = v && document.querySelector('#exportModal input[name="' + n + '"][value="' + v + '"]');
    if (r) { r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })); }
  }
  document.getElementById(go).click();
}, c, go);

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
  // તેમાંથી is sung as "tema thi". Its letters are t-e-m-a-n | t-h-i, the
  // held last syllable counting half again: 5 of 9.5 are sung before "thi",
  // so it starts 0.53 of the way from તેમાંથી (1.0) to આવે (2.0). Pairing
  // by position put "thi" under આવે instead, and "aave" past the end.
  ck('a word sung as two English ones: the second starts inside it, by how ' +
     'much of it comes first (' + en.slice(0, 3).map(x => x.t + '@' + x.time).join(' ') + ')',
     en[0].time === '1.00s' && en[1].time === '1.53s' && en[2].time === '2.00s');
  ck('none of them is pinned yet', en.every(x => !x.pinned));

  console.log('\nadding and removing English words');
  const setEn = v => page.evaluate(t => {
    const e = document.getElementById('lyricsEn');
    e.value = t; e.dispatchEvent(new Event('input', { bubbles: true }));
  }, v);
  await setEn('tema thi aave chhe\nhari prabhu');
  await sleep(700);
  en = await enState(page);
  // nothing in the Gujarati sounds like "chhe", so it is sung after the word
  // it follows, inside આવે: 4 of its 10 weighted letters in, before the next
  // line at 3.0
  ck('a word added to a line becomes a token with its own stamp (' +
     en.slice(2, 4).map(x => x.t + '@' + x.time).join(' ') + ')',
     en.length === 6 && en[3].t === 'chhe' && en[3].time === '2.40s');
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
  // a-a | v-e, the last syllable held: 2 of 5 come before "ve"
  ck('and the piece split off is sung 0.4 of the way through આવે (' +
     en[2].time + ' then ' + en[3].time + ')', en[3].time === '2.40s');
  ck('both still follow the Gujarati — nobody placed them', !en[3].pinned && !en[2].pinned);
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
  await exportAs(page, ['srt', 'line', 'both'], 'exportCopy');
  const both = await page.evaluate(() => document.getElementById('dataText').value);
  await sleep(200);
  ck('the line SRT still carries both languages',
     /તેમાંથી આવે\n/.test(both) && /tema thi aave/.test(both));
  await page.keyboard.press('Escape'); await sleep(250);

  console.log('\nplacing an English stamp by hand');
  // start from the project again, so the word indices are the original ones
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
  // the others are placed by their sound, which a pin does not change: thi
  // is still 0.53 into તેમાંથી (now 1.1 -> 2.0), aave still on આવે
  ck('pinning one word does not shift the rest of the line (' +
     en.slice(1, 3).map(x => x.t + '@' + x.time).join(' ') + ')',
     en[1].time === '1.57s' && en[2].time === '2.00s');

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

  console.log('\nplaced by what they sound like, not where they stand');
  // the line that showed the problem: four English words under two Gujarati
  const S = {
    app: 'word-stamper', v: 1,
    lyrics: ['પુરુષોત્તમરૂપ બનીને;', 'તેમ થી', 'જય દિવ્ય મૂર્તિ ઘનશ્યામ, તમને', 'હરિ પ્રભુ',
             'તેમાંથી આવે', 'પુરુષોત્તમરૂપ બનીને;'].join('\n'),
    english: ['purushottam rup bani ne,', 'temathi', 'Jay murti Ghanshyam tamane',
              'glory to the lord', 'tema thi aave', 'purushottam rup bani ne,'].join('\n'),
    words: [{ t: 'પુરુષોત્તમરૂપ', l: 0, s: 160.62 }, { t: 'બનીને;', l: 0, s: 163.36 },
            { t: 'તેમ', l: 1, s: 170 }, { t: 'થી', l: 1, s: 171 },
            { t: 'જય', l: 2, s: 180 }, { t: 'દિવ્ય', l: 2, s: 181 }, { t: 'મૂર્તિ', l: 2, s: 182 },
            { t: 'ઘનશ્યામ,', l: 2, s: 183 }, { t: 'તમને', l: 2, s: 184 },
            { t: 'હરિ', l: 3, s: 190 }, { t: 'પ્રભુ', l: 3, s: 191 },
            { t: 'તેમાંથી', l: 4, s: 200 }, { t: 'આવે', l: 4, s: 201 },
            { t: 'પુરુષોત્તમરૂપ', l: 5, s: 210 }, { t: 'બનીને;', l: 5, s: null }],
    ends: { '0': 165.5, '1': 172, '2': 185, '3': 192, '4': 202, '5': 215 },
    // what an older version saved for a word added to the English: the stamp
    // of the word before it, marked x — nobody placed it there
    enPins: [{ i: 14, l: 4, t: 'thi', s: 201.5, x: true }]
  };
  await page.evaluate(() => document.getElementById('menuPanel').classList.remove('open'));
  await page.evaluate(() => document.getElementById('menuBtn').click());
  await page.evaluate(() => document.getElementById('pasteDataBtn').click());
  await page.evaluate(p => { document.getElementById('dataText').value = JSON.stringify(p); }, S);
  await page.evaluate(() => [...document.querySelectorAll('#dataBtns button')]
    .find(x => x.textContent.includes('Load now')).click());
  await sleep(700);
  en = await enState(page);
  const ofLine = l => en.filter(x => x.line === l);
  const said = l => ofLine(l).map(x => x.t + '@' + x.time + (x.pinned ? '*' : '')).join(' ');
  const times = l => ofLine(l).map(x => x.time).join(' ');
  // purushottama | rup: 12 of 16.5 weighted letters come before "rup", so
  // 0.727 of 160.62 -> 163.36; bani | ne: 4 of 7, of 163.36 -> the line end
  ck('each word of a split lights at its own moment (' + said(0) + ')',
     times(0) === '160.62s 162.61s 163.36s 164.58s');
  ck('two Gujarati words sung as one English word take the first stamp (' + said(1) + ')',
     times(1) === '170.00s');
  // by position, murti would have gone under દિવ્ય and everything after it
  // one word early
  ck('a Gujarati word left out of the English shifts nothing after it (' + said(2) + ')',
     times(2) === '180.00s 182.00s 183.00s 184.00s');
  ck('a line that is not a transliteration pairs by position, as it always did (' +
     said(3) + ')', times(3) === '190.00s 191.00s 191.00s 191.00s');
  ck('a word an older version stored as added is placed by its sound (' + said(4) + ')',
     times(4) === '200.00s 200.53s 201.00s' && !ofLine(4)[1].pinned);
  // line mode: only the first word has a time, so nothing to place inside
  ck('with only the line stamped, the English shares the line start (' + said(5) + ')',
     times(5) === '210.00s 210.00s 210.00s 210.00s');

  ck('no page errors' + (errs.length ? ': ' + errs[0] : ''), errs.length === 0);
  console.log(`\n${pass} passed, ${fail} failed\n`);
  await Promise.race([b.close().catch(() => {}), sleep(5000)]);
  try { const pr = b.process(); if (pr) pr.kill('SIGKILL'); } catch (e) {}
  fs.rmSync(TMP, { recursive: true, force: true });
  // exitCode, not exit(): console.log to a pipe is async, and exiting
  // outright can drop the summary line run-all.js reads
  process.exitCode = fail ? 1 : 0;
})();
