import { parseEpub, EpubError } from './epub.js';
import { buildStream, delayFor, splitAtPivot, floorIndex, isSentenceEnd } from './stream.js';
import * as db from './db.js';
import { playIntro, finishIntro, showLandingStill, introSeen, introRunning, initDemo, setDemoActive } from './intro.js';

const $ = (s) => document.querySelector(s);
const root = document.documentElement;
const isTouch = matchMedia('(hover: none)').matches;
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)';
// Running inside another page (e.g. hosted on claude.ai), which already pads for the notch.
const embedded = (() => { try { return window.top !== window.self; } catch { return true; } })();
if (embedded) root.classList.add('embedded');

// ───────────────────────── Native (iOS app) ─────────────────────────
// In the iOS app, Capacitor's runtime and plugins are loaded as plain scripts before this module
// (see scripts/build-native.mjs). On the web none of this exists and every call below is a no-op.
const capacitor = globalThis.capacitorExports;
const native = !!capacitor?.Capacitor?.isNativePlatform?.();
const nativeApp = native ? globalThis.capacitorApp?.App : null;
const haptics = native ? globalThis.capacitorHaptics?.Haptics : null;
const screenPlugin = native ? capacitor.registerPlugin('Screen') : null;
if (native) root.classList.add('native');
/** A light tap the hand can feel, for deliberate actions only (never per word). */
function haptic() { haptics?.impact({ style: 'LIGHT' }).catch(() => {}); }

// ───────────────────────── Settings ─────────────────────────

const DEFAULTS = {
  wpm: 300, adaptive: true, sentencePause: 1.2, paraPause: 1.8, ramp: true,
  theme: 'dark', font: 'sans', size: 1, orp: true, context: true,
};
const settings = (() => {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem('ws.settings') || '{}') }; }
  catch { return { ...DEFAULTS }; }
})();
function saveSettings() {
  try { localStorage.setItem('ws.settings', JSON.stringify(settings)); } catch { /* private mode */ }
}
const LIGHT_SKINS = new Set(['sepia', 'paper', 'light']);
const systemDark = matchMedia('(prefers-color-scheme: dark)');
/** "Auto" follows the device: Dark at night, Light by day. */
const resolvedSkin = () => (settings.theme === 'auto' ? (systemDark.matches ? 'dark' : 'light') : settings.theme);
systemDark.addEventListener?.('change', () => { if (settings.theme === 'auto') applyLook(); });

function applyLook() {
  const skin = resolvedSkin();
  root.dataset.skin = skin;
  root.dataset.font = settings.font;
  root.dataset.orp = settings.orp ? 'on' : 'off';
  screenPlugin?.setStatusBarStyle({ lightContent: !LIGHT_SKINS.has(skin) }).catch(() => {});
  root.style.setProperty('--user-size', settings.size);
  const bg = getComputedStyle(root).getPropertyValue('--bg').trim();
  document.querySelector('meta[name="theme-color"]').content = bg || '#14110e';
}
applyLook();

// ───────────────────────── Toast ─────────────────────────

let toastTimer;
function toast(msg, ms = 3200) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}

// ───────────────────────── Library ─────────────────────────

let coverUrls = [];

async function renderLibrary({ enter = false } = {}) {
  const books = (await db.listBooks()).sort((a, b) => (b.lastReadAt || b.addedAt) - (a.lastReadAt || a.addedAt));
  coverUrls.forEach(URL.revokeObjectURL);
  coverUrls = [];
  $('#empty-state').hidden = books.length > 0;
  $('#library').classList.toggle('is-empty', books.length === 0);
  setDemoActive(books.length === 0 && !R.s);
  const list = $('#book-list');
  list.classList.toggle('enter', enter);
  list.replaceChildren(...books.map(bookCard));
}

