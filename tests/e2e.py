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
        android_ua = "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Mobile Safari/537.36"
        ctx = browser.new_context(viewport=viewport, has_touch=name == "phone", is_mobile=name == "phone",
                                  **({"user_agent": android_ua} if name == "phone" else {}))
        page = ctx.new_page()
        page.on("console", lambda m: m.type == "error" and errors.append(f"[{name}] console: {m.text}"))
        page.on("pageerror", lambda e: errors.append(f"[{name}] pageerror: {e}"))
        page.goto(base + "/")
        page.wait_for_selector("#empty-state:not([hidden])")
        # First visit: the intro plays in reading mode, then opens into the landing
        check(page.evaluate("document.body.classList.contains('intro')"), f"[{name}] intro starts on first visit")
        page.wait_for_timeout(2600)
        seen_words = set()
        for _ in range(6):
            seen_words.add(page.inner_text("#hero-title").replace("\n", ""))
            page.wait_for_timeout(230)
        page.screenshot(path=str(shots / f"{name}-intro.png"))
        check(len(seen_words) >= 3 and "Wordstream" not in seen_words, f"[{name}] intro shows words one at a time {sorted(seen_words)}")
        if name == "phone":
            t0 = time.time()
            page.wait_for_function("!document.body.classList.contains('intro')", timeout=30000)
            check(page.inner_text("#hero-title").replace("\n", "") == "Wordstream", f"[{name}] intro ends on the title ({time.time() - t0 + 4:.0f}s total)")
        else:
            page.click("#intro-skip")
            check(not page.evaluate("document.body.classList.contains('intro')"), f"[{name}] skip ends the intro")
        page.wait_for_timeout(900)
        check(page.is_visible(".hero-lede") and page.is_visible(".hero-cta label"), f"[{name}] landing content appears")
        page.screenshot(path=str(shots / f"{name}-landing.png"))
        d1 = page.inner_text("#demo-word"); page.locator(".demo").scroll_into_view_if_needed(); page.wait_for_timeout(1200)
        check(page.inner_text("#demo-word") != d1, f"[{name}] speed demo plays when in view")
        page.click("#demo-speeds button[data-wpm='600']")
        expect = "android" if name == "phone" else "computer"
        cur = page.evaluate("[...document.querySelectorAll('.device.is-current')].map(d => d.dataset.platform)")
        gh = page.locator(".gh-link")
        check(gh.is_visible() and gh.get_attribute("href") == "https://github.com/nicolasLuduena/wordstream", f"[{name}] GitHub link in the landing footer")
        page.locator(".lib-footer").scroll_into_view_if_needed(); page.wait_for_timeout(200)
        page.screenshot(path=str(shots / f"{name}-footer.png"))
        check(cur == [expect] and page.locator(".device").count() == 3, f"[{name}] install help covers 3 platforms, highlights {expect} ({cur})")
        page.locator("#devices").scroll_into_view_if_needed(); page.wait_for_timeout(300)
        page.screenshot(path=str(shots / f"{name}-devices.png"))
        page.screenshot(path=str(shots / f"{name}-demo.png"))
        page.reload(); page.wait_for_selector("#empty-state:not([hidden])")
        check(not page.evaluate("document.body.classList.contains('intro')"), f"[{name}] intro doesn't replay on later visits")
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
        for w in ([360, 390, 430] if name == "phone" else [1280]):
            page.set_viewport_size({"width": w, "height": viewport["height"]})
            clash = page.evaluate("""() => {
                const els = [...document.querySelectorAll('.controls button, .controls .wpm-val')].map(e => [e.id || e.className, e.getBoundingClientRect()]);
                const out = [];
                for (let i = 0; i < els.length; i++) for (let j = i + 1; j < els.length; j++) {
                    const [a, r] = els[i], [b, q] = els[j];
                    if (r.left < q.right - 1 && q.left < r.right - 1 && r.top < q.bottom - 1 && q.top < r.bottom - 1) out.push(a + ' x ' + b);
                }
                return out.concat(document.documentElement.scrollWidth > innerWidth ? ['page scrolls sideways'] : []);
            }""")
            check(not clash, f"[{name}] controls don't overlap at {w}px {clash}")
        page.set_viewport_size(viewport)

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
        check(page.evaluate("document.documentElement.dataset.skin") == "sepia", f"[{name}] theme switch")
        for v in ["midnight", "forest", "dusk", "paper"]:
            page.click(f"#s-theme button[data-v='{v}']")
            check(page.evaluate("document.documentElement.dataset.skin") == v and page.evaluate("getComputedStyle(document.body).backgroundColor") != "rgb(20, 17, 14)", f"[{name}] {v} theme applies")
        page.emulate_media(color_scheme="light")
        page.click("#s-theme button[data-v='auto']")
        light_ok = page.evaluate("document.documentElement.dataset.skin") == "light"
        page.emulate_media(color_scheme="dark")
        page.wait_for_timeout(50)
        check(light_ok and page.evaluate("document.documentElement.dataset.skin") == "dark", f"[{name}] auto follows the device light/dark setting")
        page.click("#s-theme button[data-v='midnight']")
        time.sleep(0.6)
        page.screenshot(path=str(shots / f"{name}-themes.png"))
        page.click("#s-theme button[data-v='sepia']")
        time.sleep(0.6)
        page.screenshot(path=str(shots / f"{name}-settings.png"))
        page.click("#s-theme button[data-v='dark']")
        if name == "phone":
            # drag the sheet handle down: a long pull dismisses it
            box = page.locator("#settings-sheet .grabber").bounding_box()
            x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
            page.mouse.move(x, y); page.mouse.down()
            for k in range(1, 11): page.mouse.move(x, y + 45 * k); time.sleep(0.03)
            page.mouse.up()
            time.sleep(0.5)
            check(page.is_hidden("#settings-sheet"), f"[{name}] dragging the sheet down dismisses it")
            # a short slow pull snaps back
            page.click("#rd-settings-btn"); time.sleep(0.6)
            page.mouse.move(x, y); page.mouse.down()
            for k in range(1, 6): page.mouse.move(x, y + 6 * k); time.sleep(0.12)
            page.mouse.up(); time.sleep(0.5)
            check(page.is_visible("#settings-sheet") and page.evaluate("document.querySelector('#settings-sheet').style.transform") == "", f"[{name}] short pull snaps back")
        page.keyboard.press("Escape")
        time.sleep(0.4)
        check(page.is_hidden("#settings-sheet") and page.is_hidden("#scrim"), f"[{name}] Escape closes the sheet")

        # Back to library, progress persisted
        time.sleep(0.8)
        page.click("#rd-back")
        page.wait_for_selector("#library:not([hidden])")
        check("%" in page.inner_text(".book-sub"), f"[{name}] library shows progress")
        check(page.is_visible(".gh-link") and page.is_hidden("#replay-intro"), f"[{name}] library footer has GitHub link, no intro replay")
        hint = page.inner_text("#install-hint")
        check(("⋮" in hint) if name == "phone" else ("address bar" in hint), f"[{name}] library footer hint matches the device: {hint}")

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
        page.wait_for_selector("#library:not([hidden])")
        page.set_input_files("#file-input", str(fixtures / "keeper.epub"))
        time.sleep(1)
        page.click("#rd-back")
        page.wait_for_selector("#library:not([hidden])")
        check(page.locator(".book").count() == 2, f"[{name}] duplicate import not added twice")

        # Offline: service worker serves the app
        page.wait_for_function("navigator.serviceWorker && navigator.serviceWorker.controller !== null", timeout=10000)
        ctx.set_offline(True)
        page.reload()
        page.wait_for_selector(".book", timeout=10000)
        check(page.locator(".book").count() == 2, f"[{name}] works offline after first visit")
        ctx.set_offline(False)

        # Remove a book with the in-page confirm (no browser dialog)
        page.click(".book:has-text('Old Format') .book-del")
        page.wait_for_timeout(250)
        page.screenshot(path=str(shots / f"{name}-confirm-delete.png"))
        page.click(".book.confirming .confirm .danger")
        page.wait_for_timeout(600)
        check(page.locator(".book").count() == 1, f"[{name}] in-page confirm removes the book")
        ctx.close()
    # Search engines and link previews: metadata present, landing visible without JavaScript or intro
    ctx = browser.new_context(java_script_enabled=False)
    page = ctx.new_page(); page.goto(base + "/")
    meta = page.evaluate("""() => Object.fromEntries([...document.querySelectorAll('meta[property^="og:"], meta[name^="twitter:"], meta[name=description]')].map(m => [m.getAttribute('property') || m.name, m.content]))""")
    check(all(k in meta for k in ["og:title", "og:description", "og:image", "og:url", "twitter:card", "description"]) and meta["og:image"].startswith("https://"), "[seo] Open Graph and Twitter tags present")
    check(page.is_visible("h1#hero-title") and page.is_visible(".hero-lede") and page.is_visible(".faq"), "[seo] landing readable without JavaScript")
    check(page.locator("h1").count() == 1, "[seo] exactly one h1")
    ctx.close()
    ctx = browser.new_context(user_agent="Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)")
    page = ctx.new_page(); page.goto(base + "/"); page.wait_for_timeout(1500)
    check(not page.evaluate("document.body.classList.contains('intro')") and page.is_visible(".hero-lede") and page.inner_text("#hero-title").replace("\n", "") == "Wordstream", "[seo] crawlers get the finished landing, no intro")
    ctx.close()
    browser.close()

print("\nERRORS:" if errors else "\nAll checks passed.")
for e in errors: print(" -", e)
sys.exit(1 if errors else 0)
