import json
import urllib.request

UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
VIDEO = 'aircAruvnKk'

def get(url, timeout=25):
    req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept': 'application/json'})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.status, r.read().decode('utf-8', 'replace')

print('== instance list')
try:
    status, body = get('https://piped.video/api/v1/instances')
    data = json.loads(body)
    apis = []
    for name, info in (data or {}).items():
        api = (info or {}).get('api_url')
        if api:
            apis.append((name, api))
    print('instances', len(apis))
    for name, api in apis[:20]:
        print('  ', name, api)
except Exception as exc:
    print('listFAIL', str(exc)[:160])
    apis = []

print('== probing instances')
best = []
for name, api in apis[:20]:
    url = api.rstrip('/') + '/streams/' + VIDEO
    try:
        status, body = get(url, timeout=20)
        d = json.loads(body)
        vs = d.get('videoStreams') or []
        print(name, 'http', status, 'streams', len(vs), 'title', str(d.get('title'))[:40])
        if vs:
            best.append({'name': name, 'api': api, 'url': vs[0].get('url'), 'quality': vs[0].get('quality'), 'title': d.get('title')})
            print('   WINNER', vs[0].get('quality'), str(vs[0].get('url'))[:120])
            break
    except Exception as exc:
        print(name, 'FAIL', str(exc)[:90])
print('best', json.dumps(best)[:600])