/** Short opacity (plus a hair of scale) when switching between library and reader. */
function reveal(el) {
  const frames = reduceMotion.matches
    ? [{ opacity: 0 }, { opacity: 1 }]
    : [{ opacity: 0, transform: 'scale(0.985)' }, { opacity: 1, transform: 'none' }];
  el.animate?.(frames, { duration: 220, easing: EASE_OUT });
}

function bookCard(book) {
  const li = document.createElement('li');
  li.className = 'book';
  const pct = book.wordCount ? Math.round((book.position / Math.max(1, book.wordCount - 1)) * 100) : 0;

  const open = document.createElement('button');
  open.className = 'book-open';
  open.setAttribute('aria-label', `Open ${book.title}`);
  open.addEventListener('click', () => openBook(book.id));

  const cover = document.createElement('div');
  cover.className = 'cover';
  if (book.cover) {
    const url = URL.createObjectURL(book.cover);
    coverUrls.push(url);
    const img = document.createElement('img');
    img.src = url; img.alt = ''; img.loading = 'lazy';
    cover.append(img);
  } else {
    cover.classList.add('generated');
    const h = hash(book.title) % 360;
    cover.style.background = `linear-gradient(160deg, hsl(${h} 38% 34%), hsl(${(h + 40) % 360} 42% 18%))`;
    const t = document.createElement('div'); t.className = 'ct'; t.textContent = book.title;
    const a = document.createElement('div'); a.className = 'ca'; a.textContent = book.author || '';
    cover.append(t, a);
  }
  if (book.position > 0) {
    const bar = document.createElement('div'); bar.className = 'bar';
    const fill = document.createElement('i'); fill.style.width = pct + '%';
    bar.append(fill); cover.append(bar);
  }

  const meta = document.createElement('div');
  meta.className = 'book-meta';
  const title = document.createElement('div'); title.className = 'book-title'; title.textContent = book.title;
  const sub = document.createElement('div'); sub.className = 'book-sub';
  const mins = Math.round((book.wordCount - book.position) / settings.wpm);
  sub.textContent = book.position > 0
    ? (pct >= 100 ? 'Finished' : `${pct}% · ${fmtDuration(mins)} left`)
    : [book.author, fmtDuration(Math.round(book.wordCount / settings.wpm))].filter(Boolean).join(' · ');
  meta.append(title, sub);
  open.append(cover, meta);

  const del = document.createElement('button');
  del.className = 'icon-btn book-del';
  del.setAttribute('aria-label', `Remove ${book.title}`);
  del.innerHTML = '<svg viewBox="0 0 24 24"><path d="M5 7h14M10 11v6M14 11v6M7 7l1 12h8l1-12M9 7V4h6v3"/></svg>';
  del.addEventListener('click', (e) => {
    e.stopPropagation();
    document.querySelectorAll('.book.confirming').forEach((b) => b.classList.remove('confirming'));
    li.classList.add('confirming');
    clearTimeout(li._t);
    li._t = setTimeout(() => li.classList.remove('confirming'), 6000);
    cancel.focus({ preventScroll: true });
  });

  // In-page confirm: browser dialogs are blocked when the app is hosted inside another page.
  const confirmBox = document.createElement('div');
  confirmBox.className = 'confirm';
  const q = document.createElement('p'); q.textContent = 'Remove from this device?';
  const cancel = document.createElement('button'); cancel.textContent = 'Keep';
  const remove = document.createElement('button'); remove.className = 'danger'; remove.textContent = 'Remove';
  cancel.addEventListener('click', () => li.classList.remove('confirming'));
  remove.addEventListener('click', async () => {
    remove.disabled = true;
    await db.deleteBook(book.id);
    const done = () => renderLibrary();
    if (reduceMotion.matches || !li.animate) return done();
    li.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(0.96)' }], { duration: 180, easing: EASE_OUT, fill: 'forwards' }).onfinish = done;
  });
  confirmBox.append(q, cancel, remove);

  li.append(open, del, confirmBox);
  return li;
}

