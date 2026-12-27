import json

from playwright.sync_api import sync_playwright

jar = {}
for line in open('yt-cookies.txt', encoding='utf-8').read().splitlines():
    if not line or line.startswith('#'):
        continue
    parts = line.split('\t')
    if len(parts) >= 7 and parts[5] and parts[6]:
        jar[parts[5]] = parts[6]

YT_NAMES = {'VISITOR_INFO1_LIVE', 'LOGIN_INFO', 'PREF', 'YSC', 'SID', '__Secure-3PSID', '__Secure-1PSID', 'HSID', 'SSID', 'APISID', 'SAPISID', '__Secure-1PAPISID', '__Secure-3PAPISID', '__Secure-1PSIDTS', '__Secure-3PSIDTS', '__Secure-1PSIDCC', '__Secure-3PSIDCC', 'SIDCC', 'VISITOR_PRIVACY_METADATA', '__Secure-YNID', '__Secure-ROLLOUT_TOKEN'}

cookies = []
for name, value in jar.items():
    url = 'https://www.youtube.com/' if name in YT_NAMES else 'https://www.google.com/'
    cookies.append({'name': name, 'value': value, 'url': url})

streams = []
ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

with sync_playwright() as pw:
    browser = pw.chromium.launch(headless=True, args=['--no-sandbox', '--disable-dev-shm-usage'])
    ctx = browser.new_context(user_agent=ua, locale='en-US')
    try:
        ctx.add_cookies(cookies)
        print('cookies added', len(cookies))
    except Exception as exc:
        print('cookieErr', str(exc)[:160])
    page = ctx.new_page()

    def on_req(req):
        if 'googlevideo.com' in req.url:
            streams.append(req.url)

    page.on('request', on_req)
    try:
        resp = page.goto('https://www.youtube.com/watch?v=aircAruvnKk', wait_until='domcontentloaded', timeout=60000)
        print('goto status', resp.status if resp else None)
    except Exception as exc:
        print('gotoErr', str(exc)[:140])
    print('final url', page.url)
    page.wait_for_timeout(12000)
    print('title', page.title())
    print('googlevideo streams', len(streams))
    for s in streams[:3]:
        print('  stream', s[:130])
    try:
        pr = page.evaluate('window.ytInitialPlayerResponse')
        print('hasPlayerResponse', bool(pr))
        if pr:
            sd = pr.get('streamingData') or {}
            fm = list(sd.get('formats') or []) + list(sd.get('adaptiveFormats') or [])
            print('formats', len(fm))
            ps = pr.get('playabilityStatus') or {}
            print('playability', ps.get('status'), str(ps.get('reason'))[:100])
            for f in fm[:3]:
                print('  fmt', f.get('itag'), str(f.get('mimeType'))[:40], str(f.get('url'))[:80])
    except Exception as exc:
        print('prErr', str(exc)[:140])
    ctx.close()
    browser.close()
