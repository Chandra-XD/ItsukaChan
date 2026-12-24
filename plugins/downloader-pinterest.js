import axios from 'axios'
import * as cheerio from 'cheerio'

// Downloader Pinterest: scrape halaman hasil expertsphp untuk link pin,
// label tombol menentukan video / foto. Query teks tetap dicari
// langsung ke Pinterest.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const PIN_HOST = /^(?:[a-z0-9-]+\.)*(?:pinterest\.[a-z.]+|pin\.it)$/i
const IMAGE_EXT = /\.(?:jpe?g|png|webp|gif)(?:\?|$)/i

function isPinUrl(text) {
	let raw = String(text || '').trim()
	if (!/^https?:\/\//i.test(raw)) raw = 'https://' + raw.replace(/^\/+/, '')
	try { return PIN_HOST.test(new URL(raw).hostname) } catch { return false }
}

function normalize(url) {
	let raw = String(url || '').trim()
	if (!raw) throw 'Input *URL*'
	if (!/^https?:\/\//i.test(raw)) raw = 'https://' + raw.replace(/^\/+/, '')
	let u
	try { u = new URL(raw) } catch { throw 'Invalid *URL*' }
	if (!PIN_HOST.test(u.hostname)) throw 'Invalid *URL* (only Pinterest links)'
	return u.toString()
}

async function extract(rawUrl) {
	const url = normalize(rawUrl)
	const { data } = await axios.post('https://www.expertsphp.com/download.php', new URLSearchParams({ url }).toString(), {
		timeout: 45000,
		headers: {
			'user-agent': UA,
			'content-type': 'application/x-www-form-urlencoded',
			origin: 'https://www.expertsphp.com',
			referer: 'https://www.expertsphp.com/pinterest-downloader/'
		}
	})
	const $ = cheerio.load(data)
	const videos = [], images = []
	$('a[href]').each((_, el) => {
		const href = $(el).attr('href')?.replace(/&amp;/g, '&')
		if (!href || !/pinimg\.com/i.test(href)) return
		const label = $(el).text().toLowerCase()
		if (label.includes('video') || /\.mp4(?:\?|$)/i.test(href)) videos.push(href)
		else if (label.includes('image') || IMAGE_EXT.test(href)) images.push(href)
	})
	const uniqVideos = [...new Set(videos)]
	// Foto originals paling besar, taruh paling depan.
	const uniqImages = [...new Set(images)].sort((a, b) => /\/originals\//.test(b) - /\/originals\//.test(a))
	if (!uniqVideos.length && !uniqImages.length) throw 'Failed to extract media (pin private / link tidak valid?)'
	return { videos: uniqVideos, images: uniqVideos.length ? [] : uniqImages }
}

async function searchPin(query) {
	// Pinterest menolak request search tanpa cookie sesi dan header
	// halaman search (403 Invalid Resource Request), jadi ambil
	// cookie dari homepage dulu lalu kirim header yang sama seperti
	// browser saat membuka halaman pencarian.
	const home = await axios.get('https://www.pinterest.com/', {
		timeout: 30000,
		headers: { 'user-agent': UA }
	})
	const cookie = (home.headers['set-cookie'] || []).map(c => c.split(';')[0]).join('; ')
	const sourceUrl = `/search/pins/?q=${encodeURIComponent(query)}`
	const { data } = await axios.get('https://www.pinterest.com/resource/BaseSearchResource/get/', {
		timeout: 30000,
		headers: {
			'user-agent': UA,
			cookie,
			accept: 'application/json, text/javascript, */*; q=0.01',
			'x-requested-with': 'XMLHttpRequest',
			'x-pinterest-appstate': 'active',
			'x-pinterest-source-url': sourceUrl,
			'x-pinterest-pws-handler': 'www/search/[scope].js',
			referer: `https://www.pinterest.com${sourceUrl}`
		},
		params: {
			source_url: sourceUrl,
			data: JSON.stringify({ options: { isPrefetch: false, query, scope: 'pins', no_fetch_context_on_resource: false }, context: {} }),
			_: Date.now()
		}
	})
	const results = (data?.resource_response?.data?.results || []).filter(r => r?.images?.orig?.url)
	if (!results.length) throw `Query "${query}" not found :/`
	return results[~~(Math.random() * results.length)].images.orig.url
}

let handler = async (m, { conn, text, args }) => {
	text = String(text || '').trim()
	if (!text) throw 'Input Query / Pinterest Url'
	await conn.sendMessage(m.chat, { react: { text: '🕑', key: m.key } })

	try {
		if (!isPinUrl(args[0])) {
			const img = await searchPin(text)
			await conn.sendMessage(m.chat, { image: { url: img }, caption: `Result From: ${text}` }, { quoted: m })
		} else {
			const res = await extract(args[0])
			if (res.videos.length) {
				await conn.sendMessage(m.chat, { video: { url: res.videos[0] } }, { quoted: m })
			} else {
				await conn.sendMessage(m.chat, { image: { url: res.images[0] } }, { quoted: m })
			}
		}
	} catch (e) {
		await conn.sendMessage(m.chat, { react: { text: '❌', key: m.key } })
		return m.reply(typeof e === 'string' ? e : `Error: ${e.message}`)
	}
	await conn.sendMessage(m.chat, { react: { text: '✅', key: m.key } })
}

handler.help = ['pinterest'].map(v => v + ' <query / url>')
handler.tags = ['downloader']
handler.alias = ['pin', 'pinterest']
handler.command = /^(pin|pinterest)$/i

export default handler
export { extract as pinterestDl }
