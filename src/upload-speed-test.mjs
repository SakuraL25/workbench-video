import fs from 'node:fs'
import { connectTelegram, sendVideoPart } from './telegram.mjs'
const apiId = Number(process.env.TG_API_ID || 0)
const apiHash = String(process.env.TG_API_HASH || '')
const session = String(process.env.TG_SESSION || '')
if (!apiId || !apiHash || !session) throw new Error('missing TG env')
const client = await connectTelegram({ apiId, apiHash, session, proxy: null })
const me = await client.getMe()
console.log('SPEEDTEST_ME', me && me.username ? '@' + me.username : String(me && me.id))
const doc = '/tmp/speedtest-64mb.bin'
fs.writeFileSync(doc, Buffer.alloc(64 * 1024 * 1024))
const sleep = (ms) => new Promise(r => setTimeout(r, ms))
async function cleanup(sent) {
  if (!sent) return
  const id = sent.messageId || sent.id
  if (!id) return
  try { await client.deleteMessages(me, [Number(id)], { revoke: true }) } catch (e) { console.log('SPEEDTEST_DELETE_ERR', String(e && e.message || e).slice(0, 120)) }
}
for (const workers of [1, 4, 8]) {
  try {
    const t0 = Date.now()
    const sent = await client.sendFile(me, { file: doc, caption: 'upload speed test doc workers=' + workers + ' (auto delete)', forceDocument: true, workers })
    const ms = Date.now() - t0
    console.log('SPEEDTEST doc workers=' + workers, 'ms=' + ms, 'MiBps=' + (64 / (ms / 1000)).toFixed(2))
    await cleanup(sent)
  } catch (e) {
    console.log('SPEEDTEST_ERR doc workers=' + workers, String(e && e.message || e).slice(0, 200))
  }
  await sleep(2000)
}
if (fs.existsSync('/tmp/speedtest.mp4')) {
  for (const workers of [1, 8]) {
    try {
      const t0 = Date.now()
      const sent = await sendVideoPart(client, me, '/tmp/speedtest.mp4', 'upload speed test video workers=' + workers + ' (auto delete)', { workers })
      const ms = Date.now() - t0
      const bytes = fs.statSync('/tmp/speedtest.mp4').size
      console.log('SPEEDTEST video workers=' + workers, 'ms=' + ms, 'MiB=' + (bytes / 1048576).toFixed(1), 'MiBps=' + (bytes / 1048576 / (ms / 1000)).toFixed(2))
      await cleanup(sent)
    } catch (e) {
      console.log('SPEEDTEST_ERR video workers=' + workers, String(e && e.message || e).slice(0, 200))
    }
    await sleep(2000)
  }
} else {
  console.log('SPEEDTEST_NO_VIDEO')
}
await client.disconnect()
console.log('SPEEDTEST_DONE')
process.exit(0)
