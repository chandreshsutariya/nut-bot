/*
 * Chrome layout: the size rail, the header readout, and the file name.
 *   cd audio/tests && node layout.test.js
 *
 * The rail is fixed to the right edge of the viewport, so it is the kind of
 * thing that silently covers a button at some other window size — these
 * checks measure real rectangles at both a desktop and a phone width.
 */
const puppeteer = require('puppeteer-core');
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const HTML = 'file://' + path.resolve(__dirname, '..', 'stamper.html');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'stamper-lay-'));
const WAV = path.join(TMP, 'tone.wav');
(function () {
  const sr = 8000, n = sr * 3, d = Buffer.alloc(n * 2);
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

const L = ['aaa bbb ccc', 'ddd eee fff'];
// English lines included: the folder export only writes the per-language SRTs
// when there are some, and that is what proves the English one still ships
// after its own button was removed
const P = { app: 'word-stamper', v: 1, lyrics: L.join('\n'),
  english: ['one two three', 'four five six'].join('\n'),
  words: L.flatMap((t, l) => t.split(' ').map((w, k) => ({ t: w, l, s: 0.2 + l * 0.9 + k * 0.25 }))) };

// which of these controls the rail is sitting on top of
const RAIL_CLEAR = ['menuBtn', 'lyrics', 'loadWordsBtn', 'sideBtn', 'timelineBtn',
                    'hdrStats', 'previewBtn', 'videoBtn', 'stampBtn', 'clock', 'themeBtn'];
const railHits = page => page.evaluate(ids => {
  const rail = document.getElementById('sizeRail').getBoundingClientRect();
  const hit = [];
  for (const id of ids) {
    const el = document.getElementById(id);
    if (!el || !el.getClientRects().length) continue;
    const r = el.getBoundingClientRect();
    if (r.right > rail.left + 1 && r.left < rail.right - 1 &&
        r.bottom > rail.top + 1 && r.top < rail.bottom - 1) hit.push(id);
  }
  return { hit, w: Math.round(rail.width), shown: getComputedStyle(
    document.getElementById('sizeRail')).display !== 'none' };
}, RAIL_CLEAR);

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

  console.log('\nthe size rail');
  const empty = await page.evaluate(() =>
    getComputedStyle(document.getElementById('sizeRail')).display);
  ck('hidden with no words loaded', empty === 'none');

  await page.click('#menuBtn'); await page.click('#pasteDataBtn');
  await page.evaluate(p => { document.getElementById('dataText').value = JSON.stringify(p); }, P);
  await page.evaluate(() => [...document.querySelectorAll('#dataBtns button')]
    .find(x => x.textContent.includes('Load now')).click());
  await sleep(400);
  await (await page.$('#audioFile')).uploadFile(WAV);
  await sleep(900);

  let r = await railHits(page);
  ck('appears once there are words, and is thin (' + r.w + 'px)', r.shown && r.w <= 40);
  ck('covers nothing at 1400px' + (r.hit.length ? ': ' + r.hit.join(',') : ''), r.hit.length === 0);

  // it drives the lyric size, and remembers it
  await page.evaluate(() => { const s = document.getElementById('sizeSlider');
    s.value = 46; s.dispatchEvent(new Event('input', { bubbles: true })); });
  await sleep(250);
  const sized = await page.evaluate(() => ({
    varv: getComputedStyle(document.documentElement).getPropertyValue('--word-size').trim(),
    px: Math.round(parseFloat(getComputedStyle(document.querySelector('.word .txt')).fontSize)),
    label: document.getElementById('sizeVal').textContent }));
  ck('dragging it resizes the lyrics (' + sized.varv + ', drawn at ' + sized.px + 'px)',
     sized.varv === '46px' && sized.px >= 44 && sized.label === '46');
  await page.reload(); await sleep(900);
  const kept = await page.evaluate(() => ({
    varv: getComputedStyle(document.documentElement).getPropertyValue('--word-size').trim(),
    val: document.getElementById('sizeSlider').value }));
  ck('the size survives a reload (' + kept.varv + ')', kept.varv === '46px' && kept.val === '46');
  await page.evaluate(() => document.getElementById('sizeRail')
    .dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
  await sleep(250);
  const reset = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--word-size').trim());
  ck('double-clicking the rail resets it (' + reset + ')', reset === '24px');

  console.log('\nat a phone width');
  await page.setViewport({ width: 414, height: 820, deviceScaleFactor: 2, isMobile: true, hasTouch: true });

  await sleep(600);
  r = await railHits(page);
  ck('still there, still thin (' + r.w + 'px)', r.shown && r.w <= 40);
  ck('covers nothing at 414px' + (r.hit.length ? ': ' + r.hit.join(',') : ''), r.hit.length === 0);
  await page.setViewport({ width: 1400, height: 900 });
  await sleep(500);

  console.log('\nthe header');
  const hdr = await page.evaluate(() => {
    const bar = document.getElementById('audioBar');
    const txt = bar.innerText;
    const n = (txt.match(/tone\.wav/g) || []).length;
    const s = document.getElementById('hdrStats').getBoundingClientRect();
    const t = document.getElementById('timelineBtn').getBoundingClientRect();
    const c = document.getElementById('clock').getBoundingClientRect();
    return { n, statsRight: Math.round(s.right), statsLeft: Math.round(s.left),
             clockRight: Math.round(c.right), tlLeft: Math.round(t.left),
             barRight: Math.round(bar.getBoundingClientRect().right),
             stamped: document.getElementById('statStamped').textContent,
             total: document.getElementById('statWords').textContent,
             bar: document.getElementById('statBar').style.width };
  });
  ck('the file name appears once, not twice (' + hdr.n + ')', hdr.n === 1);
  ck('the counts sit after the clock and before the buttons on the right',
     hdr.statsRight <= hdr.tlLeft + 1 && hdr.statsLeft > hdr.clockRight);
  ck('and read stamped-out-of-total (' + hdr.stamped + '/' + hdr.total + ', bar ' + hdr.bar + ')',
     hdr.stamped === '6' && hdr.total === '6' && hdr.bar === '100%');
  ck('audio duration is gone from the sidebar',
     await page.evaluate(() => !document.getElementById('statDur')));

  // the bar tracks a change
  await page.evaluate(() => document.querySelectorAll('#wordsArea .delline')[0].click());
  await sleep(400);
  const half = await page.evaluate(() => ({ s: document.getElementById('statStamped').textContent,
    bar: document.getElementById('statBar').style.width }));
  ck('clearing a line moves the progress bar (' + half.s + '/6, ' + half.bar + ')',
     half.s === '3' && half.bar === '50%');

  console.log('\nthe stamping actions live in the bar');
  const inBar = id => page.evaluate(i =>
    !!document.getElementById('audioBar').contains(document.getElementById(i)), id);
  ck('⏱ STAMP is in the top bar', await inBar('stampBtn'));
  ck('🤖 Auto stamp is too', await inBar('autoStampBtn'));
  ck('auto stamp is hidden without a server',
     await page.evaluate(() => getComputedStyle(document.getElementById('autoStampBtn')).display === 'none'));

  // the whole point of moving it: it used to vanish with the panel
  await page.evaluate(() => document.getElementById('sideBtn').click());
  await sleep(500);
  const collapsed = await page.evaluate(() => {
    const r = document.getElementById('stampBtn').getBoundingClientRect();
    return { vis: r.width > 0 && r.height > 0, left: Math.round(r.left),
             side: Math.round(document.getElementById('sidebar').getBoundingClientRect().right) };
  });
  ck('it is still there with the settings panel collapsed', collapsed.vis && collapsed.left > collapsed.side);
  await page.evaluate(() => { document.getElementById('player').currentTime = 1.05;
    document.querySelectorAll('#wordsArea .delline')[1].click(); });
  await sleep(400);
  const wasStamped = await page.evaluate(() =>
    document.querySelectorAll('#wordsArea .word.stamped').length);
  await page.evaluate(() => document.getElementById('stampBtn').click());
  await sleep(300);
  const nowStamped = await page.evaluate(() =>
    document.querySelectorAll('#wordsArea .word.stamped').length);
  ck('and clicking it still stamps (' + wasStamped + ' -> ' + nowStamped + ')', nowStamped === wasStamped + 1);
  await page.evaluate(() => document.getElementById('sideBtn').click());
  await sleep(400);

  // served by stamper_server.py, the auto-stamp button appears with its section
  console.log('\nwith a server answering /api/health');
  const html = fs.readFileSync(path.resolve(__dirname, '..', 'stamper.html'), 'utf8');
  const srv = http.createServer((rq, rs) => {
    if (rq.url.startsWith('/api/health')) {
      rs.writeHead(200, { 'Content-Type': 'application/json' });
      rs.end(JSON.stringify({ ok: true, user: 'someone@example.com' }));
    } else {
      rs.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      rs.end(html);
    }
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  await page.goto('http://127.0.0.1:' + srv.address().port + '/');
  await sleep(900);
  const served = await page.evaluate(() => ({
    btn: getComputedStyle(document.getElementById('autoStampBtn')).display !== 'none',
    section: getComputedStyle(document.getElementById('autoSection')).display !== 'none',
    logout: getComputedStyle(document.getElementById('logoutBtn')).display !== 'none',
    inBar: document.getElementById('audioBar').contains(document.getElementById('autoStampBtn')) }));
  ck('the auto stamp button appears in the bar', served.btn && served.inBar);
  ck('...alongside its settings in the panel', served.section);
  ck('...and the logout button, since the server named a user', served.logout);
  srv.close();

  console.log('\nthe ⋮ menu');
  await page.goto(HTML); await sleep(600);
  await page.evaluate(() => document.getElementById('menuBtn').click());
  await sleep(400);
  const menu = await page.evaluate(() => {
    const p = document.getElementById('menuPanel'), pr = p.getBoundingClientRect();
    const pad = parseFloat(getComputedStyle(p).paddingRight);
    const out = [...p.querySelectorAll('button, .filelabel, select')]
      .filter(e => e.getBoundingClientRect().width > 0)
      .filter(e => e.getBoundingClientRect().right > pr.right - pad + 1)
      .map(e => e.id || e.textContent.trim().slice(0, 20));
    return { out, scroll: p.scrollWidth, client: p.clientWidth,
             // the SRT languages the Export popup offers, word by word and line by line
             ...(() => {
               document.querySelector('#exportModal input[name="exFile"][value="srt"]').click();
               const seen = () => [...document.querySelectorAll('#exportModal input[name="exLang"]')]
                 .filter(r => !r.closest('label').hidden).map(r => r.value);
               document.querySelector('#exportModal input[name="exTiming"][value="word"]').click();
               const word = seen();
               document.querySelector('#exportModal input[name="exTiming"][value="line"]').click();
               const line = seen();
               return { en: word.includes('en') || line.includes('en'), gj: line.includes('gj') };
             })(),
             times: !!document.getElementById('showTimes') };
  });
  ck('nothing runs off the panel\'s right edge' + (menu.out.length ? ': ' + menu.out.join(',') : ''),
     menu.out.length === 0 && menu.scroll <= menu.client);
  ck('no English-only SRT is offered (asked to go), a Gujarati-only one is', !menu.en && menu.gj);
  ck('and the stamped-times tick box left with it', !menu.times);
  await page.keyboard.press('Escape'); await sleep(300);

  console.log('\nstamped times');
  await page.evaluate(() => document.getElementById('menuBtn').click());
  await page.evaluate(() => document.getElementById('pasteDataBtn').click());
  await page.evaluate(p => { document.getElementById('dataText').value = JSON.stringify(p); }, P);
  await page.evaluate(() => [...document.querySelectorAll('#dataBtns button')]
    .find(x => x.textContent.includes('Load now')).click());
  await sleep(500);
  const placed = await page.evaluate(() => {
    const bar = document.getElementById('audioBar');
    const t = document.getElementById('timesBtn'), tl = document.getElementById('timelineBtn');
    return { inBar: bar.contains(t),
             beside: Math.abs(t.getBoundingClientRect().right - tl.getBoundingClientRect().left) < 40,
             notRail: !document.getElementById('sizeRail').contains(t) };
  });
  ck('the times toggle sits in the bar beside 🎞 Timeline',
     placed.inBar && placed.beside && placed.notRail);
  // an icon on its own would be a second ⏱, two buttons along from STAMP
  const named = await page.evaluate(() =>
    document.getElementById('timesBtn').innerText.replace(/\s+/g, ' ').trim());
  ck('and it is named, not just an icon (' + JSON.stringify(named) + ')', /times/i.test(named));
  const timeState = () => page.evaluate(() => ({
    body: document.body.classList.contains('show-times'),
    on: document.getElementById('timesBtn').classList.contains('on'),
    aria: document.getElementById('timesBtn').getAttribute('aria-pressed'),
    op: getComputedStyle(document.querySelector('.word.stamped .time')).opacity,
    txt: document.querySelector('.word.stamped .time').textContent }));
  const off = await timeState();
  ck('times are hidden to start with (' + off.op + ')', !off.body && off.op === '0' && off.aria === 'false');
  await page.evaluate(() => document.getElementById('timesBtn').click());
  await sleep(350);
  const on = await timeState();
  ck('the button shows every stamped time (' + on.txt + ')',
     on.body && on.on && on.aria === 'true' && on.op === '1' && /^\d+\.\d+s$/.test(on.txt));
  await page.evaluate(() => document.body.focus());
  await page.keyboard.press('KeyT'); await sleep(300);
  ck('T turns them off again', !(await timeState()).body);
  await page.keyboard.press('KeyT'); await sleep(300);
  await page.reload(); await sleep(1000);
  ck('the choice survives a reload', (await timeState()).body);

  console.log('\nthe folder export still carries an English SRT');
  {
    const DL = fs.mkdtempSync(path.join(os.tmpdir(), 'stamper-dl-'));
    const cdp = await page.target().createCDPSession();
    await cdp.send('Browser.setDownloadBehavior',
      { behavior: 'allow', downloadPath: DL, eventsEnabled: true });
    await page.evaluate(() => document.getElementById('menuBtn').click());
    await exportAs(page, ['zip']);
    let zip = null;
    for (let i = 0; i < 40 && !zip; i++) {
      await sleep(250);
      const f = fs.readdirSync(DL).filter(x => x.endsWith('.zip'));
      if (f.length) { const st = fs.statSync(path.join(DL, f[0]));
        if (st.size > 200) zip = fs.readFileSync(path.join(DL, f[0])); }
    }
    const has = n => zip && zip.includes(Buffer.from(n));
    ck('the .zip downloads (' + (zip ? zip.length + ' bytes' : 'never arrived') + ')', !!zip);
    ck('it holds the line, Gujarati and English SRTs',
       has('_lines.srt') && has('_gujarati.srt') && has('_english.srt'));
    ck('and the project file', has('_project.json'));
    fs.rmSync(DL, { recursive: true, force: true });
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
