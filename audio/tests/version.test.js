/*
 * The update logs — every system's What's new — are for admins alone. The
 * page holds none of them: an admin's page asks the server (/api/versions),
 * and only then shows the stamper's version under the title, the sung-lyrics
 * tools' under the lyrics switch, and What's new with a tab per system, each
 * version folded but this one, every change a note under a heading. Nobody
 * else sees any of it, and the shareable copy has none of it at all.
 * A stand-in server plays stamper_server.py, with the real lists
 * (stamper_versions.py, sung_lyrics_versions.py, english_lyrics_versions.py).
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

// the real lists, as the server sends them
const SYSTEMS = [['stamper', 'Word Stamper', 'stamper_versions.py'], ['sung', 'Sung lyrics', 'sung_lyrics_versions.py'],
  ['english', 'English lyrics', 'english_lyrics_versions.py']]
  .filter(([, , f]) => fs.existsSync(path.join(ROOT, f)))
  .map(([key, name, f]) => ({ key, name,
    versions: JSON.parse(execFileSync('python3', [path.join(ROOT, f), '--json'], { encoding: 'utf8' })).versions }));
const APP = SYSTEMS[0].versions;

// what the open dialog shows
const shown = page => page.evaluate(() =>
  [...document.querySelectorAll('#versionsBody .ver')].map(s => ({
    v: s.querySelector('h3').firstChild.textContent, now: s.classList.contains('now'), open: s.open,
    date: s.querySelector('.ver-date').textContent, title: s.querySelector('.ver-title').textContent,
    count: s.querySelector('.ver-count').textContent,
    heads: [...s.querySelectorAll('h4')].map(h => h.textContent),
    notes: [...s.querySelectorAll('li')].map(l => l.textContent),
    refs: [...s.querySelectorAll('.ver-ref')].map(p => p.textContent) })));
const isOpen = page => page.evaluate(() => document.getElementById('versionsModal').classList.contains('show'));
const labelSeen = page => page.evaluate(() => {
  const b = document.getElementById('versionBtn');
  return !!b && !b.hidden && b.getBoundingClientRect().width > 0;
});
const newestFirst = vers => {
  const nums = vers.map(x => x.v.slice(1).split('.').map(Number));
  return nums.every((n, i) => i === 0 || n[0] < nums[i - 1][0] || (n[0] === nums[i - 1][0] && n[1] < nums[i - 1][1]));
};

// a stand-in for stamper_server.py, to an admin or not
function serve(admin, asked) {
  const html = fs.readFileSync(path.join(ROOT, 'stamper.html'), 'utf8');
  return http.createServer((rq, rs) => {
    const json = (o, code = 200) => { rs.writeHead(code, { 'Content-Type': 'application/json' }); rs.end(JSON.stringify(o)); };
    if (rq.url.startsWith('/api/health')) return json({ ok: true, user: admin ? 'nsswami' : 'someone', admin });
    if (rq.url === '/api/versions') {
      asked.push(rq.url);
      return admin ? json({ systems: SYSTEMS }) : json({ error: 'the update logs are for admins' }, 403);
    }
    if (rq.url.startsWith('/api/')) return json({}, 404);
    rs.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); rs.end(html);
  });
}
const listen = srv => new Promise(r => srv.listen(0, '127.0.0.1', () => r('http://127.0.0.1:' + srv.address().port + '/')));

(async () => {
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', defaultViewport: { width: 1400, height: 900 } });
  const page = await b.newPage(); const errs = [];
  page.on('pageerror', e => errs.push(e.message));

  console.log('\nthe page holds no update log');
  const src = fs.readFileSync(path.join(ROOT, 'stamper.html'), 'utf8');
  const notesOf = v => Array.isArray(v.notes) ? v.notes : Object.values(v.notes).flat();
  ck('none of the stamper\'s notes are in stamper.html', APP.every(v => notesOf(v).every(n => !src.includes(n))));

  console.log('\nopened from the disk: no server, so no admin');
  await page.goto(FULL); await sleep(500);
  ck('no version under the title', !(await labelSeen(page)));

  console.log('\nthe shareable copy');
  await page.goto(SHARE); await sleep(500);
  ck('has no version label and no What\'s new at all', await page.evaluate(() =>
    !document.getElementById('versionBtn') && !document.getElementById('versionsModal') && !document.getElementById('sungVersionBtn')));

  console.log('\nserved to someone who is not an admin');
  let asked = [];
  let srv = serve(false, asked);
  await page.goto(await listen(srv)); await sleep(900);
  ck('no version under the title', !(await labelSeen(page)));
  ck('none under the lyrics switch', await page.evaluate(() => document.getElementById('sungVersionBtn').hidden));
  ck('and the page never asked for the logs', asked.length === 0);
  srv.close();

  console.log('\nserved to an admin');
  asked = [];
  srv = serve(true, asked);
  await page.goto(await listen(srv)); await sleep(900);
  const label = await page.evaluate(() => document.getElementById('versionBtn').textContent);
  const box = await page.evaluate(() => {
    const t = document.querySelector('#topRow h1').getBoundingClientRect(), v = document.getElementById('versionBtn').getBoundingClientRect();
    return { below: v.top >= t.bottom - 2, left: v.left < 120 };
  });
  ck('the page asked the server for the logs, once', asked.length === 1);
  ck('the stamper\'s version shows under the title (' + label + ')',
    await labelSeen(page) && label === 'v' + APP[0].v && box.below && box.left);
  await page.click('#versionBtn'); await sleep(300);
  ck('clicking it opens What\'s new', await isOpen(page));
  const tabs = await page.evaluate(() => [...document.querySelectorAll('#versionTabs [data-log]')].map(t =>
    ({ key: t.dataset.log, text: t.textContent, on: t.classList.contains('on') })));
  ck('a tab for each system, with its version (' + tabs.map(t => t.text).join(' · ') + ')',
    tabs.length === SYSTEMS.length && SYSTEMS.every((x, i) => tabs[i].key === x.key && tabs[i].text === x.name + ' v' + x.versions[0].v));
  ck('it opens on the stamper\'s', tabs[0] && tabs[0].on && tabs.slice(1).every(t => !t.on));
  const vers = await shown(page);
  ck('newest first, numbered down to v1.0 (' + vers.length + ' versions)',
    vers.length === APP.length && vers[0].v === label && vers[vers.length - 1].v === 'v1.0' && newestFirst(vers));
  ck('this version open and marked, every other one folded',
    vers[0].now && vers[0].open && /this version/.test(vers[0].date) && vers.slice(1).every(x => !x.now && !x.open));
  const total = vers.reduce((n, x) => n + x.notes.length, 0);
  ck('detailed: each change a note of its own (' + total + ' in all, none under 25 characters)',
    total >= 200 && vers.every(x => x.notes.length && x.notes.every(n => n.length >= 25)));
  ck('several kinds of change go under headings', vers.filter(x => x.notes.length > 6).every(x => x.heads.length >= 2));
  ck('each says how many changes it brought', vers.every(x => x.count === x.notes.length + (x.notes.length === 1 ? ' change' : ' changes')));
  ck('the notes about what only the hosted app does are there too', JSON.stringify(vers).includes('Auto stamp'));
  await page.evaluate(() => document.querySelectorAll('#versionsBody .ver')[3].querySelector('summary').click()); await sleep(200);
  ck('clicking a folded version opens it', await page.evaluate(() => {
    const s = document.querySelectorAll('#versionsBody .ver')[3], li = s.querySelector('li');
    return s.open && !!li && li.getBoundingClientRect().height > 0;
  }));
  for (const x of SYSTEMS.slice(1)) {
    await page.evaluate(k => document.querySelector('#versionTabs [data-log="' + k + '"]').click(), x.key); await sleep(200);
    const lv = await shown(page);
    ck('the ' + x.name + ' tab: v' + x.versions[0].v + ' down to v1.0, each with its changes and how it measured',
      lv.length === x.versions.length && lv[0].v === 'v' + x.versions[0].v && lv[lv.length - 1].v === 'v1.0' &&
      newestFirst(lv) && lv.every(y => y.notes.length && y.refs.some(r => r.startsWith('Measured: '))));
  }
  await page.keyboard.press('Escape'); await sleep(300);
  ck('Esc closes it', !(await isOpen(page)));
  const sv = await page.evaluate(() => {
    const btn = document.getElementById('sungVersionBtn'), sw = document.getElementById('lyricsKind');
    const r = btn.getBoundingClientRect(), s = sw.getBoundingClientRect();
    return { text: btn.textContent, seen: !btn.hidden && r.width > 0, inSwitch: r.top >= s.top - 1 && r.bottom <= s.bottom + 1 };
  });
  const sung = SYSTEMS.find(x => x.key === 'sung');
  ck('the sung-lyrics version shows under the lyrics switch (' + sv.text + ')',
    sv.seen && sv.inSwitch && sv.text === 'Sung lyrics v' + sung.versions[0].v);
  await page.click('#sungVersionBtn'); await sleep(300);
  ck('clicking it opens What\'s new on the Sung lyrics tab', await isOpen(page) && await page.evaluate(() =>
    document.querySelector('#versionTabs .on').dataset.log === 'sung'));
  await page.click('#versionsClose'); await sleep(300);
  ck('× closes it', !(await isOpen(page)));
  await page.click('#versionBtn'); await sleep(300);
  ck('the version under the title opens on the stamper\'s tab again', await page.evaluate(() =>
    document.querySelector('#versionTabs .on').dataset.log === 'stamper'));
  await page.keyboard.press('Escape'); await sleep(200);
  srv.close();

  ck('no page errors' + (errs.length ? ': ' + errs[0] : ''), errs.length === 0);
  console.log(`\n${pass} passed, ${fail} failed\n`);
  await Promise.race([b.close().catch(() => {}), sleep(5000)]);
  try { const pr = b.process(); if (pr) pr.kill('SIGKILL'); } catch (e) {}
  process.exit(fail ? 1 : 0);
})();