function setStatus(msg) {
  const el = $('#lib-status');
  el.textContent = msg || '';
  el.hidden = !msg;
}

async function importFiles(fileList, { openSingle = true } = {}) {
  finishIntro();
  const files = [...fileList];
  let lastId = null, added = 0;
  for (const file of files) {
    if (!/\.epub$/i.test(file.name) && file.type !== 'application/epub+zip') {
      toast(`Skipped ${file.name}: only EPUB files are supported for now.`);
      continue;
    }
    setStatus(`Opening ${file.name}…`);
    try {
      const parsed = await parseEpub(await file.arrayBuffer());
      const { words } = buildStream(parsed.chapters);
      const existing = (await db.listBooks()).find((b) => b.title === parsed.title && b.author === parsed.author && b.wordCount === words.length);
      if (existing) { lastId = existing.id; toast(`"${parsed.title}" is already in your library.`); continue; }
      const id = newId();
      await db.addBook(
        { id, title: parsed.title, author: parsed.author, cover: parsed.cover, wordCount: words.length, position: 0, addedAt: Date.now(), lastReadAt: 0 },
        { chapters: parsed.chapters },
      );
      lastId = id; added++;
    } catch (err) {
      console.error(err);
      toast(err instanceof EpubError ? err.message : `Couldn't open ${file.name}. ${err?.message || ''}`, 6000);
    }
  }
  setStatus('');
  if (added) navigator.storage?.persist?.().catch(() => {});
  await renderLibrary();
  if (openSingle && files.length === 1 && lastId) openBook(lastId);
}

// ───────────────────────── Reader ─────────────────────────

const R = {
  book: null, s: null, paraSet: null, i: 0,
  playing: false, timer: 0, due: 0, ramp: 0, lastSave: 0, chapter: -1, wakeLock: null,
};

const wordEl = $('#word');
const [wLeft, wPivot, wRight] = wordEl.children;

async function openBook(id) {
  const [book, content] = await Promise.all([db.getBook(id), db.getContent(id)]);
  if (!book || !content) { toast('That book is no longer on this device.'); showLibrary(); return; }
  R.book = book;
  R.s = buildStream(content.chapters);
  R.paraSet = new Set(R.s.paraStarts);
  R.i = clamp(book.position || 0, 0, R.s.words.length - 1);
  R.chapter = -1;

  $('#rd-book-title').textContent = book.title;
  $('#scrub').max = String(R.s.words.length - 1);
  renderToc();

  finishIntro();
  setDemoActive(false);
  $('#library').hidden = true;
  $('#reader').hidden = false;
  if (!history.state?.read) history.pushState({ read: id }, '');
  reveal($('#reader'));
  document.title = `${book.title} · Wordstream`;
  $('#stage-hint').textContent = R.i > 0 ? (isTouch ? 'Tap to resume' : 'Tap or press Space to resume') : (isTouch ? 'Tap to start' : 'Tap or press Space to start');
  renderWord();
  updateChrome(true);
  showContext();
  $('#stage').focus({ preventScroll: true });
  db.updateBook(id, { lastReadAt: Date.now() });
}

function closeReader() {
  pause();
  R.book = null; R.s = null;
  $('#reader').hidden = true;
  $('#library').hidden = false;
  document.title = 'Wordstream';
  closeSheets(true);
  renderLibrary();
  reveal($('#library'));
}

function showLibrary() {
  // Step back through the history entry we added, so the OS back gesture and this button agree.
  if (history.state?.read) history.back();
  else closeReader();
}

function renderWord() {
  const word = R.s.words[R.i] || '';
  const [l, p, r] = splitAtPivot(word);
  wLeft.textContent = l; wPivot.textContent = p; wRight.textContent = r;
  // Shrink long words so they never spill off the screen.
  wordEl.style.setProperty('--word-scale', 1);
  const avail = (wordEl.clientWidth - wPivot.offsetWidth) / 2 - 12;
  const need = Math.max(wLeft.scrollWidth, wRight.scrollWidth);
  if (need > avail && avail > 0) wordEl.style.setProperty('--word-scale', Math.max(0.4, avail / need).toFixed(3));
}

