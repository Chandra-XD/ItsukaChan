import axios from 'axios'
import * as cheerio from 'cheerio'

// Downloader Instagram: scrape hasil indown (semua slide carousel
// ikut, foto maupun video), cadangan expertsphp untuk post tunggal.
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

async function extractIndown(url) {
	const home = await axios.get('https://indown.net/en', {
		timeout: 30000,
		headers: { 'user-agent': UA }
	})
	const page = String(home.data)
	const pick = name => page.match(new RegExp(name + '\\s*=\\s*["\']([^"\']*)["\']'))?.[1]
	const searchUrl = pick('k_url_search')
	const token = pick('k_token')
	if (!searchUrl || !token) throw new Error('indown token not found')

	const body = new URLSearchParams({
		k_exp: pick('k_exp') || '',
		k_token: token,
		q: url,
		t: '',
		lang: pick('k_lang') || 'en',
		v: 'v2',
		html: ''
	})
	const { data } = await axios.post(searchUrl, body.toString(), {
		timeout: 90000,
		headers: {
			'user-agent': UA,
			'content-type': 'application/x-www-form-urlencoded; charset=UTF-8',
			'x-requested-with': 'XMLHttpRequest',
			origin: 'https://indown.net',
			referer: 'https://indown.net/en'
		}
	})
	if (!data || data.status !== 'ok' || !data.data) throw new Error('indown empty result')

	const $ = cheerio.load(data.data)
	const items = []
	$('.download-items').each((_, el) => {
		let video = null, image = null
		$(el).find('a[href]').each((_, a) => {
			const href = $(a).attr('href')?.replace(/&amp;/g, '&')
			if (!href || !/^https?:\/\//i.test(href)) return
			const label = `${$(a).attr('title') || ''} ${$(a).text()}`.toLowerCase()
			if (label.includes('video')) video = href
			else if (label.includes('image') || label.includes('photo')) image = href
		})
		if (video) {
			items.push({ type: 'video', url: video })
			return
		}
		// Foto: pilihan resolusi di <select>, yang pertama paling besar.
		const options = []
		$(el).find('select option').each((_, o) => {
			const href = $(o).attr('value')?.replace(/&amp;/g, '&')
			const width = parseInt($(o).text()) || 0
			if (href && /^https?:\/\//i.test(href)) options.push({ href, width })
		})
		const best = image || options[0]?.href
		if (!best) return
		const sd = options.filter(o => o.width && o.width <= 720)
			.sort((a, b) => b.width - a.width)[0]?.href
		items.push({ type: 'image', url: best, ...(sd && sd !== best ? { sdUrl: sd } : {}) })
	})

	const seen = new Set()
	const uniq = items.filter(item => !seen.has(item.url) && seen.add(item.url))
	if (!uniq.length) throw new Error('indown no media')
	return uniq
}

async function extractExpertsphp(url) {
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
	if (uniqVideos.length) {
		return [{
			type: 'video',
			url: uniqVideos[0],
			...(uniqVideos.length > 1 ? { sdUrl: uniqVideos[uniqVideos.length - 1] } : {})
		}]
	}
	return uniqImages.map(url => ({ type: 'image', url }))
}

async function extract(rawUrl) {
	const url = normalize(rawUrl)
	let items
	try {
		items = await extractIndown(url)
	} catch {
		items = await extractExpertsphp(url)
	}
	return {
		items,
		videos: items.filter(i => i.type === 'video').map(i => i.url),
		images: items.filter(i => i.type === 'image').map(i => i.url)
	}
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
	for (const item of res.items) {
		const pick = sd && item.sdUrl ? item.sdUrl : item.url
		const caption = !sd && item.sdUrl && res.items.length === 1
			? '_Tambah *-sd* di belakang URL untuk kualitas ringan._'
			: ''
		if (item.type === 'video') {
			await conn.sendMessage(m.chat, { video: { url: pick }, caption }, { quoted: m })
		} else {
			await conn.sendMessage(m.chat, { image: { url: pick }, caption }, { quoted: m })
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
