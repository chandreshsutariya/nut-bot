"""stamper_auth.py — users, one-time invites, sessions and the auth pages.

Used by stamper_server.py. Pure stdlib: SQLite storage, scrypt password
hashing, random session tokens in an HttpOnly cookie.

Model:
  * signup needs a ONE-TIME invite code, created in the admin panel (/admin);
    the code expires the moment one account is created with it
  * users then log in with username + password
  * the admin password is generated on first run (printed to the console) and
    can be changed with:  python3 stamper_server.py --set-admin-password NEW
  * admins see the update logs (What's new) of every system: the admin login,
    chandreshjsutariya and nsswami always, and the users ticked Admin in the
    admin panel
"""

import hashlib
import json
import secrets
import sqlite3
import threading
import time

SESSION_TTL = 30 * 24 * 3600          # 30 days
FAIL_WINDOW, FAIL_MAX = 300, 8        # per-IP: max 8 failed attempts / 5 min
SECURE_COOKIES = False                # set by the server when TLS is enabled

_conn = None
_lock = threading.Lock()
_fails = {}                           # ip -> [monotonic timestamps]

_SCHEMA = """
CREATE TABLE IF NOT EXISTS meta    (k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE IF NOT EXISTS users   (id INTEGER PRIMARY KEY AUTOINCREMENT,
                                    username TEXT UNIQUE COLLATE NOCASE,
                                    salt BLOB, hash BLOB,
                                    invite TEXT, created REAL);
CREATE TABLE IF NOT EXISTS invites (code TEXT PRIMARY KEY, created REAL,
                                    used_by TEXT, used_at REAL,
                                    revoked INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, username TEXT,
                                    role TEXT, created REAL, expires REAL);
"""


# Who the admins are, beside the admin login. These two always are, whatever
# the panel says; anyone else is one when ticked Admin in the admin panel (kept
# in the database, meta 'admins').
OWNERS = ("chandreshjsutariya", "nsswami")


def _hash(password, salt):
    return hashlib.scrypt(password.encode("utf-8"), salt=salt, n=16384, r=8, p=1)


def init(db_path):
    """Open/create the DB. Returns the generated admin password on the very
    first run (caller prints it), else None."""
    global _conn
    _conn = sqlite3.connect(str(db_path), check_same_thread=False)
    _conn.executescript(_SCHEMA)
    _conn.commit()
    with _lock:
        row = _conn.execute("SELECT v FROM meta WHERE k='admin_hash'").fetchone()
    if row:
        return None
    password = "-".join(secrets.token_hex(2) for _ in range(3))
    set_admin_password(password)
    return password


def set_admin_password(password):
    salt = secrets.token_bytes(16)
    with _lock:
        _conn.execute("INSERT OR REPLACE INTO meta VALUES ('admin_salt', ?)", (salt.hex(),))
        _conn.execute("INSERT OR REPLACE INTO meta VALUES ('admin_hash', ?)",
                      (_hash(password, salt).hex(),))
        _conn.commit()


def check_admin_password(password):
    with _lock:
        salt = _conn.execute("SELECT v FROM meta WHERE k='admin_salt'").fetchone()
        want = _conn.execute("SELECT v FROM meta WHERE k='admin_hash'").fetchone()
    if not salt or not want:
        return False
    got = _hash(password or "", bytes.fromhex(salt[0]))
    return secrets.compare_digest(got.hex(), want[0])


# ---------------------------------------------------------------- rate limit
def throttled(ip):
    now = time.monotonic()
    hits = [t for t in _fails.get(ip, []) if now - t < FAIL_WINDOW]
    _fails[ip] = hits
    return len(hits) >= FAIL_MAX


def record_failure(ip):
    _fails.setdefault(ip, []).append(time.monotonic())


# ------------------------------------------------------------------- invites
_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"   # no 0/O/1/I/L


def new_invite():
    code = "-".join("".join(secrets.choice(_CODE_ALPHABET) for _ in range(4))
                    for _ in range(2))
    with _lock:
        _conn.execute("INSERT INTO invites (code, created) VALUES (?, ?)",
                      (code, time.time()))
        _conn.commit()
    return code