function updateChrome(force = false) {
  const { words, chapterStarts, chapterTitles } = R.s;
  const ch = Math.max(0, floorIndex(chapterStarts, R.i));
  if (ch !== R.chapter || force) {
    R.chapter = ch;
    $('#rd-chapter-title').textContent = chapterTitles[ch] || '';
    document.querySelectorAll('#toc-list button').forEach((b, k) => b.classList.toggle('cur', k === ch));
  }
  const scrub = $('#scrub');
  scrub.value = String(R.i);
  const pct = words.length > 1 ? (R.i / (words.length - 1)) * 100 : 100;
  scrub.style.setProperty('--fill', pct + '%');
  $('#pct').textContent = `${Math.floor(pct)}%`;
  const chEnd = chapterStarts[ch + 1] ?? words.length;
  const leftInChapter = (chEnd - R.i) / settings.wpm;
  const leftInBook = (words.length - R.i) / settings.wpm;
  const tl = $('#time-left');
  tl.firstChild.textContent = `${fmtDuration(Math.round(leftInChapter))} left in chapter`;
  tl.lastChild.textContent = ` · ${fmtDuration(Math.round(leftInBook))} in book`;
  $('#wpm-num').textContent = settings.wpm;
}

// ── playback ──

function play() {
  if (!R.s || R.playing) return;
  if (R.i >= R.s.words.length - 1) R.i = 0;
  R.playing = true;
  document.body.classList.add('playing');
  $('#play').setAttribute('aria-label', 'Pause');
  $('#context').classList.remove('show');
  R.ramp = settings.ramp ? 5 : 0;
  R.due = performance.now();
  renderWord();
  schedule();
  requestWakeLock();
}

function pause() {
  if (!R.playing) return;
  R.playing = false;
  clearTimeout(R.timer);
  document.body.classList.remove('playing');
  $('#play').setAttribute('aria-label', 'Play');
  releaseWakeLock();
  saveProgress();
  updateChrome();
  showContext();
}

const toggle = () => { haptic(); return R.playing ? pause() : play(); };

function schedule() {
  const word = R.s.words[R.i];
  let d = delayFor(word, settings, R.paraSet.has(R.i + 1));
  if (R.ramp > 0) { d *= 1 + R.ramp * 0.12; R.ramp--; }
  R.due += d;
  R.timer = setTimeout(tick, Math.max(0, R.due - performance.now()));
}

function tick() {
  if (!R.playing) return;
  if (R.i >= R.s.words.length - 1) {
    pause();
    toast('You finished the book.');
    return;
  }
  // If the tab was throttled and we fell far behind, don't sprint to catch up.
  if (performance.now() - R.due > 1000) R.due = performance.now();
  R.i++;
  renderWord();
  updateChrome();
  if (performance.now() - R.lastSave > 5000) saveProgress();
  schedule();
}

function seek(i, { keepPlaying = true } = {}) {
  if (!R.s) return;
  R.i = clamp(i, 0, R.s.words.length - 1);
  renderWord();
  updateChrome();
  if (R.playing && keepPlaying) {
    clearTimeout(R.timer);
    R.ramp = settings.ramp ? 3 : 0;
    R.due = performance.now();
    schedule();
  } else {
    showContext();
  }
  saveProgressSoon();
}

function sentenceStart(i) {
  const { words } = R.s;
  for (let k = i; k > 0 && i - k < 400; k--) {
    if (R.paraSet.has(k) || isSentenceEnd(words[k - 1])) return k;
  }
  return Math.max(0, i - 400 < 0 ? 0 : i);
}
function prevSentence() {
  const start = sentenceStart(R.i);
  seek(R.i - start <= 1 && start > 0 ? sentenceStart(start - 1) : start);
}
function nextSentence() {
  const { words } = R.s;
  for (let k = R.i; k < words.length - 1 && k - R.i < 400; k++) {
    if (isSentenceEnd(words[k]) || R.paraSet.has(k + 1)) { seek(k + 1); return; }
  }
}

