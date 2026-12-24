import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

let { downloadContentFromMessage } = await import('@whiskeysockets/baileys')

// Buka pesan view once yang di-reply lalu kirim ulang sebagai media biasa.
//
// Masalah di pemakaian asli: WhatsApp mengutip view once sebagai
// imageMessage/videoMessage polos TANPA url, directPath, dan mediaKey,
// jadi quoted-nya sendiri tidak bisa di-download. Pesan aslinya juga
// belum tentu ada di store (mis. dikirim sebelum bot nyala, atau gagal
// dekripsi CIPHERTEXT). Makanya media view once ditangkap dan
// di-download begitu pesan masuk, disimpan di cache berdasarkan id
// pesan, lalu .rvo tinggal mengambil dari cache itu.
//
// Tangkapannya tidak boleh cuma mengandalkan handler.all: handler
// utama hanya memproses pesan TERAKHIR di tiap batch messages.upsert
// dan berhenti sebelum loop plugin untuk pesan isBaileys, mode self,
// broadcast, dan chat/user yang dibanned. View once yang datang
// bareng pesan lain atau kena salah satu gerbang itu tidak akan
// pernah sampai ke handler.all. Makanya plugin ini juga memasang
// listener sendiri langsung ke event socket (messages.upsert semua
// isi batch + messages.update untuk hasil dekripsi ulang), dan
// handler.all tinggal jadi jalur cadangan.
//
// Cache disimpan di globalThis supaya tidak hilang saat plugin
// hot-reload. Jalur lama (cari di store + quoted) tetap jadi fallback.
const MEDIA_TYPES = ['imageMessage', 'videoMessage', 'audioMessage']
const MAX_CACHE = 30
const MAX_BYTES = 50 * 1024 * 1024
const MAX_AGE = 6 * 60 * 60 * 1000
if (!globalThis.__rvoViewOnceCache) globalThis.__rvoViewOnceCache = new Map()
const cache = globalThis.__rvoViewOnceCache

// Cache di memori saja hilang setiap bot restart, dan bot ini sering
// restart. Tangkapan yang sudah ter-download disimpan juga ke disk
// (tmp/rvo-cache) supaya .rvo tetap bisa sesudah restart, selama
// view once-nya memang sempat tertangkap saat masuk.
const CACHE_DIR = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'tmp',
  'rvo-cache'
)
function cacheFile(id, ext) {
  return path.join(CACHE_DIR, String(id).replace(/[^A-Za-z0-9_-]/g, '_') + ext)
}
function saveEntry(entry) {
  try {
    if (!entry?.buffer?.length) return
    fs.mkdirSync(CACHE_DIR, { recursive: true })
    const { buffer, media, ...meta } = entry
    fs.writeFileSync(cacheFile(entry.id, '.bin'), buffer)
    fs.writeFileSync(cacheFile(entry.id, '.json'), JSON.stringify(meta))
  } catch (e) {
    console.log('[rvo] simpan cache gagal', e?.message || e)
  }
}
function deleteEntryFiles(id) {
  try {
    fs.rmSync(cacheFile(id, '.bin'), { force: true })
    fs.rmSync(cacheFile(id, '.json'), { force: true })
  } catch {}
}
function loadCacheFromDisk() {
  try {
    if (!fs.existsSync(CACHE_DIR)) return
    let loaded = 0
    for (const name of fs.readdirSync(CACHE_DIR)) {
      if (!name.endsWith('.json')) continue
      try {
        const meta = JSON.parse(
          fs.readFileSync(path.join(CACHE_DIR, name), 'utf8')
        )
        if (!meta?.id || cache.has(meta.id)) continue
        if (Date.now() - (meta.ts || 0) > MAX_AGE) {
          deleteEntryFiles(meta.id)
          continue
        }
        const buffer = fs.readFileSync(cacheFile(meta.id, '.bin'))
        if (!buffer.length) continue
        cache.set(meta.id, { ...meta, media: null, buffer })
        loaded++
      } catch {}
    }
    if (loaded) console.log('[rvo] cache dimuat dari disk:', loaded)
  } catch (e) {
    console.log('[rvo] muat cache gagal', e?.message || e)
  }
}
loadCacheFromDisk()