def list_invites():
    with _lock:
        rows = _conn.execute(
            "SELECT code, created, used_by, used_at, revoked FROM invites "
            "ORDER BY created DESC").fetchall()
    return [{"code": c, "created": cr, "usedBy": ub, "usedAt": ua,
             "revoked": bool(rv)} for c, cr, ub, ua, rv in rows]


def revoke_invite(code):
    with _lock:
        cur = _conn.execute(
            "UPDATE invites SET revoked=1 WHERE code=? AND used_by IS NULL", (code,))
        _conn.commit()
    return cur.rowcount > 0


# --------------------------------------------------------------------- users
def create_user(username, password, invite_code):
    """Returns an error string, or None on success (invite becomes used)."""
    username = (username or "").strip()
    if not (3 <= len(username) <= 32) or not username.replace("_", "").replace(
            ".", "").replace("-", "").isalnum():
        return "username must be 3–32 letters/digits (._- allowed)"
    if len(password or "") < 6:
        return "password must be at least 6 characters"
    code = (invite_code or "").strip().upper()
    with _lock:
        row = _conn.execute(
            "SELECT used_by, revoked FROM invites WHERE code=?", (code,)).fetchone()
        if not row:
            return "invalid invite code"
        if row[0]:
            return "this invite code was already used"
        if row[1]:
            return "this invite code was revoked"
        if _conn.execute("SELECT 1 FROM users WHERE username=?", (username,)).fetchone():
            return "this username is taken"
        salt = secrets.token_bytes(16)
        _conn.execute(
            "INSERT INTO users (username, salt, hash, invite, created) VALUES (?,?,?,?,?)",
            (username, salt, _hash(password, salt), code, time.time()))
        _conn.execute("UPDATE invites SET used_by=?, used_at=? WHERE code=?",
                      (username, time.time(), code))
        _conn.commit()
    return None


def verify_user(username, password):
    with _lock:
        row = _conn.execute(
            "SELECT username, salt, hash FROM users WHERE username=?",
            ((username or "").strip(),)).fetchone()
    if not row:
        _hash(password or "", b"x" * 16)   # constant-time-ish: hash anyway
        return None
    if secrets.compare_digest(_hash(password or "", row[1]), bytes(row[2])):
        return row[0]
    return None


def list_users():
    with _lock:
        rows = _conn.execute(
            "SELECT username, invite, created FROM users ORDER BY created").fetchall()
    names = {a.lower() for a in admins()}
    return [{"username": u, "invite": i, "created": c, "admin": u.lower() in names,
             "always": u.lower() in OWNERS} for u, i, c in rows]


# -------------------------------------------------------------------- admins
def admins():
    """The usernames that are admins (the admin login is one besides): the
    owners, always, then whoever the panel made one."""
    with _lock:
        row = _conn.execute("SELECT v FROM meta WHERE k='admins'").fetchone()
    made = json.loads(row[0]) if row else []
    return list(OWNERS) + [a for a in made if a.lower() not in OWNERS]


def set_admin(username, on):
    """Make a username an admin, or not; returns the admins as they now are.
    The owners stay admins whatever is asked."""
    username = (username or "").strip()
    with _lock:
        row = _conn.execute("SELECT v FROM meta WHERE k='admins'").fetchone()
    made = json.loads(row[0]) if row else []
    now = [a for a in made if a.lower() != username.lower() and a.lower() not in OWNERS]
    if on and username and username.lower() not in OWNERS:
        now.append(username)
    now.sort(key=str.lower)
    with _lock:
        _conn.execute("INSERT OR REPLACE INTO meta VALUES ('admins', ?)", (json.dumps(now),))
        _conn.commit()
    return admins()


def is_admin(session):
    """Whether a session is an admin's: the admin login, an owner, or a user made one."""
    if not session:
        return False
    if session.get("role") == "admin":
        return True
    name = (session.get("username") or "").lower()
    return bool(name) and name in {a.lower() for a in admins()}


