# Tests

A browser regression suite for `stamper.html`. It drives a real Chrome, renders
real video and checks the pixels, so it catches problems that never show up in
the markup: a frame that renders black, a scroll that jumps, a font that quietly
falls back, an export that reports a frame rate it did not achieve.

    cd audio/tests
    npm install puppeteer-core     # once
    node run-all.js                # everything
    node timeline.test.js          # or just one

Point it at a different browser with `CHROME=/path/to/chrome node video-export.test.js`.
`render-server` needs a Python that can make videos — Playwright and its Chromium,
and ffmpeg with libx264 — given as `STAMPER_PYTHON=/path/to/python`; without one
it says what is missing and skips.
Exit code is non-zero if anything fails, so it drops straight into CI.

A suite cannot pass by staying quiet: `run-all.js` reads each one's
`N passed, M failed` line, and a suite that does not print one is reported as
not ok rather than counted as zero checks. The suites set `process.exitCode`
instead of calling `process.exit()`, because `console.log` to a pipe is
asynchronous and exiting outright can drop that very line.

## The suites

| suite | what it protects |
|---|---|
| `video-export` | the export panel, rendering, and a real recording |
| `lrc` | the eLRC — every line and word timed, gaps cleared, the offset — on its own and in the folder export |
| `export` | the exported file itself: every frame, sound in step to the sample, lyrics that glide, background video frame-exact, 4 GB+ files |
| `server-export` | opened from the server, export goes there: upload, queue, progress, result, failure, stop, one at a time, closing the page — and the server's fonts |
| `render-server` | the real server makes a real video, measured: frames, sync, colours, glide, picture, background video; stop and the memory ceiling leave nothing running |
| `timeline` | dragging lines and words, zoom, the word row |
| `theme` | light/dark, measured contrast, and that the video ignores the theme |
| `shortcuts` | every key the shortcuts dialog promises actually works |
| `overwrite` | loading a file cannot silently destroy work in progress |
| `focus` | dialogs are usable from the keyboard alone |
| `stamping` | no inherited timings, no key-repeat runaway, nothing past the end |
| `layout` | the size rail, the top bar, and the folder export's real .zip |
| `share` | `word-stamper.html` is in step with its source and still works |
| `english` | the English track: its own words, its own stamps, pinned by hand |
| `groups` | lines read together arrive together — down to the export's pixels |
| `kirtan` | the kirtan-lyrics interchange format, against the real file |
| `lyrics` | the two columns of the full-screen editor stay level |
| `settings` | every control in the page survives being shared |
| `edit` | editing words on the page, and the boxes agreeing with it |
| `autostamp` | the state of a server job is visible while it runs |
| `fill` | the karaoke wipe creeps through the line as it is sung |

`shot.js` is not a test — it screenshots the app in both themes for design
work. `PAGE=word-stamper.html node shot.js mytag /some/dir` shoots the shared
build instead.

## The shared build

`word-stamper.html` is a generated copy of `stamper.html` with AI auto
stamping removed — the file to hand to someone who has no server behind it.
Edit `stamper.html`, never the copy, then:

    node tools/make-share.js            # rebuild it
    node tools/make-share.js --check    # fail if it is stale

The generator cuts the regions marked `#auto` in the source and rewrites the
handful of sentences that merely mention the feature. Both halves assert they
matched, so a rename or a reworded line breaks the build rather than leaving
the shared file half-stripped. `share.test.js` runs `--check` first, so a
stale copy fails the suite.
