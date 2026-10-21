#!/usr/bin/env node
/*
 * Builds word-stamper.html — the shareable copy of stamper.html with AI auto
 * stamping, and everything else that needs the server, taken out: it makes
 * its videos in the browser.
 *
 *   node tools/make-share.js            write it
 *   node tools/make-share.js --check    fail if the file on disk is stale
 *
 * The output is a single self-contained file that runs from a double-click,
 * with no server and no dependencies. It is GENERATED, so edit stamper.html
 * and run this again — never edit word-stamper.html by hand.
 *
 * Two mechanisms, both of which fail loudly rather than quietly produce a
 * wrong file:
 *   CUTS   whole regions between /* #auto *​/ … /* #auto-end *​/ markers
 *          (or the <!-- --> form), and the same with #server for what only
 *          the hosted app does — making videos on the server, its fonts.
 *          Anything added inside a marked region later is dropped
 *          automatically.
 *   SWAPS  sentences that merely MENTION auto stamping. Each must match
 *          exactly once, so a reworded line breaks the build instead of
 *          leaving a dangling reference to a feature that isn't there.
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'stamper.html');
const OUT = path.join(ROOT, 'word-stamper.html');

// prose that names the feature without being part of it
const SWAPS = [
  // the What's new list: the version that brought it is named for what else it brought
  ["title: 'Auto stamping, and re-stamping'", "title: 'Re-stamping'"],
  ["title: 'The timing offset, and sign-in'", "title: 'The timing offset'"],
  ["title: \"From the book's lyrics to a stamped kirtan\"", "title: 'Review marks follow the lines'"],

  ['Use it to overwrite AI stamps while the song plays.',
   'Use it to overwrite stamps you have already made, while the song plays.'],

  ["// same delta, so the AI's word-by-word timing follows the correction",
   '// same delta, so the word-by-word timing follows the correction'],

  ['// (re)stamping a line\'s start: stale explicit ends (e.g. from an AI\n    // auto-stamp) can now overlap — clamp earlier ends to t, drop an own',
   '// (re)stamping a line\'s start: a stale explicit end can now overlap —\n    // clamp earlier ends to t, drop an own'],

  ['// "/" (or "|") splits the line there — the AI stamps every word, so each new\n  // line starts at its first word\'s own stamp.',
   '// "/" (or "|") splits the line there — every word carries its own stamp,\n  // so each new line starts at its first word\'s.'],

  ['// An ABSENT key is not an empty one. Auto stamping hands back a project\n    // built from the Gujarati alone — it has no "english" at all — and\n    // treating that as "" threw away a translation the aligner never saw and\n    // could not give back. A file saved here always carries the key, even\n    // empty, so clearing still clears.',
   '// An ABSENT key is not an empty one. A project built from the Gujarati\n    // alone carries no "english" at all, and treating that as "" threw away a\n    // translation whoever wrote that file never saw and could not give back.\n    // A file saved here always carries the key, even empty, so clearing\n    // still clears.'],
];

function build(src) {
  // drop each marked region, markers included
  let out = src;
  for (const tag of ['auto', 'server']) {
    const cut = new RegExp('^[ \\t]*(?:\\/\\* #' + tag + ' \\*\\/|<!-- #' + tag + ' -->)[\\s\\S]*?' +
      '(?:\\/\\* #' + tag + '-end \\*\\/|<!-- #' + tag + '-end -->)[ \\t]*\\n', 'gm');
    const before = (out.match(new RegExp('#' + tag + '-end', 'g')) || []).length;
    if (!before) throw new Error('no #' + tag + ' markers in stamper.html — has the source changed?');
    out = out.replace(cut, '');
    const left = (out.match(new RegExp('#' + tag + '\\b', 'g')) || []).length;
    if (left) throw new Error(left + ' #' + tag + ' marker(s) left unmatched — check the pairs');
  }

  for (const [from, to] of SWAPS) {
    const n = out.split(from).length - 1;
    if (n !== 1) throw new Error(`SWAP matched ${n} times, expected 1:\n  ${from.slice(0, 70)}…`);
    out = out.replace(from, to);
  }

  // anything still naming the feature is a reference to something that is no
  // longer in the file
  const stray = out.match(/autoStamp|autoSection|autoVocals|autoStatus|auto[- ]stamp|Auto stamp/gi);
  if (stray) throw new Error('auto stamping still referenced: ' + [...new Set(stray)].join(', '));
  const srv = out.match(/serverRenderMain|startServerRender|vidUseServedFonts|vidServerReady|\/api\/render/g);
  if (srv) throw new Error('server rendering still referenced: ' + [...new Set(srv)].join(', '));

  let rev = 'unknown';
  try {
    rev = execFileSync('git', ['-C', ROOT, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch (e) {}

  return out.replace('<!DOCTYPE html>', '<!DOCTYPE html>\n<!--\n' +
    '  Word Stamper — time Gujarati kirtan lyrics against an MP3 and export SRT\n' +
    '  subtitles or a lyrics video. One file: save it anywhere and open it in a\n' +
    '  browser. Nothing is uploaded; the audio and your work stay on this machine.\n\n' +
    '  Generated from stamper.html (' + rev + ') by tools/make-share.js — do not edit\n' +
    '  this file by hand, the next build overwrites it.\n-->');
}

const out = build(fs.readFileSync(SRC, 'utf8'));

if (process.argv.includes('--check')) {
  const have = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
  // the provenance line carries the commit, which moves on its own
  const strip = t => t.replace(/  Generated from stamper\.html \([^)]*\)/, '');
  if (strip(have) !== strip(out)) {
    console.error('word-stamper.html is out of date — run: node tools/make-share.js');
    process.exit(1);
  }
  console.log('word-stamper.html is up to date');
} else {
  fs.writeFileSync(OUT, out);
  const kb = n => (n / 1024).toFixed(0) + ' KB';
  console.log('wrote ' + path.relative(ROOT, OUT) + ' — ' + kb(out.length) +
              ' (from ' + kb(fs.statSync(SRC).size) + ')');
}
