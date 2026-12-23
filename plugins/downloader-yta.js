import { parseId, downloadAudio } from '../lib/youtube.js'

let handler = async (m, { conn, args }) => {
	const id = parseId(args[0])
	if (!args[0]) throw 'Input URL'
	if (!id) throw 'Invalid URL'

	await conn.sendMessage(m.chat, { react: { text: '🕑', key: m.key } })

	let song
	try { song = await downloadAudio(id) }
	catch (e) {
		await conn.sendMessage(m.chat, { react: { text: '❌', key: m.key } })
		return m.reply(String(e))
	}

	const asDoc = /^(?:-|--)doc$/i.test(args[1] || '')
	await conn.sendMessage(m.chat, {
		[asDoc ? 'document' : 'audio']: { url: song.url },
		mimetype: 'audio/mpeg',
		fileName: `${song.title || id}.mp3`
	}, { quoted: m })
	await conn.sendMessage(m.chat, { react: { text: '✅', key: m.key } })
}

handler.help = ['mp3'].map(v => 'yt' + v + ' <url>')
handler.tags = ['downloader']
handler.command = /^yt(a|mp3)$/i
export default handler
