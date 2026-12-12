# Wordstream

A speed reader for EPUB books. It shows one word at a time in a fixed spot, so you read without moving your eyes.

Try it at [wordstream.ctrl-intro.click](https://wordstream.ctrl-intro.click).

![Wordstream](og.png)

## How it reads

Each word lines up on its focus letter, the one your eye lands on first, and that letter is red. The focus letter depends on word length, so short words pivot near their start and long words a little further in.

The speed is set in words per minute, from 100 to 1,000. Not every word gets the same time on screen. Long words and words with digits stay up longer, commas add a short pause, and sentence and paragraph ends add a longer one. The reader also starts each run a little slower and reaches full speed after about five words. When you pause, the paragraph you're in appears below the word, and tapping any word in it jumps there.

## What else it does

- Imports EPUB 2 and EPUB 3, takes chapter names from the book's own table of contents, and skips footnote markers.
- Remembers your place in every book.
- Has nine themes, including one that follows the device's light or dark setting, plus a choice of sans, serif or mono and a text size.
- Keeps the screen on while playing and pauses when you switch apps.
- Supports keyboard control: Space plays and pauses, the arrow keys step by word (with Shift, by sentence), up and down change speed, and Esc goes back to the library.
- Installs as an app on phones, tablets and computers. Installed on Android, it appears in the share menu for EPUB files. In Chrome or Edge on a computer, it can open `.epub` files directly.

## Privacy

Books never leave your device. The app opens EPUB files in the browser and stores them in IndexedDB. There is no server, no account and no analytics. After the first visit a service worker caches the app, so it works offline.

Books with DRM, such as most Kindle and Apple Books purchases, can't be opened. DRM-free sources like Project Gutenberg and Standard Ebooks work.

## Running it locally

There is no build step. Serve the folder with any static file server:

```sh
npm start        # python3 -m http.server 8080
```

The service worker only registers on `https://` or `localhost`.

## Tests

```sh
npm test         # unit tests for word splitting, timing and focus letters (Node 20+)
```

The end-to-end test drives headless Chrome through the intro, importing books, playback, sheets, themes, offline use and the search metadata. It needs Python with Playwright and a Chrome install.

```sh
python3 tests/make_sample_epub.py /tmp/fixtures
npm start &
python3 tests/e2e.py http://localhost:8080 /tmp/fixtures /tmp/shots
```

## Code layout

```
index.html          markup for the landing page, library, reader and settings
styles.css          themes, layout and motion
src/app.js          library, playback loop, sheets, settings, install help
src/intro.js        the 240 wpm intro on first visit and the landing page demo
src/epub.js         EPUB parsing: metadata, cover, table of contents, paragraphs
src/stream.js       word splitting, per-word timing, focus letter (no DOM, unit tested)
src/db.js           IndexedDB storage
sw.js               offline cache and the Android share target
vendor/jszip.min.js unzips EPUB files
```

## Deploying

Any static host works. The live site is on Cloudflare Pages with no build command and `/` as the output directory.

Two things to remember when changing it:

- Bump `VERSION` in `sw.js` whenever app files change, or installed copies keep the old version.
- The public address appears in `index.html` (canonical link, Open Graph tags, structured data), `robots.txt` and `sitemap.xml`. Change all three if the site moves.

## License

MIT, see [LICENSE](LICENSE). JSZip is included under its own MIT license in `vendor/jszip-LICENSE.md`.
