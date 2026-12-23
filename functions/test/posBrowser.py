"""Synthetic Chromium POS smoke test, including demo callable and lost-response mode."""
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

    lost_requests = []
    writes = []

    def restrict(route):
        url = urlparse(route.request.url)
        if url.hostname in ("127.0.0.1","localhost") and url.port in (19199, 18180, 15731, 15101):
            if url.port == 18180 and ("Write/" in url.path or url.path.endswith(":commit")):
                writes.append(url.path)
            if os.environ.get("POS_ATOMIC_LOST_RESPONSE") == "1" and url.port == 15101 and route.request.method == "POST" and url.path.endswith(("/walkInCheckout","/storeCashCheckout")):
                request_id = route.request.post_data_json["data"].get("requestId")
                if request_id:
                    lost_requests.append(request_id)
                    if len(lost_requests) == 1:
                        response = route.fetch()
                        assert response.ok, "First checkout did not commit"
                        route.abort("failed")
                        return
            route.continue_()
        else:
            route.abort()

    page.route("**/*", restrict)
    page.goto("http://localhost:15731/pos-test.html")
    page.evaluate("password => window.startDemo(password)", os.environ["POS_DEMO_PASSWORD"])
    try:
        if os.environ.get("POS_STORE_CASH_UI") == "1":
            page.locator('.pos-connectivity-status.online').wait_for(timeout=30000)
            assert page.evaluate('!!navigator.locks'), 'Web Locks unavailable in fixture'
            if os.environ.get("POS_KNOWN_CUSTOMER") == "1":
                page.get_by_placeholder("Search name or mobile…").first.fill("Demo Buyer")
                page.locator(".customer-search-results button").filter(has_text="Demo Buyer").first.click()
            else:
                page.get_by_role("button",name="Walk-in sale",exact=True).click()
        page.get_by_role("button", name="Add Synthetic Widget to current bill").click()
        page.get_by_role("button", name="Review bill & payment").click()
        page.locator(".checkout-backdrop .payment-confirm-check input").check()
        page.locator(".checkout-backdrop .checkout-confirm").click()
        if os.environ.get("POS_ATOMIC_LOST_RESPONSE") == "1":
            page.wait_for_function("document.body.innerText.includes('internal') || document.body.innerText.includes('Checkout outcome') || document.body.innerText.includes('network')", timeout=20000)
            if os.environ.get('POS_STORE_CASH_UI') == '1':
                page.get_by_role('button',name='Check previous receipt').wait_for()
            if os.environ.get('POS_ATOMIC_CHANGED_CART') == '1':
                page.get_by_role('button',name='Back to bill').click()
                page.locator('.qty-controls').get_by_role('button',name='+',exact=True).first.click()
                page.get_by_role('button',name='Review bill & payment').click()
                page.locator('.checkout-backdrop .payment-confirm-check input').check()
                page.locator('.checkout-backdrop .checkout-confirm').click()
            elif os.environ.get('POS_ATOMIC_RECONCILE') == '1':
                page.get_by_role('button',name='Back to bill').click()
                page.get_by_role('button',name='Check previous receipt').click()
            else:
                page.locator(".checkout-backdrop .checkout-confirm").click()
        if os.environ.get("POS_ATOMIC_CHANGED_CART")=="1":
            page.get_by_text(re.compile(r"Previous bill .* was already recorded")).first.wait_for()
            assert page.locator(".checkout-backdrop").count()==0
        else:
            page.get_by_text(re.compile(r"sale completed\. Invoice", re.I)).first.wait_for()
        if os.environ.get("POS_ATOMIC_LOST_RESPONSE") == "1":
            if os.environ.get('POS_ATOMIC_CHANGED_CART')=='1':
                assert len(lost_requests)==1,lost_requests
                print('PASS changed cart requires fresh confirmation and makes no new sale')
            elif os.environ.get('POS_ATOMIC_RECONCILE')=='1':
                assert len(lost_requests)==1,lost_requests
                assert page.get_by_role('button',name='Check previous receipt').count()==0
                print('PASS lost callable response: read-only status reconciled and cart cleared without retry')
            else:
                assert len(lost_requests) == 2 and len(set(lost_requests)) == 1, lost_requests
                print("PASS lost callable response: duplicate retry retained identical request ID")
        if os.environ.get("POS_KNOWN_CUSTOMER") == "1":
            assert not writes, writes
        print("PASS PosHome browser checkout")
    except Exception:
        print(page.locator("body").inner_text()[-2200:])
        raise
    finally:
        browser.close()
