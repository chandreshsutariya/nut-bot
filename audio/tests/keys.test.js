/*
 * Every button says what it is, and its key: hovering one shows its title
 * with "Shortcut: …" under it — a title the code changes keeps its key —
 * and the new keys press the buttons they name (the menu, export, video and
 * its tabs, timeline, side panel, the cursor's line, the popups' own keys).
 * The keyboard shortcuts list names them all.
 *   cd audio/tests && node keys.test.js
 */
const puppeteer = require('puppeteer-core');
const path = require('path'); const fs = require('fs'); const os = require('os');
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const HTML = 'file://' + path.resolve(__dirname, '..', 'stamper.html');
let pass = 0, fail = 0;
const ck = (n, o) => { console.log((o ? '  PASS ' : '  FAIL ') + n); o ? pass++ : fail++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

// buttons made for one moment's result, with no key of their own
const NO_KEY = /Remove this font|Show line|Show\b|instead|Discard|this text block|this time|full screen|full-screen/;   // v7.3/7.5: each text block's own buttons; writing and placing text full screen

function tone() {
  const WAV = path.join(os.tmpdir(), 'keys-tone.wav');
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
  const tip = sel => page.evaluate(s => {
    const el = document.querySelector(s);
    el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    return el.getAttribute('title');
  }, sel);
  const shown = id => page.evaluate(i => document.getElementById(i).classList.contains('show'), id);
  const key = async (k, mods = []) => {
    for (const m of mods) await page.keyboard.down(m);
    await page.keyboard.press(k);
    for (const m of mods.slice().reverse()) await page.keyboard.up(m);
    await sleep(250);
  };
  const blur = () => page.evaluate(() => document.activeElement && document.activeElement.blur());
  try {
    await page.goto(HTML); await page.evaluate(() => localStorage.clear());
    await page.goto(HTML); await sleep(800);
    await (await page.$('#audioFile')).uploadFile(WAV); await sleep(800);

    console.log('\n⌘↵ in the lyrics box loads the words');
    await page.click('#lyrics');
    await page.keyboard.type('one two three\nfour five six\nseven eight nine');
    await key('Enter', ['Meta']);
    const n = await page.evaluate(() => document.querySelectorAll('#wordsArea .word').length);
    ck('Load words, by key (' + n + ' words)', n === 9);
    await blur();

    console.log('\nhovering says what a button is, and its key');
    const all = await page.evaluate(nk => [...document.querySelectorAll('button')].map(el => {
      el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      const t = el.getAttribute('title') || '';
      return { id: el.id || el.className || el.textContent.trim(), t, what: t.split('\nShortcut: ')[0].trim(),
               key: (t.split('\nShortcut: ')[1] || '').trim(), skip: new RegExp(nk).test(t) };
    }), NO_KEY.source);
    const noWhat = all.filter(x => !x.what), noKey = all.filter(x => !x.key && !x.skip);
    ck(all.length + ' buttons, every one says what it is (' + JSON.stringify(noWhat.map(x => x.id)) + ')', !noWhat.length);
    ck('every one has its key (' + JSON.stringify(noKey.map(x => x.id + ': ' + x.t)) + ')', !noKey.length);
    ck('Play / pause: "Play / pause" + "Shortcut: ↵ Enter"', (await tip('#tlPlay')) === 'Play / pause\nShortcut: ↵ Enter');
    ck('an old "(shortcut: T)" becomes the same "Shortcut:" line', (await tip('#timesBtn')) ===
      "Show every stamped word's time under it\nShortcut: T");
    ck('hovering again does not add it twice', (await tip('#timesBtn')).split('Shortcut').length === 2);

    console.log('\nkeys press their buttons');
    await key('KeyK');
    ck('K opens the ⋮ menu', await page.evaluate(() => document.getElementById('menuPanel').classList.contains('open')));
    await key('Escape');
    await key('KeyC');
    ck('C: Copy data', await shown('dataModal'));
    await key('Escape');
    await key('KeyO');
    ck('O: Timing offset', await shown('offsetModal'));
    await page.evaluate(() => { document.getElementById('offsetInput') && (document.getElementById('offsetInput').value = '120'); });
    await page.evaluate(() => document.getElementById('offsetZero').focus());
    await key('KeyZ');
    ck('… Z there: back to 0', await page.evaluate(() => {
      const i = document.querySelector('#offsetModal input'); return !i || +i.value === 0; }));
    await key('Escape');
    ck('… Esc closes it', !(await shown('offsetModal')));
    await key('KeyS');
    ck('S hides the settings panel', await page.evaluate(() => document.body.classList.contains('side-hidden')));
    await key('KeyS');
    ck('… S again shows it', await page.evaluate(() => !document.body.classList.contains('side-hidden')));
    await key('KeyH');
    ck('H: Help', await shown('helpModal'));
    await key('Escape');
    await key('KeyS', ['Meta']);
    ck('⌘S: Save project', await shown('saveModal'));
    await key('Escape');
    const tlBefore = await page.evaluate(() => document.body.classList.contains('tl-open'));
    await key('KeyL');
    const tlTitle1 = await tip('#timelineBtn');
    await key('KeyL');
    const tlTitle2 = await tip('#timelineBtn');
    ck('L shows and hides the timeline; its changing title keeps "Shortcut: L" (' +
      JSON.stringify([tlTitle1, tlTitle2]) + ')', tlTitle1 !== tlTitle2 && /\nShortcut: L$/.test(tlTitle1) &&
      /\nShortcut: L$/.test(tlTitle2));
    await page.evaluate(() => { document.getElementById('player').currentTime = 2; });
    await key('Home');
    ck('Home: back to the start, playing', await page.evaluate(() => {
      const p = document.getElementById('player'); const ok = p.currentTime < 0.6 && !p.paused; p.pause(); return ok; }));

    console.log('\nthe line the cursor is on');
    await page.evaluate(() => { document.getElementById('player').currentTime = 1.5; });
    await key('Space', ['Shift']);
    const st = await page.evaluate(() => JSON.parse(localStorage.getItem('word-stamper-autosave') || '{}').words || []);
    ck('⇧Space stamps the line\'s first word now (' + JSON.stringify(st[0]) + ')',
      st[0] && Math.abs((st[0].s ?? st[0].start) - 1.5) < 0.1);
    await key('KeyX');
    ck('X: Export…', await shown('exportModal'));
    await key('KeyC');
    ck('… C there shows the file\'s text', await shown('dataModal'));
    await key('Escape');
    if (await shown('exportModal')) await key('Escape');
    await page.evaluate(() => document.querySelectorAll('#wordsArea .word')[0].click());
    await key('KeyJ');
    ck('J groups it with the next', await page.evaluate(() =>
      document.querySelector('#wordsArea .line .joinline').classList.contains('on')));
    await key('KeyJ');
    await key('KeyD');
    const st2 = await page.evaluate(() => (JSON.parse(localStorage.getItem('word-stamper-autosave') || '{}').words || [])[0]);
    ck('D deletes its stamps (' + JSON.stringify(st2) + ')', st2 && (st2.s ?? st2.start) == null);

    console.log('\nthe video panel');
    await key('KeyV');
    ck('V: Export video…', await shown('videoModal'));
    await blur();
    await key('Digit3');
    const on3 = await page.evaluate(() => document.querySelector('#vidTabs .vid-tab.on').textContent);
    await key('Digit1');
    const on1 = await page.evaluate(() => document.querySelector('#vidTabs .vid-tab.on').textContent);
    ck('3 and 1: its Lines and Video tabs (' + on3 + ', ' + on1 + ')', on3 === 'Lines' && on1 === 'Video');
    await key('Escape');
    ck('Esc closes it', !(await shown('videoModal')));

    console.log('\nthe edit screen');
    await page.evaluate(() => { document.getElementById('player').currentTime = 2; });
    await key('Space', ['Shift']);
    await page.evaluate(() => document.querySelectorAll('#wordsArea .word')[0].click());
    await page.evaluate(() => document.querySelector('#wordsArea .line .editline').click()); await sleep(300);
    await blur();
    const s0 = await page.evaluate(() => +document.getElementById('editStart').value);
    await key('ArrowLeft', ['Alt']);
    const s1 = await page.evaluate(() => +document.getElementById('editStart').value);
    await key('ArrowLeft');
    const s2 = await page.evaluate(() => +document.getElementById('editStart').value);
    ck('⌥← takes 100 ms off the start, ← 50 (' + [s0, s1, s2].join(' → ') + ')',
      Math.abs(s0 - s1 - 0.1) < 0.002 && Math.abs(s1 - s2 - 0.05) < 0.002);
    await key('Escape');

    console.log('\nthe shortcuts list');
    const list = await page.evaluate(() => document.getElementById('shortcutsModal').textContent);
    const missing = ['⇧Space', 'Hover a button', 'Ctrl+Enter', 'Ctrl+S', '⇧N', '⇧Q', 'Home', 'zoom out', '1–4']
      .filter(t => !list.includes(t));
    ck('names the new keys (' + JSON.stringify(missing) + ' missing)', !missing.length);
  } catch (e) {
    ck('no errors: ' + e.message, false);
  }
  ck('no page errors' + (errs.length ? ': ' + errs[0] : ''), errs.length === 0);
  await Promise.race([b.close().catch(() => {}), sleep(5000)]);
  fs.rmSync(WAV, { force: true });
  console.log(`\n${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
})();
