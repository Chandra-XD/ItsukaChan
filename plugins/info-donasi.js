const saweria = 'https://saweria.co/pnggilajacn'
const trakteer = 'https://trakteer.id/pnggilajacn'
// QR donasi menyusul, isi path file atau URL gambar QR di sini
const qrImage = ''

let handler = async (m, { conn }) => {
  let text = `💝 *Donasi*

Kalo bot ini ngebantu, boleh banget traktir kopi biar semangat ngopreknya:

• Saweria: ${saweria}
• Trakteer: ${trakteer}
${qrImage ? '\nQR donasi ada di gambar di atas, tinggal scan aja.' : '\nQR donasi menyusul.'}

Nggak wajib kok, pake aja dulu, donasi belakangan juga nggak apa-apa. Terima kasih!`
  try {
    await conn.sendHydrated(
      m.chat,
      text,
      global.wm || '',
      qrImage || null,
      [saweria, trakteer],
      ['Saweria', 'Trakteer'],
      null,
      null,
      [],
      m
    )
  } catch {
    await conn.reply(m.chat, text, m)
  }
}
handler.help = ['donasi']
handler.tags = ['info']
handler.command = /^dona(te|si)$/i
export default handler
