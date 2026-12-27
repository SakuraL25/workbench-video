import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const PY = process.env.YT_PYTHON || 'python3'
const PLAYWRIGHT_SCRIPT = 'youtube_browser_download.py'

function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd: opts.cwd, env: { ...process.env, ...(opts.env || {}) }, windowsHide: true })
    let out = ''
    let err = ''
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL') } catch { /* ignore */ }
      reject(new Error('命令超时：' + path.basename(cmd)))
    }, opts.timeoutMs || 45 * 60 * 1000)
    child.stdout.on('data', d => { out += d.toString() })
    child.stderr.on('data', d => { err += d.toString() })
    child.on('error', e => { clearTimeout(timer); reject(new Error('无法运行 ' + cmd + '：' + e.message)) })
    child.on('close', code => {
      clearTimeout(timer)
      if (code === 0) resolve({ out, err })
      else reject(new Error(path.basename(cmd) + ' 退出码 ' + code + '：' + (err || out).slice(-500)))
    })
  })
}

export function parseCookieFile(file) {
  const text = fs.readFileSync(file, 'utf8')
  const list = []
  for (const line of text.split(/\r?\n/)) {
    if (!line || line.startsWith('#')) continue
    const p = line.split('\t')
    if (p.length < 7 || !p[5] || !p[6]) continue
    list.push({ name: p[5], value: p[6], domain: p[0], path: p[2] || '/' })
  }
  return list
}

function ensurePlaywrightScript(dir) {
  const target = path.join(dir, PLAYWRIGHT_SCRIPT)
  const src = path.join(HERE, PLAYWRIGHT_SCRIPT)
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, target)
    return target
  }
  throw new Error('缺少 ' + PLAYWRIGHT_SCRIPT + '（应在 src/ 目录）')
}

export async function downloadViaBrowser(video, opts) {
  const { dir, cookieFile, proxy = '', python = PY, timeoutMs = 45 * 60 * 1000, minBytes = 200000 } = opts
  fs.mkdirSync(dir, { recursive: true })
  const scriptPath = ensurePlaywrightScript(dir)
  const cookieList = parseCookieFile(cookieFile)
  if (!cookieList.length) throw new Error('YouTube cookie 文件是空的')
  const outFile = path.join(dir, 'video.mp4')
  const args = [scriptPath, '--video-id', video.id, '--out', outFile, '--cookie-file', cookieFile]
  if (proxy) args.push('--proxy', proxy)
  await run(python, args, { timeoutMs, env: { YT_MIN_BYTES: String(minBytes) } })
  if (!fs.existsSync(outFile)) throw new Error('浏览器下载没有产出文件')
  const bytes = fs.statSync(outFile).size
  if (bytes < minBytes) throw new Error('浏览器下载的体积异常（' + bytes + ' 字节）')
  return { file: outFile, bytes, title: video.title }
}
