import crypto from 'node:crypto'
import fs from 'node:fs'
import { decodeEntities, parseDuration, sleep, truncate } from './util.mjs'

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const MIXIN_TAB = [46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52]
const wbiCache = { at: 0, img: '', sub: '' }
const DYNAMIC_FEATURES = 'itemOpusStyle,listOnlyfans,opusBigCover,onlyfansVote,forwardListHidden,decorationCard,commentsNewVersion,onlyfansAssetsV2,ugcDelete,onlyfansQaCard'
// 用户要的是「B站动态」提醒：视频投稿（AV）、直播、合集更新等不算，避免和视频
const DYNAMIC_SKIP_PREFIXES = [
  'DYNAMIC_TYPE_NONE', 'DYNAMIC_TYPE_AV', 'DYNAMIC_TYPE_PGC', 'DYNAMIC_TYPE_COURSES',
  'DYNAMIC_TYPE_LIVE', 'DYNAMIC_TYPE_UGC_SEASON', 'DYNAMIC_TYPE_AD', 'DYNAMIC_TYPE_APPLET',
  'DYNAMIC_TYPE_SUBSCRIPTION', 'DYNAMIC_TYPE_BANNER',
]

async function fetchJson(url, opts = {}) {
  const r = await fetch(url, { headers: opts.headers, signal: AbortSignal.timeout(opts.timeoutMs || 25000) })
  const text = await r.text()
  let json = null
  try { json = JSON.parse(text) } catch { /* not json */ }
  if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + text.slice(0, 120))
  if (!json) throw new Error('返回不是 JSON：' + text.slice(0, 120))
  return json
}

export function normalizeCookie(raw) {
  const s = String(raw || '').trim().replace(/[\r\n]+/g, ' ')
  if (!s) return ''
  const out = []
  for (const p of s.split(';')) {
    const t = p.trim()
    const i = t.indexOf('=')
    if (i <= 0) continue
    out.push(t.slice(0, i) + '=' + t.slice(i + 1))
  }
  return out.join('; ')
}

async function getWbiKeys(cookie) {
  if (wbiCache.img && wbiCache.sub && Date.now() - wbiCache.at < 15 * 60 * 1000) return { img: wbiCache.img, sub: wbiCache.sub }
  const headers = { 'User-Agent': UA, Referer: 'https://www.bilibili.com/', Accept: 'application/json, text/plain, */*' }
  if (cookie) headers.Cookie = cookie
  const j = await fetchJson('https://api.bilibili.com/x/web-interface/nav', { headers })
  const img = String(j?.data?.wbi_img?.img_url || '').split('/').pop().split('.')[0]
  const sub = String(j?.data?.wbi_img?.sub_url || '').split('/').pop().split('.')[0]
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
  return query + '&w_rid=' + crypto.createHash('md5').update(query + mixin).digest('hex')
}

function mapVideo(v) {
  const id = String(v.bvid || v.bv_id || '').trim()
  if (!id) return null
  const createdSec = Number(v.created ?? v.pubdate ?? v.ctime ?? 0)
  const publishedTs = Number.isFinite(createdSec) && createdSec > 0 ? createdSec * 1000 : null
  return {
    platform: 'bilibili',
    id,
    key: 'bili:' + id,
    title: decodeEntities(String(v.title || id)).replace(/\s+/g, ' ').trim(),
    url: 'https://www.bilibili.com/video/' + id + '/',
    publishedAt: publishedTs ? new Date(publishedTs).toISOString() : null,
    publishedTs,
    durationSec: parseDuration(v.duration ?? v.length),
    author: String(v.author || v.owner?.name || '').trim(),
    ownerMid: v.owner?.mid != null ? String(v.owner.mid) : (v.mid != null ? String(v.mid) : null),
  }
}

