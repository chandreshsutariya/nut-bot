#!/usr/bin/env python3
"""
stamper_server.py — serve stamper.html with an auto-stamping API.

Run this on a machine that has the alignment stack installed, and everyone
who can reach it gets stamper.html with an extra "Auto stamping (AI)" section:
they load an audio file, paste the lyrics, click one button, and the timings
land as normal stamps they can fine-tune and export.

Setup (same as align_lyrics.py):
    python3 -m pip install stable-ts
    python3 -m pip install uroman        # enables the MMS aligner (recommended)
    python3 -m pip install demucs        # optional, for vocal separation
    ffmpeg must be on PATH

Run:
    python3 stamper_server.py                     # http://0.0.0.0:8080
    python3 stamper_server.py --port 9000
    python3 stamper_server.py --model medium --language gu
    python3 stamper_server.py --render-max-memory 8  # stop a video past 8 GB in all

API (used by stamper.html; same-origin only):
    GET  /                → stamper.html (302 to /login when not signed in)
    GET  /login, /admin   → auth pages
    GET  /api/health      → {ok, model, language, user, admin, versions,
                             flamingo, flamingoWhy}
                                      versions: each system's version number,
                                      for everyone; admin: whether this is one;
                                      flamingo: whether Music Flamingo can listen
                                      here (sung_flamingo.py), and if not, why
    POST /api/align       → {job}     body: {audioName, audio: dataURL,
                                             lyrics, separateVocals, aligner?, model?}
                                      aligner: "mms" or "whisper" (default: MMS
                                      when installed); model: the Whisper size
    POST /api/sung        → {job}     body: {audioName, audio: dataURL,
                                             lyrics (as the book prints them),
                                             english?, separateVocals, flamingo?}
                                      the lyrics as sung (sung_lyrics.py), their
                                      English (english_lyrics.py), and the lines
                                      worth a listen marked
    POST /api/english     → {english, review, ...}  body: {lines, english?}
                                      the English of these Gujarati lines
                                      (english_lyrics.py), any English line
                                      already there kept where it fits
    GET  /api/versions    → {systems: [{key, name, versions}]}  every system's
                                      update log (What's new) — admins only
    GET  /api/job/<id>    → {status, progress, result?, error?}
    POST /api/job/<id>/stop → stops it: out of the queue, or ended part-way
    POST /api/render      → {job}     body: {project, audioName, bgVideo}
    PUT  /api/render/<id>/audio|bg   → the song / background video, as is
    POST /api/render/<id>/start|cancel
    GET  /api/render/<id> → {status, frames, total, ahead?, eta?, error?}
    GET  /api/render/<id>/file       → the finished MP4 (?download=1)
    GET  /fonts/<file>    → the fonts every device draws with
    GET  /download/word-stamper.html → the offline copy, built from this
                          stamper.html by tools/make-share.js (needs Node)
    POST /api/login|signup|logout, /api/admin/*  → auth (stamper_auth.py);
                                      /api/admin/setadmin {username, admin} makes
                                      a user an admin, or not

Jobs run one at a time (alignment is CPU-heavy); the whisper model stays
loaded between jobs.

Video export: when ffmpeg (with libx264) and Playwright's Chromium are
installed, the page has the server draw and encode its videos, so they come
out the same from any device (stamper_render.py). Without them the page
exports in the browser, as the shared copy always does.

Authentication (default ON):
  * signup needs a one-time invite code created in the admin panel (/admin);
    a code expires the moment one account is created with it
  * the admin password is generated and printed on the FIRST run — look for
    the "admin password:" line; change it anytime with --set-admin-password
  * user/invite/session data lives in stamper_auth.db next to this file
  * --no-auth turns all of it off (trusted-network mode)

HTTPS (no proxy needed — Python serves TLS itself):
    openssl req -x509 -newkey rsa:2048 -nodes -days 3650 \
        -keyout stamper_key.pem -out stamper_cert.pem -subj "/CN=stamper"
    python3 stamper_server.py --port 8090 --cert stamper_cert.pem --key stamper_key.pem
Self-signed certs make browsers show a one-time warning; a Let's Encrypt
cert (certbot) plugs into the same --cert/--key flags without the warning.
"""

