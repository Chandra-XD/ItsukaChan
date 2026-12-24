import { cachedJidForms, jidForms, mentionFor } from '../lib/lid.js'

const warnCooldown = globalThis.__afkWarnCooldown || (globalThis.__afkWarnCooldown = new Map())

const normalizeJid = (jid) => String(jid || '').replace(/:\d+@/, '@')
const botJids = (conn) => [conn?.user?.id, conn?.user?.lid, conn?.user?.jid, global.conn?.user?.id, global.conn?.user?.lid]
    .map(normalizeJid).filter(Boolean)

export async function before(m, { conn } = {}) {
    conn = conn || this || global.conn
    const users = global.db?.data?.users || {}

    // Pesan bot sendiri (termasuk pengumuman AFK yang men-tag orangnya)
    // tidak boleh memicu peringatan atau berhenti AFK. Tanpa ini bot
    // men-tag orang AFK, memperingatkan dirinya sendiri, lalu loop.
    if (!m || m.fromMe || m.isBaileys || m.key?.fromMe) return true
    if (botJids(conn).includes(normalizeJid(m.sender))) return true

    const isAfkCommand = /^\W?afk\b/i.test(m.text || '')

    // Data AFK bisa tersimpan di bawah LID atau nomor, cek dua-duanya.
    let user = users[m.sender]
    if (!user || !(user.afk > -1)) {
        for (const form of cachedJidForms(conn, m.sender)) {
            if (users[form]?.afk > -1) {
                user = users[form]
                break
            }
        }
    }
    if (!isAfkCommand && user?.afk > -1) {
        const mention = await mentionFor(conn, m.sender, m.name || user.name)
        const reason = user.afkReason || ''
        const duration = clockString(new Date - user.afk)
        user.afk = -1
        user.afkReason = ''
        await m.reply(
            `\n${mention.text} telah berhenti AFK\n${reason ? 'Alasan: ' + reason + '\n' : ''}Selama ${duration}\n`.trim(),
            null,
            { mentions: mention.mentions }
        )
    }

    let jids = [...new Set([...(m.mentionedJid || []), ...(m.quoted && !m.quoted.fromMe ? [m.quoted.sender] : [])])]
    for (let jid of jids) {
        // Tag dari bot sendiri, atau orang men-tag dirinya sendiri,
        // bukan gangguan dan tidak perlu diperingatkan.
        if (botJids(conn).includes(normalizeJid(jid))) continue
        const senderForms = cachedJidForms(conn, m.sender).map(normalizeJid)
        const targetForms = cachedJidForms(conn, jid).map(normalizeJid)
        if (senderForms.some(form => targetForms.includes(form))) continue
        const cooldownKey = `${m.chat}|${normalizeJid(jid)}`
        if (Date.now() - (warnCooldown.get(cooldownKey) || 0) < 60_000) continue

        let target = users[jid]
        if (!target || !(target.afk > -1)) {
            for (const form of await jidForms(conn, jid)) {
                if (users[form]?.afk > -1) {
                    target = users[form]
                    break
                }
            }
        }
        if (!target || !(target.afk > -1))
            continue
        warnCooldown.set(cooldownKey, Date.now())
        const mention = await mentionFor(conn, jid, target.name)
        const reason = target.afkReason || ''
        await m.reply(
            `\nJangan tag/ganggu ${mention.text}!\nDia sedang AFK ${reason ? 'dengan alasan ' + reason : 'tanpa alasan'}\nSelama ${clockString(new Date - target.afk)}\n`.trim(),
            null,
            { mentions: mention.mentions }
        )
    }
    return true
}

function clockString(ms) {
    let days = Math.floor(ms / (24 * 60 * 60 * 1000));
    let daysms = ms % (24 * 60 * 60 * 1000);
    let hours = Math.floor((daysms) / (60 * 60 * 1000));
    let hoursms = ms % (60 * 60 * 1000);
    let minutes = Math.floor((hoursms) / (60 * 1000));
    let minutesms = ms % (60 * 1000);
    let sec = Math.floor((minutesms) / (1000));
    return days + " Hari " + hours + " Jam " + minutes + " Menit " + sec + " Detik";
}
