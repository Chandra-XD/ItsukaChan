import axios from 'axios'
import * as cheerio from 'cheerio'

// Downloader Instagram: scrape halaman hasil expertsphp,
// label tombol menentukan video HD / 720p / foto.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const IG_HOST = /^(?:[a-z0-9-]+\.)*instagram\.com$/i
const IMAGE_EXT = /\.(?:jpe?g|png|webp|gif)(?:\?|$)/i

function normalize(url) {
	let raw = String(url || '').trim()
	if (!raw) throw 'Input *URL*'
	if (!/^https?:\/\//i.test(raw)) raw = 'https://' + raw.replace(/^\/+/, '')
	let u
	try { u = new URL(raw) } catch { throw 'Invalid *URL*' }
	if (!IG_HOST.test(u.hostname)) throw 'Invalid *URL* (only Instagram links)'
	if (!/\/(?:p|reel|reels|tv)\/[\w-]+/i.test(u.pathname)) throw 'Invalid *URL* (only post / reel links)'
	return `https://www.instagram.com${u.pathname}`
}

async function extract(rawUrl) {
	const url = normalize(rawUrl)
	const { data } = await axios.post('https://www.expertsphp.com/download.php', new URLSearchParams({ url }).toString(), {
		timeout: 45000,
		headers: {
			'user-agent': UA,
			'content-type': 'application/x-www-form-urlencoded',
			origin: 'https://www.expertsphp.com',
			referer: 'https://www.expertsphp.com/instagram-reels-downloader.php'
		}
	})
	const $ = cheerio.load(data)
	const videos = [], images = []
	$('a[href]').each((_, el) => {
		const href = $(el).attr('href')?.replace(/&amp;/g, '&')
		if (!href || !/(?:cdninstagram|fbcdn)/i.test(href)) return
		const label = $(el).text().toLowerCase()
		if (label.includes('video')) videos.push({ url: href, hd: label.includes('hd') })
		else if (label.includes('image') || IMAGE_EXT.test(href)) images.push(href)
	})
	const uniqVideos = [...new Set(videos.sort((a, b) => b.hd - a.hd).map(v => v.url))]
	const uniqImages = [...new Set(images)]
	if (!uniqVideos.length && !uniqImages.length) throw 'Failed to extract media (post private / link tidak valid?)'
	return { videos: uniqVideos, images: uniqVideos.length ? [] : uniqImages }
}

let handler = async (m, { conn, args }) => {
	if (!args[0]) throw `Input *URL*`
	const url = normalize(args[0])
	await conn.sendMessage(m.chat, { react: { text: '🕑', key: m.key } })

	let res
	try { res = await extract(url) }
	catch (e) {
		await conn.sendMessage(m.chat, { react: { text: '❌', key: m.key } })
		return m.reply(typeof e === 'string' ? e : `Error: ${e.message}`)
	}

	const sd = /-sd$/i.test(args[1] || '')
	if (res.videos.length) {
		const pick = sd && res.videos.length > 1 ? res.videos[res.videos.length - 1] : res.videos[0]
		let caption = ''
		if (res.videos.length > 1 && !sd) caption = '_Tambah *-sd* di belakang URL untuk kualitas ringan._'
		await conn.sendMessage(m.chat, { video: { url: pick }, caption }, { quoted: m })
	} else {
		for (const img of res.images) {
			await conn.sendMessage(m.chat, { image: { url: img } }, { quoted: m })
		}
	}
	await conn.sendMessage(m.chat, { react: { text: '✅', key: m.key } })
}

handler.help = ['instagram'].map(v => v + ' <url>')
handler.tags = ['downloader']
handler.alias = ['ig', 'igdl', 'instagram', 'instagramdl']
handler.command = /^(ig(dl)?|instagram(dl)?)$/i

export default handler
export { extract as instagramDl }
