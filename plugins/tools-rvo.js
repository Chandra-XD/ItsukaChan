import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import { fileURLToPath } from 'url'
import { jidForms } from '../lib/lid.js'

let baileys = await import('@whiskeysockets/baileys')
let { downloadContentFromMessage, downloadMediaMessage, proto } = baileys

// .rvo — buka media sekali lihat yang di-reply, kirim ulang biasa.
//
// Kenapa ribet: kutipan (quoted) view once dari WhatsApp datang
// sebagai media polos tanpa url/directPath/mediaKey, jadi yang bisa
// dibuka cuma salinan pesan aslinya. Salinan itu harus ditangkap
// sebelum lapisan di atasnya membuang bungkus viewOnce-nya, makanya
// plugin ini:
//   1. menyalin hasil decode proto mentah begitu pesan dibaca,
//   2. mengarsipkan media berkunci berdasarkan id pesan, sidik berkas
//      (fileSha256), dan sidik thumbnail-nya,
//   3. saat .rvo dipanggil, mencari arsip itu lalu menyisir store
//      bot memakai semua bentuk JID pengirim/chat (LID dan PN),
//   4. mengunduh dari arsip; hasil unduhan disimpan ke disk
//      (tmp/rvo-cache) supaya tetap bisa sesudah bot restart.
//
// Ide snapshot proto + arsip sidik berkas terinspirasi dari plugin
// read-view-once karya Nimzz; implementasi di sini ditulis ulang
// untuk arsitektur ItsukaChan, bukan salinan kodenya. Patch-nya
// sengaja hanya di decode pesan: tidak mengubah payload klien dan
// tidak memaksa reconnect, supaya koneksi utama tidak terganggu.

const JENIS_MEDIA = {
  imageMessage: 'image',
  videoMessage: 'video',
  ptvMessage: 'video',
  audioMessage: 'audio',
  stickerMessage: 'sticker',
  documentMessage: 'document'
}
const BUNGKUS_SEKALI_LIHAT = [
  'viewOnceMessage',
  'viewOnceMessageV2',
  'viewOnceMessageV2Extension'
]
const BUNGKUS_LAIN = [
  'ephemeralMessage',
  'deviceSentMessage',
  'documentWithCaptionMessage',
  'editedMessage',
  'associatedChildMessage'
]
const MAKS_ARSIP = 300
const MAKS_TERTUNDA = 200
const MAKS_BYTE = 50 * 1024 * 1024
const MAKS_UMUR = 6 * 60 * 60 * 1000
const TANDA_SALINAN = Symbol.for('itsuka.vo.salin')

// Arsip di globalThis supaya hot-reload plugin tidak mengosongkannya.
if (!globalThis.__itsukaVoArsip) {
  globalThis.__itsukaVoArsip = {
    perId: new Map(),
    perSidik: new Map(),
    perThumb: new Map(),
    terakhir: [],
    tertunda: []
  }
}
const arsip = globalThis.__itsukaVoArsip

const DIR_CACHE = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'tmp',
  'rvo-cache'
)
const berkasCache = (id, ext) =>
  path.join(DIR_CACHE, String(id).replace(/[^A-Za-z0-9_-]/g, '_') + ext)

function simpanKeDisk(rekaman) {
  try {
    if (!rekaman?.id || !rekaman.buffer?.length) return
    fs.mkdirSync(DIR_CACHE, { recursive: true })
    const { buffer, body, key, ...meta } = rekaman
    fs.writeFileSync(berkasCache(rekaman.id, '.bin'), buffer)
    fs.writeFileSync(berkasCache(rekaman.id, '.json'), JSON.stringify(meta))
  } catch (e) {
    console.log('[rvo] simpan cache gagal', e?.message || e)
  }
}
function hapusDariDisk(id) {
  try {
    fs.rmSync(berkasCache(id, '.bin'), { force: true })
    fs.rmSync(berkasCache(id, '.json'), { force: true })
  } catch {}
}
function muatDariDisk() {
  try {
    if (!fs.existsSync(DIR_CACHE)) return
    let jumlah = 0
    for (const nama of fs.readdirSync(DIR_CACHE)) {
      if (!nama.endsWith('.json')) continue
      try {
        const meta = JSON.parse(fs.readFileSync(path.join(DIR_CACHE, nama), 'utf8'))
        if (!meta?.id || arsip.perId.has(meta.id)) continue
        if (Date.now() - (meta.ts || 0) > MAKS_UMUR) {
          hapusDariDisk(meta.id)
          continue
        }
        const buffer = fs.readFileSync(berkasCache(meta.id, '.bin'))
        if (!buffer.length) continue
        arsip.perId.set(meta.id, { ...meta, body: null, key: null, buffer })
        jumlah++
      } catch {}
    }
    if (jumlah) console.log('[rvo] cache dimuat dari disk:', jumlah)
  } catch (e) {
    console.log('[rvo] muat cache gagal', e?.message || e)
  }
}
muatDariDisk()

