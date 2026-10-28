/*
 * Auto stamping hears when every letter is sung, and a word it stamped keeps
 * that. An English word that starts inside a Gujarati word — "narayan" in
 * સ્વામિનારાયણ — lights on the letter the aligner heard, not on an estimate.
 *   cd audio/tests && node letters.test.js
 *
 * The letter times are real, copied from the aligner's run on Jay Divya
 * Murti Ghanshyam (each line moved earlier as a whole, so the test audio can
 * be short), so this needs no model.
 */
const puppeteer = require('puppeteer-core');
const path = require('path');
const fs = require('fs');
const os = require('os');

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const HTML = 'file://' + path.resolve(__dirname, '..', 'stamper.html');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'stamper-letters-'));
const WAV = path.join(TMP, 'tone.wav');
(function () {
  const sr = 8000, n = sr * 36, d = Buffer.alloc(n * 2);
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

// what the aligner wrote for lines 3, 11 and 44 of the song
const REAL = [
  { shift: 0, end: 21.435, words: [
    { t: 'સ્વામિનારાયણ', s: 17.192, r: 'svaaminaaraayanna', o: [17.19, 17.27, 17.33, 17.39, 17.49, 17.57, 17.71, 17.81, 17.99, 18.21, 18.31, 18.53, 18.73, 18.81, 18.93, 18.99, 19.07] },
    { t: 'ભગવાન,', s: 19.253, r: 'bhagavaana', o: [19.25, 19.27, 19.35, 19.53, 19.61, 19.77, 19.85, 20.37, 20.53, 20.61] },
    { t: 'તમને', s: 20.774, r: 'tamane', o: [20.77, 20.87, 21.03, 21.11, 21.29, 21.41] }] },
  { shift: 45, end: 71.169, words: [
    // stamped before its first letter: the line start was pulled back onto
    // the singer's breath, which leaves the letters where they were heard
    { t: 'મૂર્તિમાં', s: 67.22, r: 'muurtimaam', o: [67.31, 67.39, 67.49, 67.59, 67.83, 67.91, 68.09, 68.15, 68.23, 68.25] },
    { t: 'સુખ', s: 68.347, r: 'sukha', o: [68.35, 68.45, 68.59, 68.63, 68.71] },
    { t: 'છે', s: 68.867, r: 'che', o: [68.87, 68.93, 69.03] },
    { t: 'અપરંપારા,', s: 69.487, r: 'aparampaaraa', o: [69.49, 69.69, 69.77, 69.93, 70.01, 70.17, 70.45, 70.55, 70.81, 70.99, 71.07, 71.15] }] },
  { shift: 240, end: 273.807, words: [
    { t: 'દાસાનુદાસને', s: 270.144, r: 'daasaanudaasane', o: [270.14, 270.2, 270.28, 270.42, 270.52, 270.7, 270.88, 270.96, 271.12, 271.21, 271.29, 271.41, 271.51, 271.65, 271.77] },
    { t: 'પ્યારા', s: 272.126, r: 'pyaaraa', o: [272.13, 272.21, 272.27, 272.35, 272.45, 272.53, 272.59] },
    { t: 'ઘનશ્યામ;', s: 272.666, r: 'ghanashyaama', o: [272.67, 272.71, 272.75, 272.93, 273.01, 273.17, 273.21, 273.25, 273.33, 273.53, 273.71, 273.79] }] }
];
const mv = (x, d) => +(x - d).toFixed(3);
const P = {
  app: 'word-stamper', v: 1, mode: 'word',
  lyrics: REAL.map(L => L.words.map(w => w.t).join(' ')).join('\n'),
  english: ['Swami narayan Bhagwan, tamane', 'Murti ma sukh chhe aparampara,',
            'Dasanudas ne pyara Ghanshyam;'].join('\n'),
  ends: Object.fromEntries(REAL.map((L, l) => [l, mv(L.end, L.shift)])),
  words: REAL.flatMap((L, l) => L.words.map(w =>
    ({ t: w.t, l, s: mv(w.s, L.shift), r: w.r, o: w.o.map(x => mv(x, L.shift)) })))
};

const load = async (page, proj) => {
  await page.evaluate(() => document.getElementById('menuPanel').classList.remove('open'));
  await page.evaluate(() => document.getElementById('menuBtn').click());
  await page.evaluate(() => document.getElementById('pasteDataBtn').click());
  await page.evaluate(p => { document.getElementById('dataText').value = JSON.stringify(p); }, proj);
  await page.evaluate(() => [...document.querySelectorAll('#dataBtns button')]
    .find(x => x.textContent.includes('Load now')).click());
  await sleep(700);
};
const en = page => page.evaluate(() => Object.fromEntries(
  [...document.querySelectorAll('#wordsArea .enw')].map(e =>
    [e.firstChild.textContent.replace(/[,;]$/, ''), e.querySelector('.time').textContent])));
const saved = page => page.evaluate(() =>
  JSON.parse(localStorage.getItem('word-stamper-autosave') || '{}').words || []);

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
  await load(page, P);
  await (await page.$('#audioFile')).uploadFile(WAV);
  await sleep(1200);

  console.log('\nan English word inside a Gujarati word lights where it was heard');
  let t = await en(page);
  // the aligner heard the n of "naaraayanna" at 17.71; the estimate, from
  // the letters alone, would put it at 17.95
  ck('"narayan" is on the n the aligner heard in સ્વામિનારાયણ (' + t.narayan + ')',
     t.narayan === '17.71s');
  ck('"ma" on the m of મૂર્તિમાં (' + t.ma + ')', t.ma === '23.09s');
  ck('"ne" on the n of દાસાનુદાસને (' + t.ne + ')', t.ne === '31.65s');
  ck('the words that start a Gujarati word keep its stamp (' +
     [t.Swami, t.Murti, t.Dasanudas, t.Bhagwan].join(' ') + ')',
     t.Swami === '17.19s' && t.Murti === '22.22s' && t.Dasanudas === '30.14s' && t.Bhagwan === '19.25s');

  // the timeline says which is which
  const open = await page.evaluate(() =>
    document.getElementById('timelinePanel').classList.contains('show'));
  if (!open) await page.evaluate(() => document.getElementById('timelineBtn').click());
  await sleep(800);
  const tip = w => page.evaluate(x => {
    const el = [...document.querySelectorAll('#tlBlocks .tl-enw')].find(e => e.textContent === x);
    return el ? el.title : '';
  }, w);
  ck('the timeline says "narayan" is where it was heard', /the letter it is sung on/.test(await tip('narayan')));
  ck('and that "Swami" follows its Gujarati word', /follows the Gujarati/.test(await tip('Swami')));

  console.log('\nkept with the project');
  let sw = await saved(page);
  ck('the autosave keeps every word\'s letters (' + sw.filter(w => w.r).length + ' of ' + sw.length + ')',
     sw.length === 10 && sw.every(w => w.r && w.o && w.o.length === w.r.length));
  ck('and where the aligner put each word', sw.every(w => w.a === w.s));
  await page.reload(); await sleep(1500);
  t = await en(page);
  ck('a reload brings it all back (' + t.narayan + ', ' + t.ma + ', ' + t.ne + ')',
     t.narayan === '17.71s' && t.ma === '23.09s' && t.ne === '31.65s');

  // and in the kirtan-lyrics shape
  const DL = fs.mkdtempSync(path.join(os.tmpdir(), 'stamper-lt-'));
  const cdp = await page.target().createCDPSession();
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL });
  await page.evaluate(() => document.getElementById('menuBtn').click());
  await exportAs(page, ['json']);
  let out = null;
  for (let i = 0; i < 30 && !out; i++) {
    await sleep(200);
    const f = fs.readdirSync(DL).filter(x => x.endsWith('.json'));
    if (f.length) { const s = fs.readFileSync(path.join(DL, f[0]), 'utf8');
      if (s.length > 50) { try { out = JSON.parse(s); } catch (e) {} } }
  }
  const kw = out ? out.lines[0].words[0] : {};
  ck('the kirtan file carries them too (' + kw.letters + ', ' +
     (kw.letterStarts || []).length + ' times)',
     kw.letters === 'svaaminaaraayanna' && kw.letterStarts.length === 17 &&
     kw.letterStarts[6] === 17.71 && kw.alignedStart === 17.192);
  await page.keyboard.press('Escape');
  await load(page, out);
  t = await en(page);
  ck('and reading it back keeps "narayan" where it was heard (' + t.narayan + ')',
     t.narayan === '17.71s');
  fs.rmSync(DL, { recursive: true, force: true });

  console.log('\nonly while the stamp is where the aligner put it');
  const restamp = async (k, at) => {
    await page.evaluate(x => { document.getElementById('player').currentTime = x; }, at);
    await sleep(250);
    await page.evaluate(i => document.querySelectorAll('#wordsArea .word')[i].click(), k);
    await sleep(200);
    await page.evaluate(() => {
      const r = document.getElementById('restampMode');
      if (!r.checked) { r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })); }
      document.body.focus();
    });
    await page.keyboard.press('KeyM'); await sleep(450);
    return (await saved(page))[k].s;
  };
  let s0 = await restamp(0, 17.30);
  t = await en(page);
  ck('a nudge (' + s0 + 's) leaves "narayan" where it was heard (' + t.narayan + ')',
     Math.abs(s0 - 17.192) < 0.3 && t.narayan === '17.71s');
  s0 = await restamp(0, 17.62);
  t = await en(page);
  // moved further than a nudge: the aligner had this word wrong, so its
  // letters cannot be trusted — the estimate takes over, inside the new span
  ck('moved further (' + s0 + 's), it is estimated instead (' + t.narayan + ')',
     Math.abs(s0 - 17.192) > 0.3 && t.narayan !== '17.71s' &&
     parseFloat(t.narayan) > s0 && parseFloat(t.narayan) < 19.25);
  const tipNow = await tip('narayan');
  ck('and the timeline says it follows the Gujarati again',
     /follows the Gujarati/.test(tipNow) && !/the letter it is sung on/.test(tipNow));
  sw = await saved(page);
  ck('the letters themselves are kept, against the stamp going back',
     sw[0].r === 'svaaminaaraayanna' && sw[0].a === 17.192);
  s0 = await restamp(0, 17.19);
  t = await en(page);
  ck('and when it does, "narayan" is back on its n (' + t.narayan + ')', t.narayan === '17.71s');

  // a letter can only light between its word's stamp and the next one
  const tight = JSON.parse(JSON.stringify(P));
  tight.words[1].s = 17.6;                 // ભગવાન stamped before narayan's n
  await load(page, tight);
  t = await en(page);
  ck('a letter heard after the next word starts is not used (' + t.narayan + ')',
     t.narayan !== '17.71s' && parseFloat(t.narayan) < 17.6);

  console.log('\nthe letters belong to the spelling');
  await load(page, P);
  await page.evaluate(() => {
    const e = document.getElementById('lyrics');
    e.value = e.value.replace('પ્યારા', 'પ્યારો');
    e.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await sleep(900);
  sw = await saved(page);
  const byText = x => sw.find(w => w.t === x) || {};
  ck('a word whose spelling changed loses them', byText('પ્યારો').t && !byText('પ્યારો').r);
  ck('the words around it keep theirs', byText('દાસાનુદાસને').r === 'daasaanudaasane' &&
     byText('ઘનશ્યામ;').r === 'ghanashyaama' && byText('સ્વામિનારાયણ').r === 'svaaminaaraayanna');
  t = await en(page);
  ck('so "ne" is still where it was heard (' + t.ne + ')', t.ne === '31.65s');

  console.log('\nwithout them, or with bad ones, nothing changes');
  const bare = JSON.parse(JSON.stringify(P));
  bare.words.forEach(w => { delete w.r; delete w.o; });
  await load(page, bare);
  const est = await en(page);
  ck('a hand-stamped project estimates, as before (' + est.narayan + ')',
     est.narayan !== '17.71s' && parseFloat(est.narayan) > 17.192 && parseFloat(est.narayan) < 19.253);
  const broken = JSON.parse(JSON.stringify(P));
  broken.words[0].o = broken.words[0].o.slice(0, 5);          // one time per letter, or none
  broken.words[3].o = broken.words[3].o.map(() => 'x');
  await load(page, broken);
  t = await en(page);
  ck('letters that do not fit their word are ignored (' + t.narayan + ', ' + t.ma + ')',
     t.narayan === est.narayan && t.ma === est.ma);

  ck('no page errors' + (errs.length ? ': ' + errs[0] : ''), errs.length === 0);
  console.log(`\n${pass} passed, ${fail} failed\n`);
  await Promise.race([b.close().catch(() => {}), sleep(5000)]);
  try { const pr = b.process(); if (pr) pr.kill('SIGKILL'); } catch (e) {}
  fs.rmSync(TMP, { recursive: true, force: true });
  // exitCode, not exit(): console.log to a pipe is async, and exiting
  // outright can drop the summary line run-all.js reads
  process.exitCode = fail ? 1 : 0;
})();