let handler = async (m, { conn }) => {
  ensureListener(conn)
  // Sama seperti readviewonce sitara: wajib reply media
  // audio/gambar/video, lalu pastikan media itu view once.
  if (!m.quoted) throw 'Reply pesan view once-nya dulu ya.'
  trimCache()

  const quotedId = m.quoted.id
  let cached = quotedId ? cache.get(quotedId) : null
  const quotedMsgType = m.quoted?.mtype
  const rawContent =
    m.quoted?.[quotedMsgType] || m.quoted?.message?.[quotedMsgType] || m.quoted
  const rawQuoted = m.msg?.contextInfo?.quotedMessage
  const isViewOnce = Boolean(
    rawContent?.viewOnce ||
      m.quoted?.viewOnce ||
      m.quoted?.message?.viewOnceMessage ||
      m.quoted?.message?.viewOnceMessageV2 ||
      m.quoted?.message?.viewOnceMessageV2Extension ||
      rawQuoted?.viewOnceMessage ||
      rawQuoted?.viewOnceMessageV2 ||
      rawQuoted?.viewOnceMessageV2Extension ||
      // Quoted WhatsApp kadang polos tanpa flag viewOnce sama sekali;
      // kalau id-nya ada di cache tangkapan, itu bukti view once.
      cached
  )
  const quotedType = MEDIA_TYPES.includes(quotedMsgType)
    ? quotedMsgType
    : cached?.type ||
      collectMedia(rawQuoted || m.quoted?.message || {})[0]?.type ||
      null
  if (!quotedType) {
    throw 'Reply pesan view once (audio/gambar/video) dulu ya.'
  }
  if (!isViewOnce) {
    // Flag-nya bisa hilang di quoted, jadi jangan langsung ditolak:
    // pesan aslinya di store masih mungkin view once. Penolakan
    // final dilakukan di bawah kalau memang bukan view once.
    console.log('[rvo] flag viewOnce tidak ada di quoted, cek store/cache')
  }
  // Cadangan kalau stanzaId quoted tidak cocok dengan id cache:
  // view once terakhir di chat yang sama, tipe sama, masih baru.
  if (!cached && isViewOnce) {
    cached = latestInChat(m.chat, quotedType)
    if (cached)
      console.log(
        '[rvo] cache id tidak cocok, pakai view once terakhir di chat ini id=',
        cached.id,
        'quotedId=',
        quotedId
      )
  }
  if (cached?.buffer?.length) {
    console.log(
      '[rvo] quotedType=',
      m.quoted.mtype || '-',
      'mediaType=',
      cached.type,
      'sumber= cache'
    )
    return sendMedia(conn, m, cached.type, cached.buffer, {
      ...cached,
      caption: m.quoted?.text || cached.caption || ''
    })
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
    'cacheSize=',
    cache.size,
    'quotedId=',
    quotedId || '-',
    debug
  )
  const target =
    media || (cached?.media ? reviveBuffers(cached.media) : null)
  const targetType = type || cached?.type
  if (!target || !targetType) {
    if (!isViewOnce) throw 'Reply pesan view once-nya dulu ya.'
    throw 'Medianya sudah tidak ada di bot, jadi tidak bisa dibuka. Kirim ulang view once-nya, lalu reply pakai .rvo ya.'
  }

  const buffer = await downloadMedia(conn, target, targetType).catch(
    () => null
  )
  if (!buffer?.length) throw 'Gagal mengunduh media sekali lihat.'
  return sendMedia(conn, m, targetType, buffer, {
    caption: m.quoted?.text || target.caption || cached?.caption || ''
  })
}
handler.help = ['readviewonce', 'rvo']
handler.tags = ['tools']
handler.command = /^(readviewonce|rvo|retrieve)$/i

// Tangkap view once begitu masuk, sebelum dikutip WhatsApp jadi polos.
// Jalur utama: listener event socket sendiri, dipasang sekali per
// koneksi (guard di globalThis supaya hot-reload tidak dobel).
const LISTENER_VERSION = 3
function ensureListener(conn) {
  try {
    if (!conn?.ev?.on) return
    if (
      globalThis.__rvoListenerConn === conn &&
      globalThis.__rvoListenerVersion === LISTENER_VERSION
    )
      return
    // Lepas listener versi lama (hot-reload) supaya tidak dobel.
    const old = globalThis.__rvoListenerFns
    if (old && globalThis.__rvoListenerConn?.ev?.off) {
      globalThis.__rvoListenerConn.ev.off('messages.upsert', old.upsert)
      globalThis.__rvoListenerConn.ev.off('messages.update', old.update)
      if (old.history)
        globalThis.__rvoListenerConn.ev.off('messaging-history.set', old.history)
    }
    const fns = {
      upsert: ({ messages } = {}) => {
        for (const raw of messages || []) captureMessage(conn, raw)
      },
      // Pesan yang awalnya gagal dekripsi (CIPHERTEXT) kadang baru
      // utuh lewat messages.update setelah dekripsi ulang berhasil.
      update: (updates) => {
        for (const u of updates || []) {
          if (u?.update?.message)
            captureMessage(conn, { key: u.key, message: u.update.message })
        }
      },
      // Sinkronisasi riwayat sesudah reconnect kadang membawa pesan
      // yang terlewat saat bot mati; tangkap juga dari sini.
      history: ({ messages } = {}) => {
        for (const raw of messages || []) captureMessage(conn, raw)
      }
    }
    conn.ev.on('messages.upsert', fns.upsert)
    conn.ev.on('messages.update', fns.update)
    conn.ev.on('messaging-history.set', fns.history)
    globalThis.__rvoListenerConn = conn
    globalThis.__rvoListenerVersion = LISTENER_VERSION
    globalThis.__rvoListenerFns = fns
    console.log('[rvo] listener tangkap view once terpasang')
  } catch (e) {
    console.log('[rvo] pasang listener gagal', e?.message || e)
  }
}