// ---------- util bentuk data ----------

function jadiBuffer(nilai) {
  if (!nilai) return null
  if (Buffer.isBuffer(nilai)) return nilai
  if (nilai instanceof Uint8Array) return Buffer.from(nilai)
  if (typeof nilai === 'string') {
    try {
      return Buffer.from(nilai, 'base64')
    } catch {
      return null
    }
  }
  if (nilai?.type === 'Buffer' && Array.isArray(nilai.data))
    return Buffer.from(nilai.data)
  if (Array.isArray(nilai)) return Buffer.from(nilai)
  if (typeof nilai === 'object') {
    const kunci = Object.keys(nilai)
    if (kunci.length && kunci.every((k) => /^\d+$/.test(k)))
      return Buffer.from(
        kunci.sort((a, b) => a - b).map((k) => Number(nilai[k]))
      )
  }
  return null
}

function salinDalam(nilai, dalam = 0) {
  if (!nilai || typeof nilai !== 'object' || dalam > 12) return nilai
  if (Buffer.isBuffer(nilai) || nilai instanceof Uint8Array)
    return Buffer.from(nilai)
  if (Array.isArray(nilai)) return nilai.map((v) => salinDalam(v, dalam + 1))
  const hasil = {}
  for (const k of Object.keys(nilai)) {
    if (k.startsWith('$')) continue
    hasil[k] = salinDalam(nilai[k], dalam + 1)
  }
  return hasil
}

const sidikBerkas = (body) => {
  const buf = jadiBuffer(body?.fileSha256)
  return buf?.length ? buf.toString('hex') : ''
}
const sidikThumb = (body) => {
  const buf = jadiBuffer(body?.jpegThumbnail)
  return buf?.length
    ? crypto.createHash('sha1').update(buf).digest('hex')
    : ''
}

// Kupas bungkus pesan sampai ketemu isi medianya. Mengembalikan tipe
// proto, isi media, apakah ini sekali lihat, dan apakah kuncinya
// cukup buat mengunduh (mediaKey + directPath/url).
function kupasBungkus(pesan) {
  let simpul = pesan?.[TANDA_SALINAN] || pesan
  let sekaliLihat = false
  for (let langkah = 0; simpul && typeof simpul === 'object' && langkah < 10; langkah++) {
    const kunciVo = BUNGKUS_SEKALI_LIHAT.find((k) => simpul[k]?.message)
    if (kunciVo) {
      sekaliLihat = true
      simpul = simpul[kunciVo].message
      continue
    }
    const kunciLain = BUNGKUS_LAIN.find((k) => simpul[k]?.message)
    if (kunciLain) {
      simpul = simpul[kunciLain].message
      continue
    }
    break
  }
  if (!simpul || typeof simpul !== 'object')
    return { tipe: null, body: null, sekaliLihat, siapUnduh: false }
  const tipe =
    Object.keys(simpul).find(
      (k) => k in JENIS_MEDIA || k === 'extendedTextMessage' || k === 'conversation'
    ) || null
  const body = tipe ? simpul[tipe] : null
  if (body && typeof body === 'object' && body.viewOnce) sekaliLihat = true
  const siapUnduh = Boolean(
    body &&
      typeof body === 'object' &&
      jadiBuffer(body.mediaKey)?.length &&
      (body.directPath || body.url)
  )
  return { tipe, body, sekaliLihat, siapUnduh, simpul }
}

// Cek cepat: ada jejak bungkus sekali lihat / media berkunci di
// dekat permukaan? Dipakai di jalur decode yang panas supaya pesan
// teks biasa tidak ikut disalin.
function adaJejak(pesan, dalam = 0) {
  if (!pesan || typeof pesan !== 'object' || dalam > 3) return false
  for (const k of Object.keys(pesan)) {
    if (BUNGKUS_SEKALI_LIHAT.includes(k)) return true
    if (k in JENIS_MEDIA && pesan[k]?.viewOnce) return true
    if (BUNGKUS_LAIN.includes(k) && adaJejak(pesan[k]?.message, dalam + 1))
      return true
  }
  return false
}

