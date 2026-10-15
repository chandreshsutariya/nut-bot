/*
 * Line grouping: lines that are read together must arrive together.
 *   cd audio/tests && node groups.test.js
 *
 * A couplet is sung as a unit, so the video must never split one across the
 * reading anchor — this checks the editor, the stored project, the preview
 * and the pixels the exporter actually draws.
 */
const puppeteer = require('puppeteer-core');
const path = require('path');
const fs = require('fs');
const os = require('os');

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const HTML = 'file://' + path.resolve(__dirname, '..', 'stamper.html');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'stamper-gr-'));
const WAV = path.join(TMP, 'tone.wav');
(function () {
  const sr = 8000, n = sr * 10, d = Buffer.alloc(n * 2);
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

const L = ['પહેલી લીટી', 'બીજી લીટી', 'ત્રીજી લીટી', 'ચોથી લીટી'];
const EN = ['first line', 'second line', 'third line', 'fourth line'];
const P = { app: 'word-stamper', v: 1, lyrics: L.join('\n'), english: EN.join('\n'),
  words: L.flatMap((t, l) => t.split(' ').map((w, k) => ({ t: w, l, s: 1 + l * 2 + k * 0.8 }))) };

const saved = page => page.evaluate(() =>
  JSON.parse(localStorage.getItem('word-stamper-autosave') || '{}'));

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
  await sleep(1300);

  console.log('\njoining lines in the editor');
  const chains = () => page.evaluate(() =>
    [...document.querySelectorAll('#wordsArea .joinline')].map(b => ({
      line: +b.dataset.line, on: b.classList.contains('on'),
      shown: getComputedStyle(b).display !== 'none' })));
  let ch = await chains();
  ck('every line has a chain button (' + ch.length + ')', ch.length === 4);
  // An icon on its own said nothing about what it did or to which lines. The
  // label carries the word and the direction.
  const labels = await page.evaluate(() =>
    [...document.querySelectorAll('#wordsArea .joinline')].map(b => b.textContent.trim()));
  ck('the button says "group", not just an icon (' + JSON.stringify(labels[0]) + ')',
     /group/i.test(labels[0]));
  ck('and which way it goes, which is the part that is easy to get wrong',
     /next/i.test(labels[0]));
  ck('the last line has nothing to join to, so it has none', !ch[3].shown && ch[0].shown);
  ck('nothing is joined to start with', ch.every(x => !x.on));

  await page.evaluate(() => document.querySelectorAll('#wordsArea .joinline')[0].click());
  await page.evaluate(() => document.querySelectorAll('#wordsArea .joinline')[2].click());
  await sleep(500);
  ck('clicking one joins that line to the next', (await chains())[0].on);
  ck('and the button then reads as state rather than an invitation',
     await page.evaluate(() =>
       /grouped/i.test(document.querySelectorAll('#wordsArea .joinline')[0].textContent)));
  const brackets = await page.evaluate(() =>
    [...document.querySelectorAll('#wordsArea .line')].map(e => ({
      g: e.classList.contains('grouped'),
      top: e.classList.contains('group-top'), end: e.classList.contains('group-end') })));
  ck('both lines of a group get the bracket, marked at each end',
     brackets[0].g && brackets[0].top && !brackets[0].end &&
     brackets[1].g && !brackets[1].top && brackets[1].end);

  // Two groups back to back have to look like two. A bracket that just runs on
  // reads as one long group, which is the question it is there to answer.
  const pairs = await page.evaluate(() => {
    const ls = [...document.querySelectorAll('#wordsArea .line')];
    const box = i => ls[i].getBoundingClientRect();
    return {
      within: Math.round(box(1).top - box(0).bottom),   // inside group 1
      between: Math.round(box(2).top - box(1).bottom),  // group 1 → group 2
      badge: ls[0].dataset.group,
      badge2: ls[2].dataset.group,
      chainShown: getComputedStyle(
        ls[0].querySelector('.joinline')).opacity === '1'
    };
  });
  ck('the two groups are 1+2 and 3+4, not one run of four',
     JSON.stringify(brackets.map(b => [b.top, b.end])) ===
     JSON.stringify([[true, false], [false, true], [true, false], [false, true]]));
  ck('a group is separated from the next by more than its own lines are (' +
     pairs.within + 'px within, ' + pairs.between + 'px between)',
     pairs.between > pairs.within + 12);
  ck('each group says how many lines it holds (' + JSON.stringify(pairs.badge) + ')',
     /^2 lines shown/.test(pairs.badge) && /^2 lines shown/.test(pairs.badge2));
  ck('and a joined line keeps its chain showing without hovering', pairs.chainShown);

  // A group is a RUN of joins, so it is not limited to pairs. Joining the line
  // between two pairs merges them, which is how a bigger group is made.
  console.log('\ngroups bigger than two');
  const shape = () => page.evaluate(() => ({
    joins: (JSON.parse(localStorage.getItem('word-stamper-autosave') || '{}').joins || []).join(','),
    badges: [...document.querySelectorAll('#wordsArea .line')].map(e => e.dataset.group || '-'),
    marks: [...document.querySelectorAll('#wordsArea .line')].map(e =>
      (e.classList.contains('group-top') ? 'T' : '') +
      (e.classList.contains('grouped') ? 'g' : '-') +
      (e.classList.contains('group-end') ? 'E' : '')),
  }));
  // from the two pairs above, join line 2 to line 3: all four become one group
  await page.evaluate(() => document.querySelectorAll('#wordsArea .joinline')[1].click());
  await sleep(500);
  let sh = await shape();
  ck('joining across two pairs merges them into one group of four (' + sh.marks.join(' ') + ')',
     sh.joins === '0,1,2' && sh.marks.join(' ') === 'Tg g g gE' &&
     sh.badges[0] === '4 lines shown together');

  // now a group of exactly three, with the fourth line on its own
  await page.evaluate(() => document.querySelectorAll('#wordsArea .joinline')[2].click());
  await sleep(500);
  sh = await shape();
  ck('and dropping the last join leaves a group of three (' + sh.marks.join(' ') + ')',
     sh.joins === '0,1' && sh.marks.join(' ') === 'Tg g gE -' &&
     sh.badges[0] === '3 lines shown together');

  await page.evaluate(() => { document.getElementById('player').currentTime = 2.6; });
  await sleep(300);
  await page.evaluate(() => document.getElementById('previewBtn').click());
  await sleep(600);
  const pv3 = await page.evaluate(() => document.getElementById('previewText').innerText);
  ck('all three show while the second is being sung, and the fourth does not (' +
     JSON.stringify(pv3) + ')',
     /પહેલી/.test(pv3) && /બીજી/.test(pv3) && /ત્રીજી/.test(pv3) && !/ચોથી/.test(pv3));
  await page.keyboard.press('Escape'); await sleep(400);

  // back to the two pairs the rest of this suite expects
  await page.evaluate(() => document.querySelectorAll('#wordsArea .joinline')[1].click());
  await page.evaluate(() => document.querySelectorAll('#wordsArea .joinline')[2].click());
  await sleep(500);
  ck('and taking the middle join out splits it back into two pairs',
     (await shape()).joins === '0,2');

  console.log('\neach group has its own colour');
  // back to two pairs, then a third so three colours are in play
  await page.evaluate(() => {
    const bs = document.querySelectorAll('#wordsArea .joinline');
    if (!bs[0].classList.contains('on')) bs[0].click();
    if (!bs[2].classList.contains('on')) bs[2].click();
  });
  await sleep(500);
  const tint = await page.evaluate(() => [...document.querySelectorAll('#wordsArea .line')].map(e => ({
    cls: (e.className.match(/\bg\d\b/) || ['-'])[0],
    bg: getComputedStyle(e).backgroundColor,
    edge: getComputedStyle(e).borderLeftColor })));
  ck('both lines of a group share one colour (' + tint[0].cls + ')',
     tint[0].cls === 'g0' && tint[1].cls === 'g0' && tint[0].bg === tint[1].bg);
  ck('the next group gets a different one (' + tint[2].cls + ')',
     tint[2].cls === 'g1' && tint[2].bg !== tint[0].bg && tint[2].edge !== tint[0].edge);
  ck('the bracket matches its group', tint[0].edge === tint[1].edge);
  // stable, not random: the same grouping must give the same colours
  await page.reload(); await sleep(1300);
  const again = await page.evaluate(() => [...document.querySelectorAll('#wordsArea .line')]
    .map(e => (e.className.match(/\bg\d\b/) || ['-'])[0] + getComputedStyle(e).backgroundColor));
  ck('and a group keeps its colour across a reload, rather than rerolling',
     again.join('|') === tint.map(t => t.cls + t.bg).join('|'));

  // The colour answers "which lines come up together". Taking it away on the
  // line being worked on removed that answer exactly where you are looking.
  await page.evaluate(() => {
    const m = document.getElementById('stampMode');
    m.value = 'line'; m.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await page.evaluate(() => document.querySelectorAll('#wordsArea .word')[0].click());
  await sleep(500);
  const cur = await page.evaluate(() => {
    const ls = document.querySelectorAll('#wordsArea .line');
    const cs = getComputedStyle(ls[0]);
    return { isCursor: ls[0].classList.contains('cursor-line'),
             bg: cs.backgroundColor, ring: cs.boxShadow,
             partner: getComputedStyle(ls[1]).backgroundColor };
  });
  ck('the line being worked on is a cursor line', cur.isCursor);
  ck('and it keeps its group colour (' + cur.bg + ')', cur.bg === cur.partner);
  ck('marked as current with a ring instead', /inset/.test(cur.ring));
  await page.evaluate(() => {
    const m = document.getElementById('stampMode');
    m.value = 'word'; m.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await sleep(400);

  // the same colour reaches the timeline, where the line structure also lives
  const bands = await page.evaluate(() =>
    [...document.querySelectorAll('#tlBlocks .tl-block')].map(e => ({
      grouped: e.classList.contains('grouped'),
      band: getComputedStyle(e).borderTopColor })));
  ck('grouped lines carry their colour in the timeline too (' +
     bands.filter(x => x.grouped).length + ' blocks)',
     bands.length >= 4 && bands[0].grouped && bands[1].grouped &&
     bands[0].band === bands[1].band && bands[2].band !== bands[0].band);

  // hovering ⛓ says which two lines it affects
  await page.hover('#wordsArea .line .joinline');
  await sleep(300);
  const prev = await page.evaluate(() => [...document.querySelectorAll('#wordsArea .line')]
    .map(e => e.classList.contains('join-preview')));
  ck('hovering ⛓ outlines the two lines it joins (' + JSON.stringify(prev) + ')',
     prev[0] && prev[1] && !prev[2]);

  console.log('\nit is stored, and comes back');
  let d = await saved(page);
  ck('the joins are in the project (' + JSON.stringify(d.joins) + ')',
     Array.isArray(d.joins) && d.joins.join(',') === '0,2');
  await page.reload(); await sleep(1400);
  ck('and survive a reload', (await chains())[0].on && (await chains())[2].on);

  // the shape the kirtan-lyrics files use
  await page.evaluate(() => document.getElementById('menuBtn').click());
  await page.evaluate(() => document.getElementById('pasteDataBtn').click());
  await page.evaluate(p => { document.getElementById('dataText').value =
    JSON.stringify({ ...p, displayGroups: [[1, 2, 3], [4]] }); }, P);
  await page.evaluate(() => [...document.querySelectorAll('#dataBtns button')]
    .find(x => x.textContent.includes('Load now')).click());
  await sleep(600);
  ch = await chains();
  ck('displayGroups from a kirtan-lyrics file are understood',
     ch[0].on && ch[1].on && !ch[2].on);

  console.log('\nthe preview shows the group together');
  await page.evaluate(() => { document.getElementById('player').currentTime = 1.2; });
  await sleep(300);
  await page.evaluate(() => document.getElementById('previewBtn').click());
  await sleep(700);
  const pv = await page.evaluate(() => ({
    gj: document.getElementById('previewText').innerText,
    en: document.getElementById('previewTextEn').innerText }));
  ck('all three joined lines are on screen at once (' + JSON.stringify(pv.gj) + ')',
     /પહેલી/.test(pv.gj) && /બીજી/.test(pv.gj) && /ત્રીજી/.test(pv.gj) && !/ચોથી/.test(pv.gj));
  ck('and their English with them', /first/.test(pv.en) && /third/.test(pv.en));
  await page.keyboard.press('Escape'); await sleep(400);

  console.log('\nand the exporter draws it that way');
  // count the rows of text the renderer lays out, by reading the canvas
  const rowsAt = t => page.evaluate(async tt => {
    const c = document.getElementById('videoCanvas');
    document.getElementById('player').currentTime = tt;
    await new Promise(r => setTimeout(r, 450));
    const ctx = c.getContext('2d');
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    // which pixel rows carry any bright text at all
    const rows = [];
    for (let y = 0; y < c.height; y += 2) {
      let hit = 0;
      for (let x = 0; x < c.width; x += 4) {
        const i = (y * c.width + x) * 4;
        if (d[i] + d[i + 1] + d[i + 2] > 330) { hit++; if (hit > 2) break; }
      }
      rows.push(hit > 2);
    }
    // count the bands of consecutive text rows
    let bands = 0, inBand = false;
    for (const r of rows) { if (r && !inBand) bands++; inBand = r; }
    return bands;
  }, t);
  await page.evaluate(() => document.getElementById('videoBtn').click());
  await sleep(1200);
  await page.evaluate(() => {
    const s = document.getElementById('vidMotion');
    if (s) { s.value = 'cut'; s.dispatchEvent(new Event('change', { bubbles: true })); }
    const o = document.getElementById('vidOthers');
    if (o && o.checked) { o.checked = false; o.dispatchEvent(new Event('change', { bubbles: true })); }
    const e = document.getElementById('vidEnglish');
    if (e && e.checked) { e.checked = false; e.dispatchEvent(new Event('change', { bubbles: true })); }
  });
  await sleep(600);
  const grouped = await rowsAt(1.2);
  ck('a group of three draws as three bands of text (' + grouped + ')', grouped >= 3);

  // Each line of a group brings its own English with it: Gujarati 1, its
  // English, Gujarati 2, its English — not all the Gujarati and then all the
  // English, which made the reader pair them across a gap.
  await page.evaluate(() => {
    const e = document.getElementById('vidEnglish');
    if (!e.checked) { e.checked = true; e.dispatchEvent(new Event('change', { bubbles: true })); }
    // small English so the two sizes are told apart by band height
    const z = document.getElementById('vidEnSize');
    if (z) { z.value = 45; z.dispatchEvent(new Event('input', { bubbles: true })); }
    const m = document.getElementById('vidEnMatch');
    if (m && m.checked) { m.checked = false; m.dispatchEvent(new Event('change', { bubbles: true })); }
  });
  await sleep(700);
  const heights = await page.evaluate(async () => {
    const c = document.getElementById('videoCanvas');
    document.getElementById('player').currentTime = 1.2;
    await new Promise(r => setTimeout(r, 500));
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    const lit = [];
    for (let y = 0; y < c.height; y += 2) {
      let hit = 0;
      for (let x = 0; x < c.width; x += 4) {
        const i = (y * c.width + x) * 4;
        if (d[i] + d[i + 1] + d[i + 2] > 330) { hit++; if (hit > 2) break; }
      }
      lit.push(hit > 2);
    }
    const spans = []; let st = -1;
    lit.forEach((v, i) => { if (v && st < 0) st = i; if (!v && st >= 0) { spans.push((i - st) * 2); st = -1; } });
    return spans;
  });
  // with three joined lines and English on, the bands must alternate
  // tall (Gujarati) / short (English) rather than running tall,tall,tall
  const tall = heights.filter(h => h > 55).length, short = heights.filter(h => h <= 55).length;
  ck('each line is followed by its own English, not all of them at the end (' +
     JSON.stringify(heights) + ')',
     heights.length >= 6 && tall >= 3 && short >= 3 &&
     heights[0] > 55 && heights[1] <= 55 && heights[2] > 55 && heights[3] <= 55);
  // put the English back off — the check below counts Gujarati bands only
  await page.evaluate(() => {
    const e = document.getElementById('vidEnglish');
    if (e.checked) { e.checked = false; e.dispatchEvent(new Event('change', { bubbles: true })); }
  });
  await sleep(600);

  // now break the group and the same moment must draw one
  await page.evaluate(() => document.getElementById('videoClose').click());
  await sleep(500);
  await page.evaluate(() => {
    document.querySelectorAll('#wordsArea .joinline').forEach((b, i) => {
      if (b.classList.contains('on')) b.click();
    });
  });
  await sleep(500);
  ck('the chains are all off again', (await chains()).every(x => !x.on));
  await page.evaluate(() => document.getElementById('videoBtn').click());
  await sleep(1200);
  const alone = await rowsAt(1.2);
  ck('ungrouped, the same moment draws one (' + alone + ')', alone < grouped);
  await page.evaluate(() => document.getElementById('videoClose').click());
  await sleep(400);

  // A group takes the room of all its lines on the scrolling page. Every unit
  // used to get one slot — the height of the line being sung — so a couplet
  // read as one ran half a slot into the lines on either side of it.
  console.log('\nthe scrolling page makes room for a group');
  {
    const S = ['aaa bbb', 'ccc ddd', 'eee fff ggg', 'hhh iii', 'jjj kkk', 'lll mmm'];
    const SE = ['one two', 'three four', 'five six seven', 'eight nine', 'ten eleven', 'twelve thirteen'];
    const SP = { app: 'word-stamper', v: 1, lyrics: S.join('\n'), english: SE.join('\n'), joins: [2],
      words: S.flatMap((t, l) => t.split(' ').map((w, k) => ({ t: w, l, s: 1 + l * 1.4 + k * 0.4 }))) };
    await page.evaluate(() => document.getElementById('menuBtn').click());
    await page.evaluate(() => document.getElementById('pasteDataBtn').click());
    await page.evaluate(p => { document.getElementById('dataText').value = JSON.stringify(p); }, SP);
    await page.evaluate(() => [...document.querySelectorAll('#dataBtns button')]
      .find(x => x.textContent.includes('Load now')).click());
    await sleep(500);
    await page.evaluate(() => document.getElementById('videoBtn').click());
    await sleep(800);
    await page.evaluate(() => {
      const set = (id, v) => { const e = document.getElementById(id);
        if (e.type === 'checkbox') e.checked = v; else e.value = v;
        e.dispatchEvent(new Event('input', { bubbles: true }));
        e.dispatchEvent(new Event('change', { bubbles: true })); };
      set('vidMotion', 'scroll'); set('vidEnglish', true); set('vidNextLine', true); set('vidVisible', 7);
    });
    await sleep(500);
    // before the couplet, while it is sung, and after it
    let closest = Infinity, most = 0, tallest = 0;
    for (const t of [2.2, 3.0, 3.7, 4.5, 5.6, 6.9, 8.3]) {
      const boxes = await page.evaluate(async tt => {
        document.getElementById('player').currentTime = tt;
        await new Promise(r => setTimeout(r, 900));
        return (window.__vidDebug && window.__vidDebug.boxes) || [];
      }, t);
      const b = boxes.slice().sort((x, y) => x.top - y.top);
      for (let i = 1; i < b.length; i++) closest = Math.min(closest, b[i].top - b[i - 1].bottom);
      most = Math.max(most, b.length);
      const hs = b.map(x => x.bottom - x.top);
      if (hs.length > 1) tallest = Math.max(tallest, Math.max(...hs) / Math.min(...hs));
    }
    ck('the couplet stands as one block twice the height of a line (' + tallest.toFixed(2) + '×)',
       tallest > 1.6);
    ck('and at every moment nothing on the page overlaps (closest gap ' + closest + 'px, up to ' +
       most + ' blocks on screen)', most >= 3 && closest >= 0);
    await page.evaluate(() => document.getElementById('videoClose').click());
    await sleep(400);
  }

  ck('no page errors' + (errs.length ? ': ' + errs[0] : ''), errs.length === 0);
  console.log(`\n${pass} passed, ${fail} failed\n`);
  await Promise.race([b.close().catch(() => {}), sleep(5000)]);
  try { const pr = b.process(); if (pr) pr.kill('SIGKILL'); } catch (e) {}
  fs.rmSync(TMP, { recursive: true, force: true });
  // exitCode, not exit(): console.log to a pipe is async, and exiting
  // outright can drop the summary line run-all.js reads
  process.exitCode = fail ? 1 : 0;
})();
