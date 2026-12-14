"""
stamper_render.py — draws and encodes lyric videos on the server.

The hosted app does not make the video in the visitor's browser. It sends the
project here, so the video is the same whichever device asked for it: a
phone, an iPad or a laptop only uploads the project and downloads the result.

How a video is made:
  1. ffmpeg decodes the song once. Its exact length fixes the frame count.
  2. A headless Chromium opens stamper.html in render mode on a private port.
     The page loads the project and draws every frame with exactly the code
     the preview uses, and streams the pixels back here.
  3. ffmpeg encodes them with x264 at one constant quality, lays them over the
     background video if there is one, adds the song as AAC, and writes an MP4
     with its index first. ffmpeg writes the edit list that skips the AAC
     encoder's run-in, so the sound is in step with the picture to the sample.

Needs ffmpeg with libx264 on PATH, and Playwright with its Chromium:
    pip install playwright && python -m playwright install --with-deps chromium

Without them the server still runs; it just says rendering is unavailable and
the page exports in the browser as before.
"""

import json
import os
import queue
import re
import secrets
import shutil
import subprocess
import sys
import threading
import time
import traceback
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

# x264 at one constant quality, measured frame by frame against exactly what
# the page drew: lyrics scrolling over black stay at 55.8 dB and up (60 on
# average), over a photo 54.2, over a moving background video 53.2 — every
# frame past what an eye can tell from the original. No B-frames: on text that
# moves a fraction of a pixel a frame they cost size and quality both. "slow"
# spends the time to keep the file small at that quality.
CRF = 8
X264 = "aq-mode=3:bframes=0"
PRESET = "slow"
AAC_RATES = (48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000)
KEEP_HOURS = 12                      # finished videos are deleted after this
IDLE_SECONDS = 180                   # the drawing browser silent this long = stuck
ABANDON_SECONDS = 1800               # no word from the page that asked this long = it is gone
# The most memory the whole application — this server and everything it has
# started — may use while it makes a video. Past it, the video is stopped
# rather than the machine running short. Set with --render-max-memory; 0 = none.
MAX_MEMORY = 12 * 1024 ** 3
MAX_PROJECT = 200 * 1024 * 1024      # the project JSON: fonts, logo, a background image
MAX_UPLOAD = {"audio": 1024 ** 3, "bg": 4 * 1024 ** 3}
# For measuring the encoder against what was drawn: STAMPER_RENDER_TAP=dir:120-130,2400
# keeps those frames exactly as ffmpeg was given them, as raw RGBA.
TAP = os.environ.get("STAMPER_RENDER_TAP", "")

ROOT = None                          # where stamper.html lives
WORK = None                          # one folder per job under here
JOBS = {}
QUEUE = []
CV = threading.Condition()
_CAPS = {"ok": False, "reason": "not checked yet"}
_INTERNAL = None                     # (server, port), started on first use
_LOCK = threading.Lock()


class Job:
    def __init__(self, owner, project, audio_name, bg_name):
        self.id = uuid.uuid4().hex[:12]
        self.key = secrets.token_urlsafe(24)       # what the drawing page proves it is with
        self.owner = owner
        self.project = project
        self.audio_name = audio_name or "song"
        self.bg_name = bg_name                     # a background video comes separately
        self.dir = WORK / self.id
        self.dir.mkdir(parents=True)
        self.created = time.time()
        self.status = "uploading"                  # → queued → preparing → drawing → finishing → done | error | cancelled
        self.error = ""
        self.frames = 0                            # frames the encoder has taken
        self.total = 0
        self.fps = 60
        self.mbps = 0.0                            # a bitrate asked for; 0 = one constant quality
        self.width = self.height = 0
        self.started = self.finished = 0.0
        self.last_seen = 0.0
        self.proc = None                           # ffmpeg
        self.page_done = threading.Event()
        self.cancelled = False
        self.audio = None
        self.bg = None
        self.out = self.dir / "video.mp4"
        self.spec = {}
        self.touched = time.time()                 # the asking page's last word
        self.peak_mem = 0

    def fail(self, msg):
        if self.status not in ("done", "error", "cancelled"):
            if self.cancelled:                     # stopped on purpose: not an error
                self.status = "cancelled"
            else:
                self.status = "error"
                self.error = msg
                print(f"video job {self.id} failed: {msg}", flush=True)
        self.page_done.set()


