import { mentionFor } from '../lib/lid.js'

let handler = async (m, { conn, text }) => {
  let user = global.db.data.users[m.sender]
  user.afk = +new Date
  user.afkReason = text
  // Mention pakai nomor asli hasil resolve LID, bukan digit LID-nya.
  const mention = await mentionFor(conn, m.sender, m.name || user.name)
  await m.reply(
    `\n${mention.text} sekarang telah AFK${text ? ' dengan alasan : ' + text : ''}\n`,
    null,
    { mentions: mention.mentions }
  )
}
handler.help = ['afk']
handler.tags = ['main']
handler.command = /^afk$/i
export default handler
