import { cachedJidForms, jidForms, mentionFor } from '../lib/lid.js'

export async function before(m, { conn } = {}) {
    conn = conn || this || global.conn
    const users = global.db?.data?.users || {}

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
    if (user?.afk > -1) {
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

    let jids = [...new Set([...(m.mentionedJid || []), ...(m.quoted ? [m.quoted.sender] : [])])]
    for (let jid of jids) {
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
