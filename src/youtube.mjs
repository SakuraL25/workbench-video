import { decodeEntities, sleep } from './util.mjs'

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

function cleanXml(s) {
  return String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').trim()
}

export function youtubeIdFromText(text) {
  const s = String(text || '')
  let m = s.match(/youtu\.be\/([A-Za-z0-9_-]{11})/)
  if (m) return m[1]
  m = s.match(/[?&]v=([A-Za-z0-9_-]{11})/)
  if (m) return m[1]
  m = s.match(/youtube\.com\/(?:shorts|embed)\/([A-Za-z0-9_-]{11})/)
  if (m) return m[1]
  return null
}

export async function listYouTube(creator) {
  const channelId = String(creator.channelId || '').trim()
  if (!/^UC[A-Za-z0-9_-]{10,}$/.test(channelId)) throw new Error('YouTube 博主需要 channelId（UC 开头）')
  const url = 'https://www.youtube.com/feeds/videos.xml?channel_id=' + encodeURIComponent(channelId)
  let lastErr = null
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await fetch(url, {
        headers: { 'User-Agent': UA, 'Accept': 'application/atom+xml, application/xml, text/xml, */*' },
        signal: AbortSignal.timeout(20000),
      })
      if (!r.ok) throw new Error('YouTube RSS HTTP ' + r.status)
      const xml = await r.text()
      const list = []
      for (const m of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
        const entry = m[1]
        const id = (entry.match(/<yt:videoId>([^<]+)</) || [])[1]
        const title = (entry.match(/<title>([\s\S]*?)<\/title>/) || [])[1]
        const published = (entry.match(/<published>([^<]+)</) || [])[1]
        if (!id || !title) continue
        const publishedTs = published ? Date.parse(published) : null
        list.push({
          platform: 'youtube',
          id,
          key: 'yt:' + id,
          title: decodeEntities(cleanXml(title)).replace(/\s+/g, ' ').trim(),
          url: 'https://www.youtube.com/watch?v=' + id,
          publishedAt: publishedTs ? new Date(publishedTs).toISOString() : null,
          publishedTs: Number.isFinite(publishedTs) ? publishedTs : null,
          durationSec: null,
          author: creator.name || '',
          ownerMid: null,
        })
      }
      return list
    } catch (e) {
      lastErr = e
      await sleep(1500 * (attempt + 1))
    }
  }
  throw new Error('YouTube 列表失败：' + (lastErr && lastErr.message ? lastErr.message : String(lastErr)))
}

export async function fetchYoutubeOEmbed(url) {
  let lastErr = null
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await fetch('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent(url), {
        headers: { 'User-Agent': UA },
        signal: AbortSignal.timeout(15000),
      })
      if (!r.ok) throw new Error('YouTube oEmbed HTTP ' + r.status)
      const j = await r.json()
      return { title: String(j.title || ''), author: String(j.author_name || '') }
    } catch (e) {
      lastErr = e
      await sleep(1000)
    }
  }
  throw new Error('读取 YouTube 视频信息失败：' + (lastErr && lastErr.message ? lastErr.message : String(lastErr)))
}
