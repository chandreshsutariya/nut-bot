/*
 * Who may read the update logs, on the real stamper_server.py: admins, and
 * nobody else. The admin login is one; nsswami is one from the start; the
 * admin panel makes a user one, or not. A throwaway accounts file (--db), so
 * nothing real is touched.
 *   cd audio/tests && node admins.test.js
 */
const { spawn } = require('child_process');
const http = require('http'); const net = require('net');
const path = require('path'); const fs = require('fs'); const os = require('os');
const ROOT = path.resolve(__dirname, '..');
let pass = 0, fail = 0;
const ck = (n, o) => { console.log((o ? '  PASS ' : '  FAIL ') + n); o ? pass++ : fail++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const freePort = () => new Promise(r => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });

// a browser of its own: one cookie jar each
function client(port) {
  let cookie = '';
  return (url, body) => new Promise((res, rej) => {
    const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const rq = http.request({ host: '127.0.0.1', port, path: url, method: data ? 'POST' : 'GET',
      headers: Object.assign({ Cookie: cookie }, data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {}) }, rs => {
      let t = '';
      rs.on('data', c => t += c);
      rs.on('end', () => {
        const set = rs.headers['set-cookie'];
        if (set) cookie = set.map(c => c.split(';')[0]).join('; ');
        let j = null; try { j = JSON.parse(t); } catch (e) {}
        res({ status: rs.statusCode, json: j });
      });
    });
    rq.on('error', rej);
    if (data) rq.write(data);
    rq.end();
  });
}

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stamper-admins-'));
  const port = await freePort();
  const srv = spawn('python3', [path.join(ROOT, 'stamper_server.py'), '--host', '127.0.0.1', '--port', String(port),
    '--db', path.join(tmp, 'auth.db'), '--set-admin-password', 'admin-pw-1'], { stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  srv.stdout.on('data', d => log += d); srv.stderr.on('data', d => log += d);
  const anon = client(port);
  for (let i = 0; i < 100; i++) {
    try { await anon('/api/health'); break; } catch (e) { await sleep(150); }
  }

  try {
    console.log('\nnobody logged in');
    ck('the logs are refused (401)', (await anon('/api/versions')).status === 401);

    console.log('\nthe admin login');
    const admin = client(port);
    ck('logs in', (await admin('/api/admin/login', { password: 'admin-pw-1' })).status === 200);
    const h = (await admin('/api/health')).json || {};
    ck('the health check says admin', h.admin === true);
    const v = await admin('/api/versions');
    const keys = v.json && v.json.systems ? v.json.systems.map(x => x.key) : [];
    ck('the logs come back, a list per system (' + keys.join(', ') + ')',
      v.status === 200 && keys[0] === 'stamper' && keys.includes('sung') &&
      v.json.systems.every(x => x.versions.length && x.versions[x.versions.length - 1].v === '1.0'));

    console.log('\nnsswami, an admin from the start');
    const code1 = (await admin('/api/admin/invite', {})).json.code;
    const ns = client(port);
    ck('signs up', (await ns('/api/signup', { username: 'nsswami', password: 'secret-1', invite: code1 })).status === 200);
    ck('the health check says admin', ((await ns('/api/health')).json || {}).admin === true);
    ck('and gets the logs', (await ns('/api/versions')).status === 200);

    console.log('\nsomeone else');
    const code2 = (await admin('/api/admin/invite', {})).json.code;
    const other = client(port);
    ck('signs up', (await other('/api/signup', { username: 'someone', password: 'secret-2', invite: code2 })).status === 200);
    ck('the health check says not an admin', ((await other('/api/health')).json || {}).admin === false);
    ck('and the logs are refused (403)', (await other('/api/versions')).status === 403);
    ck('cannot make themselves one', (await other('/api/admin/setadmin', { username: 'someone', admin: true })).status === 401 &&
      (await other('/api/versions')).status === 403);

    console.log('\nthe admin panel');
    const users = (await admin('/api/admin/users')).json || {};
    const flag = n => (users.users || []).find(u => u.username === n).admin;
    ck('lists who is an admin', flag('nsswami') === true && flag('someone') === false && (users.admins || []).includes('nsswami'));
    ck('makes someone an admin', (await admin('/api/admin/setadmin', { username: 'someone', admin: true })).status === 200 &&
      (await other('/api/versions')).status === 200 && ((await other('/api/health')).json || {}).admin === true);
    ck('and takes it away again', (await admin('/api/admin/setadmin', { username: 'someone', admin: false })).status === 200 &&
      (await other('/api/versions')).status === 403);
    await admin('/api/admin/setadmin', { username: 'nsswami', admin: false });
    ck('nsswami too, if asked — and it stays that way', (await ns('/api/versions')).status === 403);

    console.log('\nafter a restart');
    srv.kill(); await sleep(400);
    const srv2 = spawn('python3', [path.join(ROOT, 'stamper_server.py'), '--host', '127.0.0.1', '--port', String(port),
      '--db', path.join(tmp, 'auth.db')], { stdio: 'ignore' });
    for (let i = 0; i < 100; i++) {
      try { await anon('/api/health'); break; } catch (e) { await sleep(150); }
    }
    const again = client(port);
    await again('/api/login', { username: 'nsswami', password: 'secret-1' });
    ck('nsswami is not made an admin again behind the panel\'s back', (await again('/api/versions')).status === 403);
    srv2.kill();
  } catch (e) {
    ck('no errors: ' + e.message + '\n' + log.slice(-800), false);
  }
  srv.kill();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`\n${pass} passed, ${fail} failed\n`);
  process.exitCode = fail ? 1 : 0;
})();
