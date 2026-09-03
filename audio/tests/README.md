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
Exit code is non-zero if anything fails, so it drops straight into CI.

## The suites

| suite | what it protects |
|---|---|
| `video-export` | the export panel, rendering, and a real recording |
| `timeline` | dragging lines and words, zoom, the word row |
| `theme` | light/dark, measured contrast, and that the video ignores the theme |
| `shortcuts` | every key the shortcuts dialog promises actually works |
| `overwrite` | loading a file cannot silently destroy work in progress |
| `focus` | dialogs are usable from the keyboard alone |