function saveProgress() {
  if (!R.book) return;
  R.lastSave = performance.now();
  R.book.position = R.i;
  db.updateBook(R.book.id, { position: R.i, lastReadAt: Date.now() }).catch(console.error);
}
let saveSoonTimer;
function saveProgressSoon() { clearTimeout(saveSoonTimer); saveSoonTimer = setTimeout(saveProgress, 600); }

async function requestWakeLock() {
  if (screenPlugin) { screenPlugin.keepAwake({ enabled: true }).catch(() => {}); return; }
  try { R.wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* not supported or denied */ }
}
function releaseWakeLock() {
  screenPlugin?.keepAwake({ enabled: false }).catch(() => {});
  R.wakeLock?.release?.().catch(() => {}); R.wakeLock = null;
}

// ── context view (shown when paused) ──

function showContext() {
  const box = $('#context');
  if (!R.s || R.playing || !settings.context) { box.classList.remove('show'); return; }
  const { words, paraStarts } = R.s;
  const pIdx = floorIndex(paraStarts, R.i);
  const from = paraStarts[Math.max(0, pIdx - 1)] ?? 0;
  const to = paraStarts[pIdx + 2] ?? words.length;
  const lo = Math.max(from, R.i - 250), hi = Math.min(to, R.i + 250);
  const frag = document.createDocumentFragment();
  let p = null;
  for (let k = lo; k < hi; k++) {
    if (!p || R.paraSet.has(k)) { p = document.createElement('p'); frag.append(p); }
    const span = document.createElement('span');
    span.textContent = words[k];
    span.dataset.i = k;
    if (k === R.i) span.className = 'cur';
    p.append(span, ' ');
  }
  const text = $('#context-text');
  text.replaceChildren(frag);
  box.classList.add('show');
  text.querySelector('.cur')?.scrollIntoView({ block: 'center', behavior: 'instant' });
}

$('#context-text').addEventListener('click', (e) => {
  const i = e.target?.dataset?.i;
  if (i !== undefined) seek(Number(i));
});

// ── chapters ──

function renderToc() {
  const { chapterStarts, chapterTitles, words } = R.s;
  const list = $('#toc-list');
  list.replaceChildren(...chapterTitles.map((t, k) => {
    const li = document.createElement('li');
    const b = document.createElement('button');
    const name = document.createElement('span'); name.textContent = t;
    const pct = document.createElement('small'); pct.textContent = Math.round((chapterStarts[k] / Math.max(1, words.length)) * 100) + '%';
    b.append(name, pct);
    b.addEventListener('click', () => { haptic(); closeSheets(); seek(chapterStarts[k]); });
    li.append(b);
    return li;
  }));
}

// ───────────────────────── Sheets & settings UI ─────────────────────────

// Sheets use CSS transitions (interruptible) with the iOS sheet curve; closing is a little faster
// than opening. On phones the handle tracks the finger 1:1 and a flick or a long pull dismisses.
let openSheetEl = null;
const scrimEl = $('#scrim');

function openSheet(id) {
  pause();
  const sheet = $(id);
  if (openSheetEl === sheet) return;
  if (openSheetEl) closeSheets(true);
  openSheetEl = sheet;
  for (const el of [sheet, scrimEl]) {
    el.classList.remove('closing');
    el.style.transform = ''; el.style.opacity = ''; el.style.transition = '';
    el.hidden = false;
  }
  sheet.getBoundingClientRect(); // commit the off-screen start so the transition runs
  sheet.classList.add('open');
  scrimEl.classList.add('open');
  if (id === '#toc-sheet') $('#toc-list .cur')?.scrollIntoView({ block: 'center' });
}

