// EPUB → { title, author, cover (Blob|null), chapters: [{ title, paragraphs: [string] }] }
// Works with EPUB 2 and 3. Uses JSZip (loaded as a global) and the browser's DOMParser.

const BLOCK_TAGS = new Set([
  'p', 'div', 'section', 'article', 'header', 'footer', 'main', 'blockquote',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'ul', 'ol', 'dl', 'dt', 'dd',
  'pre', 'figure', 'figcaption', 'table', 'tr', 'td', 'th', 'caption', 'hr', 'br', 'tbody', 'thead',
]);
const SKIP_TAGS = new Set(['script', 'style', 'head', 'title', 'svg', 'math', 'img', 'video', 'audio', 'object', 'iframe', 'noscript', 'rt', 'rp']);
const NOTE_TYPES = /\b(footnote|endnote|rearnote|note|noteref|pagebreak)\b/;
const EPUB_NS = 'http://www.idpf.org/2007/ops';
const DC_NS = 'http://purl.org/dc/elements/1.1/';

export class EpubError extends Error {}

export async function parseEpub(data) {
  const JSZip = globalThis.JSZip;
  if (!JSZip) throw new EpubError('The ZIP reader failed to load. Reload the page and try again.');

  let zip;
  try { zip = await JSZip.loadAsync(data); }
  catch { throw new EpubError("This file isn't a valid EPUB (it couldn't be unzipped)."); }

  // Case-insensitive lookup, since some EPUBs disagree with themselves about case.
  const lower = new Map();
  zip.forEach((path, entry) => { if (!entry.dir) lower.set(path.toLowerCase(), entry); });
  const getEntry = (path) => zip.file(path) || lower.get(path.toLowerCase()) || null;
  const readText = async (path) => { const e = getEntry(path); return e ? e.async('string') : null; };

  // 1. container.xml → package document (OPF)
  const containerXml = await readText('META-INF/container.xml');
  let opfPath = null;
  if (containerXml) {
    const rf = parseXml(containerXml).getElementsByTagName('rootfile')[0];
    opfPath = rf && rf.getAttribute('full-path');
  }
  if (!opfPath || !getEntry(opfPath)) {
    opfPath = [...lower.keys()].find((p) => p.endsWith('.opf')) ?? null;
    if (opfPath) opfPath = getEntryName(lower.get(opfPath));
  }
  if (!opfPath) throw new EpubError("This EPUB is missing its table of contents file (.opf), so it can't be read.");
  const opf = parseXml(await readText(opfPath));

  // 2. Metadata
  const title = firstText(opf, DC_NS, 'title') || 'Untitled';
  const author = allText(opf, DC_NS, 'creator').join(', ');

  // 3. Manifest + spine
  const manifest = new Map();
  for (const item of opf.getElementsByTagName('item')) {
    manifest.set(item.getAttribute('id'), {
      href: resolvePath(opfPath, item.getAttribute('href') || ''),
      type: (item.getAttribute('media-type') || '').toLowerCase(),
      props: item.getAttribute('properties') || '',
    });
  }
  const spineEl = opf.getElementsByTagName('spine')[0];
  const spine = [];
  if (spineEl) {
    for (const ref of spineEl.getElementsByTagName('itemref')) {
      if ((ref.getAttribute('linear') || '').toLowerCase() === 'no') continue;
      const item = manifest.get(ref.getAttribute('idref'));
      if (item && /html|xml/.test(item.type)) spine.push(item.href);
    }
  }
  if (!spine.length) throw new EpubError('This EPUB has no readable chapters.');

  // 4. Table of contents titles (EPUB 3 nav, falling back to EPUB 2 NCX)
  const tocTitles = new Map();
  try {
    const nav = [...manifest.values()].find((m) => /\bnav\b/.test(m.props));
    if (nav) await readNavToc(nav.href, readText, tocTitles);
    if (!tocTitles.size) {
      const ncxId = spineEl && spineEl.getAttribute('toc');
      const ncx = (ncxId && manifest.get(ncxId)) || [...manifest.values()].find((m) => m.type === 'application/x-dtbncx+xml');
      if (ncx) await readNcxToc(ncx.href, readText, tocTitles);
    }
  } catch { /* a broken TOC shouldn't stop the book from opening */ }

  // 5. Cover image
  let cover = null;
  try {
    let coverItem = [...manifest.values()].find((m) => /\bcover-image\b/.test(m.props));
    if (!coverItem) {
      const meta = [...opf.getElementsByTagName('meta')].find((m) => m.getAttribute('name') === 'cover');
      if (meta) coverItem = manifest.get(meta.getAttribute('content'));
    }
    if (coverItem && coverItem.type.startsWith('image/')) {
      const e = getEntry(coverItem.href);
      if (e) {
        const bytes = await e.async('uint8array');
        if (bytes.length < 5_000_000) cover = new Blob([bytes], { type: coverItem.type });
      }
    }
  } catch { /* no cover is fine */ }

  // 6. Chapter text
  const chapters = [];
  for (let i = 0; i < spine.length; i++) {
    const href = spine[i];
    const src = await readText(href);
    if (!src) continue;
    const doc = parseHtml(src);
    const { paragraphs, heading } = extractParagraphs(doc);
    const words = paragraphs.reduce((n, p) => n + countWords(p), 0);
    if (!words) continue;
    chapters.push({
      title: tocTitles.get(href) || heading || `Section ${chapters.length + 1}`,
      paragraphs,
    });
  }
  if (!chapters.length) throw new EpubError('No text was found in this EPUB. It may contain only images (for example a comic or a scanned book).');

  return { title: clean(title), author: clean(author), cover, chapters };
}

