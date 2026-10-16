/*
 * The exported video is perfect, not just produced: every frame at its exact
 * moment, the sound in step to the sample, the lyrics gliding rather than
 * stepping, a background video frame-exact, and a file every player reads.
 *   cd audio/tests && node export.test.js
 *
 * The MP4 writer is checked on its own in Node — including a file past 4 GB,
 * built from sizes alone. The rest renders real videos in Chrome and takes
 * them apart. Checks that need ffmpeg (decoding the sound, making a test
 * background video) are skipped, and say so, when it is not installed.
 */
const puppeteer = require('puppeteer-core');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { execFileSync } = require('child_process');

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const FILE = path.resolve(__dirname, '..', 'stamper.html');
const HTML = 'file://' + FILE;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'stamper-export-'));

let pass = 0, fail = 0;
const ck = (n, o) => { console.log((o ? '  PASS ' : '  FAIL ') + n); o ? pass++ : fail++; };
const skip = n => console.log('  SKIP ' + n);
const sleep = ms => new Promise(r => setTimeout(r, ms));
let FFMPEG = null;
try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); FFMPEG = 'ffmpeg'; } catch (e) {}

// ---------- reading an MP4 back ----------
function boxes(b, start, end) {
  const out = [];
  for (let o = start; o + 8 <= end;) {
    let size = b.readUInt32BE(o), head = 8;
    if (size === 1) { size = Number(b.readBigUInt64BE(o + 8)); head = 16; }
    else if (size === 0) size = end - o;
    out.push({ type: b.toString('latin1', o + 4, o + 8), start: o, body: o + head, end: o + size });
    if (size < 8) break;
    o += size;
  }
  return out;
}
// bytes before the children, for the boxes that have some
const SKIP = { stsd: 8, avc1: 78, hvc1: 78, mp4a: 28 };
function tree(b, start, end) {
  return boxes(b, start, end).map(x => {
    if (/^(moov|trak|mdia|minf|stbl|edts|dinf|stsd|avc1|hvc1|mp4a)$/.test(x.type))
      x.kids = tree(b, x.body + (SKIP[x.type] || 0), x.end);
    return x;
  });
}
const find = (list, ...types) => {
  let cur = list;
  for (const t of types) {
    const hit = (cur || []).find(x => x.type === t);
    if (!hit) return null;
    if (t === types[types.length - 1]) return hit;
    cur = hit.kids;
  }
  return null;
};
// the tables of one track
function track(b, trak) {
  const stbl = find(trak.kids, 'mdia', 'minf', 'stbl');
  const full = t => { const x = find(stbl.kids, t); return x ? x.body + 4 : null; };
  const u32s = (o, n, wide) => Array.from({ length: n }, (_, i) =>
    wide ? Number(b.readBigUInt64BE(o + i * 8)) : b.readUInt32BE(o + i * 4));
  const mdhd = find(trak.kids, 'mdia', 'mdhd').body + 4;
  const t = { kind: b.toString('latin1', find(trak.kids, 'mdia', 'hdlr').body + 8, find(trak.kids, 'mdia', 'hdlr').body + 12),
              timescale: b.readUInt32BE(mdhd + 8), entry: find(stbl.kids, 'stsd').kids[0], stbl };
  let o = full('stts'); t.stts = u32s(o + 4, b.readUInt32BE(o) * 2);
  o = full('stsz'); t.sizes = u32s(o + 8, b.readUInt32BE(o + 4));
  o = full('stsc'); t.stsc = u32s(o + 4, b.readUInt32BE(o) * 3);
  const co = find(stbl.kids, 'co64') ? 'co64' : 'stco';
  o = full(co); t.wide = co === 'co64'; t.chunks = u32s(o + 4, b.readUInt32BE(o), t.wide);
  o = full('stss'); t.syncs = o === null ? null : u32s(o + 4, b.readUInt32BE(o));
  const elst = find(trak.kids, 'edts', 'elst');
  t.edit = elst ? { dur: b.readUInt32BE(elst.body + 8), from: b.readInt32BE(elst.body + 12) } : null;
  // samples per chunk, expanded
  t.perChunk = t.chunks.map((_, i) => {
    let n = 0;
    for (let k = 0; k < t.stsc.length; k += 3) if (t.stsc[k] <= i + 1) n = t.stsc[k + 1];
    return n;
  });
  return t;
}
function readMp4(b) {
  const top = tree(b, 0, b.length);
  const moov = find(top, 'moov');
  const tracks = moov.kids.filter(x => x.type === 'trak').map(x => track(b, x));
  return { top, moov, video: tracks.find(t => t.kind === 'vide'), audio: tracks.find(t => t.kind === 'soun') };
}

