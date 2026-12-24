import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const saweria = 'https://saweria.co/pnggilajacn'
const trakteer = 'https://trakteer.id/pnggilajacn'
// QR donasi: isi path file atau URL gambar QR di sini,
// atau taruh file gambarnya sebagai src/qr-donasi.jpg (png/webp juga bisa)
const qrImage = ''

const pluginDir = path.dirname(fileURLToPath(import.meta.url))
const qrCandidates = [
  'src/qr-donasi.jpg',
  'src/qr-donasi.jpeg',
  'src/qr-donasi.png',
  'src/qr-donasi.webp',
  'qr-donasi.jpg',
  'qr-donasi.jpeg',
  'qr-donasi.png',
  'qr-donasi.webp'
]

function findQrImage() {
  if (qrImage) return qrImage
  for (const candidate of qrCandidates) {
    const fromRoot = path.join(process.cwd(), candidate)
    if (fs.existsSync(fromRoot)) return fromRoot
    const fromPlugin = path.join(pluginDir, '..', candidate)
    if (fs.existsSync(fromPlugin)) return fromPlugin
  }
  return ''
}

let handler = async (m, { conn }) => {
  const qr = findQrImage()
  const text = (qrAda) => `💝 *Donasi*

Kalo bot ini ngebantu, boleh banget traktir kopi biar semangat ngopreknya:

• Saweria: ${saweria}
• Trakteer: ${trakteer}
${qrAda ? '\nQR donasi ada di gambar di atas, tinggal scan aja.' : '\nQR donasi menyusul.'}

Nggak wajib kok, pake aja dulu, donasi belakangan juga nggak apa-apa. Terima kasih!`
  if (qr) {
    try {
      await conn.sendFile(m.chat, qr, 'qr-donasi.jpg', text(true), m)
      return
    } catch (e) {
      console.error('[donasi] gagal kirim gambar QR:', e)
    }
  }
  await conn.reply(m.chat, text(false), m)
}
handler.help = ['donasi']
handler.tags = ['info']
handler.command = /^dona(te|si)$/i
export default handler
