import axios from 'axios'
import { search, downloadAudio } from '../lib/youtube.js'

// Spotify downloader.
// Spotify tidak membuka file audionya, jadi yang diambil dari sana
// hanya metadata lagu lewat oEmbed. Audionya dicari dari judul dan
// artisnya memakai jalur audio yang sama dengan fitur play.

const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'
const TRACK_PATH = /^\/(?:intl-[a-z]{2}\/)?track\/[A-Za-z0-9]+/i
const SEARCH_PATH = /^\/(?:intl-[a-z]{2}\/)?search\/(.+)$/i

async function finalUrl(input) {
	try {
		const res = await axios.get(input, {
			headers: { 'User-Agent': BROWSER_UA },
			timeout: 20000,
			maxRedirects: 5
		})
		return res.request?.res?.responseUrl || input
	} catch {
		return input
	}
}

export async function resolveSpotify(input) {
	const text = String(input || '').trim()
	if (!text) throw new Error('Judul atau link Spotify-nya kosong.')
	const found = text.match(/https?:\/\/[^\s]+/i)?.[0]
	if (found) {
		let url
		try { url = new URL(found) } catch { url = null }
		if (url && (/(^|\.)spotify\.com$/i.test(url.hostname) || url.hostname === 'spoti.fi')) {
			const resolved = url.hostname === 'spoti.fi' ? await finalUrl(found) : found
			const path = new URL(resolved).pathname
			if (TRACK_PATH.test(path)) {
				const { data } = await axios.get('https://open.spotify.com/oembed', {
					params: { url: resolved },
					headers: { 'User-Agent': BROWSER_UA },
					timeout: 20000
				})
				const title = data.title || ''
				const artist = data.author_name || ''
				if (!title) throw new Error('Metadata lagu Spotify tidak ketemu.')
				return {
					title,
					artist,
					thumbnail: data.thumbnail_url || '',
					query: `${title} ${artist}`.trim(),
					sourceUrl: resolved
				}
			}
			const searchMatch = path.match(SEARCH_PATH)
			if (searchMatch) {
				const query = decodeURIComponent(searchMatch[1].replace(/\+/g, ' ')).trim()
				if (!query) throw new Error('Kata pencarian di link Spotify kosong.')
				return { title: query, artist: '', thumbnail: '', query, sourceUrl: resolved }
			}
			throw new Error('Link Spotify itu bukan link lagu. Kirim link track atau judul lagunya.')
		}
	}
	return { title: text, artist: '', thumbnail: '', query: text, sourceUrl: '' }
}

let handler = async (m, { conn, text, usedPrefix, command }) => {
	if (!text) {
		return m.reply(
			'Kirim link lagu Spotify atau judul lagunya.\n' +
			`Contoh: ${usedPrefix}${command} https://open.spotify.com/track/xxxxxxx\n` +
			`atau: ${usedPrefix}${command} Seandainya Sheila On 7`
		)
	}
	await conn.sendMessage(m.chat, { react: { text: '🕑', key: m.key } })
	try {
		const info = await resolveSpotify(text)
		const found = await search(info.query)
		if (!found?.id) throw new Error('Lagunya tidak ketemu.')
		const song = await downloadAudio(found.id)
		if (!song?.url) throw new Error('Tautan audionya tidak tersedia.')
		const title = info.title || song.title || found.title || 'spotify'
		const artist = info.artist || song.author || ''
		const fileName = `${artist ? artist + ' - ' : ''}${title}.mp3`.replace(/[\\/:*?"<>|]/g, '')
		const caption = `*Title:* ${title}\n*Artist:* ${artist || '-'}\n*Duration:* ${found.timestamp || '-'}` +
			(info.sourceUrl ? `\n*Url:* ${info.sourceUrl}` : '')
		let thumb = {}
		const thumbUrl = info.thumbnail || song.thumbnail
		if (thumbUrl) {
			try { thumb = { thumbnail: (await conn.getFile(thumbUrl)).data } } catch {}
		}
		const repl = await conn.reply(m.chat, caption, m, {
			contextInfo: {
				externalAdReply: {
					mediaType: 1,
					title,
					body: artist || 'Spotify',
					renderLargerThumbnail: true,
					sourceUrl: info.sourceUrl || `https://youtu.be/${found.id}`,
					...thumb
				}
			}
		})
		const longTrack = (song.duration || found.duration || 0) > 1900
		await conn.sendMessage(m.chat, longTrack
			? { document: { url: song.url }, mimetype: 'audio/mpeg', fileName }
			: { audio: { url: song.url }, mimetype: 'audio/mpeg', fileName }, { quoted: repl })
		await conn.sendMessage(m.chat, { react: { text: '✅', key: m.key } })
	} catch (error) {
		await conn.sendMessage(m.chat, { react: { text: '❌', key: m.key } })
		return m.reply(`Gagal mengunduh lagu Spotify: ${error.message || error}`)
	}
}
handler.help = ['spotify <url/query>']
handler.tags = ['downloader']
handler.command = /^(spotify|spdl|spotifydl)$/i
export default handler