function closeSheets(instant = false) {
  const sheet = openSheetEl;
  openSheetEl = null;
  if (!sheet) { scrimEl.hidden = true; return; }
  const finish = () => {
    if (openSheetEl === sheet) return; // reopened meanwhile
    sheet.hidden = true;
    sheet.classList.remove('closing');
    if (!openSheetEl) { scrimEl.hidden = true; scrimEl.classList.remove('closing'); }
  };
  sheet.classList.remove('open', 'dragging');
  scrimEl.classList.remove('open');
  sheet.classList.add('closing');
  scrimEl.classList.add('closing');
  sheet.style.transform = ''; scrimEl.style.opacity = ''; scrimEl.style.transition = '';
  if (instant) finish(); else setTimeout(finish, 320);
}
const sheetOpen = () => !!openSheetEl;

function enableSheetDrag(sheet) {
  let drag = null;
  const phoneLayout = () => !matchMedia('(min-width: 760px)').matches;
  for (const handle of sheet.querySelectorAll('.grabber, .sheet-head')) {
    handle.addEventListener('pointerdown', (e) => {
      // ignore a second finger, and presses that belong to buttons in the header
      if (drag || !phoneLayout() || e.target.closest('button')) return;
      drag = { id: e.pointerId, y0: e.clientY, t0: performance.now(), h: sheet.offsetHeight, dy: 0 };
      handle.setPointerCapture(e.pointerId);
      sheet.classList.add('dragging');
      scrimEl.style.transition = 'none';
    });
    handle.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      let dy = e.clientY - drag.y0;
      if (dy < 0) dy = -Math.sqrt(-dy) * 2.5; // friction past the top instead of a hard stop
      drag.dy = dy;
      sheet.style.transform = `translateY(${dy}px)`; // write transform on the element itself
      scrimEl.style.opacity = String(1 - Math.max(0, dy) / drag.h); // scrim follows the same source
    });
    const end = (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const { dy, t0, h } = drag;
      drag = null;
      const velocity = Math.abs(dy) / Math.max(1, performance.now() - t0);
      sheet.classList.remove('dragging');
      if (dy > 8 && (dy > h * 0.4 || velocity > 0.11)) { haptic(); closeSheets(); return; }
      // snap back quickly
      sheet.classList.add('closing'); scrimEl.style.transition = '';
      sheet.style.transform = ''; scrimEl.style.opacity = '';
      setTimeout(() => sheet.classList.remove('closing'), 320);
    };
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  }
}
document.querySelectorAll('.sheet').forEach(enableSheetDrag);

function bindSettings() {
  const range = (id, key, fmt) => {
    const el = $(id), out = $(id.replace('#s-', '#o-'));
    const show = () => { if (out) out.textContent = fmt(settings[key]); el.style.setProperty('--fill', ((settings[key] - el.min) / (el.max - el.min)) * 100 + '%'); };
    el.value = settings[key];
    show();
    el.addEventListener('input', () => { settings[key] = Number(el.value); show(); onSettingsChange(key); });
  };
  const toggleEl = (id, key) => {
    const el = $(id);
    el.checked = settings[key];
    el.addEventListener('change', () => { settings[key] = el.checked; onSettingsChange(key); });
  };
  const seg = (id, key) => {
    const el = $(id);
    const sync = () => el.querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.v === settings[key])));
    sync();
    el.addEventListener('click', (e) => {
      const v = e.target.closest('button')?.dataset.v;
      if (v) { settings[key] = v; sync(); onSettingsChange(key); }
    });
  };
  range('#s-wpm', 'wpm', (v) => `${v} wpm`);
  range('#s-sentence', 'sentencePause', (v) => `+${v.toFixed(1)}×`);
  range('#s-para', 'paraPause', (v) => `+${v.toFixed(1)}×`);
  range('#s-size', 'size', (v) => `${Math.round(v * 100)}%`);
  toggleEl('#s-adaptive', 'adaptive');
  toggleEl('#s-ramp', 'ramp');
  toggleEl('#s-orp', 'orp');
  toggleEl('#s-context', 'context');
  seg('#s-theme', 'theme');
  seg('#s-font', 'font');
}

