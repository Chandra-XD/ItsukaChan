const normalizeJid = (jid) => typeof jid === 'string' ? jid.replace(/:\d+@/, '@') : ''
const participantJids = (p) => typeof p === 'string'
  ? [normalizeJid(p)].filter(Boolean)
  : [p?.id, p?.jid, p?.lid, p?.phoneNumber, p?.pn, p?.participant, p?.participantAlt].map(normalizeJid).filter(Boolean)
const findParticipant = (participants, jids) => (participants || []).find(p => participantJids(p).some(j => jids.includes(j)))
const displayJid = (p) => String((typeof p === 'object' ? p?.phoneNumber || p?.pn || participantJids(p)[0] : participantJids(p)[0]) || '').split('@')[0]

let handler = async (m, { conn, participants, groupMetadata }) => {
  const list = participants?.length ? participants : groupMetadata?.participants || []
  const chat = global.db.data.chats[m.chat] || {}
  const {
    isBanned = false,
    welcome = false,
    detect = false,
    sWelcome = '',
    sBye = '',
    sPromote = '',
    sDemote = '',
    antiLink = false,
    delete: del = true
  } = chat
  const groupAdmins = list.filter(p => p.admin === 'admin' || p.admin === 'superadmin' || p.admin === true)
  const listAdmin = groupAdmins.map((v, i) => `${i + 1}. @${displayJid(v)}`).join('\n') || '-'
  const superAdmin = groupAdmins.find(p => p.admin === 'superadmin')
  const ownerMention = groupMetadata.owner || superAdmin?.id || groupMetadata.ownerPn || ''
  const ownerDisplay = String(groupMetadata.ownerPn || ownerMention || '').split('@')[0] || '-'
  const text = `*「 Group Information 」*

*ID:*
${groupMetadata.id || m.chat}
*Name:*
${groupMetadata.subject || '-'}
*Description:*
${groupMetadata.desc?.toString() || '-'}
*Total Members:*
${list.length} Members
*Group Owner:*
@${ownerDisplay}
*Group Admins:*
${listAdmin}
*Group Settings:*
${isBanned ? '✅' : '❌'} Banned
${welcome ? '✅' : '❌'} Welcome
${detect ? '✅' : '❌'} Detect
${del ? '❌' : '✅'} Anti Delete
${antiLink ? '✅' : '❌'} Anti Link
*Message Settings:*
Welcome: ${sWelcome || '-'}
Bye: ${sBye || '-'}
Promote: ${sPromote || '-'}
Demote: ${sDemote || '-'}
`.trim()
  const mentions = [...new Set([...groupAdmins.flatMap(p => participantJids(p).slice(0, 1)), ownerMention].filter(Boolean))]
  const pp = await conn.profilePictureUrl(m.chat, 'image').catch(_ => null) || './src/avatar_contact.png'
  try {
    await conn.sendFile(m.chat, pp, 'pp.jpg', text, m, false, { mentions })
  } catch {
    await m.reply(text, { mentions })
  }
}
handler.help = ['info', 'infogrup']
handler.tags = ['group']
handler.command = /^(info|infogrup|infogroup|groupinfo|infogc)$/i
handler.group = true
export default handler
