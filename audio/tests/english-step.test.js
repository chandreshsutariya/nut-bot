/*
 * The English tools in the stamper, on the real stamper_server.py: the
 * server's /api/english, and ✨ Make English from the Gujarati in the page it
 * serves — every English line already there kept where it fits its line, the
 * rest written by english_lyrics.py, the words it is not sure of marked for
 * review (once, however often it is pressed). Logins off (--no-auth), so
 * nothing real is touched.
 *   cd audio/tests && node english-step.test.js
 */
const puppeteer = require('puppeteer-core');
const { spawn } = require('child_process');
const http = require('http'); const net = require('net');
const path = require('path'); const fs = require('fs'); const os = require('os');
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const ROOT = path.resolve(__dirname, '..');
let pass = 0, fail = 0;
const ck = (n, o) => { console.log((o ? '  PASS ' : '  FAIL ') + n); o ? pass++ : fail++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise(r => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const post = (port, url, body) => new Promise((res, rej) => {
  const data = Buffer.from(JSON.stringify(body));
  const rq = http.request({ host: '127.0.0.1', port, path: url, method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Content-Length': data.length } }, rs => {
    let t = ''; rs.on('data', c => t += c); rs.on('end', () => { let j = null; try { j = JSON.parse(t); } catch (e) {} res({ status: rs.statusCode, json: j }); });
  });
  rq.on('error', rej); rq.write(data); rq.end();
});

const GU = ['વ્હાલા વિનંતી સુણી અમારી,', 'મુને આપો મૂર્તિ તમારી,', 'શ્રી ઘનશ્યામ સુખકારી પધાર્યા,'];
const MADE = 'mune āpo mūrti tamāri,';          // an English line made by hand, in its own style

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stamper-en-'));
  const port = await freePort();
  const srv = spawn('python3', [path.join(ROOT, 'stamper_server.py'), '--host', '127.0.0.1', '--port', String(port),
    '--no-auth', '--db', path.join(tmp, 'auth.db')], { stdio: 'ignore' });
  for (let i = 0; i < 100; i++) {
    try { await post(port, '/api/english', { lines: [] }); break; } catch (e) { await sleep(150); }
  }
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', defaultViewport: { width: 1400, height: 900 } });
  try {
    console.log('\nthe server');
    const r = await post(port, '/api/english', { lines: GU, english: ['', MADE, ''] });
    const en = (r.json || {}).english || [];
    ck('answers with an English line for every Gujarati line (' + en.length + ')', r.status === 200 && en.length === GU.length);
    ck('the line made by hand kept as it was', en[1] === MADE);
    ck('the others written by the English tools (' + en[0] + ' / ' + en[2] + ')',
      en[0] === 'Vhālā vinanti suṇi amāri,' && en[2] === 'Shree ghanshyām sukh-kāri padhāryā,');
    const rv = (r.json || {}).review || {};
    ck('with the words to check marked on their line', (rv['2'] || []).some(x => x.startsWith('English: ghanshyām')));
    ck('and says which version made it (' + (r.json || {}).version + ')', /^english_lyrics\.py v\d+\.\d+$/.test((r.json || {}).version || ''));
    ck('lines missing: a clear refusal', (await post(port, '/api/english', {})).status === 400);

    console.log('\nthe page');
    const page = await b.newPage(); const errs = [];
    page.on('pageerror', e => errs.push(e.message)); page.on('dialog', d => d.accept());
    await page.goto('http://127.0.0.1:' + port + '/'); await page.evaluate(() => localStorage.clear());
    await page.goto('http://127.0.0.1:' + port + '/'); await sleep(1200);
    await page.evaluate(() => { document.getElementById('enDetails').open = true; });
    ck('✨ Make English from the Gujarati is there, with the server', await page.evaluate(() =>
      getComputedStyle(document.getElementById('makeEnBtn')).display !== 'none'));
    await page.evaluate((g, made) => {
      document.getElementById('lyrics').value = g.join('\n');
      document.getElementById('lyricsEn').value = '\n' + made + '\n';
    }, GU, MADE);
    await page.click('#makeEnBtn'); await sleep(1500);
    const s1 = await page.evaluate(() => ({
      en: document.getElementById('lyricsEn').value.split('\n'),
      lines: document.querySelectorAll('#wordsArea .line').length,
      marked: [...document.querySelectorAll('#wordsArea .line')].map(l => l.classList.contains('review')),
      review: !document.getElementById('reviewBtn').hidden,
      enRows: document.querySelectorAll('#wordsArea .line-en').length }));
    ck('the English box holds the English, line for line', s1.en.length === 3 && s1.en[0] === 'Vhālā vinanti suṇi amāri,' &&
      s1.en[2] === 'Shree ghanshyām sukh-kāri padhāryā,');
    ck('the line made by hand untouched', s1.en[1] === MADE);
    ck('the words are loaded, each line with its English under it', s1.lines === 3 && s1.enRows === 3);
    ck('the line with a word to check is marked, and ⚑ Review shows', JSON.stringify(s1.marked) === '[false,false,true]' && s1.review);
    await page.click('#makeEnBtn'); await sleep(1500);
    const twice = await page.evaluate(() => JSON.parse(localStorage.getItem('word-stamper-autosave') || '{}').review || {});
    ck('pressed again, the marks are not doubled', Object.values(twice).flat().filter(x => x.startsWith('English: ghanshyām')).length === 1);
    ck('no page errors' + (errs.length ? ': ' + errs[0] : ''), errs.length === 0);
  } catch (e) {
    ck('no errors: ' + e.message, false);
  }
  await Promise.race([b.close().catch(() => {}), sleep(5000)]);
  try { const pr = b.process(); if (pr) pr.kill('SIGKILL'); } catch (e) {}
  srv.kill();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`\n${pass} passed, ${fail} failed\n`);
  process.exitCode = fail ? 1 : 0;
})();