async function listViaWbi(mid, cookie, pn = 1) {
  const keys = await getWbiKeys(cookie)
  const query = signParams({ mid: String(mid), ps: '30', pn: String(pn), order: 'pubdate', platform: 'web', web_location: '1550101', order_avoided: 'true' }, keys.img, keys.sub)
  const j = await fetchJson('https://api.bilibili.com/x/space/wbi/arc/search?' + query, {
    headers: {
      'User-Agent': UA,
      Referer: 'https://space.bilibili.com/' + mid + '/video',
      Origin: 'https://space.bilibili.com',
      Accept: 'application/json, text/plain, */*',
      'Accept-Language': 'zh-CN,zh;q=0.9',
      ...(cookie ? { Cookie: cookie } : {}),
    },
  })
  if (j.code !== 0) {
    const hint = j.code === -352 ? '（B 站风控：cookie 无效或缺失）' : (j.code === -101 ? '（需要登录 cookie）' : '')
    throw new Error('B 站列表接口 ' + j.code + '：' + (j.message || '') + hint)
  }
  const vlist = j?.data?.list?.vlist || []
  return { list: vlist.map(mapVideo).filter(Boolean), total: Number(j?.data?.page?.count || 0) }
}

function isPostDynamic(type) {
  const t = String(type || '')
  if (!t) return false
  return !DYNAMIC_SKIP_PREFIXES.some(p => t === p || t.startsWith(p + '_'))
}

function isVideoDynamic(type) {
  const t = String(type || '')
  return t === 'DYNAMIC_TYPE_AV' || t.startsWith('DYNAMIC_TYPE_AV_')
}

function dynamicTextOf(item) {
  const d = item?.modules?.module_dynamic || {}
  const parts = [
    d?.desc?.text,
    d?.major?.opus?.summary?.text,
    d?.major?.opus?.title,
    d?.major?.article?.title,
    d?.major?.archive?.title,
    d?.major?.draw?.items?.[0]?.description,
  ]
  for (const x of parts) {
    const s = decodeEntities(String(x || '')).replace(/\s+/g, ' ').trim()
    if (s) return truncate(s, 160)
  }
  return ''
}

function dynamicUrlOf(item) {
  const jump = String(item?.basic?.jump_url || '').trim()
  if (jump) return jump.startsWith('//') ? 'https:' + jump : jump
  const id = String(item?.id_str || '').trim()
  return id ? 'https://t.bilibili.com/' + id : ''
}

function mapDynamic(item) {
  const author = item?.modules?.module_author || {}
  const sec = Number(author.pub_ts || 0)
  const id = String(item?.id_str || '').trim()
  return {
    id,
    type: String(item?.type || ''),
    title: dynamicTextOf(item),
    url: dynamicUrlOf(item),
    publishedAt: Number.isFinite(sec) && sec > 0 ? new Date(sec * 1000).toISOString() : null,
    publishedTs: Number.isFinite(sec) && sec > 0 ? sec * 1000 : null,
  }
}

function mapVideoDynamic(item) {
  const d = item?.modules?.module_dynamic || {}
  const archive = d?.major?.archive || {}
  let bvid = String(archive.bvid || archive.bv_id || '').trim()
  if (!bvid) {
    const m = String(item?.basic?.jump_url || '').match(/BV[0-9A-Za-z]{10,}/)
    if (m) bvid = m[0]
  }
  if (!bvid) return null
  const author = item?.modules?.module_author || {}
  const sec = Number(author.pub_ts || 0)
  const publishedTs = Number.isFinite(sec) && sec > 0 ? sec * 1000 : null
  const title = decodeEntities(String(archive.title || dynamicTextOf(item) || bvid)).replace(/\s+/g, ' ').trim()
  const durRaw = archive.duration_text ?? archive.duration
  const durationSec = durRaw != null && durRaw !== '' ? parseDuration(durRaw) : null
  return {
    platform: 'bilibili',
    id: bvid,
    key: 'bili:' + bvid,
    title,
    url: 'https://www.bilibili.com/video/' + bvid + '/',
    publishedAt: publishedTs ? new Date(publishedTs).toISOString() : null,
    publishedTs,
    durationSec,
  }
}