def delete_user(username):
    with _lock:
        cur = _conn.execute("DELETE FROM users WHERE username=?", (username,))
        _conn.execute("DELETE FROM sessions WHERE username=? AND role='user'", (username,))
        _conn.commit()
    return cur.rowcount > 0


# ------------------------------------------------------------------ sessions
def new_session(username, role):
    token = secrets.token_urlsafe(32)
    now = time.time()
    with _lock:
        _conn.execute("INSERT INTO sessions VALUES (?,?,?,?,?)",
                      (token, username, role, now, now + SESSION_TTL))
        _conn.execute("DELETE FROM sessions WHERE expires < ?", (now,))
        _conn.commit()
    return token


def get_session(token):
    if not token:
        return None
    with _lock:
        row = _conn.execute(
            "SELECT username, role, expires FROM sessions WHERE token=?",
            (token,)).fetchone()
    if not row or row[2] < time.time():
        return None
    return {"username": row[0], "role": row[1]}


def delete_session(token):
    with _lock:
        _conn.execute("DELETE FROM sessions WHERE token=?", (token,))
        _conn.commit()


def session_cookie(token, clear=False):
    secure = "; Secure" if SECURE_COOKIES else ""
    if clear:
        return f"stamper_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0{secure}"
    return (f"stamper_session={token}; Path=/; HttpOnly; SameSite=Lax; "
            f"Max-Age={SESSION_TTL}{secure}")


def token_from_headers(headers):
    for part in (headers.get("Cookie") or "").split(";"):
        k, _, v = part.strip().partition("=")
        if k == "stamper_session":
            return v
    return None


# ------------------------------------------------------------------ the pages
_STYLE = """
<style>
  :root { --bg:#0b0f1a; --panel:#121828; --panel2:#1a2236; --border:#273349;
          --text:#e7ecf5; --dim:#8b97ad; --accent:#22c55e; --accent-dark:#14532d;
          --danger:#ef4444; --blue:#3b82f6; }
  * { box-sizing:border-box; margin:0; }
  body { font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;
         background:var(--bg); color:var(--text); min-height:100vh;
         display:flex; align-items:center; justify-content:center; padding:20px; }
  .card { background:var(--panel); border:1px solid var(--border); border-radius:16px;
          padding:28px; width:100%; max-width:420px; }
  .card.wide { max-width:760px; }
  h1 { font-size:19px; margin-bottom:18px; }
  label { display:block; font-size:11px; color:var(--dim); text-transform:uppercase;
          letter-spacing:1px; margin:12px 0 5px; }
  input { width:100%; font:inherit; background:var(--panel2); color:var(--text);
          border:1px solid var(--border); border-radius:10px; padding:10px 12px; }
  button { font:inherit; color:var(--text); background:var(--panel2);
           border:1px solid var(--border); border-radius:22px; padding:10px 16px;
           cursor:pointer; margin-top:16px; width:100%; }
  button.primary { background:var(--accent-dark); border-color:var(--accent); color:#d9ffe6; }
  button.small { width:auto; padding:5px 12px; margin:0; font-size:12.5px; border-radius:8px; }
  button.danger { border-color:#6b2f34; color:#ffb4b4; }
  .tabs { display:flex; gap:8px; margin-bottom:6px; }
  .tabs button { margin-top:0; }
  .tabs button.on { background:var(--accent-dark); border-color:var(--accent); color:#d9ffe6; }
  .err { color:#ffb4b4; font-size:13px; margin-top:12px; min-height:18px; }
  .hint { color:var(--dim); font-size:12.5px; margin-top:12px; line-height:1.5; }
  table { width:100%; border-collapse:collapse; font-size:13px; margin-top:10px; }
  td, th { padding:7px 8px; border-bottom:1px solid var(--border); text-align:left; }
  th { color:var(--dim); font-size:11px; text-transform:uppercase; letter-spacing:1px; }
  .code { font-family:ui-monospace,Menlo,monospace; color:var(--accent); font-weight:700; }
  .dim { color:var(--dim); }
  .bigcode { font-family:ui-monospace,Menlo,monospace; font-size:26px; font-weight:700;
             color:var(--accent); background:var(--panel2); border:1px dashed var(--accent);
             border-radius:12px; padding:14px; text-align:center; margin-top:14px;
             user-select:all; cursor:pointer; }
  h2 { font-size:12px; color:var(--dim); text-transform:uppercase; letter-spacing:1px;
       margin:24px 0 4px; }
</style>
"""

