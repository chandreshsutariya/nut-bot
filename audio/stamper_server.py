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

API (used by stamper.html; same-origin only):
    GET  /                → stamper.html
    GET  /api/health      → {ok, model, language}
    POST /api/align       → {job}     body: {audioName, audio: dataURL,
                                             lyrics, separateVocals}
    GET  /api/job/<id>    → {status, progress, result?, error?}

Jobs run one at a time (alignment is CPU-heavy); the whisper model stays
loaded between jobs. No authentication — run it on a trusted network.
"""

import argparse
import base64
import json
import tempfile
import threading
import traceback
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import align_lyrics as al

ROOT = Path(__file__).resolve().parent
MAX_BODY = 300 * 1024 * 1024  # generous cap for base64 audio uploads
ALLOWED_MODELS = {"tiny", "base", "small", "medium", "large-v3"}

ARGS = None
JOBS = {}                     # id -> {status, progress, result, error}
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
        tmp = None
        try:
            header, b64 = payload["audio"].split(",", 1)
            suffix = Path(payload.get("audioName") or "audio.mp3").suffix or ".mp3"
            tmp = tempfile.NamedTemporaryFile(suffix=suffix, delete=False)
            tmp.write(base64.b64decode(b64))
            tmp.close()

            lines = [ln.strip() for ln in payload["lyrics"].split("\n") if ln.strip()]
            if not lines:
                raise ValueError("lyrics are empty")

            def progress(msg):
                job["progress"] = str(msg)

            r = al.run_pipeline(
                tmp.name,
                lines,
                model_name=payload.get("model") or ARGS.model,
                language=payload.get("language") or ARGS.language,
                separate=bool(payload.get("separateVocals")),
                progress=progress,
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
        except SystemExit as e:       # align_lyrics uses sys.exit for hard errors
            job["status"] = "error"
            job["error"] = str(e)
        except Exception as e:
            traceback.print_exc()     # full trace in the server console
            job["status"] = "error"
            job["error"] = f"{type(e).__name__}: {e}"
        finally:
            if tmp is not None:
                Path(tmp.name).unlink(missing_ok=True)


class Handler(BaseHTTPRequestHandler):
    def _json(self, code, obj):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path in ("/", "/index.html", "/stamper.html"):
            body = (ROOT / "stamper.html").read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        elif self.path == "/api/health":
            self._json(200, {"ok": True, "model": ARGS.model, "language": ARGS.language})
        elif self.path.startswith("/api/job/"):
            job = JOBS.get(self.path.rsplit("/", 1)[-1])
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

    def do_POST(self):
        if self.path != "/api/align":
            self._json(404, {"error": "not found"})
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
        job_id = uuid.uuid4().hex[:12]
        JOBS[job_id] = {"status": "queued", "progress": "waiting for a free slot…"}
        with QUEUE_CV:
            QUEUE.append((job_id, payload))
            QUEUE_CV.notify()
        self._json(202, {"job": job_id})

    def log_message(self, fmt, *args):  # quieter logs, no per-poll spam
        if "/api/job/" not in (args[0] if args else ""):
            print(f"{self.address_string()} {fmt % args}")


def main():
    global ARGS
    ap = argparse.ArgumentParser(description="Serve stamper.html with auto-stamping")
    ap.add_argument("--host", default="0.0.0.0")
    ap.add_argument("--port", type=int, default=8080)
    ap.add_argument("--model", default="medium", choices=sorted(ALLOWED_MODELS),
                    help="whisper model used for auto-stamping (default: medium)")
    ap.add_argument("--language", default="gu", help="default language code (default: gu)")
    ARGS = ap.parse_args()

    threading.Thread(target=worker, daemon=True).start()
    server = ThreadingHTTPServer((ARGS.host, ARGS.port), Handler)
    print(f"stamper server on http://{ARGS.host}:{ARGS.port}  "
          f"(model={ARGS.model}, language={ARGS.language})")
    server.serve_forever()


if __name__ == "__main__":
    main()
