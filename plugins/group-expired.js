export async function all(m) {
  if (!m.isGroup) return
  const chat = global.db.data.chats[m.chat]
  if (!chat) return
  const expired = Number(chat.expired) || 0
  if (!expired || Date.now() <= expired) return
  // Nolkan dulu supaya pesan berikutnya tidak memicu proses yang sama.
  chat.expired = 0
  try { await this.reply(m.chat, 'Masa sewa telah berakhir, selamat tinggal..') } catch {}
  try { await this.groupLeave(m.chat) } catch {}
}
