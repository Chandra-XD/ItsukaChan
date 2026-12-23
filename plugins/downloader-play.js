import { parseId, search, downloadAudio } from '../lib/youtube.js'

let handler = async (m, { conn, text }) => {
	if (!text) throw 'Input Query'
	await conn.sendMessage(m.chat, { react: { text: '🕑', key: m.key } })

	let found, song
	try {
		const id = parseId(text)
		found = id ? { id } : await search(text)
		song = await downloadAudio(found.id)
	} catch (e) {
		await conn.sendMessage(m.chat, { react: { text: '❌', key: m.key } })
		return m.reply(`Gagal mencari audio YouTube: ${e.message || e}`)
	}
	const title = song.title || found.title
	const page = `https://youtu.be/${found.id}`
	const desc = song.description?.slice(0, 200) || ''

	let thumb = {}
	if (song.thumbnail) {
		try { thumb = { thumbnail: (await conn.getFile(song.thumbnail)).data } } catch {}
	}

	const caption = `*Title:* ${title}\n*Channel:* ${song.author || '-'}\n*Duration:* ${found.timestamp || '-'}\n*Url:* ${page}`
	const repl = await conn.reply(m.chat, caption, m, {
		contextInfo: {
			externalAdReply: {
				mediaUrl: page, mediaType: 1, title, body: desc,
				renderLargerThumbnail: true, sourceUrl: page, ...thumb
			}
		}
	})

	const isLong = (song.duration || found.duration || 0) > 1900
	await conn.sendMessage(m.chat, isLong
		? { document: { url: song.url }, mimetype: 'audio/mpeg', fileName: `${title}.mp3` }
		: { audio: { url: song.url }, mimetype: 'audio/mpeg', fileName: `${title}.mp3` }, { quoted: repl })

	await conn.sendMessage(m.chat, { react: { text: '✅', key: m.key } })
	// By Chandra XD
	// Follow bang
	// TikTok : @pnggilajacn
	// Github : https://github.com/Chandra-XD
}
handler.help = handler.alias = ['play'].map(v => v + ' <query>')
handler.tags = ['downloader']
handler.command = /^(play)$/i
export default handler