// 2026-12-30 用户说明：B站列表为空是正常的（发了之后隐藏），目标是在隐藏前抓下来。
// 空间动态里除普通动态外，AV 视频动态也作为视频候选（B站列表看不到时兜底）；普通动态仍只统计非视频。
// 用 GitHub Actions 已有的 BILI_COOKIE + WBI 签名请求空间动态。
async function fetchBilibiliDynamicItems(creator, opts = {}) {
  const mid = String(creator.mid || creator.id || '').replace(/^bili:/, '').replace(/\D/g, '')
  if (!mid) throw new Error('B 站博主缺少 mid')
  const cookie = normalizeCookie(opts.cookie)
  if (!cookie) throw new Error('B 站动态监测需要登录 cookie（BILI_COOKIE 未配置）')
  const keys = await getWbiKeys(cookie)
  const query = signParams({
    host_mid: mid,
    offset: '',
    timezone_offset: '-480',
    platform: 'web',
    web_location: '333.1387',
    features: DYNAMIC_FEATURES,
  }, keys.img, keys.sub)
  const headers = {
    'User-Agent': UA,
    Referer: 'https://space.bilibili.com/' + mid + '/dynamic',
    Origin: 'https://space.bilibili.com',
    Accept: 'application/json, text/plain, */*',
    'Accept-Language': 'zh-CN,zh;q=0.9',
    Cookie: cookie,
  }
  let lastErr = null
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const j = await fetchJson('https://api.bilibili.com/x/polymer/web-dynamic/v1/feed/space?' + query, { headers })
      if (j.code !== 0) {
        const hint = j.code === -352 ? '（风控，cookie 可能失效）' : (j.code === -101 ? '（需要登录 cookie）' : '')
        throw new Error('B 站动态接口 ' + j.code + '：' + (j.message || '') + hint)
      }
      return Array.isArray(j?.data?.items) ? j.data.items : []
    } catch (e) {
      lastErr = e
      await sleep(1500 * (attempt + 1))
    }
  }
  throw new Error('读取 B 站动态失败：' + (lastErr && lastErr.message ? lastErr.message : String(lastErr)))
}

function mapPostDynamics(items) {
  return items
    .filter(it => it && isPostDynamic(it.type))
    .map(mapDynamic)
    .filter(it => it.id && it.publishedTs && it.url)
}

function mapVideoDynamics(items) {
  return items
    .filter(it => it && isVideoDynamic(it.type))
    .map(mapVideoDynamic)
    .filter(it => it && it.id && it.publishedTs)
}

export async function listBilibiliDynamics(creator, opts = {}) {
  return mapPostDynamics(await fetchBilibiliDynamicItems(creator, opts))
}

export async function listBilibiliVideoDynamics(creator, opts = {}) {
  return mapVideoDynamics(await fetchBilibiliDynamicItems(creator, opts))
}

export async function listBilibiliFeed(creator, opts = {}) {
  const items = await fetchBilibiliDynamicItems(creator, opts)
  return { posts: mapPostDynamics(items), videos: mapVideoDynamics(items) }
}

export function parseBvidFromText(text) {
  const m = String(text || '').match(/BV[0-9A-Za-z]{10,}/)
  return m ? m[0] : null
}

