import fs from 'node:fs'
import crypto from 'node:crypto'
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const MIXIN = [46,47,18,2,53,8,23,32,15,50,10,31,58,3,45,35,27,43,5,49,33,9,42,19,29,28,14,39,12,38,41,13,37,48,7,16,24,55,40,61,26,17,0,1,60,51,30,4,22,25,54,21,56,59,6,63,57,62,11,36,20,34,44,52]
const out = { at: new Date().toISOString(), steps: [] }
function log(name, data) { out.steps.push({ name, ...data }); console.log(JSON.stringify({ name, ...data })) }
async function jina(target) {
  const r = await fetch('https://r.jina.ai/' + encodeURI(target), { headers: { 'User-Agent': UA, 'X-Return-Format': 'text', 'X-Timeout': '30' }, signal: AbortSignal.timeout(45000) })
  const t = await r.text()
  const start = t.indexOf('{')
  let json = null
  if (start >= 0) { try { json = JSON.parse(t.slice(start)) } catch { /* keep raw */ } }
  return { status: r.status, text: t, json }
}
async function wbiSigned() {
  const nav = await (await fetch('https://api.bilibili.com/x/web-interface/nav', { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) })).json()
  const img = String(nav?.data?.wbi_img?.img_url || '').split('/').pop().split('.')[0]
  const sub = String(nav?.data?.wbi_img?.sub_url || '').split('/').pop().split('.')[0]
  if (!img || !sub) return null
  const raw = img + sub
  const mixin = MIXIN.map(i => raw[i] || '').join('').slice(0, 32)
  const p = { mid: '263155', ps: '30', pn: '1', order: 'pubdate', platform: 'web', web_location: '1550101', order_avoided: 'true', wts: Math.floor(Date.now() / 1000) }
  const q = Object.keys(p).sort().map(k => encodeURIComponent(k) + '=' + encodeURIComponent(String(p[k]))).join('&')
  return 'https://api.bilibili.com/x/space/wbi/arc/search?' + q + '&w_rid=' + crypto.createHash('md5').update(q + mixin).digest('hex')
}
try {
  const signed = await wbiSigned()
  log('signed-built', { ok: !!signed })
  if (signed) {
    const ls = await jina(signed)
    const vlist = ls.json?.data?.list?.vlist || []
    log('jina-space-encoded', { status: ls.status, code: ls.json?.code, count: vlist.length, top: vlist[0] ? { bvid: vlist[0].bvid, title: vlist[0].title, created: vlist[0].created } : null })
  }
  const pu = await jina('https://api.bilibili.com/x/player/playurl?bvid=BV1pXm2zgEr9&cid=44490493241&qn=80&fnval=4048&fourk=1&platform=html5&high_quality=1')
  const dash = pu.json?.data?.dash || {}
  const durl = pu.json?.data?.durl || []
  const v0 = (dash.video || [])[0] || {}
  const base = v0.baseUrl || (durl[0] && durl[0].url) || null
  log('jina-playurl-encoded', { status: pu.status, code: pu.json?.code, message: pu.json?.message, hasDash: !!(dash.video || []).length, hasDurl: durl.length, baseHost: base ? new URL(base).host : null })
  if (base) {
    try {
      const r = await fetch(base, { headers: { 'User-Agent': UA, Referer: 'https://www.bilibili.com/', Origin: 'https://www.bilibili.com', Range: 'bytes=0-524287' }, signal: AbortSignal.timeout(35000) })
      const buf = Buffer.from(await r.arrayBuffer())
      log('cdn-range', { status: r.status, bytes: buf.length, type: r.headers.get('content-type'), head: buf.slice(0, 12).toString('hex') })
    } catch (e) { log('cdn-range', { error: String(e && e.message || e).slice(0, 160) }) }
  }
} catch (e) { log('fatal', { error: String(e && e.message || e).slice(0, 200) }) }
fs.writeFileSync('diag4.json', JSON.stringify(out, null, 1))
console.log('DIAG4_WRITTEN')
