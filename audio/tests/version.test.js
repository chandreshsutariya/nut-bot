/*
 * The version under the title, and the What's new list behind it: the label
 * is the newest entry's, the list runs newest first with this version open
 * and the rest folded, every change a note of its own under a heading, Esc
 * closes it, and the shareable copy has it too — without the notes about
 * what only the hosted app does. Served (a stand-in server handing over the
 * real sung_lyrics_versions.py list), the sung-lyrics tool's versions get a
 * tab of their own, and its version shows under the lyrics switch.
 *   cd audio/tests && node version.test.js
 */
const puppeteer = require('puppeteer-core'); const path = require('path');
const http = require('http'); const fs = require('fs'); const { execFileSync } = require('child_process');
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const ROOT = path.resolve(__dirname, '..');
const FULL = 'file://' + path.join(ROOT, 'stamper.html');
const SHARE = 'file://' + path.join(ROOT, 'word-stamper.html');
let pass = 0, fail = 0;
const ck = (n, o) => { console.log((o ? '  PASS ' : '  FAIL ') + n); o ? pass++ : fail++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

// what the open dialog shows: each version's number, date, title, whether it
// is open, its headings, its notes, and the count it gives
const shown = page => page.evaluate(() =>
  [...document.querySelectorAll('#versionsBody .ver')].map(s => ({
    v: s.querySelector('h3').firstChild.textContent, now: s.classList.contains('now'), open: s.open,
    date: s.querySelector('.ver-date').textContent, title: s.querySelector('.ver-title').textContent,
    count: s.querySelector('.ver-count').textContent,
    heads: [...s.querySelectorAll('h4')].map(h => h.textContent),
    notes: [...s.querySelectorAll('li')].map(l => l.textContent),
    refs: [...s.querySelectorAll('.ver-ref')].map(p => p.textContent) })));
const read = async page => { await page.evaluate(() => document.getElementById('versionBtn').click()); return shown(page); };
const isOpen = page => page.evaluate(() => document.getElementById('versionsModal').classList.contains('show'));
const newestFirst = vers => {
  const nums = vers.map(x => x.v.slice(1).split('.').map(Number));
  return nums.every((n, i) => i === 0 || n[0] < nums[i - 1][0] || (n[0] === nums[i - 1][0] && n[1] < nums[i - 1][1]));
};

(async () => {
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', defaultViewport: { width: 1400, height: 900 } });
  const page = await b.newPage(); const errs = [];
  page.on('pageerror', e => errs.push(e.message));

  console.log('\nthe app');
  await page.goto(FULL);
  const label = await page.evaluate(() => document.getElementById('versionBtn').textContent);
  const box = await page.evaluate(() => {
    const t = document.querySelector('#topRow h1').getBoundingClientRect(), v = document.getElementById('versionBtn').getBoundingClientRect();
    return { below: v.top >= t.bottom - 2, left: v.left < 120 };
  });
  ck('the version shows under the title, at the top left (' + label + ')', /^v\d+\.\d+$/.test(label) && box.below && box.left);
  const vers = await read(page); await sleep(300);
  ck('clicking it opens What\'s new', await isOpen(page));
  ck('the label is the newest version\'s', vers.length && label === vers[0].v);
  ck('this version comes first, marked and open; every other one is folded',
    vers[0].now && vers[0].open && /this version/.test(vers[0].date) && vers.slice(1).every(x => !x.now && !x.open));
  ck('newest first, every one numbered higher than the next', newestFirst(vers));
  ck('every version has a date, a title and what it brought (' + vers.length + ' versions)',
    vers.length >= 11 && vers.every(x => x.date && x.title && x.notes.length));
  ck('the oldest is v1.0', vers[vers.length - 1].v === 'v1.0');
  const total = vers.reduce((n, x) => n + x.notes.length, 0);
  ck('detailed: each change a note of its own (' + total + ' in all, none under 25 characters)',
    total >= 150 && vers.every(x => x.notes.every(n => n.length >= 25)));
  ck('a version that brought several kinds of change lists them under headings',
    vers.filter(x => x.notes.length > 6).every(x => x.heads.length >= 2));
  ck('each says how many changes it brought', vers.every(x => x.count === x.notes.length + (x.notes.length === 1 ? ' change' : ' changes')));
  ck('the dialog has no tabs without the server', await page.evaluate(() =>
    getComputedStyle(document.getElementById('versionTabs')).display === 'none'));
  // open a folded one
  await page.evaluate(() => document.querySelectorAll('#versionsBody .ver')[3].querySelector('summary').click()); await sleep(200);
  const v4 = await page.evaluate(() => {
    const s = document.querySelectorAll('#versionsBody .ver')[3], li = s.querySelector('li');
    return { open: s.open, seen: !!li && li.getBoundingClientRect().height > 0 };
  });
  ck('clicking a folded version opens it, and its notes show', v4.open && v4.seen);
  await page.keyboard.press('Escape'); await sleep(300);
  ck('Esc closes it', !(await isOpen(page)));
  await page.click('#versionBtn'); await sleep(300);
  ck('it opens again on this version, the rest folded', await page.evaluate(() =>
    [...document.querySelectorAll('#versionsBody .ver')].every((s, k) => s.open === (k === 0))));
  await page.click('#versionsClose'); await sleep(300);
  ck('so does ×', !(await isOpen(page)));

  console.log('\nthe shareable copy');
  await page.goto(SHARE);
  const slabel = await page.evaluate(() => document.getElementById('versionBtn').textContent);
  ck('the same version (' + slabel + ')', slabel === label);
  const svers = await read(page);
  const all = JSON.stringify(svers);
  ck('the same versions', svers.map(x => x.v).join() === vers.map(x => x.v).join());
  ck('none of it names auto stamping, the server\'s doings or the sung-lyrics tab',
    !/auto[- ]?stamp|on the server|sign-in|sung lyrics v|tab for the sung/i.test(all));
  ck('every version still says what it brought', svers.every(x => x.notes.length && x.title));
  ck('what the rest brought is there', JSON.stringify(svers.find(x => x.v === 'v2.1')) === JSON.stringify(vers.find(x => x.v === 'v2.1')));
  ck('no tabs, no sung-lyrics version', await page.evaluate(() =>
    !document.getElementById('versionTabs') && !document.getElementById('sungVersionBtn')));

  console.log('\nserved, with the sung-lyrics tool');
  const sungList = JSON.parse(execFileSync('python3', [path.join(ROOT, 'sung_lyrics_versions.py'), '--json'], { encoding: 'utf8' })).versions;
  const html = fs.readFileSync(path.join(ROOT, 'stamper.html'), 'utf8');
  const srv = http.createServer((rq, rs) => {
    const json = o => { rs.writeHead(200, { 'Content-Type': 'application/json' }); rs.end(JSON.stringify(o)); };
    if (rq.url.startsWith('/api/health')) return json({ ok: true });
    if (rq.url === '/api/sung/versions') return json({ versions: sungList });
    if (rq.url.startsWith('/api/')) { rs.writeHead(404); return rs.end('{}'); }
    rs.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); rs.end(html);
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  await page.goto('http://127.0.0.1:' + srv.address().port + '/'); await sleep(900);
  const sv = await page.evaluate(() => {
    const btn = document.getElementById('sungVersionBtn'), sw = document.getElementById('lyricsKind');
    const r = btn.getBoundingClientRect(), s = sw.getBoundingClientRect();
    return { text: btn.textContent, seen: !btn.hidden && r.width > 0, inSwitch: r.top >= s.top - 1 && r.bottom <= s.bottom + 1 };
  });
  ck('the sung-lyrics tool\'s version shows under the lyrics switch (' + sv.text + ')',
    sv.seen && sv.inSwitch && sv.text === 'Sung lyrics v' + sungList[0].v);
  await page.click('#sungVersionBtn'); await sleep(300);
  const tabs = await page.evaluate(() => ({
    seen: getComputedStyle(document.getElementById('versionTabs')).display !== 'none',
    app: document.getElementById('verTabApp').textContent, sung: document.getElementById('verTabSung').textContent,
    on: document.querySelector('#versionTabs .on').id,
    sel: document.getElementById('verTabSung').getAttribute('aria-selected') }));
  ck('clicking it opens What\'s new on the Sung lyrics tab', await isOpen(page) && tabs.seen && tabs.on === 'verTabSung' && tabs.sel === 'true');
  ck('the tabs name each one with its version (' + tabs.app + ' · ' + tabs.sung + ')',
    tabs.app === 'Word Stamper ' + label && tabs.sung === 'Sung lyrics v' + sungList[0].v);
  const lv = await shown(page);
  ck('the tab lists the tool\'s versions, newest first, from v' + sungList[0].v + ' down to v1.0',
    lv.length === sungList.length && lv[0].v === 'v' + sungList[0].v && lv[lv.length - 1].v === 'v1.0' && newestFirst(lv));
  ck('each with every change it brought (' + lv.reduce((n, x) => n + x.notes.length, 0) + ' in all) and how it measured',
    lv.every(x => x.notes.length && x.refs.some(r => r.startsWith('Measured: '))));
  ck('and the stage and commit to go back to, where there is one',
    lv.filter(x => x.refs.some(r => /commit [0-9a-f]{7}/.test(r))).length >= lv.length - 1);
  await page.click('#verTabApp'); await sleep(200);
  const back = await shown(page);
  ck('the Word Stamper tab shows the stamper\'s again', back.map(x => x.v).join() === vers.map(x => x.v).join());
  await page.keyboard.press('Escape'); await sleep(300);
  await page.click('#versionBtn'); await sleep(300);
  ck('the version under the title opens on the stamper\'s own tab', await page.evaluate(() =>
    document.querySelector('#versionTabs .on').id === 'verTabApp') && (await shown(page))[0].v === label);
  await page.keyboard.press('Escape'); await sleep(200);
  srv.close();

  ck('no page errors' + (errs.length ? ': ' + errs[0] : ''), errs.length === 0);
  console.log(`\n${pass} passed, ${fail} failed\n`);
  await Promise.race([b.close().catch(() => {}), sleep(5000)]);
  try { const pr = b.process(); if (pr) pr.kill('SIGKILL'); } catch (e) {}
  process.exit(fail ? 1 : 0);
})();
