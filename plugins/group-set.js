let handler = async (m, { conn, args, usedPrefix, command }) => {
  const options = {
    open: ['not_announcement', 'Grup dibuka, semua anggota bisa chat.'],
    close: ['announcement', 'Grup ditutup, hanya admin yang bisa chat.'],
    lock: ['locked', 'Info grup dikunci, hanya admin yang bisa mengubahnya.'],
    unlock: ['unlocked', 'Info grup dibuka, anggota bisa mengubahnya.']
  }
  const selected = options[(args[0] || '').toLowerCase()]
  if (!selected) throw `Format salah. Contoh:\n${usedPrefix + command} open\n${usedPrefix + command} close\n${usedPrefix + command} lock\n${usedPrefix + command} unlock`
  await conn.groupSettingUpdate(m.chat, selected[0])
  await m.reply(selected[1])
}
handler.help = ['group open', 'group close', 'group lock', 'group unlock']
handler.tags = ['group']
handler.command = /^(group|grup)$/i
handler.group = true
handler.admin = true
handler.botAdmin = true
export default handler
