"""End-to-end check in headless Chrome. Needs: pip install playwright (and a Chrome/Chromium).
Usage: python3 tests/e2e.py http://localhost:8080 FIXTURE_DIR SCREENSHOT_DIR"""
import sys, time
from pathlib import Path
from playwright.sync_api import sync_playwright

base, fixtures, shots = sys.argv[1], Path(sys.argv[2]), Path(sys.argv[3])
shots.mkdir(parents=True, exist_ok=True)
errors = []

def check(cond, msg):
    print(("PASS " if cond else "FAIL ") + msg)
    if not cond: errors.append(msg)

with sync_playwright() as p:
    browser = p.chromium.launch(channel="chrome")
    for name, viewport in [("phone", {"width": 390, "height": 844}), ("desktop", {"width": 1280, "height": 800})]:
        ctx = browser.new_context(viewport=viewport, has_touch=name == "phone", is_mobile=name == "phone")
        page = ctx.new_page()
        page.on("console", lambda m: m.type == "error" and errors.append(f"[{name}] console: {m.text}"))
        page.on("pageerror", lambda e: errors.append(f"[{name}] pageerror: {e}"))
        page.goto(base + "/")
        page.wait_for_selector("#empty-state:not([hidden])")
        page.screenshot(path=str(shots / f"{name}-empty.png"))

        # Import EPUB 3 → should open straight into the reader
        page.set_input_files("#file-input", str(fixtures / "keeper.epub"))
        page.wait_for_selector("#reader:not([hidden])", timeout=10000)
        check(page.inner_text("#rd-book-title") == "The Keeper of the Light", f"[{name}] book title")
        check(page.inner_text("#rd-chapter-title") == "The Stairs", f"[{name}] first chapter from nav TOC, cover page skipped")
        words = page.evaluate("window.__ws.R.s.words")
        check("1" not in words[:12] and "should not be read" not in " ".join(words), f"[{name}] footnote marker and note text skipped")
        check(page.inner_text(".w-pivot") != "", f"[{name}] pivot letter rendered")
        page.screenshot(path=str(shots / f"{name}-reader-paused.png"))

        # Play for a bit at high speed
        page.evaluate("window.__ws.settings.wpm = 900")
        page.click("#stage")
        time.sleep(2.0)
        check(page.evaluate("document.body.classList.contains('playing')"), f"[{name}] playing state")
        page.screenshot(path=str(shots / f"{name}-reader-playing.png"))
        page.click("#play")
        pos = page.evaluate("window.__ws.R.i")
        check(pos > 10, f"[{name}] advanced while playing (at word {pos})")
        check(page.is_visible("#context"), f"[{name}] paragraph context shown when paused")
        check(page.inner_text("#context .cur") == words[pos], f"[{name}] context highlights current word")

        # Overflow check: no horizontal scroll, long word fits
        page.evaluate("""() => { const R = window.__ws.R; R.s.words[R.i] = 'Incomprehensibilities'; }""")
        page.keyboard.press("ArrowRight"); page.keyboard.press("ArrowLeft")
        fits = page.evaluate("""() => { const w = document.querySelector('#word'); const r = w.querySelector('.w-right').getBoundingClientRect(); const l = w.querySelector('.w-left').getBoundingClientRect();
            const rr = document.querySelector('.w-right'); return rr.scrollWidth <= rr.clientWidth + 2 && document.documentElement.scrollWidth <= innerWidth; }""")
        check(fits, f"[{name}] long word fits without horizontal scroll")

        # Sentence navigation
        page.click("#next-sentence")
        i2 = page.evaluate("window.__ws.R.i")
        check(i2 > pos, f"[{name}] next sentence moves forward ({pos}→{i2})")
        page.click("#prev-sentence"); page.click("#prev-sentence")
        check(page.evaluate("window.__ws.R.i") < i2, f"[{name}] previous sentence moves back")

        # Chapters sheet
        page.click("#rd-toc-btn")
        page.wait_for_selector("#toc-sheet:not([hidden])")
        page.screenshot(path=str(shots / f"{name}-toc.png"))
        page.click("#toc-list li:nth-child(3) button")
        check(page.inner_text("#rd-chapter-title") == "The Ship", f"[{name}] jump to chapter 3")
        saved_pos = page.evaluate("window.__ws.R.i")

        # Settings sheet + theme
        page.click("#rd-settings-btn")
        page.click("#s-theme button[data-v='sepia']")
        check(page.evaluate("document.documentElement.dataset.theme") == "sepia", f"[{name}] theme switch")
        page.screenshot(path=str(shots / f"{name}-settings.png"))
        page.click("#s-theme button[data-v='dark']")
        page.keyboard.press("Escape")

        # Back to library, progress persisted
        time.sleep(0.8)
        page.click("#rd-back")
        page.wait_for_selector("#library:not([hidden])")
        check("%" in page.inner_text(".book-sub"), f"[{name}] library shows progress")

        # EPUB 2 import (NCX + sloppy HTML)
        page.set_input_files("#file-input", str(fixtures / "old-format.epub"))
        page.wait_for_selector("#reader:not([hidden])", timeout=10000)
        check(page.inner_text("#rd-chapter-title") == "Morning", f"[{name}] EPUB 2 NCX chapter title")
        page.click("#rd-back")
        page.wait_for_selector("#library:not([hidden])")
        page.screenshot(path=str(shots / f"{name}-library.png"))

        # Reload → resume where we left off
        page.reload()
        page.wait_for_selector(".book")
        page.click(".book:has-text('Keeper') .book-open")
        page.wait_for_selector("#reader:not([hidden])")
        check(page.evaluate("window.__ws.R.i") == saved_pos, f"[{name}] resumes at saved position after reload")

        # Duplicate import is detected
        page.click("#rd-back")
        page.set_input_files("#file-input", str(fixtures / "keeper.epub"))
        time.sleep(1)
        check(page.locator(".book").count() == 2, f"[{name}] duplicate import not added twice")

        # Offline: service worker serves the app
        page.wait_for_function("navigator.serviceWorker && navigator.serviceWorker.controller !== null", timeout=10000)
        ctx.set_offline(True)
        page.reload()
        page.wait_for_selector("#reader:not([hidden])", timeout=10000)
        check(page.locator(".book").count() == 2 and page.inner_text(".w-pivot") != "", f"[{name}] works offline after first visit (reopens the book from its link)")
        ctx.set_offline(False)
        ctx.close()
    browser.close()

print("\nERRORS:" if errors else "\nAll checks passed.")
for e in errors: print(" -", e)
sys.exit(1 if errors else 0)
