import json
import urllib.request

UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
VIDEO = 'aircAruvnKk'

def get(url, timeout=25):
    req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept': 'application/json'})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.status, r.read().decode('utf-8', 'replace')

candidates = []
for list_url in [
    'https://raw.githubusercontent.com/wiki/TeamPiped/Piped-Frontend/Instances.md',
    'https://piped-instances.kavin.rocks/api/v1/instances',
    'https://raw.githubusercontent.com/TeamPiped/documentation/main/content/docs/public-instances/index.md',
    'https://raw.githubusercontent.com/TeamPiped/Piped-Frontend/master/src/assets/instances.json',
]:
    try:
        s, b = get(list_url, timeout=20)
        print('LIST', list_url, 'http', s, 'len', len(b))
        for token in b.replace('"', ' ').replace(chr(39), ' ').replace('\\', ' ').replace(',', ' ').split():
            if token.startswith('http') and 'piped' in token and 'api' in token:
                if token not in candidates:
                    candidates.append(token)
    except Exception as exc:
        print('LIST', list_url, 'FAIL', str(exc)[:110])

print('candidates', len(candidates))
for c in candidates[:20]:
    print('  ', c[:110])

print('== probe')
for api in candidates[:16]:
    url = api.rstrip('/') + '/streams/' + VIDEO
    try:
        s, b = get(url, timeout=20)
        d = json.loads(b)
        vs = d.get('videoStreams') or []
        print(api[:70], 'http', s, 'streams', len(vs))
        if vs:
            print('  WINNER', vs[0].get('quality'), str(vs[0].get('url'))[:130])
            print('  title', str(d.get('title'))[:60])
            break
    except Exception as exc:
        print(api[:70], 'FAIL', str(exc)[:80])
