/*
 * The version under the title, and the What's new list behind it: the label
 * is the newest entry's, the list runs newest first with this version marked,
 * Esc closes it, and the shareable copy has it too — without the notes about
 * what only the hosted app does.
 *   cd audio/tests && node version.test.js
 */
const puppeteer = require('puppeteer-core'); const path = require('path');
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const FULL = 'file://' + path.resolve(__dirname, '..', 'stamper.html');
const SHARE = 'file://' + path.resolve(__dirname, '..', 'word-stamper.html');
let pass = 0, fail = 0;
const ck = (n, o) => { console.log((o ? '  PASS ' : '  FAIL ') + n); o ? pass++ : fail++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const read = page => page.evaluate(() => {
  document.getElementById('versionBtn').click();
  return [...document.querySelectorAll('#versionsBody .ver')].map(s => ({
    v: s.querySelector('h3').firstChild.textContent, now: s.classList.contains('now'),
    date: s.querySelector('.ver-date').textContent, title: s.querySelector('.ver-title').textContent,
    notes: [...s.querySelectorAll('li')].map(l => l.textContent) }));
});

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
  ck('clicking it opens What\'s new', await page.evaluate(() => document.getElementById('versionsModal').classList.contains('show')));
  ck('the label is the newest version\'s', vers.length && label === vers[0].v);
  ck('this version comes first, and is marked', vers[0].now && /this version/.test(vers[0].date) && vers.slice(1).every(x => !x.now));
  const nums = vers.map(x => x.v.slice(1).split('.').map(Number));
  ck('newest first, every one numbered higher than the next', nums.every((n, i) => i === 0 || n[0] < nums[i - 1][0] || (n[0] === nums[i - 1][0] && n[1] < nums[i - 1][1])));
  ck('every version has a date, a title and what it brought (' + vers.length + ' versions)',
    vers.length >= 10 && vers.every(x => x.date && x.title && x.notes.length));
  ck('the oldest is v1.0', vers[vers.length - 1].v === 'v1.0');
  await page.keyboard.press('Escape'); await sleep(300);
  ck('Esc closes it', await page.evaluate(() => !document.getElementById('versionsModal').classList.contains('show')));
  await page.click('#versionBtn'); await sleep(300);
  await page.click('#versionsClose'); await sleep(300);
  ck('so does ×', await page.evaluate(() => !document.getElementById('versionsModal').classList.contains('show')));

  console.log('\nthe shareable copy');
  await page.goto(SHARE);
  const slabel = await page.evaluate(() => document.getElementById('versionBtn').textContent);
  ck('the same version (' + slabel + ')', slabel === label);
  const svers = await read(page);
  const all = JSON.stringify(svers);
  ck('the same versions', svers.map(x => x.v).join() === vers.map(x => x.v).join());
  ck('none of it names auto stamping, or the server\'s', !/auto[- ]?stamp|on the server|sign-in/i.test(all));
  ck('what the rest brought is there', svers.find(x => x.v === 'v2.0').notes.length === vers.find(x => x.v === 'v2.0').notes.length);

  ck('no page errors' + (errs.length ? ': ' + errs[0] : ''), errs.length === 0);
  console.log(`\n${pass} passed, ${fail} failed\n`);
  await Promise.race([b.close().catch(() => {}), sleep(5000)]);
  try { const pr = b.process(); if (pr) pr.kill('SIGKILL'); } catch (e) {}
  process.exit(fail ? 1 : 0);
})();
