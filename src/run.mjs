import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { dateKey, todayKey, readJson, readJsonIfExists, writeJson, formatBytes, sanitizeError, truncate } from './util.mjs'
import { listBilibili, listBilibiliAll, listBilibiliFeed, fetchBilibiliView, parseBvidFromText, writeCookieFile } from './bilibili.mjs'
import { listYouTube, fetchYoutubeOEmbed, youtubeIdFromText } from './youtube.mjs'
import { connectTelegram, parseProxy, findChannel, scanSavedParts, scanIsComplete, sendVideoPart } from './telegram.mjs'
import { downloadVideo, splitToFit, buildCaption } from './media.mjs'
import { downloadViaBrowser } from './youtube-browser.mjs'

const ROOT = process.env.REPO_ROOT || process.cwd()
const CONFIG = readJson(path.join(ROOT, 'config.json'))
const WATCHLIST = readJson(path.join(ROOT, 'watchlist.json'))
const STATE_FILE = path.join(ROOT, 'state.json')
const STATUS_FILE = path.join(ROOT, 'status.json')
const BACKFILL_FILE = path.join(ROOT, 'backfill.json')
const DRY_RUN = process.env.DRY_RUN === '1'

function log(...args) {
  console.log('[' + new Date().toISOString() + ']', ...args)
}

function normalizeState(s) {
  if (!s || typeof s !== 'object') s = {}
  if (!s.saved || typeof s.saved !== 'object') s.saved = {}
  if (!s.failures || typeof s.failures !== 'object') s.failures = {}
  if (!s.creators || typeof s.creators !== 'object') s.creators = {}
  s.version = s.version || 1
  return s
}

function creatorIdOf(c) {
  if (c.id) return String(c.id)
  if (c.platform === 'bilibili') return 'bili:' + String(c.mid || '').replace(/\D/g, '')
  if (c.platform === 'youtube') return 'yt:' + String(c.channelId || '')
  return String(c.platform || 'creator') + ':' + String(c.name || '')
}

function creatorSinceDate(c) {
  if (typeof c.since === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(c.since.trim())) return c.since.trim()
  const t = Date.parse(c.since || '')
  return Number.isFinite(t) ? dateKey(t) : todayKey()
}

function savedEntry(video, telegram, totalBytes) {
  return {
    key: video.key,
    platform: video.platform,
    id: video.id,
    title: video.title,
    url: video.url,
    creatorId: video.creatorId || null,
    creatorName: video.creatorName || video.author || null,
    publishedAt: video.publishedAt || null,
    publishedTs: video.publishedTs || null,
    durationSec: video.durationSec || null,
    savedAt: new Date().toISOString(),
    bytes: Number(totalBytes) || 0,
    telegram,
  }
}

function savedFromScan(video, rec) {
  const telegram = Object.keys(rec.parts).map(Number).sort((a, b) => a - b).map(n => {
    const p = rec.parts[n]
    return { part: n, messageId: p.messageId, url: p.url, bytes: Number(p.bytes) || 0 }
  })
  const entry = savedEntry(video, telegram, telegram.reduce((sum, p) => sum + (p.bytes || 0), 0))
  entry.recovered = true
  return entry
}

