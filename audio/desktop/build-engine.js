/*
 * Freeze the alignment server into a single executable, so the desktop app
 * needs no Python on the machine it runs on.
 *
 *   cd audio/desktop && node build-engine.js
 *
 * Output: desktop/engine/word-stamper-engine[.exe], which main.js runs in
 * place of `python3 stamper_server.py`. Everything else about the app is
 * unchanged — it is the same server, just without needing an interpreter.
 *
 * This is the heavy part of the build: torch alone is a couple of GB, and
 * PyInstaller has to be told about a lot of it by hand because stable-ts,
 * torchaudio and demucs all load things dynamically that a static scan
 * cannot see.
 *
 * Model weights are NOT frozen in. They download on first use into the app's
 * own folder, which keeps the installer to roughly a gigabyte instead of five
 * and means a model can be swapped without rebuilding. For a machine that
 * will never have internet, see "Seeding the models offline" in README.md.
 */
'use strict';

const { execFileSync, spawnSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const HERE = __dirname;
const REPO = path.join(HERE, '..');
const VENV = path.join(REPO, '.venv');
const WIN = process.platform === 'win32';
const PY = WIN ? path.join(VENV, 'Scripts', 'python.exe') : path.join(VENV, 'bin', 'python3');
const OUT = path.join(HERE, 'engine');

const say = s => console.log('\n\x1b[1m' + s + '\x1b[0m');
const run = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { stdio: 'inherit', ...opts });
  if (r.status !== 0) {
    throw new Error(cmd + ' ' + args.join(' ') + ' exited with ' + (r.status ?? r.signal));
  }
};

// 1. the virtualenv the alignment stack lives in
if (!fs.existsSync(PY)) {
  say('Creating the virtualenv (one time)…');
  run(WIN ? 'python' : 'python3', ['-m', 'venv', VENV]);
}
say('Installing the alignment stack — several GB the first time…');
run(PY, ['-m', 'pip', 'install', '--upgrade', 'pip', 'pyinstaller']);
run(PY, ['-m', 'pip', 'install', '-r', path.join(REPO, 'requirements.txt')]);

// 2. Packages that load things PyInstaller's scan cannot follow. torch and
//    torchaudio pull in native libraries and data files; stable_ts and whisper
//    read their tokenizer and assets at runtime; demucs looks up its models by
//    name through a registry.
const COLLECT = ['torch', 'torchaudio', 'torchgen', 'stable_whisper', 'whisper',
                 'demucs', 'uroman', 'soundfile', 'julius', 'openunmix',
                 'tiktoken', 'tiktoken_ext', 'numba', 'llvmlite', 'lameenc'];
const HIDDEN = ['stable_whisper', 'whisper', 'uroman', 'torchaudio.pipelines',
                'torchaudio.pipelines._wav2vec2', 'tiktoken_ext.openai_public',
                'encodings.idna'];

const args = [
  '-m', 'PyInstaller',
  '--noconfirm', '--clean',
  '--name', 'word-stamper-engine',
  '--distpath', OUT,
  '--workpath', path.join(HERE, '.build'),
  '--specpath', path.join(HERE, '.build'),
  // one directory, not one file: a --onefile build of torch unpacks a couple
  // of GB to a temp folder on every single launch, which takes ages
  '--console',
  path.join(REPO, 'stamper_server.py'),
];
for (const p of COLLECT) args.push('--collect-all', p);
for (const h of HIDDEN) args.push('--hidden-import', h);
// the pages the server serves, which it reads from beside itself at runtime
for (const f of ['stamper.html', 'stamper_auth.py', 'align_lyrics.py', 'sung_lyrics.py', 'gu_translit.py',
                 'sung_flamingo.py', 'jobstop.py', 'stamper_versions.py', 'sung_lyrics_versions.py',
                 'english_lyrics_versions.py', 'english_lyrics.py', 'english_lyrics_words.json']) {
  args.push('--add-data', path.join(REPO, f) + (WIN ? ';.' : ':.'));
}
// the fonts every device draws the video with — the same files the hosted
// app hands out, so a video looks the same whichever of them made it
args.push('--add-data', path.join(REPO, 'fonts') + (WIN ? ';fonts' : ':fonts'));

say('Freezing the engine — this takes a while…');
run(PY, args);

// 3. PyInstaller puts the binary in engine/word-stamper-engine/; main.js
//    expects it at engine/word-stamper-engine[.exe], so flatten the wrapper.
const inner = path.join(OUT, 'word-stamper-engine');
const exe = 'word-stamper-engine' + (WIN ? '.exe' : '');
if (fs.existsSync(path.join(inner, exe))) {
  for (const f of fs.readdirSync(inner)) {
    fs.renameSync(path.join(inner, f), path.join(OUT, f));
  }
  fs.rmdirSync(inner);
}

const built = path.join(OUT, exe);
if (!fs.existsSync(built)) throw new Error('the engine was not produced at ' + built);

// 4. Prove it starts and answers before anyone ships it.
say('Checking the frozen engine answers…');
const port = 8787;
const child = require('child_process').spawn(built,
  ['--host', '127.0.0.1', '--port', String(port), '--no-auth'], { stdio: 'pipe' });
let log = '';
child.stdout.on('data', d => { log += d; });
child.stderr.on('data', d => { log += d; });
const http = require('http');
const ask = () => new Promise(res => {
  const r = http.get({ host: '127.0.0.1', port, path: '/api/health', timeout: 1500 },
    x => { let b = ''; x.on('data', d => b += d); x.on('end', () => res(b)); });
  r.on('error', () => res(null));
  r.on('timeout', () => { r.destroy(); res(null); });
});
(async () => {
  let body = null;
  for (let i = 0; i < 60 && !body; i++) {
    await new Promise(r => setTimeout(r, 1000));
    body = await ask();
  }
  child.kill('SIGTERM');
  if (!body || !/"ok":\s*true/.test(body)) {
    console.error('\n' + log.slice(-3000));
    throw new Error('the frozen engine did not answer /api/health');
  }
  say('Engine ready: ' + body.trim());
  console.log('  ' + built);
  console.log('  electron-builder will pick it up from desktop/engine/');
})();
