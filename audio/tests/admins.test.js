/*
 * Who may read the update logs, on the real stamper_server.py: admins, and
 * nobody else. The admin login is one; chandreshjsutariya and nsswami always
 * are; the admin panel makes anyone else one, or not. A throwaway accounts file (--db), so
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

    console.log('\nchandreshjsutariya and nsswami, admins always');
    const code1 = (await admin('/api/admin/invite', {})).json.code;
    const ns = client(port);
    ck('nsswami signs up', (await ns('/api/signup', { username: 'nsswami', password: 'secret-1', invite: code1 })).status === 200);
    ck('the health check says admin', ((await ns('/api/health')).json || {}).admin === true);
    ck('and gets the logs', (await ns('/api/versions')).status === 200);
    const code0 = (await admin('/api/admin/invite', {})).json.code;
    const cs = client(port);
    ck('chandreshjsutariya signs up', (await cs('/api/signup', { username: 'chandreshjsutariya', password: 'secret-0', invite: code0 })).status === 200);
    ck('and is an admin too, with the logs', ((await cs('/api/health')).json || {}).admin === true && (await cs('/api/versions')).status === 200);

    console.log('\nsomeone else');
    const code2 = (await admin('/api/admin/invite', {})).json.code;
    const other = client(port);
    ck('signs up', (await other('/api/signup', { username: 'someone', password: 'secret-2', invite: code2 })).status === 200);
    ck('the health check says not an admin', ((await other('/api/health')).json || {}).admin === false);
    ck('and the logs are refused (403)', (await other('/api/versions')).status === 403);
    ck('cannot make themselves one', (await other('/api/admin/setadmin', { username: 'someone', admin: true })).status === 401 &&
      (await other('/api/versions')).status === 403);

    const hv = ((await other('/api/health')).json || {}).versions || {};
    ck('but is told which version each system is (' + Object.entries(hv).map(([k, v]) => k + ' ' + v).join(', ') + ')',
      /^\d+\.\d+$/.test(hv.stamper || '') && /^\d+\.\d+$/.test(hv.sung || ''));

    console.log('\nthe admin panel');
    const users = (await admin('/api/admin/users')).json || {};
    const flag = n => (users.users || []).find(u => u.username === n).admin;
    const always = n => (users.users || []).find(u => u.username === n).always;
    ck('lists who is an admin', flag('nsswami') === true && flag('chandreshjsutariya') === true && flag('someone') === false &&
      (users.admins || []).includes('nsswami'));
    ck('and who always is', always('nsswami') === true && always('chandreshjsutariya') === true && always('someone') === false);
    ck('makes someone an admin', (await admin('/api/admin/setadmin', { username: 'someone', admin: true })).status === 200 &&
      (await other('/api/versions')).status === 200 && ((await other('/api/health')).json || {}).admin === true);
    ck('and takes it away again', (await admin('/api/admin/setadmin', { username: 'someone', admin: false })).status === 200 &&
      (await other('/api/versions')).status === 403);
    const off = await admin('/api/admin/setadmin', { username: 'nsswami', admin: false });
    ck('but cannot take nsswami off (' + ((off.json || {}).error || off.status) + ')', off.status === 400 && (await ns('/api/versions')).status === 200);
    await admin('/api/admin/setadmin', { username: 'someone', admin: true });

    console.log('\nafter a restart');
    srv.kill(); await sleep(400);
    const srv2 = spawn('python3', [path.join(ROOT, 'stamper_server.py'), '--host', '127.0.0.1', '--port', String(port),
      '--db', path.join(tmp, 'auth.db')], { stdio: 'ignore' });
    for (let i = 0; i < 100; i++) {
      try { await anon('/api/health'); break; } catch (e) { await sleep(150); }
    }
    const again = client(port);
    await again('/api/login', { username: 'nsswami', password: 'secret-1' });
    ck('nsswami is still an admin', (await again('/api/versions')).status === 200);
    const again2 = client(port);
    await again2('/api/login', { username: 'someone', password: 'secret-2' });
    ck('and so is the one the panel made one', (await again2('/api/versions')).status === 200);
    srv2.kill();
    console.log('\nlogins off');
    for (const [flags, who] of [[['--no-auth'], 'nobody'], [['--no-auth', '--local-admin'], 'the machine itself']]) {
      const p2 = await freePort();
      const s2 = spawn('python3', [path.join(ROOT, 'stamper_server.py'), '--host', '127.0.0.1', '--port', String(p2),
        '--db', path.join(tmp, 'auth2.db'), ...flags], { stdio: 'ignore' });
      const c2 = client(p2);
      for (let i = 0; i < 100; i++) { try { await c2('/api/health'); break; } catch (e) { await sleep(150); } }
      const h2 = (await c2('/api/health')).json || {};
      const v2 = (await c2('/api/versions')).status;
      if (flags.length === 1) {
        ck('without --local-admin nobody is an admin, and the logs go to nobody (' + v2 + ')', h2.admin === false && v2 === 403);
      } else {
        ck('with --local-admin the person at the machine is one, and gets the logs', h2.admin === true && v2 === 200);
        const proxied = await new Promise(res => http.get({ host: '127.0.0.1', port: p2, path: '/api/versions',
          headers: { 'X-Forwarded-For': '203.0.113.9' } }, rs => { rs.resume(); res(rs.statusCode); }));
        ck('but never a request a proxy passed on (' + proxied + ')', proxied === 403);
      }
      ck('either way everyone is told the versions', /^\d+\.\d+$/.test((h2.versions || {}).stamper || ''));
      s2.kill();
    }
  } catch (e) {
    ck('no errors: ' + e.message + '\n' + log.slice(-800), false);
  }
  srv.kill();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`\n${pass} passed, ${fail} failed\n`);
  process.exitCode = fail ? 1 : 0;
})();
