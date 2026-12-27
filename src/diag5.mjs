import fs from 'node:fs'
import crypto from 'node:crypto'
import { spawnSync } from 'node:child_process'
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const MIXIN = [46,47,18,2,53,8,23,32,15,50,10,31,58,3,45,35,27,43,5,49,33,9,42,19,29,28,14,39,12,38,41,13,37,48,7,16,24,55,40,61,26,17,0,1,60,51,30,4,22,25,54,21,56,59,6,63,57,62,11,36,20,34,44,52]
const cookie = String(process.env.BILI_COOKIE || '').trim()
const out = { at: new Date().toISOString(), steps: [] }
function log(name, data) { out.steps.push({ name, ...data }); console.log(JSON.stringify({ name, ...data })) }
async function jina(target) {
  const r = await fetch('https://r.jina.ai/' + encodeURI(target), { headers: { 'User-Agent': UA, 'X-Return-Format': 'text', 'X-Timeout': '30' }, signal: AbortSignal.timeout(45000) })
  const t = await r.text()
  const i = t.indexOf('{')
  let json = null
  if (i >= 0) { try { json = JSON.parse(t.slice(i)) } catch { /* raw */ } }
  return { status: r.status, json, text: t }
}
async function direct(url, extra = {}) {
  const headers = { 'User-Agent': UA, Referer: 'https://www.bilibili.com/', ...extra }
  if (cookie) headers.Cookie = cookie
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(25000) })
  const t = await r.text()
  let json = null
  try { json = JSON.parse(t) } catch { /* raw */ }
  return { status: r.status, json, text: t }
}
// 1) nav with cookie
const nav = await direct('https://api.bilibili.com/x/web-interface/nav')
log('nav-cookie', { status: nav.status, code: nav.json?.code, isLogin: nav.json?.data?.isLogin, uname: nav.json?.data?.uname || null })
// 2) signed space list, direct with cookie
try {
  const img = String(nav.json?.data?.wbi_img?.img_url || '').split('/').pop().split('.')[0]
  const sub = String(nav.json?.data?.wbi_img?.sub_url || '').split('/').pop().split('.')[0]
  if (img && sub) {
    const raw = img + sub
    const mixin = MIXIN.map(i => raw[i] || '').join('').slice(0, 32)
    const p = { mid: '263155', ps: '30', pn: '1', order: 'pubdate', platform: 'web', web_location: '1550101', order_avoided: 'true', wts: Math.floor(Date.now() / 1000) }
    const q = Object.keys(p).sort().map(k => encodeURIComponent(k) + '=' + encodeURIComponent(String(p[k]))).join('&')
    const w_rid = crypto.createHash('md5').update(q + mixin).digest('hex')
    const url = 'https://api.bilibili.com/x/space/wbi/arc/search?' + q + '&w_rid=' + w_rid
    const directRes = await direct(url, { Referer: 'https://space.bilibili.com/263155/video', Origin: 'https://space.bilibili.com' })
    const vlist = directRes.json?.data?.list?.vlist || []
    log('space-direct-cookie', { status: directRes.status, code: directRes.json?.code, message: directRes.json?.message, count: vlist.length, top: vlist[0] ? { bvid: vlist[0].bvid, title: vlist[0].title, created: vlist[0].created, len: vlist[0].length } : null })
    if (!vlist.length) {
      const j = await jina(url)
      const vl2 = j.json?.data?.list?.vlist || []
      log('space-jina-cookie', { status: j.status, code: j.json?.code, count: vl2.length, top: vl2[0] ? { bvid: vl2[0].bvid, title: vl2[0].title } : null })
    }
  }
} catch (e) { log('space-error', { error: String(e && e.message || e).slice(0, 160) }) }
// 3) playurl direct with cookie
const puDirect = await direct('https://api.bilibili.com/x/player/playurl?bvid=BV1pXm2zgEr9&cid=44490493241&qn=80&fnval=4048&fourk=1', { Referer: 'https://www.bilibili.com/video/BV1pXm2zgEr9/' })
const dd = puDirect.json?.data?.durl || []
const dash = puDirect.json?.data?.dash || {}
log('playurl-direct-cookie', { status: puDirect.status, code: puDirect.json?.code, message: puDirect.json?.message, durl: dd.length, dash: (dash.video || []).length, quality: puDirect.json?.data?.quality, sizes: dd.map(x => x.size) })
// 4) full CDN download test with the durl from jina
try {
  const j = await jina('https://api.bilibili.com/x/player/playurl?bvid=BV1pXm2zgEr9&cid=44490493241&qn=80&fnval=4048&fourk=1')
  const durl = j.json?.data?.durl || []
  const dash = j.json?.data?.dash || {}
  const base = (dash.video || [])[0]?.baseUrl || durl[0]?.url || null
  log('playurl-jina', { code: j.json?.code, durl: durl.length, dash: (dash.video || []).length, host: base ? new URL(base).host : null, size: durl[0]?.size || null })
  if (base) {
    const t0 = Date.now()
    const r = await fetch(base, { headers: { 'User-Agent': UA, Referer: 'https://www.bilibili.com/', Origin: 'https://www.bilibili.com' }, signal: AbortSignal.timeout(120000) })
    const buf = Buffer.from(await r.arrayBuffer())
    log('cdn-full', { status: r.status, bytes: buf.length, ms: Date.now() - t0, type: r.headers.get('content-type'), head: buf.slice(0, 12).toString('hex') })
  }
} catch (e) { log('cdn-full', { error: String(e && e.message || e).slice(0, 180) }) }
// 5) yt-dlp availability with a cookie file
try {
  const cookies = cookie.split(';').map(p => p.trim()).filter(Boolean).map(p => {
    const i = p.indexOf('=')
    return ['.bilibili.com', 'TRUE', '/', 'FALSE', String(Math.floor(Date.now() / 1000 + 15552000)), p.slice(0, i), p.slice(i + 1)].join('\t')
  })
  fs.writeFileSync('bili-cookies.txt', ['# Netscape HTTP Cookie File', ...cookies].join('\n') + '\n')
  const r = spawnSync('yt-dlp', ['--no-warnings', '--no-playlist', '-F', '--cookies', 'bili-cookies.txt', 'https://www.bilibili.com/video/BV1pXm2zgEr9'], { encoding: 'utf8', timeout: 180000 })
  const text = (r.stdout || '') + (r.stderr || '')
  log('ytdlp-with-cookie', { code: r.status, has1080: /1920x1080/.test(text), err: text.split('\n').filter(l => /ERROR|WARNING/i.test(l)).slice(0, 2).join(' | ').slice(0, 200) })
} catch (e) { log('ytdlp-with-cookie', { error: String(e && e.message || e).slice(0, 160) }) }
fs.writeFileSync('diag5.json', JSON.stringify(out, null, 1))
console.log('DIAG5_WRITTEN')
