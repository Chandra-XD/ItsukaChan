import { WAMessageStubType } from '@whiskeysockets/baileys'
import { mentionFor } from '../lib/lid.js'

function durationText(seconds) {
    seconds = Number(seconds)
    if (!Number.isFinite(seconds) || seconds <= 0) return 'tanpa batas'
    if (seconds % 86400 === 0) return `${seconds / 86400} hari`
    if (seconds % 3600 === 0) return `${seconds / 3600} jam`
    if (seconds % 60 === 0) return `${seconds / 60} menit`
    return `${seconds} detik`
}

export async function before(m, { conn } = {}) {
    conn = conn || this || global.conn
    if (!m?.messageStubType || !m.isGroup || m.fromMe || m.key?.fromMe) return true
    const chat = global.db?.data?.chats?.[m.chat]
    if (!chat || chat.isBanned || !chat.detect) return true

    const sender = m.sender || m.participant || m.participantAlt || m.key?.participant || m.key?.participantAlt
    if (!sender) return true
    const actor = await mentionFor(conn, sender, m.name)
    const params = Array.isArray(m.messageStubParameters) ? m.messageStubParameters : []
    const paramText = (value) => typeof value === 'string' ? value : value?.id || value?.jid || String(value || '')
    let text = ''
    let mentions = [...actor.mentions]

    switch (m.messageStubType) {
        case WAMessageStubType.GROUP_CHANGE_SUBJECT:
            text = `${actor.text} mengubah nama grup menjadi:\n*${paramText(params[0])}*`
            break
        case WAMessageStubType.GROUP_CHANGE_ICON:
            text = `${actor.text} telah mengubah icon grup.`
            break
        case WAMessageStubType.GROUP_CHANGE_INVITE_LINK:
            text = `${actor.text} *mereset* link grup!`
            break
        case WAMessageStubType.GROUP_CHANGE_DESCRIPTION:
            text = `${actor.text} mengubah deskripsi grup.\n\n${paramText(params[0])}`
            break
        case WAMessageStubType.GROUP_CHANGE_RESTRICT:
            text = `${actor.text} telah mengatur agar *${params[0] == 'on' ? 'hanya admin' : 'semua peserta'}* yang dapat mengedit info grup.`
            break
        case WAMessageStubType.GROUP_CHANGE_ANNOUNCE:
            text = `${actor.text} telah *${params[0] == 'on' ? 'menutup' : 'membuka'}* grup!\nSekarang ${params[0] == 'on' ? 'hanya admin yang' : 'semua peserta'} dapat mengirim pesan.`
            break
        case WAMessageStubType.GROUP_PARTICIPANT_PROMOTE:
        case WAMessageStubType.GROUP_PARTICIPANT_DEMOTE: {
            const target = await mentionFor(conn, paramText(params[0]))
            mentions.push(...target.mentions)
            text = m.messageStubType === WAMessageStubType.GROUP_PARTICIPANT_PROMOTE
                ? `${actor.text} telah menjadikan ${target.text} sebagai admin.`
                : `${actor.text} telah memberhentikan ${target.text} dari admin.`
            break
        }
        case WAMessageStubType.CHANGE_EPHEMERAL_SETTING:
            text = Number(params[0]) > 0
                ? `${actor.text} mengubah durasi pesan sementara menjadi *${durationText(params[0])}*.`
                : `${actor.text} *menonaktifkan* pesan sementara.`
            break
        default:
            return true
    }

    if (text) {
        await conn.sendMessage(m.chat, { text, mentions: [...new Set(mentions)] }).catch(() => {})
    }
    return true
}

export const disabled = false
