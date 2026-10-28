/*
 * The project you send is the project they open.
 *   cd audio/tests && node handoff.test.js
 *
 * Sets a project up the way a finished song is — every setting changed, a
 * custom font, a logo, a background image, groups, line ends, an English word
 * placed by hand, the aligner's letter times — then saves it the ways there
 * are to share it, and opens each file in a separate browser profile: nothing
 * of this browser's autosave or stored files to fall back on, exactly like
 * the person it is sent to. Everything must come back, and the video must
 * look the same, pixel for pixel.
 */
const puppeteer = require('puppeteer-core');
const path = require('path');
const fs = require('fs');
const os = require('os');
const zlib = require('zlib');

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const HTML = 'file://' + path.resolve(__dirname, '..', 'stamper.html');
const FONT = '/System/Library/Fonts/Supplemental/Arial.ttf';
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'stamper-handoff-'));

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

// ---- fixtures: audio, a background and a logo
const WAV = path.join(TMP, 'song.wav');
(function () {
  const sr = 8000, n = sr * 14, d = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) d.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 330 * i / sr) * 6000), i * 2);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + d.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(sr, 24);
  h.writeUInt32LE(sr * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(d.length, 40);
  fs.writeFileSync(WAV, Buffer.concat([h, d]));
})();
function png(w, h, rgb) {
  const T = [];
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; T[n] = c >>> 0; }
  const crc = buf => { let c = 0xFFFFFFFF; for (const x of buf) c = T[(c ^ x) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = y * (w * 3 + 1) + 1 + x * 3, c = rgb(x, y);
    raw[o] = c[0]; raw[o + 1] = c[1]; raw[o + 2] = c[2];
  }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const BG = path.join(TMP, 'temple.png');
fs.writeFileSync(BG, png(320, 180, (x, y) => [40 + x / 4, 30 + y / 3, 90]));
const LOGO = path.join(TMP, 'logo.png');
fs.writeFileSync(LOGO, png(64, 64, (x, y) => ((x >> 3) + (y >> 3)) % 2 ? [230, 40, 40] : [250, 250, 250]));

const P = {
  app: 'word-stamper', v: 1, mode: 'word',
  lyrics: 'આપ મહિમા છે અપરંપાર,\nહરિ પ્રભુ\nતેમાંથી આવે',
  english: 'Āp mahimā chhe aparam pār,\nhari prabhu\ntema thi aave',
  joins: [0],
  words: [{ t: 'આપ', l: 0, s: 1.0 }, { t: 'મહિમા', l: 0, s: 1.6 }, { t: 'છે', l: 0, s: 2.2 },
          { t: 'અપરંપાર,', l: 0, s: 2.8, r: 'aparampaara', o: [2.8, 2.9, 3.0, 3.1, 3.2, 3.3, 3.62, 3.7, 3.8, 3.9, 4.0] },
          { t: 'હરિ', l: 1, s: 5.0 }, { t: 'પ્રભુ', l: 1, s: 5.8 },
          { t: 'તેમાંથી', l: 2, s: 8.0 }, { t: 'આવે', l: 2, s: 9.0 }],
  ends: { '0': 4.8, '1': 7.0, '2': 10.5 },
  enPins: [{ i: 6, l: 1, t: 'prabhu', s: 6.1 }]
};

// Not the song: how one screen shows it, or fields of dialogs.
const SKIP = new Set(['vidSeek', 'themeSel', 'sizeSlider', 'lyricsBig', 'lyricsEnBig', 'dataText',
  'editStart', 'editEnd', 'editLineText', 'tlWords', 'tlAutoWords', 'tlEn', 'autoVocals', 'autoFlamingo', 'autoNoNumbers']);

const PERTURB = `(() => {
  const skip = new Set(${JSON.stringify([...SKIP])});
  for (const e of document.querySelectorAll('input, select, textarea')) {
    if (!e.id || e.type === 'file' || skip.has(e.id) || e.id.startsWith('lyrics')) continue;
    if (e.closest('#saveModal')) continue;
    if (e.type === 'checkbox') e.checked = !e.checked;
    else if (e.tagName === 'SELECT') {
      const opts = [...e.options].filter(o => !o.disabled).map(o => o.value);
      const next = opts.find(v => v !== e.value);
      if (next === undefined) continue;
      e.value = next;
    } else if (e.type === 'color') {
      e.value = e.value === '#123456' ? '#654321' : '#123456';
    } else if (e.type === 'range' || e.type === 'number') {
      const min = e.min === '' ? -1000 : +e.min, max = e.max === '' ? 1000 : +e.max;
      const step = e.step && e.step !== 'any' ? +e.step : 1;
      const cur = +e.value;
      let v = cur + step * 3;
      if (v > max) v = cur - step * 3;
      if (v < min) v = min;
      if (v === cur) continue;
      e.value = String(v);
    } else if (e.type === 'text') {
      e.value = 'shared ' + e.id;
    } else continue;
    e.dispatchEvent(new Event('input', { bubbles: true }));
    e.dispatchEvent(new Event('change', { bubbles: true }));
  }
})()`;

// everything about the song that can be read off the page
const SNAP = `(() => {
  const skip = new Set(${JSON.stringify([...SKIP])});
  const ctl = {};
  for (const e of document.querySelectorAll('input, select, textarea')) {
    if (!e.id || e.type === 'file' || skip.has(e.id) || e.closest('#saveModal')) continue;
    ctl[e.id] = e.type === 'checkbox' ? !!e.checked : String(e.value);
  }
  const d = JSON.parse(localStorage.getItem('word-stamper-autosave') || '{}');
  return {
    ctl,
    words: (d.words || []).map(w => [w.t, w.l, w.s, w.r || '', (w.o || []).join(','), w.a == null ? '' : w.a].join('|')),
    joins: JSON.stringify(d.joins || []), ends: JSON.stringify(d.ends || {}),
    pins: JSON.stringify((d.enPins || []).map(p => [p.i, p.l, p.t, p.s])),
    en: [...document.querySelectorAll('#wordsArea .enw')].map(e => e.firstChild.textContent + '@' +
      e.querySelector('.time').textContent + (e.classList.contains('pinned') ? '*' : '')),
    gu: [...document.querySelectorAll('#wordsArea .word')].map(e =>
      e.querySelector('.txt').textContent + '@' + e.querySelector('.time').textContent),
    fonts: [...document.getElementById('vidFont').options].filter(o => o.textContent.startsWith('\\u2b06'))
      .map(o => o.textContent),
    audioName: d.audioName || '',
    audioSecs: Math.round((document.getElementById('player').duration || 0) * 10) / 10
  };
})()`;

// one frame of the video at t, a quarter size
const frame = (page, t) => page.evaluate(async tt => {
  const p = document.getElementById('player');
  p.pause(); p.currentTime = tt;
  await new Promise(r => setTimeout(r, 1800));
  const c = document.getElementById('videoCanvas');
  const w = Math.round(c.width / 4), h = Math.round(c.height / 4);
  const s = document.createElement('canvas'); s.width = w; s.height = h;
  s.getContext('2d').drawImage(c, 0, 0, w, h);
  return { w, h, full: c.width + 'x' + c.height, px: Array.from(s.getContext('2d').getImageData(0, 0, w, h).data) };
}, t);
const differ = (a, b) => {
  if (a.full !== b.full) return 1;
  let n = 0;
  for (let i = 0; i < a.px.length; i += 4) {
    if (Math.abs(a.px[i] - b.px[i]) > 40 || Math.abs(a.px[i + 1] - b.px[i + 1]) > 40 ||
        Math.abs(a.px[i + 2] - b.px[i + 2]) > 40) n++;
  }
  return n / (a.px.length / 4);
};

const loadPaste = async (page, proj) => {
  await page.evaluate(() => document.getElementById('menuBtn').click());
  await page.evaluate(() => document.getElementById('pasteDataBtn').click());
  await page.evaluate(p => { document.getElementById('dataText').value = JSON.stringify(p); }, proj);
  await page.evaluate(() => [...document.querySelectorAll('#dataBtns button')]
    .find(x => x.textContent.includes('Load now')).click());
  await sleep(600);
};
const waitFile = async (dir, ext) => {
  for (let i = 0; i < 100; i++) {
    const f = fs.readdirSync(dir).filter(x => x.endsWith(ext) && !x.endsWith('.crdownload'));
    if (f.length) {
      const p = path.join(dir, f[0]);
      await sleep(300);
      if (fs.statSync(p).size > 100) return p;
    }
    await sleep(150);
  }
  return null;
};
// the stored (uncompressed) entries of the zip the page writes
const unzip = buf => {
  const out = {};
  let o = 0;
  while (buf.readUInt32LE(o) === 0x04034b50) {
    const size = buf.readUInt32LE(o + 18), nl = buf.readUInt16LE(o + 26), xl = buf.readUInt16LE(o + 28);
    const name = buf.slice(o + 30, o + 30 + nl).toString('utf8');
    out[name] = buf.slice(o + 30 + nl + xl, o + 30 + nl + xl + size);
    o += 30 + nl + xl + size;
  }
  return out;
};

(async () => {
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new',
    args: ['--autoplay-policy=no-user-gesture-required'],
    defaultViewport: { width: 1400, height: 900 } });
  const errs = [];

  // ---- the sender
  const A = await b.newPage();
  A.on('pageerror', e => errs.push('sender: ' + e.message));
  A.on('dialog', d => d.accept());
  await A.goto(HTML);
  await A.evaluate(() => localStorage.clear());
  await A.evaluate(() => new Promise(r => {
    const q = indexedDB.deleteDatabase('stamper-db'); q.onsuccess = q.onerror = q.onblocked = () => r();
  }));
  await A.goto(HTML);
  await loadPaste(A, P);
  await (await A.$('#audioFile')).uploadFile(WAV);
  await sleep(1000);
  await A.evaluate(() => document.getElementById('videoBtn').click());
  await sleep(1000);
  await (await A.$('#vidFontFile')).uploadFile(FONT);
  await sleep(1500);
  await (await A.$('#vidWmFile')).uploadFile(LOGO);
  await (await A.$('#vidBgFile')).uploadFile(BG);
  await sleep(800);
  await A.evaluate(PERTURB);
  await sleep(500);
  // and a few on purpose: the uploaded font in use, the English shown, the
  // logo shown, word by word
  await A.evaluate(() => {
    const set = (id, v) => { const e = document.getElementById(id);
      if (e.type === 'checkbox') e.checked = v; else e.value = v;
      e.dispatchEvent(new Event('input', { bubbles: true }));
      e.dispatchEvent(new Event('change', { bubbles: true })); };
    const custom = [...document.getElementById('vidFont').options].find(o => o.textContent.startsWith('⬆'));
    if (custom) { set('vidFont', custom.value); set('vidEnFont', custom.value); }
    set('vidEnglish', true); set('stampMode', 'word'); set('restampMode', false);
    set('vidWmMode', 'corner');
  });
  await sleep(800);
  const sent = await A.evaluate(SNAP);
  const sentFrame = await frame(A, 3.75);
  ck('the sender\'s project is set up (' + Object.keys(sent.ctl).length + ' controls, font ' +
     sent.fonts.join(',') + ', audio ' + sent.audioSecs + 's)',
     sent.fonts.length === 1 && sent.audioSecs > 13 && sent.en.some(x => x.endsWith('*')));

  const DL = fs.mkdtempSync(path.join(TMP, 'dl-'));
  const cdp = await A.target().createCDPSession();
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL });

  // ---- open a file as someone else would: a browser profile of its own
  const openFresh = async (file, label) => {
    const ctx = await b.createBrowserContext();
    const B = await ctx.newPage();
    B.on('pageerror', e => errs.push(label + ': ' + e.message));
    B.on('dialog', d => d.accept());
    await B.goto(HTML);
    await sleep(500);
    await (await B.$('#loadProjectFile')).uploadFile(file);
    await sleep(3500);
    await B.evaluate(() => document.getElementById('videoBtn').click());
    await sleep(1500);
    return { ctx, B };
  };
  const compare = async (B, label, withLook) => {
    const got = await B.evaluate(SNAP);
    const lost = [];
    for (const id of Object.keys(sent.ctl)) {
      if (!(id in got.ctl)) lost.push(id + ' (gone)');
      else if (got.ctl[id] !== sent.ctl[id]) lost.push(id + ': ' + sent.ctl[id] + ' -> ' + got.ctl[id]);
    }
    if (withLook) {
      ck(label + ': every setting arrives' + (lost.length ? ' — lost ' + lost.length + ': ' + lost.join(', ') : ''),
         lost.length === 0);
    }
    ck(label + ': every Gujarati word and stamp', JSON.stringify(got.gu) === JSON.stringify(sent.gu));
    ck(label + ': every English word, stamp and pin (' + got.en.join(' ') + ')',
       JSON.stringify(got.en) === JSON.stringify(sent.en));
    ck(label + ': groups, line ends and the aligner\'s letters',
       got.joins === sent.joins && got.ends === sent.ends &&
       JSON.stringify(got.words) === JSON.stringify(sent.words));
    if (!withLook) return;
    ck(label + ': the audio (' + got.audioSecs + 's)', got.audioSecs === sent.audioSecs);
    ck(label + ': the custom font (' + got.fonts.join(',') + ')',
       JSON.stringify(got.fonts) === JSON.stringify(sent.fonts));
    const f = await frame(B, 3.75);
    const d = differ(sentFrame, f);
    ck(label + ': the video looks the same — background, logo, font and all (' +
       (d * 100).toFixed(2) + '% of pixels differ)', d < 0.005);
  };

  console.log('\nSave project');
  await A.evaluate(() => document.getElementById('saveProject').click());
  await sleep(400);
  const ticks = await A.evaluate(() => [...document.querySelectorAll('#saveList input[type="checkbox"]')]
    .map(c => c.parentElement.textContent.split('—')[0].trim() + (c.checked ? '' : ' (off)')));
  ck('it offers to pack everything, all ticked (' + ticks.join(', ') + ')',
     ticks.length === 4 && ticks.every(t => !t.includes('(off)')));
  await A.evaluate(() => document.getElementById('saveGo').click());
  const saved = await waitFile(DL, '_project.json');
  ck('the project file is written (' + (saved ? Math.round(fs.statSync(saved).size / 1024) + ' KB' : 'none') + ')', !!saved);
  if (saved) {
    const { ctx, B } = await openFresh(saved, 'save');
    await compare(B, 'opened elsewhere', true);
    await ctx.close();
  }
  fs.readdirSync(DL).forEach(f => fs.unlinkSync(path.join(DL, f)));

  console.log('\nExport folder (zip)');
  await exportAs(A, ['zip']);
  const zip = await waitFile(DL, '.zip');
  ck('the folder is written', !!zip);
  if (zip) {
    const files = unzip(fs.readFileSync(zip));
    const name = Object.keys(files).find(n => n.endsWith('_project.json'));
    ck('with its project file inside (' + Object.keys(files).map(n => n.split('/').pop()).join(', ') + ')', !!name);
    if (name) {
      const pj = path.join(TMP, 'from-zip_project.json');
      fs.writeFileSync(pj, files[name]);
      const { ctx, B } = await openFresh(pj, 'zip');
      await compare(B, 'its project file, opened elsewhere', true);
      await ctx.close();
    }
  }
  fs.readdirSync(DL).forEach(f => fs.unlinkSync(path.join(DL, f)));

  console.log('\nLyrics .json (kirtan format)');
  await exportAs(A, ['json']);
  const kj = await waitFile(DL, '.json');
  ck('the lyrics file is written', !!kj);
  if (kj) {
    const { ctx, B } = await openFresh(kj, 'kirtan');
    await compare(B, 'opened elsewhere', false);
    await ctx.close();
  }

  ck('no page errors' + (errs.length ? ': ' + errs.slice(0, 3).join(' | ') : ''), errs.length === 0);
  console.log(`\n${pass} passed, ${fail} failed\n`);
  await Promise.race([b.close().catch(() => {}), sleep(5000)]);
  try { const pr = b.process(); if (pr) pr.kill('SIGKILL'); } catch (e) {}
  fs.rmSync(TMP, { recursive: true, force: true });
  // exitCode, not exit(): console.log to a pipe is async, and exiting
  // outright can drop the summary line run-all.js reads
  process.exitCode = fail ? 1 : 0;
})();
