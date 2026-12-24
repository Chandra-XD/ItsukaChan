function msToDate(ms) {
  ms = Math.max(0, Number(ms) || 0)
  const days = Math.floor(ms / 86400000)
  const hours = Math.floor(ms % 86400000 / 3600000)
  const minutes = Math.floor(ms % 3600000 / 60000)
  const seconds = Math.floor(ms % 60000 / 1000)
  return `${days} Hari\n${hours} Jam\n${minutes} Menit\n${seconds} Detik`
}
let handler = async (m) => {
  const chat = global.db.data.chats[m.chat] || {}
  const expired = Number(chat.expired) || 0
  if (!expired) throw 'Grup ini tidak diset expired.'
  if (expired <= Date.now()) {
    chat.expired = 0
    throw 'Masa sewa grup ini sudah berakhir.'
  }
  await m.reply(`*Expired:*\n${msToDate(expired - Date.now())}`)
}
handler.help = ['cekexpired']
handler.tags = ['group']
handler.command = /^(cekexpired|expired)$/i
handler.group = true
export default handler
