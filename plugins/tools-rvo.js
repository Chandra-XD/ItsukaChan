let { downloadContentFromMessage } = await import('@whiskeysockets/baileys')

// Buka pesan view once yang di-reply lalu kirim ulang sebagai media biasa.
//
// Masalah di pemakaian asli: WhatsApp mengutip view once sebagai
// imageMessage/videoMessage polos TANPA url, directPath, dan mediaKey,
// jadi quoted-nya sendiri tidak bisa di-download. Pesan aslinya juga
// belum tentu ada di store (mis. dikirim sebelum bot nyala, atau gagal
// dekripsi CIPHERTEXT). Makanya media view once ditangkap dan
// di-download begitu pesan masuk (handler.all), disimpan di cache
// berdasarkan id pesan, lalu .rvo tinggal mengambil dari cache itu.
// Cache disimpan di globalThis supaya tidak hilang saat plugin
// hot-reload. Jalur lama (cari di store + quoted) tetap jadi fallback.
const MEDIA_TYPES = ['imageMessage', 'videoMessage', 'audioMessage']
const MAX_CACHE = 30
const MAX_BYTES = 50 * 1024 * 1024
const MAX_AGE = 6 * 60 * 60 * 1000
if (!globalThis.__rvoViewOnceCache) globalThis.__rvoViewOnceCache = new Map()
const cache = globalThis.__rvoViewOnceCache

let handler = async (m, { conn }) => {
  if (!m.quoted) throw 'Reply pesan view once-nya dulu ya.'
  trimCache()

  const quotedId = m.quoted.id
  const cached = quotedId ? cache.get(quotedId) : null
  if (cached?.buffer?.length) {
    console.log(
      '[rvo] quotedType=',
      m.quoted.mtype || '-',
      'mediaType=',
      cached.type,
      'sumber= cache'
    )
    return sendMedia(conn, m, cached.type, cached.buffer, cached)
  }

  const { media, type, source, debug } = await findViewOnceMedia(m, conn)
  console.log(
    '[rvo] quotedType=',
    m.quoted.mtype || '-',
    'quotedKeys=',
    Object.keys(m.quoted || {}).join(',') || '-',
    'mediaType=',
    type || '-',
    'sumber=',
    source || '-',
    'cache=',
    !!cached,
    debug
  )
  const target =
    media || (cached?.media ? reviveBuffers(cached.media) : null)
  const targetType = type || cached?.type
  if (!target || !targetType) {
    throw 'Medianya sudah tidak ada di bot, jadi tidak bisa dibuka. Kirim ulang view once-nya, lalu reply pakai .rvo ya.'
  }

  const buffer = await downloadMedia(conn, target, targetType)
  if (!buffer?.length) throw 'Gagal download media view once-nya.'
  return sendMedia(conn, m, targetType, buffer, {
    caption: target.caption || cached?.caption || '',
    mimetype: target.mimetype || cached?.mimetype,
    ptt: target.ptt ?? cached?.ptt
  })
}
handler.help = ['rvo']
handler.tags = ['tools']
handler.command = /^(retrieve|rvo)$/i

// Tangkap view once begitu masuk, sebelum dikutip WhatsApp jadi polos.
handler.all = async function (m) {
  try {
    const conn = this
    if (!m?.message || !m.id || cache.has(m.id)) return
    const found = collectMedia(m.message).find(
      (c) => c.viewOnce && (c.media.url || c.media.directPath)
    )
    if (!found) return
    const { media, type } = found
    const entry = {
      type,
      caption: media.caption || '',
      mimetype: media.mimetype,
      ptt: !!media.ptt,
      media: reviveBuffers(media),
      buffer: null,
      ts: Date.now()
    }
    cache.set(m.id, entry)
    trimCache()
    console.log('[rvo] tangkap view once', type, 'id=', m.id, 'chat=', m.chat)
    const size = Number(media.fileLength || 0)
    if (!size || size <= MAX_BYTES) {
      entry.buffer = await downloadMedia(conn, entry.media, type).catch(
        () => null
      )
      console.log('[rvo] tangkap selesai buffer=', entry.buffer?.length || 0)
    }
  } catch (e) {
    console.log('[rvo] tangkap gagal', e?.message || e)
  }
}
export default handler

function trimCache() {
  const now = Date.now()
  for (const [id, entry] of cache) {
    if (now - (entry.ts || 0) > MAX_AGE) cache.delete(id)
  }
  while (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value)
}

async function downloadMedia(conn, media, type) {
  const kind = type.replace(/Message$/, '')
  if (conn?.downloadM) {
    const buffer = await conn.downloadM(media, kind).catch(() => null)
    if (buffer?.length) return buffer
  }
  const stream = await downloadContentFromMessage(media, kind)
  let buffer = Buffer.from([])
  for await (const chunk of stream) buffer = Buffer.concat([buffer, chunk])
  return buffer
}