// ---------- arsip ----------

function pangkasArsip() {
  const sekarang = Date.now()
  for (const [id, rekaman] of arsip.perId) {
    if (sekarang - (rekaman.ts || 0) > MAKS_UMUR) {
      arsip.perId.delete(id)
      hapusDariDisk(id)
    }
  }
  while (arsip.perId.size > MAKS_ARSIP) {
    const id = arsip.perId.keys().next().value
    arsip.perId.delete(id)
    hapusDariDisk(id)
  }
  for (const peta of [arsip.perSidik, arsip.perThumb]) {
    while (peta.size > MAKS_ARSIP) peta.delete(peta.keys().next().value)
  }
  while (arsip.terakhir.length > MAKS_ARSIP) arsip.terakhir.shift()
  arsip.tertunda = arsip.tertunda.filter(
    (r) => sekarang - (r.ts || 0) < 30 * 60 * 1000
  )
  while (arsip.tertunda.length > MAKS_TERTUNDA) arsip.tertunda.shift()
}

// Catat satu pesan ke arsip. Rekaman lama yang sudah berkunci tidak
// ditimpa salinan yang lebih miskin (mis. hasil rekonstruksi quoted).
function catatArsip({ id = null, key = null, chat = '', pesan }) {
  if (!pesan || typeof pesan !== 'object') return null
  const sumber = pesan[TANDA_SALINAN] || pesan
  const { tipe, body, sekaliLihat, siapUnduh } = kupasBungkus(sumber)
  if (!tipe || !(tipe in JENIS_MEDIA)) return null
  if (!sekaliLihat && !siapUnduh) return null

  const lama = id ? arsip.perId.get(id) : null
  if (lama?.body && jadiBuffer(lama.body.mediaKey)?.length && !siapUnduh)
    return lama

  const rekaman = lama || {}
  Object.assign(rekaman, {
    id: id || rekaman.id || null,
    key: key ? salinDalam(key) : rekaman.key || null,
    chat: chat || key?.remoteJid || rekaman.chat || '',
    type: tipe,
    caption: body?.caption || rekaman.caption || '',
    mimetype: body?.mimetype || rekaman.mimetype,
    fileName: body?.fileName || rekaman.fileName,
    ptt: Boolean(body?.ptt ?? rekaman.ptt),
    sekaliLihat: sekaliLihat || Boolean(rekaman.sekaliLihat),
    body: siapUnduh || !rekaman.body ? salinDalam(body) : rekaman.body,
    buffer: rekaman.buffer || null,
    ts: rekaman.ts || Date.now()
  })
  if (rekaman.id) arsip.perId.set(rekaman.id, rekaman)
  const sidik = sidikBerkas(rekaman.body)
  if (sidik) arsip.perSidik.set(sidik, rekaman)
  const thumb = sidikThumb(rekaman.body)
  if (thumb) arsip.perThumb.set(thumb, rekaman)
  if (siapUnduh && !arsip.terakhir.includes(rekaman))
    arsip.terakhir.push(rekaman)
  pangkasArsip()
  return rekaman
}

// Salinan decode yang belum punya id pesan: parkir dulu, nanti
// dicocokkan ke pesan masuknya lewat sidik berkas/thumbnail.
function parkirSalinan(pesanMentah) {
  const rekaman = catatArsip({ pesan: pesanMentah })
  if (!rekaman || rekaman.id) return rekaman
  if (!arsip.tertunda.includes(rekaman)) arsip.tertunda.push(rekaman)
  return rekaman
}

function ambilTertunda(body) {
  const sidik = sidikBerkas(body)
  if (sidik && arsip.perSidik.has(sidik)) return arsip.perSidik.get(sidik)
  const thumb = sidikThumb(body)
  if (thumb && arsip.perThumb.has(thumb)) return arsip.perThumb.get(thumb)
  return null
}

// ---------- snapshot proto ----------

