// The landing page's opening: a short message played at 240 wpm in the reader's own style,
// ending on the app's name, after which the rails part and the page appears around the title.
// Also runs the small looping speed demo further down the landing page.
import { buildStream, delayFor, splitAtPivot } from './stream.js';

const MESSAGE = "Hey. You're reading this one word at a time. Your eyes haven't moved once. " +
  'You definitely can read this, huh? That was 240 words a minute. Welcome to';
const TITLE = 'Wordstream';
const PACE = { wpm: 240, adaptive: true, sentencePause: 1.3, paraPause: 1.3 };
const SEEN_KEY = 'ws.introSeen';

const DEMO = 'Pick a speed and watch the words come. Most people settle somewhere between three and four hundred words a minute, ' +
  'and with a little practice you can push past that. Pausing in the app shows the whole paragraph, so you never lose your place.';

const body = document.body;
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');

/** Puts a word into a .w-left/.w-pivot/.w-right trio and shrinks it if it would spill off the line. */
export function showWord(el, word) {
  const [left, pivot, right] = el.children;
  const [l, p, r] = splitAtPivot(word);
  left.textContent = l; pivot.textContent = p; right.textContent = r;
  el.style.setProperty('--fit', 1);
  const avail = (el.clientWidth - pivot.offsetWidth) / 2 - 8;
  const need = Math.max(left.scrollWidth, right.scrollWidth);
  if (need > avail && avail > 0) el.style.setProperty('--fit', Math.max(0.45, avail / need).toFixed(3));
}

// ───────── Intro ─────────

const I = { timer: 0, running: false, onReveal: null };

export function introSeen() {
  try { return localStorage.getItem(SEEN_KEY) === '1'; } catch { return false; }
}

/** Plays the intro over the landing page. Calls onReveal once the landing is showing. */
export function playIntro({ onReveal } = {}) {
  stopIntro();
  const line = document.getElementById('hero-line');
  const word = document.getElementById('hero-title');
  const { words } = buildStream([{ title: '', paragraphs: [MESSAGE] }]);
  words.push(TITLE);

  I.running = true;
  I.onReveal = onReveal || null;
  body.classList.add('intro');
  line.classList.remove('drawn');
  showWord(word, '');
  window.scrollTo(0, 0);

  // Rails draw in from the centre, then the first word arrives.
  requestAnimationFrame(() => requestAnimationFrame(() => line.classList.add('drawn')));

  let i = 0;
  let due = performance.now() + 1100;
  const step = () => {
    if (!I.running) return;
    showWord(word, words[i]);
    if (i === words.length - 1) {
      // Hold the name for a beat, then open the page around it.
      I.timer = setTimeout(reveal, 1200);
      return;
    }
    due += delayFor(words[i], PACE, false);
    i++;
    I.timer = setTimeout(step, Math.max(0, due - performance.now()));
  };
  I.timer = setTimeout(step, Math.max(0, due - performance.now()));
}

/** Ends the intro immediately and shows the landing (skip, import, or leaving the page). */
export function finishIntro() {
  if (!I.running) return;
  reveal();
}

function stopIntro() {
  clearTimeout(I.timer);
  I.running = false;
}

function reveal() {
  stopIntro();
  showWord(document.getElementById('hero-title'), TITLE);
  document.getElementById('hero-line').classList.add('drawn');
  body.classList.remove('intro');
  try { localStorage.setItem(SEEN_KEY, '1'); } catch { /* private mode */ }
  const cb = I.onReveal; I.onReveal = null;
  cb?.();
}

/** Landing without the intro (returning visitors). */
export function showLandingStill() {
  stopIntro();
  body.classList.remove('intro');
  document.getElementById('hero-line').classList.add('drawn');
  showWord(document.getElementById('hero-title'), TITLE);
}

export const introRunning = () => I.running;

// ───────── Speed demo ─────────

const D = { timer: 0, wpm: 240, visible: false, active: false, i: 0, words: buildStream([{ title: '', paragraphs: [DEMO] }]).words };

function demoStep() {
  const el = document.getElementById('demo-word');
  showWord(el, D.words[D.i]);
  const last = D.i === D.words.length - 1;
  const d = delayFor(D.words[D.i], { ...PACE, wpm: D.wpm }, last) + (last ? 900 : 0);
  D.i = last ? 0 : D.i + 1;
  D.timer = setTimeout(demoStep, d);
}

function updateDemo() {
  const shouldRun = D.active && D.visible && !document.hidden && !I.running;
  if (shouldRun && !D.timer) demoStep();
  if (!shouldRun && D.timer) { clearTimeout(D.timer); D.timer = 0; }
}

/** Starts or stops the demo depending on whether the landing is on screen. */
export function setDemoActive(active) {
  D.active = active;
  updateDemo();
}

export function initDemo() {
  const el = document.getElementById('demo-word');
  showWord(el, D.words[0]);
  new IntersectionObserver((entries) => {
    D.visible = entries.some((e) => e.isIntersecting);
    updateDemo();
  }).observe(el);
  document.addEventListener('visibilitychange', updateDemo);
  document.getElementById('demo-speeds').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-wpm]');
    if (!b) return;
    D.wpm = Number(b.dataset.wpm);
    for (const x of e.currentTarget.querySelectorAll('button')) x.setAttribute('aria-checked', String(x === b));
  });
  // Re-check after the intro ends (it holds the demo back while it plays).
  new MutationObserver(updateDemo).observe(body, { attributes: true, attributeFilter: ['class'] });
}

