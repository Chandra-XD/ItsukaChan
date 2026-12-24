const normalizeJid = (jid) => typeof jid === 'string' ? jid.replace(/:\d+@/, '@') : ''
const participantJids = (p) => typeof p === 'string'
  ? [normalizeJid(p)].filter(Boolean)
  : [p?.id, p?.jid, p?.lid, p?.phoneNumber, p?.pn, p?.participant, p?.participantAlt].map(normalizeJid).filter(Boolean)
const findParticipant = (participants, jids) => (participants || []).find(p => participantJids(p).some(j => jids.includes(j)))
const displayJid = (p) => String((typeof p === 'object' ? p?.phoneNumber || p?.pn || participantJids(p)[0] : participantJids(p)[0]) || '').split('@')[0]

const pickStatus = (value) => {
  if (!value) return ''
  if (typeof value === 'string') return value
  if (Array.isArray(value)) {
    for (const item of value) {
      const status = pickStatus(item)
      if (status) return status
    }
    return ''
  }
  if (typeof value === 'object') {
    return pickStatus(value.status) || value.text || value.bio || ''
  }
  return ''
}
let handler = async (m, { conn, text, participants }) => {
  const digits = String(text || '').replace(/[^0-9]/g, '')
  let who = m.mentionedJid?.[0] || m.quoted?.sender || (digits.length >= 10 ? digits + '@s.whatsapp.net' : m.sender)
  who = normalizeJid(who)
  if (m.isGroup) {
    const participant = findParticipant(participants, [who])
    if (participant) who = normalizeJid(participant.phoneNumber || participant.pn || participant.id || who)
  }
  let bio = ''
  try {
    bio = pickStatus(await conn.fetchStatus(who))
  } catch {}
  if (!bio) throw 'Bio kosong atau diprivate.'
  await m.reply(`Bio @${who.split('@')[0]}:\n${bio}`, { mentions: [who] })
}
handler.help = ['getbio', 'bio']
handler.tags = ['group']
handler.command = /^(getbio|bio)$/i
export default handler
