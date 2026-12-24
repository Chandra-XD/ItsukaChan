let handler = async (m, { conn }) => {
  let code = await conn.groupRevokeInvite(m.chat)
  if (!code) code = await conn.groupInviteCode(m.chat)
  if (!code) throw 'Link grup baru tidak tersedia. Coba lagi sebentar lagi.'
  await m.reply('Link grup berhasil direset:\nhttps://chat.whatsapp.com/' + code)
}
handler.help = ['revoke', 'resetlink']
handler.tags = ['group']
handler.command = /^(revoke|resetlink|newlink|revokelink|newinvite)$/i
handler.group = true
handler.admin = true
handler.botAdmin = true
export default handler
