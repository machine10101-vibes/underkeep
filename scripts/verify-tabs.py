"""Exercise real shared storage between two independent browser tabs."""
import os
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

DIST = Path(__file__).resolve().parents[1] / "dist"
URL = "http://localhost/underkeep/game.html?q=low"
KEY = "underkeep-save-v1"


def serve(route):
    path = urlsplit(route.request.url).path.removeprefix("/underkeep/")
    file = (DIST / path).resolve()
    if file.is_relative_to(DIST) and file.is_file():
        route.fulfill(path=file)
    else:
        route.abort()


def save(tab, gold):
    return tab.evaluate("""gold => {
      const g=window.__underkeep;
      g.hud.hideOverlay();
      g.gold=gold;
      return g.saveNow();
    }""", gold)


def slots(tab):
    return tab.evaluate("key => [key,key+'-previous'].map(k=>localStorage.getItem(k))", KEY)


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"),
        args=["--enable-unsafe-swiftshader", "--use-angle=swiftshader"])
    context = browser.new_context()
    context.route("**/*", serve)
    context.add_init_script("window.requestAnimationFrame = () => 1")
    errors = []
    first, second = context.new_page(), context.new_page()
    for page in (first, second):
        page.set_default_timeout(120000)
        page.on("pageerror", lambda error: errors.append(str(error)))
    first.goto(URL)
    assert save(first, 655)
    # Suppress event delivery to exercise the synchronous pagehide guard.
    first.evaluate("""window.addEventListener('storage',e=>e.stopImmediatePropagation(),true)""")
    second.goto(URL)
    assert second.evaluate("window.__underkeep.gold === 655")
    assert save(second, 811)
    latest = slots(second)
    first.evaluate("window.dispatchEvent(new Event('pagehide'))")
    assert slots(second) == latest
    assert first.evaluate("window.__underkeep.modalHold && !window.__underkeep.eraseDungeon()")
    assert slots(second) == latest
    assert first.locator("#overlay-title").text_content() == "Dungeon changed"
    with first.expect_navigation():
        first.evaluate("document.querySelector('#overlay-btn').click()")
    assert first.evaluate("window.__underkeep.gold===811 && window.__underkeep.restoredFromSave")
    # A deliberate restart in the current tab must invalidate an older copy.
    assert save(first, 855)
    second.wait_for_function("document.querySelector('#overlay-title').textContent==='Dungeon changed'", polling=100)
    assert second.evaluate("window.__underkeep.modalHold && !window.__underkeep.saveNow()")
    assert first.evaluate("window.__underkeep.eraseDungeon()")
    second.evaluate("window.dispatchEvent(new Event('pagehide'))")
    assert slots(first) == [None, None]
    assert not errors, errors
    print("Tab conflict, late pagehide, protected erase, reload and clean restart passed")
    browser.close()
