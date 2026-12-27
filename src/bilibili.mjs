import crypto from 'node:crypto'
import { decodeEntities, parseDuration, runProcess, sleep } from './util.mjs'

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const MIXIN_TAB = [46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52]
const wbiCache = { at: 0, img: '', sub: '', buvid: '', buvidAt: 0 }

async function fetchJson(url, opts = {}) {
  const r = await fetch(url, { headers: opts.headers, signal: AbortSignal.timeout(opts.timeoutMs || 20000) })
  const text = await r.text()
  let json = null
  try { json = JSON.parse(text) } catch { /* ignore */ }
  if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + text.slice(0, 120))
  if (!json) throw new Error('返回不是 JSON：' + text.slice(0, 120))
  return json
}

async function getBuvid() {
  if (wbiCache.buvid && Date.now() - wbiCache.buvidAt < 30 * 60 * 1000) return wbiCache.buvid
  try {
    const j = await fetchJson('https://api.bilibili.com/x/frontend/finger/spi', { headers: { 'User-Agent': UA } })
    wbiCache.buvid = String(j?.data?.b_3 || '')
    wbiCache.buvidAt = Date.now()
  } catch { /* buvid 拿不到就匿名请求 */ }
  return wbiCache.buvid
}

async function buildCookie(baseCookie) {
  const base = String(baseCookie || '').trim().replace(/;\s*$/, '')
  const buvid = await getBuvid()
  const parts = []
  if (base) parts.push(base)
  if (buvid && !/buvid3=/.test(base)) parts.push('buvid3=' + buvid)
  return parts.join('; ')
}

async function getWbiKeys(cookie) {
  if (wbiCache.img && wbiCache.sub && Date.now() - wbiCache.at < 15 * 60 * 1000) return { img: wbiCache.img, sub: wbiCache.sub }
  const headers = { 'User-Agent': UA, 'Referer': 'https://www.bilibili.com/' }
  if (cookie) headers.Cookie = cookie
  const j = await fetchJson('https://api.bilibili.com/x/web-interface/nav', { headers })
  const imgUrl = String(j?.data?.wbi_img?.img_url || '')
  const subUrl = String(j?.data?.wbi_img?.sub_url || '')
  const img = imgUrl.split('/').pop().split('.')[0]
  const sub = subUrl.split('/').pop().split('.')[0]
  if (!img || !sub) throw new Error('B 站没有返回 WBI 密钥')
  wbiCache.img = img
  wbiCache.sub = sub
  wbiCache.at = Date.now()
  return { img, sub }
}