// Satu-satunya patch global: sesudah proto.Message.decode, kalau
// hasilnya media sekali lihat, simpan salinan dalamnya dan tempelkan
// ke objek hasil decode sebagai properti tak terenumerasi. Lapisan
// di atasnya boleh membuang bungkusnya; salinan kita tetap utuh.
// Kegagalan di sini tidak boleh mengganggu decode aslinya.
function pasangSnapshotProto() {
  try {
    const Pesan = proto?.Message
    if (!Pesan || typeof Pesan.decode !== 'function') return
    if (globalThis.__itsukaVoDecodeAsli) return
    const decodeAsli = Pesan.decode
    globalThis.__itsukaVoDecodeAsli = decodeAsli
    Pesan.decode = function (...args) {
      const hasil = decodeAsli.apply(this, args)
      try {
        if (hasil && adaJejak(hasil)) {
          const salinan = salinDalam(hasil)
          Object.defineProperty(hasil, TANDA_SALINAN, {
            value: salinan,
            enumerable: false,
            configurable: true
          })
          parkirSalinan(salinan)
        }
      } catch {}
      return hasil
    }
    console.log('[rvo] snapshot proto terpasang')
  } catch (e) {
    console.log('[rvo] pasang snapshot gagal', e?.message || e)
  }
}
pasangSnapshotProto()

// ---------- unduh ----------

function rapikanBody(body) {
  const hasil = { ...body }
  for (const k of ['mediaKey', 'fileEncSha256', 'fileSha256', 'jpegThumbnail']) {
    const buf = jadiBuffer(hasil[k])
    if (buf) hasil[k] = buf
  }
  return hasil
}

async function unduhSekali(conn, rekaman) {
  const jenis = JENIS_MEDIA[rekaman.type]
  const tipeProto = rekaman.type === 'ptvMessage' ? 'videoMessage' : rekaman.type
  const body = rapikanBody(rekaman.body)
  if (body.directPath || body.url) {
    try {
      const aliran = await downloadContentFromMessage(body, jenis)
      const potongan = []
      for await (const c of aliran) potongan.push(c)
      const buffer = Buffer.concat(potongan)
      if (buffer.length) return buffer
    } catch {}
  }
  // Jalur kedua: downloadMediaMessage dengan pesan sintetis, sekalian
  // minta unggah ulang kalau directPath-nya sudah basi/kosong.
  const pesanSintetis = {
    key: rekaman.key || { remoteJid: rekaman.chat, id: rekaman.id, fromMe: false },
    message: { [tipeProto]: body }
  }
  const buffer = await downloadMediaMessage(pesanSintetis, 'buffer', {}, {
    reuploadRequest: conn?.updateMediaMessage?.bind(conn)
  }).catch(() => null)
  if (buffer?.length) return buffer
  if (typeof conn?.updateMediaMessage === 'function' && rekaman.key?.id) {
    const segar = await conn.updateMediaMessage(pesanSintetis).catch(() => null)
    const bodySegar = segar?.message?.[tipeProto]
    if (bodySegar) {
      rekaman.body = rapikanBody(bodySegar)
      return unduhSekali(conn, { ...rekaman, key: null })
    }
  }
  return null
}

async function pastikanBuffer(conn, rekaman) {
  if (rekaman.buffer?.length) return rekaman.buffer
  if (!rekaman.body) return null
  const ukuran = Number(
    rekaman.body.fileLength?.toString?.() || rekaman.body.fileLength || 0
  )
  if (ukuran > MAKS_BYTE) return null
  rekaman.buffer = await unduhSekali(conn, rekaman).catch(() => null)
  if (rekaman.buffer?.length) simpanKeDisk(rekaman)
  return rekaman.buffer
}

// ---------- tangkap pesan masuk ----------

async function tangkapPesan(conn, mentah) {
  try {
    const id = mentah?.key?.id || mentah?.id
    const chat = mentah?.key?.remoteJid || mentah?.chat || ''
    if (!mentah?.message || !id) return
    let rekaman = catatArsip({ id, key: mentah.key, chat, pesan: mentah.message })
    if (!rekaman?.body) {
      // Pesan masuknya sudah ditelanjangi: cocokkan ke salinan
      // tertunda lewat sidik berkas/thumbnail isi quoted-nya.
      const { body } = kupasBungkus(mentah.message)
      const tertunda = body ? ambilTertunda(body) : null
      if (tertunda) {
        rekaman = catatArsip({
          id,
          key: mentah.key,
          chat,
          pesan: { [tertunda.type]: tertunda.body }
        })
        if (rekaman) rekaman.sekaliLihat = true
      }
    }
    if (!rekaman?.sekaliLihat) return
    console.log('[rvo] tangkap sekali lihat', rekaman.type, 'id=', id, 'chat=', chat)
    const buffer = await pastikanBuffer(conn, rekaman)
    console.log('[rvo] tangkap selesai buffer=', buffer?.length || 0)
  } catch (e) {
    console.log('[rvo] tangkap gagal', e?.message || e)
  }
}

