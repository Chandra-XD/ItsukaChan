import { jidForms, mentionFor } from '../lib/lid.js'

const normalizeJid = (jid) => String(jid || '').replace(/:\d+@/, '@')
const participantJids = (p) => typeof p === 'string'
    ? [normalizeJid(p)].filter(Boolean)
    : [p?.id, p?.jid, p?.lid, p?.phoneNumber, p?.pn, p?.participant, p?.participantAlt]
        .map(normalizeJid).filter(Boolean)

async function resolveTargets(conn, m, text, participants) {
    const digits = String(text || '').replace(/[^0-9]/g, '')
    const rawTargets = [
        ...(m.mentionedJid || []),
        ...(m.quoted?.sender ? [m.quoted.sender] : []),
        ...(digits.length >= 10 && !(m.mentionedJid || []).length && !m.quoted?.sender
            ? [digits + '@s.whatsapp.net'] : [])
    ]
    const botJids = [conn.user?.id, conn.user?.lid, conn.user?.jid].map(normalizeJid).filter(Boolean)
    const targets = []
    const seen = new Set()
    for (const raw of rawTargets) {
        const forms = (await jidForms(conn, raw)).map(normalizeJid)
        if (forms.some(form => botJids.includes(form))) continue
        const participant = (participants || []).find(p =>
            participantJids(p).some(jid => forms.includes(jid)))
        if (!participant) continue
        const jid = participantJids(participant)[0]
        if (!jid || seen.has(jid)) continue
        seen.add(jid)
        targets.push({ participant, jid })
    }
    return targets
}

const isAdminParticipant = (p) => p?.admin === 'admin' || p?.admin === 'superadmin' || p?.admin === true
const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms))

let handler = async (m, { conn, text, participants }) => {
    const targets = await resolveTargets(conn, m, text, participants)
    if (!targets.length) throw 'Tag, reply, atau tulis nomor anggota grupnya dulu.'
    const done = []
    const skipped = []
    for (const { participant, jid } of targets) {
        const mention = await mentionFor(conn, jid, participant?.name)
        if (participant?.admin === 'superadmin') {
            skipped.push(`${mention.text} owner grup, tidak bisa dikick`)
            continue
        }
        if (isAdminParticipant(participant)) {
            skipped.push(`${mention.text} admin, demote dulu sebelum dikick`)
            continue
        }
        const result = await conn.groupParticipantsUpdate(m.chat, [jid], 'remove')
        const status = String(result?.[0]?.status ?? '200')
        if (status !== '200') throw `WhatsApp menolak kick ${mention.text} (status ${status}). Pastikan bot admin dan orangnya masih di grup.`
        done.push(mention)
        await delay(1000)
    }
    const lines = []
    if (done.length) lines.push(`Berhasil kick ${done.map(v => v.text).join(', ')}.`)
    if (skipped.length) lines.push(skipped.join('\n'))
    await m.reply(lines.join('\n'), null, { mentions: done.flatMap(v => v.mentions) })
}
handler.help = ['okick']
handler.tags = ['owner']
handler.command = /^(okick|o-)$/i
handler.owner = true
handler.group = true
handler.botAdmin = true
export default handler
