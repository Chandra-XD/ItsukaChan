// Kirim ulang pesan yang dibalas oleh pesan yang di-reply (.sendquote).
//
// Masalah di pemakaian asli: plugin lama cuma mengandalkan
// m.getQuotedObj(), yang mengambil pesan dari conn.loadMessage().
// loadMessage mengembalikan kandidat PERTAMA yang id-nya cocok di
// conn.chats, dan itu sering salinan hasil rekonstruksi quoted yang
// disimpan pushMessage — isinya konten pesan sebagaimana dikutip,
// yang contextInfo.quotedMessage-nya sudah dilucuti WhatsApp.
// Pesan bot sendiri bahkan tidak disimpan di conn.chats sama sekali,
// jadi getQuotedObj jatuh ke quoted.vM yang sama-sama sudah dilucuti.
// Hasilnya q.quoted selalu kosong dan bot membalas "Pesan yang kamu
// balas tidak mengandung balasan!" padahal pesannya memang membalas
// pesan lain.
//
// Perbaikannya sama seperti wm/rvo: kumpulkan SEMUA kandidat pesan
// asli dengan id quoted dari store bot (inMemoryStore + conn.chats +
// loadMessage), lalu pilih kandidat yang benar-benar masih membawa
// contextInfo.quotedMessage. Kalau media di dalam balasannya ikut
// dilucuti url/directPath-nya, pesan aslinya dicari lagi di store
// pakai id balasan itu dan yang diteruskan pesan aslinya.
const MEDIA_TYPES = [
  'imageMessage',
  'videoMessage',
  'audioMessage',
  'stickerMessage',
  'documentMessage'
]

async function handler(m, { conn: argConn } = {}) {
  const conn = argConn || this
  if (!m.quoted) throw 'Balas pesannya dulu ya, pakai .sendquote ke pesan yang membalas pesan lain.'

  const found = await findInnerQuoted(conn, m)
  console.log(
    '[sendquote] quotedId=',
    m.quoted.id || '-',
    'kandidat=',
    found.candidates,
    'sumber=',
    found.source || '-',
    'innerType=',
    found.inner?.mtype || '-'
  )
  if (!found.inner) {
    throw 'Pesan yang kamu balas tidak mengandung balasan, atau pesan aslinya sudah tidak ada di bot. Reply pesan yang membalas pesan lain ya.'
  }

  const inner = found.inner
  // Media balasan yang url/directPath-nya dilucuti tidak bisa
  // diteruskan apa adanya. Cari pesan aslinya di store dan teruskan
  // itu, media-nya masih utuh di sana.
  if (MEDIA_TYPES.includes(inner.mtype) && !inner.url && !inner.directPath && inner.id) {
    const original = await findOriginalMedia(conn, m, inner.id)
    if (original) {
      await conn.copyNForward(m.chat, original, true)
      return
    }
  }
  await inner.copyNForward(m.chat, true)
}

// Cari balasan di dalam pesan yang di-reply. Kandidat dicoba dari
// yang paling mungkin utuh: pesan asli di store, baru salinan quoted.
async function findInnerQuoted(conn, m) {
  const id = m.quoted.id
  const candidates = []
  if (id) candidates.push(...(await originalMessages(conn, m, id)))
  try {
    const q = await m.getQuotedObj?.()
    if (q) candidates.push(q)
  } catch {}
  const rawQuoted = m.msg?.contextInfo?.quotedMessage
  if (rawQuoted) {
    candidates.push({
      key: {
        remoteJid: m.chat,
        fromMe: !!m.quoted.fromMe,
        id,
        participant: m.quoted.sender
      },
      message: rawQuoted,
      ...(m.isGroup ? { participant: m.quoted.sender } : {})
    })
  }
  try {
    if (m.quoted.vM) candidates.push(m.quoted.vM)
  } catch {}

  let tried = 0
  for (const candidate of candidates) {
    if (!candidate?.message) continue
    tried++
    let serialized
    try {
      serialized = conn.serializeM(candidate)
    } catch {
      continue
    }
    let inner
    try {
      inner = serialized?.quoted
    } catch {
      inner = null
    }
    if (inner) return { inner, candidates: tried, source: 'store' }
  }
  return { inner: null, candidates: tried, source: null }
}

// Pesan asli media balasan, dipilih yang url/directPath-nya utuh.
async function findOriginalMedia(conn, m, id) {
  for (const candidate of await originalMessages(conn, m, id)) {
    if (!candidate?.message) continue
    let serialized
    try {
      serialized = conn.serializeM(candidate)
    } catch {
      continue
    }
    const media = serialized?.mediaMessage?.[serialized.mediaType]
    if (media?.url || media?.directPath) return serialized
  }
  return null
}

// Semua kandidat pesan asli dengan id itu dari store bot. Store bisa
// menyimpan salinan hasil rekonstruksi quoted (contextInfo-nya sudah
// dilucuti) di samping pesan aslinya, jadi kembalikan semuanya dan
// biar pemanggil memilih yang masih utuh.
async function originalMessages(conn, m, id) {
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
  // Store bawaan fork punya loadMessage(jid, id) async.
  for (const jid of [m.chat, m.quoted?.chat]) {
    if (!jid) continue
    try {
      const found = await conn?.inMemoryStore?.loadMessage?.(jid, id)
      if (found) out.push(found)
    } catch {}
  }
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

handler.help = ['sendquote']
handler.tags = ['tools']
handler.command = /^(q|sendquote)$/i
export default handler
