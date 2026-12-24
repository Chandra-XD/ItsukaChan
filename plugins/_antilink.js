import { mentionFor } from '../lib/lid.js'

const linkRegex = /chat\.whatsapp\.com\/(?:invite\/)?([0-9A-Za-z]{20,24})/i

export async function before(m, { conn, isAdmin, isOwner } = {}) {
    conn = conn || this || global.conn
    if (!m?.isGroup || m.fromMe || m.isBaileys || m.key?.fromMe) return true
    const chat = global.db?.data?.chats?.[m.chat]
    if (!chat?.antiLink || isAdmin || isOwner) return true

    const found = linkRegex.exec(m.text || '')
    if (!found) return true

    // Link grup ini sendiri boleh lewat.
    try {
        const ownCode = await conn.groupInviteCode(m.chat)
        if (ownCode && found[1] === ownCode) return true
    } catch {}

    const mention = await mentionFor(conn, m.sender, m.name)
    const isBotAdmin = await isBotGroupAdmin(conn, m.chat)
    if (isBotAdmin) {
        try {
            await conn.sendMessage(m.chat, {
                delete: {
                    remoteJid: m.chat,
                    fromMe: false,
                    id: m.key?.id || m.id,
                    participant: m.key?.participant || m.sender
                }
            })
        } catch (e) {
            console.log('[antilink] gagal hapus pesan:', e?.message || e)
        }
        await conn.sendMessage(m.chat, {
            text: `${mention.text}, link grup lain tidak boleh dikirim di sini. Pesannya sudah dihapus.`,
            mentions: mention.mentions
        }, { quoted: m }).catch(() => {})
    } else {
        await conn.sendMessage(m.chat, {
            text: `${mention.text}, link grup lain tidak boleh dikirim di sini. Bot belum admin, jadi pesannya tidak bisa dihapus.`,
            mentions: mention.mentions
        }, { quoted: m }).catch(() => {})
    }
    return true
}

async function isBotGroupAdmin(conn, chat) {
    try {
        const metadata = await conn.groupMetadata(chat)
        const botJids = [conn.user?.id, conn.user?.lid, conn.user?.jid]
            .map(jid => String(jid || '').replace(/:\d+@/, '@')).filter(Boolean)
        const participant = (metadata.participants || []).find(p => {
            const jids = typeof p === 'string' ? [p] : [p?.id, p?.jid, p?.lid, p?.phoneNumber, p?.pn, p?.participant, p?.participantAlt]
            return jids.map(jid => String(jid || '').replace(/:\d+@/, '@')).some(jid => botJids.includes(jid))
        })
        return participant?.admin === 'admin' || participant?.admin === 'superadmin' || participant?.admin === true
    } catch {
        return false
    }
}