class Busy(Exception):
    """This account already has a video in the making."""
    def __init__(self, job):
        super().__init__("a video you started is still being made")
        self.job = job


ACTIVE = ("uploading", "queued", "preparing", "drawing", "finishing")


# ---------- what this machine can do ----------

def _has_x264():
    if not (shutil.which("ffmpeg") and shutil.which("ffprobe")):
        return "ffmpeg is not installed"
    try:
        enc = subprocess.run(["ffmpeg", "-hide_banner", "-encoders"], capture_output=True,
                             text=True, timeout=30).stdout
    except Exception as e:
        return f"ffmpeg would not run ({e})"
    if "libx264" not in enc:
        return "this ffmpeg has no libx264"
    if re.search(r"^\s*A\S*\s+aac\s", enc, re.M) is None:
        return "this ffmpeg has no AAC encoder"
    return ""


def _launch_args():
    # --expose-gc: the page frees each batch of frames the moment it lands.
    # --font-render-hinting=none: headless Chromium on Linux otherwise hints
    # web fonts to whole pixels, and the lyrics step a pixel at a time instead
    # of gliding — measured: 40 frames in 60 standing still, then none.
    args = ["--disable-dev-shm-usage", "--js-flags=--expose-gc", "--font-render-hinting=none",
            "--force-color-profile=srgb", "--hide-scrollbars", "--mute-audio",
            "--autoplay-policy=no-user-gesture-required"]
    if hasattr(os, "geteuid") and os.geteuid() == 0:
        args.append("--no-sandbox")              # Chromium refuses root without it
    return args


def _check():
    why = _has_x264()
    if why:
        return {"ok": False, "reason": why}
    try:
        from playwright.sync_api import sync_playwright
    except Exception:
        return {"ok": False, "reason": "Playwright is not installed (pip install playwright)"}
    try:
        with sync_playwright() as p:
            b = p.chromium.launch(args=_launch_args())
            b.close()
    except Exception as e:
        first = str(e).strip().splitlines()[0] if str(e).strip() else type(e).__name__
        return {"ok": False, "reason": "Chromium for Playwright would not start: " + first +
                " (python -m playwright install --with-deps chromium)"}
    return {"ok": True, "reason": ""}


def setup(root, work=None):
    """Called once by the server. Checks the tools in the background, so a
    slow first Chromium start does not hold up serving pages."""
    global ROOT, WORK, FONT_DIR
    ROOT = Path(root)
    FONT_DIR = ROOT / "fonts"
    WORK = Path(work) if work else Path(os.environ.get("TMPDIR", "/tmp")) / "stamper-renders"
    shutil.rmtree(WORK, ignore_errors=True)       # nothing survives a restart anyway
    WORK.mkdir(parents=True, exist_ok=True)
    threading.Thread(target=_janitor_loop, daemon=True).start()

    def probe():
        _CAPS.update(_check())
        print("video rendering: " + ("on (x264 + Chromium)" if _CAPS["ok"]
                                     else "off — " + _CAPS["reason"]))
    threading.Thread(target=probe, daemon=True).start()
    threading.Thread(target=_worker, daemon=True).start()


def available():
    return bool(_CAPS.get("ok"))


def reason():
    return _CAPS.get("reason", "")


# ---------- jobs, as the public API sees them ----------

def _janitor():
    now = time.time()
    for jid, j in list(JOBS.items()):
        if j.status in ACTIVE and now - j.touched > ABANDON_SECONDS:
            print(f"video job {j.id}: nobody has asked after it for "
                  f"{ABANDON_SECONDS // 60} minutes — stopping it", flush=True)
            cancel(j)
        elif j.created < now - KEEP_HOURS * 3600 and j.status not in ACTIVE:
            JOBS.pop(jid, None)
            shutil.rmtree(j.dir, ignore_errors=True)


def _janitor_loop():
    while True:
        time.sleep(60)
        try:
            _janitor()
        except Exception:
            traceback.print_exc()


