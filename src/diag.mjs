import fs from 'node:fs'
import crypto from 'node:crypto'

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const MIXIN = [46,47,18,2,53,8,23,32,15,50,10,31,58,3,45,35,27,43,5,49,33,9,42,19,29,28,14,39,12,38,41,13,37,48,7,16,24,55,40,61,26,17,0,1,60,51,30,4,22,25,54,21,56,59,6,63,57,62,11,36,20,34,44,52]
const cookie = String(process.env.BILI_COOKIE || '').trim()
const results = { at: new Date().toISOString(), ip: null, tests: [] }

async function probe(name, url, opts = {}) {
  const t0 = Date.now()
  try {
    const headers = { 'User-Agent': UA, ...(opts.headers || {}) }
    if (opts.cookie) headers.Cookie = opts.cookie
    const r = await fetch(url, { headers, redirect: 'manual', signal: AbortSignal.timeout(opts.timeoutMs || 15000) })
    const text = opts.head ? (await r.text()).slice(0, opts.head) : ''
    results.tests.push({ name, status: r.status, ms: Date.now() - t0, head: text, note: opts.note || null })
    return { status: r.status, text, headers: r.headers }
  } catch (e) {
    results.tests.push({ name, error: String(e && e.message || e).slice(0, 160), ms: Date.now() - t0 })
    return null
  }
}

try {
  const ipRes = await fetch('https://api.ipify.org?format=json', { signal: AbortSignal.timeout(10000) })
  results.ip = (await ipRes.text()).slice(0, 80)
} catch { results.ip = 'unknown' }

await probe('spi', 'https://api.bilibili.com/x/frontend/finger/spi', { head: 120 })
await probe('www-root', 'https://www.bilibili.com/', { head: 80 })
await probe('nav', 'https://api.bilibili.com/x/web-interface/nav', { head: 200, cookie })
await probe('view', 'https://api.bilibili.com/x/web-interface/view?bvid=BV1pXm2zgEr9', { head: 200, cookie })
await probe('cdn-root', 'https://upos-sz-mirrorcos.bilivideo.com/', { head: 80 })
await probe('cdn-other', 'https://upos-hz-mirrorakam.akamaized.net/', { head: 80 })
await probe('github-raw', 'https://raw.githubusercontent.com/SakuraL25/workbench-video/main/state.json', { head: 80 })

// signed space list (keys from nav even when not logged in)
try {
  const nav = await (await fetch('https://api.bilibili.com/x/web-interface/nav', { headers: { 'User-Agent': UA, ...(cookie ? { Cookie: cookie } : {}) }, signal: AbortSignal.timeout(15000) })).json()
  const img = String(nav?.data?.wbi_img?.img_url || '').split('/').pop().split('.')[0]
  const sub = String(nav?.data?.wbi_img?.sub_url || '').split('/').pop().split('.')[0]
  if (img && sub) {
    const raw = img + sub
    const mixin = MIXIN.map(i => raw[i] || '').join('').slice(0, 32)
    const p = { mid: '263155', ps: '30', pn: '1', order: 'pubdate', platform: 'web', web_location: '1550101', order_avoided: 'true', wts: Math.floor(Date.now() / 1000) }
    const q = Object.keys(p).sort().map(k => encodeURIComponent(k) + '=' + encodeURIComponent(String(p[k]))).join('&')
    const w_rid = crypto.createHash('md5').update(q + mixin).digest('hex')
    await probe('space-wbi', 'https://api.bilibili.com/x/space/wbi/arc/search?' + q + '&w_rid=' + w_rid, { head: 240, cookie })
  } else results.tests.push({ name: 'space-wbi', error: 'no wbi keys' })
} catch (e) {
  results.tests.push({ name: 'space-wbi', error: String(e && e.message || e).slice(0, 140) })
}

// relay candidates (each fetches the bilibili API from its own IP)
const relays = [
  ['relay-allorigins', 'https://api.allorigins.win/raw?url='],
  ['relay-codetabs', 'https://api.codetabs.com/v1/proxy?quest='],
  ['relay-whateverorigin', 'https://www.whateverorigin.org/get?url='],
  ['relay-thingproxy', 'https://thingproxy.freeboard.io/fetch/'],
  ['relay-corsproxy', 'https://corsproxy.io/?url='],
  ['relay-jina', 'https://r.jina.ai/http://'],
]
const target = encodeURIComponent('https://api.bilibili.com/x/frontend/finger/spi')
for (const [name, base] of relays) {
  const url = name === 'relay-thingproxy' ? base + 'https://api.bilibili.com/x/frontend/finger/spi'
    : name === 'relay-jina' ? base + 'https://api.bilibili.com/x/frontend/finger/spi'
    : base + target
  await probe(name, url, { head: 160, timeoutMs: 20000 })
}

fs.writeFileSync('diag.json', JSON.stringify(results, null, 1))
console.log('DIAG_WRITTEN')
