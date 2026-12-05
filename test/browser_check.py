"""Headless browser check (not run in CI): plays a turn vs the CPU at desktop and phone sizes.

Run from the repo root:  python3 test/browser_check.py [outdir]
Serves the repo on :8765, saves screenshots + GIF frames to outdir, prints console errors.
"""
import http.server, socketserver, sys, threading, os, functools
from playwright.sync_api import sync_playwright

OUT = sys.argv[1] if len(sys.argv) > 1 else "/tmp/magepool-shots"
os.makedirs(OUT, exist_ok=True)
handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=os.getcwd())
http.server.SimpleHTTPRequestHandler.log_message = lambda *a: None
srv = socketserver.TCPServer(("127.0.0.1", 8765), handler)
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = "http://127.0.0.1:8765/index.html"


def run(p, label, viewport, touch, gif=False):
    browser = p.chromium.launch()
    ctx = browser.new_context(viewport=viewport, has_touch=touch, is_mobile=touch, device_scale_factor=2 if touch else 1)
    page = ctx.new_page()
    errors = []
    page.on("console", lambda m: m.type == "error" and errors.append(m.text))
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(URL)
    page.wait_for_selector("#playCpu")
    page.screenshot(path=f"{OUT}/{label}-1-title.png")

    page.fill("#diff", "0")  # Apprentice: fast
    page.click("#playCpu")
    page.wait_for_function("window.__magepool.phase === 'aim'")

    # Slingshot along the table's long axis (horizontal on desktop, vertical on portrait).
    w, h = page.evaluate("[innerWidth, innerHeight]")
    if w > h:
        start, end = (w * 0.55, h * 0.5), (w * 0.30, h * 0.5)
    else:
        start, end = (w * 0.5, h * 0.55), (w * 0.5, h * 0.30)
    page.mouse.move(*start); page.mouse.down()
    for k in range(1, 11):
        page.mouse.move(start[0] + (end[0] - start[0]) * k / 10, start[1] + (end[1] - start[1]) * k / 10)
    page.mouse.up()
    page.screenshot(path=f"{OUT}/{label}-2-aim.png")
    page.get_by_role("button", name="Lock shot").click()

    page.wait_for_function("window.__magepool.phase === 'pick'")
    page.locator(".card").first.click()
    page.wait_for_function("window.__magepool.phase === 'target'")
    # Tap near the rack: it sits ~70% along the long axis, centred on the short axis.
    rack = (w * 0.68, h * 0.47) if w > h else (w * 0.5, h * 0.62)
    page.mouse.click(*rack)
    page.screenshot(path=f"{OUT}/{label}-3-target.png")
    cast_btn = page.get_by_role("button", name="Cast")
    if cast_btn.is_enabled():
        cast_btn.click()
    else:
        page.get_by_role("button", name="Back").click()
        page.get_by_role("button", name="Pass (keep hand)").click()

    page.wait_for_function("window.__magepool.phase === 'play'", timeout=20000)
    n = 0
    while page.evaluate("window.__magepool.phase") == "play" and n < 160:
        if gif:
            page.screenshot(path=f"{OUT}/gif-{n:03d}.png")
        page.wait_for_timeout(80)
        n += 1
    page.screenshot(path=f"{OUT}/{label}-4-result.png")
    state = page.evaluate("""() => ({ phase: window.__magepool.phase, prompt: document.getElementById('prompt').textContent,
        scrollW: document.documentElement.scrollWidth, innerW: innerWidth,
        smallestTap: Math.min(...[...document.querySelectorAll('#panel button')].map(b => b.getBoundingClientRect().height)) })""")

    # CPU shoots next
    if state["phase"] == "result":
        page.locator("#actions .btn.go").click()
        page.wait_for_function("window.__magepool.phase === 'aim-shown'", timeout=30000)
        page.screenshot(path=f"{OUT}/{label}-5-cpu-aim.png")
    print(label, state, "errors:", errors or "none")
    browser.close()


with sync_playwright() as p:
    run(p, "desktop", {"width": 1280, "height": 720}, False, gif=True)
    run(p, "phone", {"width": 390, "height": 844}, True)
srv.shutdown()
