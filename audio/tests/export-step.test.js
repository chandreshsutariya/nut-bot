/*
 * The steps around making a video: Load project at the top of the ⋯ menu,
 * the bitrate asked for when Export is pressed, and the warning when text
 * runs off the frame — checked against what the preview really draws.
 *
 *   cd audio/tests
 *   node export-step.test.js
 */
const puppeteer = require('puppeteer-core');
const path = require('path');
const fs = require('fs');
const os = require('os');

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const HTML = 'file://' + path.resolve(__dirname, '..', 'stamper.html');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'stamper-step-'));

let pass = 0, fail = 0;
const ck = (name, ok) => { console.log((ok ? '  PASS ' : '  FAIL ') + name); ok ? pass++ : fail++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

// a 6-second tone, so nothing depends on a real song
const WAV = path.join(TMP, 'tone.wav');
(function () {
  const sr = 8000, n = sr * 6, d = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) d.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 440 * i / sr) * 8000), i * 2);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + d.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(sr, 24);
  h.writeUInt32LE(sr * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(d.length, 40);
  fs.writeFileSync(WAV, Buffer.concat([h, d]));
})();

const L = ['aaa bbb ccc', 'ddd eee fff', 'ggg hhh iii', 'jjj kkk lll'];
const PROJECT = {
  app: 'word-stamper', v: 1, lyrics: L.join('\n'),
  english: L.map((_, i) => 'one two ' + (i + 1)).join('\n'),
  joins: [1],                                     // lines 2 and 3 are read together
  words: L.flatMap((t, l) => t.split(' ').map((w, k) => ({ t: w, l, s: 0.5 + l * 1.3 + k * 0.35 })))
};