import argparse
import base64
import hashlib
import importlib
import json
import re
import shutil
import subprocess
import ssl
import sys
import tempfile
import threading
import time
import traceback

import jobstop
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import quote

import align_lyrics as al
import english_lyrics as el
import stamper_auth as auth
import stamper_render as render

# Where stamper.html and friends live. A frozen build (PyInstaller, used by
# the desktop app) unpacks to a temp directory and rewrites __file__, so it
# looks in the bundle instead.
if getattr(sys, "frozen", False):
    ROOT = Path(getattr(sys, "_MEIPASS", Path(sys.executable).resolve().parent))
else:
    ROOT = Path(__file__).resolve().parent
MAX_BODY = 300 * 1024 * 1024  # generous cap for base64 audio uploads
ALLOWED_MODELS = {"tiny", "base", "small", "medium", "large-v3"}
ALLOWED_ALIGNERS = {"auto", "mms", "whisper"}

ARGS = None
JOBS = {}                     # id -> {status, progress, result, error}
# The voice separated from a song by its sung-lyrics job, kept by the song's
# contents so the auto stamping after it does not separate it again; and what
# the aligner heard, to make the sung lyrics again quickly. Kept 12 hours.
VOICES = Path(tempfile.gettempdir()) / "stamper-voices"
VOICES_KEEP = 12 * 3600


def tidy_voices():
    """Forget the separated voices older than VOICES_KEEP."""
    try:
        for f in VOICES.iterdir():
            if time.time() - f.stat().st_mtime > VOICES_KEEP:
                f.unlink(missing_ok=True)
    except FileNotFoundError:
        pass


# Every system's update log — what each of its versions brought — which the
# server hands to admins alone (/api/versions): (key, name, its module). A
# system whose module is not here is left out.
LOGS = [("stamper", "Word Stamper", "stamper_versions"),
        ("sung", "Sung lyrics", "sung_lyrics_versions"),
        ("english", "English lyrics", "english_lyrics_versions")]


def update_logs():
    out = []
    for key, name, module in LOGS:
        try:
            versions = importlib.import_module(module).VERSIONS
        except ImportError:
            continue
        out.append({"key": key, "name": name, "versions": versions})
    return out


def flamingo_state():
    """Whether Music Flamingo can listen on this machine (llama.cpp and its
    model, sung_flamingo.py), and if not, why — for /api/health and /api/sung."""
    try:
        import sung_flamingo as sf
        sf.runtime()
        return {"flamingo": True, "flamingoWhy": ""}
    except Exception as e:
        return {"flamingo": False, "flamingoWhy": f"{e} — see README, Music Flamingo"}


def version_numbers():
    """Which version each system is: for everyone, unlike what they brought."""
    return {x["key"]: x["versions"][0]["v"] for x in update_logs()}


QUEUE = []
QUEUE_CV = threading.Condition()


