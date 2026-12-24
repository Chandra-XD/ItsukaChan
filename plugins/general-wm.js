import webp from 'node-webpmux'

// Ganti watermark (pack/author) stiker yang di-reply.
// Kalau stikernya stiker audio, audionya ikut dipertahankan, tidak
// hilang jadi stiker biasa.
let handler = async (m, { conn, text }) => {
  if (!m.quoted) throw 'Reply stikernya dulu ya.'
  let [packname, ...author] = (text || '').split('|')
  author = (author || []).join('|')

  const { stickerMsg, audioMsg } = quotedSticker(m.quoted)
  const mime = stickerMsg?.mimetype || m.quoted.mimetype || ''
  if (!stickerMsg && !/webp/.test(mime)) throw 'Reply stiker ya.'
  if (mime && !/webp/.test(mime)) throw 'Reply stiker ya.'

  let img = null
  if (stickerMsg?.url || stickerMsg?.directPath) {
    img = await conn.downloadM?.(stickerMsg, 'sticker').catch(() => null)
  }
  if (!img?.length) img = await m.quoted.download?.().catch(() => null)
  if (!img?.length) throw 'Gagal download stikernya.'

  const stiker = await addExif(img, packname || '', author || '')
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
// Ambil stickerMessage dan audioMessage-nya dari mana pun asalnya.
function quotedSticker(quoted) {
  const candidates = [
    quoted?.mtype === 'stickerMessage' ? quoted : null,
    quoted?.message?.stickerMessage,
    quoted?.mediaMessage?.stickerMessage,
    quoted?.vM?.message?.stickerMessage,
    quoted?.vM?.message?.audioStickerMessage?.message?.stickerMessage
  ].filter(Boolean)
  const stickerMsg = candidates[0] || null
  const audioMsg =
    stickerMsg?.audioMessage ||
    candidates.find((c) => c.audioMessage)?.audioMessage ||
    quoted?.audioMessage ||
    null
  return { stickerMsg, audioMsg }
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
    'sticker-pack-id': 'Chandra XD 3.07',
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