const set = (page, id, v) => page.evaluate((i, val) => {
  const e = document.getElementById(i);
  if (e.type === 'checkbox') e.checked = val; else e.value = val;
  e.dispatchEvent(new Event('input', { bubbles: true }));
  e.dispatchEvent(new Event('change', { bubbles: true }));
}, id, v);
const warning = page => page.evaluate(() => {
  const w = document.getElementById('vidFrameWarn');
  const b = w.querySelector('button');
  return { shown: w.style.display !== 'none', text: w.textContent, button: b ? b.textContent : '' };
});
// is anything drawn along an edge of the preview?
const inkAtEdge = page => page.evaluate(async () => {
  await new Promise(r => setTimeout(r, 900));
  const c = document.getElementById('videoCanvas'), x = c.getContext('2d');
  const lit = d => { for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 240) return true; return false; };
  return { left: lit(x.getImageData(0, 0, 2, c.height).data),
           right: lit(x.getImageData(c.width - 2, 0, 2, c.height).data),
           top: lit(x.getImageData(0, 0, c.width, 2).data),
           bottom: lit(x.getImageData(0, c.height - 2, c.width, 2).data) };
});
const sheet = page => page.evaluate(() => {
  const s = document.getElementById('vidSheet');
  const rows = [...s.querySelectorAll('.rate-opt')].map(r => r.textContent.replace(/\s+/g, ' ').trim());
  const on = s.querySelector('input[name="vidRate"]:checked');
  return { shown: s.style.display !== 'none', button: document.getElementById('vidRecordBtn').style.display !== 'none',
           rows, checked: on ? on.value : null, warn: document.getElementById('vidSheetWarn').style.display !== 'none' };
});
// press Export, pick a bitrate, start, and wait for the video
const exportAt = async (page, pick) => {
  await page.evaluate(() => { window.__tap.cfg = null; window.__rec = null; });
  await page.evaluate(() => document.getElementById('vidRecordBtn').click());
  await pick();
  await page.evaluate(() => document.getElementById('vidSheetGo').click());
  for (let i = 0; i < 90; i++) {
    await sleep(500);
    const r = await page.evaluate(() => {
      const v = document.querySelector('#vidResult video');
      const spec = [...document.querySelectorAll('#vidResult .hint')].map(h => h.textContent).find(t => t.includes('·'));
      return v && spec ? { spec, cfg: window.__tap.cfg } : null;
    });
    if (r) return r;
  }
  return null;
};

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new',
    args: ['--autoplay-policy=no-user-gesture-required'], defaultViewport: { width: 1400, height: 900 } });
  const page = await browser.newPage();
  const cdp = await page.target().createCDPSession();
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: TMP });
  const errs = [];
  page.on('pageerror', e => errs.push(e.message));
  page.on('dialog', d => d.accept());
  // what the encoders are set up with
  await page.evaluateOnNewDocument(() => {
    window.__tap = { cfg: null };
    const cfg0 = VideoEncoder.prototype.configure;
    VideoEncoder.prototype.configure = function (c) { window.__tap.cfg = JSON.parse(JSON.stringify(c)); return cfg0.call(this, c); };
    const MR = window.MediaRecorder;
    if (MR) window.MediaRecorder = class extends MR {
      constructor(s, o) { super(s, o); window.__rec = o || {}; }
    };
  });
  await page.goto(HTML);
  await page.evaluate(() => localStorage.clear());
  await page.evaluate(() => new Promise(r => {
    const q = indexedDB.deleteDatabase('stamper-db'); q.onsuccess = q.onerror = q.onblocked = () => r();
  }));
  await page.goto(HTML);

  console.log('\nthe ⋯ menu');
  const first = await page.evaluate(() => {
    const e = document.getElementById('menuPanel').firstElementChild;
    return { tag: e.tagName, for: e.getAttribute('for'), text: e.textContent.trim() };
  });
  ck('Load project is the first thing in it (' + first.text + ')',
     first.tag === 'LABEL' && first.for === 'loadProjectFile' && /Load project/.test(first.text));
  const pj = path.join(TMP, 'other.json');
  fs.writeFileSync(pj, JSON.stringify({ ...PROJECT, lyrics: 'qqq rrr\nsss ttt', english: '', joins: [],
    words: [{ t: 'qqq', l: 0, s: 1 }, { t: 'rrr', l: 0, s: 1.5 }, { t: 'sss', l: 1, s: 2 }, { t: 'ttt', l: 1, s: 2.5 }] }));
  await page.evaluate(() => document.getElementById('menuBtn').click());
  await (await page.$('#loadProjectFile')).uploadFile(pj);
  await sleep(800);
  ck('and from there it opens a project', /qqq/.test(await page.evaluate(() => document.getElementById('lyrics').value)));

  // the project these checks use
  await page.evaluate(() => { const m = document.getElementById('menuPanel'); if (!m.classList.contains('open')) document.getElementById('menuBtn').click(); });
  await page.evaluate(() => document.getElementById('pasteDataBtn').click());
  await page.evaluate(p => { document.getElementById('dataText').value = JSON.stringify(p); }, PROJECT);
  await page.evaluate(() => [...document.querySelectorAll('#dataBtns button')]
    .find(x => x.textContent.includes('Load now')).click());
  await sleep(500);
  await (await page.$('#audioFile')).uploadFile(WAV);
  await page.waitForFunction(() => document.getElementById('player').duration > 0, { timeout: 20000 });
  await page.evaluate(() => document.getElementById('videoBtn').click());
  await sleep(900);

  console.log('\npressing Export');
  await page.evaluate(() => document.getElementById('vidRecordBtn').click());
  await sleep(200);
  let sh = await sheet(page);
  ck('asks for the bitrate instead of starting', sh.shown && !sh.button &&
     await page.evaluate(() => document.getElementById('vidProgressRow').style.display === 'none' && !window.__tap.cfg));
  ck('best quality is chosen until something else is', sh.checked === 'auto');
  ck('each choice says its bitrate for 1080p at 60 fps (' + sh.rows.slice(1, 4).map(r => r.match(/[\d.]+ Mbps/)).join(', ') + ')',
     /^High\s*20 Mbps/.test(sh.rows[1]) && /^Standard\s*12 Mbps/.test(sh.rows[2]) && /^Small\s*5 Mbps/.test(sh.rows[3]));
  // 6 s at 20 Mbps and 320 kbit/s of sound: 15.24 MB at the most
  ck('and how big this song can come out at it (' + (sh.rows[1].match(/up to [\d.]+ [MG]B/) || ['?'])[0] + ')',
     /up to 15 MB/.test(sh.rows[1]));
  await page.evaluate(() => document.getElementById('vidSheetCancel').click());
  sh = await sheet(page);
  ck('Cancel goes back, having made nothing', !sh.shown && sh.button &&
     await page.evaluate(() => !document.querySelector('#vidResult video') && !window.__tap.cfg));
  await set(page, 'vidQuality', 'uhd');
  await page.evaluate(() => document.getElementById('vidRecordBtn').click());
  sh = await sheet(page);
  ck('4K is offered more (' + (sh.rows[1].match(/[\d.]+ Mbps/) || ['?'])[0] + ')', /^High\s*90 Mbps/.test(sh.rows[1]));
  await page.evaluate(() => document.getElementById('vidSheetCancel').click());
  await set(page, 'vidQuality', 'hd');

  console.log('\nmade at the bitrate chosen');
  let r = await exportAt(page, () => page.evaluate(() =>
    document.querySelector('input[name="vidRate"][value="small"]').click()));
  ck('Small is made at 5 Mbps, and says so (' + (r && r.cfg && r.cfg.bitrateMode) + ' ' + (r && r.cfg && r.cfg.bitrate) + ')',
     !!r && r.cfg.bitrateMode === 'variable' && r.cfg.bitrate === 5e6 && /· 5 Mbps/.test(r.spec));
  r = await exportAt(page, async () => {
    await page.focus('#vidRateCustom');
    await page.evaluate(() => { const e = document.getElementById('vidRateCustom'); e.value = ''; });
    await page.type('#vidRateCustom', '7.5');
  });
  ck('a number typed is Custom, and is what it is made at (' + (r && r.cfg && r.cfg.bitrate) + ')',
     !!r && r.cfg.bitrate === 7.5e6 && /· 7\.5 Mbps/.test(r.spec));
  const saved = await page.evaluate(() => (JSON.parse(localStorage.getItem('word-stamper-autosave')) || {}).video || {});
  ck('the choice is kept with the project (' + saved.rate + ', ' + saved.bitrate + ' Mbps)',
     saved.rate === 'custom' && saved.rateCustom === 7.5 && saved.bitrate === 7.5);
  const note = await page.evaluate(() => document.getElementById('vidQualityNote').textContent);
  ck('the panel\'s note says it too', /encoded at 7\.5 Mbps/.test(note));
  r = await exportAt(page, () => page.evaluate(() =>
    document.querySelector('input[name="vidRate"][value="auto"]').click()));
  ck('best quality is made at one constant quality, as before (' + (r && r.cfg && r.cfg.bitrateMode) + ')',
     !!r && r.cfg.bitrateMode === 'quantizer' && !r.cfg.bitrate && /constant quality/.test(r.spec));
  // recorded live, the recorder is given it
  await set(page, 'vidEngine', 'realtime');
  await page.evaluate(() => { window.__rec = null; document.getElementById('vidRecordBtn').click(); });
  sh = await sheet(page);
  ck('recorded live, the first choice is Automatic, at what the recorder is given (' + sh.rows[0] + ')',
     /^Automatic\s*About 9 Mbps/.test(sh.rows[0]));
  await page.evaluate(() => document.querySelector('input[name="vidRate"][value="high"]').click());
  await page.evaluate(() => document.getElementById('vidSheetGo').click());
  await sleep(700);
  const rec = await page.evaluate(() => window.__rec);
  ck('recorded live, it is recorded at the bitrate chosen (' + (rec && rec.videoBitsPerSecond) + ')',
     !!rec && rec.videoBitsPerSecond === 20e6);
  await page.evaluate(() => document.getElementById('vidCancelBtn').click());
  await sleep(700);
  await set(page, 'vidEngine', 'auto');
  await page.evaluate(() => document.querySelector('input[name="vidRate"][value="auto"]').click());

  console.log('\ntext that runs off the frame');
  await sleep(600);
  let w = await warning(page);
  ck('nothing is said while everything fits', !w.shown);
  await page.evaluate(() => { document.getElementById('player').currentTime = 0.6; });
  let edge = await inkAtEdge(page);
  ck('and nothing is drawn at the edges', !edge.left && !edge.right);
  await set(page, 'vidPosX', 50);
  await sleep(600);
  w = await warning(page);
  ck('moved to the side, it says which lines run off which edge (' + w.text.split('.')[0] + ')',
     w.shown && /Lines 1, 2–3 and 4 run off the right edge of the frame\./.test(w.text));
  ck('and what to change', /toward the middle/.test(w.text));
  await page.evaluate(() => document.querySelector('#vidFrameWarn button').click());
  const at = await page.evaluate(() => document.getElementById('player').currentTime);
  edge = await inkAtEdge(page);
  ck('Show moves the preview there (' + at.toFixed(2) + ' s), where the text is cut by the edge',
     Math.abs(at - 0.55) < 0.06 && edge.right);
  await page.evaluate(() => document.getElementById('vidRecordBtn').click());
  sh = await sheet(page);
  ck('pressing Export says it again', sh.warn &&
     await page.evaluate(() => /right edge/.test(document.getElementById('vidSheetWarn').textContent)));
  await page.evaluate(() => document.getElementById('vidSheetCancel').click());
  await set(page, 'vidPosX', 0);
  await sleep(600);
  ck('brought back, the warning goes', !(await warning(page)).shown);

  // landscape, the largest text, and a couplet read as one: too tall to stay
  // in the frame while the page carries it up
  await set(page, 'vidFormat', 'horizontal');
  await set(page, 'vidEnglish', true);
  await set(page, 'vidTextSize', 220);
  await sleep(700);
  w = await warning(page);
  ck('a group too tall to stay in the frame while it is sung is named (' + w.text.split('.')[0] + ')',
     w.shown && /Lines 2–3 run off the (top|bottom) of the frame while they are sung/.test(w.text));
  // where the preview itself puts the group at that moment — a row of text
  // can lie wholly past the edge, so the edge pixels alone would not say
  await page.evaluate(() => document.querySelector('#vidFrameWarn button').click());
  const drawn = await page.evaluate(async () => {
    await new Promise(r => setTimeout(r, 900));
    const b = (window.__vidDebug.boxes || []).find(x => x.u === 1);
    return b && { top: b.top, bottom: b.bottom, h: document.getElementById('videoCanvas').height };
  });
  ck('and there the preview really draws it past the edge (' + (drawn ? drawn.top + ' to ' + drawn.bottom + ' in ' + drawn.h : 'not drawn') + ')',
     !!drawn && (drawn.top < 0 || drawn.bottom > drawn.h));
  await set(page, 'vidTextSize', 100);
  await set(page, 'vidFormat', 'vertical');
  await sleep(700);
  ck('back at its size, all is well again', !(await warning(page)).shown);

  await set(page, 'vidWmText', 'w'.repeat(160));
  await sleep(600);
  w = await warning(page);
  ck('a watermark wider than the frame is said', w.shown && /watermark text is wider than the frame/.test(w.text));
  await set(page, 'vidWmText', '');
  await sleep(600);
  ck('and cleared, it is not', !(await warning(page)).shown);

  ck('no page errors' + (errs.length ? ': ' + errs[0] : ''), errs.length === 0);
  await browser.close();
  fs.rmSync(TMP, { recursive: true, force: true });
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
