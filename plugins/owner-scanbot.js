import {
    DisconnectReason,
    useMultiFileAuthState,
    fetchLatestBaileysVersion
} from '@whiskeysockets/baileys'
import fs from 'fs'
import P from 'pino'
import { makeWASocket } from '../lib/simple.js'
import {
    installJadibotLimits,
    jadibotTargetAllowed,
    isJadibotConn,
    isJadibotSelfMessage
} from '../lib/jadibot.js'
import { cachedJidForms, resolvePnJid } from '../lib/lid.js'

// Helper logout dan handler utama dimuat segar supaya perubahan
// lib/handler langsung kepakai jadibot baru tanpa restart bot utama.
async function freshJadibotLib() {
    return import('../lib/jadibot.js?update=' + Date.now())
}

global.conns = global.conns instanceof Map ? global.conns : new Map()

function normalizeNumber(raw) {
    let number = String(raw || '').replace(/[^0-9]/g, '')
    if (number.startsWith('0')) number = '62' + number.slice(1)
    return number
}

let handler = async (m, { conn, text, isROwner, command }) => {
    if (/^logoutbot$/i.test(command || '')) {
        const lib = await freshJadibotLib()
        // Dari koneksi jadibot sendiri: hanya pemilik nomor itu yang
        // bisa logout, pesan orang lain sudah diabaikan handler.
        if (isJadibotConn(conn)) {
            if (!isJadibotSelfMessage(conn, m)) return
            const number = lib.jadibotNumberOf(conn)
            await m.reply('Jadibot nomor ' + number + ' dilogout, session-nya dihapus. Ketik .jadibot ' + number + ' di bot utama untuk pairing ulang.')
            await lib.destroyJadibot(conn, { logout: true })
            return
        }
        // Dari bot utama: owner bisa logout jadibot nomor tertentu,
        // user biasa hanya jadibot nomornya sendiri.
        const target = normalizeNumber(text)
        const senderPn =
            await resolvePnJid(conn, m.sender) ||
            await resolvePnJid(conn, m.participantAlt) ||
            await resolvePnJid(conn, m.key?.participantAlt)
        const senderNumber = senderPn ? senderPn.split('@')[0] : ''
        if (target && !/^[1-9][0-9]{9,14}$/.test(target)) {
            return m.reply('Nomornya tidak valid. Pakai format internasional 10-15 digit, contoh: .logoutbot 6281234567890')
        }
        if (target && !isROwner && target !== senderNumber) {
            return m.reply('Kamu hanya bisa logout jadibot nomor kamu sendiri.')
        }
        let sock = target ? lib.findJadibotByNumber(target) : null
        if (!sock && !target) {
            const senderForms = new Set([
                ...cachedJidForms(conn, m.sender),
                ...cachedJidForms(conn, m.participantAlt),
                ...cachedJidForms(conn, m.key?.participantAlt)
            ])
            for (const [key, candidate] of global.conns.entries()) {
                if (cachedJidForms(conn, key).some((form) => senderForms.has(form))) {
                    sock = candidate
                    break
                }
            }
            if (!sock && senderNumber) sock = lib.findJadibotByNumber(senderNumber)
        }
        const number = target || lib.jadibotNumberOf(sock) || senderNumber
        if (!sock) {
            if (number && (isROwner || number === senderNumber) && fs.existsSync('./jadibot/' + number) && lib.removeJadibotSession(number)) {
                return m.reply('Jadibot nomor ' + number + ' tidak sedang terhubung, session tersimpannya sudah dihapus.')
            }
            return m.reply('Tidak ada jadibot aktif yang bisa dilogout. Ketik .logoutbot nomorjadibot, contoh: .logoutbot 6281234567890')
        }
        await lib.destroyJadibot(sock, { logout: true })
        return m.reply('Jadibot nomor ' + number + ' sudah dilogout, koneksinya ditutup dan session-nya dihapus.')
    }
    if (global.conn?.user?.id && conn.user?.id !== global.conn.user.id) {
        return m.reply('Tidak bisa membuat jadibot dari jadibot lain.')
    }
    const senderForms = new Set([
        ...cachedJidForms(conn, m.sender),
        ...cachedJidForms(conn, m.participantAlt),
        ...cachedJidForms(conn, m.key?.participantAlt)
    ])
    for (const [key, sock] of global.conns.entries()) {
        const keyForms = cachedJidForms(conn, key)
        if (sock?.user?.id && keyForms.some((form) => senderForms.has(form))) {
            return m.reply(`Jadibot kamu sudah terhubung sebagai ${sock.user.id.split('@')[0]}. Satu user hanya boleh satu jadibot aktif.`)
        }
    }

    const number = normalizeNumber(text)
    if (!number) {
        return m.reply(
            '*[ JADI BOT ]*\n' +
            'Nomor mana yang mau jadi bot?\n\n' +
            'Ketik: .jadibot 6281234567890\n' +
            'Pakai nomor WhatsApp tujuan format internasional, tanpa tanda +.\n' +
            'Nanti bot mengirim kode pairing untuk dimasukkan di WhatsApp nomor itu.\n' +
            'Fitur jadibot hanya downloader, batas file 25 MB, dan hanya bisa dipakai nomor jadibot itu sendiri.'
        )
    }
    if (!/^[1-9][0-9]{9,14}$/.test(number)) {
        return m.reply(
            'Nomornya tidak valid. Pakai format internasional 10-15 digit, contoh: .jadibot 6281234567890'
        )
    }
    if (!isROwner) {
        const senderPn =
            await resolvePnJid(conn, m.sender) ||
            await resolvePnJid(conn, m.participantAlt) ||
            await resolvePnJid(conn, m.key?.participantAlt)
        const senderNumber = senderPn ? senderPn.split('@')[0] : ''
        if (!jadibotTargetAllowed(isROwner, senderNumber, number)) {
            return m.reply('Jadibot hanya bisa memakai nomor kamu sendiri. Ketik .jadibot dengan nomor WhatsApp yang kamu pakai mengirim command ini.')
        }
    }
    for (const sock of global.conns.values()) {
        if (sock?.user?.id?.split('@')[0] === number) {
            return m.reply(`Nomor ${number} sudah terhubung sebagai jadibot.`)
        }
    }

    const authFile = './jadibot/' + number
    fs.mkdirSync('./jadibot', { recursive: true })
    // Sesi yang belum terdaftar dari percobaan pairing sebelumnya
    // dibuang dulu, pairing selalu mulai dari sesi bersih.
    try {
        const credsPath = authFile + '/creds.json'
        if (fs.existsSync(credsPath)) {
            const oldCreds = JSON.parse(fs.readFileSync(credsPath, 'utf8'))
            if (!oldCreds.registered) fs.rmSync(authFile, { recursive: true, force: true })
        }
    } catch {
        fs.rmSync(authFile, { recursive: true, force: true })
    }

    const start = async (attempt = 0) => {
        const { state, saveCreds } = await useMultiFileAuthState(authFile)
        const { version } = await fetchLatestBaileysVersion()
        const sock = makeWASocket({
            version,
            printQRInTerminal: false,
            auth: state,
            browser: ['Ubuntu', 'Chrome', '20.0.0'],
            logger: P({ level: 'silent' }),
            markOnlineOnConnect: true,
            syncFullHistory: false
        })
        installJadibotLimits(sock)
        sock.jadibotNumber = number
        sock.jadibotAuthFile = authFile
        sock.welcome = 'Hai, @user!\nSelamat datang di grup @subject\n\n@desc'
        sock.bye = 'Selamat tinggal @user!'
        sock.spromote = '@user sekarang admin!'
        sock.sdemote = '@user sekarang bukan admin!'

        // Jadibot hanya downloader, jadi event grup/presence/delete
        // bot utama tidak dipasang di koneksi numpangan ini.
        const freshHandler = await import('../handler.js?update=' + Date.now())
        sock.ev.on('messages.upsert', freshHandler.handler.bind(sock))
        sock.ev.on('messages.update', freshHandler.messagesUpdate.bind(sock))
        sock.ev.on('creds.update', saveCreds)

        let opened = false
        let closingByExpiry = false
        let cancelled = false
        let pairingTimer = null
        let expiryTimer = null
        const clearTimers = () => {
            if (pairingTimer) clearTimeout(pairingTimer)
            if (expiryTimer) clearTimeout(expiryTimer)
            pairingTimer = null
            expiryTimer = null
        }

        const cancelPairing = async () => {
            if (opened || cancelled) return
            cancelled = true
            closingByExpiry = true
            clearTimers()
            if (global.conns.get(m.sender) === sock) global.conns.delete(m.sender)
            try { sock.ws?.close() } catch {}
            try { sock.end?.() } catch {}
            if (!state.creds.registered) {
                try { fs.rmSync(authFile, { recursive: true, force: true }) } catch {}
            }
            try {
                await m.reply('Pairing jadibot untuk nomor ' + number + ' dibatalkan karena waktu habis. Ketik .jadibot ' + number + ' untuk minta kode baru.')
            } catch {}
        }

        if (!state.creds.registered) {
            expiryTimer = setTimeout(cancelPairing, 188000)
            pairingTimer = setTimeout(async () => {
                try {
                    const code = await sock.requestPairingCode(number)
                    const formatted = (String(code).match(/.{1,4}/g) || []).join('-')
                    await conn.sendMessage(m.chat, {
                        text:
                            '*[ JADI BOT ]*\n' +
                            `Kode pairing untuk nomor ${number}:\n\n` +
                            `*${formatted}*\n\n` +
                            'Masukkan kode ini di WhatsApp nomor tersebut:\n' +
                            '1. Buka Pengaturan, lalu Perangkat tertaut\n' +
                            '2. Ketuk Tautkan perangkat\n' +
                            '3. Pilih Tautkan dengan nomor telepon saja\n' +
                            '4. Masukkan kode di atas\n\n' +
                            'Kode hanya berlaku sebentar. Kalau kedaluwarsa, ketik .jadibot ' + number + ' lagi.\n' +
                            'Fitur jadibot hanya downloader, batas file 25 MB, dan hanya bisa dipakai nomor jadibot itu sendiri.'
                    }, { quoted: m })
                    if (expiryTimer) clearTimeout(expiryTimer)
                    expiryTimer = setTimeout(cancelPairing, 180000)
                } catch (e) {
                    console.log('[jadibot] requestPairingCode gagal:', e)
                    await m.reply('Gagal meminta kode pairing untuk nomor ' + number + '. Pastikan nomornya aktif di WhatsApp, lalu ketik .jadibot ' + number + ' lagi.')
                    try { sock.ws.close() } catch {}
                }
            }, 8000)
        }

        sock.ev.on('connection.update', async (update) => {
            const { connection, lastDisconnect } = update
            console.log('[jadibot]', number, 'connection.update', connection || '-', lastDisconnect?.error?.output?.statusCode || '')
            if (connection === 'open') {
                opened = true
                clearTimers()
                global.conns.set(m.sender, sock)
                await conn.reply(m.chat, `Berhasil terhubung dengan WhatsApp kamu.\nNomor: ${sock.user.id.split('@')[0]}\nFitur jadibot hanya downloader, batas file 25 MB, dan hanya bisa dipakai nomor jadibot itu sendiri. Ketik .menu di nomor jadibot untuk daftarnya.`, m)
            }
            if (connection === 'close') {
                clearTimers()
                const statusCode = lastDisconnect?.error?.output?.statusCode
                if (sock.__jadibotDestroyed) return
                if (statusCode === DisconnectReason.loggedOut) {
                    // User melepas perangkat tertaut sendiri: session
                    // langsung dihapus, tidak reconnect lagi.
                    const lib = await freshJadibotLib().catch(() => null)
                    if (lib) await lib.destroyJadibot(sock)
                    else {
                        global.conns.delete(m.sender)
                        try { fs.rmSync(authFile, { recursive: true, force: true }) } catch {}
                    }
                    try {
                        await conn.reply(m.chat, 'Jadibot nomor ' + number + ' terputus karena perangkat tertaut dilepas. Session-nya sudah dihapus. Ketik .jadibot ' + number + ' untuk pairing ulang.', m)
                    } catch {}
                    return
                }
                global.conns.delete(m.sender)
                // Sesi yang belum terdaftar tidak disambung ulang diam-diam,
                // supaya kode pairing tidak terkirim berulang-ulang.
                if (!opened && !state.creds.registered) {
                    if (!closingByExpiry) {
                        await m.reply('Pairing jadibot gagal tersambung' + (statusCode ? ' (kode ' + statusCode + ')' : '') + '. Ketik .jadibot ' + number + ' untuk minta kode baru, lalu segera masukkan kodenya.')
                    }
                    return
                }
                if (attempt < 5) {
                    await m.reply('Koneksi jadibot terputus, menyambung ulang...')
                    setTimeout(() => start(attempt + 1).catch(e => console.log('[jadibot] reconnect gagal:', e)), 3000)
                } else {
                    await m.reply('Jadibot gagal tersambung setelah beberapa kali coba. Ketik .jadibot ' + number + ' untuk coba lagi.')
                }
            }
        })
        return sock
    }

    await start()
}
handler.help = ['jadibot', 'logoutbot']
handler.tags = ['owner']
handler.command = /^(jadibot|scanbot|logoutbot)$/i
handler.private = true
export default handler
