let { downloadContentFromMessage } = await import('@whiskeysockets/baileys')

// Buka pesan view once yang di-reply lalu kirim ulang sebagai media biasa.
//
// Bentuk quoted view once itu tidak selalu sama:
// - viewOnceMessage / viewOnceMessageV2 / viewOnceMessageV2Extension
//   membungkus imageMessage/videoMessage/audioMessage di dalamnya
// - kadang WhatsApp mengutipnya sebagai media polos dengan flag
//   viewOnce: true, tanpa wrapper sama sekali
// - kadang dibungkus ephemeralMessage juga
// Plugin lama cuma membaca m.quoted.message, jadi bentuk media polos
// bikin m.quoted.message kosong dan handler crash. Di sini media dicari
// mendalam di quoted, dan kalau tidak ketemu, pesan aslinya dicari di
// store bot pakai id quoted (mediaKey di sana masih utuh).
let handler = async (m, { conn }) => {
  if (!m.quoted) throw 'Reply pesan view once-nya dulu ya.'

  const { media, type, source } = findViewOnceMedia(m, conn)
  console.log(
    '[rvo] quotedType=',
    m.quoted.mtype || Object.keys(m.msg?.contextInfo?.quotedMessage || {})[0] || '-',
    'mediaType=',
    type || '-',
    'sumber=',
    source || '-'
  )
  if (!media) {
    throw 'Pesan yang di-reply bukan view once media, atau medianya sudah tidak ada di store bot.'
  }

  const kind = type.replace(/Message$/, '')
  let buffer = null
  if (conn.downloadM) {
    buffer = await conn.downloadM(media, kind).catch(() => null)
  }
  if (!buffer?.length) {
    const stream = await downloadContentFromMessage(media, kind)
    buffer = Buffer.from([])
    for await (const chunk of stream) buffer = Buffer.concat([buffer, chunk])
  }
  if (!buffer?.length) throw 'Gagal download media view once-nya.'

  const caption = media.caption || ''
  if (type === 'imageMessage') {
    return conn.sendMessage(m.chat, { image: buffer, caption }, { quoted: m })
  }
  if (type === 'videoMessage') {
    return conn.sendMessage(m.chat, { video: buffer, caption }, { quoted: m })
  }
  return conn.sendMessage(
    m.chat,
    {
      audio: buffer,
      mimetype: media.mimetype || 'audio/ogg; codecs=opus',
      ptt: !!media.ptt
    },
    { quoted: m }
  )
}
handler.help = ['rvo']
handler.tags = ['tools']
handler.command = /^(retrieve|rvo)$/i
export default handler

const MEDIA_TYPES = ['imageMessage', 'videoMessage', 'audioMessage']

function findViewOnceMedia(m, conn) {
  const quoted = m.quoted
  const sources = []

  // Pesan asli dari store didahulukan: mediaKey-nya masih Buffer utuh,
  // sedangkan salinan quoted hasil JSON bisa mengubah Buffer jadi objek.
  if (quoted?.id) {
    for (const original of originalMessages(conn, quoted.id)) {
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
  for (const [source, src] of sources) {
    for (const type of MEDIA_TYPES) {
      const media = deepFind(src, type)
      if (!media || !(media.url || media.directPath)) continue
      const found = { media: reviveBuffers(media), type, source }
      if (media.viewOnce) return found
      fallback = fallback || found
    }
  }
  return fallback || { media: null, type: null, source: null }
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
      const found = chat?.messages?.[id]
      if (found) out.push(found)
    }
  } catch {}
  try {
    const found = conn?.loadMessage?.(id)
    if (found) out.push(found)
  } catch {}
  return out
}

// Cari field media secara mendalam, bentuk wrapper apa pun. Lewati
// contextInfo supaya tidak nyasar ke quotedMessage pesan lain, dan
// lewati Buffer/Uint8Array (mediaKey dan kawan-kawan).
function deepFind(obj, key, depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 8) return null
  if (Buffer.isBuffer(obj) || obj instanceof Uint8Array) return null
  if (obj[key] && typeof obj[key] === 'object') return obj[key]
  for (const [k, v] of Object.entries(obj)) {
    if (k === 'contextInfo' || !v || typeof v !== 'object') continue
    const found = deepFind(v, key, depth + 1)
    if (found) return found
  }
  return null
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