async function main() {
  const now = Date.now()
  const today = todayKey(now)
  const apiId = Number(process.env.TG_API_ID || 0)
  const apiHash = String(process.env.TG_API_HASH || '')
  const session = String(process.env.TG_SESSION || '')
  if (!DRY_RUN && (!apiId || !apiHash || !session)) throw new Error('缺少 Telegram secrets：TG_API_ID / TG_API_HASH / TG_SESSION')
  const channelId = String(process.env.TG_CHANNEL || CONFIG.telegram?.channelId || '5964991906')
  const channelTitle = String(CONFIG.telegram?.title || 'workbench-video')
  const ytDlp = process.env.YTDLP_PATH || 'yt-dlp'
  const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg'
  const ffprobe = process.env.FFPROBE_PATH || 'ffprobe'
  const biliCookie = String(process.env.BILI_COOKIE || '').replace(/[\r\n]+/g, ' ').trim()
  // YouTube 从机房 IP 取不到流；配住宅出口代理才能下（https:// 或 socks5://）
  const ytProxy = String(process.env.YT_PROXY || '').trim()
  const ytPython = String(process.env.YT_PYTHON || 'python3')
  let cookieTmpDir = null
  let ytCookieFile = null
  let biliCookieFile = null
  if (process.env.YT_COOKIES_B64) {
    cookieTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wbv-cookie-'))
    ytCookieFile = path.join(cookieTmpDir, 'cookies.txt')
    fs.writeFileSync(ytCookieFile, Buffer.from(String(process.env.YT_COOKIES_B64).replace(/\s+/g, ''), 'base64'))
  }
  if (biliCookie) {
    cookieTmpDir = cookieTmpDir || fs.mkdtempSync(path.join(os.tmpdir(), 'wbv-cookie-'))
    biliCookieFile = writeCookieFile(biliCookie, path.join(cookieTmpDir, 'bili-cookies.txt'))
  }

  const state = normalizeState(readJsonIfExists(STATE_FILE, { version: 1, saved: {}, failures: {}, creators: {} }))
  const beforeSnapshot = JSON.stringify({ saved: state.saved, failures: state.failures, creators: state.creators })
  // 2026-12-30「一键下载」：backfill.json 里的每个 job = 把这个 UP 的全部投稿都存到 Telegram。
  // 信息站的「一键下载」按钮会写这个文件并 dispatch；每跑一轮处理一部分，全部处理完自动标记 done。
  const backfillDoc = readJsonIfExists(BACKFILL_FILE, { version: 1, jobs: [] })
  const backfillJobs = Array.isArray(backfillDoc.jobs) ? backfillDoc.jobs : []
  const runStartedAt = Date.now()
  const creators = (WATCHLIST.creators || []).filter(c => c && c.enabled !== false)
  if (!creators.length) throw new Error('watchlist.json 里没有启用的博主')

  let tgClient = null
  let tgEntity = null
  let scan = {}
  let fatalError = null
  let listings = []
  let queue = []
  let savedThisRun = 0
  let backfillSavedThisRun = 0
  let downloadConcurrency = 1

  try {
    for (const c of creators) {
      const cid = creatorIdOf(c)
      const meta = state.creators[cid] || (state.creators[cid] = { lastError: null })
      const info = { id: cid, creator: c, list: [], dynamics: [], error: null, dynamicsError: null, checkedAt: new Date().toISOString() }
      try {
        const rawList = c.platform === 'bilibili'
          ? await listBilibili(c, { cookie: biliCookie, ytDlp })
          : c.platform === 'youtube'
            ? await listYouTube(c)
            : (() => { throw new Error('不支持的平台：' + c.platform) })()
        const dedup = new Map()
        for (const v of rawList || []) {
          if (!v || !v.id) continue
          const key = v.key || (v.platform + ':' + v.id)
          dedup.set(key, { ...v, key, creatorId: cid, creatorName: c.name || v.author || cid })
        }
        info.list = [...dedup.values()].sort((a, b) => (b.publishedTs || 0) - (a.publishedTs || 0))
        meta.lastError = null
      } catch (e) {
        info.error = sanitizeError(e)
        meta.lastError = info.error
        log('[' + cid + '] 列表失败：' + info.error)
      }
      if (!info.error) {
        const todayCount = info.list.filter(v => v.publishedTs && dateKey(v.publishedTs) === today).length
        log('[' + cid + '] ' + (c.name || cid) + '：抓到 ' + info.list.length + ' 条，今日 ' + todayCount + ' 条')
      }
      if (c.platform === 'bilibili') {
        try {
          const feed = await listBilibiliFeed(c, { cookie: biliCookie })
          info.dynamics = feed.posts || []
          let fromDynamics = 0
          for (const v of feed.videos || []) {
            if (!v || !v.id) continue
            const vv = { ...v, key: v.key || ('bili:' + v.id), creatorId: cid, creatorName: c.name || v.author || cid }
            if (!info.list.some(x => x.key === vv.key)) { info.list.push(vv); fromDynamics++ }
          }
          if (fromDynamics) {
            info.list.sort((a, b) => (b.publishedTs || 0) - (a.publishedTs || 0))
            log('[' + cid + '] 从 B站动态补到视频 ' + fromDynamics + ' 条')
          }
        } catch (e) {
          info.dynamicsError = sanitizeError(e)
          log('[' + cid + '] 动态检查失败：' + info.dynamicsError)
        }
        const todayDynamics = info.dynamics.filter(d => d.publishedTs && dateKey(d.publishedTs) === today)
        if (!info.dynamicsError) log('[' + cid + '] 动态：今日 ' + todayDynamics.length + ' 条')
      }
      listings.push(info)
    }

    const eligible = []
    for (const info of listings) {
      if (info.error) continue
      const sinceDate = creatorSinceDate(info.creator)
      for (const v of info.list) {
        if (!v.publishedTs) continue
        if (dateKey(v.publishedTs) < sinceDate) continue
        if (state.saved[v.key]) continue
        eligible.push(v)
      }
    }
    eligible.sort((a, b) => (a.publishedTs || 0) - (b.publishedTs || 0))
    const maxAttempts = Number(CONFIG.maxAttempts || 5)
    const candidates = eligible.filter(v => Number(state.failures[v.key]?.attempts || 0) < maxAttempts)
    log('待归档候选 ' + candidates.length + ' 条（跳过已保存/已超重试上限）')

    // —— 一键下载：把 backfill 任务里每个 UP 的全部投稿都列出来（翻页；只算还没存的）——
    const backfillData = []
    for (const job of backfillJobs) {
      if (!job) continue
      const mid = String(job.mid || '').replace(/\D/g, '')
      const cid = 'bili:' + mid
      if (job.done) {
        backfillData.push({ job, id: cid, mid, name: job.name || ('B站 ' + mid), videos: null, done: true, error: null })
        continue
      }
      if (!mid) {
        backfillData.push({ job, id: 'bili:', mid: '', name: job.name || 'B站', videos: [], done: false, error: '缺少 mid' })
        continue
      }
      try {
        const all = await listBilibiliAll({ platform: 'bilibili', mid, name: job.name }, { cookie: biliCookie })
        const videos = all.videos.map(v => ({ ...v, key: v.key || ('bili:' + v.id), creatorId: cid, creatorName: job.name || v.author || cid }))
        delete job.lastError
        backfillData.push({ job, id: cid, mid, name: job.name || videos[0]?.author || cid, videos, done: false, error: null })
        log('[backfill ' + cid + '] 全量投稿 ' + videos.length + ' 条（接口总数 ' + all.total + '）')
      } catch (e) {
        const err = sanitizeError(e)
        job.lastError = err
        backfillData.push({ job, id: cid, mid, name: job.name || ('B站 ' + mid), videos: [], done: false, error: err })
        log('[backfill ' + cid + '] 全量列表失败：' + err)
      }
    }
    const backfillVideos = []
    for (const item of backfillData) {
      if (item.error || !item.videos) continue
      for (const v of item.videos) {
        if (state.saved[v.key]) continue
        if (Number(state.failures[v.key]?.attempts || 0) >= maxAttempts) continue
        if (backfillVideos.some(x => x.key === v.key)) continue
        backfillVideos.push(v)
      }
    }
    backfillVideos.sort((a, b) => (a.publishedTs || 0) - (b.publishedTs || 0))
    if (backfillData.filter(x => !x.done).length) log('一键下载待处理 ' + backfillVideos.length + ' 条（' + backfillData.filter(x => !x.done && !x.error).length + ' 个 UP）')

    const forced = []
    if (!DRY_RUN) {
      const tokens = String(process.env.FORCE_VIDEO || '').split(/[\s,]+/).map(x => x.trim()).filter(Boolean)
      for (const token of tokens) {
        try {
          const v = await resolveForced(token, creators)
          if (!v) continue
          if (state.saved[v.key]) { log('[force] 已保存，跳过：' + v.key); continue }
          if (forced.some(x => x.key === v.key)) continue
          forced.push(v)
        } catch (e) {
          log('[force] 无法解析 ' + token + '：' + sanitizeError(e))
        }
      }
    }

    if (!DRY_RUN && (forced.length || candidates.length || backfillVideos.length)) {
      try {
        tgClient = await connectTelegram({ apiId, apiHash, session, proxy: parseProxy(process.env.TG_PROXY) })
        tgEntity = await findChannel(tgClient, channelId, channelTitle)
        scan = await scanSavedParts(tgClient, tgEntity, channelId, Number(CONFIG.recentMessagesToScan || 300))
        for (const v of [...candidates, ...forced, ...backfillVideos]) {
          if (state.saved[v.key]) continue
          const rec = scan[v.key]
          if (rec && scanIsComplete(rec)) {
            state.saved[v.key] = savedFromScan(v, rec)
            delete state.failures[v.key]
            log('[' + v.key + '] Telegram 中已有完整视频，已恢复记录')
          }
        }
      } catch (e) {
        fatalError = e
        log('Telegram 连接/扫描失败：' + sanitizeError(e))
      }
    }

    if (!DRY_RUN && tgClient) {
      // 手动强制最优先；然后日常监测（最多 maxVideosPerRun 条）；最后一键下载（默认不设固定条数上限，
      // 由 runBudgetMinutes 时间闸门决定这一轮跑多少；跑满时间后自动接下一轮）
      for (const v of forced) {
        if (!state.saved[v.key]) queue.push(v)
      }
      let normalCount = 0
      const normalLimit = Number(CONFIG.maxVideosPerRun || 2)
      for (const v of candidates) {
        if (state.saved[v.key]) continue
        if (queue.some(x => x.key === v.key)) continue
        if (normalCount >= normalLimit) break
        queue.push(v)
        normalCount++
      }
      let backfillCount = 0
      const backfillLimit = Number(CONFIG.backfillVideosPerRun || 0)
      for (const v of backfillVideos) {
        if (state.saved[v.key]) continue
        if (queue.some(x => x.key === v.key)) continue
        if (backfillLimit > 0 && backfillCount >= backfillLimit) break
        queue.push({ ...v, fromBackfill: true })
        backfillCount++
      }
      // 并发：全是 B站才并行（YouTube 浏览器取流保持串行）；默认 2，最多 4
      const allBili = queue.every(v => v.platform !== 'youtube')
      downloadConcurrency = allBili && queue.length > 1 ? Math.max(1, Math.min(4, Number(CONFIG.downloadConcurrency || 1))) : 1
      log('本次处理 ' + queue.length + ' 条（手动 ' + queue.filter(v => forced.some(f => f.key === v.key)).length + ' 条，日常 ' + normalCount + ' 条，一键下载 ' + backfillCount + ' 条，并发 ' + downloadConcurrency + '）')

      const runBudgetMs = Number(CONFIG.runBudgetMinutes || 150) * 60 * 1000
      let queueIndex = 0
      const processOne = async (v) => {
        if (state.saved[v.key]) return
        const existing = scan[v.key]
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wbv-'))
        try {
          log('[' + v.key + '] 下载开始：' + v.title)
          let input = null
          if (v.platform === 'youtube' && ytCookieFile) {
            // yt-dlp 在被标记的出口 IP 上拿不到流，改用真实 Chromium 取流
            try {
              const got = await downloadViaBrowser(v, { dir, cookieFile: ytCookieFile, proxy: ytProxy, python: ytPython })
              input = got.file
              log('[' + v.key + '] 浏览器取流完成：' + formatBytes(got.bytes))
            } catch (e) {
              log('[' + v.key + '] 浏览器取流失败，改用 yt-dlp：' + sanitizeError(e))
            }
          }
          if (!input) {
            input = await downloadVideo(v, { dir, ytDlp, ytCookieFile, biliCookieFile, maxHeight: Number(CONFIG.maxHeight || 1080), proxy: v.platform === 'youtube' ? ytProxy : '' })
          }
          const size = fs.statSync(input).size
          log('[' + v.key + '] 下载完成：' + formatBytes(size))
          const parts = await splitToFit(input, Number(CONFIG.maxUploadBytes || 1900 * 1024 * 1024), { ffmpeg, ffprobe, durationSec: v.durationSec, tempRoot: dir })
          log('[' + v.key + '] 需要上传 ' + parts.length + ' 段')
          const reuse = existing && (!existing.totalParts || existing.totalParts === parts.length) ? existing.parts : null
          if (existing && existing.totalParts && existing.totalParts !== parts.length) {
            log('[' + v.key + '] 注意：Telegram 里旧的分段数 ' + existing.totalParts + ' 与本次 ' + parts.length + ' 不同，将重新上传')
          }
          const telegram = []
          for (let i = 0; i < parts.length; i++) {
            const partNo = i + 1
            if (reuse && reuse[partNo]) {
              const p = reuse[partNo]
              telegram.push({ part: partNo, messageId: p.messageId, url: p.url, bytes: Number(p.bytes) || parts[i].bytes })
              log('[' + v.key + '] 第 ' + partNo + '/' + parts.length + ' 段已存在，跳过')
              continue
            }
            const caption = buildCaption(v, partNo, parts.length, v.creatorName)
            const sent = await sendVideoPart(tgClient, tgEntity, parts[i].file, caption, { workers: Number(CONFIG.uploadWorkers || 1) })
            telegram.push({ part: partNo, messageId: sent.messageId, url: 'https://t.me/c/' + channelId + '/' + sent.messageId, bytes: sent.bytes })
            log('[' + v.key + '] 已上传第 ' + partNo + '/' + parts.length + ' 段（' + formatBytes(sent.bytes) + '）→ 消息 ' + sent.messageId)
          }
          telegram.sort((a, b) => a.part - b.part)
          state.saved[v.key] = savedEntry(v, telegram, size)
          delete state.failures[v.key]
          savedThisRun++
          if (v.fromBackfill) backfillSavedThisRun++
          log('[' + v.key + '] 完成并保存到 Telegram')
          // 每存完一条就落盘，万一这一轮中途失败/超时，已存的进度不丢
          writeJson(STATE_FILE, state)
        } catch (e) {
          const prev = state.failures[v.key] || {}
          const attempts = Number(prev.attempts || 0) + 1
          const lastError = sanitizeError(e)
          state.failures[v.key] = { attempts, lastError, lastAttemptAt: new Date().toISOString() }
          log('[' + v.key + '] 失败（第 ' + attempts + ' 次）：' + lastError)
          // 兜底：YouTube 下载不了时，至少把「链接 + 标题」记进频道，别丢线索
          if (v.platform === 'youtube' && CONFIG.recordOnlyFallback !== false && tgEntity && !state.saved[v.key]) {
            try {
              const note = ['【仅记录】' + (v.creatorName || 'YouTube') + '】' + truncate(v.title, 200), '源：' + v.url, '（云端取流被 YouTube 拦截，等住宅代理或手动下载）', '#workbench-video'].join('\n')
              const sent = await tgClient.sendMessage(tgEntity, note)
              state.saved[v.key] = savedEntry(v, [{ part: 1, messageId: Number(sent.id), url: 'https://t.me/c/' + channelId + '/' + sent.id, bytes: 0 }], 0)
              state.saved[v.key].recordOnly = true
              delete state.failures[v.key]
              log('[' + v.key + '] 已改为「仅记录」形式存入频道（消息 ' + sent.id + '）')
            } catch (e2) {
              log('[' + v.key + '] 兜底记录也失败：' + sanitizeError(e2))
            }
          }
        } finally {
          try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* ignore */ }
        }
      }
      const worker = async () => {
        while (queueIndex < queue.length) {
          if (queue.length > 1 && Date.now() - runStartedAt > runBudgetMs) {
            log('本次已运行超过 ' + Math.round(runBudgetMs / 60000) + ' 分钟，剩下的视频留到下一轮')
            return
          }
          const v = queue[queueIndex++]
          await processOne(v)
        }
      }
      await Promise.all(Array.from({ length: downloadConcurrency }, () => worker()))
    } else if (!DRY_RUN && queue.length) {
      log('Telegram 不可用，跳过 ' + queue.length + ' 条')
    }

    if (DRY_RUN) log('DRY_RUN：跳过 Telegram 与下载')

    // —— 一键下载收尾：统计每个任务已存 / 待处理 / 失败；没有待处理了就标记完成 ——
    const backfillStatus = backfillData.map(item => {
      const job = item.job || {}
      if (item.done) {
        return {
          id: item.id, name: item.name, mid: item.mid,
          total: Number(job.total) || 0, saved: Number(job.saved) || 0, pending: 0, failed: Number(job.failed) || 0,
          done: true, error: null, createdAt: job.createdAt || null, doneAt: job.doneAt || null, updatedAt: job.updatedAt || null,
        }
      }
      const vids = item.videos || []
      const saved = vids.filter(v => state.saved[v.key]).length
      const failed = vids.filter(v => !state.saved[v.key] && Number(state.failures[v.key]?.attempts || 0) >= maxAttempts).length
      const pending = vids.length - saved - failed
      let done = false
      if (!DRY_RUN && !item.error && vids.length > 0 && pending === 0) {
        done = true
        job.done = true
        job.doneAt = new Date().toISOString()
        job.total = vids.length
        job.saved = saved
        job.failed = failed
      }
      job.updatedAt = new Date().toISOString()
      return {
        id: item.id, name: item.name, mid: item.mid,
        total: vids.length, saved, pending, failed, done,
        error: item.error || null, createdAt: job.createdAt || null, doneAt: job.doneAt || null, updatedAt: job.updatedAt,
      }
    })

    const creatorStatuses = listings.map(info => {
      const c = info.creator
      const cid = info.id
      const sinceDate = creatorSinceDate(c)
      const mapV = (v) => {
        const saved = state.saved[v.key]
        const fail = state.failures[v.key]
        return {
          id: v.id,
          title: v.title,
          url: v.url,
          publishedAt: v.publishedAt || null,
          publishedTs: v.publishedTs || null,
          durationSec: v.durationSec || null,
          saved: !!saved,
          telegramUrl: saved && saved.telegram && saved.telegram.length ? saved.telegram[0].url : null,
          telegram: saved && saved.telegram ? saved.telegram : [],
          failure: fail ? { attempts: Number(fail.attempts || 0), lastError: fail.lastError || null, lastAttemptAt: fail.lastAttemptAt || null } : null,
        }
      }
      const todayList = info.list.filter(v => v.publishedTs && dateKey(v.publishedTs) === today).map(mapV)
      const todayDynamics = (info.dynamics || [])
        .filter(d => d.publishedTs && dateKey(d.publishedTs) === today)
        .sort((a, b) => (b.publishedTs || 0) - (a.publishedTs || 0))
      const history = []
      const historyDays = Number(CONFIG.historyDays || 7)
      for (let i = historyDays - 1; i >= 0; i--) {
        const d = dateKey(now - i * 86400000)
        if (d < sinceDate) continue
        const vs = info.list.filter(v => v.publishedTs && dateKey(v.publishedTs) === d)
        history.push({ date: d, posted: vs.length, saved: vs.filter(v => state.saved[v.key]).length })
      }
      const recentSaved = Object.values(state.saved)
        .filter(x => x && x.creatorId === cid)
        .sort((a, b) => Date.parse(b.savedAt || 0) - Date.parse(a.savedAt || 0))
        .slice(0, Number(CONFIG.recentSavedCount || 3))
        .map(x => ({
          id: x.id,
          title: x.title,
          url: x.url,
          publishedAt: x.publishedAt || null,
          savedAt: x.savedAt || null,
          telegramUrl: x.telegram && x.telegram.length ? x.telegram[0].url : null,
        }))
      return {
        id: cid,
        platform: c.platform,
        name: c.name || cid,
        url: c.url || '',
        since: sinceDate,
        checkedAt: info.checkedAt,
        error: info.error || null,
        today: {
          date: today,
          posted: todayList.length,
          saved: todayList.filter(v => v.saved).length,
          videos: todayList,
          dynamics: { posted: todayDynamics.length, latest: todayDynamics[0] || null },
          dynamicsError: info.dynamicsError || null,
        },
        history,
        latest: info.list.length ? mapV(info.list[0]) : null,
        recentSaved,
      }
    })

    const afterSnapshot = JSON.stringify({ saved: state.saved, failures: state.failures, creators: state.creators })
    if (afterSnapshot !== beforeSnapshot) state.updatedAt = new Date().toISOString()
    writeJson(STATE_FILE, state)
    if (!DRY_RUN && backfillJobs.length) writeJson(BACKFILL_FILE, { ...backfillDoc, version: backfillDoc.version || 1, jobs: backfillJobs })

    const status = {
      schema: 1,
      generatedAt: new Date().toISOString(),
      date: today,
      timezone: 'Asia/Shanghai',
      channel: { id: channelId, title: channelTitle },
      repo: process.env.GITHUB_REPOSITORY || 'SakuraL25/workbench-video',
      creators: creatorStatuses,
      backfill: backfillStatus,
      run: { savedThisRun, backfillSavedThisRun, concurrency: downloadConcurrency, startedAt: new Date(runStartedAt).toISOString(), finishedAt: new Date().toISOString() },
      totals: { saved: Object.keys(state.saved).length, failures: Object.keys(state.failures).length },
      error: fatalError ? sanitizeError(fatalError) : null,
    }
    writeJson(STATUS_FILE, status)
    log('状态已写入 status.json；已保存 ' + status.totals.saved + ' 条，失败记录 ' + status.totals.failures + ' 条')

    // 2026-12-30 速度拉满：一键下载还有剩余、且这一轮确实存了视频 → 立刻触发下一轮（不等 30 分钟）
    const backfillPendingCount = backfillStatus.reduce((n, j) => n + (j.done ? 0 : Number(j.pending || 0)), 0)
    if (!DRY_RUN && !fatalError && backfillPendingCount > 0 && backfillSavedThisRun > 0 && process.env.GITHUB_ACTIONS === 'true') {
      const token = process.env.GITHUB_TOKEN
      const repo = process.env.GITHUB_REPOSITORY
      if (token && repo) {
        try {
          const resp = await fetch('https://api.github.com/repos/' + repo + '/actions/workflows/watch.yml/dispatches', {
            method: 'POST',
            headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' },
            body: JSON.stringify({ ref: process.env.GITHUB_REF_NAME || 'main' }),
          })
          log('一键下载还有 ' + backfillPendingCount + ' 条没处理完，已自动触发下一轮（HTTP ' + resp.status + '）')
        } catch (e) {
          log('自动触发下一轮失败：' + sanitizeError(e))
        }
      }
    }

    if (fatalError) throw fatalError
  } finally {
    if (cookieTmpDir) { try { fs.rmSync(cookieTmpDir, { recursive: true, force: true }) } catch { /* ignore */ } }
    if (tgClient) { try { await tgClient.disconnect() } catch { /* ignore */ } }
  }
}