function sendMedia(conn, m, type, buffer, { caption, mimetype, ptt } = {}) {
  if (type === 'imageMessage') {
    return conn.sendMessage(
      m.chat,
      { image: buffer, caption: caption || '' },
      { quoted: m }
    )
  }
  if (type === 'videoMessage') {
    return conn.sendMessage(
      m.chat,
      { video: buffer, caption: caption || '' },
      { quoted: m }
    )
  }
  return conn.sendMessage(
    m.chat,
    {
      audio: buffer,
      mimetype: mimetype || 'audio/ogg; codecs=opus',
      ptt: !!ptt
    },
    { quoted: m }
  )
}

async function findViewOnceMedia(m, conn) {
  const quoted = m.quoted
  const sources = []

  if (quoted?.id) {
    const originals = originalMessages(conn, quoted.id)
    // Store bawaan fork punya loadMessage(jid, id) async.
    for (const jid of [m.chat, quoted.chat]) {
      try {
        const found = await conn?.inMemoryStore?.loadMessage?.(jid, quoted.id)
        if (found) originals.push(found)
      } catch {}
    }
    for (const original of originals) {
      if (original?.message) sources.push(['pesan asli', original.message])
    }
  }
  const rawQuoted = m.msg?.contextInfo?.quotedMessage
  if (rawQuoted) sources.push(['quoted', rawQuoted])
  try {
    if (quoted?.vM?.message) sources.push(['quoted', quoted.vM.message])
  } catch {}
  try {
    if (quoted?.mediaMessage) sources.push(['quoted', quoted.mediaMessage])
  } catch {}
  // Quoted-nya sendiri bisa berupa isi media polos (imageMessage dsb).
  if (quoted && MEDIA_TYPES.includes(quoted.mtype)) {
    sources.push(['quoted', { [quoted.mtype]: quoted }])
  }

  let fallback = null
  let candidates = 0
  for (const [source, src] of sources) {
    for (const cand of collectMedia(src)) {
      if (!(cand.media.url || cand.media.directPath)) continue
      candidates++
      const found = {
        media: reviveBuffers(cand.media),
        type: cand.type,
        source
      }
      if (cand.viewOnce) return { ...found, debug: `kandidat=${candidates}` }
      fallback = fallback || found
    }
  }
  if (fallback) return { ...fallback, debug: `kandidat=${candidates}` }
  return {
    media: null,
    type: null,
    source: null,
    debug: `kandidat=${candidates} sumber=${sources.length}`
  }
}

// Semua kandidat pesan asli dengan id itu dari store bot. Store bisa
// menyimpan salinan hasil rekonstruksi quoted di samping pesan aslinya,
// jadi kembalikan semuanya dan biar pemanggil memilih yang berisi media.
function originalMessages(conn, id) {
  const out = []
  try {
    const mem = conn?.inMemoryStore
    if (mem?.messages) {
      for (const list of Object.values(mem.messages)) {
        const found = list?.get?.(id)
        if (found) out.push(found)
      }
    }
  } catch {}
  try {
    for (const chat of Object.values(conn?.chats || {})) {
      const messages = chat?.messages
      if (!messages || typeof messages !== 'object') continue
      if (messages[id]) out.push(messages[id])
      // Kadang tersimpan dengan key lain, jadi scan isi pesannya juga.
      for (const value of Object.values(messages)) {
        if (value?.key?.id === id && value !== messages[id]) out.push(value)
      }
    }
  } catch {}
  try {
    const found = conn?.loadMessage?.(id)
    if (found) out.push(found)
  } catch {}
  return out
}

// Kumpulkan semua media di dalam pesan, bentuk wrapper apa pun
// (viewOnceMessage/V2/V2Extension, ephemeralMessage, media polos).
// Lewati contextInfo supaya tidak nyasar ke quotedMessage pesan lain,
// dan lewati Buffer/Uint8Array (mediaKey dan kawan-kawan).
function collectMedia(obj, out = [], insideViewOnce = false, depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 8) return out
  if (Buffer.isBuffer(obj) || obj instanceof Uint8Array) return out
  for (const [key, value] of Object.entries(obj)) {
    if (key === 'contextInfo' || !value || typeof value !== 'object') continue
    const viewOnce = insideViewOnce || /^viewOnceMessage/.test(key)
    if (MEDIA_TYPES.includes(key)) {
      out.push({ media: value, type: key, viewOnce: viewOnce || !!value.viewOnce })
    } else {
      collectMedia(value, out, viewOnce, depth + 1)
    }
  }
  return out
}

// Salinan quoted melewati JSON, jadi field Buffer (mediaKey, sha256,
// thumbnail) berubah jadi { type: 'Buffer', data: [...] } atau string
// base64. Kembalikan jadi Buffer biar download tidak gagal dekripsi.
function reviveBuffers(media) {
  const out = { ...media }
  for (const key of [
    'mediaKey',
    'fileEncSha256',
    'fileSha256',
    'jpegThumbnail',
    'midQualityFileSha256'
  ]) {
    const v = out[key]
    if (!v || Buffer.isBuffer(v)) continue
    if (v.type === 'Buffer' && Array.isArray(v.data)) {
      out[key] = Buffer.from(v.data)
    } else if (typeof v === 'string') {
      out[key] = Buffer.from(v, 'base64')
    } else if (Array.isArray(v)) {
      out[key] = Buffer.from(v)
    }
  }
  return out
}