LOGIN_PAGE = ("""<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>dedeman-AI-panel — Login</title>""" + _STYLE + """</head><body>
<div class="card">
  <h1>🎙️ dedeman-AI-panel</h1>
  <div class="tabs">
    <button id="tabLogin" class="on">Login</button>
    <button id="tabSignup">Sign up</button>
  </div>
  <form id="f">
    <div id="inviteRow" style="display:none;">
      <label>Invite code (from the admin)</label>
      <input id="invite" autocomplete="off" placeholder="XXXX-XXXX">
    </div>
    <label>Username</label>
    <input id="username" autocomplete="username" required>
    <label>Password</label>
    <input id="password" type="password" autocomplete="current-password" required>
    <button class="primary" id="go">Login</button>
    <div class="err" id="err"></div>
  </form>
  <div class="hint">Sign up needs a one-time invite code — ask the admin for one.
    Each code works for exactly one account.</div>
</div>
<script>
  let mode = 'login';
  const $ = id => document.getElementById(id);
  function setMode(m) {
    mode = m;
    $('tabLogin').className = m === 'login' ? 'on' : '';
    $('tabSignup').className = m === 'signup' ? 'on' : '';
    $('inviteRow').style.display = m === 'signup' ? '' : 'none';
    $('go').textContent = m === 'login' ? 'Login' : 'Create account';
    $('password').autocomplete = m === 'login' ? 'current-password' : 'new-password';
    $('err').textContent = '';
  }
  $('tabLogin').onclick = e => { e.preventDefault(); setMode('login'); };
  $('tabSignup').onclick = e => { e.preventDefault(); setMode('signup'); };
  $('f').onsubmit = async e => {
    e.preventDefault();
    $('err').textContent = '';
    const body = { username: $('username').value.trim(), password: $('password').value };
    if (mode === 'signup') body.invite = $('invite').value.trim();
    const r = await fetch(mode === 'login' ? '/api/login' : '/api/signup', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    if (r.ok) location.href = '/';
    else $('err').textContent = d.error || ('failed (' + r.status + ')');
  };
</script>
</body></html>""")

