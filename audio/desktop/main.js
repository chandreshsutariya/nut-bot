/*
 * Word Stamper, as a desktop application.
 *
 * The app already talks to a local HTTP API for auto stamping, so the desktop
 * build does not reinvent anything: it starts that same server as a child
 * process on a loopback port nobody else can reach, waits for it to answer,
 * and points a window at it. stamper.html is not modified at all — it sees an
 * http:// origin answering /api/health and shows the 🤖 Auto stamp button
 * exactly as it does when you host it.
 *
 * Everything that never needed the server — stamping, the timeline, SRT and
 * video export — keeps working even if the backend fails to start, because
 * the window falls back to loading the file directly.
 */
'use strict';

const { app, BrowserWindow, shell, dialog, Menu } = require('electron');
const { spawn } = require('child_process');
const net = require('net');
const path = require('path');
const fs = require('fs');
const http = require('http');

const DEV = !app.isPackaged;
// in development the repo is one level up; packaged, everything is in resources
const RES = DEV ? path.join(__dirname, '..') : process.resourcesPath;

let backend = null;
let backendLog = [];
let win = null;

function logLine(s) {
  backendLog.push(s);
  if (backendLog.length > 400) backendLog.shift();
  if (DEV) process.stdout.write('[backend] ' + s);
}

// A port the OS says is free, bound to loopback only.
function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const p = srv.address().port;
      srv.close(() => resolve(p));
    });
  });
}

// How to run the alignment server: a frozen binary when packaged, the repo's
// virtualenv or plain python3 in development.
function backendCommand() {
  const exe = process.platform === 'win32' ? 'word-stamper-engine.exe' : 'word-stamper-engine';
  const frozen = path.join(RES, 'engine', exe);
  if (fs.existsSync(frozen)) return { cmd: frozen, args: [] };
  if (!DEV) return null;
  const venv = process.platform === 'win32'
    ? path.join(RES, '.venv', 'Scripts', 'python.exe')
    : path.join(RES, '.venv', 'bin', 'python3');
  const py = fs.existsSync(venv) ? venv : 'python3';
  return { cmd: py, args: [path.join(RES, 'stamper_server.py')] };
}

function waitForHealth(port, ms = 90000) {
  const deadline = Date.now() + ms;
  return new Promise(resolve => {
    const tick = () => {
      const req = http.get(
        { host: '127.0.0.1', port, path: '/api/health', timeout: 1500 },
        res => {
          res.resume();
          if (res.statusCode === 200) return resolve(true);
          retry();
        });
      req.on('error', retry);
      req.on('timeout', () => { req.destroy(); retry(); });
    };
    const retry = () => {
      if (Date.now() > deadline) return resolve(false);
      setTimeout(tick, 350);
    };
    tick();
  });
}

async function startBackend() {
  const run = backendCommand();
  if (!run) { logLine('no engine bundled and not in development\n'); return null; }
  const port = await freePort();
  // Its own folder for the accounts database and anything else it writes —
  // a frozen bundle's own directory is read-only, and may be a temp dir.
  const data = app.getPath('userData');
  fs.mkdirSync(data, { recursive: true });
  const args = run.args.concat([
    '--host', '127.0.0.1',
    '--port', String(port),
    '--no-auth',                    // it is this machine; a login helps nobody
    '--db', path.join(data, 'stamper_auth.db'),
  ]);
  logLine('starting: ' + run.cmd + ' ' + args.join(' ') + '\n');
  backend = spawn(run.cmd, args, { cwd: RES, stdio: ['ignore', 'pipe', 'pipe'] });
  backend.stdout.on('data', d => logLine(String(d)));
  backend.stderr.on('data', d => logLine(String(d)));
  backend.on('exit', (code, sig) => logLine(`engine exited (${code ?? sig})\n`));
  backend.on('error', e => logLine('could not start the engine: ' + e.message + '\n'));
  return (await waitForHealth(port)) ? port : null;
}

function stopBackend() {
  if (!backend || backend.killed) return;
  try {
    if (process.platform === 'win32') spawn('taskkill', ['/pid', String(backend.pid), '/f', '/t']);
    else backend.kill('SIGTERM');
  } catch (e) { /* going away anyway */ }
  backend = null;
}

function createWindow() {
  win = new BrowserWindow({
    width: 1500, height: 960, minWidth: 900, minHeight: 600,
    backgroundColor: '#f7f8fb',
    title: 'Word Stamper',
    show: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false },
  });
  win.once('ready-to-show', () => win.show());
  // downloads (SRT, .zip, the video) go through the normal save dialog
  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
  return win;
}

app.whenReady().then(async () => {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
    { role: 'fileMenu' },
    { role: 'editMenu' },
    { label: 'View', submenu: [
      { role: 'reload' }, { role: 'forceReload' }, { type: 'separator' },
      { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' },
      { type: 'separator' }, { role: 'togglefullscreen' },
      { label: 'Auto stamping log…', click: () => dialog.showMessageBox({
          type: 'info', message: 'Auto stamping engine',
          detail: backendLog.join('').slice(-4000) || 'nothing logged yet',
          buttons: ['Close'] }) },
      { role: 'toggleDevTools' },
    ] },
    { role: 'windowMenu' },
  ]));

  createWindow();
  const port = await startBackend();
  if (port) {
    win.loadURL('http://127.0.0.1:' + port + '/');
  } else {
    // The engine is what auto stamping needs; everything else is in the page.
    logLine('falling back to the file — auto stamping will not be offered\n');
    win.loadFile(path.join(RES, 'stamper.html'));
    win.webContents.once('did-finish-load', () => {
      dialog.showMessageBox(win, {
        type: 'warning',
        message: 'Auto stamping is unavailable',
        detail: 'The alignment engine did not start, so the 🤖 Auto stamp button ' +
                'will not appear. Everything else — stamping by hand, the timeline, ' +
                'SRT export and video export — works normally.\n\n' +
                'View → Auto stamping log… has the details.',
        buttons: ['Carry on'],
      });
    });
  }
});

// SMOKE=1: report what the window actually ended up with, then leave.
if (process.env.SMOKE) {
  app.whenReady().then(() => {
    const check = () => {
      if (!win || win.webContents.isLoading()) return setTimeout(check, 500);
      win.webContents.executeJavaScript(`(() => {
        const b = document.getElementById('autoStampBtn');
        return JSON.stringify({
          url: location.origin,
          served: location.protocol.startsWith('http'),
          autoStamp: !!b && getComputedStyle(b).display !== 'none',
          stampBtn: !!document.getElementById('stampBtn'),
          videoBtn: !!document.getElementById('videoBtn'),
        });
      })()`).then(r => {
        console.log('SMOKE result: ' + r);
        stopBackend(); app.exit(0);
      }).catch(e => { console.log('SMOKE error: ' + e.message); stopBackend(); app.exit(2); });
    };
    setTimeout(check, 3000);
  });
}

app.on('window-all-closed', () => { stopBackend(); app.quit(); });
app.on('before-quit', stopBackend);
process.on('exit', stopBackend);
