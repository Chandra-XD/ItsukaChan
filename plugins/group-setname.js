let handler = async (m, { conn, text }) => {
  if (!text) throw 'Tulis nama grup barunya dulu.'
  if (text.length > 100) throw 'Nama grup maksimal 100 karakter.'
  await conn.groupUpdateSubject(m.chat, text)
  await m.reply('Nama grup berhasil diubah.')
}
handler.help = ['setname']
handler.tags = ['group']
handler.command = /^(setname|setsubject)$/i
handler.group = true
handler.admin = true
handler.botAdmin = true
export default handler
