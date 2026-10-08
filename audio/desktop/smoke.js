/*
 * Does the desktop app actually come up with auto stamping available?
 *   cd audio/desktop && node smoke.js
 * Starts Electron for real, waits for the window, and asks the page.
 */
const { spawn } = require('child_process');
const path = require('path');
const ELECTRON = require('electron');
const out = [];
const p = spawn(ELECTRON, ['.', '--smoke'], { cwd: __dirname, env: { ...process.env, SMOKE: '1' } });
p.stdout.on('data', d => { out.push(String(d)); process.stdout.write(String(d)); });
p.stderr.on('data', d => { out.push(String(d)); process.stderr.write(String(d)); });
setTimeout(() => { p.kill('SIGTERM'); }, 25000);
p.on('exit', c => {
  const t = out.join('');
  const ok = /SMOKE result: (\{.*\})/.exec(t);
  console.log('\n--- ' + (ok ? ok[1] : 'no result captured'));
  process.exitCode = ok && /"autoStamp":true/.test(ok[1]) ? 0 : 1;
});
