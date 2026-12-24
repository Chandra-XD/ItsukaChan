import axios from 'axios'

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

function isImage(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 1000) return false
  const png = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47
  const jpg = buf[0] === 0xff && buf[1] === 0xd8
  return png || jpg
}

async function fetchImage(url) {
  const { data } = await axios.get(url, {
    responseType: 'arraybuffer',
    timeout: 90000,
    maxContentLength: 30 * 1024 * 1024,
    headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36' }
  })
  return Buffer.from(data)
}

async function screenshot(url, fullPage) {
  const thum = fullPage
    ? `https://image.thum.io/get/width/1280/fullpage/${url}`
    : `https://image.thum.io/get/width/1280/crop/720/${url}`
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const buf = await fetchImage(thum)
      if (isImage(buf)) return buf
    } catch {}
    await sleep(4000)
  }
  const mshots = `https://s0.wp.com/mshots/v1/${encodeURIComponent(url)}?w=1280`
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const buf = await fetchImage(mshots)
      if (isImage(buf)) return buf
    } catch {}
    await sleep(4000)
  }
  return null
}

let handler = async (m, { conn, text, command }) => {
  if (!text) throw 'Masukkan URL websitenya, contoh: .ssweb https://example.com\nUntuk full page: .ssweb https://example.com full'
  const parts = text.trim().split(/\s+/)
  const fullPage = /ssf$/i.test(command || '') || parts.some(part => /^full$/i.test(part))
  let url = parts.find(part => !/^full$/i.test(part)) || ''
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url
  try { new URL(url) } catch { throw 'URL tidak valid.' }
  await conn.sendMessage(m.chat, { react: { text: '🕑', key: m.key } }).catch(() => {})
  const buf = await screenshot(url, fullPage)
  if (!buf) {
    await conn.sendMessage(m.chat, { react: { text: '❌', key: m.key } }).catch(() => {})
    throw 'Gagal mengambil screenshot, websitenya mungkin memblokir atau sedang tidak bisa diakses.'
  }
  await conn.sendMessage(m.chat, { image: buf, caption: url }, { quoted: m })
  await conn.sendMessage(m.chat, { react: { text: '✅', key: m.key } }).catch(() => {})
}
handler.help = ['ssweb <url>']
handler.tags = ['internet']
handler.command = /^ss(web|f)?$/i
export default handler
