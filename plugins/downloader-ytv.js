import { parseId, downloadVideo, sizeLabel } from '../lib/youtube.js'

let handler = async (m, { conn, args }) => {
	const id = parseId(args[0])
	if (!args[0]) throw 'Input URL'
	if (!id) throw 'Invalid URL'

	await conn.sendMessage(m.chat, { react: { text: '🕑', key: m.key } })

	let vid
	try { vid = await downloadVideo(id) }
	catch (e) {
		await conn.sendMessage(m.chat, { react: { text: '❌', key: m.key } })
		return m.reply(String(e))
	}

	const asDoc = /^(?:-|--)doc$/i.test(args[1] || '')
	let thumb = {}
	if (vid.thumbnail) {
		try { thumb = { jpegThumbnail: (await conn.getFile(vid.thumbnail)).data } } catch {}
	}

	await conn.sendMessage(m.chat, {
		[asDoc ? 'document' : 'video']: { url: vid.url },
		caption: `${vid.title || id}\n_${sizeLabel(vid.size)}_`,
		fileName: `${vid.title || id}.mp4`,
		mimetype: 'video/mp4',
		...thumb
	}, { quoted: m })
	await conn.sendMessage(m.chat, { react: { text: '✅', key: m.key } })
}

handler.help = ['mp4'].map(v => 'yt' + v + ' <url>')
handler.tags = ['downloader']
handler.command = /^yt(v|mp4)?$/i
export default handler