def worker():
    while True:
        with QUEUE_CV:
            while not QUEUE:
                QUEUE_CV.wait()
            job_id, payload = QUEUE.pop(0)
        job = JOBS[job_id]
        job["status"] = "running"
        jobstop.bind(job["stop"])     # Stop, from the page: see jobstop.py
        tmp = None
        try:
            jobstop.check()
            header, b64 = payload["audio"].split(",", 1)
            suffix = Path(payload.get("audioName") or "audio.mp3").suffix or ".mp3"
            tmp = tempfile.NamedTemporaryFile(suffix=suffix, delete=False)
            tmp.write(base64.b64decode(b64))
            tmp.close()

            lines = [ln.strip() for ln in payload["lyrics"].split("\n") if ln.strip()]
            if not lines:
                raise ValueError("lyrics are empty")

            def progress(msg):
                jobstop.check()       # a stopped job ends here, at its next step
                job["progress"] = str(msg)

            tidy_voices()
            separate = bool(payload.get("separateVocals"))
            if payload.get("_kind") == "sung":
                # the lyrics as sung, from the lyrics as the book prints them
                import sung_lyrics as sl
                VOICES.mkdir(parents=True, exist_ok=True)
                try:
                    r = sl.make_sung(tmp.name, payload["lyrics"], payload.get("english") or None,
                                     separate=separate, cache_dir=str(VOICES), notify=progress,
                                     title=Path(payload.get("audioName") or "song").stem,
                                     flamingo=bool(payload.get("flamingo")))
                finally:
                    sl._mms.clear()   # the aligner's model is big: let it go until the next song
                kj = r["kirtan"]
                # their English from the English tools: the book's English,
                # where it was given, word for word; the rest by its rules
                book_en = payload.get("english") or ""
                if book_en.strip():
                    el.fill_kirtan(kj, payload["lyrics"].split("\n"), book_en.split("\n"))
                else:
                    el.fill_kirtan(kj)
                if payload.get("noNumbers"):
                    sl.unnumbered(kj)    # the last step, after all the rest: the verses' numbers (…૧) off
                job["result"] = {"kirtan": kj, "lines": len(kj["lines"]),
                                 "marked": sum(1 for ln in kj["lines"] if ln.get("review"))}
                job["status"] = "done"
                job["progress"] = "done"
                continue
            # a voice the sung-lyrics step already separated from this very song
            vocals = None
            if separate:
                h = hashlib.sha1(Path(tmp.name).read_bytes()).hexdigest()[:16]
                if (VOICES / f"{h}-voice.flac").exists():
                    vocals = str(VOICES / f"{h}-voice.flac")

            r = al.run_pipeline(
                tmp.name,
                lines,
                model_name=payload.get("model") or ARGS.model,
                language=payload.get("language") or ARGS.language,
                separate=separate,
                progress=progress,
                vocals=vocals,
                aligner=payload.get("aligner") or "auto",
            )
            project = r["project"]
            project["audioName"] = payload.get("audioName") or project.get("audioName")
            job["result"] = {
                "project": project,   # no audio inside — the client already has it
                "lineSrt": r["line_srt"],
                "wordSrt": r["word_srt"],
                "warnings": [f"line {li + 1}: {why}" for li, why in r["bad"]],
            }
            job["status"] = "done"
            job["progress"] = "done"
        except jobstop.Stopped:       # stopped by the one who started it: nothing to show
            job["status"] = "stopped"
            job["progress"] = "stopped"
        except SystemExit as e:       # align_lyrics uses sys.exit for hard errors
            job["status"] = "error"
            job["error"] = str(e)
        except Exception as e:
            traceback.print_exc()     # full trace in the server console
            job["status"] = "error"
            job["error"] = f"{type(e).__name__}: {e}"
        finally:
            jobstop.bind(None)
            if tmp is not None:
                Path(tmp.name).unlink(missing_ok=True)


