import json
import urllib.request

UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
VIDEO = 'aircAruvnKk'

def get(url, timeout=25):
    req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept': 'application/json'})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.status, r.read().decode('utf-8', 'replace')

status, body = get('https://piped.video/api/v1/instances')
print('status', status, 'len', len(body))
print('raw head', body[:300].replace('\n', ' '))
apis = []
try:
    data = json.loads(body)
    if isinstance(data, list):
        for info in data:
            api = (info or {}).get('api_url')
            name = (info or {}).get('name') or api
            if api:
                apis.append((name, api))
    elif isinstance(data, dict):
        for name, info in data.items():
            api = (info or {}).get('api_url') if isinstance(info, dict) else None
            if api:
                apis.append((name, api))
except Exception as exc:
    print('parseErr', str(exc)[:120])
print('apis', len(apis))
for n, a in apis[:25]:
    print('  ', str(n)[:30], a)
print('== probe')
for name, api in apis[:12]:
    url = api.rstrip('/') + '/streams/' + VIDEO
    try:
        s, b = get(url, timeout=20)
        d = json.loads(b)
        vs = d.get('videoStreams') or []
        print(name, 'http', s, 'streams', len(vs))
        if vs:
            print('   WINNER', vs[0].get('quality'), str(vs[0].get('url'))[:130])
            print('   title', str(d.get('title'))[:60])
            break
    except Exception as exc:
        print(name, 'FAIL', str(exc)[:80])