// ───────── TOC readers ─────────

async function readNavToc(href, readText, out) {
  const src = await readText(href);
  if (!src) return;
  const doc = parseHtml(src);
  const navs = [...doc.getElementsByTagName('nav')];
  const toc = navs.find((n) => (n.getAttributeNS(EPUB_NS, 'type') || n.getAttribute('epub:type') || '').includes('toc')) || navs[0];
  if (!toc) return;
  for (const a of toc.getElementsByTagName('a')) {
    const target = a.getAttribute('href');
    const text = clean(a.textContent);
    if (!target || !text) continue;
    const path = resolvePath(href, target);
    if (!out.has(path)) out.set(path, text);
  }
}

async function readNcxToc(href, readText, out) {
  const src = await readText(href);
  if (!src) return;
  const doc = parseXml(src);
  for (const np of doc.getElementsByTagName('navPoint')) {
    const label = np.getElementsByTagName('text')[0];
    const content = np.getElementsByTagName('content')[0];
    const target = content && content.getAttribute('src');
    const text = clean(label ? label.textContent : '');
    if (!target || !text) continue;
    const path = resolvePath(href, target);
    if (!out.has(path)) out.set(path, text);
  }
}

// ───────── Text extraction ─────────

export function extractParagraphs(doc) {
  const body = doc.getElementsByTagName('body')[0] || doc.documentElement;
  const paragraphs = [];
  let buf = '';
  let heading = '';
  const flush = () => {
    const t = clean(buf);
    if (t) paragraphs.push(t);
    buf = '';
  };
  const walk = (node) => {
    for (let n = node.firstChild; n; n = n.nextSibling) {
      if (n.nodeType === 3 || n.nodeType === 4) { buf += n.nodeValue; continue; }
      if (n.nodeType !== 1) continue;
      const tag = (n.localName || n.nodeName).toLowerCase();
      if (SKIP_TAGS.has(tag)) continue;
      const epubType = n.getAttributeNS?.(EPUB_NS, 'type') || n.getAttribute('epub:type') || '';
      const role = n.getAttribute('role') || '';
      if (NOTE_TYPES.test(epubType) || /doc-(noteref|footnote|endnote|pagebreak)/.test(role)) continue;
      if (n.getAttribute('aria-hidden') === 'true' || n.hasAttribute('hidden')) continue;
      // Superscript footnote markers like "word¹" or "word[12]" would otherwise flash a number.
      if (tag === 'sup' && /^[\s\d*†‡§¶,\[\]]+$/.test(n.textContent || '')) continue;
      if (tag === 'a' && /^\s*\[?\d{1,3}\]?\s*$/.test(n.textContent || '') && /#/.test(n.getAttribute('href') || '')) continue;

      const block = BLOCK_TAGS.has(tag);
      if (block) flush();
      if (tag === 'br' || tag === 'hr') continue;
      const before = paragraphs.length;
      walk(n);
      if (block) flush();
      if (!heading && /^h[1-3]$/.test(tag) && paragraphs.length > before) {
        heading = paragraphs[paragraphs.length - 1].slice(0, 120);
      }
    }
  };
  walk(body);
  flush();
  return { paragraphs, heading };
}

// ───────── Helpers ─────────

function parseXml(src) {
  return new DOMParser().parseFromString(stripBom(src), 'application/xml');
}

function parseHtml(src) {
  src = stripBom(src);
  let doc = new DOMParser().parseFromString(src, 'application/xhtml+xml');
  if (doc.getElementsByTagName('parsererror').length) {
    doc = new DOMParser().parseFromString(src, 'text/html');
  }
  return doc;
}

function stripBom(s) { return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s; }

function firstText(doc, ns, name) {
  const el = doc.getElementsByTagNameNS(ns, name)[0] || doc.getElementsByTagName('dc:' + name)[0];
  return el ? el.textContent : '';
}
function allText(doc, ns, name) {
  let els = [...doc.getElementsByTagNameNS(ns, name)];
  if (!els.length) els = [...doc.getElementsByTagName('dc:' + name)];
  return els.map((e) => clean(e.textContent)).filter(Boolean);
}

function getEntryName(entry) { return entry ? entry.name : null; }

export function resolvePath(base, rel) {
  rel = rel.split('#')[0];
  try { rel = decodeURIComponent(rel); } catch { /* keep as is */ }
  if (/^[a-z]+:/i.test(rel)) return rel;
  const dir = base.includes('/') ? base.slice(0, base.lastIndexOf('/') + 1) : '';
  const out = [];
  for (const part of (rel.startsWith('/') ? rel.slice(1) : dir + rel).split('/')) {
    if (part === '..') out.pop();
    else if (part && part !== '.') out.push(part);
  }
  return out.join('/');
}

function clean(s) {
  return (s || '').replace(/[­​‌‍﻿]/g, '').replace(/\s+/g, ' ').trim();
}

function countWords(s) { return s ? s.split(' ').length : 0; }