function onSettingsChange(key) {
  saveSettings();
  if (['theme', 'font', 'orp', 'size'].includes(key)) { applyLook(); if (R.s) renderWord(); }
  if (key === 'wpm' && R.s) updateChrome();
  if (key === 'context' && R.s) showContext();
}

function setWpm(v) {
  settings.wpm = clamp(Math.round(v / 10) * 10, 100, 1000);
  const el = $('#s-wpm');
  el.value = settings.wpm;
  el.dispatchEvent(new Event('input'));
}

// ───────────────────────── Events ─────────────────────────

$('#file-input').addEventListener('change', (e) => {
  const files = e.target.files;
  if (files?.length) importFiles(files);
  e.target.value = '';
});

$('#stage').addEventListener('click', toggle);
$('#play').addEventListener('click', toggle);
$('#prev-sentence').addEventListener('click', prevSentence);
$('#next-sentence').addEventListener('click', nextSentence);
$('#wpm-down').addEventListener('click', () => setWpm(settings.wpm - 25));
$('#wpm-up').addEventListener('click', () => setWpm(settings.wpm + 25));
$('#wpm-val').addEventListener('click', () => openSheet('#settings-sheet'));
$('#rd-back').addEventListener('click', showLibrary);
$('#rd-toc-btn').addEventListener('click', () => openSheet('#toc-sheet'));
$('#rd-settings-btn').addEventListener('click', () => openSheet('#settings-sheet'));
scrimEl.addEventListener('click', () => closeSheets());
document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => closeSheets()));

const scrub = $('#scrub');
scrub.addEventListener('input', () => seek(Number(scrub.value)));

document.addEventListener('keydown', (e) => {
  if (introRunning() && !e.metaKey && !e.ctrlKey) { e.preventDefault(); finishIntro(); return; }
  if (e.target.matches?.('input[type="text"], textarea')) return;
  if (e.key === 'Escape') { if (sheetOpen()) closeSheets(); else if (R.s) showLibrary(); return; }
  if (!R.s || sheetOpen() || e.metaKey || e.ctrlKey || e.altKey) return;
  const handled = {
    ' ': toggle, Enter: toggle, k: toggle,
    ArrowLeft: () => (e.shiftKey ? prevSentence() : seek(R.i - 1, { keepPlaying: true })),
    ArrowRight: () => (e.shiftKey ? nextSentence() : seek(R.i + 1, { keepPlaying: true })),
    ArrowUp: () => setWpm(settings.wpm + 25),
    ArrowDown: () => setWpm(settings.wpm - 25),
    '[': prevSentence, ']': nextSentence,
  }[e.key];
  if (handled) {
    // let range sliders and buttons keep their own keyboard behaviour
    if (e.target.matches?.('input[type="range"]') && e.key.startsWith('Arrow')) return;
    if (e.target.matches?.('button') && (e.key === ' ' || e.key === 'Enter') && e.target.id !== 'stage') return;
    e.preventDefault();
    handled();
  }
});

addEventListener('popstate', () => {
  if (sheetOpen()) { closeSheets(); if (R.s) history.pushState({ read: R.book.id }, ''); return; }
  if (!history.state?.read && R.s) closeReader();
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) { pause(); saveProgress(); finishIntro(); }
});
addEventListener('pagehide', saveProgress);
addEventListener('resize', () => { if (R.s) renderWord(); });

// drag & drop anywhere
let dragDepth = 0;
const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
addEventListener('dragenter', (e) => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth++; $('#drop-overlay').hidden = false; });
addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) $('#drop-overlay').hidden = true; });
addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
addEventListener('drop', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth = 0; $('#drop-overlay').hidden = true;
  if (R.s) closeReader();
  importFiles(e.dataTransfer.files);
});

