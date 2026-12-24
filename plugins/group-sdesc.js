let handler = async (m, { conn, text }) => {
  if (!text) throw 'Tulis deskripsi grupnya dulu.'
  await conn.groupUpdateDescription(m.chat, text)
  await m.reply('Deskripsi grup berhasil diubah.')
}
handler.help = ['setdesc', 'sdesc']
handler.tags = ['group']
handler.command = /^(setdesc|sdesc|setdescription)$/i
handler.group = true
handler.admin = true
handler.botAdmin = true
export default handler
