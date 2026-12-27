import argparse
import os
import sys

from playwright.sync_api import sync_playwright

YT_NAMES = {
    'VISITOR_INFO1_LIVE', 'LOGIN_INFO', 'PREF', 'YSC', 'SID', '__Secure-3PSID',
    '__Secure-1PSID', '__Secure-1PSIDTS', '__Secure-3PSIDTS', '__Secure-1PSIDCC',
    '__Secure-3PSIDCC', 'SIDCC', 'VISITOR_PRIVACY_METADATA', '__Secure-YNID',
    '__Secure-ROLLOUT_TOKEN',
}


def parse_cookies(path):
    out = []
    for line in open(path, encoding='utf-8').read().splitlines():
        if not line or line.startswith('#'):
            continue
        parts = line.split('\t')
        if len(parts) < 7 or not parts[5] or not parts[6]:
            continue
        domain = parts[0]
        name = parts[5]
        url = 'https://www.youtube.com/' if name in YT_NAMES else 'https://www.google.com/'
        out.append({'name': name, 'value': parts[6], 'url': url})
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--video-id', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--cookie-file', required=True)
    ap.add_argument('--proxy', default='')
    ap.add_argument('--max-seconds', type=int, default=180)
    args = ap.parse_args()

    min_bytes = int(os.environ.get('YT_MIN_BYTES', '200000'))
    ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
    cookies = parse_cookies(args.cookie_file)
    print('cookies', len(cookies), flush=True)

    total = {'bytes': 0, 'parts': 0}
    handle = open(args.out, 'wb')

    with sync_playwright() as pw:
        launch = {'headless': True, 'args': ['--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required']}
        if args.proxy:
            launch['proxy'] = {'server': args.proxy}
        browser = pw.chromium.launch(**launch)
        ctx = browser.new_context(user_agent=ua, locale='en-US', viewport={'width': 1280, 'height': 800})
        ctx.add_cookies(cookies)
        page = ctx.new_page()

        def on_response(resp):
            try:
                if 'googlevideo.com' not in resp.url:
                    return
                body = resp.body()
                if not body:
                    return
                handle.write(body)
                total['bytes'] += len(body)
                total['parts'] += 1
                if total['parts'] <= 3:
                    print('chunk', total['parts'], len(body), flush=True)
            except Exception as exc:
                print('respErr', str(exc)[:90], flush=True)

        page.on('response', on_response)
        page.goto('https://www.youtube.com/watch?v=' + args.video_id, wait_until='domcontentloaded', timeout=60000)
        page.wait_for_timeout(12000)
        print('title', page.title(), flush=True)
        try:
            page.evaluate("document.querySelector('video').play()")
        except Exception as exc:
            print('playErr', str(exc)[:90], flush=True)
        waited = 0
        while waited < args.max_seconds and total['bytes'] < min_bytes:
            page.wait_for_timeout(5000)
            waited += 5
            print('t', waited, 'parts', total['parts'], 'bytes', total['bytes'], flush=True)
        handle.close()
        ctx.close()
        browser.close()

    print('TOTAL parts', total['parts'], 'bytes', total['bytes'], flush=True)
    if total['bytes'] < min_bytes:
        print('INSUFFICIENT', flush=True)
        sys.exit(3)


if __name__ == '__main__':
    main()