const VERSI_LISTENER = 4
function pasangListener(conn) {
  try {
    if (!conn?.ev?.on) return
    if (
      globalThis.__rvoListenerConn === conn &&
      globalThis.__rvoListenerVersion === VERSI_LISTENER
    )
      return
    const lama = globalThis.__rvoListenerFns
    if (lama && globalThis.__rvoListenerConn?.ev?.off) {
      globalThis.__rvoListenerConn.ev.off('messages.upsert', lama.upsert)
      globalThis.__rvoListenerConn.ev.off('messages.update', lama.update)
      if (lama.history)
        globalThis.__rvoListenerConn.ev.off('messaging-history.set', lama.history)
    }
    const fns = {
      upsert: ({ messages } = {}) => {
        for (const mentah of messages || []) tangkapPesan(conn, mentah)
      },
      update: (updates) => {
        for (const u of updates || []) {
          if (u?.update?.message)
            tangkapPesan(conn, { key: u.key, message: u.update.message })
        }
      },
      history: ({ messages } = {}) => {
        for (const mentah of messages || []) tangkapPesan(conn, mentah)
      }
    }
    // prepend supaya kita membaca pesan sebelum handler lain
    // sempat mengubahnya; kalau tidak didukung, listener biasa.
    const pasang = conn.ev.prependListener
      ? conn.ev.prependListener.bind(conn.ev)
      : conn.ev.on.bind(conn.ev)
    pasang('messages.upsert', fns.upsert)
    pasang('messages.update', fns.update)
    pasang('messaging-history.set', fns.history)
    globalThis.__rvoListenerConn = conn
    globalThis.__rvoListenerVersion = VERSI_LISTENER
    globalThis.__rvoListenerFns = fns
    console.log('[rvo] listener tangkap sekali lihat terpasang')
  } catch (e) {
    console.log('[rvo] pasang listener gagal', e?.message || e)
  }
}

// ---------- cari pesan asli di store, lintas bentuk JID ----------

async function bentukJidSemua(conn, daftar) {
  const hasil = new Set()
  for (const jid of daftar) {
    if (!jid || typeof jid !== 'string') continue
    hasil.add(jid.replace(/:\d+@/, '@'))
    try {
      for (const bentuk of await jidForms(conn, jid)) hasil.add(bentuk)
    } catch {}
  }
  return [...hasil]
}

async function sisirStore(conn, id, jidDaftar) {
  const ketemu = []
  const mem = conn?.inMemoryStore
  for (const jid of jidDaftar) {
    try {
      const pesan = await mem?.loadMessage?.(jid, id)
      if (pesan?.message) ketemu.push(pesan)
    } catch {}
  }
  try {
    if (mem?.messages) {
      for (const daftar of Object.values(mem.messages)) {
        const pesan = daftar?.get?.(id)
        if (pesan?.message) ketemu.push(pesan)
      }
    }
  } catch {}
  try {
    for (const chat of Object.values(conn?.chats || {})) {
      const pesan = chat?.messages?.[id]
      if (pesan?.message) ketemu.push(pesan)
    }
  } catch {}
  try {
    const pesan = conn?.loadMessage?.(id)
    if (pesan?.message) ketemu.push(pesan)
  } catch {}
  return ketemu
}

function kirimMedia(conn, m, rekaman, buffer) {
  const caption = m.quoted?.text || rekaman.caption || ''
  const tujuan = { quoted: m }
  switch (rekaman.type) {
    case 'imageMessage':
      return conn.sendMessage(m.chat, { image: buffer, caption }, tujuan)
    case 'videoMessage':
    case 'ptvMessage':
      return conn.sendMessage(
        m.chat,
        { video: buffer, caption, mimetype: rekaman.mimetype || 'video/mp4' },
        tujuan
      )
    case 'audioMessage':
      return conn.sendMessage(
        m.chat,
        {
          audio: buffer,
          mimetype: rekaman.mimetype || 'audio/ogg; codecs=opus',
          ptt: Boolean(rekaman.ptt)
        },
        tujuan
      )
    case 'stickerMessage':
      return conn.sendMessage(m.chat, { sticker: buffer }, tujuan)
    default:
      return conn.sendMessage(
        m.chat,
        {
          document: buffer,
          mimetype: rekaman.mimetype || 'application/octet-stream',
          fileName: rekaman.fileName || 'sekali-lihat',
          caption
        },
        tujuan
      )
  }
}

