/*
 * Runs every suite and summarises.
 *   cd audio/tests && node run-all.js
 * Exits non-zero if any suite fails, so it drops into CI unchanged.
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const suites = fs.readdirSync(__dirname)
  .filter(f => f.endsWith('.test.js'))
  .sort();

let failed = 0;
const rows = [];
for (const s of suites) {
  const t0 = Date.now();
  let out = '', ok = true;
  try {
    out = execFileSync(process.execPath, [path.join(__dirname, s)],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    ok = false;
    out = (e.stdout || '') + (e.stderr || '');
    failed++;
  }
  const m = out.match(/(\d+) passed, (\d+) failed/);
  // No summary line is a FAILURE, not an empty pass. A suite whose output was
  // cut short used to be counted as zero checks and still shown with a tick,
  // which quietly took its checks out of the total.
  if (!m) { ok = false; failed++; out += '\nError: suite printed no summary line'; }
  rows.push({ suite: s.replace('.test.js', ''), ok,
              pass: m ? +m[1] : 0, fail: m ? +m[2] : 0,
              secs: ((Date.now() - t0) / 1000).toFixed(1) });
  if (!ok || (m && +m[2] > 0)) {
    console.log('\n--- ' + s + ' ---');
    out.split('\n').filter(l => /FAIL|Error/.test(l)).forEach(l => console.log(l));
  }
}

console.log('');
let p = 0, f = 0;
for (const r of rows) {
  p += r.pass; f += r.fail;
  console.log(`  ${r.ok && !r.fail ? '✔' : '✘'} ${r.suite.padEnd(16)} ${String(r.pass).padStart(3)} passed` +
              (r.fail ? `, ${r.fail} failed` : '') + `   ${r.secs}s`);
}
// A suite that fell over counts in the headline even when it reported no
// individual failures — otherwise the line reads "0 failed" under a ✘.
const bad = rows.filter(r => !r.ok || r.fail).length;
console.log(`\n  ${rows.length} suites, ${p} checks, ${f} failed` +
            (bad ? `, ${bad} suite(s) not ok` : '') + '\n');
process.exitCode = (failed || f || bad) ? 1 : 0;
