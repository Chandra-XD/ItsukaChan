let handler = async (m, { conn }) => {
    if (!m.quoted || m.quoted.chat !== 'status@broadcast') {
        throw 'Reply status WhatsApp yang mau diunduh dulu.'
    }
    const text = m.quoted.text || ''
    let buffer = null
    try {
        buffer = await m.quoted.download?.()
    } catch (e) {
        console.log('[swdl] gagal download status:', e?.message || e)
    }
    if (Buffer.isBuffer(buffer) && buffer.length) {
        const mime = (m.quoted.msg || m.quoted).mimetype || m.quoted.mediaType || ''
        const ext = mime.includes('video') ? 'mp4' : mime.includes('audio') ? 'ogg' : mime.includes('png') ? 'png' : 'jpg'
        return conn.sendFile(m.chat, buffer, `status.${ext}`, text, m)
    }
    if (text) return m.reply(text)
    throw 'Status itu sudah tidak ada di bot, jadi tidak bisa diunduh.'
}
handler.help = ['swdl']
handler.tags = ['owner']
handler.command = /^((sw|status)(dl|download)|(dl|download)(sw|status))$/i
handler.owner = true
export default handler