// 2026-12-30 用户要求「一键下载」：翻页列出这个 UP 的全部投稿（30 条/页，按发布时间倒序）。
// 和 listBilibili 的区别：那个只拿第一页（每天监测只要最新 30 条就够），这个要全部。
export async function listBilibiliAll(creator, opts = {}) {
  const mid = String(creator.mid || creator.id || '').replace(/^bili:/, '').replace(/\D/g, '')
  if (!mid) throw new Error('B 站博主缺少 mid')
  const cookie = normalizeCookie(opts.cookie)
  let first = null
  let lastErr = null
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      first = await listViaWbi(mid, cookie, 1)
      lastErr = null
      break
    } catch (e) {
      lastErr = e
      if (attempt === 0 && !cookie) throw new Error('B 站需要登录 cookie（BILI_COOKIE 未配置），匿名访问会被风控')
      await sleep(1500 * (attempt + 1))
    }
  }
  if (!first) throw new Error('B 站列表失败：' + (lastErr && lastErr.message ? lastErr.message : String(lastErr)))
  if (!first.list.length) throw new Error('B 站列表为空')
  const total = Number(first.total || 0)
  const byId = new Map()
  for (const v of first.list) byId.set(v.id, v)
  // 保险：最多翻 200 页（6000 条），避免异常账号把任务拖死
  const pages = Math.min(200, Math.max(1, Math.ceil(total / 30)))
  for (let pn = 2; pn <= pages; pn++) {
    await sleep(350)
    let page = null
    let pageErr = null
    for (let attempt = 0; attempt < 3; attempt++) {
      try { page = await listViaWbi(mid, cookie, pn); pageErr = null; break }
      catch (e) { pageErr = e; await sleep(1200 * (attempt + 1)) }
    }
    if (!page) throw new Error('B 站第 ' + pn + ' 页列表失败：' + (pageErr && pageErr.message ? pageErr.message : String(pageErr)))
    if (!page.list.length) break
    for (const v of page.list) byId.set(v.id, v)
  }
  return { videos: [...byId.values()], total }
}

export async function listBilibili(creator, opts = {}) {
  const mid = String(creator.mid || creator.id || '').replace(/^bili:/, '').replace(/\D/g, '')
  if (!mid) throw new Error('B 站博主缺少 mid')
  const cookie = normalizeCookie(opts.cookie)
  let lastErr = null
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const { list } = await listViaWbi(mid, cookie)
      return list
    } catch (e) {
      lastErr = e
      const msg = e && e.message ? e.message : String(e)
      if (attempt === 0 && !cookie) throw new Error('B 站需要登录 cookie（BILI_COOKIE 未配置），匿名访问会被风控')
      await sleep(1500 * (attempt + 1))
    }
  }
  throw new Error('B 站列表失败：' + (lastErr && lastErr.message ? lastErr.message : String(lastErr)))
}

export async function fetchBilibiliView(bvid, opts = {}) {
  const cookie = normalizeCookie(opts.cookie)
  const headers = { 'User-Agent': UA, Referer: 'https://www.bilibili.com/', Accept: 'application/json, text/plain, */*' }
  if (cookie) headers.Cookie = cookie
  let lastErr = null
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const j = await fetchJson('https://api.bilibili.com/x/web-interface/view?bvid=' + encodeURIComponent(bvid), { headers })
      if (j.code !== 0) throw new Error('B 站视频接口 ' + j.code + '：' + (j.message || ''))
      const v = mapVideo(j.data || {})
      if (!v) throw new Error('B 站视频接口没有返回数据')
      return v
    } catch (e) {
      lastErr = e
      await sleep(1200 * (attempt + 1))
    }
  }
  throw new Error('读取 B 站视频失败：' + (lastErr && lastErr.message ? lastErr.message : String(lastErr)))
}

export function writeCookieFile(cookieText, filePath) {
  const cookie = normalizeCookie(cookieText)
  if (!cookie) return null
  const expires = Math.floor(Date.now() / 1000 + 15552000)
  const lines = ['# Netscape HTTP Cookie File']
  for (const part of cookie.split('; ')) {
    const i = part.indexOf('=')
    if (i <= 0) continue
    lines.push(['.bilibili.com', 'TRUE', '/', 'FALSE', String(expires), part.slice(0, i), part.slice(i + 1)].join('\t'))
  }
  fs.writeFileSync(filePath, lines.join('\n') + '\n', 'utf8')
  return filePath
}
