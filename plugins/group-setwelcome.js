let handler = async (m, { text }) => {
  if (!text) throw 'Teksnya mana?'
  if (!global.db.data.chats[m.chat]) global.db.data.chats[m.chat] = {}
  const chat = global.db.data.chats[m.chat]
  chat.sWelcome = text
  chat.welcome = true
  await m.reply('Welcome berhasil diatur dan welcome/bye diaktifkan.\n@user (Mention)\n@subject (Judul Grup)\n@desc (Deskripsi Grup)')
}
handler.help = ['setwelcome']
handler.tags = ['group']
handler.command = /^setwelcome$/i
handler.group = true
handler.admin = true
export default handler