// ---------- test media ----------
// a quiet tone with sharp clicks: something the sound can be lined up on
function makeWav(file, secs, sr) {
  const n = Math.round(sr * secs), d = Buffer.alloc(n * 4);
  let seed = 7;
  for (let i = 0; i < n; i++) {
    let v = Math.sin(2 * Math.PI * 220 * i / sr) * 0.15;
    const t = i / sr;
    for (const c of [1.0, 2.5, 4.0]) if (t >= c && t < c + 0.02) {
      seed = (seed * 1103515245 + 12345) >>> 0;
      v += ((seed >>> 8) / 16777216 - 0.5) * 1.2;
    }
    const s = Math.max(-32767, Math.min(32767, Math.round(v * 32767)));
    d.writeInt16LE(s, i * 4); d.writeInt16LE(s, i * 4 + 2);
  }
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + d.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(2, 22); h.writeUInt32LE(sr, 24);
  h.writeUInt32LE(sr * 4, 28); h.writeUInt16LE(4, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(d.length, 40);
  fs.writeFileSync(file, Buffer.concat([h, d]));
}
const WAV = path.join(TMP, 'clicks.wav');
makeWav(WAV, 6, 44100);

// Lines 14 s apart: the page creeps up about a third of a pixel a frame —
// slow enough that text locked to whole pixels would visibly stand and jump.
const LETTERS = ['ક', 'ખ', 'ગ', 'ઘ', 'ચ', 'જ', 'ત', 'દ', 'ન', 'પ'];
const LINES = [0, 1, 2, 3].map(l => [0, 1, 2].map(k => LETTERS[(l * 3 + k) % 10] + 'ા' + LETTERS[(l + k * 3) % 10]).join(' '));
const PROJECT = {
  app: 'word-stamper', v: 1, mode: 'word',
  lyrics: LINES.join('\n'),
  words: LINES.flatMap((t, l) => t.split(' ').map((w, k) => ({ t: w, l, s: 0.5 + l * 14 + k * 4 }))),
  ends: { '0': 13, '1': 27, '2': 41, '3': 55 }
};

(async () => {
  // ================= the writer, in Node =================
  console.log('\nthe MP4 writer');
  const src = fs.readFileSync(FILE, 'utf8');
  const a0 = src.indexOf('  // ---------- MP4 writer ----------');
  const a1 = src.indexOf('  // ---------- offline render (WebCodecs) ----------');
  // a Blob that only counts: lets a file past 4 GB be "written" from sizes
  class CountingBlob {
    constructor(parts) { this.parts = parts; this.size = parts.reduce((s, p) => s + (p.size !== undefined ? p.size : p.length), 0); }
  }
  const W = new Function('Blob', src.slice(a0, a1) + '\nreturn { mp4Writer };')(CountingBlob);
  const flat = blob => Buffer.concat(blob.parts.flatMap(p => p.parts ? flat(p) : [Buffer.from(p)]));
  {
    // 150 frames at 60 fps, every sample's bytes saying which sample it is
    const audio = { samples: [], description: new Uint8Array([0x11, 0x90]), sampleRate: 48000,
                    channels: 2, frameSize: 1024, priming: 2112, length: 120000 };
    for (let k = 0; k < 120; k++) audio.samples.push({ data: new Uint8Array(300).fill(0xA0 | (k & 15)), size: 300 });
    const w = W.mp4Writer({ fps: 60, width: 1080, height: 1920, kind: 'avc', audio });
    for (let i = 0; i < 150; i++) {
      const d = new Uint8Array(100 + i);
      d.fill(i & 255);
      w.addVideo(d, i % 120 === 0, i * 16667);
    }
    const blob = w.finish(new Uint8Array([1, 0x64, 0, 0x2A, 0xFF]),
      { primaries: 'bt709', transfer: 'iec61966-2-1', matrix: 'bt709', fullRange: false });
    const b = flat(blob);
    const m = readMp4(b);
    const order = m.top.map(x => x.type).join(',');
    ck('index before data: ' + order, order === 'ftyp,moov,mdat');
    const v = m.video, a = m.audio;
    ck('150 frames, each exactly 1/60 s (' + v.stts.join(',') + ' at ' + v.timescale + ')',
       v.sizes.length === 150 && v.stts[0] === 150 && v.stts[1] * 60 === v.timescale);
    ck('keyframes where they were made (' + v.syncs.join(',') + ')', v.syncs.join() === '1,121');
    ck('picture in one-second chunks (' + v.perChunk.join(',') + ')', v.perChunk.join() === '60,60,30');
    let okOff = true;
    let first = 0;
    v.chunks.forEach((off, ci) => { if (b[off] !== (first & 255) || b[off + 99 + first] !== (first & 255)) okOff = false; first += v.perChunk[ci]; });
    ck('every chunk offset lands on its first frame', okOff);
    ck('sound sits beside the picture, a second at a time (' + a.perChunk.join(',') + ')',
       a.chunks.length >= 3 && a.chunks[0] > v.chunks[0] && a.chunks[0] < v.chunks[1] &&
       a.perChunk.reduce((s, n) => s + n, 0) === 120);
    let aOk = true, k = 0;
    a.chunks.forEach((off, ci) => { for (let j = 0; j < a.perChunk[ci]; j++, k++) if (b[off + j * 300] !== (0xA0 | (k & 15))) aOk = false; });
    ck('every sound frame is where the index says', aOk);
    ck('the run-in is skipped: edit from ' + (a.edit && a.edit.from) + ' for ' + (a.edit && a.edit.dur) + ' ms',
       a.edit && a.edit.from === 2112 && a.edit.dur === Math.round(120000 / 48000 * 1000));
    const colr = find(v.entry.kids, 'colr');
    ck('the colours are written down (colr nclx 1/13/1)', colr && b.toString('latin1', colr.body, colr.body + 4) === 'nclx' &&
       b.readUInt16BE(colr.body + 4) === 1 && b.readUInt16BE(colr.body + 6) === 13 && b.readUInt16BE(colr.body + 8) === 1);
    const esds = find(a.entry.kids, 'esds');
    ck('the sound says its bitrate', esds && b.readUInt32BE(esds.body + 4 + 5 + 9) > 0);
    ck('32-bit offsets for a small file', !v.wide && !a.wide);
  }
  {
    // past 4 GB, from sizes alone: 64-bit offsets and a 64-bit mdat
    const audio = { samples: [], description: new Uint8Array([0x11, 0x90]), sampleRate: 48000,
                    channels: 2, frameSize: 1024, priming: 2112, length: 4800000 };
    for (let k = 0; k < 4700; k++) audio.samples.push({ data: { length: 1000 }, size: 1000 });
    const w = W.mp4Writer({ fps: 60, width: 3840, height: 2160, kind: 'hevc', audio });
    const n = 6000;                          // 100 s of 4K at ~750 KB a frame: 4.5 GB
    for (let i = 0; i < n; i++) w.addVideo({ length: 750000 }, i % 120 === 0, i);
    const blob = w.finish(new Uint8Array([1, 1, 0x60, 0, 0, 0]), null);
    const head = Buffer.from(blob.parts[0]), moov = Buffer.from(blob.parts[1]), mdat = Buffer.from(blob.parts[2]);
    const b = Buffer.concat([head, moov, mdat]);
    const m = readMp4(b);
    const total = blob.size;
    ck('a 4.5 GB file is ' + (total / 1e9).toFixed(2) + ' GB', total > 4.3e9);
    ck('its mdat has a 64-bit size', mdat.readUInt32BE(0) === 1 && mdat.toString('latin1', 4, 8) === 'mdat' &&
       Number(mdat.readBigUInt64BE(8)) === total - head.length - moov.length);
    const v = m.video;
    const base = head.length + moov.length + 16;
    const last = v.chunks[v.chunks.length - 1];
    ck('and 64-bit chunk offsets that still add up (last at ' + (last / 1e9).toFixed(3) + ' GB)',
       v.wide && m.audio.wide && v.chunks[0] === base && last > 4294967295 &&
       last === base + (v.chunks.length - 1) * 60 * 750000 + (m.audio.chunks.filter(o => o < last).length ? 0 : 0) +
                m.audio.perChunk.slice(0, m.audio.chunks.filter(o => o < last).length).reduce((s, x) => s + x, 0) * 1000);
    ck('H.265 is written as hvc1, the tag Apple players need', v.entry.type === 'hvc1' && !!find(v.entry.kids, 'hvcC'));
  }

  // ================= real exports, in Chrome =================
  const browser = await puppeteer.launch({
    executablePath: CHROME, headless: 'new',
    args: ['--autoplay-policy=no-user-gesture-required'],
    defaultViewport: { width: 1400, height: 900 }
  });
  const errors = [];
  // a fresh page per export, with a tap on the encoder: it keeps a row
  // profile of chosen frames, and decodes the background code from others
  async function openPage(opts = {}) {
    const page = await browser.newPage();
    const cdp = await page.target().createCDPSession();
    await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: TMP });
    page.on('pageerror', e => errors.push(e.message));
    page.on('dialog', d => d.accept());
    await page.evaluateOnNewDocument(o => {
      window.__tap = { profiles: {}, codes: {}, n: 0, cfg: null };
      if (o.noEncoder) VideoEncoder.isConfigSupported = async () => ({ supported: false });
      const enc0 = VideoEncoder.prototype.encode, cfg0 = VideoEncoder.prototype.configure;
      VideoEncoder.prototype.configure = function (c) { window.__tap.cfg = JSON.parse(JSON.stringify(c)); return cfg0.call(this, c); };
      VideoEncoder.prototype.encode = function (frame, eo) {
        const i = window.__tap.n++;
        const want = (o.profile && i >= o.profile[0] && i <= o.profile[1]) || (o.codes && o.codes.includes(i));
        if (want) {
          const c = document.createElement('canvas');
          c.width = frame.displayWidth; c.height = frame.displayHeight;
          const x = c.getContext('2d', { willReadFrequently: true });
          x.drawImage(frame, 0, 0);
          if (o.profile && i >= o.profile[0] && i <= o.profile[1]) {
            // brightness of each row in the lower half, where the lines ahead
            // sit and nothing lights
            const y0 = Math.round(c.height * 0.6), y1 = Math.round(c.height * 0.95);
            const d = x.getImageData(0, y0, c.width, y1 - y0).data;
            const p = new Array(y1 - y0).fill(0);
            for (let k = 0; k < d.length; k += 4) p[Math.floor(k / 4 / c.width)] += d[k] + d[k + 1] + d[k + 2];
            window.__tap.profiles[i] = p;
          }
          if (o.codes && o.codes.includes(i)) {
            const d = x.getImageData(0, 60, c.width, 1).data;
            let code = 0;
            for (let k = 0; k < 12; k++) if (d[(k * 90 + 45) * 4] > 128) code |= 1 << k;
            window.__tap.codes[i] = code;
          }
        }
        return enc0.call(this, frame, eo);
      };
    }, opts);
    await page.goto(HTML);
    await page.evaluate(() => localStorage.clear());
    await page.evaluate(() => new Promise(r => {
      const q = indexedDB.deleteDatabase('stamper-db'); q.onsuccess = q.onerror = q.onblocked = () => r();
    }));
    await page.goto(HTML);
    await page.evaluate(() => document.getElementById('menuBtn').click());
    await page.evaluate(() => document.getElementById('pasteDataBtn').click());
    await page.evaluate(p => { document.getElementById('dataText').value = JSON.stringify(p); }, PROJECT);
    await page.evaluate(() => [...document.querySelectorAll('#dataBtns button')]
      .find(x => x.textContent.includes('Load now')).click());
    await sleep(500);
    await (await page.$('#audioFile')).uploadFile(opts.audio || WAV);
    await page.waitForFunction(() => document.getElementById('player').duration > 0, { timeout: 20000 });
    await page.evaluate(() => document.getElementById('videoBtn').click());
    await sleep(800);
    if (opts.bg) { await (await page.$('#vidBgFile')).uploadFile(opts.bg); await sleep(1500); }
    for (const [id, v] of Object.entries(opts.set || {}))
      await page.evaluate((i, val) => {
        const e = document.getElementById(i); e.value = val;
        e.dispatchEvent(new Event('change', { bubbles: true }));
      }, id, v);
    await sleep(300);
    return page;
  }
  // press export and bring the finished file back
  async function exportVideo(page) {
    await page.click('#vidRecordBtn');
    await page.click('#vidSheetGo');
    for (let i = 0; i < 240; i++) {
      await sleep(500);
      const st = await page.evaluate(() => ({
        done: !!document.querySelector('#vidResult video'),
        failed: (document.querySelector('#vidResult .warn') || {}).textContent || ''
      }));
      if (st.failed && !st.done) return { failed: st.failed };
      if (st.done) break;
    }
    const got = await page.evaluate(async () => {
      const v = document.querySelector('#vidResult video');
      if (!v) return null;
      const buf = new Uint8Array(await (await fetch(v.src)).arrayBuffer());
      let s = '';
      for (let i = 0; i < buf.length; i += 32768) s += String.fromCharCode.apply(null, buf.subarray(i, i + 32768));
      await new Promise(r => setTimeout(r, 300));
      return { b64: btoa(s), spec: [...document.querySelectorAll('#vidResult .hint')].map(h => h.textContent).join(' | ') };
    });
    if (!got) return null;
    return { buf: Buffer.from(got.b64, 'base64'), spec: got.spec,
             tap: await page.evaluate(() => window.__tap) };
  }

  console.log('\na real export');
  let page = await openPage({ profile: [120, 180] });
  const out = await exportVideo(page);
  ck('a video comes out (' + (out && out.spec) + ')', !!out && out.buf.length > 50000);
  if (out) {
    const m = readMp4(out.buf);
    const v = m.video, a = m.audio;
    ck('index first, then the data', m.top.map(x => x.type).join(',') === 'ftyp,moov,mdat');
    ck('every frame of the 6 s is there: ' + v.sizes.length, v.sizes.length === 360);
    ck('at a constant 60 fps', v.stts.length === 2 && v.stts[1] * 60 === v.timescale);
    ck('encoded at one constant quality', /constant quality/.test(out.spec) && out.tap.cfg.bitrateMode === 'quantizer');
    ck('H.264 High at level 4.2, which 1080p60 needs (' + out.tap.cfg.codec + ')', out.tap.cfg.codec === 'avc1.64002A');
    ck('the sound keeps the song\'s own 44.1 kHz (' + a.timescale + ')', a.timescale === 44100);
    ck('the encoder\'s run-in is cut by an edit list (' + (a.edit && a.edit.from) + ' samples)',
       a.edit && a.edit.from >= 1024 && a.edit.from <= 4096);
    ck('and the sound plays exactly the song\'s length (' + (a.edit && a.edit.dur) + ' ms)',
       a.edit && Math.abs(a.edit.dur - 6000) <= 1);
    ck('picture and sound interleaved a second at a time', v.chunks.length === 6 && a.chunks.length >= 6);
    // the lyrics glide: each frame a fraction of a pixel further, never a
    // pause and then a jump
    const prof = out.tap.profiles;
    const shift = (p, q) => {
      const up = 20, n = p.length, P = [], Q = [];
      for (let x = 0; x < n - 1; x += 1 / up) {
        const i = Math.floor(x), f = x - i;
        P.push(p[i] * (1 - f) + p[i + 1] * f); Q.push(q[i] * (1 - f) + q[i + 1] * f);
      }
      let best = -Infinity, bk = 0;
      for (let k = -2 * up; k <= 2 * up; k++) {
        let c = 0;
        for (let i = Math.max(0, -k); i < P.length && i + k < Q.length; i++) c += P[i] * Q[i + k];
        if (c > best) { best = c; bk = k; }
      }
      return bk / up;
    };
    const steps = [];
    for (let i = 120; i < 180; i++) if (prof[i] && prof[i + 1]) steps.push(shift(prof[i], prof[i + 1]));
    const still = steps.filter(s => Math.abs(s) < 0.05).length;
    const mean = steps.reduce((s, x) => s + x, 0) / Math.max(1, steps.length);
    const sd = Math.sqrt(steps.reduce((s, x) => s + (x - mean) * (x - mean), 0) / Math.max(1, steps.length));
    ck('the lyrics move every frame (' + steps.length + ' frames, ' + still + ' standing still)',
       steps.length === 60 && still === 0);
    ck('by a steady fraction of a pixel (' + mean.toFixed(2) + ' ± ' + sd.toFixed(2) + ' px)',
       Math.abs(mean) > 0.15 && Math.abs(mean) < 0.6 && sd < 0.15);
    if (FFMPEG) {
      // decode the file's sound as a player would, and line it up on the song
      const mp4 = path.join(TMP, 'out.mp4');
      fs.writeFileSync(mp4, out.buf);
      const pcm = f => {
        const r = execFileSync(FFMPEG, ['-v', 'error', '-i', f, '-map', '0:a:0', '-ac', '1', '-ar', '44100',
                                        '-f', 'f32le', '-'], { maxBuffer: 1 << 28 });
        return new Float32Array(r.buffer, r.byteOffset, r.length / 4);
      };
      const s0 = pcm(WAV), s1 = pcm(mp4);
      let best = -Infinity, lag = 0;
      for (let k = -3000; k <= 3000; k++) {
        let c = 0;
        for (let i = 40000; i < 200000; i += 2) c += s0[i] * (s1[i + k] || 0);
        if (c > best) { best = c; lag = k; }
      }
      ck('decoded, the sound lines up with the song to the sample (lag ' + lag + ')', lag === 0);
    } else skip('sound lined up with the song (needs ffmpeg)');
  }
  await page.close();

  console.log('\n4K');
  page = await openPage({ set: { vidQuality: 'uhd' } });
  const uhd = await exportVideo(page);
  const um = uhd && readMp4(uhd.buf);
  ck('4K at 60 asks for H.264 level 5.2 — 5.1 only carries 4K at 30 (' + (uhd && uhd.tap.cfg.codec) + ')',
     !!uhd && uhd.tap.cfg.codec === 'avc1.640034');
  ck('and comes out 2160×3840, every frame there', !!um && um.video.sizes.length === 360 &&
     /2160×3840/.test(uhd.spec));
  await page.close();

  console.log('\nH.265');
  page = await openPage({});
  const hasHevc = await page.evaluate(async () => {
    await new Promise(r => setTimeout(r, 300));
    return !!document.querySelector('#vidCodec option[value="h265"]');
  });
  if (hasHevc) {
    await page.evaluate(() => { const e = document.getElementById('vidCodec'); e.value = 'h265'; e.dispatchEvent(new Event('change', { bubbles: true })); });
    const h = await exportVideo(page);
    const m = h && readMp4(h.buf);
    ck('chosen, it is what comes out — frame by frame, as hvc1', !!m && m.video.entry.type === 'hvc1' &&
       !!find(m.video.entry.kids, 'hvcC') && /H\.265/.test(h.spec));
  } else skip('H.265 (this browser cannot encode it)');
  await page.close();

  console.log('\na background video');
  if (FFMPEG) {
    // 3 s at 30 fps, each frame showing its own number in a strip of blocks
    const bgv = path.join(TMP, 'bg.mp4');
    execFileSync(FFMPEG, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=gray:s=1080x1920:r=30:d=3',
      '-vf', "geq=lum='if(lt(Y\\,120)\\, 255*mod(floor(N/pow(2\\,floor(X/90)))\\,2)\\, 70)':cb=128:cr=128",
      '-c:v', 'libx264', '-preset', 'ultrafast', '-qp', '0', '-g', '30', '-pix_fmt', 'yuv420p', bgv]);
    const codes = [0, 1, 2, 3, 59, 60, 61, 89, 90, 91, 178, 179, 180, 181, 182, 299, 300, 301];
    page = await openPage({ bg: bgv, codes });
    const r = await exportVideo(page);
    const got = r ? r.tap.codes : {};
    const wrong = codes.filter(i => got[i] !== Math.floor(((i / 60) % 3 + 1e-4) * 30));
    ck('it is rendered frame by frame, not recorded live', !!r && /constant quality/.test(r.spec));
    ck('every frame shows exactly the background frame of its moment, across the loop (' +
       (wrong.length ? 'wrong: ' + wrong.map(i => i + '→' + got[i]).join(' ') : codes.length + ' checked') + ')',
       !!r && wrong.length === 0);
    // the preview shows the frame the export will: parked at 4.2 s, that is
    // frame 36 of the loop
    await page.evaluate(() => { const p = document.getElementById('player'); p.pause(); p.currentTime = 4.2; });
    await sleep(900);
    const shown = await page.evaluate(() => {
      const c = document.getElementById('videoCanvas');
      const x = c.getContext('2d').getImageData(0, Math.round(60 * c.height / 1920), c.width, 1).data;
      let code = 0;
      for (let k = 0; k < 12; k++) if (x[Math.round((k * 90 + 45) * c.width / 1080) * 4] > 128) code |= 1 << k;
      return code;
    });
    ck('and the preview, parked at 4.2 s, shows that same frame (' + shown + ', want 36)', shown === 36);
    await page.close();
  } else skip('background video frame by frame (needs ffmpeg to make one)');

  console.log('\nwhen the encoder is missing');
  page = await openPage({ noEncoder: true });
  const f = await exportVideo(page);
  const offered = await page.evaluate(() =>
    [...document.querySelectorAll('#vidResult button')].some(b => /real time/.test(b.textContent)));
  ck('it says so, rather than quietly recording live (' + (f && f.failed) + ')', !!f && !!f.failed);
  ck('and offers the real-time recorder as a choice', offered);
  await page.close();

  ck('no page errors' + (errors.length ? ': ' + errors[0] : ''), errors.length === 0);
  console.log(`\n${pass} passed, ${fail} failed\n`);
  await Promise.race([browser.close().catch(() => {}), sleep(5000)]);
  try { const pr = browser.process(); if (pr) pr.kill('SIGKILL'); } catch (e) {}
  fs.rmSync(TMP, { recursive: true, force: true });
  process.exitCode = fail ? 1 : 0;
})();
