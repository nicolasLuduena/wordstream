// Turns chapters into one flat word stream, and decides how long each word stays on screen.

const MAX_CHUNK = 14; // longer words are split into hyphenated pieces so they fit on a phone

/**
 * @param {{title:string, paragraphs:string[]}[]} chapters
 * @returns {{ words: string[], paraStarts: number[], chapterStarts: number[], chapterTitles: string[] }}
 */
export function buildStream(chapters) {
  const words = [];
  const paraStarts = [];
  const chapterStarts = [];
  const chapterTitles = [];
  for (const ch of chapters) {
    chapterStarts.push(words.length);
    chapterTitles.push(ch.title);
    for (const para of ch.paragraphs) {
      const start = words.length;
      for (const raw of para.split(/\s+/)) {
        if (!raw) continue;
        for (const piece of splitToken(raw)) words.push(piece);
      }
      if (words.length > start) paraStarts.push(start);
    }
  }
  return { words, paraStarts, chapterStarts, chapterTitles };
}

/** Split "one—two" at dashes and break very long words into readable chunks. */
export function splitToken(tok) {
  const parts = tok.split(/(?<=[—–])(?=\S)|(?<=\S)(?=[—–])/u).filter(Boolean);
  const out = [];
  let prefix = '';
  for (let p of parts) {
    // keep a lone dash attached to the previous word (or the next one, at the start)
    if (/^[—–]+$/.test(p)) {
      if (out.length) out[out.length - 1] += p; else prefix += p;
      continue;
    }
    if (prefix) { p = prefix + p; prefix = ''; }
    if (p.length <= MAX_CHUNK + 3) { out.push(p); continue; }
    // prefer existing hyphens
    if (p.includes('-')) {
      const segs = p.split(/(?<=-)/);
      let cur = '';
      for (const s of segs) {
        if (cur && (cur + s).length > MAX_CHUNK) { out.push(cur); cur = s; } else cur += s;
      }
      if (cur) out.push(cur);
      continue;
    }
    const size = Math.ceil(p.length / Math.ceil(p.length / MAX_CHUNK));
    for (let i = 0; i < p.length; i += size) {
      const chunk = p.slice(i, i + size);
      out.push(i + size < p.length ? chunk + '-' : chunk);
    }
  }
  if (prefix) out.push(prefix);
  return out;
}

const SENTENCE_END = /[.!?…‽][)"'”’»\]]*$/u;
const CLAUSE_END = /[,;:—–][)"'”’»\]]*$/u;
const ABBREV = /^(mr|mrs|ms|dr|st|jr|sr|vs|etc|e\.g|i\.e|no|vol|fig|p|pp|ch|mt|ft|approx|prof|gen|col|capt|lt|sgt|inc|ltd|co)\.$/i;

export function isSentenceEnd(word) {
  return SENTENCE_END.test(word) && !ABBREV.test(word.replace(/^[("'“‘«[]+/, '')) && !/^[A-Z]\.$/.test(word);
}

/**
 * Milliseconds to show a word.
 * @param {string} word
 * @param {{wpm:number, adaptive:boolean, sentencePause:number, paraPause:number}} s
 * @param {boolean} paraEnd  word is the last one of its paragraph
 */
export function delayFor(word, s, paraEnd = false) {
  const base = 60000 / s.wpm;
  let m = 1;
  if (s.adaptive) {
    const len = word.replace(/[^\p{L}\p{N}]/gu, '').length;
    if (len > 7) m += Math.min(0.8, (len - 7) * 0.08);
    else if (len <= 3) m -= 0.1;
    if (/\d/.test(word)) m += 0.3;
  }
  if (paraEnd) m += s.paraPause;
  else if (isSentenceEnd(word)) m += s.sentencePause;
  else if (CLAUSE_END.test(word)) m += s.sentencePause * 0.45;
  return base * Math.max(0.6, m);
}

/** Index of the "optimal recognition point": the letter the eye should land on. */
export function pivotIndex(word) {
  const lead = word.match(/^[^\p{L}\p{N}]*/u)[0].length;
  const core = word.slice(lead).replace(/[^\p{L}\p{N}]+$/u, '');
  const n = [...core].length;
  let p;
  if (n <= 1) p = 0;
  else if (n <= 5) p = 1;
  else if (n <= 9) p = 2;
  else if (n <= 13) p = 3;
  else p = 4;
  // convert code-point position to string index (handles emoji/astral chars)
  const chars = [...word];
  return Math.min(chars.length - 1, Math.max(0, [...word.slice(0, lead)].length + p));
}

export function splitAtPivot(word) {
  const chars = [...word];
  const i = pivotIndex(word);
  return [chars.slice(0, i).join(''), chars[i] || '', chars.slice(i + 1).join('')];
}

/** Largest i such that arr[i] <= x (arr sorted ascending). Returns -1 if none. */
export function floorIndex(arr, x) {
  let lo = 0, hi = arr.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] <= x) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}
