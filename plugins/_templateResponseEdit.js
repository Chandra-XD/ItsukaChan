const {
    WAProto,
    generateWAMessage,
    areJidsSameUser
} = (await import('@whiskeysockets/baileys'))

const seen = globalThis.__templateResponseEditSeen || (globalThis.__templateResponseEditSeen = new Map())

// Handler utama sudah mengubah pesan hasil edit menjadi pesan biasa
// sebelum plugin jalan, jadi plugin ini hanya menangani bentuk edit
// yang lolos dari jalur itu. Dedupe mencegah command jalan dua kali.
export async function all(m, chatUpdate) {
    if (!m?.message || m.isBaileys || m.fromMe || m.key?.fromMe) return
    const edited = m.message.editedMessage?.message
        || m.message.protocolMessage?.editedMessage
    if (!edited) return

    const text = edited.conversation
        || edited.extendedTextMessage?.text
        || edited.imageMessage?.caption
        || edited.videoMessage?.caption
        || edited.documentMessage?.caption
        || ''
    if (!text) return

    const dedupeKey = `${m.chat}|${m.key?.id || ''}|${text}`
    if (Date.now() - (seen.get(dedupeKey) || 0) < 30_000) return
    seen.set(dedupeKey, Date.now())
    if (seen.size > 200) seen.delete(seen.keys().next().value)

    const messages = await generateWAMessage(m.chat, {
        text,
        mentions: m.mentionedJid || [m.sender].filter(Boolean)
    }, {
        userJid: this.user?.id || this.user?.jid,
        quoted: m.quoted?.fakeObj
    })
    messages.key.fromMe = areJidsSameUser(m.sender, this.user?.id || this.user?.jid)
    messages.key.id = m.message.protocolMessage?.key?.id || m.key.id
    messages.pushName = m.pushName || m.name
    if (m.isGroup) messages.key.participant = messages.participant = m.sender

    this.ev.emit('messages.upsert', {
        ...chatUpdate,
        messages: [WAProto.WebMessageInfo.fromObject(messages)].map(v => (v.conn = this, v)),
        type: 'append'
    })
}
