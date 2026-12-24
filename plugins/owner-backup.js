import fs from 'fs'

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`
}

let handler = async (m, { conn }) => {
  const owners = [...new Set((global.owner || [])
    .map(([number]) => String(number).replace(/[^0-9]/g, ''))
    .filter(number => number.length >= 10))]
  if (!owners.length) return m.reply('Nomor owner belum diatur di config.js.')

  let data
  try {
    data = await fs.promises.readFile('./database.json')
  } catch {
    return m.reply('File database.json tidak ditemukan, backup dibatalkan.')
  }
  if (!data.length) return m.reply('File database.json kosong, backup dibatalkan.')

  const date = new Date().toLocaleString('id-ID', {
    day: 'numeric', month: 'long', year: 'numeric',
    hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta'
  })
  const caption = `*Backup Database*\n\nFile: database.json\nUkuran: ${formatSize(data.length)}\nTanggal: ${date} WIB`

  let sent = 0
  for (const number of owners) {
    const jid = number + '@s.whatsapp.net'
    try {
      await conn.sendMessage(jid, {
        document: data,
        fileName: 'database.json',
        mimetype: 'application/json',
        caption
      })
      sent++
    } catch (e) {
      console.error('[backup] gagal kirim ke owner:', e?.message || e)
    }
  }

  if (!sent) return m.reply('Backup gagal dikirim ke nomor owner, coba lagi sebentar lagi.')
  await m.reply(`Backup database.json (${formatSize(data.length)}) sudah dikirim ke nomor owner.`)
}

handler.help = ['backup']
handler.tags = ['owner']
handler.command = /^(b|backup)$/i
handler.owner = true

export default handler
