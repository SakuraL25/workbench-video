import crypto from 'node:crypto'
import fs from 'node:fs'
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const MIXIN = [46,47,18,2,53,8,23,32,15,50,10,31,58,3,45,35,27,43,5,49,33,9,42,19,29,28,14,39,12,38,41,13,37,48,7,16,24,55,40,61,26,17,0,1,60,51,30,4,22,25,54,21,56,59,6,63,57,62,11,36,20,34,44,52]
const cookie = String(process.env.BILI_COOKIE || '').trim()
const out = { at: new Date().toISOString(), tests: [] }
async function probe(name, url, opts = {}) {
  const t0 = Date.now()
  try {
    const headers = { 'User-Agent': UA, ...(opts.headers || {}) }
    if (opts.cookie) headers.Cookie = opts.cookie
    const r = await fetch(url, { headers, redirect: 'follow', signal: AbortSignal.timeout(opts.timeoutMs || 25000) })
    const text = (await r.text()).slice(0, opts.len || 600)
    out.tests.push({ name, status: r.status, ms: Date.now() - t0, head: text })
    return { status: r.status, text }
  } catch (e) {
    out.tests.push({ name, error: String(e && e.message || e).slice(0, 160), ms: Date.now() - t0 })
    return null
  }
}
async function wbi() {
  const nav = await (await fetch('https://api.bilibili.com/x/web-interface/nav', { headers: { 'User-Agent': UA, ...(cookie ? { Cookie: cookie } : {}) }, signal: AbortSignal.timeout(15000) })).json()
  const img = String(nav?.data?.wbi_img?.img_url || '').split('/').pop().split('.')[0]
  const sub = String(nav?.data?.wbi_img?.sub_url || '').split('/').pop().split('.')[0]
  if (!img || !sub) return null
  const raw = img + sub
  const mixin = MIXIN.map(i => raw[i] || '').join('').slice(0, 32)
  const p = { mid: '263155', ps: '30', pn: '1', order: 'pubdate', platform: 'web', web_location: '1550101', order_avoided: 'true', wts: Math.floor(Date.now() / 1000) }
  const q = Object.keys(p).sort().map(k => encodeURIComponent(k) + '=' + encodeURIComponent(String(p[k]))).join('&')
  const w_rid = crypto.createHash('md5').update(q + mixin).digest('hex')
  return 'https://api.bilibili.com/x/space/wbi/arc/search?' + q + '&w_rid=' + w_rid
}
const signed = await wbi()
out.signedBuilt = !!signed
if (signed) {
  await probe('direct-space', signed, { cookie, len: 300 })
  await probe('jina-space', 'https://r.jina.ai/' + signed, { len: 700 })
  await probe('jina-view', 'https://r.jina.ai/https://api.bilibili.com/x/web-interface/view?bvid=BV1pXm2zgEr9', { len: 500 })
  await probe('jina-spi', 'https://r.jina.ai/https://api.bilibili.com/x/frontend/finger/spi', { len: 300 })
}
await probe('yt-rss', 'https://www.youtube.com/feeds/videos.xml?channel_id=UCXuqSBlHAE6Xw-yeJA0Tunw', { len: 300 })
fs.writeFileSync('diag2.json', JSON.stringify(out, null, 1))
console.log('DIAG2_WRITTEN')