async function resolveForced(token, creators) {
  const bvid = parseBvidFromText(token)
  if (bvid) {
    const v = await fetchBilibiliView(bvid, { cookie: String(process.env.BILI_COOKIE || '').replace(/[\r\n]+/g, ' ').trim() })
    const match = creators.find(c => c.platform === 'bilibili' && String(c.mid || '').replace(/\D/g, '') === String(v.ownerMid || ''))
    return {
      ...v,
      creatorId: match ? creatorIdOf(match) : 'bili:' + (v.ownerMid || 'manual'),
      creatorName: match && match.name ? match.name : (v.author || 'B 站'),
    }
  }
  const yid = youtubeIdFromText(token)
  if (yid) {
    const url = 'https://www.youtube.com/watch?v=' + yid
    let meta = { title: yid, author: '' }
    try { meta = await fetchYoutubeOEmbed(url) } catch { /* ignore */ }
    return {
      platform: 'youtube', id: yid, key: 'yt:' + yid, title: meta.title || yid, url,
      publishedAt: null, publishedTs: null, durationSec: null, author: meta.author || '', ownerMid: null,
      creatorId: 'yt:manual', creatorName: meta.author || 'YouTube',
    }
  }
  throw new Error('无法识别的视频：' + token)
}

main().catch(err => {
  console.error('FATAL: ' + sanitizeError(err))
  process.exit(1)
})
