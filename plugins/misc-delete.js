// Hapus pesan yang di-reply.
//
// Aturan:
// - Pesan bot sendiri selalu bisa dihapus, di chat pribadi maupun grup.
// - Pesan orang lain di grup hanya bisa dihapus kalau bot jadi admin
//   di grup itu. Kalau bot bukan admin, balas pesan yang jelas.
// - Pesan orang lain di chat pribadi tidak bisa dihapus bot.
let handler = async (m, { conn, isBotAdmin }) => {
  if (!m.quoted) return m.reply('Reply pesan yang mau dihapus pakai .del ya.')

  const decode = (jid) => (jid ? conn.decodeJid?.(jid) || jid : jid)
  const botJids = [conn.user?.id, conn.user?.jid, conn.user?.lid]
    .filter(Boolean)
    .map((jid) => decode(jid))
  const sender = decode(m.quoted.sender || '')
  // Pengirim bisa datang sebagai LID, jadi jangan cuma percaya fromMe
  // bawaan yang membandingkan dengan nomor bot.
  const fromMe = !!m.quoted.fromMe || botJids.includes(sender)

  // Cek ulang status admin bot dari metadata grup, sekalian cocokkan
  // LID/nomor bot, karena deteksi bawaan bisa meleset di grup LID.
  let botAdmin = !!isBotAdmin
  if (m.isGroup && !botAdmin) {
    try {
      const metadata = await conn.groupMetadata(m.chat)
      const me = (metadata?.participants || []).find((p) =>
        [p.id, p.lid, p.phoneNumber]
          .filter(Boolean)
          .map((jid) => decode(jid))
          .some((jid) => botJids.includes(jid))
      )
      botAdmin = !!me?.admin
    } catch {}
  }

  if (!fromMe && !m.isGroup) {
    return m.reply('Di chat pribadi bot cuma bisa hapus pesan bot sendiri.')
  }
  if (!fromMe && m.isGroup && !botAdmin) {
    return m.reply(
      'Bot bukan admin di grup ini, jadi cuma bisa hapus pesan bot sendiri. ' +
        'Jadikan bot admin dulu kalau mau hapus pesan orang.'
    )
  }

  const key = {
    remoteJid: m.chat,
    fromMe,
    id: m.quoted.id,
    ...(m.isGroup && sender ? { participant: sender } : {})
  }
  try {
    await conn.sendMessage(m.chat, { delete: key })
  } catch (e) {
    console.log('del gagal:', e)
    return m.reply('Gagal menghapus pesannya, coba lagi ya.')
  }
}
handler.help = ['del']
handler.tags = ['misc']
handler.alias = ['del', 'delete']
handler.command = /^del(ete)?$/i
export default handler