class Handler(BaseHTTPRequestHandler):
    def _json(self, code, obj, cookie=None):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        if cookie:
            self.send_header("Set-Cookie", cookie)
        self.end_headers()
        self.wfile.write(body)

    def _html(self, text):
        body = text.encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _offline_copy(self):
        """The Word Stamper to work offline with: word-stamper.html, built from
        the stamper.html being served by tools/make-share.js, so it is always
        this version. Without Node, the copy kept in the repo is sent instead."""
        html, why = None, ""
        node = shutil.which("node")
        if node:
            try:
                r = subprocess.run([node, str(ROOT / "tools" / "make-share.js"), "--stdout"],
                                   cwd=str(ROOT), capture_output=True, timeout=60)
                if r.returncode == 0 and r.stdout:
                    html = r.stdout
                else:
                    why = (r.stderr.decode("utf-8", "replace").strip().splitlines() or ["?"])[-1]
            except (OSError, subprocess.SubprocessError) as e:
                why = str(e)
        else:
            why = "Node.js is not installed"
        if html is None:
            kept = ROOT / "word-stamper.html"
            if not kept.exists():
                self._json(500, {"error": "the offline copy could not be built: " + why})
                return
            print(f"[offline copy] not built ({why}) — sending the copy in the repo", flush=True)
            html = kept.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Disposition", 'attachment; filename="word-stamper.html"')
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(html)))
        self.end_headers()
        self.wfile.write(html)

    def _redirect(self, where):
        self.send_response(302)
        self.send_header("Location", where)
        self.send_header("Content-Length", "0")
        self.end_headers()

    # session of the calling browser; --no-auth pretends everyone is logged in
    def _session(self):
        if ARGS.no_auth:
            return {"username": "", "role": "user"}
        return auth.get_session(auth.token_from_headers(self.headers))

    # An admin sees the update logs: the admin login, or a user made one. With
    # logins off nobody can be told from anybody, so nobody is — unless
    # --local-admin says the person at this very machine is (run-local does):
    # a request from the machine itself, not passed on by a proxy, which would
    # make everyone look local.
    def _is_admin(self):
        if ARGS.no_auth:
            return bool(ARGS.local_admin) and self._from_here()
        return auth.is_admin(self._session())

    def _from_here(self):
        if self.headers.get("X-Forwarded-For") or self.headers.get("X-Real-IP"):
            return False
        return self.client_address[0] in ("127.0.0.1", "::1", "::ffff:127.0.0.1")

    def _require_admin(self):
        s = self._session()
        if not ARGS.no_auth and s and s["role"] == "admin":
            return True
        self._json(401, {"error": "admin login required"})
        return False

    def _read_json(self, limit=64 * 1024):
        try:
            length = int(self.headers.get("Content-Length") or 0)
            if not (0 < length <= limit):
                return None
            return json.loads(self.rfile.read(length).decode("utf-8"))
        except Exception:
            return None

    def do_GET(self):
        path = self.path.split("?")[0]
        if path in ("/", "/index.html", "/stamper.html"):
            if not self._session():
                self._redirect("/login")
                return
            self._html((ROOT / "stamper.html").read_text(encoding="utf-8"))
        elif path == "/download/word-stamper.html":
            if not self._session():
                self._redirect("/login")
                return
            self._offline_copy()
        elif path == "/login":
            if self._session():
                self._redirect("/")
                return
            self._html(auth.LOGIN_PAGE)
        elif path == "/admin":
            if ARGS.no_auth:
                self._json(404, {"error": "auth is disabled (--no-auth)"})
                return
            self._html(auth.ADMIN_PAGE)
        elif path == "/api/health":
            s = self._session()
            if not s:
                self._json(401, {"error": "login required"})
                return
            self._json(200, {"ok": True, "model": ARGS.model,
                             "language": ARGS.language, "user": s["username"],
                             "render": render.available(), "renderWhy": render.reason(),
                             "fonts": render.fonts(), "admin": self._is_admin(),
                             "versions": version_numbers(), **flamingo_state()})
        elif path == "/api/versions":
            if not self._session():
                self._json(401, {"error": "login required"})
                return
            if not self._is_admin():
                self._json(403, {"error": "the update logs are for admins"})
                return
            self._json(200, {"systems": update_logs()})
        elif path == "/api/admin/me":
            s = self._session()
            ok = bool(not ARGS.no_auth and s and s["role"] == "admin")
            self._json(200 if ok else 401, {"admin": ok})
        elif path == "/api/admin/invites":
            if self._require_admin():
                self._json(200, {"invites": auth.list_invites()})
        elif path == "/api/admin/users":
            if self._require_admin():
                self._json(200, {"users": auth.list_users(), "admins": auth.admins()})
        elif path.startswith("/fonts/"):
            render.serve_font(self, path)
        elif path.startswith("/api/render/"):
            self._render_get(path)
        elif path.startswith("/api/job/"):
            if not self._session():
                self._json(401, {"error": "login required"})
                return
            job = JOBS.get(path.rsplit("/", 1)[-1])
            if not job:
                self._json(404, {"error": "unknown job"})
                return
            out = {"status": job["status"], "progress": job.get("progress", "")}
            if job["status"] == "done":
                out["result"] = job["result"]
            elif job["status"] == "error":
                out["error"] = job.get("error", "failed")
            self._json(200, out)
        else:
            self._json(404, {"error": "not found"})

    # ---- video export, drawn and encoded on the server ----
    def _owner(self, s):
        """Whose video job this is: the account — or, with logins off, the
        machine asking, so people sharing a network cannot stop each other's."""
        return ("@" + self.client_address[0]) if ARGS.no_auth else s["username"]

    def _render_job(self, path):
        """The job named in /api/render/<id>[/...], if it is this user's."""
        s = self._session()
        if not s:
            self._json(401, {"error": "login required"})
            return None, None
        parts = path.split("/")            # '', api, render, id, [what]
        job = render.get(parts[3] if len(parts) > 3 else "", self._owner(s))
        if not job:
            self._json(404, {"error": "unknown video job"})
            return None, None
        return job, (parts[4] if len(parts) > 4 else "")

    def _render_get(self, path):
        job, what = self._render_job(path)
        if not job:
            return
        if what == "":
            self._json(200, render.describe(job))
        elif what == "file" and job.status == "done":
            self._send_file(job.out, job.spec.get("name", "video.mp4"),
                            "download=1" in (self.path.split("?") + [""])[1])
        else:
            self._json(404, {"error": "not ready"})

    def _send_file(self, path, name, attach):
        """The video, with byte ranges so a player can seek in it."""
        size = path.stat().st_size
        start, end = 0, size - 1
        m = re.match(r"bytes=(\d*)-(\d*)$", self.headers.get("Range") or "")
        if m and (m.group(1) or m.group(2)):
            if m.group(1):
                start = int(m.group(1))
                end = min(int(m.group(2)), size - 1) if m.group(2) else size - 1
            else:
                start = max(0, size - int(m.group(2)))
            if start > end:
                self.send_response(416)
                self.send_header("Content-Range", f"bytes */{size}")
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            self.send_response(206)
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        else:
            self.send_response(200)
        self.send_header("Content-Type", "video/mp4")
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(end - start + 1))
        if attach:
            safe = name.encode("ascii", "replace").decode().replace('"', "")
            self.send_header("Content-Disposition",
                             f"attachment; filename=\"{safe}\"; filename*=UTF-8''{quote(name)}")
        self.end_headers()
        with open(path, "rb") as f:
            f.seek(start)
            left = end - start + 1
            try:
                while left:
                    chunk = f.read(min(left, 1 << 20))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    left -= len(chunk)
            except (BrokenPipeError, ConnectionResetError):
                pass                       # a player that seeks drops connections

    def do_PUT(self):
        path = self.path.split("?")[0]
        if not path.startswith("/api/render/"):
            self._json(404, {"error": "not found"})
            return
        job, what = self._render_job(path)
        if not job:
            return
        length = int(self.headers.get("Content-Length") or 0)
        if what not in ("audio", "bg"):
            self._json(404, {"error": "not found"})
            return
        try:
            render.receive(job, what, self.rfile, length)
        except ValueError as e:
            self.close_connection = True
            self._json(400, {"error": str(e)})
            return
        self._json(200, {"ok": True})

    def do_POST(self):
        path = self.path.split("?")[0]
        ip = self.client_address[0]

        if path == "/api/render":
            s = self._session()
            if not s:
                self._json(401, {"error": "login required"})
                return
            if not render.available():
                self._json(503, {"error": "video rendering is not available: " + render.reason()})
                return
            length = int(self.headers.get("Content-Length") or 0)
            if length <= 0 or length > render.MAX_PROJECT:
                self._json(413, {"error": "project missing or too large"})
                return
            try:
                payload = json.loads(self.rfile.read(length).decode("utf-8"))
                job = render.create(self._owner(s), payload)
            except render.Busy as e:
                self._json(409, {"error": str(e), "busy": e.job.id})
                return
            except Exception as e:
                self._json(400, {"error": str(e) or "invalid project"})
                return
            self._json(202, {"job": job.id})
            return
        if path.startswith("/api/render/"):
            job, what = self._render_job(path)
            if not job:
                return
            self.rfile.read(int(self.headers.get("Content-Length") or 0))
            try:
                if what == "start":
                    render.start(job)
                elif what == "cancel":
                    render.cancel(job)
                else:
                    self._json(404, {"error": "not found"})
                    return
            except ValueError as e:
                self._json(400, {"error": str(e)})
                return
            self._json(200, {"ok": True})
            return
        if path.startswith("/api/job/") and path.endswith("/stop"):
            # Stop, from the page: a job waiting its turn leaves the queue; one
            # running is told to stop, and ends at once (its programs killed)
            # or at its next step
            self.rfile.read(int(self.headers.get("Content-Length") or 0))
            if not self._session():
                self._json(401, {"error": "login required"})
                return
            job_id = path[len("/api/job/"):-len("/stop")]
            job = JOBS.get(job_id)
            if not job:
                self._json(404, {"error": "unknown job"})
                return
            with QUEUE_CV:
                for k, (queued, _) in enumerate(QUEUE):
                    if queued == job_id:
                        del QUEUE[k]
                        job["status"], job["progress"] = "stopped", "stopped"
                        break
            if job["status"] not in ("done", "error", "stopped"):
                job["stop"].set()
            self._json(200, {"ok": True, "status": job["status"]})
            return

        if path == "/api/english":
            # the English of Gujarati lines: quick and small, so answered at once
            if not self._session():
                self._json(401, {"error": "login required"})
                return
            payload = self._read_json(limit=2 * 1024 * 1024)
            if not payload or not isinstance(payload.get("lines"), list):
                self._json(400, {"error": "lines missing"})
                return
            lines = [str(l) for l in payload["lines"]]
            given = payload.get("english")
            given = [str(l) for l in given] if isinstance(given, list) else None
            try:
                self._json(200, el.english_for(lines, given))
            except Exception as e:
                traceback.print_exc()
                self._json(500, {"error": "making the English failed: " + str(e)})
            return

        if path in ("/api/align", "/api/sung"):
            if not self._session():
                self._json(401, {"error": "login required"})
                return
            length = int(self.headers.get("Content-Length") or 0)
            if length <= 0 or length > MAX_BODY:
                self._json(413, {"error": "body missing or too large"})
                return
            try:
                payload = json.loads(self.rfile.read(length).decode("utf-8"))
            except Exception:
                self._json(400, {"error": "invalid JSON"})
                return
            if not isinstance(payload.get("audio"), str) or not payload["audio"].startswith("data:"):
                self._json(400, {"error": "audio must be a data URL"})
                return
            if not (payload.get("lyrics") or "").strip():
                self._json(400, {"error": "lyrics are empty"})
                return
            if payload.get("model") and payload["model"] not in ALLOWED_MODELS:
                self._json(400, {"error": "unknown model"})
                return
            if payload.get("aligner") and payload["aligner"] not in ALLOWED_ALIGNERS:
                self._json(400, {"error": "unknown aligner"})
                return
            if payload.get("aligner") == "mms" and not al.mms_available():
                self._json(400, {"error": "the MMS aligner is not installed on the server "
                                          "(pip install uroman) — choose a Whisper model"})
                return
            if path == "/api/sung" and payload.get("flamingo"):
                fs = flamingo_state()
                if not fs["flamingo"]:
                    self._json(400, {"error": fs["flamingoWhy"]})
                    return
            payload["_kind"] = "sung" if path == "/api/sung" else "align"
            job_id = uuid.uuid4().hex[:12]
            JOBS[job_id] = {"status": "queued", "progress": "waiting for a free slot…",
                            "stop": threading.Event()}
            with QUEUE_CV:
                QUEUE.append((job_id, payload))
                QUEUE_CV.notify()
            self._json(202, {"job": job_id})
            return

        # ---- auth endpoints (small JSON bodies) ----
        if ARGS.no_auth:
            self._json(404, {"error": "auth is disabled (--no-auth)"})
            return
        payload = self._read_json()
        if payload is None:
            self._json(400, {"error": "invalid JSON"})
            return

        if path == "/api/login":
            if auth.throttled(ip):
                self._json(429, {"error": "too many attempts — wait a few minutes"})
                return
            user = auth.verify_user(payload.get("username"), payload.get("password"))
            if not user:
                auth.record_failure(ip)
                self._json(401, {"error": "wrong username or password"})
                return
            tok = auth.new_session(user, "user")
            self._json(200, {"ok": True, "user": user}, cookie=auth.session_cookie(tok))
        elif path == "/api/signup":
            if auth.throttled(ip):
                self._json(429, {"error": "too many attempts — wait a few minutes"})
                return
            err = auth.create_user(payload.get("username"), payload.get("password"),
                                   payload.get("invite"))
            if err:
                auth.record_failure(ip)
                self._json(400, {"error": err})
                return
            user = (payload.get("username") or "").strip()
            tok = auth.new_session(user, "user")
            self._json(200, {"ok": True, "user": user}, cookie=auth.session_cookie(tok))
        elif path == "/api/logout":
            tok = auth.token_from_headers(self.headers)
            if tok:
                auth.delete_session(tok)
            self._json(200, {"ok": True}, cookie=auth.session_cookie(None, clear=True))
        elif path == "/api/admin/login":
            if auth.throttled(ip):
                self._json(429, {"error": "too many attempts — wait a few minutes"})
                return
            if not auth.check_admin_password(payload.get("password")):
                auth.record_failure(ip)
                self._json(401, {"error": "wrong admin password"})
                return
            tok = auth.new_session("admin", "admin")
            self._json(200, {"ok": True}, cookie=auth.session_cookie(tok))
        elif path == "/api/admin/invite":
            if self._require_admin():
                self._json(200, {"code": auth.new_invite()})
        elif path == "/api/admin/revoke":
            if self._require_admin():
                ok = auth.revoke_invite((payload.get("code") or "").strip().upper())
                self._json(200 if ok else 400,
                           {"ok": True} if ok else {"error": "code not found or already used"})
        elif path == "/api/admin/setadmin":
            if self._require_admin():
                name = (payload.get("username") or "").strip()
                if not name:
                    self._json(400, {"error": "no username"})
                    return
                if name.lower() in auth.OWNERS and not payload.get("admin"):
                    self._json(400, {"error": name + " is always an admin"})
                    return
                self._json(200, {"ok": True, "admins": auth.set_admin(name, bool(payload.get("admin")))})
        elif path == "/api/admin/deluser":
            if self._require_admin():
                ok = auth.delete_user((payload.get("username") or "").strip())
                self._json(200 if ok else 404,
                           {"ok": True} if ok else {"error": "no such user"})
        else:
            self._json(404, {"error": "not found"})

    def log_message(self, fmt, *args):  # quieter logs, no per-poll spam
        line = str(args[0]) if args else ""
        if "/api/job/" not in line and not re.search(r"GET /api/render/\w+ ", line):
            print(f"{self.address_string()} {fmt % args}")


