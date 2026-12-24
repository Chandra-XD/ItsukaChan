const linkRegex = /chat\.whatsapp\.com\/(?:invite\/)?([0-9A-Za-z]{20,24})(?:\s+(\d{1,4}))?/i

let handler = async (m, { conn, text }) => {
    const [, code, daysText] = String(text || '').match(linkRegex) || []
    if (!code) throw 'Link grupnya tidak valid. Contoh: .join https://chat.whatsapp.com/xxxx 30'

    let result
    try {
        result = await conn.groupAcceptInvite(code)
    } catch (e) {
        throw `Gagal join grup: ${e?.message || e}. Link mungkin kedaluwarsa, grup penuh, atau bot dikeluarkan dari grup itu.`
    }
    const groupJid = typeof result === 'string' ? result : result?.id || result?.jid || result?.groupJid
    if (!groupJid?.endsWith('@g.us')) throw 'WhatsApp tidak mengembalikan grup yang berhasil dimasuki. Coba cek daftar grup bot.'

    const days = daysText ? Math.min(3650, Math.max(1, parseInt(daysText))) : 0
    if (!global.db.data.chats[groupJid]) global.db.data.chats[groupJid] = {}
    if (days) global.db.data.chats[groupJid].expired = Date.now() + days * 86400000

    let subject = groupJid
    try {
        subject = (await conn.groupMetadata(groupJid))?.subject || subject
    } catch {}
    await m.reply(`Berhasil join grup *${subject}*${days ? ` selama ${days} hari` : ''}.`)
}
handler.help = ['join']
handler.tags = ['owner']
handler.command = /^join$/i
handler.owner = true
export default handler
