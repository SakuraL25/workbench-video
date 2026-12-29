import fs from 'node:fs'
import { TelegramClient } from 'telegram'
import { StringSession } from 'telegram/sessions/index.js'

export function parseProxy(raw) {
  const s = String(raw || '').trim()
  if (!s) return null
  try {
    const u = new URL(s)
    return { ip: u.hostname, port: Number(u.port || 1080), socksType: 5 }
  } catch {
    return null
  }
}

export async function connectTelegram({ apiId, apiHash, session, proxy }) {
  if (!apiId || !apiHash || !session) throw new Error('缺少 Telegram 凭据（TG_API_ID / TG_API_HASH / TG_SESSION）')
  const opts = { connectionRetries: 5, useWSS: false }
  if (proxy) opts.proxy = proxy
  const client = new TelegramClient(new StringSession(String(session)), Number(apiId), String(apiHash), opts)
  await client.connect()
  const me = await client.getMe()
  if (!me) throw new Error('Telegram 会话无效')
  return client
}

export async function findChannel(client, channelId, title) {
  const targetId = String(channelId || '').replace(/^-100/, '').replace(/^-/, '')
  const dialogs = await client.getDialogs({ limit: 300 })
  for (const d of dialogs) {
    const e = d.entity
    if (!e) continue
    if (String(e.id) === targetId) return e
    if (title && e.title === title) return e
  }
  for (const candidate of [targetId, '-100' + targetId]) {
    try {
      const e = await client.getEntity(candidate)
      if (e && (String(e.id) === targetId || (title && e.title === title))) return e
    } catch { /* ignore */ }
  }
  throw new Error('未找到 Telegram 频道 ' + (title || channelId))
}

export function videoKeyFromCaption(text) {
  const s = String(text || '')
  let m = s.match(/https?:\/\/(?:www\.)?bilibili\.com\/video\/(BV[0-9A-Za-z]+)/i)
  if (m) return 'bili:' + m[1]
  m = s.match(/https?:\/\/(?:www\.)?youtube\.com\/watch\?v=([A-Za-z0-9_-]{11})/)
  if (m) return 'yt:' + m[1]
  m = s.match(/https?:\/\/youtu\.be\/([A-Za-z0-9_-]{11})/)
  if (m) return 'yt:' + m[1]
  return null
}

export function partFromCaption(text) {
  const m = String(text || '').match(/第\s*(\d+)\s*\/\s*(\d+)\s*段/)
  if (!m) return { part: 1, total: 1 }
  return { part: Number(m[1]) || 1, total: Number(m[2]) || 1 }
}

export function scanIsComplete(rec) {
  if (!rec || !rec.totalParts) return false
  for (let i = 1; i <= rec.totalParts; i++) {
    if (!rec.parts || !rec.parts[i]) return false
  }
  return true
}

export async function scanSavedParts(client, entity, channelId, limit = 300) {
  const messages = await client.getMessages(entity, { limit })
  const out = {}
  for (const msg of messages) {
    const text = String(msg.message || '')
    if (!text.includes('#workbench-video')) continue
    if (!msg.media) continue
    const key = videoKeyFromCaption(text)
    if (!key) continue
    const { part, total } = partFromCaption(text)
    const messageId = Number(msg.id)
    const rec = out[key] || { totalParts: total, parts: {} }
    if (!rec.totalParts) rec.totalParts = total
    rec.parts[part] = {
      part,
      messageId,
      url: 'https://t.me/c/' + String(channelId) + '/' + messageId,
      bytes: Number(msg.media?.document?.size || msg.document?.size || 0),
    }
    out[key] = rec
  }
  return out
}

export async function sendVideoPart(client, entity, filePath, caption, opts = {}) {
  const sent = await client.sendFile(entity, {
    file: filePath,
    caption,
    supportsStreaming: true,
    forceDocument: false,
    workers: Math.max(1, Math.min(16, Number((opts && opts.workers) || 1))),
  })
  if (!sent || !sent.id) throw new Error('Telegram 上传没有返回消息 id')
  return { messageId: Number(sent.id), bytes: fs.statSync(filePath).size }
}