def main():
    global ARGS
    ap = argparse.ArgumentParser(description="Serve stamper.html with auto-stamping")
    ap.add_argument("--host", default="0.0.0.0")
    ap.add_argument("--port", type=int, default=8080)
    ap.add_argument("--model", default="medium", choices=sorted(ALLOWED_MODELS),
                    help="whisper model used for auto-stamping (default: medium)")
    ap.add_argument("--language", default="gu", help="default language code (default: gu)")
    ap.add_argument("--db", default=str(ROOT / "stamper_auth.db"),
                    help="SQLite file for users/invites/sessions")
    ap.add_argument("--no-auth", action="store_true",
                    help="disable login entirely (trusted-network mode)")
    ap.add_argument("--local-admin", action="store_true",
                    help="with --no-auth: the person at this machine is an admin and sees the update "
                         "logs (requests from the machine itself, not through a proxy); run-local does this")
    ap.add_argument("--set-admin-password", metavar="PW",
                    help="set/replace the admin password, then serve normally")
    ap.add_argument("--render-max-memory", type=float, default=12, metavar="GB",
                    help="stop a video being made if the whole application — this server and "
                         "what it started — goes over this much memory (default: 12; 0 = no limit)")
    ap.add_argument("--cert", help="TLS certificate (PEM) — enables https")
    ap.add_argument("--key", help="TLS private key (PEM)")
    ARGS = ap.parse_args()

    if bool(ARGS.cert) != bool(ARGS.key):
        ap.error("--cert and --key must be given together")

    # resolve TLS files relative to this script too (pm2 often runs from
    # elsewhere), and fail with a clear message instead of a restart loop
    def tls_file(p):
        for cand in (Path(p), ROOT / p):
            if cand.is_file():
                return str(cand)
        sys.exit(
            f"TLS file not found: {p}\n"
            f"(looked in the working directory and {ROOT})\n"
            "Generate a self-signed pair with:\n"
            f"  cd {ROOT}\n"
            "  openssl req -x509 -newkey rsa:2048 -nodes -days 3650 \\\n"
            "      -keyout stamper_key.pem -out stamper_cert.pem -subj \"/CN=stamper\""
        )
    if ARGS.cert:
        ARGS.cert, ARGS.key = tls_file(ARGS.cert), tls_file(ARGS.key)

    if not ARGS.no_auth:
        first_pw = auth.init(ARGS.db)
        if ARGS.set_admin_password:
            auth.set_admin_password(ARGS.set_admin_password)
            print("admin password updated")
        elif first_pw:
            print("=" * 56)
            print(f"  admin password: {first_pw}")
            print("  (write it down — it is stored only as a hash;")
            print("   change it with --set-admin-password NEW)")
            print("=" * 56)

    threading.Thread(target=worker, daemon=True).start()
    # each server its own work folder: it is emptied when the server starts
    render.MAX_MEMORY = int(max(0.0, ARGS.render_max_memory) * 1024 ** 3)
    render.setup(ROOT, Path(tempfile.gettempdir()) / f"stamper-renders-{ARGS.port}")
    server = ThreadingHTTPServer((ARGS.host, ARGS.port), Handler)
    scheme = "http"
    if ARGS.cert:
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        ctx.load_cert_chain(ARGS.cert, ARGS.key)
        server.socket = ctx.wrap_socket(server.socket, server_side=True)
        auth.SECURE_COOKIES = True     # cookies only ever sent over https
        scheme = "https"
    print(f"stamper server on {scheme}://{ARGS.host}:{ARGS.port}  "
          f"(model={ARGS.model}, language={ARGS.language}, "
          f"auth={'off' if ARGS.no_auth else 'on — admin panel at /admin'})")
    server.serve_forever()


if __name__ == "__main__":
    # The voice is separated by running "python -m demucs"; a frozen build (the
    # desktop app) has no python to run that with, so it is run as this very
    # program, and here it does what python would.
    if getattr(sys, "frozen", False) and sys.argv[1:3] == ["-m", "demucs"]:
        import runpy
        sys.argv = ["demucs"] + sys.argv[3:]
        runpy.run_module("demucs", run_name="__main__")
        sys.exit(0)
    main()
