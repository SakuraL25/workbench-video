import os
import sys

sys.path.insert(0, 'src')
from youtube_browser_download import parse_cookies
from playwright.sync_api import sync_playwright

cookies = parse_cookies('yt-cookies.txt')
print('cookies', len(cookies), flush=True)
ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
with sync_playwright() as pw:
    browser = pw.chromium.launch(headless=True, args=['--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required'])
    ctx = browser.new_context(user_agent=ua, locale='en-US')
    ctx.add_cookies(cookies)
    page = ctx.new_page()
    total = {'bytes': 0, 'parts': 0}
    def on_response(resp):
        try:
            if 'googlevideo.com' not in resp.url:
                return
            b = resp.body()
            if b:
                total['bytes'] += len(b); total['parts'] += 1
        except Exception:
            pass
    page.on('response', on_response)
    page.goto('https://www.youtube.com/watch?v=aircAruvnKk', wait_until='domcontentloaded', timeout=60000)
    page.wait_for_timeout(12000)
    print('url', page.url, flush=True)
    print('title', page.title(), flush=True)
    pr = page.evaluate('window.ytInitialPlayerResponse')
    if pr:
        ps = pr.get('playabilityStatus') or {}
        sd = pr.get('streamingData') or {}
        fm = list(sd.get('formats') or []) + list(sd.get('adaptiveFormats') or [])
        print('playability', ps.get('status'), str(ps.get('reason'))[:100], 'formats', len(fm), flush=True)
    else:
        print('noPlayerResponse', flush=True)
    try:
        page.evaluate("document.querySelector('video').play()")
    except Exception as e:
        print('playErr', str(e)[:80], flush=True)
    page.wait_for_timeout(20000)
    print('parts', total['parts'], 'bytes', total['bytes'], flush=True)
    ctx.close()
    browser.close()