// ───────────────────────── Install & OS integration ─────────────────────────

let installPrompt = null;
addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installPrompt = e;
  $('#install-btn').hidden = false;
});
$('#install-btn').addEventListener('click', async () => {
  if (!installPrompt) return;
  installPrompt.prompt();
  await installPrompt.userChoice.catch(() => {});
  installPrompt = null;
  $('#install-btn').hidden = true;
});
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
if (!standalone && !embedded && !native && /iPhone|iPad|iPod/.test(navigator.userAgent + (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.platform) ? 'iPad' : ''))) {
  const hint = $('#install-hint');
  hint.textContent = 'To install on iPhone or iPad: tap Share, then “Add to Home Screen”.';
  hint.hidden = false;
}

// Desktop "Open with Wordstream" for .epub files (installed app, Chromium)
if ('launchQueue' in window) {
  window.launchQueue.setConsumer(async (params) => {
    if (!params.files?.length) return;
    const files = await Promise.all(params.files.map((h) => h.getFile()));
    importFiles(files);
  });
}

// Android "Share to Wordstream": the service worker stashes the file, we pick it up here.
async function importShared() {
  if (!new URLSearchParams(location.search).has('shared') || !('caches' in window)) return;
  history.replaceState(null, '', location.pathname);
  const cache = await caches.open('ws-share-inbox');
  const keys = await cache.keys();
  const files = [];
  for (const req of keys) {
    const res = await cache.match(req);
    const name = decodeURIComponent(res.headers.get('x-filename') || 'shared.epub');
    files.push(new File([await res.blob()], name, { type: 'application/epub+zip' }));
    await cache.delete(req);
  }
  if (files.length) importFiles(files);
  else toast("The shared file didn't arrive. Try adding it with “Add EPUB”.");
}

if (!native && 'serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('Service worker not registered', e));
}

// ───────────────────────── Helpers & boot ─────────────────────────

function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
function hash(s) { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h); }
function newId() {
  return globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}
function fmtDuration(mins) {
  if (mins < 1) return '<1 min';
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60), m = mins % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

bindSettings();
initDemo();

// Landing intro: skip with the button, a tap anywhere on it, or any key.
$('#intro-skip').addEventListener('click', (e) => { e.stopPropagation(); finishIntro(); });
$('#hero').addEventListener('click', () => { if (introRunning()) finishIntro(); });
$('#replay-intro').addEventListener('click', () => playIntro());
$('#scroll-cue').addEventListener('click', (e) => { e.stopPropagation(); $('#how').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' }); });

// iOS: "Open in Wordstream" / "Copy to Wordstream" from Files, Mail, Safari downloads or the share sheet.
// iOS copies the book into the app's Inbox folder and hands us its file:// URL.
nativeApp?.addListener('appUrlOpen', async ({ url }) => {
  if (!/^file:/i.test(url) || !/\.epub$/i.test(url.split('?')[0])) return;
  try {
    const res = await fetch(capacitor.Capacitor.convertFileSrc(url));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const name = decodeURIComponent(url.split('/').pop());
    const file = new File([await res.blob()], name, { type: 'application/epub+zip' });
    if (R.s) closeReader();
    importFiles([file]);
  } catch (err) {
    console.error(err);
    toast("Couldn't open that book. Try “Add EPUB” instead.");
  }
});

(async function boot() {
  try {
    const empty = (await db.listBooks()).length === 0;
    await renderLibrary({ enter: true });
    const sharing = new URLSearchParams(location.search).has('shared');
    if (empty) (introSeen() || sharing ? showLandingStill() : playIntro());
  } catch (err) {
    console.error(err);
    setStatus("Your browser blocked on-device storage (private browsing can do this), so books can't be saved.");
  }
  await importShared();
})();

// for tests
window.__ws = { R, settings };
