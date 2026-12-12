# Wordstream

A speed reader for EPUB books that shows one word at a time (RSVP), with the focus letter of each word held in the same spot so your eyes never have to move.

It's a plain static web app with no build step and no server-side code. Books are stored on your device only (IndexedDB), and after the first visit it works fully offline. It installs like an app on iPhone, iPad, Android and desktop.

## Features

- **EPUB 2 and EPUB 3** import: chapter titles from the book's table of contents, cover images, footnote markers and footnote text skipped so they don't flash mid-sentence
- **Reader**: focus-letter (ORP) highlight, 100–1000 wpm, adaptive timing for long words and numbers, adjustable sentence and paragraph pauses, ease-in after pausing
- **When paused**, the surrounding paragraph appears with the current word highlighted; tap any word to jump there
- Previous / next sentence, chapter list, progress scrubber, time left in chapter and book
- Remembers your place in every book; reopens on the book you were reading
- Dark, black (OLED), sepia and light themes; sans, serif or mono; text size
- Keeps the screen awake while playing, pauses when you switch apps
- Keyboard: `Space` play/pause · `←` `→` word · `Shift`+`←` `→` sentence · `↑` `↓` speed · `Esc` library
- Add books by file picker, drag and drop, **"Open with"** on desktop (installed app), or the **Android share sheet**
- First visit opens with a 240 wpm intro; the landing explains how to install on iPhone/iPad, Android and computers

## Site address (for search and share previews)

The public URL appears in `index.html` (canonical link, Open Graph and Twitter tags, structured data),
`robots.txt` and `sitemap.xml`. When the address changes, replace it in those three files.
The share image is `og.png` (1200×630).

## Run it locally

```sh
npm start            # serves on http://localhost:8080 (needs Python 3)
```

Any static file server works. Service workers need `https://` or `localhost`.

## Put it on your phone

The app has to be served over HTTPS to install. Since this repo is private, the simplest free options are:

- **Cloudflare Pages**, **Netlify** or **Vercel**: connect the GitHub repo, no build command, output directory `/`.
- **GitHub Pages** also works but needs a paid GitHub plan for private repos.

Then open the URL on the device:

- **iPhone / iPad (Safari)**: Share → *Add to Home Screen*.
- **Android (Chrome)**: menu → *Install app* (or the "Install as app" link at the bottom of the library). Once installed, Wordstream shows up when you share an `.epub` file.
- **Desktop (Chrome / Edge)**: install icon in the address bar. Installed, it can open `.epub` files directly.

After changing any app file, bump `VERSION` in `sw.js` so installed copies pick up the update.

## Tests

```sh
npm test                                   # unit tests (Node 20+)

# end-to-end in headless Chrome (pip install playwright)
python3 tests/make_sample_epub.py /tmp/fixtures
npm start &   # or any server on :8080
python3 tests/e2e.py http://localhost:8080 /tmp/fixtures /tmp/shots
```

## Project layout

```
index.html              markup for library, reader and sheets
styles.css              themes and layout
src/app.js              UI, playback loop, routing, install/share hooks
src/epub.js             EPUB → title, author, cover, chapters → paragraphs
src/stream.js           word stream, timing, focus-letter position (pure, unit-tested)
src/db.js               IndexedDB storage
sw.js                   offline cache + Android share target
vendor/jszip.min.js     unzips EPUBs (JSZip, MIT)
```

## Roadmap ideas

- PDF, Markdown, pasted text and web articles
- Sync position across devices
- Text-to-speech "spoken mode"
