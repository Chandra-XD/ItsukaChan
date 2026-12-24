const normalizeJid = (jid) => typeof jid === 'string' ? jid.replace(/:\d+@/, '@') : ''
const participantJids = (p) => typeof p === 'string'
  ? [normalizeJid(p)].filter(Boolean)
  : [p?.id, p?.jid, p?.lid, p?.phoneNumber, p?.pn, p?.participant, p?.participantAlt].map(normalizeJid).filter(Boolean)
const findParticipant = (participants, jids) => (participants || []).find(p => participantJids(p).some(j => jids.includes(j)))
const displayJid = (p) => String((typeof p === 'object' ? p?.phoneNumber || p?.pn || participantJids(p)[0] : participantJids(p)[0]) || '').split('@')[0]

let handler = async (m, { conn, text, participants }) => {
  const digits = String(text || '').replace(/[^0-9]/g, '')
  const target = normalizeJid(m.mentionedJid?.[0] || m.quoted?.sender || (digits.length >= 10 ? digits + '@s.whatsapp.net' : ''))
  if (!target) throw 'Tag, reply, atau tulis nomor orangnya dulu.'
  const participant = findParticipant(participants, [target])
  if (!participant) throw 'Orang itu tidak ada di grup ini.'
  const jid = participantJids(participant)[0]
  const isAdmin = participant.admin === 'admin' || participant.admin === 'superadmin' || participant.admin === true

  if (participant.admin === 'superadmin') throw 'Owner grup tidak bisa didemote.'
  if (!isAdmin) throw `@${displayJid(participant)} memang bukan admin.`

  const result = await conn.groupParticipantsUpdate(m.chat, [jid], 'demote')
  const status = String(result?.[0]?.status ?? '200')
  if (status !== '200') throw `WhatsApp menolak perubahan admin (status ${status}). Pastikan bot admin dan orangnya masih di grup.`
  await m.reply(`@${displayJid(participant)} sekarang bukan admin`, { mentions: [jid] })
}
handler.help = ['demote']
handler.tags = ['group']
handler.command = /^demote$/i
handler.botAdmin = true
handler.admin = true
handler.group = true
export default handler
