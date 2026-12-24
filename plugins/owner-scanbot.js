import pkg from '@whiskeysockets/baileys'
const { DisconnectReason, useMultiFileAuthState, fetchLatestBaileysVersion } = pkg
import qrcode from 'qrcode'
import fs from 'fs'
import { makeWASocket } from '../lib/simple.js'
import { installJadibotLimits } from '../lib/jadibot.js'
import {
    handler as mainHandler,
    messagesUpdate
} from '../handler.js'

global.conns = global.conns instanceof Map ? global.conns : new Map()
const qrAttempts = globalThis.__jadibotQrAttempts || (globalThis.__jadibotQrAttempts = new Map())

let handler = async (m, { conn }) => {
    if (global.conn?.user?.id && conn.user?.id !== global.conn.user.id) {
        return m.reply('Tidak bisa membuat jadibot dari jadibot lain.')
    }
    const existing = global.conns.get(m.sender)
    if (existing?.user?.id) {
        return m.reply(`Jadibot kamu sudah terhubung sebagai ${existing.user.id.split('@')[0]}.`)
    }

    const authFile = './jadibot/' + String(m.sender).replace(/[^0-9]/g, '')
    fs.mkdirSync('./jadibot', { recursive: true })
    qrAttempts.set(m.sender, 0)

    const start = async (attempt = 0) => {
        const { state, saveCreds } = await useMultiFileAuthState(authFile)
        const { version } = await fetchLatestBaileysVersion()
        const sock = makeWASocket({
            version,
            printQRInTerminal: false,
            auth: state,
            browser: ['ItsukaChan', 'Safari', '3.1.0'],
            receivedPendingNotifications: false,
            syncFullHistory: false
        })
        installJadibotLimits(sock)
        sock.welcome = 'Hai, @user!\nSelamat datang di grup @subject\n\n@desc'
        sock.bye = 'Selamat tinggal @user!'
        sock.spromote = '@user sekarang admin!'
        sock.sdemote = '@user sekarang bukan admin!'

        // Jadibot hanya downloader, jadi event grup/presence/delete
        // bot utama tidak dipasang di koneksi numpangan ini.
        sock.ev.on('messages.upsert', mainHandler.bind(sock))
        sock.ev.on('messages.update', messagesUpdate.bind(sock))
        sock.ev.on('creds.update', saveCreds)

        sock.ev.on('connection.update', async (update) => {
            const { connection, lastDisconnect, qr } = update
            if (qr) {
                const count = (qrAttempts.get(m.sender) || 0) + 1
                qrAttempts.set(m.sender, count)
                if (count > 5) {
                    qrAttempts.set(m.sender, 0)
                    await m.reply('Waktu scan QR sudah habis. Ketik .jadibot lagi kalau mau coba ulang.')
                    try { sock.ws.close() } catch {}
                    return
                }
                const image = await qrcode.toBuffer(qr, { scale: 8 })
                const sent = await conn.sendMessage(m.chat, {
                    image,
                    caption: '*[ JADI BOT ]*\nScan QR ini untuk jadi bot sementara.\nFitur jadibot hanya downloader, batas file 25 MB.\n\n1. Klik titik tiga di pojok kanan atas\n2. Ketuk Perangkat tertaut\n3. Scan QR ini\n\nQR berganti tiap sekitar 20 detik.'
                }, { quoted: m })
                setTimeout(() => {
                    conn.sendMessage(m.chat, { delete: sent.key }).catch(() => {})
                }, 30000)
            }
            if (connection === 'open') {
                qrAttempts.set(m.sender, 0)
                global.conns.set(m.sender, sock)
                await conn.reply(m.chat, `Berhasil terhubung dengan WhatsApp kamu.\nNomor: ${sock.user.id.split('@')[0]}\nFitur jadibot hanya downloader, batas file 25 MB. Ketik .menu di nomor jadibot untuk daftarnya.`, m)
            }
            if (connection === 'close') {
                global.conns.delete(m.sender)
                const statusCode = lastDisconnect?.error?.output?.statusCode
                if (statusCode === DisconnectReason.loggedOut) {
                    await m.reply('Jadibot terputus karena logout. Ketik .jadibot untuk scan ulang.')
                    return
                }
                if (attempt < 5) {
                    await m.reply('Koneksi jadibot terputus, menyambung ulang...')
                    setTimeout(() => start(attempt + 1).catch(e => console.log('[jadibot] reconnect gagal:', e)), 3000)
                } else {
                    await m.reply('Jadibot gagal tersambung setelah beberapa kali coba. Ketik .jadibot untuk coba lagi.')
                }
            }
        })
        return sock
    }

    await start()
}
handler.help = ['jadibot']
handler.tags = ['owner']
handler.command = /^jadibot$/i
handler.private = true
export default handler