function signParams(params, img, sub) {
  const raw = img + sub
  if (raw.length < 64) throw new Error('WBI 密钥长度异常')
  const mixin = MIXIN_TAB.map(i => raw[i] || '').join('').slice(0, 32)
  const p = { ...params, wts: Math.floor(Date.now() / 1000) }
  const query = Object.keys(p).sort().map(k => encodeURIComponent(k) + '=' + encodeURIComponent(String(p[k]).replace(/[!'()*]/g, ''))).join('&')
  const w_rid = crypto.createHash('md5').update(query + mixin).digest('hex')
  return query + '&w_rid=' + w_rid
}

function headersFor(mid, cookie) {
  const h = {
    'User-Agent': UA,
    'Referer': 'https://space.bilibili.com/' + mid + '/video',
    'Origin': 'https://space.bilibili.com',
    'Accept': 'application/json, text/plain, */*',
    'Accept-Language': 'zh-CN,zh;q=0.9',
  }
  if (cookie) h.Cookie = cookie
  return h
}

function mapVideo(v) {
  const id = String(v.bvid || v.bv_id || '').trim()
  if (!id) return null
  const createdSec = Number(v.created ?? v.pubdate ?? v.ctime ?? 0)
  const publishedTs = Number.isFinite(createdSec) && createdSec > 0 ? createdSec * 1000 : null
  const author = String(v.author || v.owner?.name || '').trim()
  return {
    platform: 'bilibili',
    id,
    key: 'bili:' + id,
    title: decodeEntities(String(v.title || id)).replace(/\s+/g, ' ').trim(),
    url: 'https://www.bilibili.com/video/' + id + '/',
    publishedAt: publishedTs ? new Date(publishedTs).toISOString() : null,
    publishedTs,
    durationSec: parseDuration(v.duration ?? v.length),
    author,
    ownerMid: v.owner?.mid != null ? String(v.owner.mid) : (v.mid != null ? String(v.mid) : null),
  }
}

async function listViaWbi(mid, baseCookie) {
  const cookie = await buildCookie(baseCookie)
  const keys = await getWbiKeys(cookie)
  const query = signParams({ mid: String(mid), ps: '30', pn: '1', order: 'pubdate', platform: 'web', web_location: '1550101', order_avoided: 'true' }, keys.img, keys.sub)
  const j = await fetchJson('https://api.bilibili.com/x/space/wbi/arc/search?' + query, { headers: headersFor(mid, cookie) })
  if (j.code !== 0) throw new Error('B 站列表接口 ' + j.code + '：' + (j.message || ''))
  const vlist = j?.data?.list?.vlist || []
  return vlist.map(mapVideo).filter(Boolean)
}

async function listViaYtDlp(mid, baseCookie, ytDlp) {
  const cookie = await buildCookie(baseCookie)
  const args = ['--no-warnings', '--no-progress', '--playlist-end', '30', '--print', '%(id)s\t%(title)s\t%(timestamp)s\t%(duration)s']
  if (cookie) args.push('--add-header', 'Cookie:' + cookie, '--add-header', 'Referer:https://www.bilibili.com/')
  args.push('https://space.bilibili.com/' + mid + '/video')
  const { stdout } = await runProcess(ytDlp, args, { timeoutMs: 5 * 60 * 1000 })
  const list = []
  const seen = new Set()
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line) continue
    const parts = line.split('\t')
    const rawId = String(parts.shift() || '').replace(/_p\d+$/, '')
    const title = String(parts.shift() || '').trim()
    const ts = parts.shift()
    const dur = parts.shift()
    if (!rawId || !/^BV[0-9A-Za-z]+$/.test(rawId) || seen.has(rawId)) continue
    seen.add(rawId)
    const tsNum = Number(ts)
    const publishedTs = Number.isFinite(tsNum) && tsNum > 0 ? tsNum * 1000 : null
    list.push({
      platform: 'bilibili',
      id: rawId,
      key: 'bili:' + rawId,
      title: decodeEntities(title || rawId).replace(/\s+/g, ' ').trim(),
      url: 'https://www.bilibili.com/video/' + rawId + '/',
      publishedAt: publishedTs ? new Date(publishedTs).toISOString() : null,
      publishedTs,
      durationSec: parseDuration(dur),
      author: '',
      ownerMid: String(mid),
    })
  }
  if (!list.length) throw new Error('yt-dlp 没有列出任何视频')
  return list
}

export function parseBvidFromText(text) {
  const m = String(text || '').match(/BV[0-9A-Za-z]{10,}/)
  return m ? m[0] : null
}

export async function listBilibili(creator, opts = {}) {
  const mid = String(creator.mid || creator.id || '').replace(/^bili:/, '').replace(/\D/g, '')
  if (!mid) throw new Error('B 站博主缺少 mid')
  const baseCookie = opts.cookie || ''
  const errors = []
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await listViaWbi(mid, baseCookie)
    } catch (e) {
      const msg = e && e.message ? e.message : String(e)
      errors.push(msg)
      if (msg.includes('412') || msg.includes('request was banned') || msg.includes('Precondition Failed')) {
        throw new Error('B 站风控 412：匿名访问被拒；请在 GitHub Actions Secrets 配置 BILI_COOKIE（浏览器登录后的 Cookie 字符串）后重试')
      }
      await sleep(1500 * (attempt + 1))
    }
  }
  if (opts.ytDlp) {
    try {
      return await listViaYtDlp(mid, baseCookie, opts.ytDlp)
    } catch (e) {
      errors.push(e && e.message ? e.message : String(e))
    }
  }
  throw new Error('B 站列表失败：' + errors.slice(-2).join(' / '))
}

export async function fetchBilibiliView(bvid, opts = {}) {
  let lastErr = null
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const headers = { 'User-Agent': UA, 'Referer': 'https://www.bilibili.com/', 'Accept': 'application/json, text/plain, */*' }
      if (opts.cookie) headers.Cookie = await buildCookie(opts.cookie)
      const j = await fetchJson('https://api.bilibili.com/x/web-interface/view?bvid=' + encodeURIComponent(bvid), { headers })
      if (j.code !== 0) throw new Error('B 站视频接口 ' + j.code + '：' + (j.message || ''))
      const v = mapVideo(j.data || {})
      if (!v) throw new Error('B 站视频接口没有返回数据')
      return v
    } catch (e) {
      lastErr = e
      await sleep(1500 * (attempt + 1))
    }
  }
  throw new Error('读取 B 站视频失败：' + (lastErr && lastErr.message ? lastErr.message : String(lastErr)))
}
