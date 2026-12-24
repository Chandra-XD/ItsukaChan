import axios from 'axios'

// Downloader Facebook murni scrape langsung ke facebook.com,
// tanpa API pihak ketiga.
const UA_MOBILE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
const UA_DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const FB_HOST = /^(?:[a-z0-9-]+\.)*(?:facebook\.com|fb\.watch|fb\.me)$/i

const sanitize = s => String(s || '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim()

function normalize(url) {
	let raw = String(url || '').trim()
	if (!raw) throw 'Input URL'
	if (!/^https?:\/\//i.test(raw)) raw = 'https://' + raw.replace(/^\/+/, '')
	let u
	try { u = new URL(raw) } catch { throw 'Invalid *URL*' }
	if (!FB_HOST.test(u.hostname)) throw 'Invalid *URL* (only Facebook links)'
	return u.toString()
}

// String di HTML FB sering ter-escape gaya JSON: \/  &amp;
function unescapeFb(s) {
	if (!s) return ''
	s = s.replace(/&amp;/g, '&')
	try { return JSON.parse(`"${s.replace(/"/g, '\\"')}"`) } catch { return s.replace(/\\\//g, '/') }
}

function grab(html, keys) {
	for (const key of keys) {
		const re = new RegExp(`"?${key}"?\\s*:\\s*"((?:\\\\.|[^"\\\\])*)"`)
		const m = html.match(re)
		if (m) {
			const v = unescapeFb(m[1])
			if (/^https?:\/\//.test(v)) return v
		}
	}
	return ''
}

function ogMeta(html, prop) {
	const re = new RegExp(`<meta[^>]+property=["']${prop}["'][^>]+content=["']([^"']+)["']`, 'i')
	const m = html.match(re) || html.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+property=["']${prop}["']`, 'i'))
	return m ? unescapeFb(m[1]) : ''
}

function parsePage(html) {
	const hd = grab(html, ['playable_url_quality_hd', 'browser_native_hd_url', 'hd_src'])
	const sd = grab(html, ['playable_url', 'browser_native_sd_url', 'sd_src']) || ogMeta(html, 'og:video:secure_url') || ogMeta(html, 'og:video')
	const videos = [...new Set([hd, sd].filter(Boolean))]
	const tagTitle = sanitize((html.match(/<title[^>]*>([^<]+)<\/title>/i) || [])[1]?.replace(/\s*\|\s*Facebook.*$/i, ''))
	const ogTitle = sanitize(ogMeta(html, 'og:title'))
	const title = (tagTitle && !/^facebook$/i.test(tagTitle)) ? tagTitle : (ogTitle && !/^facebook$/i.test(ogTitle) ? ogTitle : '')
	const image = ogMeta(html, 'og:image')
	return { title, videos, images: videos.length ? [] : (image ? [image] : []) }
}

async function fetchPage(url, ua) {
	const { data, request } = await axios.get(url, {
		timeout: 30000,
		maxRedirects: 5,
		responseType: 'text',
		headers: { 'user-agent': ua, accept: 'text/html,application/xhtml+xml', 'accept-language': 'id-ID,id;q=0.9,en;q=0.8' },
		validateStatus: s => s < 400
	})
	return { html: String(data), finalUrl: request?.res?.responseUrl || url }
}

function videoIdFrom(url) {
	const u = new URL(url)
	return u.searchParams.get('v')
		|| (u.pathname.match(/\/(?:videos|reel|reels)\/(\d+)/) || [])[1]
		|| (u.pathname.match(/\/watch\/(\d+)/) || [])[1]
		|| ''
}

async function extract(rawUrl) {
	const url = normalize(rawUrl)
	const errors = []

	// 1) Halaman mobile langsung (fb.watch/share ikut ke-redirect di sini)
	let finalUrl = url
	try {
		const mUrl = url.replace(/^https?:\/\/(?:www\.|web\.)?facebook\.com/i, 'https://m.facebook.com')
		const { html, finalUrl: f } = await fetchPage(mUrl, UA_MOBILE)
		finalUrl = f
		const res = parsePage(html)
		if (res.videos.length) return res
		errors.push('m.facebook: no video')
		if (res.images.length) var imageOnly = res
	} catch (e) { errors.push(`m.facebook: ${e.message || e}`) }

	// 2) Embed plugin resmi FB, ada hd_src/sd_src
	const id = videoIdFrom(finalUrl) || videoIdFrom(url)
	if (id) {
		try {
			const embed = `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(`https://www.facebook.com/watch/?v=${id}`)}&show_text=false`
			const { html } = await fetchPage(embed, UA_DESKTOP)
			const res = parsePage(html)
			if (res.videos.length) return { ...res, title: res.title || imageOnly?.title || '' }
			errors.push('embed: no video')
		} catch (e) { errors.push(`embed: ${e.message || e}`) }

		// 3) watch mobile pakai id hasil redirect
		try {
			const { html } = await fetchPage(`https://m.facebook.com/watch/?v=${id}`, UA_MOBILE)
			const res = parsePage(html)
			if (res.videos.length) return res
			errors.push('watch: no video')
		} catch (e) { errors.push(`watch: ${e.message || e}`) }
	}

	if (imageOnly?.images.length) return imageOnly
	throw `Failed to extract media (scrape langsung)\n${errors.join('\n')}`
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
	const pick = sd && res.videos.length > 1 ? res.videos[res.videos.length - 1] : res.videos[0]
	let caption = res.title ? `*${res.title}*` : ''
	if (res.videos.length > 1 && !sd) caption += `${caption ? '\n\n' : ''}_Tambah *-sd* di belakang URL untuk kualitas ringan._`
	if (res.videos.length) {
		await conn.sendMessage(m.chat, { video: { url: pick }, caption }, { quoted: m })
	} else if (res.images.length) {
		for (const [i, img] of res.images.entries()) {
			await conn.sendMessage(m.chat, { image: { url: img }, caption: i === 0 ? caption : '' }, { quoted: m })
		}
	}
	await conn.sendMessage(m.chat, { react: { text: '✅', key: m.key } })
}

handler.help = ['facebook'].map(v => v + ' <url>')
handler.tags = ['downloader']
handler.alias = ['fb', 'fbdl', 'facebookdl']
handler.command = /^((facebook|fb)(dl)?)$/i

export default handler
export { extract as facebookDl }
