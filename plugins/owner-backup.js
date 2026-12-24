import fs from 'fs'

let handler = async (m, { conn }) => {
	let d = new Date
            let date = d.toLocaleDateString('id', {
                day: 'numeric',
                month: 'long',
                year: 'numeric'
            })
for (let [number] of (global.owner || []).filter(([number]) => String(number).replace(/[^0-9]/g, '').length >= 10)) {
let jid = String(number).replace(/[^0-9]/g, '') + '@s.whatsapp.net'
let a = await conn.reply(jid, `*🗓️ Database:* ${date}`, null)
await conn.sendFile(jid, fs.readFileSync('./database.json'), 'database.json', '', 0, 0, { mimetype: 'application/json', quoted: a })
}
await apivisit
 }
 
handler.help = ['backup']
handler.tags = ['owner']
handler.command = /^(b|backup)$/i

export default handler