def create(owner, payload):
    """payload: {project, audioName, bgVideo}. Returns the job, or raises
    Busy when this account already has one in the making — one at a time
    each, so a row of open tabs cannot stack up work."""
    _janitor()
    for j in JOBS.values():
        if j.owner == owner and j.status in ACTIVE:
            raise Busy(j)
    project = payload.get("project")
    if not isinstance(project, dict) or not isinstance(project.get("words"), list):
        raise ValueError("not a project")
    project.pop("audio", None)                   # the song comes as a file of its own
    job = Job(owner, project, payload.get("audioName"), payload.get("bgVideo"))
    JOBS[job.id] = job
    return job


def get(job_id, owner):
    j = JOBS.get(job_id)
    if not j or j.owner != owner:
        return None
    j.touched = time.time()                       # the page is still there
    return j


def receive(job, kind, rfile, length):
    """Stream an upload to disk: kind is 'audio' or 'bg'."""
    if job.status != "uploading":
        raise ValueError("this job is no longer taking files")
    if not (0 < length <= MAX_UPLOAD[kind]):
        raise ValueError("file missing or too large")
    name = job.audio_name if kind == "audio" else (job.bg_name or "background")
    ext = (Path(name).suffix or (".mp3" if kind == "audio" else ".mp4"))[:8]
    if not re.fullmatch(r"\.[A-Za-z0-9]+", ext):
        ext = ".bin"
    path = job.dir / (kind + ext)
    left = length
    with open(path, "wb") as f:
        while left:
            chunk = rfile.read(min(left, 1 << 20))
            if not chunk:
                raise ValueError("upload cut short")
            f.write(chunk)
            left -= len(chunk)
            job.touched = time.time()             # a slow upload is not an abandoned one
    setattr(job, kind, path)


def start(job):
    if job.status != "uploading":
        raise ValueError("already started")
    if not job.audio:
        raise ValueError("the song has not been uploaded")
    if job.bg_name and not job.bg:
        raise ValueError("the background video has not been uploaded")
    job.status = "queued"
    with CV:
        QUEUE.append(job)
        CV.notify()


def cancel(job):
    """Stop a job at once: the drawing browser and ffmpeg are killed, and
    whatever it had made is deleted."""
    job.cancelled = True
    if job.status in ("uploading", "queued"):
        job.status = "cancelled"
        with CV:
            if job in QUEUE:
                QUEUE.remove(job)
        shutil.rmtree(job.dir, ignore_errors=True)
    job.page_done.set()
    if job.proc and job.proc.poll() is None:
        try:
            job.proc.kill()
        except Exception:
            pass


def describe(job):
    out = {"status": job.status, "frames": job.frames, "total": job.total}
    if job.status == "queued":
        with CV:
            out["ahead"] = QUEUE.index(job) if job in QUEUE else 0
        busy = [j for j in JOBS.values() if j.status in ("preparing", "drawing", "finishing")]
        out["ahead"] += len(busy)
    if job.status == "drawing" and job.frames and job.started:
        rate = job.frames / max(0.001, time.time() - job.started)
        out["eta"] = round((job.total - job.frames) / max(rate, 0.01))
    if job.status == "error":
        out["error"] = job.error
    if job.status == "done":
        out.update(job.spec)
    return out


# ---------- the drawing page's side door ----------
# A private, local-only server the headless page talks to. It serves the page
# (with the job it is to draw written into it), the project, and takes the
# frames, which go straight into ffmpeg.

def _job_for(key):
    for j in JOBS.values():
        if secrets.compare_digest(j.key, key):
            return j
    return None


