const saweria = 'https://saweria.co/pnggilajacn'
const trakteer = 'https://trakteer.id/pnggilajacn'
const qris = [
  'https://i.ibb.co.com/VYk0Txhk/2138d05f-d842-4eed-b7bc-7fdb61e94ae1.png',
  'https://i.ibb.co.com/0jTjc83P/e77374df-44b2-4d2a-8a69-660dede65764.jpg'
]

let handler = async (m, { conn }) => {
  const text = `💝 *Donasi*

Kalo bot ini ngebantu, boleh banget traktir kopi biar semangat ngopreknya:

• QRIS (all payment): gambar di atas, tinggal scan aja
• Saweria: ${saweria}
• Trakteer: ${trakteer}

Nggak wajib kok, pake aja dulu, donasi belakangan juga nggak apa-apa. Terima kasih!`
  let terkirim = 0
  for (let i = 0; i < qris.length; i++) {
    try {
      await conn.sendMessage(m.chat, {
        image: { url: qris[i] },
        caption: terkirim === 0 ? text : `💝 *Donasi*\n\nQRIS ${i + 1} (all payment), tinggal scan aja.`
      }, { quoted: m })
      terkirim++
    } catch (e) {
      console.error(`[donasi] gagal kirim QRIS ${i + 1}:`, e)
    }
  }
  if (!terkirim) await conn.reply(m.chat, text, m)
}
handler.help = ['donasi']
handler.tags = ['info']
handler.command = /^dona(te|si)$/i
export default handler
