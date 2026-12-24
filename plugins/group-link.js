const normalizeJid = (jid) => typeof jid === 'string' ? jid.replace(/:\d+@/, '@') : ''
const participantJids = (p) => typeof p === 'string'
  ? [normalizeJid(p)].filter(Boolean)
  : [p?.id, p?.jid, p?.lid, p?.phoneNumber, p?.pn, p?.participant, p?.participantAlt].map(normalizeJid).filter(Boolean)
const findParticipant = (participants, jids) => (participants || []).find(p => participantJids(p).some(j => jids.includes(j)))
const displayJid = (p) => String((typeof p === 'object' ? p?.phoneNumber || p?.pn || participantJids(p)[0] : participantJids(p)[0]) || '').split('@')[0]

let handler = async (m, { conn, args }) => {
  let group = m.chat
  if (/^[0-9]{5,16}-?[0-9]+@g\.us$/.test(args[0] || '')) group = args[0]
  const groupMetadata = await conn.groupMetadata(group)
  if (!groupMetadata?.participants) throw 'Data peserta grup tidak ditemukan.'
  const botJids = [conn.user?.id, conn.user?.lid, conn.user?.jid].map(normalizeJid).filter(Boolean)
  const me = findParticipant(groupMetadata.participants, botJids)
  if (!me) throw 'Bot tidak ada di grup itu.'
  if (!(me.admin === 'admin' || me.admin === 'superadmin' || me.admin === true))
    throw 'Bot bukan admin di grup itu, jadi link grup tidak bisa diambil.'
  const code = await conn.groupInviteCode(group)
  if (!code) throw 'Link grup tidak tersedia. Coba lagi sebentar lagi.'
  await m.reply('https://chat.whatsapp.com/' + code)
}
handler.help = ['linkgroup', 'link']
handler.tags = ['group']
handler.command = /^(link|linkgroup|linkgrup)$/i
handler.group = true
export default handler
