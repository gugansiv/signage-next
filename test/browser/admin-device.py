"""Exercise mobile password sign-in, including optional email and rejected sessions."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

DIST = Path(__file__).resolve().parents[2] / "dist"
ORIGIN = "https://studio.test"


def run():
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
        page = browser.new_page(viewport={"width": 390, "height": 844})
        page.set_default_timeout(5000)
        actions = []

        def route(request):
            url = request.request.url
            if not url.startswith(ORIGIN + "/"):
                return request.abort()
            path = url[len(ORIGIN) + 1:]
            if path == "api/health":
                return request.fulfill(json={"supabaseAdminConfigured": email_enabled})
            if path == "api/admin-session":
                assert request.request.method == "POST"
                assert request.request.headers["x-studio-browser"] == "1"
                data = request.request.post_data_json
                actions.append(data)
                if data["password"] == "wrong":
                    return request.fulfill(status=401, json={"error": "Invalid password"})
                return request.fulfill(json={"token": "browser"})
            if not path:
                return request.fulfill(body="Success", content_type="text/html")
            if path == "admin":
                return request.fulfill(path=DIST / "admin.html")
            asset = (DIST / path).resolve()
            if asset.is_relative_to(DIST) and asset.is_file():
                return request.fulfill(path=asset)
            return request.abort()

        page.route("**/*", route)
        for email_enabled in (False, True):
            page.goto(ORIGIN + "/admin")
            page.wait_for_selector("#submit:enabled")
            assert page.locator("#admin-email").is_visible() == email_enabled
            assert page.locator("#forget").is_visible() == email_enabled
            optional = {}
            if email_enabled:
                optional["email"] = "admin@example.org"
                page.fill("#admin-email", optional["email"])
            assert page.evaluate("getComputedStyle(document.body).getPropertyValue('--panel').trim() === '#17221f'")
            assert page.evaluate("getComputedStyle(document.body).colorScheme === 'dark'")
            assert page.evaluate("document.body.scrollWidth <= innerWidth")
            page.fill("#password", "wrong")
            page.click("#show")
            assert page.locator("#password").get_attribute("type") == "text"
            page.click("#show")
            assert page.locator("#password").get_attribute("type") == "password"
            page.click("#submit")
            page.wait_for_selector("#error:not(:empty)")
            assert page.url == ORIGIN + "/admin"
            page.fill("#password", "fixture")
            page.click("#submit")
            page.wait_for_url(ORIGIN + "/")
            assert actions[-2:] == [dict(password=value, **optional) for value in ("wrong", "fixture")]
            assert page.evaluate("sessionStorage.getItem('studioAdminEntry') === '1'")
            assert page.evaluate("sessionStorage.getItem('studioSession') === 'browser'")
        browser.close()


if __name__ == "__main__":
    run()
    print("Mobile password and email administrator sign-in passed.")
