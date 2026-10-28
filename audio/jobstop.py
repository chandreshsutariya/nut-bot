#!/usr/bin/env python3
"""
jobstop.py — stopping a job of the stamper's server part-way (Stop, in the page).

The server gives the job it runs a stop flag (bind). The steps of the job
call check() between them — the server's progress messages do — and run()
in place of subprocess.run() for the programs they start (demucs, ffmpeg,
llama.cpp for Music Flamingo), so that a stopped job's program is ended at
once rather than left to finish. Outside the server — the command-line
tools — no flag is bound: nothing is ever stopped, and run() is
subprocess.run() itself.
"""

import subprocess
import threading

_here = threading.local()


class Stopped(BaseException):
    """The job was stopped by the one who started it. A BaseException, as
    KeyboardInterrupt is, so that no step's `except Exception` swallows it."""


def bind(event):
    """The job this thread runs can be stopped through event (None: it cannot)."""
    _here.event = event


def stopped():
    ev = getattr(_here, "event", None)
    return ev is not None and ev.is_set()


def check():
    """Raise Stopped if this thread's job has been stopped."""
    if stopped():
        raise Stopped()


def run(cmd, **kw):
    """subprocess.run(cmd, **kw) — except that in a job that can be stopped,
    the program is ended as soon as the job is, and Stopped raised."""
    ev = getattr(_here, "event", None)
    if ev is None:
        return subprocess.run(cmd, **kw)
    check()
    check_rc = kw.pop("check", False)
    if kw.pop("capture_output", False):
        kw["stdout"] = kw["stderr"] = subprocess.PIPE
    with subprocess.Popen(cmd, **kw) as p:
        while True:
            try:
                out, err = p.communicate(timeout=0.25)   # tried again, no output is lost
                break
            except subprocess.TimeoutExpired:
                if ev.is_set():
                    p.kill()
                    p.communicate()
                    raise Stopped()
    done = subprocess.CompletedProcess(cmd, p.returncode, out, err)
    if check_rc:
        done.check_returncode()
    return done


def self_test():
    """Outside a job, run() is subprocess.run(); in one, a stopped job's
    program ends at once and Stopped is raised, past `except Exception`."""
    import sys
    import time
    ok = True
    a = subprocess.run([sys.executable, "-c", "print('héllo')"], capture_output=True, encoding="utf-8")
    b = run([sys.executable, "-c", "print('héllo')"], capture_output=True, encoding="utf-8")
    ok &= (a.returncode, a.stdout, a.stderr) == (b.returncode, b.stdout, b.stderr)
    ev = threading.Event()
    bind(ev)
    try:
        c = run([sys.executable, "-c", "import sys; sys.stdout.write('x' * 200000)"], capture_output=True)
        ok &= c.returncode == 0 and len(c.stdout) == 200000      # all of a long output, not just the start
        try:
            run([sys.executable, "-c", "import sys; sys.exit(3)"], check=True)
            ok = False
        except subprocess.CalledProcessError as e:
            ok &= e.returncode == 3
        threading.Timer(0.3, ev.set).start()
        t0 = time.time()
        try:
            try:
                run([sys.executable, "-c", "import time; time.sleep(30)"])
            except Exception:
                ok = False                     # swallowed: the stop would be lost
            ok = False                          # not stopped at all
        except Stopped:
            ok &= time.time() - t0 < 3
        try:
            check()
            ok = False
        except Stopped:
            pass
    finally:
        bind(None)
    ok &= not stopped()
    print("self-test:", "a stopped job's program ends at once; otherwise run() is subprocess.run()" if ok
          else "FAILED")
    return ok


if __name__ == "__main__":
    import sys
    sys.exit(0 if self_test() else 1)
