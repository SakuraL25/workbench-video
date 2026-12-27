import fs from 'node:fs'
import path from 'node:path'
import { fmtDuration, fmtShanghai, runProcess, truncate } from './util.mjs'

const VIDEO_EXT = /\.(mp4|mkv|webm|mov|m4v|flv)$/i
const IGNORE_EXT = /\.(part|ytdl|temp|json|srt|vtt|ass|jpg|jpeg|png|webp|txt)$/i

function largestVideoFile(dir) {
  let files = []
  try { files = fs.readdirSync(dir) } catch { return null }
  const entries = []
  for (const name of files) {
    if (IGNORE_EXT.test(name)) continue
    const full = path.join(dir, name)
    let st
    try { st = fs.statSync(full) } catch { continue }
    if (!st.isFile() || st.size <= 0) continue
    entries.push({ full, size: st.size, isVideo: VIDEO_EXT.test(name) })
  }
  if (!entries.length) return null
  entries.sort((a, b) => {
    if (a.isVideo !== b.isVideo) return a.isVideo ? -1 : 1
    return b.size - a.size
  })
  return entries[0].full
}

export async function downloadVideo(video, opts) {
  const { dir, ytDlp, ytCookieFile, biliCookie, maxHeight = 1080, timeoutMs = 90 * 60 * 1000 } = opts
  fs.mkdirSync(dir, { recursive: true })
  if (video.platform === 'youtube' && !ytCookieFile) throw new Error('YouTube 下载需要 YT_COOKIES_B64（当前未配置 YouTube cookie）')
  const args = [
    '--no-warnings', '--no-progress', '--no-playlist',
    '--socket-timeout', '30', '--retries', '5', '--fragment-retries', '5', '--concurrent-fragments', '4',
  ]
  if (video.platform === 'youtube' && ytCookieFile) args.push('--cookies', ytCookieFile)
  if (video.platform === 'bilibili' && biliCookie) {
    args.push('--add-header', 'Cookie:' + biliCookie)
    args.push('--add-header', 'Referer:https://www.bilibili.com/')
  }
  const h = String(maxHeight || 1080)
  const fmt = 'bv*[height<=' + h + '][vcodec^=avc1]+ba[ext=m4a]/bv*[height<=' + h + '][vcodec^=avc1]+ba/bv*[height<=' + h + ']+ba/b[height<=' + h + ']/b'
  args.push('-f', fmt, '--merge-output-format', 'mp4', '-o', path.join(dir, 'source.%(ext)s'), video.url)
  await runProcess(ytDlp, args, { timeoutMs })
  const file = largestVideoFile(dir)
  if (!file) throw new Error('yt-dlp 完成但没有找到视频文件')
  return file
}

async function probeDuration(file, ffprobe) {
  try {
    const { stdout } = await runProcess(ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file], { timeoutMs: 60 * 1000 })
    const d = Number(String(stdout).trim())
    return Number.isFinite(d) && d > 0 ? d : null
  } catch { return null }
}

export async function splitToFit(inputPath, maxBytes, opts = {}) {
  const { ffmpeg = 'ffmpeg', ffprobe = 'ffprobe', durationSec = null, depth = 0, tempRoot = path.dirname(inputPath) } = opts
  const size = fs.statSync(inputPath).size
  if (size <= maxBytes) return [{ file: inputPath, bytes: size }]
  if (depth > 5) throw new Error('视频分段失败：递归后仍超过 Telegram 单文件上限')
  let duration = Number(durationSec) || 0
  if (!duration) duration = (await probeDuration(inputPath, ffprobe)) || 0
  if (!duration) throw new Error('视频过大但读不到时长，无法自动分段')
  const ratio = maxBytes / size
  let segmentTime = Math.max(5, Math.floor(duration * ratio * 0.88))
  if (segmentTime >= duration) segmentTime = Math.max(5, Math.floor(duration / 2))
  const outDir = fs.mkdtempSync(path.join(tempRoot, 'split-'))
  await runProcess(ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y', '-i', inputPath,
    '-map', '0:v:0', '-map', '0:a?', '-c', 'copy', '-f', 'segment',
    '-segment_time', String(segmentTime), '-reset_timestamps', '1',
    path.join(outDir, 'part-%03d.mp4'),
  ], { timeoutMs: 60 * 60 * 1000 })
  const files = fs.readdirSync(outDir).filter(f => /^part-\d+\.mp4$/.test(f)).map(f => path.join(outDir, f)).sort()
  if (!files.length) throw new Error('ffmpeg 分段没有输出文件')
  const final = []
  for (const file of files) {
    const bytes = fs.statSync(file).size
    if (bytes <= maxBytes) {
      final.push({ file, bytes })
    } else {
      const sub = await splitToFit(file, maxBytes, { ffmpeg, ffprobe, durationSec: null, depth: depth + 1, tempRoot: outDir })
      final.push(...sub)
    }
  }
  return final
}

export function buildCaption(video, part, total, creatorName) {
  const name = creatorName || video.creatorName || video.author || '视频'
  const title = truncate(video.title || video.id, 240)
  const lines = ['【' + name + '】' + title]
  if (video.publishedTs) lines.push('发布：' + fmtShanghai(video.publishedTs) + '（北京时间）')
  if (video.durationSec) lines.push('时长：' + fmtDuration(video.durationSec))
  lines.push('源：' + video.url)
  if (total > 1) lines.push('第 ' + part + '/' + total + ' 段')
  lines.push('#workbench-video')
  return lines.join('\n')
}
