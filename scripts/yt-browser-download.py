import json
import os
import re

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

ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
video_id = os.environ.get('VIDEO_ID', 'aircAruvnKk')
streams = []

with sync_playwright() as pw:
    browser = pw.chromium.launch(headless=True, args=['--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required'])
    ctx = browser.new_context(user_agent=ua, locale='en-US', viewport={'width': 1280, 'height': 800})
    try:
        ctx.add_cookies(cookies)
        print('cookies added', len(cookies))
    except Exception as exc:
        print('cookieErr', str(exc)[:150])
    page = ctx.new_page()

    def on_req(req):
        if 'googlevideo.com' in req.url and 'videoplayback' in req.url:
            streams.append(req.url)

    page.on('request', on_req)
    try:
        resp = page.goto('https://www.youtube.com/watch?v=' + video_id, wait_until='domcontentloaded', timeout=60000)
        print('goto', resp.status if resp else None)
    except Exception as exc:
        print('gotoErr', str(exc)[:130])
    print('url', page.url)
    page.wait_for_timeout(10000)
    print('title', page.title())
    print('streams', len(streams))
    if streams:
        url = streams[0]
        print('streamHost', url.split('/')[2])
        print('streamUrl', url[:200])
        # try to fetch bytes directly
        try:
            r = ctx.request.get(url, headers={'Range': 'bytes=0-1048575'}, timeout=60000)
            body = r.body()
            print('directFetch', r.status, len(body), r.headers.get('content-type'))
        except Exception as exc:
            print('directFetchErr', str(exc)[:130])
    ctx.close()
    browser.close()