async function captureMessage(conn, raw) {
  try {
    const id = raw?.key?.id || raw?.id
    const chat = raw?.key?.remoteJid || raw?.chat || ''
    if (!raw?.message || !id || cache.has(id)) return
    const medias = collectMedia(raw.message)
    if (medias.length)
      console.log(
        '[rvo] media masuk',
        medias.map((c) => c.type + (c.viewOnce ? ':viewOnce' : '')).join(','),
        'id=',
        id,
        'chat=',
        chat
      )
    const found = medias.find(
      (c) => c.viewOnce && (c.media.url || c.media.directPath)
    )
    if (!found) return
    const { media, type } = found
    const entry = {
      id,
      chat,
      type,
      caption: media.caption || '',
      mimetype: media.mimetype,
      ptt: !!media.ptt,
      media: reviveBuffers(media),
      buffer: null,
      ts: Date.now()
    }
    cache.set(id, entry)
    trimCache()
    console.log('[rvo] tangkap view once', type, 'id=', id, 'chat=', chat)
    const size = Number(media.fileLength?.toString?.() || media.fileLength || 0)
    if (!size || size <= MAX_BYTES) {
      entry.buffer = await downloadMedia(conn, entry.media, type).catch(
        () => null
      )
      console.log('[rvo] tangkap selesai buffer=', entry.buffer?.length || 0)
      saveEntry(entry)
    }
  } catch (e) {
    console.log('[rvo] tangkap gagal', e?.message || e)
  }
}

function latestInChat(chat, type) {
  let best = null
  for (const entry of cache.values()) {
    if (entry.chat !== chat) continue
    if (type && entry.type !== type) continue
    if (Date.now() - (entry.ts || 0) > 15 * 60 * 1000) continue
    if (!best || entry.ts > best.ts) best = entry
  }
  return best
}

// Cadangan kalau listener belum terpasang (mis. plugin baru
// hot-reload dan belum ada pesan yang lewat).
handler.all = async function (m) {
  ensureListener(this)
  return captureMessage(this, m)
}
export default handler

// Pasang listener sejak plugin dimuat kalau koneksinya sudah ada,
// supaya view once pertama setelah hot-reload pun ketangkap.
// Kalau koneksi diganti (reconnect), handler.all memasangnya ulang.
ensureListener(globalThis.conn)
// Reconnect mengganti objek conn, listener lama ikut mati bersamanya.
// Cek berkala supaya listener selalu terpasang di conn yang aktif,
// bukan menunggu ada pesan yang lolos gerbang handler dulu.
if (!globalThis.__rvoListenerTimer) {
  globalThis.__rvoListenerTimer = setInterval(
    () => ensureListener(globalThis.conn),
    15000
  )
  globalThis.__rvoListenerTimer.unref?.()
}

function trimCache() {
  const now = Date.now()
  for (const [id, entry] of cache) {
    if (now - (entry.ts || 0) > MAX_AGE) {
      cache.delete(id)
      deleteEntryFiles(id)
    }
  }
  while (cache.size > MAX_CACHE) {
    const id = cache.keys().next().value
    cache.delete(id)
    deleteEntryFiles(id)
  }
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
      mimetype: 'audio/mpeg'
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

  let candidates = 0
  for (const [source, src] of sources) {
    for (const cand of collectMedia(src)) {
      if (!(cand.media.url || cand.media.directPath)) continue
      candidates++
      if (!cand.viewOnce) continue
      return {
        media: reviveBuffers(cand.media),
        type: cand.type,
        source,
        debug: `kandidat=${candidates}`
      }
    }
  }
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