let handler = async (m, { conn }) => {
  pasangListener(conn)
  if (!m.quoted) throw 'Reply pesan view once-nya dulu ya.'
  pangkasArsip()

  const idKutipan = m.quoted.id
  const mentahKutipan =
    m.msg?.contextInfo?.quotedMessage || m.quoted?.message || null
  const kupasanKutipan = mentahKutipan ? kupasBungkus(mentahKutipan) : {}
  const tipeKutipan =
    kupasanKutipan.tipe ||
    (m.quoted.mtype in JENIS_MEDIA ? m.quoted.mtype : null)

  // Urutan pencarian: arsip per id, arsip per sidik berkas/thumbnail
  // dari pratinjau kutipan, store bot lintas bentuk JID, isi kutipan
  // itu sendiri, terakhir media sekali lihat terbaru di chat ini.
  const calon = []
  const dorong = (rekaman) => {
    if (rekaman && !calon.includes(rekaman)) calon.push(rekaman)
  }
  if (idKutipan) dorong(arsip.perId.get(idKutipan))
  if (kupasanKutipan.body) dorong(ambilTertunda(kupasanKutipan.body))

  if (idKutipan && !calon.some((r) => r.body || r.buffer?.length)) {
    const jids = await bentukJidSemua(conn, [
      m.chat,
      m.quoted.chat,
      m.quoted.key?.remoteJid,
      m.msg?.contextInfo?.remoteJid,
      m.sender,
      m.quoted.sender,
      m.key?.participant,
      m.key?.participantAlt,
      m.key?.remoteJidAlt
    ])
    for (const asli of await sisirStore(conn, idKutipan, jids)) {
      dorong(
        catatArsip({
          id: idKutipan,
          key: asli.key,
          chat: asli.key?.remoteJid || m.chat,
          pesan: asli.message
        })
      )
    }
  }
  if (mentahKutipan)
    dorong(catatArsip({ id: idKutipan, chat: m.chat, pesan: mentahKutipan }))

  const adaSekaliLihat =
    kupasanKutipan.sekaliLihat ||
    m.quoted.viewOnce ||
    calon.some((r) => r.sekaliLihat)
  if (!adaSekaliLihat && !calon.length)
    throw 'Reply pesan view once-nya dulu ya.'

  for (const rekaman of calon) {
    if (!rekaman.sekaliLihat && !kupasanKutipan.sekaliLihat) continue
    const buffer = await pastikanBuffer(conn, rekaman)
    if (buffer?.length) {
      console.log('[rvo] dibuka', rekaman.type, 'id=', rekaman.id || idKutipan)
      return kirimMedia(conn, m, rekaman, buffer)
    }
  }

  // Cadangan terakhir: sekali lihat terbaru tipe sama di chat ini,
  // kalau stanzaId kutipan tidak cocok dengan id arsip mana pun.
  if (adaSekaliLihat && tipeKutipan) {
    for (let i = arsip.terakhir.length - 1; i >= 0; i--) {
      const rekaman = arsip.terakhir[i]
      if (rekaman.type !== tipeKutipan) continue
      if (rekaman.chat && rekaman.chat !== m.chat) continue
      if (Date.now() - (rekaman.ts || 0) > 15 * 60 * 1000) continue
      const buffer = await pastikanBuffer(conn, rekaman)
      if (buffer?.length) {
        console.log('[rvo] dibuka dari arsip terakhir chat ini id=', rekaman.id)
        return kirimMedia(conn, m, rekaman, buffer)
      }
      break
    }
  }

  throw 'Medianya sudah tidak ada di bot, jadi tidak bisa dibuka. Kirim ulang view once-nya, tunggu 2-3 detik, lalu reply pakai .rvo ya.'
}
handler.help = ['rvo']
handler.tags = ['tools']
handler.command = /^(readviewonce|rvo|retrieve)$/i

// Jalur cadangan kalau listener belum terpasang di koneksi aktif.
handler.all = async function (m) {
  pasangListener(this)
  return tangkapPesan(this, m)
}
export default handler

pasangListener(globalThis.conn)
if (!globalThis.__rvoListenerTimer) {
  globalThis.__rvoListenerTimer = setInterval(
    () => pasangListener(globalThis.conn),
    15000
  )
  globalThis.__rvoListenerTimer.unref?.()
}

// Buat pengujian lokal saja.
handler._uji = { kupasBungkus, catatArsip, ambilTertunda, sisirStore, arsip }