ADMIN_PAGE = ("""<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>dedeman-AI-panel — Admin</title>""" + _STYLE + """</head><body>
<div class="card wide">
  <h1>🛡️ dedeman-AI-panel — Admin</h1>
  <form id="loginBox" style="max-width:380px;">
    <label>Admin password</label>
    <input id="apw" type="password" autocomplete="current-password">
    <button class="primary">Login</button>
    <div class="err" id="aerr"></div>
  </form>
  <div id="panel" style="display:none;">
    <div style="display:flex; justify-content:space-between; align-items:center;">
      <button class="primary" id="newInvite" style="width:auto; margin-top:0;">➕ New one-time invite code</button>
      <button class="small" id="adminLogout">🚪 Logout</button>
    </div>
    <div class="bigcode" id="freshCode" style="display:none;" title="Click to copy"></div>
    <h2>Invite codes</h2>
    <table><thead><tr><th>Code</th><th>Status</th><th></th></tr></thead>
      <tbody id="invRows"></tbody></table>
    <h2>Users</h2>
    <table><thead><tr><th>Username</th><th>Joined</th><th>Invite</th><th>Admin</th><th></th></tr></thead>
      <tbody id="userRows"></tbody></table>
    <div class="hint" id="adminsNote"></div>
    <div class="hint">Admins see the update logs — What's new — of every system in the stamper;
      nobody else does. The admin login, chandreshjsutariya and nsswami always are.</div>
    <div class="hint">Each invite code allows exactly one signup, then expires.
      Revoking works only on unused codes. Deleting a user also logs them out
      everywhere. Change the admin password with
      <span class="code">--set-admin-password</span> on the server.</div>
  </div>
</div>
<script>
  const $ = id => document.getElementById(id);
  const fmt = t => t ? new Date(t * 1000).toLocaleString() : '';
  async function j(url, body) {
    const r = await fetch(url, body === undefined ? {} : {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body) });
    return { ok: r.ok, status: r.status, data: await r.json().catch(() => ({})) };
  }
  async function refresh() {
    const inv = await j('/api/admin/invites');
    if (!inv.ok) return show(false);
    $('invRows').innerHTML = inv.data.invites.map(i => {
      const st = i.revoked ? '<span class="dim">revoked</span>'
        : i.usedBy ? '<span class="dim">used by <b>' + i.usedBy + '</b> · ' + fmt(i.usedAt) + '</span>'
        : '<b style="color:var(--accent)">available</b>';
      const act = (!i.usedBy && !i.revoked)
        ? '<button class="small danger" data-revoke="' + i.code + '">Revoke</button>' : '';
      return '<tr><td class="code">' + i.code + '</td><td>' + st + '</td><td>' + act + '</td></tr>';
    }).join('') || '<tr><td colspan="3" class="dim">no invites yet</td></tr>';
    const us = await j('/api/admin/users');
    $('userRows').innerHTML = us.data.users.map(u =>
      '<tr><td><b>' + u.username + '</b></td><td class="dim">' + fmt(u.created) +
      '</td><td class="code">' + (u.invite || '') + '</td>' +
      '<td>' + (u.always ? '<span class="dim" title="Always an admin">✓ Admin, always</span>'
        : '<button class="small" data-admin="' + u.username + '" data-on="' + (u.admin ? 1 : 0) + '">' +
          (u.admin ? '✓ Admin' : 'Make admin') + '</button>') + '</td>' +
      '<td><button class="small danger" data-del="' + u.username + '">Delete</button></td></tr>'
    ).join('') || '<tr><td colspan="5" class="dim">no users yet</td></tr>';
    const have = new Set(us.data.users.map(u => u.username.toLowerCase()));
    const waiting = (us.data.admins || []).filter(a => !have.has(a.toLowerCase()));
    $('adminsNote').textContent = waiting.length
      ? 'Admin once they sign up: ' + waiting.join(', ') + '.' : '';
  }
  function show(admin) {
    $('loginBox').style.display = admin ? 'none' : '';
    $('panel').style.display = admin ? '' : 'none';
    if (admin) refresh();
  }
  $('loginBox').onsubmit = async e => {
    e.preventDefault();
    const r = await j('/api/admin/login', { password: $('apw').value });
    if (r.ok) show(true);
    else $('aerr').textContent = r.data.error || 'wrong password';
  };
  $('newInvite').onclick = async () => {
    const r = await j('/api/admin/invite', {});
    if (r.ok) {
      $('freshCode').textContent = r.data.code;
      $('freshCode').style.display = '';
      refresh();
    }
  };
  $('freshCode').onclick = () => {
    navigator.clipboard && navigator.clipboard.writeText($('freshCode').textContent);
  };
  $('adminLogout').onclick = async () => {
    await j('/api/logout', {});
    $('apw').value = '';
    $('freshCode').style.display = 'none';
    show(false);
  };
  document.addEventListener('click', async e => {
    const rv = e.target.dataset && e.target.dataset.revoke;
    const del = e.target.dataset && e.target.dataset.del;
    const adm = e.target.dataset && e.target.dataset.admin;
    if (adm) {
      const on = e.target.dataset.on !== '1';
      if (on || confirm('Take "' + adm + '" off the admins? They will no longer see the update logs.')) {
        await j('/api/admin/setadmin', { username: adm, admin: on }); refresh();
      }
    }
    if (rv && confirm('Revoke invite ' + rv + '?')) { await j('/api/admin/revoke', { code: rv }); refresh(); }
    if (del && confirm('Delete user "' + del + '"? They will be logged out everywhere.')) {
      await j('/api/admin/deluser', { username: del }); refresh();
    }
  });
  j('/api/admin/me').then(r => show(r.ok && r.data.admin));
</script>
</body></html>""")
