let handler = async (m, { conn, args, usedPrefix, command }) => {
    const days = Number(args[0])
    if (!Number.isFinite(days) || days <= 0 || days > 3650) {
        throw `Masukkan jumlah hari 1-3650.\nContoh: ${usedPrefix}${command} 30`
    }
    const who = args[1]?.endsWith('@g.us') ? args[1] : m.chat
    if (!who?.endsWith('@g.us')) throw 'Perintah ini hanya untuk grup.'

    if (!global.db.data.chats[who]) global.db.data.chats[who] = {}
    const chat = global.db.data.chats[who]
    const now = Date.now()
    const base = Number(chat.expired) > now ? Number(chat.expired) : now
    chat.expired = base + days * 86400000

    await conn.reply(m.chat, `Berhasil menambah masa aktif grup selama ${days} hari.\nSisa waktu: ${msToDate(chat.expired - now)}`, m)
}
handler.help = ['setexpired']
handler.tags = ['owner']
handler.command = /^(setexpired|addsewa)$/i
handler.owner = true
handler.group = true
export default handler

function msToDate(ms) {
    const days = Math.floor(ms / 86400000)
    const hours = Math.floor(ms % 86400000 / 3600000)
    const minutes = Math.floor(ms % 3600000 / 60000)
    return `${days} hari ${hours} jam ${minutes} menit`
}
