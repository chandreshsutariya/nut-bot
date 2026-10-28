/*
 * The side panel's Playback section is gone: Play/Pause and ±5 s were the
 * player bar's already; Restart and Full preview joined them there; Export
 * video and Keyboard shortcuts are in the ⋮ menu (shortcuts on ? too). The
 * top bar takes nothing more: it has no room left.
 *   cd audio/tests && node playback.test.js
 */
const puppeteer = require('puppeteer-core');
const path = require('path'); const fs = require('fs'); const os = require('os');
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const HTML = 'file://' + path.resolve(__dirname, '..', 'stamper.html');
let pass = 0, fail = 0;
const ck = (n, o) => { console.log((o ? '  PASS ' : '  FAIL ') + n); o ? pass++ : fail++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

function tone() {
  const WAV = path.join(os.tmpdir(), 'playback-tone.wav');
  const sr = 8000, n = sr * 12, d = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) d.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 440 * i / sr) * 8000), i * 2);
  const h = Buffer.alloc(44); h.write('RIFF', 0); h.writeUInt32LE(36 + d.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(sr, 24);
  h.writeUInt32LE(sr * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(d.length, 40);
  fs.writeFileSync(WAV, Buffer.concat([h, d]));
  return WAV;
}

(async () => {
  const WAV = tone();
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new',
    args: ['--autoplay-policy=no-user-gesture-required'], defaultViewport: { width: 1400, height: 900 } });
  const page = await b.newPage(); const errs = [];
  page.on('pageerror', e => errs.push(e.message)); page.on('dialog', d => d.accept());
  try {
    await page.goto(HTML); await page.evaluate(() => localStorage.clear());
    await page.goto(HTML); await sleep(800);

    console.log('\nthe side panel');
    const side = await page.evaluate(() => ({
      section: [...document.querySelectorAll('#sidebar h2')].some(h => /Playback/.test(h.textContent)),
      gone: ['playBtn', 'back5', 'fwd5'].filter(id => document.getElementById(id)),
      inSide: ['restartBtn', 'previewBtn', 'videoBtn', 'shortcutsBtn'].filter(id =>
        document.getElementById('sidebar').contains(document.getElementById(id)) &&
        !document.getElementById('menuPanel').contains(document.getElementById(id))) }));
    ck('no Playback section, no second Play/Pause or ±5 s (' + JSON.stringify(side.gone) + ')', !side.section && !side.gone.length);
    ck('none of its buttons left in the panel (' + JSON.stringify(side.inSide) + ')', !side.inSide.length);

    console.log('\nwhere they went');
    const where = await page.evaluate(() => ({
      restart: document.getElementById('tlBar').contains(document.getElementById('restartBtn')) &&
               document.getElementById('restartBtn').nextElementSibling.id === 'tlBack5',
      preview: document.getElementById('tlBar').contains(document.getElementById('previewBtn')),
      video: document.getElementById('menuPanel').contains(document.getElementById('videoBtn')) &&
             document.getElementById('videoBtn').previousElementSibling.id === 'exportBtn',
      shortcuts: document.getElementById('menuPanel').contains(document.getElementById('shortcutsBtn')) }));
    ck('Restart is in the player bar, before back 5 s', where.restart);
    ck('Full preview is in the player bar', where.preview);
    ck('Export video is in the ⋮ menu, after Export…; Keyboard shortcuts too', where.video && where.shortcuts);
    const rows = [];
    for (const w of [1000, 1181, 1461, 1600]) {
      await page.setViewport({ width: w, height: 900 }); await sleep(250);
      rows.push(w + ': ' + await page.evaluate(() => Math.round(document.getElementById('audioBar').getBoundingClientRect().height)));
    }
    await page.setViewport({ width: 1400, height: 900 }); await sleep(300);
    ck('the top bar stays one row, 1000 px wide and up (' + rows.join(', ') + ')', rows.every(r => +r.split(': ')[1] < 60));

    console.log('\nthey work from there');
    await (await page.$('#audioFile')).uploadFile(WAV); await sleep(1200);
    await page.evaluate(() => { const p = document.getElementById('player'); p.currentTime = 6; });
    await sleep(200);
    await page.click('#restartBtn'); await sleep(700);
    const back = await page.evaluate(() => ({ t: document.getElementById('player').currentTime, playing: !document.getElementById('player').paused }));
    ck('Restart plays from the start (' + back.t.toFixed(2) + ' s)', back.t < 1.5 && back.playing);
    await page.evaluate(() => document.getElementById('player').pause());
    await page.evaluate(() => { document.getElementById('lyrics').value = 'કખ ગઘ\nચછ જઝ'; });
    await page.click('#loadWordsBtn'); await sleep(400);
    await page.click('#previewBtn'); await sleep(500);
    ck('Full preview opens from the player bar', await page.evaluate(() => document.getElementById('previewOverlay').classList.contains('show')));
    await page.keyboard.press('Escape'); await sleep(400);
    await page.click('#menuBtn'); await sleep(200);
    await page.click('#videoBtn'); await sleep(800);
    ck('Export video opens from the menu', await page.evaluate(() => document.getElementById('videoModal').classList.contains('show')));
    await page.keyboard.press('Escape'); await sleep(400);
    await page.click('#menuBtn'); await sleep(200);
    await page.click('#shortcutsBtn'); await sleep(400);
    const sc = await page.evaluate(() => ({ open: document.getElementById('shortcutsModal').classList.contains('show'),
      menu: document.getElementById('menuPanel').classList.contains('open') }));
    ck('Keyboard shortcuts opens from the menu, the menu closing behind it', sc.open && !sc.menu);
    await page.keyboard.press('Escape'); await sleep(300);
    await page.keyboard.press('?'); await sleep(300);
    ck('and ? still opens them', await page.evaluate(() => document.getElementById('shortcutsModal').classList.contains('show')));
    await page.keyboard.press('Escape'); await sleep(200);
  } catch (e) {
    ck('no errors: ' + e.message, false);
  }
  ck('no page errors' + (errs.length ? ': ' + errs[0] : ''), errs.length === 0);
  await Promise.race([b.close().catch(() => {}), sleep(5000)]);
  fs.rmSync(WAV, { force: true });
  console.log(`\n${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
})();