class _Side(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _send(self, code, body=b"", ctype="text/plain; charset=utf-8"):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        # No "Cache-Control: no-store": with it, Chrome holds on to every
        # frame Blob the page uploads, and the page runs out of Blob memory
        # after a gigabyte or two (net::ERR_BLOB_OUT_OF_MEMORY). Each job's
        # addresses carry its own key, so nothing here is ever reused anyway.
        self.end_headers()
        self.wfile.write(body)

    def _route(self):
        m = re.match(r"^/r/([A-Za-z0-9_-]+)(/[a-z]*)?$", self.path.split("?")[0])
        if not m:
            return None, None
        return _job_for(m.group(1)), (m.group(2) or "/")

    def do_GET(self):
        path = self.path.split("?")[0]
        if path.startswith("/fonts/"):
            return _serve_font(self, path)
        job, what = self._route()
        if not job:
            return self._send(404)
        job.last_seen = time.time()
        if what == "/":
            html = (ROOT / "stamper.html").read_text(encoding="utf-8")
            cfg = {"base": "/r/" + job.key, "frames": job.total, "bgUnder": bool(job.bg),
                   "fonts": fonts()}
            tag = "<script>window.__stamperRender = " + json.dumps(cfg) + ";</script>\n<script>"
            html = html.replace("<script>", tag, 1)
            return self._send(200, html.encode("utf-8"), "text/html; charset=utf-8")
        if what == "/project":
            return self._send(200, json.dumps(job.project).encode("utf-8"), "application/json")
        self._send(404)

    def do_POST(self):
        job, what = self._route()
        length = int(self.headers.get("Content-Length") or 0)
        if not job:
            self.rfile.read(length)
            return self._send(404)
        job.last_seen = time.time()
        if job.cancelled or job.status not in ("drawing",):
            self.rfile.read(length)
            return self._send(409, b"stopped")
        try:
            if what == "/begin":
                cfg = json.loads(self.rfile.read(length) or b"{}")
                _begin(job, int(cfg["width"]), int(cfg["height"]), int(cfg["fps"]))
                return self._send(200, b"ok")
            if what == "/frames":
                _frames(job, self.rfile, length)
                return self._send(200, b"ok")
            if what == "/end":
                self.rfile.read(length)
                job.page_done.set()
                return self._send(200, b"ok")
            if what == "/fail":
                job.fail("the drawing page failed: " + self.rfile.read(length).decode("utf-8", "replace")[:500])
                return self._send(200, b"ok")
        except Exception as e:
            job.fail(str(e))
            return self._send(500, str(e).encode("utf-8"))
        self.rfile.read(length)
        self._send(404)


def _side_port():
    global _INTERNAL
    with _LOCK:
        if _INTERNAL is None:
            srv = ThreadingHTTPServer(("127.0.0.1", 0), _Side)
            srv.daemon_threads = True
            threading.Thread(target=srv.serve_forever, daemon=True).start()
            _INTERNAL = (srv, srv.server_address[1])
        return _INTERNAL[1]


# ---------- fonts the server hands to every device ----------

FONT_DIR = None


def fonts():
    """The font files in fonts/, as the page asks for them: {family: {weight: file}}."""
    if FONT_DIR is None or not FONT_DIR.is_dir():
        return {}
    try:
        return json.loads((FONT_DIR / "fonts.json").read_text(encoding="utf-8"))
    except Exception:
        return {}


def _serve_font(handler, path):
    name = path[len("/fonts/"):]
    if FONT_DIR is None or not re.fullmatch(r"[A-Za-z0-9_.\-\[\],]+\.(ttf|otf|woff2?)", name):
        handler.send_response(404)
        handler.send_header("Content-Length", "0")
        handler.end_headers()
        return
    f = FONT_DIR / name
    if not f.is_file():
        handler.send_response(404)
        handler.send_header("Content-Length", "0")
        handler.end_headers()
        return
    body = f.read_bytes()
    handler.send_response(200)
    handler.send_header("Content-Type", "font/" + f.suffix[1:])
    handler.send_header("Content-Length", str(len(body)))
    handler.send_header("Cache-Control", "public, max-age=604800")
    handler.end_headers()
    handler.wfile.write(body)


def serve_font(handler, path):
    _serve_font(handler, path)


# ---------- how much memory the application is using ----------

def _proc_table():
    """{pid: (ppid, rss bytes)} for every process — /proc on Linux, ps elsewhere."""
    table = {}
    if sys.platform.startswith("linux"):
        for d in os.listdir("/proc"):
            if not d.isdigit():
                continue
            try:
                with open(f"/proc/{d}/stat", "rb") as f:
                    st = f.read()
                table[int(d)] = (int(st[st.rindex(b")") + 2:].split()[1]), 0)
            except Exception:
                continue
        return table, "linux"
    try:
        out = subprocess.run(["ps", "-A", "-o", "pid=,ppid=,rss="], capture_output=True,
                             text=True, timeout=10).stdout
    except Exception:
        return None, ""
    for line in out.splitlines():
        p = line.split()
        if len(p) == 3 and p[0].isdigit():
            table[int(p[0])] = (int(p[1]), int(p[2]) * 1024)
    return table, "ps"


def _linux_mem(pid):
    # PSS: memory shared between Chromium's processes is counted once, not once each
    for name, key in (("smaps_rollup", "Pss:"), ("status", "VmRSS:")):
        try:
            with open(f"/proc/{pid}/{name}") as f:
                for line in f:
                    if line.startswith(key):
                        return int(line.split()[1]) * 1024
        except Exception:
            pass
    return 0


def app_memory():
    """Bytes in use by this server and every process it has started (the
    drawing browser, ffmpeg) — or None where that cannot be measured."""
    table, kind = _proc_table()
    if not table:
        return None
    kids = {}
    for pid, (ppid, _) in table.items():
        kids.setdefault(ppid, []).append(pid)
    todo, seen = [os.getpid()], set()
    while todo:
        p = todo.pop()
        if p not in seen:
            seen.add(p)
            todo.extend(kids.get(p, []))
    return sum(_linux_mem(p) if kind == "linux" else table.get(p, (0, 0))[1] for p in seen)


def _gb(n):
    return f"{n / 1024 ** 3:.1f} GB"


# ---------- making the video ----------

def _ffprobe(path, entries):
    r = subprocess.run(["ffprobe", "-v", "error", "-of", "json"] + entries + [str(path)],
                       capture_output=True, text=True, timeout=120)
    if r.returncode != 0:
        raise ValueError((r.stderr or "ffprobe failed").strip().splitlines()[-1])
    return json.loads(r.stdout or "{}")


def _wav_samples(path):
    """Frames of sound in a WAV ffmpeg wrote — its data chunk, read directly."""
    with open(path, "rb") as f:
        head = f.read(12)
        if head[:4] != b"RIFF" or head[8:12] != b"WAVE":
            raise ValueError("decoded song is not a WAV")
        fmt = None
        while True:
            h = f.read(8)
            if len(h) < 8:
                raise ValueError("no audio data in the decoded song")
            size = int.from_bytes(h[4:8], "little")
            if h[:4] == b"fmt ":
                fmt = f.read(size)
                if size & 1:
                    f.read(1)
            elif h[:4] == b"data":
                block = int.from_bytes(fmt[12:14], "little")
                if size == 0xFFFFFFFF:             # streamed: take the file's length instead
                    size = os.path.getsize(path) - f.tell()
                return size // block
            else:
                f.seek(size + (size & 1), 1)


def _level(w, h, fps):
    """The H.264 level a size and frame rate need — the same rule as the page."""
    mbs = -(-w // 16) * -(-h // 16)
    for lv, fs, mbps in ((41, 8192, 245760), (42, 8704, 522240), (50, 22080, 589824),
                         (51, 36864, 983040), (52, 36864, 2073600)):
        if mbs <= fs and mbs * fps <= mbps:
            return lv
    return 52


def _begin(job, w, h, fps):
    """The page has loaded the project and knows the frame size: start ffmpeg."""
    if job.proc is not None:
        raise ValueError("already begun")
    if fps != job.fps or w < 16 or h < 16 or w > 8192 or h > 8192:
        raise ValueError("unexpected frame size %dx%d at %d fps" % (w, h, fps))
    job.width, job.height = w, h
    lv = _level(w, h, fps)
    # the level's own ceiling on the bitrate, so a strict player never chokes
    maxrate, buf = ("50M", "62500k") if lv <= 42 else ("240M", "300M")
    if job.mbps:
        # a bitrate the page asked for: held to on average, its peaks to half
        # as much again, all within that ceiling
        cap = 50000 if lv <= 42 else 240000                      # kbit/s
        kb = min(cap, int(job.mbps * 1000))
        rate = ["-b:v", f"{kb}k", "-maxrate", f"{min(cap, kb * 3 // 2)}k", "-bufsize", f"{kb * 2}k"]
    else:
        rate = ["-crf", str(CRF), "-maxrate", maxrate, "-bufsize", buf]
    # canvas pixels are sRGB; written as BT.709 YUV and labelled so — inside
    # the filter chain, because ffmpeg takes the frames' own labels over -color_*
    to709 = ("scale=out_color_matrix=bt709:out_range=tv:in_range=pc:"
             "flags=area+accurate_rnd+full_chroma_int,format=yuv420p,"
             "setparams=color_primaries=bt709:color_trc=iec61966-2-1:colorspace=bt709:range=tv")
    cmd = ["ffmpeg", "-hide_banner", "-nostdin", "-v", "error", "-y",
           "-f", "rawvideo", "-pix_fmt", "rgba", "-s", f"{w}x{h}", "-framerate", str(fps),
           "-i", "pipe:0"]
    if job.bg:
        cmd += ["-stream_loop", "-1", "-i", str(job.bg)]
    cmd += ["-i", str(job.wav)]
    if job.bg:
        # the background runs from the song's first moment and loops; each
        # frame shows the background frame of its own moment
        graph = (f"[1:v]setpts=PTS-STARTPTS,scale={w}:{h}:force_original_aspect_ratio=increase:"
                 f"flags=lanczos,crop={w}:{h},setsar=1,fps={fps}:round=up,format=rgba[bg];"
                 f"[bg][0:v]overlay=format=rgb:shortest=1:eof_action=endall[ov];[ov]{to709}[v]")
        audio_in = 2
    else:
        graph = f"[0:v]{to709}[v]"
        audio_in = 1
    cmd += ["-filter_complex", graph, "-map", "[v]", "-map", f"{audio_in}:a",
            "-c:v", "libx264", "-preset", PRESET, *rate,
            "-profile:v", "high", "-level:v", f"{lv // 10}.{lv % 10}",
            "-g", str(fps * 2), "-x264-params", X264,
            "-color_primaries", "bt709", "-color_trc", "iec61966-2-1",
            "-colorspace", "bt709", "-color_range", "tv",
            "-c:a", "aac", "-b:a", "320k" if job.channels > 1 else "192k",
            "-movflags", "+faststart+write_colr", str(job.out)]
    job.log = open(job.dir / "ffmpeg.log", "wb")
    job.proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL,
                                stderr=job.log)
    job.frame_bytes = w * h * 4
    job.pending = 0                                # bytes of a frame not yet complete
    job.tap = set()
    if TAP and ":" in TAP:
        job.tap_dir, spec = TAP.rsplit(":", 1)
        for part in spec.split(","):
            a, _, b = part.partition("-")
            job.tap.update(range(int(a), int(b or a) + 1))
    # Each upload is taken whole and queued, and a thread of its own feeds
    # ffmpeg: the next batch travels while this one is encoded, instead of the
    # two taking turns — at 4K that is twice as fast.
    job.q = queue.Queue(maxsize=3)
    job.write_error = ""
    job.writer = threading.Thread(target=_feed, args=(job,), daemon=True)
    job.writer.start()
    job.started = time.time()


def _feed(job):
    while True:
        buf = job.q.get()
        if buf is None:
            return
        try:
            job.proc.stdin.write(buf)
        except (BrokenPipeError, OSError, ValueError):
            job.write_error = "the encoder stopped: " + _ffmpeg_tail(job)
            return


def _frames(job, rfile, length):
    if job.proc is None:
        raise ValueError("frames before begin")
    if job.write_error:
        raise ValueError(job.write_error)
    buf = bytearray(length)
    mv = memoryview(buf)
    got = 0
    while got < length:
        n = rfile.readinto(mv[got:])
        if not n:
            raise ValueError("frames cut short")
        got += n
    if job.tap:
        _keep(job, buf)
    job.pending += length
    done, job.pending = divmod(job.pending, job.frame_bytes)
    job.frames += done
    if job.frames > job.total:
        raise ValueError("more frames than the song has")
    job.q.put(buf)                                 # waits while three batches are queued


def _keep(job, chunk):
    """Save the tapped frames' bytes from this chunk (see TAP)."""
    fb = job.frame_bytes
    pos = job.frames * fb + job.pending          # where this chunk starts, before it is counted
    for f in range(pos // fb, (pos + len(chunk) - 1) // fb + 1):
        if f in job.tap:
            lo, hi = max(pos, f * fb), min(pos + len(chunk), (f + 1) * fb)
            with open(os.path.join(job.tap_dir, "%06d.rgba" % f), "ab") as out:
                out.write(chunk[lo - pos:hi - pos])


def _ffmpeg_tail(job):
    try:
        job.log.flush()
        return (job.dir / "ffmpeg.log").read_text(errors="replace").strip().splitlines()[-1][:300]
    except Exception:
        return "no details"


def _prepare(job):
    """Decode the song once; its exact length fixes the frame count."""
    info = _ffprobe(job.audio, ["-select_streams", "a:0", "-show_entries",
                                "stream=sample_rate,channels"])
    st = (info.get("streams") or [{}])[0]
    if not st:
        raise ValueError("no sound in the uploaded song")
    rate = int(st.get("sample_rate") or 48000)
    rate = rate if rate in AAC_RATES else 48000
    job.channels = 1 if int(st.get("channels") or 2) == 1 else 2
    job.wav = job.dir / "song.wav"
    # the extra time before and after the song (Extras → Extra time), in
    # silence: the sound is padded here, so the frame count follows it
    video = job.project.get("video") or {}

    def secs(key):
        try:
            return min(600.0, max(0.0, float(video.get(key) or 0)))
        except (TypeError, ValueError):
            return 0.0
    lead, tail = secs("leadIn"), secs("tailOut")
    pad = []
    if lead > 0:
        pad.append(f"adelay=delays={round(lead * 1000)}:all=1")
    if tail > 0:
        pad.append(f"apad=pad_dur={tail:.3f}")
    r = subprocess.run(["ffmpeg", "-hide_banner", "-nostdin", "-v", "error", "-y", "-i", str(job.audio),
                        "-map", "0:a:0", "-vn", "-ac", str(job.channels), "-ar", str(rate)]
                       + (["-af", ",".join(pad)] if pad else [])
                       + ["-c:a", "pcm_f32le", str(job.wav)], capture_output=True, text=True, timeout=600)
    if r.returncode != 0:
        raise ValueError("the song could not be decoded: " + (r.stderr.strip().splitlines() or ["?"])[-1])
    samples = _wav_samples(job.wav)
    job.rate = rate
    video = job.project.get("video") or {}
    job.fps = 30 if int(video.get("fps") or 60) == 30 else 60
    try:                                           # the bitrate chosen when Export was pressed
        job.mbps = min(200.0, max(0.0, float(video.get("bitrate") or 0)))
    except (TypeError, ValueError):
        job.mbps = 0.0
    job.total = max(1, round(samples / rate * job.fps))
    job.seconds = samples / rate
    if job.bg:
        b = _ffprobe(job.bg, ["-select_streams", "v:0", "-show_entries", "stream=codec_name"])
        if not b.get("streams"):
            raise ValueError("the background video has no picture ffmpeg can read")


def _draw(job):
    """Open the page in a headless Chromium and wait while it draws."""
    from playwright.sync_api import sync_playwright
    port = _side_port()
    url = f"http://127.0.0.1:{port}/r/{job.key}/"
    job.status = "drawing"
    job.last_seen = time.time()
    with sync_playwright() as p:
        # A profile on disk rather than a private one: Chrome can then spill
        # Blobs to disk instead of failing when they outgrow its 2 GB of memory.
        browser = p.chromium.launch_persistent_context(
            str(job.dir / "browser"), args=_launch_args(), viewport={"width": 1280, "height": 800})
        try:
            page = browser.new_page()
            problems = []
            page.on("pageerror", lambda e: problems.append(str(e)))
            page.on("console", lambda m: problems.append(m.text) if m.type in ("error", "warning") else None)
            page.on("requestfailed", lambda r: problems.append("request failed: " + r.url.split("/")[-1] +
                                                               " " + (r.failure or "")))
            page.on("crash", lambda *a: job.fail("the drawing browser crashed"))
            page.goto(url, wait_until="load", timeout=120000)
            checked = 0.0
            while not job.page_done.is_set():
                page.wait_for_timeout(1000)        # lets Playwright deliver the page's events
                if job.cancelled:
                    return
                if time.time() - checked >= 2:
                    checked = time.time()
                    used = app_memory()
                    if used:
                        job.peak_mem = max(job.peak_mem, used)
                        if MAX_MEMORY and used > MAX_MEMORY:
                            job.fail(f"stopped — the application was using {_gb(used)} of memory, "
                                     f"over its limit of {_gb(MAX_MEMORY)}")
                            return
                if time.time() - job.last_seen > IDLE_SECONDS:
                    job.fail("the drawing browser stopped responding" +
                             (": " + problems[0] if problems else ""))
                    return
                if job.proc is not None and (job.proc.poll() is not None or job.write_error):
                    job.fail(job.write_error or "the encoder stopped: " + _ffmpeg_tail(job))
                    return
        finally:
            if job.status == "error" and problems:
                print("  the page said: " + " | ".join(problems[:6]), flush=True)
            browser.close()


def _finish(job):
    job.status = "finishing"
    if job.proc is None:
        raise ValueError("the page never started drawing")
    if job.frames != job.total:
        raise ValueError(f"the page drew {job.frames} of {job.total} frames")
    job.q.put(None)                                # everything queued goes in first
    job.writer.join()
    if job.write_error:
        raise ValueError(job.write_error)
    try:
        job.proc.stdin.close()
    except Exception:
        pass
    code = job.proc.wait()
    job.log.close()
    if code != 0:
        raise ValueError("the encoder failed: " + _ffmpeg_tail(job))
    p = _ffprobe(job.out, ["-show_entries", "stream=codec_type,codec_name,nb_frames,sample_rate,"
                           "bit_rate:format=duration"])
    v = next((s for s in p.get("streams", []) if s.get("codec_type") == "video"), {})
    a = next((s for s in p.get("streams", []) if s.get("codec_type") == "audio"), {})
    if int(v.get("nb_frames") or 0) != job.total:
        raise ValueError(f"the file has {v.get('nb_frames')} frames, not {job.total}")
    name = re.sub(r"[^\w .()-]+", "_", Path(job.audio_name).stem).strip() or "video"
    job.spec = {"name": name + "_karaoke.mp4", "bytes": job.out.stat().st_size,
                "width": job.width, "height": job.height, "fps": job.fps,
                "video": "H.264", "audio": "AAC",
                "kbps": round(int(a.get("bit_rate") or 0) / 1000),
                "rate": int(a.get("sample_rate") or 0),
                "quality": (f"x264 at {job.mbps:g} Mbps" if job.mbps
                            else f"x264 constant quality (CRF {CRF})"),
                "seconds": round(time.time() - job.started, 1),
                "peakGB": round(job.peak_mem / 1024 ** 3, 1)}
    for f in job.dir.iterdir():                    # keep only the video
        if f.is_dir():
            shutil.rmtree(f, ignore_errors=True)
        elif f != job.out:
            f.unlink(missing_ok=True)
    job.status = "done"
    job.finished = time.time()
    print(f"video job {job.id}: {job.width}x{job.height} at {job.fps} fps, {job.total} frames "
          f"in {job.spec['seconds']} s; the application peaked at {_gb(job.peak_mem)}", flush=True)


def _worker():
    while True:
        with CV:
            while not QUEUE:
                CV.wait()
            job = QUEUE.pop(0)
        if job.cancelled:
            continue
        job.status = "preparing"
        try:
            _prepare(job)
            if not job.cancelled:
                _draw(job)
            if job.cancelled:
                job.status = "cancelled"
            elif job.status != "error":
                _finish(job)
        except Exception as e:
            traceback.print_exc()
            job.fail(str(e) or type(e).__name__)
        finally:
            if job.status == "error" and job.proc is not None:
                print("  ffmpeg said: " + _ffmpeg_tail(job), flush=True)
            if getattr(job, "q", None) is not None:
                try:
                    job.q.put_nowait(None)         # let an idle writer go
                except queue.Full:
                    pass
            if job.proc is not None and job.proc.poll() is None:
                try:
                    job.proc.kill()
                except Exception:
                    pass
            if job.status in ("error", "cancelled"):
                shutil.rmtree(job.dir, ignore_errors=True)
