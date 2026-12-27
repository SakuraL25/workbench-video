import fs from 'node:fs'
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const JINA = 'https://r.jina.ai/'
const out = { at: new Date().toISOString(), steps: [] }
function log(name, data) { out.steps.push({ name, ...data }); console.log(JSON.stringify({ name, ...data })) }
async function jina(url, len = 1500) {
  const r = await fetch(JINA + url, { headers: { 'User-Agent': UA, 'X-Return-Format': 'text' }, signal: AbortSignal.timeout(40000) })
  const t = await r.text()
  return { status: r.status, text: t, head: t.slice(0, len) }
}
try {
  const view = await jina('https://api.bilibili.com/x/web-interface/view?bvid=BV1pXm2zgEr9', 1200)
  log('jina-view', { status: view.status, head: view.head.replace(/\s+/g, ' ').slice(0, 400) })
  let cid = null
  try {
    const raw = view.text.replace(/^Title:[^\n]*\nURL Source:[^\n]*\nMarkdown Content:\n/, '')
    const j = JSON.parse(raw.slice(raw.indexOf('{')))
    cid = j?.data?.cid || null
  } catch (e) { log('parse-view', { error: String(e && e.message || e).slice(0, 120) }) }
  log('cid', { cid })
  if (cid) {
    const pu = await jina('https://api.bilibili.com/x/player/playurl?bvid=BV1pXm2zgEr9&cid=' + cid + 'qn=80&fnval=4048&fourk=1', 2500)
    log('jina-playurl', { status: pu.status, head: pu.text.replace(/\s+/g, ' ').slice(0, 400) })
    let base = null
    try {
      const raw = pu.text.replace(/^Title:[^\n]*\nURL Source:[^\n]*\nMarkdown Content:\n/, '')
      const j = JSON.parse(raw.slice(raw.indexOf('{')))
      const dash = j?.data?.dash || {}
      const v = (dash.video || [])[0] || {}
      base = v.baseUrl || (dash.durl && dash.durl[0] && dash.durl[0].url) || null
      log('playurl-fields', { code: j?.code, hasDash: !!(dash.video && dash.video.length), durl: !!(dash.durl && dash.durl.length), baseHost: base ? new URL(base).host : null })
    } catch (e) { log('parse-playurl', { error: String(e && e.message || e).slice(0, 140) }) }
    if (base) {
      try {
        const r = await fetch(base, { headers: { 'User-Agent': UA, Referer: 'https://www.bilibili.com/', Range: 'bytes=0-262143' }, signal: AbortSignal.timeout(30000) })
        const buf = Buffer.from(await r.arrayBuffer())
        log('cdn-bytes', { status: r.status, bytes: buf.length, contentType: r.headers.get('content-type'), head: buf.slice(0, 16).toString('hex') })
      } catch (e) { log('cdn-bytes', { error: String(e && e.message || e).slice(0, 160) }) }
    }
  }
} catch (e) { log('fatal', { error: String(e && e.message || e).slice(0, 200) }) }
fs.writeFileSync('diag3.json', JSON.stringify(out, null, 1))
console.log('DIAG3_WRITTEN')
