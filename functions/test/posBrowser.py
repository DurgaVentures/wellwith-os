"""Optional Chromium smoke test of the unchanged PosHome checkout path."""
import os
import re
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright

with sync_playwright() as runner:
    browser = runner.chromium.launch(
        executable_path=os.environ.get("CHROMIUM"),
        headless=True,
        args=['--no-sandbox','--disable-dev-shm-usage','--single-process','--no-zygote'],
    )
    page = browser.new_page(viewport={"width": 1500, "height": 1000}, service_workers="block")
    page.set_default_timeout(30000)

    def restrict(route):
        url = urlparse(route.request.url)
        if url.hostname in ("127.0.0.1","localhost") and url.port in (19199, 18180, 15731, 15101):
            route.continue_()
        else:
            route.abort()

    page.route("**/*", restrict)
    page.goto("http://localhost:15731/pos-test.html")
    page.evaluate("password => window.startDemo(password)", os.environ["POS_DEMO_PASSWORD"])
    try:
        page.get_by_role("button", name="Add Synthetic Widget to current bill").click()
        page.get_by_role("button", name="Review bill & payment").click()
        page.locator(".checkout-backdrop .payment-confirm-check input").check()
        page.locator(".checkout-backdrop .checkout-confirm").click()
        page.get_by_text(re.compile(r"sale completed\. Invoice", re.I)).first.wait_for()
        print("PASS PosHome browser checkout")
    except Exception:
        print(page.locator("body").inner_text()[-2200:])
        raise
    finally:
        browser.close()
