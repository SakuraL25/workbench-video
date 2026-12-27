import json
import urllib.request

UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
VIDEO = 'aircAruvnKk'

instances = [
    'https://pipedapi.adminforge.de',
    'https://pipedapi.leptons.xyz',
    'https://pipedapi.kavin.rocks',
    'https://pipedapi.reallyaweso.me',
    'https://pipedapi-libre.kavin.rocks',
    'https://pipedapi.drgns.space',
    'https://pipedapi.darkness.services',
    'https://pipedapi.privacydev.net',
]

print('== direct instance api attempts')
for inst in instances:
    url = inst + '/streams/' + VIDEO
    try:
        req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept': 'application/json'})
        with urllib.request.urlopen(req, timeout=20) as r:
            body = r.read().decode('utf-8', 'replace')
        data = json.loads(body)
        vstreams = data.get('videoStreams') or []
        print(inst, 'http', r.status, 'title', str(data.get('title'))[:50], 'videoStreams', len(vstreams))
        for s in vstreams[:2]:
            print('   ', s.get('quality'), s.get('videoOnly'), str(s.get('url'))[:100])
    except Exception as exc:
        print(inst, 'FAIL', str(exc)[:120])

print('== instance list sources')
for list_url in [
    'https://piped-instances.kavin.rocks/',
    'https://raw.githubusercontent.com/wiki/TeamPiped/Piped-Frontend/Instances.md',
    'https://piped.video/api/v1/instances',
]:
    try:
        req = urllib.request.Request(list_url, headers={'User-Agent': UA})
        with urllib.request.urlopen(req, timeout=20) as r:
            body = r.read().decode('utf-8', 'replace')
        print(list_url, 'http', r.status, 'bytes', len(body))
        names = [w for w in body.split() if 'pipedapi' in w][:12]
        for n in names:
            print('   ', n[:110])
    except Exception as exc:
        print(list_url, 'FAIL', str(exc)[:120])
