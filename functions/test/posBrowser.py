"""Optional Chromium smoke test of the unchanged PosHome checkout path."""
import os
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright

with sync_playwright() as runner:
    browser = runner.chromium.launch(
        executable_path=os.environ.get("CHROMIUM"),
        headless=True,
    )
    page = browser.new_page(viewport={"width": 1500, "height": 1000}, service_workers="block")
    page.set_default_timeout(30000)

    def restrict(route):
        url = urlparse(route.request.url)
        if url.hostname == "127.0.0.1" and url.port in (19199, 18180, 15731):
            route.continue_()
        else:
            route.abort()

    page.route("**/*", restrict)
    page.goto("http://127.0.0.1:15731/pos-test.html")
    page.evaluate("password => window.startDemo(password)", os.environ["POS_DEMO_PASSWORD"])
    try:
        page.get_by_role("button", name="Add Synthetic Widget to current bill").click()
        page.get_by_role("button", name="Review bill & payment").click()
        page.locator(".checkout-backdrop .payment-confirm-check input").check()
        page.locator(".checkout-backdrop .checkout-confirm").click()
        page.get_by_text("Sale completed. Invoice", exact=False).first.wait_for()
        print("PASS PosHome browser checkout")
    except Exception:
        print(page.locator("body").inner_text()[:500])
        raise
    finally:
        browser.close()
