import { search, listFormats, downloadFormat, sizeLabel } from '../lib/youtube.js'

const handler = async (m, { conn, text }) => {
	if (!text) throw 'Query?'
	conn.youtubePlay = conn.youtubePlay || {}
	await conn.sendMessage(m.chat, { react: { text: '🕑', key: m.key } })

	let found, extracted
	try {
		found = await search(text)
		extracted = await listFormats(found.id)
	} catch (e) {
		await conn.sendMessage(m.chat, { react: { text: '❌', key: m.key } })
		return m.reply(`Gagal mencari format YouTube: ${e.message || e}`)
	}
	const items = extracted.formats.map(f => ({ ...downloadFormat(f), size: 0 }))
	if (!items.length) throw 'YouTube tidak mengembalikan format yang bisa diunduh.'
	await conn.sendMessage(m.chat, { react: { text: '✅', key: m.key } })

	const list = [
		`*Title:* ${extracted.title || found.title}`,
		`*Channel:* ${extracted.author || found.author || '-'}`,
		`*Duration:* ${found.timestamp}`,
		`*Url:* https://youtu.be/${found.id}`,
		'',
		'*Pilih format (balas nomornya):*',
		...items.map((item, i) => `*${i + 1}.* ${item.type === 'audio' ? 'Audio MP3' : `Video ${item.label}`} - ${sizeLabel(item.size)}`)
	].join('\n')

	const { key } = await conn.reply(m.chat, list, m)
	const timeout = setTimeout(() => {
		conn.sendMessage(m.chat, { delete: key }).catch(() => {})
		delete conn.youtubePlay[m.sender]
	}, 60 * 1000)

	conn.youtubePlay[m.sender] = { items, key, timeout }
}

handler.before = async (m, { conn }) => {
	conn.youtubePlay = conn.youtubePlay || {}
	if (m.isBaileys || !(m.sender in conn.youtubePlay)) return
	const pending = conn.youtubePlay[m.sender]
	if (!m.quoted || m.quoted.id !== pending.key.id || !m.text) return

	const choice = Number(m.text.trim())
	if (!Number.isInteger(choice) || choice < 1 || choice > pending.items.length) {
		return m.reply(`Nomor tidak valid. Pilih nomor *1–${pending.items.length}* dari daftar.`)
	}

	clearTimeout(pending.timeout)
	delete conn.youtubePlay[m.sender]
	const item = pending.items[choice - 1]
	const asAudio = item.type === 'audio'
	try {
		await conn.sendMessage(m.chat, asAudio
			? { audio: { url: item.url }, mimetype: 'audio/mpeg', fileName: item.filename }
			: { video: { url: item.url }, mimetype: 'video/mp4', fileName: item.filename, caption: item.title }, { quoted: m })
	} catch (e) {
		return m.reply(`Gagal mengirim media (${sizeLabel(item.size)}): ${e.message || e}`)
	}

	await conn.sendMessage(m.chat, { delete: pending.key }).catch(() => {})
}

handler.help = ['plays'].map(v => v + ' <query>')
handler.tags = ['downloader']
handler.command = /^(plays)$/i
export default handler
