import webp from 'node-webpmux'

// Ganti watermark (pack/author) stiker yang di-reply.
// Kalau stikernya stiker audio, audionya ikut dipertahankan, tidak
// hilang jadi stiker biasa.
let handler = async (m, { conn, text }) => {
  if (!m.quoted) throw 'Reply stikernya dulu ya.'
  let [packname, ...author] = (text || '').split('|')
  author = (author || []).join('|')

  const { stickerMsg, audioMsg } = quotedSticker(m, conn)
  const mime = stickerMsg?.mimetype || m.quoted.mimetype || ''
  if (!stickerMsg && !/webp/.test(mime)) throw 'Reply stiker ya.'
  if (mime && !/webp/.test(mime)) throw 'Reply stiker ya.'

  let img = null
  if (stickerMsg?.url || stickerMsg?.directPath) {
    img = await conn.downloadM?.(stickerMsg, 'sticker').catch(() => null)
  }
  if (!img?.length) img = await m.quoted.download?.().catch(() => null)
  if (!img?.length) throw 'Gagal download stikernya.'

  const stiker = await addExif(img, packname || global.wm || '', author || '')
  if (!audioMsg) {
    return conn.sendMessage(m.chat, { sticker: stiker }, { quoted: m })
  }
  return sendAudioSticker(conn, m, stiker, audioMsg)
}
handler.help = ['wm']
handler.tags = ['general']
handler.alias = ['wm', 'take']
handler.command = /^(take|wm)$/i
export default handler

// Stiker audio bisa datang dalam beberapa bentuk:
// - quoted stickerMessage yang di dalamnya ada audioMessage
// - quoted audioStickerMessage (wrapper) berisi stickerMessage
// Tapi di pemakaian asli, WhatsApp mengutip stiker audio sebagai
// stickerMessage polos TANPA audioMessage-nya, jadi audio tidak akan
// ketemu kalau cuma dicari di quoted. Makanya pesan aslinya juga dicari
// di store bot (inMemoryStore + conn.chats) pakai id quoted, lalu
// stickerMessage/audioMessage dicari mendalam di semua sumber itu.
function quotedSticker(m, conn) {
  const quoted = m.quoted
  const rawQuoted = m.msg?.contextInfo?.quotedMessage
  const sources = [quoted, rawQuoted]
  try {
    sources.push(quoted?.vM?.message)
  } catch {}
  try {
    sources.push(quoted?.mediaMessage)
  } catch {}

  let stickerMsg = null
  let audioMsg = null
  for (const src of sources) {
    stickerMsg = stickerMsg || deepFind(src, 'stickerMessage')
    audioMsg = audioMsg || deepFind(src, 'audioMessage')
  }
  // Quoted-nya sendiri bisa berupa stickerMessage polos.
  if (!stickerMsg && quoted?.mimetype) stickerMsg = quoted
  if (!audioMsg && quoted?.audioMessage) audioMsg = quoted.audioMessage

  const audioDiQuoted = !!audioMsg
  let audioDiAsli = false
  if (!audioMsg && quoted?.id) {
    for (const original of originalMessages(conn, quoted.id)) {
      const foundAudio = deepFind(original?.message, 'audioMessage')
      if (foundAudio) {
        audioMsg = foundAudio
        audioDiAsli = true
        // Pakai stickerMessage asli juga, mediaKey-nya masih utuh.
        stickerMsg = deepFind(original?.message, 'stickerMessage') || stickerMsg
        break
      }
    }
  }
  console.log(
    '[wm] quotedType=',
    quoted?.mtype || Object.keys(rawQuoted || {})[0] || '-',
    'audioDiQuoted=',
    audioDiQuoted,
    'audioDiPesanAsli=',
    audioDiAsli
  )
  return { stickerMsg, audioMsg }
}

// Semua kandidat pesan asli dengan id itu dari store bot. Store bisa
// menyimpan salinan hasil rekonstruksi quoted (tanpa audio) di samping
// pesan aslinya, jadi kembalikan semuanya dan biar pemanggil memilih
// yang benar-benar berisi audioMessage.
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

async function sendAudioSticker(conn, m, stickerBuffer, audioMsg) {
  const uploadOpts = {
    upload: conn.waUploadToServer,
    logger: conn.logger,
    jid: m.chat
  }
  try {
    const { stickerMessage } = await conn.prepareWAMessageMedia(
      { sticker: stickerBuffer },
      uploadOpts
    )
    // Download audionya lalu upload ulang biar media-nya segar.
    // Kalau download gagal, pakai audioMessage aslinya apa adanya.
    let audioMessage = null
    let audioBuffer = null
    if (audioMsg.url || audioMsg.directPath) {
      audioBuffer = await conn
        .downloadM?.(audioMsg, 'audio')
        .catch(() => null)
    }
    if (audioBuffer?.length) {
      ;({ audioMessage } = await conn.prepareWAMessageMedia(
        {
          audio: audioBuffer,
          mimetype: audioMsg.mimetype || undefined,
          ptt: !!audioMsg.ptt
        },
        uploadOpts
      ))
    } else {
      const { contextInfo, ...rest } = audioMsg
      audioMessage = rest
    }
    if (audioMsg.seconds > 0) audioMessage.seconds = audioMsg.seconds
    stickerMessage.audioMessage = audioMessage
    stickerMessage.stickerSentTs = Date.now()
    return await conn.sendMessage(
      m.chat,
      { audioStickerMessage: { message: { stickerMessage } }, raw: true },
      { quoted: m }
    )
  } catch (e) {
    console.log('wm stiker audio gagal, kirim terpisah:', e)
    await conn.sendMessage(m.chat, { sticker: stickerBuffer }, { quoted: m })
    const audioBuffer =
      audioMsg.url || audioMsg.directPath
        ? await conn.downloadM?.(audioMsg, 'audio').catch(() => null)
        : null
    if (audioBuffer?.length) {
      await conn.sendMessage(
        m.chat,
        {
          audio: audioBuffer,
          mimetype: audioMsg.mimetype || undefined,
          ptt: !!audioMsg.ptt
        },
        { quoted: m }
      )
    }
    return m.reply(
      'Watermark-nya jadi, tapi audionya gagal nempel jadi gw kirim terpisah ya.'
    )
  }
}

async function addExif(webpSticker, packname, author, categories = [''], extra = {}) {
  const img = new webp.Image()
  const json = {
    'sticker-pack-id': global.wm || '',
    'sticker-pack-name': packname,
    'sticker-pack-publisher': author,
    emojis: categories,
    ...extra
  }
  let exifAttr = Buffer.from([
    0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00, 0x01, 0x00, 0x41, 0x57,
    0x07, 0x00, 0x00, 0x00, 0x00, 0x00, 0x16, 0x00, 0x00, 0x00
  ])
  let jsonBuffer = Buffer.from(JSON.stringify(json), 'utf8')
  let exif = Buffer.concat([exifAttr, jsonBuffer])
  exif.writeUIntLE(jsonBuffer.length, 14, 4)
  await img.load(webpSticker)
  img.exif = exif
  return await img.save(null)
}
