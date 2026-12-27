import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'

export const TZ = 'Asia/Shanghai'
const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' })
const dateTimeFmt = new Intl.DateTimeFormat('sv-SE', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })

export function dateKey(ms) {
  return dayFmt.format(new Date(ms))
}

export function todayKey(now = Date.now()) {
  return dateKey(now)
}

export function startOfShanghaiDay(ms) {
  return new Date(dateKey(ms) + 'T00:00:00+08:00').getTime()
}

export function fmtShanghai(ms) {
  if (!ms) return ''
  return dateTimeFmt.format(new Date(ms))
}

export function fmtDuration(sec) {
  const n = Math.max(0, Math.round(Number(sec) || 0))
  const h = Math.floor(n / 3600)
  const m = Math.floor((n % 3600) / 60)
  const s = n % 60
  const mm = String(m).padStart(2, '0')
  const ss = String(s).padStart(2, '0')
  return h > 0 ? String(h) + ':' + mm + ':' + ss : mm + ':' + ss
}

export function parseDuration(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.round(value)
  const s = String(value || '').trim()
  if (!s) return null
  const parts = s.split(':').map(x => Number(x))
  if (parts.some(x => !Number.isFinite(x))) return null
  if (parts.length === 2) return Math.round(parts[0] * 60 + parts[1])
  if (parts.length === 3) return Math.round(parts[0] * 3600 + parts[1] * 60 + parts[2])
  return Number.isFinite(Number(s)) ? Math.round(Number(s)) : null
}

export function truncate(s, n) {
  const str = String(s == null ? '' : s)
  if (str.length <= n) return str
  return str.slice(0, Math.max(0, n - 1)) + '…'
}

export function decodeEntities(s) {
  return String(s == null ? '' : s)
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => { try { return String.fromCodePoint(parseInt(h, 16)) } catch { return _ } })
    .replace(/&#(\d+);/g, (_, d) => { try { return String.fromCodePoint(Number(d)) } catch { return _ } })
}

export function sanitizeError(err) {
  let s = err && err.message ? err.message : String(err)
  s = s.replace(/(SESSDATA|bili_jct|DedeUserID|buvid3|SID|HSID|SSID|APISID|SAPISID|__Secure-[A-Za-z0-9_-]+)=([^;\s]+)/gi, '$1=<redacted>')
  s = s.replace(/Cookie:\s*[^\n]+/gi, 'Cookie: <redacted>')
  s = s.replace(/session=([A-Za-z0-9+/=_-]+)/gi, 'session=<redacted>')
  s = s.replace(/\s+/g, ' ').trim()
  return s.slice(0, 700)
}

export function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

export function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

export function readJsonIfExists(file, fallback) {
  try { return readJson(file) } catch { return fallback }
}

export function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n', 'utf8')
}

export function runProcess(cmd, args, opts = {}) {
  const { timeoutMs = 30 * 60 * 1000, cwd, env } = opts
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, env: env || process.env, windowsHide: true })
    let stdout = ''
    let stderr = ''
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      try { child.kill('SIGKILL') } catch { /* ignore */ }
      settled = true
      reject(new Error('命令超时（' + Math.round(timeoutMs / 1000) + 's）：' + path.basename(cmd)))
    }, timeoutMs)
    child.stdout.on('data', (d) => { stdout = (stdout + d.toString()).slice(-200000) })
    child.stderr.on('data', (d) => { stderr = (stderr + d.toString()).slice(-200000) })
    child.on('error', (e) => {
      if (settled) return
      clearTimeout(timer)
      settled = true
      reject(new Error('无法运行 ' + cmd + '：' + e.message))
    })
    child.on('close', (code) => {
      if (settled) return
      clearTimeout(timer)
      settled = true
      if (code === 0) resolve({ stdout, stderr })
      else {
        const detail = (stderr || stdout || '').trim().slice(-700)
        reject(new Error(path.basename(cmd) + ' 退出码 ' + code + (detail ? '：' + detail : '')))
      }
    })
  })
}

export function formatBytes(bytes) {
  const n = Number(bytes) || 0
  if (n >= 1024 * 1024 * 1024) return (n / 1024 / 1024 / 1024).toFixed(2) + ' GB'
  if (n >= 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' MB'
  if (n >= 1024) return (n / 1024).toFixed(1) + ' KB'
  return n + ' B'
}
